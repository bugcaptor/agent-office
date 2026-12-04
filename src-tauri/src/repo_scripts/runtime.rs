// src-tauri/src/repo_scripts/runtime.rs
//
// 저장소 스크립트 실행. 캐릭터 PTY에 쓰지 않고 별도 프로세스(`<셸> -lc <스크립트>`, 입력 닫힘)로 띄워
// 표준 출력·오류를 줄 단위로 모은다. 같은 클론(저장소 최상위)에서는 한 번에 하나만 돈다.
// 기록은 메모리에만 둔다(앱을 다시 켜면 지난 실행은 사라진다).
use std::collections::VecDeque;
use std::io::Read;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::types::now_ms;

/// 이만큼 지나면 끊는다.
pub const TIMEOUT: Duration = Duration::from_secs(10 * 60);
/// 끝난 실행의 출력은 마지막 이만큼 줄만 둔다.
const MAX_LINES: usize = 1000;
/// 한 줄 상한(진행 표시처럼 줄바꿈 없이 쏟아지는 출력).
const MAX_LINE_CHARS: usize = 2000;
/// 실행 중일 때 보이는 꼬리 줄 수.
pub const TAIL_LINES: usize = 15;
/// 끝난 실행은 이만큼만 기억한다(오래된 것부터 버린다).
const KEEP_RUNS: usize = 30;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum RunStatus {
    Running,
    Ok,
    Failed,
    Stopped,
    Timeout,
}

/// 실행 하나를 화면에 보이는 모양. TS `RepoScriptRun` 미러.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunView {
    pub id: String,
    pub agent_id: String,
    pub agent_name: String,
    pub repo_key: String,
    pub root: String,
    pub script_id: String,
    pub label: String,
    pub script: String,
    /// `app` | `web`.
    pub origin: String,
    pub started_at: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ended_at: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exit: Option<i32>,
    pub status: RunStatus,
    /// 끝났으면 남긴 출력 전부, 실행 중이면 꼬리(`TAIL_LINES`)만.
    pub output: String,
    /// 지금까지 받은 줄 수.
    pub lines: u64,
    /// 남기지 않고 버린 앞 줄 수.
    pub dropped: u64,
}

/// 시작에 필요한 것.
pub struct Spec {
    pub agent_id: String,
    pub agent_name: String,
    pub repo_key: String,
    pub root: String,
    pub script_id: String,
    pub label: String,
    pub script: String,
    pub shell: Option<String>,
    pub origin: String,
}

/// 줄 모으기: ANSI 제어열을 지우고 `\r`만 온 줄은 덮어쓴다(진행 표시).
#[derive(Default)]
struct Output {
    lines: VecDeque<String>,
    current: String,
    total: u64,
    dropped: u64,
    esc: Esc,
    cr: bool,
}

#[derive(Default, Clone, Copy, PartialEq, Eq)]
enum Esc {
    #[default]
    None,
    Start,
    Csi,
    Osc,
    OscEsc,
}

impl Output {
    fn feed(&mut self, text: &str) {
        for ch in text.chars() {
            match self.esc {
                Esc::Start => {
                    self.esc = match ch {
                        '[' => Esc::Csi,
                        ']' => Esc::Osc,
                        _ => Esc::None,
                    };
                    continue;
                }
                Esc::Csi => {
                    if ('\u{40}'..='\u{7e}').contains(&ch) {
                        self.esc = Esc::None;
                    }
                    continue;
                }
                Esc::Osc => {
                    if ch == '\u{7}' {
                        self.esc = Esc::None;
                    } else if ch == '\u{1b}' {
                        self.esc = Esc::OscEsc;
                    }
                    continue;
                }
                Esc::OscEsc => {
                    self.esc = Esc::None;
                    continue;
                }
                Esc::None => {}
            }
            if self.cr && ch != '\n' {
                self.current.clear();
            }
            self.cr = false;
            match ch {
                '\u{1b}' => self.esc = Esc::Start,
                '\n' => self.push_line(),
                '\r' => self.cr = true,
                '\t' => self.current.push(ch),
                c if c.is_control() => {}
                c => {
                    if self.current.chars().count() < MAX_LINE_CHARS {
                        self.current.push(c);
                    }
                }
            }
        }
    }

    fn push_line(&mut self) {
        let line = std::mem::take(&mut self.current);
        self.lines.push_back(line);
        self.total += 1;
        while self.lines.len() > MAX_LINES {
            self.lines.pop_front();
            self.dropped += 1;
        }
    }

    fn finish(&mut self) {
        if !self.current.is_empty() {
            self.push_line();
        }
    }

    fn text(&self, tail: Option<usize>) -> String {
        let mut all: Vec<&str> = self.lines.iter().map(String::as_str).collect();
        if !self.current.is_empty() {
            all.push(&self.current);
        }
        let from = tail.map_or(0, |n| all.len().saturating_sub(n));
        all[from..].join("\n")
    }
}

struct Run {
    seq: u64,
    spec: Spec,
    started_at: u64,
    ended_at: Option<u64>,
    exit: Option<i32>,
    status: RunStatus,
    pid: u32,
    out: Arc<Mutex<Output>>,
    stopped: Arc<AtomicBool>,
}

impl Run {
    fn view(&self) -> RunView {
        let out = self.out.lock().unwrap();
        let running = self.status == RunStatus::Running;
        RunView {
            id: format!("r{}", self.seq),
            agent_id: self.spec.agent_id.clone(),
            agent_name: self.spec.agent_name.clone(),
            repo_key: self.spec.repo_key.clone(),
            root: self.spec.root.clone(),
            script_id: self.spec.script_id.clone(),
            label: self.spec.label.clone(),
            script: self.spec.script.clone(),
            origin: self.spec.origin.clone(),
            started_at: self.started_at,
            ended_at: self.ended_at,
            exit: self.exit,
            status: self.status,
            output: out.text(running.then_some(TAIL_LINES)),
            lines: out.total + u64::from(!out.current.is_empty()),
            dropped: out.dropped,
        }
    }
}

#[derive(Default)]
pub struct Runtime {
    runs: Mutex<Vec<Run>>,
    next: AtomicU64,
}

pub fn runtime() -> &'static Arc<Runtime> {
    static RT: OnceLock<Arc<Runtime>> = OnceLock::new();
    RT.get_or_init(|| Arc::new(Runtime::default()))
}

fn same_root(a: &str, b: &str) -> bool {
    if cfg!(windows) {
        a.replace('\\', "/").eq_ignore_ascii_case(&b.replace('\\', "/"))
    } else {
        a == b
    }
}

impl Runtime {
    /// 그 클론에서 도는 실행.
    pub fn running_in(&self, root: &str) -> Option<RunView> {
        self.runs.lock().unwrap().iter().find(|r| r.status == RunStatus::Running && same_root(&r.spec.root, root)).map(Run::view)
    }

    /// 그 클론의 실행들(오래된 것부터).
    pub fn runs_in(&self, root: &str) -> Vec<RunView> {
        self.runs.lock().unwrap().iter().filter(|r| same_root(&r.spec.root, root)).map(Run::view).collect()
    }

    pub fn start(self: &Arc<Self>, spec: Spec) -> Result<RunView, String> {
        if !std::path::Path::new(&spec.root).is_dir() {
            return Err("repo-scripts-no-folder".into());
        }
        let mut runs = self.runs.lock().unwrap();
        if runs.iter().any(|r| r.status == RunStatus::Running && same_root(&r.spec.root, &spec.root)) {
            return Err("repo-scripts-running".into());
        }
        let (program, args) = crate::run_recipes::runner::command_for_shell(spec.shell.as_deref(), &spec.script);
        let mut command = Command::new(program);
        command
            .args(args)
            .current_dir(&spec.root)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            // 사람이 없는 실행이다: 자격 증명·편집기·페이저를 묻지 않게 한다.
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GIT_PAGER", "cat")
            .env("PAGER", "cat")
            .env("GIT_EDITOR", "true")
            .env("TERM", "dumb");
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            // SAFETY: setsid는 fork 뒤 async-signal-safe하며 할당하지 않는다. 중지·시간 초과 때 그룹째 끝낸다.
            unsafe {
                command.pre_exec(|| {
                    if libc::setsid() == -1 {
                        return Err(std::io::Error::last_os_error());
                    }
                    Ok(())
                });
            }
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            command.creation_flags(CREATE_NO_WINDOW);
        }
        let mut child = command.spawn().map_err(|e| format!("repo-scripts-spawn-failed: {e}"))?;
        let pid = child.id();
        let seq = self.next.fetch_add(1, Ordering::Relaxed) + 1;
        let out = Arc::new(Mutex::new(Output::default()));
        let stopped = Arc::new(AtomicBool::new(false));
        let readers: Vec<_> = [child.stdout.take().map(|s| Box::new(s) as Box<dyn Read + Send>), child.stderr.take().map(|s| Box::new(s) as Box<dyn Read + Send>)]
            .into_iter()
            .flatten()
            .map(|mut pipe| {
                let out = out.clone();
                std::thread::spawn(move || {
                    let mut buf = [0u8; 8192];
                    let mut pending: Vec<u8> = Vec::new();
                    loop {
                        match pipe.read(&mut buf) {
                            Ok(0) | Err(_) => break,
                            Ok(n) => {
                                pending.extend_from_slice(&buf[..n]);
                                // UTF-8 조각이 잘린 끝은 다음 읽기로 넘긴다.
                                let cut = match std::str::from_utf8(&pending) {
                                    Ok(_) => pending.len(),
                                    Err(e) if e.error_len().is_none() => e.valid_up_to(),
                                    Err(_) => pending.len(),
                                };
                                let text = String::from_utf8_lossy(&pending[..cut]).into_owned();
                                pending.drain(..cut);
                                out.lock().unwrap().feed(&text);
                            }
                        }
                    }
                    if !pending.is_empty() {
                        out.lock().unwrap().feed(&String::from_utf8_lossy(&pending));
                    }
                })
            })
            .collect();
        let run = Run { seq, spec, started_at: now_ms(), ended_at: None, exit: None, status: RunStatus::Running, pid, out: out.clone(), stopped: stopped.clone() };
        let view = run.view();
        runs.push(run);
        drop(runs);

        let timed_out = Arc::new(AtomicBool::new(false));
        let done = Arc::new(AtomicBool::new(false));
        {
            let (timed_out, done, stopped) = (timed_out.clone(), done.clone(), stopped.clone());
            std::thread::spawn(move || {
                let began = Instant::now();
                while !done.load(Ordering::Acquire) {
                    if began.elapsed() >= TIMEOUT && !stopped.load(Ordering::Acquire) {
                        timed_out.store(true, Ordering::Release);
                        let _ = crate::run_recipes::runner::terminate_pid(pid);
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(500));
                }
            });
        }
        let rt = Arc::clone(self);
        std::thread::spawn(move || {
            let status = child.wait();
            done.store(true, Ordering::Release);
            // 자식이 남긴 손자가 파이프를 쥐고 있을 수 있다 — 출력은 잠깐만 더 기다린다.
            let deadline = Instant::now() + Duration::from_secs(2);
            for reader in readers {
                while !reader.is_finished() && Instant::now() < deadline {
                    std::thread::sleep(Duration::from_millis(20));
                }
            }
            out.lock().unwrap().finish();
            let code = status.ok().and_then(|s| s.code());
            let mut runs = rt.runs.lock().unwrap();
            if let Some(run) = runs.iter_mut().find(|r| r.seq == seq) {
                run.ended_at = Some(now_ms());
                run.exit = code;
                run.status = if run.stopped.load(Ordering::Acquire) {
                    RunStatus::Stopped
                } else if timed_out.load(Ordering::Acquire) {
                    RunStatus::Timeout
                } else if code == Some(0) {
                    RunStatus::Ok
                } else {
                    RunStatus::Failed
                };
            }
            // 끝난 것은 최근 `KEEP_RUNS`개만.
            let finished = runs.iter().filter(|r| r.status != RunStatus::Running).count();
            let mut extra = finished.saturating_sub(KEEP_RUNS);
            runs.retain(|r| {
                if extra > 0 && r.status != RunStatus::Running {
                    extra -= 1;
                    return false;
                }
                true
            });
        });
        Ok(view)
    }

    /// 실행 하나를 끊는다(그 클론에서 도는 것이어야 한다 — 다른 캐릭터 화면의 id로 남의 실행을 끊지 않게).
    pub fn stop(&self, root: &str, id: &str) -> Result<(), String> {
        let (pid, stopped) = {
            let runs = self.runs.lock().unwrap();
            let run = runs
                .iter()
                .find(|r| format!("r{}", r.seq) == id && same_root(&r.spec.root, root))
                .ok_or("repo-scripts-unknown-run")?;
            if run.status != RunStatus::Running {
                return Ok(());
            }
            (run.pid, run.stopped.clone())
        };
        stopped.store(true, Ordering::Release);
        crate::run_recipes::runner::terminate_pid(pid).map_err(|e| e.replace("run-recipe-", "repo-scripts-"))
    }

    /// 앱이 끝날 때 도는 것을 모두 끊는다.
    pub fn stop_all(&self) {
        let pids: Vec<(u32, Arc<AtomicBool>)> =
            self.runs.lock().unwrap().iter().filter(|r| r.status == RunStatus::Running).map(|r| (r.pid, r.stopped.clone())).collect();
        for (pid, stopped) in pids {
            stopped.store(true, Ordering::Release);
            let _ = crate::run_recipes::runner::terminate_pid(pid);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fed(chunks: &[&str]) -> Output {
        let mut o = Output::default();
        for c in chunks {
            o.feed(c);
        }
        o.finish();
        o
    }

    #[test]
    fn strips_ansi_and_overwrites_carriage_return_lines() {
        let o = fed(&["a \x1b[31mred\x1b[0m\n", "50%\r", "100%\r\n", "\x1b]0;title\x07done"]);
        assert_eq!(o.text(None), "a red\n100%\ndone");
        assert_eq!(o.total, 3);
    }

    #[test]
    fn keeps_last_lines_and_counts_dropped() {
        let mut o = Output::default();
        for i in 0..(MAX_LINES + 5) {
            o.feed(&format!("{i}\n"));
        }
        assert_eq!(o.dropped, 5);
        assert_eq!(o.text(Some(2)), format!("{}\n{}", MAX_LINES + 3, MAX_LINES + 4));
    }

    #[cfg(unix)]
    fn wait_done(rt: &Arc<Runtime>, root: &str) -> RunView {
        for _ in 0..200 {
            if rt.running_in(root).is_none() {
                return rt.runs_in(root).pop().unwrap();
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        panic!("run did not finish");
    }

    #[cfg(unix)]
    fn spec(root: &str, script: &str) -> Spec {
        Spec {
            agent_id: "a1".into(),
            agent_name: "Ada".into(),
            repo_key: "k".into(),
            root: root.into(),
            script_id: "s1".into(),
            label: "L".into(),
            script: script.into(),
            shell: Some("/bin/sh".into()),
            origin: "app".into(),
        }
    }

    #[cfg(unix)]
    #[test]
    fn runs_collects_output_and_rejects_a_second_run_in_the_same_clone() {
        let rt = Arc::new(Runtime::default());
        let dir = std::env::temp_dir();
        let root = dir.to_string_lossy().into_owned();
        rt.start(spec(&root, "echo out; echo err 1>&2; sleep 0.3; exit 3")).unwrap();
        assert_eq!(rt.start(spec(&root, "true")).unwrap_err(), "repo-scripts-running");
        let done = wait_done(&rt, &root);
        assert_eq!(done.status, RunStatus::Failed);
        assert_eq!(done.exit, Some(3));
        assert!(done.output.contains("out") && done.output.contains("err"), "{}", done.output);
        let ok = rt.start(spec(&root, "printf 'x\\ny'")).unwrap();
        assert_eq!(ok.status, RunStatus::Running);
        let done = wait_done(&rt, &root);
        assert_eq!((done.status, done.output.as_str()), (RunStatus::Ok, "x\ny"));
    }

    #[cfg(unix)]
    #[test]
    fn stop_marks_the_run_stopped() {
        let rt = Arc::new(Runtime::default());
        let root = std::env::temp_dir().to_string_lossy().into_owned();
        let run = rt.start(spec(&root, "sleep 30")).unwrap();
        assert_eq!(rt.stop("/elsewhere", &run.id).unwrap_err(), "repo-scripts-unknown-run");
        rt.stop(&root, &run.id).unwrap();
        assert_eq!(wait_done(&rt, &root).status, RunStatus::Stopped);
    }
}
