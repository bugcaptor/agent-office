// src-tauri/src/queue_trigger/mod.rs
//
// 작업 큐 트리거: 큐 루트에 셸 스크립트를 붙여 앱이 주기마다 돌리고, 그 stdout(JSON Lines, `output.rs`)으로 큐 요청을
// 만든다. 만든 요청은 렌더러 큐 실행기(`queueRunner.ts`)가 다른 요청과 똑같이 담당 캐릭터의 새 세션으로 소비한다.
// 무엇을 언제 일으킬지는 스크립트가, 할 일은 큐 루트 본문이 정한다 — 앱에는 소스 특화 개념을 두지 않는다.
//
// - 정의(본문·주기·제한 시간)는 이 머신에만 둔다(`<app_data>/queue-triggers/triggers.json`, 연동 동기화 없음). 사람은
//   앱에서, 에이전트는 `office-task trigger`(`cli.rs`)로 쓴다. 세션 샌드박스에는 이 폴더만 열어 준다.
// - **켜기는 사람만 앱에서 한다**(저장소 스크립트와 같은 모델). 켜짐은 `<app_data>/queue-triggers-approved.json`에
//   (루트 id, 지문)으로 남는다. 지문은 본문·주기·제한 시간·고친 시각·**큐 담당**으로 만들어, 누가 무엇을 고치든(같은
//   내용으로 되돌려도) 또는 큐 담당이 바뀌면(다른 저장소에서 돌게 되면) 꺼진다. CLI는 이 파일을 쓰지 않는다.
// - 실행 상태(본 key·연속 실패 수·다음 시각·최근 실행)는 앱만 쓰는 `<app_data>/queue-triggers-state.json`에,
//   스크립트가 쓰는 큐별 상태 폴더는 `<app_data>/queue-trigger-state/<루트 id>/`(`OFFICE_TRIGGER_STATE`)에 둔다.
// - 큐 루트 정보(켜짐·담당·이름)는 렌더러가 저장한 `work-items.json`에서 읽는다. 큐가 꺼져 있으면 돌지 않는다.
// 실행·주기는 `run.rs`.
pub mod cli;
pub mod output;
pub mod run;
pub mod schedule;

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use crate::types::now_ms;

pub use output::{Candidate, InvalidLine};
pub use run::{runner, RunRecord, RunStatus, TestReport};

const DEFS_DIR: &str = "queue-triggers";
const DEFS_FILE: &str = "triggers.json";
const APPROVED_FILE: &str = "queue-triggers-approved.json";
const STATE_FILE: &str = "queue-triggers-state.json";
const SCRIPT_STATE_DIR: &str = "queue-trigger-state";

pub const MAX_SCRIPT: usize = 16 * 1024;
/// 한 실행이 만드는 요청 상한. 넘친 것은 다음 실행으로 미룬다.
pub const MAX_PER_RUN: usize = 20;
/// 이만큼 잇달아 실패하면 끈다.
pub const MAX_FAILURES: u32 = 5;
/// 큐마다 기억하는 실행 수(최근 것이 뒤).
pub const KEEP_RUNS: usize = 20;
/// 큐마다 기억하는 본 key 수. 넘치면 오래된 것부터 잊는다.
pub const MAX_SEEN: usize = 10_000;
pub const DEFAULT_TIMEOUT_MIN: u32 = crate::repo_scripts::runtime::DEFAULT_TIMEOUT_MIN;
pub const MAX_TIMEOUT_MIN: u32 = crate::repo_scripts::runtime::MAX_TIMEOUT_MIN;

/// 연속 실패로 저절로 꺼졌을 때 `offReason`.
pub const OFF_FAILURES: &str = "failures";
/// 켰던 뒤 내용·큐 담당이 바뀌어 꺼졌을 때 `offReason`.
pub const OFF_CHANGED: &str = "changed";

/// 트리거 정의(파일에 저장되는 모양). TS `QueueTrigger` 미러.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Trigger {
    /// 큐 루트 업무 id.
    pub root: String,
    pub script: String,
    /// 주기 정규형(`every 30m`·`daily 09:00`·`weekly mon,wed 09:00`).
    pub schedule: String,
    /// 제한 시간(분, 1~60). 없으면 `DEFAULT_TIMEOUT_MIN`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub timeout_min: Option<u32>,
    /// 만든·고친 쪽(`human` 또는 캐릭터 id).
    #[serde(default)]
    pub by: String,
    #[serde(default)]
    pub updated_at: u64,
}

impl Trigger {
    pub fn timeout(&self) -> std::time::Duration {
        std::time::Duration::from_secs(u64::from(self.timeout_min.unwrap_or(DEFAULT_TIMEOUT_MIN)) * 60)
    }
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct DefsFile {
    #[serde(default = "one")]
    version: u32,
    #[serde(default)]
    triggers: Vec<Trigger>,
}

fn one() -> u32 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Approval {
    root: String,
    hash: String,
    at: u64,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct ApprovedFile {
    #[serde(default)]
    approved: Vec<Approval>,
}

/// 큐 하나의 실행 상태(앱만 쓴다).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TriggerState {
    pub root: String,
    /// 요청을 만든 key(오래된 것부터).
    #[serde(default)]
    pub seen: Vec<String>,
    /// 잇달아 실패한 수(성공하면 0).
    #[serde(default)]
    pub failures: u32,
    /// 다음 예정 시각(켜 둔 동안).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next_at: Option<u64>,
    /// 연속 실패로 저절로 꺼진 때 `failures`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub off_reason: Option<String>,
    /// 앞 실행이 돌고 있어 건너뛴 회차 수와 마지막 시각.
    #[serde(default)]
    pub overlaps: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_overlap_at: Option<u64>,
    #[serde(default)]
    pub runs: Vec<RunRecord>,
}

impl TriggerState {
    pub fn seen_set(&self) -> HashSet<String> {
        self.seen.iter().cloned().collect()
    }

    pub fn mark_seen(&mut self, key: &str) {
        self.seen.push(key.to_string());
        let extra = self.seen.len().saturating_sub(MAX_SEEN);
        self.seen.drain(..extra);
    }

    pub fn push_run(&mut self, run: RunRecord) {
        self.runs.retain(|r| r.id != run.id);
        self.runs.push(run);
        let extra = self.runs.len().saturating_sub(KEEP_RUNS);
        self.runs.drain(..extra);
    }
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub(crate) struct StateFile {
    #[serde(default)]
    pub states: Vec<TriggerState>,
}

/// 큐 루트(`work-items.json`)에서 트리거가 보는 것.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct QueueRoot {
    pub id: String,
    /// 표시 이름(제목, 없으면 본문 앞부분).
    pub name: String,
    pub assignee: Option<String>,
    pub enabled: bool,
    /// 큐 루트 업무의 저장소(`{url}`·`{key}`·`{none:true}`). 트리거는 그 저장소의 등록부 폴더에서 돈다.
    pub repo: Option<serde_json::Value>,
}

/// 화면·CLI에 보이는 트리거. TS `QueueTriggerView` 미러.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TriggerView {
    #[serde(flatten)]
    pub trigger: Trigger,
    /// 사람이 켰고 그 뒤로 내용·큐 담당이 그대로다.
    pub enabled: bool,
    /// 꺼진 이유: `failures`(연속 실패로 저절로) | `changed`(켠 뒤 바뀜). 처음부터 꺼져 있으면 없다.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub off_reason: Option<String>,
    /// 큐 루트가 아직 있는가(지워졌으면 트리거는 돌지 않는다).
    pub queue_exists: bool,
    /// 큐가 켜져 있는가(꺼져 있으면 트리거도 돌지 않는다).
    pub queue_enabled: bool,
    pub queue_name: String,
    /// 다음 예정 시각(켜져 있고 큐도 켜져 있을 때).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_at: Option<u64>,
    /// 잇달아 실패한 수(`MAX_FAILURES`에 이르면 꺼진다).
    pub failures: u32,
    pub max_failures: u32,
    pub seen_count: usize,
    /// 앞 실행이 돌고 있어 건너뛴 회차 수와 마지막 시각.
    pub overlaps: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_overlap_at: Option<u64>,
    /// 지금 도는 실행(시험 포함).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub running: Option<RunRecord>,
    /// 마지막으로 끝난 실행(시험은 남기지 않는다).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_run: Option<RunRecord>,
    pub timeout_sec: u64,
    pub max_per_run: usize,
}

pub fn defs_dir(app_data: &Path) -> PathBuf {
    app_data.join(DEFS_DIR)
}

fn defs_path(app_data: &Path) -> PathBuf {
    defs_dir(app_data).join(DEFS_FILE)
}

fn approved_path(app_data: &Path) -> PathBuf {
    app_data.join(APPROVED_FILE)
}

fn state_path(app_data: &Path) -> PathBuf {
    app_data.join(STATE_FILE)
}

/// 스크립트가 쓰는 큐별 상태 폴더(`OFFICE_TRIGGER_STATE`).
pub fn script_state_dir(app_data: &Path, root: &str) -> PathBuf {
    app_data.join(SCRIPT_STATE_DIR).join(root)
}

fn read_json<T: for<'de> Deserialize<'de> + Default>(path: &Path) -> Result<T, String> {
    match std::fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| format!("queue-trigger-bad-file: {e}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(T::default()),
        Err(e) => Err(e.to_string()),
    }
}

fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    let parent = path.parent().ok_or("queue-trigger-bad-path")?;
    std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let bytes = serde_json::to_vec_pretty(value).map_err(|e| e.to_string())?;
    let tmp = path.with_extension(format!("{}.{}.tmp", std::process::id(), uuid::Uuid::new_v4().simple()));
    std::fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        e.to_string()
    })
}

/// 실행 상태 파일은 실행 스레드·IPC가 함께 고친다. 이 프로세스 안에서 읽고 고치고 쓰기를 한 번에 한다.
static STATE_LOCK: Mutex<()> = Mutex::new(());

pub(crate) fn load_states(app_data: &Path) -> StateFile {
    read_json(&state_path(app_data)).unwrap_or_default()
}

/// 큐 하나의 실행 상태를 고친다(없으면 만든다).
pub(crate) fn with_state<R>(app_data: &Path, root: &str, f: impl FnOnce(&mut TriggerState) -> R) -> Result<R, String> {
    let _guard = STATE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let path = state_path(app_data);
    let mut file: StateFile = read_json(&path).unwrap_or_default();
    let pos = match file.states.iter().position(|s| s.root == root) {
        Some(i) => i,
        None => {
            file.states.push(TriggerState { root: root.to_string(), ..TriggerState::default() });
            file.states.len() - 1
        }
    };
    let out = f(&mut file.states[pos]);
    write_json(&path, &file)?;
    Ok(out)
}

fn drop_state(app_data: &Path, root: &str) -> Result<(), String> {
    let _guard = STATE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let path = state_path(app_data);
    let mut file: StateFile = read_json(&path).unwrap_or_default();
    file.states.retain(|s| s.root != root);
    write_json(&path, &file)
}

/// 큐 루트 표시 이름: 제목, 없으면 본문 첫 줄 앞부분(렌더러 `workItemTitle`과 같은 뜻).
fn display_name(title: &str, body: &str) -> String {
    let title = title.split_whitespace().collect::<Vec<_>>().join(" ");
    if !title.is_empty() {
        return title;
    }
    let line = body.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("");
    let mut name: String = line.chars().take(40).collect();
    if line.chars().count() > 40 {
        name.push('…');
    }
    name
}

/// 이 머신 보드(`work-items.json`)의 큐 루트들.
pub fn queue_roots(app_data: &Path) -> Vec<QueueRoot> {
    let Ok(bytes) = std::fs::read(app_data.join("work-items.json")) else { return Vec::new() };
    let Ok(items) = serde_json::from_slice::<Vec<serde_json::Value>>(&bytes) else { return Vec::new() };
    items
        .iter()
        .filter_map(|item| {
            let queue = item.get("queue").filter(|q| q.is_object())?;
            let text = |k: &str| item.get(k).and_then(|v| v.as_str()).unwrap_or("");
            Some(QueueRoot {
                id: text("id").to_string(),
                name: display_name(text("title"), text("body")),
                // 켤 때 정한 담당(`queue.agentId`), 옛 큐는 루트 담당.
                assignee: queue
                    .get("agentId")
                    .and_then(|v| v.as_str())
                    .filter(|a| !a.is_empty())
                    .or(Some(text("assigneeAgentId")).filter(|a| !a.is_empty()))
                    .map(str::to_string),
                enabled: queue.get("enabled").and_then(|v| v.as_bool()) == Some(true),
                repo: item.get("repo").filter(|r| r.is_object()).cloned(),
            })
        })
        .filter(|r| !r.id.is_empty())
        .collect()
}

pub fn queue_root(app_data: &Path, id: &str) -> Option<QueueRoot> {
    queue_roots(app_data).into_iter().find(|r| r.id == id)
}

/// 켜짐이 묶이는 지문: 루트·본문·주기·제한 시간·고친 시각·큐 담당.
fn fingerprint(t: &Trigger, assignee: Option<&str>) -> String {
    crate::link::protocol::sha256_hex(&format!(
        "{}\0{}\0{}\0{:?}\0{}\0{}",
        t.root,
        t.script,
        t.schedule,
        t.timeout_min,
        t.updated_at,
        assignee.unwrap_or("")
    ))
}

pub fn load(app_data: &Path) -> Result<Vec<Trigger>, String> {
    Ok(read_json::<DefsFile>(&defs_path(app_data))?.triggers)
}

pub fn find(app_data: &Path, root: &str) -> Result<Option<Trigger>, String> {
    Ok(load(app_data)?.into_iter().find(|t| t.root == root))
}

/// (켜짐, 꺼진 이유). 루트가 없으면 꺼짐.
fn enabled_of(t: &Trigger, root: Option<&QueueRoot>, approved: &ApprovedFile, state: Option<&TriggerState>) -> (bool, Option<String>) {
    let approval = approved.approved.iter().find(|a| a.root == t.root);
    let on = match (approval, root) {
        (Some(a), Some(r)) => a.hash == fingerprint(t, r.assignee.as_deref()),
        _ => false,
    };
    if on {
        return (true, None);
    }
    let reason = match (approval, state.and_then(|s| s.off_reason.clone())) {
        (Some(_), _) => Some(OFF_CHANGED.to_string()),
        (None, reason) => reason,
    };
    (false, reason)
}

/// 켜져 있고 큐 루트가 있으면 true(큐가 켜져 있는지는 따로 본다).
pub fn is_enabled(app_data: &Path, t: &Trigger) -> bool {
    let approved: ApprovedFile = read_json(&approved_path(app_data)).unwrap_or_default();
    enabled_of(t, queue_root(app_data, &t.root).as_ref(), &approved, None).0
}

fn view_of(t: Trigger, roots: &[QueueRoot], approved: &ApprovedFile, states: &StateFile) -> TriggerView {
    let root = roots.iter().find(|r| r.id == t.root);
    let state = states.states.iter().find(|s| s.root == t.root);
    let (enabled, off_reason) = enabled_of(&t, root, approved, state);
    let queue_enabled = root.is_some_and(|r| r.enabled);
    let running = runner().running(&t.root);
    TriggerView {
        enabled,
        off_reason,
        queue_exists: root.is_some(),
        queue_enabled,
        queue_name: root.map(|r| r.name.clone()).unwrap_or_default(),
        next_at: state.and_then(|s| s.next_at).filter(|_| enabled && queue_enabled),
        failures: state.map_or(0, |s| s.failures),
        max_failures: MAX_FAILURES,
        seen_count: state.map_or(0, |s| s.seen.len()),
        overlaps: state.map_or(0, |s| s.overlaps),
        last_overlap_at: state.and_then(|s| s.last_overlap_at),
        running,
        last_run: state.and_then(|s| s.runs.last().cloned()),
        timeout_sec: t.timeout().as_secs(),
        max_per_run: MAX_PER_RUN,
        trigger: t,
    }
}

/// 이 머신의 트리거 전부(정의 순서).
pub fn list(app_data: &Path) -> Result<Vec<TriggerView>, String> {
    let defs = load(app_data)?;
    let roots = queue_roots(app_data);
    let approved: ApprovedFile = read_json(&approved_path(app_data)).unwrap_or_default();
    let states = load_states(app_data);
    Ok(defs.into_iter().map(|t| view_of(t, &roots, &approved, &states)).collect())
}

pub fn view(app_data: &Path, root: &str) -> Result<Option<TriggerView>, String> {
    Ok(list(app_data)?.into_iter().find(|v| v.trigger.root == root))
}

/// 큐 하나의 최근 실행(오래된 것부터, 도는 것이 맨 뒤).
pub fn runs(app_data: &Path, root: &str) -> Vec<RunRecord> {
    let mut out = load_states(app_data).states.into_iter().find(|s| s.root == root).map(|s| s.runs).unwrap_or_default();
    out.extend(runner().running(root));
    out
}

/// 바꿀 내용. 없는 칸은 그대로 둔다. 새 트리거는 본문과 주기가 있어야 한다.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    pub script: Option<String>,
    pub schedule: Option<String>,
    /// 제한 시간(분). 0이면 기본값으로.
    pub timeout_min: Option<u32>,
}

fn norm_timeout(min: Option<u32>) -> Result<Option<u32>, String> {
    match min {
        None | Some(0) => Ok(None),
        Some(m) if m == DEFAULT_TIMEOUT_MIN => Ok(None),
        Some(m) if m <= MAX_TIMEOUT_MIN => Ok(Some(m)),
        Some(_) => Err(format!("queue-trigger-bad-timeout: the time limit is 1 to {MAX_TIMEOUT_MIN} minutes")),
    }
}

fn check_script(script: &str) -> Result<String, String> {
    let script = script.replace("\r\n", "\n").trim_end().to_string();
    if script.trim().is_empty() {
        return Err("queue-trigger-empty: the script is empty".into());
    }
    if script.len() > MAX_SCRIPT {
        return Err(format!("queue-trigger-too-large: the script is over {} KiB", MAX_SCRIPT / 1024));
    }
    if script.contains('\0') {
        return Err("queue-trigger-bad-text: the script contains a NUL byte".into());
    }
    Ok(script)
}

/// 만들거나 고친다. **언제나 꺼진 채로 저장한다**: 고친 시각이 바뀌어 지문이 달라진다(같은 내용이어도).
/// 큐 루트(이 머신 보드의 `queue`가 있는 업무)여야 한다.
pub fn set(app_data: &Path, root: &str, change: &Change, by: &str) -> Result<Trigger, String> {
    if queue_root(app_data, root).is_none() {
        return Err(format!("queue-trigger-not-queue: {root} is not a work queue on this machine's board"));
    }
    let path = defs_path(app_data);
    let mut file: DefsFile = read_json(&path)?;
    let script = change.script.as_deref().map(check_script).transpose()?;
    let schedule = change.schedule.as_deref().map(schedule::normalize).transpose().map_err(|e| format!("queue-trigger-bad-schedule: {e}"))?;
    let timeout_min = change.timeout_min.map(|m| norm_timeout(Some(m))).transpose()?;
    let now = now_ms();
    let t = match file.triggers.iter_mut().find(|t| t.root == root) {
        Some(t) => {
            if let Some(s) = script {
                t.script = s;
            }
            if let Some(s) = schedule {
                t.schedule = s;
            }
            if let Some(m) = timeout_min {
                t.timeout_min = m;
            }
            t.by = by.to_string();
            t.updated_at = now.max(t.updated_at + 1);
            t.clone()
        }
        None => {
            let (Some(script), Some(schedule)) = (script, schedule) else {
                return Err("queue-trigger-incomplete: a new trigger needs a script and a schedule".into());
            };
            let t = Trigger { root: root.to_string(), script, schedule, timeout_min: timeout_min.flatten(), by: by.to_string(), updated_at: now };
            file.triggers.push(t.clone());
            t
        }
    };
    file.version = 1;
    write_json(&path, &file)?;
    Ok(t)
}

/// CLI `off`: 고친 시각만 바꿔 끈다(켜짐 파일은 사람 쪽이라 CLI가 쓰지 않는다).
pub fn touch_off(app_data: &Path, root: &str, by: &str) -> Result<Trigger, String> {
    let path = defs_path(app_data);
    let mut file: DefsFile = read_json(&path)?;
    let t = file.triggers.iter_mut().find(|t| t.root == root).ok_or("queue-trigger-unknown")?;
    t.by = by.to_string();
    t.updated_at = now_ms().max(t.updated_at + 1);
    let out = t.clone();
    write_json(&path, &file)?;
    Ok(out)
}

/// 지운다: 정의·켜짐·실행 상태(스크립트 상태 폴더는 남긴다 — 다시 만들 때 이어 쓸 수 있게).
pub fn delete(app_data: &Path, root: &str) -> Result<(), String> {
    let path = defs_path(app_data);
    let mut file: DefsFile = read_json(&path)?;
    let before = file.triggers.len();
    file.triggers.retain(|t| t.root != root);
    if file.triggers.len() == before {
        return Err("queue-trigger-unknown".into());
    }
    write_json(&path, &file)?;
    set_approval(app_data, root, None)?;
    drop_state(app_data, root)
}

fn set_approval(app_data: &Path, root: &str, hash: Option<String>) -> Result<(), String> {
    let path = approved_path(app_data);
    let mut file: ApprovedFile = read_json(&path).unwrap_or_default();
    file.approved.retain(|a| a.root != root);
    if let Some(hash) = hash {
        file.approved.push(Approval { root: root.to_string(), hash, at: now_ms() });
    }
    write_json(&path, &file)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

/// 켜기·끄기. **앱 화면(사람)만 부른다** — CLI·웹 라우트에는 잇지 않는다. 켜면 연속 실패 수를 지우고 다음 시각을 정한다.
pub fn set_enabled(app_data: &Path, root: &str, enabled: bool) -> Result<(), String> {
    let t = find(app_data, root)?.ok_or("queue-trigger-unknown")?;
    if !enabled {
        set_approval(app_data, root, None)?;
        with_state(app_data, root, |s| {
            s.next_at = None;
            s.off_reason = None;
        })?;
        return Ok(());
    }
    let q = queue_root(app_data, root).ok_or("queue-trigger-not-queue")?;
    if q.assignee.is_none() {
        return Err("queue-trigger-no-assignee".into());
    }
    let rule = schedule::parse(&t.schedule).ok_or("queue-trigger-bad-schedule")?;
    set_approval(app_data, root, Some(fingerprint(&t, q.assignee.as_deref())))?;
    let now = now_ms();
    with_state(app_data, root, |s| {
        s.failures = 0;
        s.off_reason = None;
        s.next_at = schedule::next_after(&rule, now, None);
    })?;
    Ok(())
}

/// 연속 실패로 저절로 끈다.
pub(crate) fn auto_off(app_data: &Path, root: &str) -> Result<(), String> {
    set_approval(app_data, root, None)
}

/// 본 key를 모두 잊는다(다음 실행이 지금 후보를 모두 다시 만든다).
pub fn reset_seen(app_data: &Path, root: &str) -> Result<(), String> {
    find(app_data, root)?.ok_or("queue-trigger-unknown")?;
    with_state(app_data, root, |s| s.seen.clear())
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub(crate) fn data_with_queue(enabled: bool, assignee: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("queue-trigger-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        write_board(&dir, enabled, assignee);
        dir
    }

    pub(crate) fn write_board(dir: &Path, enabled: bool, assignee: &str) {
        let items = serde_json::json!([
            {"id":"q-docs","title":"Docs","body":"Keep the docs current","assigneeAgentId":assignee,"status":"todo","order":0,"sessionIds":[],"queue":{"enabled":enabled},"createdAt":1,"updatedAt":1},
            {"id":"t-plain","title":"Plain","body":"","status":"todo","order":1,"sessionIds":[],"createdAt":1,"updatedAt":1}
        ]);
        std::fs::write(dir.join("work-items.json"), serde_json::to_vec(&items).unwrap()).unwrap();
    }

    fn change(script: &str, schedule: &str) -> Change {
        Change { script: Some(script.into()), schedule: Some(schedule.into()), timeout_min: None }
    }

    #[test]
    fn set_always_saves_turned_off_and_any_change_turns_it_off_again() {
        let d = data_with_queue(true, "a1");
        assert!(set(&d, "t-plain", &change("true", "30m"), "a1").unwrap_err().starts_with("queue-trigger-not-queue"));
        assert!(set(&d, "q-docs", &Change { script: Some("true".into()), ..Change::default() }, "a1").unwrap_err().starts_with("queue-trigger-incomplete"));
        let t = set(&d, "q-docs", &change("echo hi", "30m"), "a1").unwrap();
        assert_eq!((t.schedule.as_str(), t.timeout_min), ("every 30m", None));
        assert!(!view(&d, "q-docs").unwrap().unwrap().enabled);
        set_enabled(&d, "q-docs", true).unwrap();
        let v = view(&d, "q-docs").unwrap().unwrap();
        assert!(v.enabled && v.queue_enabled && v.next_at.is_some(), "{v:?}");
        // 같은 내용으로 다시 저장해도 꺼진다.
        set(&d, "q-docs", &Change { script: Some("echo hi".into()), ..Change::default() }, "a1").unwrap();
        let v = view(&d, "q-docs").unwrap().unwrap();
        assert_eq!((v.enabled, v.off_reason.as_deref()), (false, Some(OFF_CHANGED)));
        set_enabled(&d, "q-docs", true).unwrap();
        touch_off(&d, "q-docs", "a1").unwrap();
        assert!(!view(&d, "q-docs").unwrap().unwrap().enabled);
        set_enabled(&d, "q-docs", true).unwrap();
        set(&d, "q-docs", &Change { timeout_min: Some(30), ..Change::default() }, "human").unwrap();
        assert!(!view(&d, "q-docs").unwrap().unwrap().enabled);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn changing_the_queue_character_turns_the_trigger_off_and_a_queue_that_is_off_shows_no_next_run() {
        let d = data_with_queue(true, "a1");
        set(&d, "q-docs", &change("true", "daily@09:00"), "human").unwrap();
        set_enabled(&d, "q-docs", true).unwrap();
        assert!(view(&d, "q-docs").unwrap().unwrap().enabled);
        write_board(&d, false, "a1");
        let v = view(&d, "q-docs").unwrap().unwrap();
        assert!(v.enabled && !v.queue_enabled && v.next_at.is_none(), "{v:?}");
        write_board(&d, true, "a2");
        let v = view(&d, "q-docs").unwrap().unwrap();
        assert_eq!((v.enabled, v.off_reason.as_deref()), (false, Some(OFF_CHANGED)));
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn queue_roots_prefer_the_assignee_chosen_when_the_queue_was_turned_on() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join("work-items.json"),
            r#"[{"id":"q","title":"Q","body":"b","assigneeAgentId":"old","status":"todo","order":0,"sessionIds":[],"queue":{"enabled":true,"agentId":"picked"},"createdAt":1,"updatedAt":1},
               {"id":"legacy","title":"L","body":"b","assigneeAgentId":"old","status":"todo","order":1,"sessionIds":[],"queue":{"enabled":true},"createdAt":1,"updatedAt":1}]"#,
        )
        .unwrap();
        assert_eq!(queue_root(dir.path(), "q").unwrap().assignee.as_deref(), Some("picked"));
        assert_eq!(queue_root(dir.path(), "legacy").unwrap().assignee.as_deref(), Some("old"));
    }

    #[test]
    fn rejects_bad_input_and_needs_an_assignee_to_turn_on() {
        let d = data_with_queue(true, "");
        assert!(set(&d, "q-docs", &change(" ", "30m"), "h").unwrap_err().starts_with("queue-trigger-empty"));
        assert!(set(&d, "q-docs", &change("true", "1m"), "h").unwrap_err().starts_with("queue-trigger-bad-schedule"));
        assert!(set(&d, "q-docs", &Change { timeout_min: Some(61), ..change("true", "30m") }, "h").unwrap_err().starts_with("queue-trigger-bad-timeout"));
        set(&d, "q-docs", &change("true", "30m"), "h").unwrap();
        assert_eq!(set_enabled(&d, "q-docs", true).unwrap_err(), "queue-trigger-no-assignee");
        delete(&d, "q-docs").unwrap();
        assert!(view(&d, "q-docs").unwrap().is_none());
        assert_eq!(delete(&d, "q-docs").unwrap_err(), "queue-trigger-unknown");
        let _ = std::fs::remove_dir_all(d);
    }
}
