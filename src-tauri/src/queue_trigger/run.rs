// src-tauri/src/queue_trigger/run.rs
//
// 트리거 실행과 주기. 저장소 스크립트와 같은 방식(`repo_scripts::runtime::hidden_command`: `<셸> -lc`, 입력 닫힘, 새 세션,
// 사람에게 묻지 않는 git 환경)으로 큐 담당 캐릭터 저장소의 최상위 폴더에서 돈다(저장소가 아니면 그 작업 폴더). 저장소
// 스크립트의 "한 클론에 하나" 잠금과는 따로, **큐마다 하나**만 돈다.
// - stdout은 요청 줄을 읽으려고 원문 그대로(상한 `MAX_STDOUT`) 모으고, `{`로 시작하지 않는 줄과 stderr는 실행 로그로만 남긴다.
// - 끝나면(`conclude`): 종료 코드 0이 아니거나 시간 초과면 출력을 모두 버리고 실패로 센다(첫 실패는 알리고, `MAX_FAILURES`번
//   잇달아 실패하면 끄고 알린다). 0이면 본 key를 거르고 상한까지 `work_inbox_cli::add_trigger_request`로 요청을 넣는다.
//   넣은 것만 본 key가 된다. 그 사이 트리거나 큐가 꺼졌으면 아무것도 만들지 않는다(`discarded`).
// - 주기(`tick`): 켜진 트리거 중 큐도 켜진 것만, 예정 시각이 지났으면 한 번 돌리고 다음 시각을 직전 예정 시각에서 잇는다.
//   앱이 꺼져 있던 동안 놓친 회차는 몰아 돌리지 않고 한 번만 돈다. 앞 실행이 아직 돌면 그 회차는 건너뛰고 센다.
// - 시험(`test`): 요청을 만들지 않고 본 key도 바꾸지 않는다. 상태 폴더는 버릴 복사본을 준다(`OFFICE_TRIGGER_TEST=1`).
use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use super::output::{self, Candidate, InvalidLine};
use super::{schedule, TriggerState, MAX_FAILURES, MAX_PER_RUN, OFF_FAILURES};
use crate::repo_scripts::runtime::{hidden_command, Output};
use crate::types::now_ms;

/// 요청 줄을 읽으려고 모으는 stdout 상한. 넘친 뒤는 버린다(그 줄들은 다음 실행에 다시 나온다).
pub const MAX_STDOUT: usize = 1024 * 1024;
/// 실행 기록에 남기는 로그 꼬리 줄 수.
pub const LOG_LINES: usize = 60;
/// 주기 확인 간격.
pub const TICK: Duration = Duration::from_secs(20);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum RunStatus {
    Running,
    Ok,
    /// 종료 코드가 0이 아니거나, 띄우지 못했거나, 요청을 넣다 실패했다.
    Failed,
    Timeout,
    /// 사람이 멈췄거나 앱이 꺼졌다(실패로 세지 않는다).
    Stopped,
    /// 도는 사이 트리거나 큐가 꺼져 출력을 버렸다(실패로 세지 않는다).
    Discarded,
}

/// 만든 요청 하나.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Created {
    pub key: String,
    pub title: String,
    pub task_id: String,
}

/// 실행 하나. TS `QueueTriggerRun` 미러.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunRecord {
    pub id: String,
    pub root: String,
    /// `schedule` | `manual` | `test`.
    pub origin: String,
    pub started_at: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ended_at: Option<u64>,
    pub status: RunStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exit: Option<i32>,
    /// 실행 폴더.
    #[serde(default)]
    pub folder: String,
    #[serde(default)]
    pub created: Vec<Created>,
    /// 이미 본 key라 건너뛴 수.
    #[serde(default)]
    pub seen_skipped: u32,
    /// 상한을 넘겨 다음 실행으로 미룬 수.
    #[serde(default)]
    pub carried: u32,
    #[serde(default)]
    pub invalid_count: u32,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub invalid: Vec<InvalidLine>,
    /// 로그 꼬리(`{`로 시작하지 않는 stdout 줄과 stderr, 색 지움).
    #[serde(default)]
    pub log: String,
    /// 남기지 않은 앞 로그 줄 수.
    #[serde(default)]
    pub log_dropped: u64,
    /// stdout이 `MAX_STDOUT`을 넘겨 뒤를 버렸다.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub stdout_truncated: bool,
    /// 실패·버림의 까닭(띄우기 실패, 요청 넣기 실패, 꺼짐 …).
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub error: String,
    pub timeout_sec: u64,
}

impl RunRecord {
    fn new(root: &str, origin: &str, folder: &str, timeout: Duration) -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let started_at = now_ms();
        Self {
            id: format!("q{started_at}-{}", NEXT.fetch_add(1, Ordering::Relaxed) + 1),
            root: root.to_string(),
            origin: origin.to_string(),
            started_at,
            ended_at: None,
            status: RunStatus::Running,
            exit: None,
            folder: folder.to_string(),
            created: Vec::new(),
            seen_skipped: 0,
            carried: 0,
            invalid_count: 0,
            invalid: Vec::new(),
            log: String::new(),
            log_dropped: 0,
            stdout_truncated: false,
            error: String::new(),
            timeout_sec: timeout.as_secs(),
        }
    }
}

/// 시험 실행 결과: 만들어질 것 / 이미 본 key라 건너뛸 것 / 미룰 것 / 잘못된 줄. TS `QueueTriggerTest` 미러.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TestReport {
    pub run: RunRecord,
    pub would_create: Vec<Candidate>,
    pub seen: Vec<String>,
    pub carried: Vec<Candidate>,
}

/// 사람에게 알릴 일. 렌더러가 `queue-trigger-alert` 이벤트로 받아 앱 알림을 띄운다. TS `QueueTriggerAlert` 미러.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Alert {
    pub root: String,
    pub queue_name: String,
    /// `failed`(잇단 실패의 첫 번째) | `disabled`(`MAX_FAILURES`번 잇달아 실패해 껐다).
    pub kind: String,
    pub status: RunStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exit: Option<i32>,
    pub failures: u32,
    /// 까닭 한 줄(오류, 없으면 로그 마지막 줄).
    pub detail: String,
}

// ── 프로세스 ──

/// 실행에 필요한 것.
pub struct Exec {
    pub script: String,
    pub shell: Option<String>,
    pub folder: PathBuf,
    pub env: Vec<(String, String)>,
    pub timeout: Duration,
}

#[derive(Debug, Default)]
pub struct Captured {
    pub exit: Option<i32>,
    pub timed_out: bool,
    pub stopped: bool,
    pub stdout: String,
    pub stdout_truncated: bool,
    pub log: String,
    pub log_dropped: u64,
}

/// stdout 읽기: 원문을 상한까지 모으고, 요청 줄이 아닌 줄은 로그로도 보낸다.
struct StdoutSink {
    raw: Vec<u8>,
    truncated: bool,
    line: Vec<u8>,
}

impl StdoutSink {
    fn feed(&mut self, bytes: &[u8], log: &Mutex<Output>) {
        for &b in bytes {
            if b == b'\n' {
                self.flush_line(log);
            } else {
                self.line.push(b);
            }
        }
    }

    fn flush_line(&mut self, log: &Mutex<Output>) {
        let line = std::mem::take(&mut self.line);
        let text = String::from_utf8_lossy(&line);
        if !output::is_request_line(&text) {
            log.lock().unwrap().feed(&format!("{text}\n"));
        }
        if self.raw.len() + line.len() < MAX_STDOUT {
            self.raw.extend_from_slice(&line);
            self.raw.push(b'\n');
        } else {
            self.truncated = true;
        }
    }
}

/// 스크립트 하나를 끝날 때까지 돌린다(블로킹). `on_spawn`에 pid를 준다. `stop`이 서면 그룹째 끊는다.
pub fn execute(exec: &Exec, on_spawn: impl FnOnce(u32), stop: &AtomicBool) -> Result<Captured, String> {
    if !exec.folder.is_dir() {
        return Err(format!("queue-trigger-no-folder: {} is not a folder", exec.folder.display()));
    }
    let mut command = hidden_command(exec.shell.as_deref(), &exec.script, &exec.folder);
    command.envs(exec.env.iter().map(|(k, v)| (k.as_str(), v.as_str())));
    let mut child = command.spawn().map_err(|e| format!("queue-trigger-spawn-failed: {e}"))?;
    let pid = child.id();
    on_spawn(pid);
    let log = Arc::new(Mutex::new(Output::default()));
    let sink = Arc::new(Mutex::new(StdoutSink { raw: Vec::new(), truncated: false, line: Vec::new() }));
    let mut readers = Vec::new();
    if let Some(mut pipe) = child.stdout.take() {
        let (log, sink) = (log.clone(), sink.clone());
        readers.push(std::thread::spawn(move || {
            let mut buf = [0u8; 8192];
            loop {
                match pipe.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => sink.lock().unwrap().feed(&buf[..n], &log),
                }
            }
            let mut s = sink.lock().unwrap();
            if !s.line.is_empty() {
                s.flush_line(&log);
            }
        }));
    }
    if let Some(mut pipe) = child.stderr.take() {
        let log = log.clone();
        readers.push(std::thread::spawn(move || {
            let mut buf = [0u8; 8192];
            let mut pending: Vec<u8> = Vec::new();
            loop {
                match pipe.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        pending.extend_from_slice(&buf[..n]);
                        let cut = match std::str::from_utf8(&pending) {
                            Ok(_) => pending.len(),
                            Err(e) if e.error_len().is_none() => e.valid_up_to(),
                            Err(_) => pending.len(),
                        };
                        let text = String::from_utf8_lossy(&pending[..cut]).into_owned();
                        pending.drain(..cut);
                        log.lock().unwrap().feed(&text);
                    }
                }
            }
            if !pending.is_empty() {
                log.lock().unwrap().feed(&String::from_utf8_lossy(&pending));
            }
        }));
    }
    let began = Instant::now();
    let (mut timed_out, mut stopped) = (false, false);
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) => {}
            Err(_) => break None,
        }
        if !timed_out && !stopped {
            if stop.load(Ordering::Acquire) {
                stopped = true;
                let _ = crate::run_recipes::runner::terminate_pid(pid);
            } else if began.elapsed() >= exec.timeout {
                timed_out = true;
                let _ = crate::run_recipes::runner::terminate_pid(pid);
            }
        }
        std::thread::sleep(Duration::from_millis(50));
    };
    // 자식이 남긴 손자가 파이프를 쥐고 있을 수 있다 — 출력은 잠깐만 더 기다린다.
    let deadline = Instant::now() + Duration::from_secs(2);
    for reader in readers {
        while !reader.is_finished() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(20));
        }
    }
    let mut log = log.lock().unwrap();
    log.finish();
    let sink = sink.lock().unwrap();
    let lines: Vec<String> = log.text(None).lines().map(str::to_string).collect();
    let keep = lines.len().saturating_sub(LOG_LINES);
    Ok(Captured {
        exit: status.and_then(|s| s.code()),
        timed_out,
        stopped,
        stdout: String::from_utf8_lossy(&sink.raw).into_owned(),
        stdout_truncated: sink.truncated,
        log: lines[keep..].join("\n"),
        log_dropped: log.dropped + keep as u64,
    })
}

// ── 끝난 실행 정리(순수에 가깝다: 요청 넣기는 `create`로 받는다) ──

/// 실행 결과를 상태·기록에 반영한다. 알릴 일이 있으면 돌려준다(`queue_name`은 부르는 쪽이 채운다).
/// `still_on`이 false면(도는 사이 꺼짐) 아무것도 만들지 않는다.
pub(crate) fn conclude(
    state: &mut TriggerState,
    record: &mut RunRecord,
    result: Result<Captured, String>,
    still_on: bool,
    create: &mut dyn FnMut(&Candidate, usize) -> Result<String, String>,
) -> Option<Alert> {
    record.ended_at = Some(now_ms());
    let captured = match result {
        Ok(c) => {
            record.exit = c.exit;
            record.log = c.log.clone();
            record.log_dropped = c.log_dropped;
            record.stdout_truncated = c.stdout_truncated;
            record.status = if c.stopped {
                RunStatus::Stopped
            } else if c.timed_out {
                RunStatus::Timeout
            } else if c.exit == Some(0) {
                RunStatus::Ok
            } else {
                RunStatus::Failed
            };
            Some(c)
        }
        Err(e) => {
            record.status = RunStatus::Failed;
            record.error = e;
            None
        }
    };
    if record.status == RunStatus::Ok && !still_on {
        record.status = RunStatus::Discarded;
        record.error = "queue-trigger-turned-off: the trigger or its queue was turned off while it ran".into();
    }
    if record.status == RunStatus::Ok {
        let plan = output::plan(captured.as_ref().map(|c| c.stdout.as_str()).unwrap_or(""), &state.seen_set(), MAX_PER_RUN);
        record.seen_skipped = plan.seen.len() as u32;
        record.carried = plan.carried.len() as u32;
        record.invalid_count = plan.invalid_count;
        record.invalid = plan.invalid;
        for (i, c) in plan.create.iter().enumerate() {
            match create(c, i) {
                Ok(task_id) => {
                    state.mark_seen(&c.key);
                    record.created.push(super::run::Created { key: c.key.clone(), title: c.title.clone(), task_id });
                }
                Err(e) => {
                    // 넣지 못한 것과 그 뒤는 본 것으로 치지 않아 다음 실행에 다시 들어온다.
                    record.carried += (plan.create.len() - i) as u32;
                    record.status = RunStatus::Failed;
                    record.error = format!("queue-trigger-request-failed: {e}");
                    break;
                }
            }
        }
    }
    match record.status {
        RunStatus::Ok => {
            state.failures = 0;
            None
        }
        RunStatus::Failed | RunStatus::Timeout => {
            state.failures += 1;
            let kind = if state.failures >= MAX_FAILURES {
                state.off_reason = Some(OFF_FAILURES.to_string());
                state.next_at = None;
                "disabled"
            } else if state.failures == 1 {
                "failed"
            } else {
                return None;
            };
            let detail = if !record.error.is_empty() {
                record.error.clone()
            } else {
                record.log.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("").chars().take(300).collect()
            };
            Some(Alert { root: record.root.clone(), queue_name: String::new(), kind: kind.into(), status: record.status, exit: record.exit, failures: state.failures, detail })
        }
        _ => None,
    }
}

// ── 앱 안의 실행기 ──

/// 실행 폴더(큐 루트 업무의 저장소)와 셸(큐 담당 캐릭터).
#[derive(Debug, Clone)]
pub struct Place {
    pub folder: PathBuf,
    pub shell: Option<String>,
}

type Resolve = Box<dyn Fn(&str, Option<&serde_json::Value>) -> Result<Place, String> + Send + Sync>;

/// 앱이 거는 것: (담당, 큐 저장소) → 실행 폴더·셸, 바뀜 알림(`queue-triggers-changed`), 사람 알림(`queue-trigger-alert`).
pub struct Hooks {
    pub resolve: Resolve,
    pub changed: Box<dyn Fn(&str) + Send + Sync>,
    pub alert: Box<dyn Fn(&Alert) + Send + Sync>,
}

struct Live {
    record: RunRecord,
    pid: Option<u32>,
    stop: Arc<AtomicBool>,
}

#[derive(Default)]
pub struct Runner {
    app_data: OnceLock<PathBuf>,
    hooks: OnceLock<Hooks>,
    live: Mutex<HashMap<String, Live>>,
}

pub fn runner() -> &'static Arc<Runner> {
    static R: OnceLock<Arc<Runner>> = OnceLock::new();
    R.get_or_init(|| Arc::new(Runner::default()))
}

fn script_env(root: &str, state_dir: &Path, test: bool) -> Vec<(String, String)> {
    let mut env = vec![
        ("OFFICE_QUEUE_ID".to_string(), root.to_string()),
        ("OFFICE_TRIGGER_STATE".to_string(), state_dir.to_string_lossy().into_owned()),
    ];
    if test {
        env.push(("OFFICE_TRIGGER_TEST".into(), "1".into()));
    }
    env
}

/// `from` 폴더를 `to`에 그대로 복사한다(시험 실행에 버릴 상태 폴더를 준다). 없으면 빈 폴더.
fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    let Ok(entries) = std::fs::read_dir(from) else { return Ok(()) };
    for entry in entries.flatten() {
        let (src, dst) = (entry.path(), to.join(entry.file_name()));
        let kind = entry.file_type()?;
        if kind.is_dir() {
            copy_dir(&src, &dst)?;
        } else if kind.is_file() {
            std::fs::copy(&src, &dst)?;
        }
    }
    Ok(())
}

/// 시험 실행(앱·CLI 공용, 블로킹). 요청을 만들지 않고 본 key·상태 폴더를 바꾸지 않는다.
pub fn test_run(app_data: &Path, t: &super::Trigger, place: &Place, seen: &std::collections::HashSet<String>, on_spawn: impl FnOnce(u32), stop: &AtomicBool) -> TestReport {
    let mut record = RunRecord::new(&t.root, "test", &place.folder.to_string_lossy(), t.timeout());
    let scratch = std::env::temp_dir().join(format!("office-trigger-test-{}", uuid::Uuid::new_v4().simple()));
    let result = copy_dir(&super::script_state_dir(app_data, &t.root), &scratch).map_err(|e| format!("queue-trigger-state-copy-failed: {e}")).and_then(|()| {
        execute(
            &Exec { script: t.script.clone(), shell: place.shell.clone(), folder: place.folder.clone(), env: script_env(&t.root, &scratch, true), timeout: t.timeout() },
            on_spawn,
            stop,
        )
    });
    let _ = std::fs::remove_dir_all(&scratch);
    let mut state = TriggerState { root: t.root.clone(), seen: seen.iter().cloned().collect(), ..TriggerState::default() };
    let mut would = Vec::new();
    // 시험은 만들지 않는다: 만들 것을 모으기만 한다.
    let stdout = result.as_ref().map(|c| c.stdout.clone()).unwrap_or_default();
    conclude(&mut state, &mut record, result, true, &mut |c, _| {
        would.push(c.clone());
        Ok(String::new())
    });
    record.created.clear();
    let plan = output::plan(&stdout, seen, MAX_PER_RUN);
    let ok = record.status == RunStatus::Ok;
    TestReport {
        would_create: if ok { would } else { Vec::new() },
        seen: if ok { plan.seen } else { Vec::new() },
        carried: if ok { plan.carried } else { Vec::new() },
        run: record,
    }
}

impl Runner {
    /// 앱 시작 때 한 번: 데이터 폴더와 고리를 걸고 주기 스레드를 띄운다.
    pub fn init(self: &Arc<Self>, app_data: &Path, hooks: Hooks) {
        let _ = self.app_data.set(app_data.to_path_buf());
        let _ = self.hooks.set(hooks);
        let me = self.clone();
        let _ = std::thread::Builder::new().name("queue-trigger".into()).spawn(move || loop {
            std::thread::sleep(TICK);
            me.tick(now_ms());
        });
    }

    fn data(&self) -> Result<&PathBuf, String> {
        self.app_data.get().ok_or_else(|| "queue-trigger-not-ready".to_string())
    }

    fn changed(&self, root: &str) {
        if let Some(h) = self.hooks.get() {
            (h.changed)(root);
        }
    }

    pub fn running(&self, root: &str) -> Option<RunRecord> {
        self.live.lock().unwrap().get(root).map(|l| l.record.clone())
    }

    fn place_for(&self, root: &super::QueueRoot) -> Result<Place, String> {
        let agent = root.assignee.as_deref().ok_or("queue-trigger-no-assignee")?;
        let hooks = self.hooks.get().ok_or("queue-trigger-not-ready")?;
        (hooks.resolve)(agent, root.repo.as_ref())
    }

    /// 자리를 잡는다(큐마다 하나). 이미 돌면 Err.
    fn claim(&self, record: &RunRecord) -> Result<Arc<AtomicBool>, String> {
        let mut live = self.live.lock().unwrap();
        if live.contains_key(&record.root) {
            return Err("queue-trigger-running".into());
        }
        let stop = Arc::new(AtomicBool::new(false));
        live.insert(record.root.clone(), Live { record: record.clone(), pid: None, stop: stop.clone() });
        Ok(stop)
    }

    fn release(&self, root: &str) {
        self.live.lock().unwrap().remove(root);
    }

    fn set_pid(&self, root: &str, pid: u32) {
        if let Some(l) = self.live.lock().unwrap().get_mut(root) {
            l.pid = Some(pid);
        }
    }

    /// 켜진 트리거를 바로 한 번 돌린다(`manual`·`schedule`). 트리거와 큐가 켜져 있어야 한다. 시작한 실행을 돌려준다.
    pub fn start(self: &Arc<Self>, root: &str, origin: &str) -> Result<RunRecord, String> {
        let data = self.data()?.clone();
        let t = super::find(&data, root)?.ok_or("queue-trigger-unknown")?;
        let q = super::queue_root(&data, root).ok_or("queue-trigger-not-queue")?;
        if !super::is_enabled(&data, &t) {
            return Err("queue-trigger-disabled".into());
        }
        if !q.enabled {
            return Err("queue-trigger-queue-off".into());
        }
        let place = self.place_for(&q)?;
        let record = RunRecord::new(root, origin, &place.folder.to_string_lossy(), t.timeout());
        let stop = self.claim(&record)?;
        self.changed(root);
        let me = self.clone();
        let view = record.clone();
        std::thread::spawn(move || me.finish_run(data, t, q, place, record, stop));
        Ok(view)
    }

    fn finish_run(self: Arc<Self>, data: PathBuf, t: super::Trigger, q: super::QueueRoot, place: Place, mut record: RunRecord, stop: Arc<AtomicBool>) {
        let state_dir = super::script_state_dir(&data, &t.root);
        let result = std::fs::create_dir_all(&state_dir).map_err(|e| format!("queue-trigger-state-dir-failed: {e}")).and_then(|()| {
            let root = t.root.clone();
            execute(
                &Exec { script: t.script.clone(), shell: place.shell.clone(), folder: place.folder.clone(), env: script_env(&t.root, &state_dir, false), timeout: t.timeout() },
                |pid| self.set_pid(&root, pid),
                &stop,
            )
        });
        // 도는 사이 내용이 바뀌었거나(지문) 트리거·큐가 꺼졌으면 만들지 않는다.
        let still_on = super::find(&data, &t.root).ok().flatten().is_some_and(|now| now == t && super::is_enabled(&data, &now))
            && super::queue_root(&data, &t.root).is_some_and(|r| r.enabled);
        let base = chrono::Utc::now();
        let label = q.name.clone();
        let alert = super::with_state(&data, &t.root, |state| {
            let mut create = |c: &Candidate, i: usize| {
                // 나온 순서대로 수신함 파일 이름이 이어지게 1ms씩 민다.
                let at = base + chrono::Duration::milliseconds(i as i64);
                crate::work_inbox_cli::add_trigger_request(&data, &t.root, &c.title, &c.body, &label, at)
            };
            let alert = conclude(state, &mut record, result, still_on, &mut create);
            state.push_run(record.clone());
            alert
        });
        let alert = match alert {
            Ok(a) => a,
            Err(e) => {
                eprintln!("agent-office: queue trigger state not saved: {e}");
                None
            }
        };
        if let Some(mut alert) = alert {
            if alert.kind == "disabled" {
                let _ = super::auto_off(&data, &t.root);
            }
            alert.queue_name = q.name.clone();
            if let Some(h) = self.hooks.get() {
                (h.alert)(&alert);
            }
        }
        self.release(&t.root);
        self.changed(&t.root);
    }

    /// 앱에서 시험 실행(블로킹). 꺼져 있어도 돌릴 수 있다(켜기 전에 확인하려고). 그 큐가 도는 중이면 Err.
    pub fn test(&self, root: &str) -> Result<TestReport, String> {
        let data = self.data()?.clone();
        let t = super::find(&data, root)?.ok_or("queue-trigger-unknown")?;
        let q = super::queue_root(&data, root).ok_or("queue-trigger-not-queue")?;
        let place = self.place_for(&q)?;
        let record = RunRecord::new(root, "test", &place.folder.to_string_lossy(), t.timeout());
        let stop = self.claim(&record)?;
        self.changed(root);
        let seen = super::load_states(&data).states.into_iter().find(|s| s.root == root).map(|s| s.seen_set()).unwrap_or_default();
        let report = test_run(&data, &t, &place, &seen, |pid| self.set_pid(root, pid), &stop);
        self.release(root);
        self.changed(root);
        Ok(report)
    }

    /// 도는 실행을 끊는다.
    pub fn stop(&self, root: &str) -> Result<(), String> {
        let live = self.live.lock().unwrap();
        let l = live.get(root).ok_or("queue-trigger-not-running")?;
        l.stop.store(true, Ordering::Release);
        Ok(())
    }

    /// 앱이 끝날 때 도는 것을 모두 끊는다.
    pub fn stop_all(&self) {
        let live = self.live.lock().unwrap();
        for l in live.values() {
            l.stop.store(true, Ordering::Release);
            if let Some(pid) = l.pid {
                let _ = crate::run_recipes::runner::terminate_pid(pid);
            }
        }
    }

    /// 주기 한 번: 때가 된 트리거를 돌린다.
    pub fn tick(self: &Arc<Self>, now: u64) {
        let Ok(data) = self.data().cloned() else { return };
        let Ok(defs) = super::load(&data) else { return };
        for t in defs {
            if !super::is_enabled(&data, &t) || !super::queue_root(&data, &t.root).is_some_and(|q| q.enabled) {
                continue;
            }
            let Some(rule) = schedule::parse(&t.schedule) else { continue };
            let busy = self.live.lock().unwrap().contains_key(&t.root);
            let due = super::with_state(&data, &t.root, |s| match s.next_at {
                None => {
                    s.next_at = schedule::next_after(&rule, now, None);
                    false
                }
                Some(at) if at > now => false,
                Some(at) => {
                    s.next_at = schedule::next_after(&rule, now, Some(at));
                    if busy {
                        s.overlaps += 1;
                        s.last_overlap_at = Some(now);
                        false
                    } else {
                        true
                    }
                }
            });
            match due {
                Ok(true) => {
                    if let Err(e) = self.start(&t.root, "schedule") {
                        // 띄우기 전에 막힌 것(담당 없음 등)도 실패로 센다 — 저절로 꺼지게.
                        self.record_blocked(&data, &t, &e);
                    }
                }
                Ok(false) => {}
                Err(e) => eprintln!("agent-office: queue trigger state not saved: {e}"),
            }
        }
    }

    fn record_blocked(&self, data: &Path, t: &super::Trigger, error: &str) {
        if error == "queue-trigger-running" {
            return;
        }
        let mut record = RunRecord::new(&t.root, "schedule", "", t.timeout());
        let alert = super::with_state(data, &t.root, |state| {
            let alert = conclude(state, &mut record, Err(error.to_string()), true, &mut |_, _| Err("unreachable".into()));
            state.push_run(record.clone());
            alert
        });
        if let Ok(Some(mut alert)) = alert {
            if alert.kind == "disabled" {
                let _ = super::auto_off(data, &t.root);
            }
            alert.queue_name = super::queue_root(data, &t.root).map(|q| q.name).unwrap_or_default();
            if let Some(h) = self.hooks.get() {
                (h.alert)(&alert);
            }
        }
        self.changed(&t.root);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ok(stdout: &str) -> Result<Captured, String> {
        Ok(Captured { exit: Some(0), stdout: stdout.into(), ..Captured::default() })
    }

    fn failed(code: i32) -> Result<Captured, String> {
        Ok(Captured { exit: Some(code), stdout: r#"{"key":"k1","title":"T"}"#.into(), log: "boom".into(), ..Captured::default() })
    }

    fn rec() -> RunRecord {
        RunRecord::new("q-docs", "schedule", "/w", Duration::from_secs(600))
    }

    fn lines(n: usize) -> String {
        (1..=n).map(|i| format!(r#"{{"key":"k{i}","title":"T{i}"}}"#)).collect::<Vec<_>>().join("\n")
    }

    #[test]
    fn creates_new_keys_up_to_the_cap_and_carries_the_rest_to_the_next_run() {
        let mut state = TriggerState::default();
        let mut made = Vec::new();
        let mut create = |c: &Candidate, _: usize| {
            made.push(c.key.clone());
            Ok(format!("t-{}", c.key))
        };
        let mut r = rec();
        assert!(conclude(&mut state, &mut r, ok(&lines(25)), true, &mut create).is_none());
        assert_eq!((r.status, r.created.len(), r.carried), (RunStatus::Ok, MAX_PER_RUN, 5));
        assert_eq!(state.seen.len(), MAX_PER_RUN);
        // 다음 실행: 같은 출력에서 앞 20개는 본 것, 넘친 5개가 만들어진다.
        let mut r = rec();
        conclude(&mut state, &mut r, ok(&lines(25)), true, &mut create);
        assert_eq!((r.created.len(), r.seen_skipped, r.carried), (5, 20, 0));
        assert_eq!(made.len(), 25);
        assert_eq!(made[20..], ["k21", "k22", "k23", "k24", "k25"]);
    }

    #[test]
    fn a_failed_or_timed_out_run_makes_nothing_and_five_in_a_row_turn_it_off() {
        let mut state = TriggerState { next_at: Some(1), ..TriggerState::default() };
        let mut create = |_: &Candidate, _: usize| -> Result<String, String> { panic!("must not create") };
        let mut r = rec();
        let alert = conclude(&mut state, &mut r, failed(2), true, &mut create).unwrap();
        assert_eq!((alert.kind.as_str(), alert.failures, alert.detail.as_str(), r.status), ("failed", 1, "boom", RunStatus::Failed));
        assert!(r.created.is_empty() && state.seen.is_empty());
        let mut r = rec();
        let timeout = Ok(Captured { timed_out: true, stdout: lines(1), ..Captured::default() });
        assert!(conclude(&mut state, &mut r, timeout, true, &mut create).is_none(), "only the first failure is announced");
        assert_eq!(r.status, RunStatus::Timeout);
        for _ in 0..2 {
            assert!(conclude(&mut state, &mut rec(), Err("queue-trigger-spawn-failed: x".into()), true, &mut create).is_none());
        }
        let alert = conclude(&mut state, &mut rec(), failed(1), true, &mut create).unwrap();
        assert_eq!((alert.kind.as_str(), alert.failures), ("disabled", MAX_FAILURES));
        assert_eq!((state.off_reason.as_deref(), state.next_at), (Some(OFF_FAILURES), None));
        // 성공하면 다시 0부터 센다.
        let mut ok_create = |_: &Candidate, _: usize| Ok("t-1".to_string());
        conclude(&mut state, &mut rec(), ok(""), true, &mut ok_create);
        assert_eq!(state.failures, 0);
    }

    #[test]
    fn a_request_that_cannot_be_written_stays_unseen_and_counts_as_a_failure() {
        let mut state = TriggerState::default();
        let mut create = |c: &Candidate, _: usize| if c.key == "k2" { Err("disk full".to_string()) } else { Ok("t".to_string()) };
        let mut r = rec();
        let alert = conclude(&mut state, &mut r, ok(&lines(3)), true, &mut create).unwrap();
        assert_eq!(state.seen, ["k1"]);
        assert_eq!((r.status, r.carried, alert.kind.as_str()), (RunStatus::Failed, 2, "failed"));
        assert!(r.error.contains("disk full"));
    }

    #[test]
    fn output_of_a_run_whose_trigger_was_turned_off_meanwhile_is_discarded() {
        let mut state = TriggerState { failures: 2, ..TriggerState::default() };
        let mut create = |_: &Candidate, _: usize| -> Result<String, String> { panic!("must not create") };
        let mut r = rec();
        assert!(conclude(&mut state, &mut r, ok(&lines(2)), false, &mut create).is_none());
        assert_eq!((r.status, state.failures), (RunStatus::Discarded, 2));
    }

    #[cfg(unix)]
    #[test]
    fn execute_reads_requests_logs_the_rest_and_times_out() {
        let dir = std::env::temp_dir();
        let stop = AtomicBool::new(false);
        let exec = |script: &str, timeout: Duration| Exec {
            script: script.into(),
            shell: Some("/bin/sh".into()),
            folder: dir.clone(),
            env: vec![("OFFICE_QUEUE_ID".into(), "q-x".into())],
            timeout,
        };
        let c = execute(&exec(r#"echo "== start"; echo '{"key":"a","title":"A"}'; echo "q=$OFFICE_QUEUE_ID" 1>&2"#, Duration::from_secs(30)), |_| {}, &stop).unwrap();
        assert_eq!(c.exit, Some(0));
        assert!(c.stdout.contains(r#"{"key":"a""#), "{}", c.stdout);
        assert!(c.log.contains("== start") && c.log.contains("q=q-x") && !c.log.contains("\"key\""), "{}", c.log);
        let c = execute(&exec("echo begin; sleep 30", Duration::from_millis(300)), |_| {}, &stop).unwrap();
        assert!(c.timed_out && c.log.contains("begin"));
    }

    /// 앱 실행기 하나로 끝까지: 켜기 → 지금 실행 → 수신함 요청(요청자 트리거) → 본 key → 주기 → 잇단 실패로 꺼짐.
    /// 실행기는 프로세스에 하나라 `init`을 부르는 테스트는 이것뿐이어야 한다.
    #[cfg(unix)]
    #[test]
    fn the_app_runner_makes_requests_remembers_keys_and_turns_off_after_repeated_failures() {
        use crate::queue_trigger as qt;
        let data = qt::tests::data_with_queue(true, "a1");
        let alerts = Arc::new(Mutex::new(Vec::<Alert>::new()));
        let seen_alerts = alerts.clone();
        runner().init(
            &data,
            Hooks {
                resolve: Box::new(|_, _| Ok(Place { folder: std::env::temp_dir(), shell: Some("/bin/sh".into()) })),
                changed: Box::new(|_| {}),
                alert: Box::new(move |a| seen_alerts.lock().unwrap().push(a.clone())),
            },
        );
        let wait = |root: &str| {
            for _ in 0..200 {
                if runner().running(root).is_none() {
                    return qt::runs(&data, root).pop().unwrap();
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            panic!("run did not finish");
        };
        let script = |body: &str| qt::Change { script: Some(body.into()), schedule: Some("30m".into()), timeout_min: None };
        qt::set(&data, "q-docs", &script(r#"echo '{"key":"a","title":"Page A","body":"https://x/a"}'; echo '{"key":"b","title":"Page B"}'"#), "a1").unwrap();
        assert_eq!(runner().start("q-docs", "manual").unwrap_err(), "queue-trigger-disabled");
        qt::set_enabled(&data, "q-docs", true).unwrap();
        runner().start("q-docs", "manual").unwrap();
        let run = wait("q-docs");
        assert_eq!((run.status, run.created.len()), (RunStatus::Ok, 2), "{run:?}");
        let inbox = crate::persistence::work_inbox::scan(&data.join("work-inbox"), std::time::SystemTime::now()).unwrap();
        assert_eq!(inbox.iter().map(|e| e.title.as_str()).collect::<Vec<_>>(), ["Page A", "Page B"]);
        let q = inbox[0].queue.clone().unwrap();
        assert_eq!((q.root.as_str(), q.requester_kind.as_deref(), q.requester_label.as_deref()), ("q-docs", Some("trigger"), Some("Docs")));
        assert_eq!(qt::view(&data, "q-docs").unwrap().unwrap().seen_count, 2);
        // 주기: 예정 시각이 지났으면 돈다. 같은 key는 다시 만들지 않는다.
        qt::with_state(&data, "q-docs", |s| s.next_at = Some(1)).unwrap();
        runner().tick(crate::types::now_ms());
        let run = wait("q-docs");
        assert_eq!((run.origin.as_str(), run.created.len(), run.seen_skipped), ("schedule", 0, 2));
        assert!(qt::view(&data, "q-docs").unwrap().unwrap().next_at.unwrap() > crate::types::now_ms());
        // 큐가 꺼지면 돌지 않는다.
        qt::tests::write_board(&data, false, "a1");
        assert_eq!(runner().start("q-docs", "manual").unwrap_err(), "queue-trigger-queue-off");
        qt::tests::write_board(&data, true, "a1");
        // 잇단 실패: 첫 번째와 다섯 번째(꺼짐)만 알린다.
        qt::set(&data, "q-docs", &script("echo nope >&2; exit 4"), "a1").unwrap();
        qt::set_enabled(&data, "q-docs", true).unwrap();
        for _ in 0..qt::MAX_FAILURES {
            runner().start("q-docs", "manual").unwrap();
            wait("q-docs");
        }
        let kinds: Vec<(String, u32)> = alerts.lock().unwrap().iter().map(|a| (a.kind.clone(), a.failures)).collect();
        assert_eq!(kinds, [("failed".to_string(), 1), ("disabled".to_string(), qt::MAX_FAILURES)]);
        assert_eq!(alerts.lock().unwrap()[0].detail, "nope");
        let v = qt::view(&data, "q-docs").unwrap().unwrap();
        assert_eq!((v.enabled, v.off_reason.as_deref()), (false, Some(qt::OFF_FAILURES)));
        assert_eq!(crate::persistence::work_inbox::scan(&data.join("work-inbox"), std::time::SystemTime::now()).unwrap().len(), 2, "failed runs make nothing");
        let _ = std::fs::remove_dir_all(data);
    }

    #[cfg(unix)]
    #[test]
    fn test_run_reports_what_would_be_made_without_touching_the_state_folder() {
        let data = std::env::temp_dir().join(format!("queue-trigger-run-{}", uuid::Uuid::new_v4()));
        let state_dir = crate::queue_trigger::script_state_dir(&data, "q-docs");
        std::fs::create_dir_all(&state_dir).unwrap();
        std::fs::write(state_dir.join("cursor"), "1\n").unwrap();
        let t = crate::queue_trigger::Trigger {
            root: "q-docs".into(),
            script: r#"cat "$OFFICE_TRIGGER_STATE/cursor"; echo 2 > "$OFFICE_TRIGGER_STATE/cursor"; echo "{\"key\":\"old\",\"title\":\"O\"}"; echo "{\"key\":\"new\",\"title\":\"N\"}"; echo "{bad"; echo "test=$OFFICE_TRIGGER_TEST""#.into(),
            schedule: "every 30m".into(),
            timeout_min: None,
            by: "h".into(),
            updated_at: 1,
        };
        let place = Place { folder: std::env::temp_dir(), shell: Some("/bin/sh".into()) };
        let seen: std::collections::HashSet<String> = ["old".to_string()].into();
        let report = test_run(&data, &t, &place, &seen, |_| {}, &AtomicBool::new(false));
        assert_eq!(report.run.status, RunStatus::Ok, "{report:?}");
        assert_eq!(report.would_create.iter().map(|c| c.key.as_str()).collect::<Vec<_>>(), ["new"]);
        assert_eq!(report.seen, ["old"]);
        assert_eq!(report.run.invalid_count, 1);
        assert!(report.run.log.contains("test=1") && report.run.log.lines().next() == Some("1"), "{}", report.run.log);
        assert_eq!(std::fs::read_to_string(state_dir.join("cursor")).unwrap(), "1\n", "the real state folder is untouched");
        let _ = std::fs::remove_dir_all(data);
    }
}
