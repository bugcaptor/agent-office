// src-tauri/src/repo_scripts/runtime.rs
//
// 저장소 스크립트 실행. 캐릭터 PTY에 쓰지 않고 별도 프로세스(`<셸> -lc <스크립트>`, 입력 닫힘)로 띄워
// 표준 출력·오류를 줄 단위로 모은다. 같은 클론(저장소 최상위)에서는 한 번에 하나만 돈다.
// - 제한 시간은 스크립트마다(기본 10분). 넘기면 프로세스 그룹째 끊고 `timeout`.
// - 정상 종료가 아니면(실패·시간 초과·중지) 저장소 상태를 한 번 본다(`repo_state`): 진행 중인 병합·rebase,
//   남은 `index.lock`, 충돌·바뀐 파일 수, upstream과의 차이. 고치지 않고 보여 주기만 한다.
// - 끝난 실행은 최근 `KEEP_RUNS`개를 `<app_data>/repo-scripts-runs.json`에 남긴다(앱을 다시 켜도 보인다).
// - 끝날 때 `on_finish`(앱이 건 알림)를 부른다.
use std::collections::VecDeque;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::types::now_ms;

/// 스크립트에 따로 정하지 않았을 때의 제한 시간(분).
pub const DEFAULT_TIMEOUT_MIN: u32 = 10;
pub const MAX_TIMEOUT_MIN: u32 = 60;
/// 끝난 실행의 출력은 마지막 이만큼 줄만 둔다.
const MAX_LINES: usize = 1000;
/// 한 줄 상한(진행 표시처럼 줄바꿈 없이 쏟아지는 출력).
const MAX_LINE_CHARS: usize = 2000;
/// 실행 중일 때 보이는 꼬리 줄 수.
pub const TAIL_LINES: usize = 15;
/// 끝난 실행은 이만큼만 기억한다(오래된 것부터 버린다).
const KEEP_RUNS: usize = 30;
const RUNS_FILE: &str = "repo-scripts-runs.json";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum RunStatus {
    Running,
    Ok,
    Failed,
    Stopped,
    Timeout,
}

/// 사람이 부탁한 실패 설명(LLM 한 번 호출).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Explanation {
    /// `pending` | `done` | `failed`.
    pub state: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub text: String,
    /// 답한 곳(`claude`·`codex`·`openrouter` …).
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub source: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub error: String,
}

/// 실행 하나를 화면에 보이는 모양. TS `RepoScriptRun` 미러.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ended_at: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exit: Option<i32>,
    pub status: RunStatus,
    /// 끝났으면 남긴 출력 전부, 실행 중이면 꼬리(`TAIL_LINES`)만.
    pub output: String,
    /// 지금까지 받은 줄 수.
    pub lines: u64,
    /// 남기지 않고 버린 앞 줄 수.
    pub dropped: u64,
    pub timeout_sec: u64,
    /// 정상 종료가 아닐 때 본 저장소 상태(`merge`·`rebase`·`index-lock`·`conflicts:N`·`dirty:N`·`ahead:N`·`behind:N` …).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub repo_state: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub explanation: Option<Explanation>,
    /// 캐릭터에게 맡긴 시각.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub handed_off_at: Option<u64>,
}

impl RunView {
    /// 알림·웹 경고가 필요한 끝남(사람이 직접 멈춘 것은 뺀다).
    pub fn is_alert(&self) -> bool {
        matches!(self.status, RunStatus::Failed | RunStatus::Timeout)
    }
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
    pub timeout: Duration,
}

/// 줄 모으기: ANSI 제어열을 지우고 `\r`만 온 줄은 덮어쓴다(진행 표시).
#[derive(Default)]
pub(crate) struct Output {
    lines: VecDeque<String>,
    current: String,
    pub(crate) total: u64,
    pub(crate) dropped: u64,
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
    pub(crate) fn feed(&mut self, text: &str) {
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

    pub(crate) fn finish(&mut self) {
        if !self.current.is_empty() {
            self.push_line();
        }
    }

    pub(crate) fn text(&self, tail: Option<usize>) -> String {
        let mut all: Vec<&str> = self.lines.iter().map(String::as_str).collect();
        if !self.current.is_empty() {
            all.push(&self.current);
        }
        let from = tail.map_or(0, |n| all.len().saturating_sub(n));
        all[from..].join("\n")
    }
}

/// 도는 실행.
struct Live {
    id: String,
    spec: Spec,
    started_at: u64,
    pid: u32,
    out: Arc<Mutex<Output>>,
    stopped: Arc<AtomicBool>,
}

impl Live {
    fn view(&self) -> RunView {
        let out = self.out.lock().unwrap();
        RunView {
            id: self.id.clone(),
            agent_id: self.spec.agent_id.clone(),
            agent_name: self.spec.agent_name.clone(),
            repo_key: self.spec.repo_key.clone(),
            root: self.spec.root.clone(),
            script_id: self.spec.script_id.clone(),
            label: self.spec.label.clone(),
            script: self.spec.script.clone(),
            origin: self.spec.origin.clone(),
            started_at: self.started_at,
            ended_at: None,
            exit: None,
            status: RunStatus::Running,
            output: out.text(Some(TAIL_LINES)),
            lines: out.total + u64::from(!out.current.is_empty()),
            dropped: out.dropped,
            timeout_sec: self.spec.timeout.as_secs(),
            repo_state: Vec::new(),
            explanation: None,
            handed_off_at: None,
        }
    }
}

#[derive(Default, Serialize, Deserialize)]
struct RunsFile {
    #[serde(default)]
    runs: Vec<RunView>,
}

type FinishHook = Box<dyn Fn(&RunView) + Send + Sync>;

#[derive(Default)]
pub struct Runtime {
    live: Mutex<Vec<Live>>,
    /// 끝난 실행(오래된 것부터).
    done: Mutex<Vec<RunView>>,
    store: Mutex<Option<PathBuf>>,
    next: AtomicU64,
    on_finish: OnceLock<FinishHook>,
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

/// 실행이 끝난 뒤 저장소 상태(블로킹 — git을 부른다). 고치지 않고 이름표만 돌려준다.
pub fn repo_state(root: &Path) -> Vec<String> {
    let git = |args: &[&str]| -> Option<String> {
        let out = Command::new("git")
            .args(args)
            .current_dir(root)
            .env("GIT_OPTIONAL_LOCKS", "0")
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output()
            .ok()?;
        out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
    };
    let mut state = Vec::new();
    if let Some(dir) = git(&["rev-parse", "--absolute-git-dir"]) {
        let dir = PathBuf::from(dir.trim());
        for (file, name) in [
            ("MERGE_HEAD", "merge"),
            ("rebase-merge", "rebase"),
            ("rebase-apply", "rebase"),
            ("CHERRY_PICK_HEAD", "cherry-pick"),
            ("REVERT_HEAD", "revert"),
            ("BISECT_LOG", "bisect"),
            ("index.lock", "index-lock"),
        ] {
            if dir.join(file).exists() && !state.iter().any(|s| s == name) {
                state.push(name.to_string());
            }
        }
    }
    if let Some(status) = git(&["status", "--porcelain=v2", "--branch"]) {
        let (mut conflicts, mut dirty) = (0, 0);
        for line in status.lines() {
            if let Some(ab) = line.strip_prefix("# branch.ab ") {
                for part in ab.split_whitespace() {
                    match part.split_at(1) {
                        ("+", n) if n != "0" => state.push(format!("ahead:{n}")),
                        ("-", n) if n != "0" => state.push(format!("behind:{n}")),
                        _ => {}
                    }
                }
            } else if line == "# branch.head (detached)" {
                state.push("detached".into());
            } else if line.starts_with("u ") {
                conflicts += 1;
            } else if line.starts_with("1 ") || line.starts_with("2 ") || line.starts_with("? ") {
                dirty += 1;
            }
        }
        if conflicts > 0 {
            state.push(format!("conflicts:{conflicts}"));
        }
        if dirty > 0 {
            state.push(format!("dirty:{dirty}"));
        }
    }
    state
}

/// 사람이 없는 실행용 명령: `<셸> -lc <스크립트>`를 `root`에서, 입력 닫힘·출력 파이프·자격 증명/편집기/페이저 묻지 않음,
/// 새 세션(유닉스, 그룹째 끊을 수 있게)·창 없음(윈도). 저장소 스크립트와 큐 트리거(`queue_trigger::run`)가 같이 쓴다.
pub(crate) fn hidden_command(shell: Option<&str>, script: &str, root: &Path) -> Command {
    let (program, args) = crate::run_recipes::runner::command_for_shell(shell, script);
    let mut command = Command::new(program);
    command
        .args(args)
        .current_dir(root)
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
        // SAFETY: setsid는 fork 뒤 async-signal-safe하며 할당하지 않는다. 중지·시간 초과 때 그룹째 끝내고,
        // 제어 터미널이 없어 ssh 등이 /dev/tty로 묻지 못한다.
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
    command
}

impl Runtime {
    /// 앱 시작 때 한 번: 기록 파일 자리와 끝남 알림을 건다. 남은 기록을 읽는다.
    pub fn init(&self, app_data: &Path, on_finish: FinishHook) {
        let path = app_data.join(RUNS_FILE);
        let file: RunsFile = std::fs::read(&path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        {
            let mut done = self.done.lock().unwrap();
            // 앱이 꺼질 때 돌던 것은 그 뒤를 모른다 — 중지로 본다.
            *done = file
                .runs
                .into_iter()
                .map(|mut r| {
                    if r.status == RunStatus::Running {
                        r.status = RunStatus::Stopped;
                    }
                    r
                })
                .collect();
        }
        *self.store.lock().unwrap() = Some(path);
        let _ = self.on_finish.set(on_finish);
    }

    fn save(&self) {
        let Some(path) = self.store.lock().unwrap().clone() else { return };
        let runs = self.done.lock().unwrap().clone();
        let Ok(bytes) = serde_json::to_vec(&RunsFile { runs }) else { return };
        let tmp = path.with_extension(format!("{}.tmp", std::process::id()));
        if std::fs::write(&tmp, bytes).is_ok() && std::fs::rename(&tmp, &path).is_err() {
            let _ = std::fs::remove_file(&tmp);
        }
    }

    /// 그 클론에서 도는 실행.
    pub fn running_in(&self, root: &str) -> Option<RunView> {
        self.live.lock().unwrap().iter().find(|r| same_root(&r.spec.root, root)).map(Live::view)
    }

    /// 그 클론의 실행들(오래된 것부터, 도는 것이 맨 뒤).
    pub fn runs_in(&self, root: &str) -> Vec<RunView> {
        let mut out: Vec<RunView> = self.done.lock().unwrap().iter().filter(|r| same_root(&r.root, root)).cloned().collect();
        out.extend(self.live.lock().unwrap().iter().filter(|r| same_root(&r.spec.root, root)).map(Live::view));
        out
    }

    /// 그 클론의 끝난 실행 하나.
    pub fn finished(&self, root: &str, id: &str) -> Option<RunView> {
        self.done.lock().unwrap().iter().find(|r| r.id == id && same_root(&r.root, root)).cloned()
    }

    /// 끝난 실행 하나를 고치고 저장한다.
    pub fn update(&self, id: &str, f: impl FnOnce(&mut RunView)) -> Option<RunView> {
        let out = {
            let mut done = self.done.lock().unwrap();
            let run = done.iter_mut().find(|r| r.id == id)?;
            f(run);
            run.clone()
        };
        self.save();
        Some(out)
    }

    /// 캐릭터마다 마지막 끝난 실행이 경고할 것이면 그 실행(웹 캐릭터 목록 표시).
    pub fn alerts(&self) -> std::collections::HashMap<String, RunView> {
        let mut last: std::collections::HashMap<String, RunView> = std::collections::HashMap::new();
        for r in self.done.lock().unwrap().iter() {
            last.insert(r.agent_id.clone(), r.clone());
        }
        last.retain(|_, r| r.is_alert());
        last
    }

    pub fn start(self: &Arc<Self>, spec: Spec) -> Result<RunView, String> {
        if !Path::new(&spec.root).is_dir() {
            return Err("repo-scripts-no-folder".into());
        }
        let mut live = self.live.lock().unwrap();
        if live.iter().any(|r| same_root(&r.spec.root, &spec.root)) {
            return Err("repo-scripts-running".into());
        }
        let mut command = hidden_command(spec.shell.as_deref(), &spec.script, Path::new(&spec.root));
        let mut child = command.spawn().map_err(|e| format!("repo-scripts-spawn-failed: {e}"))?;
        let pid = child.id();
        let started_at = now_ms();
        let id = format!("r{started_at}-{}", self.next.fetch_add(1, Ordering::Relaxed) + 1);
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
        let timeout = spec.timeout;
        let run = Live { id: id.clone(), spec, started_at, pid, out: out.clone(), stopped: stopped.clone() };
        let view = run.view();
        live.push(run);
        drop(live);

        let timed_out = Arc::new(AtomicBool::new(false));
        let done = Arc::new(AtomicBool::new(false));
        {
            let (timed_out, done, stopped) = (timed_out.clone(), done.clone(), stopped.clone());
            std::thread::spawn(move || {
                let began = Instant::now();
                while !done.load(Ordering::Acquire) {
                    if began.elapsed() >= timeout && !stopped.load(Ordering::Acquire) {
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
            let code = status.ok().and_then(|s| s.code());
            let Some((root, was_stopped)) = rt.live.lock().unwrap().iter().find(|r| r.id == id).map(|r| (r.spec.root.clone(), r.stopped.load(Ordering::Acquire))) else { return };
            let status = if was_stopped {
                RunStatus::Stopped
            } else if timed_out.load(Ordering::Acquire) {
                RunStatus::Timeout
            } else if code == Some(0) {
                RunStatus::Ok
            } else {
                RunStatus::Failed
            };
            // 저장소 상태를 보는 동안에도 이 클론은 바쁜 것으로 둔다(다음 실행이 끼어들지 않게).
            let repo_state = if status == RunStatus::Ok { Vec::new() } else { repo_state(Path::new(&root)) };
            let run = {
                let mut live = rt.live.lock().unwrap();
                let Some(i) = live.iter().position(|r| r.id == id) else { return };
                live.remove(i)
            };
            run.out.lock().unwrap().finish();
            let mut view = run.view();
            view.output = run.out.lock().unwrap().text(None);
            view.ended_at = Some(now_ms());
            view.exit = code;
            view.status = status;
            view.repo_state = repo_state;
            {
                let mut done = rt.done.lock().unwrap();
                done.push(view.clone());
                let extra = done.len().saturating_sub(KEEP_RUNS);
                done.drain(..extra);
            }
            rt.save();
            if let Some(hook) = rt.on_finish.get() {
                hook(&view);
            }
        });
        Ok(view)
    }

    /// 실행 하나를 끊는다(그 클론에서 도는 것이어야 한다 — 다른 캐릭터 화면의 id로 남의 실행을 끊지 않게).
    pub fn stop(&self, root: &str, id: &str) -> Result<(), String> {
        let (pid, stopped) = {
            let live = self.live.lock().unwrap();
            match live.iter().find(|r| r.id == id && same_root(&r.spec.root, root)) {
                Some(run) => (run.pid, run.stopped.clone()),
                None if self.finished(root, id).is_some() => return Ok(()),
                None => return Err("repo-scripts-unknown-run".into()),
            }
        };
        stopped.store(true, Ordering::Release);
        crate::run_recipes::runner::terminate_pid(pid).map_err(|e| e.replace("run-recipe-", "repo-scripts-"))
    }

    /// 앱이 끝날 때 도는 것을 모두 끊는다.
    pub fn stop_all(&self) {
        let pids: Vec<(u32, Arc<AtomicBool>)> = self.live.lock().unwrap().iter().map(|r| (r.pid, r.stopped.clone())).collect();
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
            timeout: Duration::from_secs(60),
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

    #[cfg(unix)]
    #[test]
    fn timeout_kills_the_group_and_failures_reach_the_hook_and_the_file() {
        let data = std::env::temp_dir().join(format!("repo-scripts-rt-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&data).unwrap();
        let rt = Arc::new(Runtime::default());
        let seen = Arc::new(Mutex::new(Vec::new()));
        let seen2 = seen.clone();
        rt.init(&data, Box::new(move |r| seen2.lock().unwrap().push((r.label.clone(), r.status))));
        let root = data.to_string_lossy().into_owned();
        rt.start(Spec { timeout: Duration::from_millis(300), ..spec(&root, "echo begin; sleep 30") }).unwrap();
        let done = wait_done(&rt, &root);
        assert_eq!(done.status, RunStatus::Timeout);
        assert!(done.is_alert() && done.output.contains("begin"));
        assert_eq!(seen.lock().unwrap().as_slice(), &[("L".to_string(), RunStatus::Timeout)]);
        assert_eq!(rt.alerts().get("a1").map(|r| r.id.clone()), Some(done.id.clone()));
        // 다시 켠 앱도 기록을 본다.
        let again = Runtime::default();
        again.init(&data, Box::new(|_| {}));
        assert_eq!(again.runs_in(&root).len(), 1);
        let _ = std::fs::remove_dir_all(data);
    }

    #[test]
    fn repo_state_names_unfinished_git_work() {
        let dir = std::env::temp_dir().join(format!("repo-scripts-state-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let ok = Command::new("git").args(["init", "-q"]).current_dir(&dir).status().map(|s| s.success()).unwrap_or(false);
        assert!(ok, "git init");
        assert!(repo_state(&dir).is_empty());
        std::fs::write(dir.join("a.txt"), "x").unwrap();
        std::fs::write(dir.join(".git/index.lock"), "").unwrap();
        std::fs::write(dir.join(".git/MERGE_HEAD"), "0000000000000000000000000000000000000000\n").unwrap();
        let state = repo_state(&dir);
        assert!(state.contains(&"index-lock".to_string()) && state.contains(&"merge".to_string()), "{state:?}");
        assert!(state.contains(&"dirty:1".to_string()), "{state:?}");
        let _ = std::fs::remove_dir_all(dir);
    }
}
