// src-tauri/src/repo_scripts/mod.rs
//
// 저장소 스크립트: 저장소마다 미리 정해 둔 기계적인 셸 스크립트(git pull·push 같은 뻔한 갱신 절차)를
// 웹 상태판이나 앱에서 캐릭터 단위로 돌리고 결과를 본다. LLM 세션은 띄우지 않는다.
//
// - 정의는 이 머신에만 있다(저장소 키별, 머신 연동으로 나누지 않는다). 사람은 앱에서, 에이전트는
//   `office-script`(`cli.rs`)로 만든다. 정본 `<app_data>/repo-scripts/scripts.json`.
// - **활성화는 사람만 앱에서 한다.** 활성 표시는 별도 파일 `<app_data>/repo-scripts-approved.json`에
//   (저장소 키, id, 이름·스크립트 지문)으로 남는다. 누가 만들든 고치든 지문이 바뀌면 다시 비활성이다.
//   CLI는 이 파일을 쓰지 않고, Codex 샌드박스에도 이 파일 쪽은 열어 주지 않는다.
// - 실행은 그 캐릭터 작업 폴더의 저장소 최상위에서(`runtime.rs`). 같은 클론은 한 번에 하나. 같은 클론을 쓰는
//   캐릭터가 작업 중이면 확인을 한 번 더 받는다(`force`).
pub mod cli;
pub mod runtime;

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::control::ControlContext;
use crate::link::repos::RepoId;
use crate::types::now_ms;

pub use runtime::{runtime, RunView};

const DIR: &str = "repo-scripts";
const SCRIPTS_FILE: &str = "scripts.json";
const APPROVED_FILE: &str = "repo-scripts-approved.json";
pub const MAX_LABEL: usize = 60;
pub const MAX_SCRIPT: usize = 16 * 1024;
pub const MAX_NOTE: usize = 500;
/// 저장소 하나에 둘 수 있는 스크립트 수.
pub const MAX_SCRIPTS: usize = 30;

/// 스크립트 하나(파일에 저장되는 모양).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Script {
    pub id: String,
    pub label: String,
    pub script: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub note: String,
    /// 제한 시간(분, 1~60). 없으면 `runtime::DEFAULT_TIMEOUT_MIN`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub timeout_min: Option<u32>,
    /// 만든·고친 사람(`human` 또는 `캐릭터 이름`).
    #[serde(default)]
    pub by: String,
    #[serde(default)]
    pub updated_at: u64,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RepoEntry {
    key: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    scripts: Vec<Script>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct ScriptsFile {
    #[serde(default = "one")]
    version: u32,
    #[serde(default)]
    repos: Vec<RepoEntry>,
}

fn one() -> u32 {
    1
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Approval {
    key: String,
    id: String,
    hash: String,
    at: u64,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct ApprovedFile {
    #[serde(default)]
    approved: Vec<Approval>,
}

/// 화면에 보이는 스크립트(활성 여부 포함). TS `RepoScript` 미러.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScriptView {
    #[serde(flatten)]
    pub script: Script,
    pub enabled: bool,
}

pub fn scripts_dir(app_data: &Path) -> PathBuf {
    app_data.join(DIR)
}

fn scripts_path(app_data: &Path) -> PathBuf {
    scripts_dir(app_data).join(SCRIPTS_FILE)
}

fn approved_path(app_data: &Path) -> PathBuf {
    app_data.join(APPROVED_FILE)
}

fn read_json<T: for<'de> Deserialize<'de> + Default>(path: &Path) -> Result<T, String> {
    match std::fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| format!("repo-scripts-bad-file: {e}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(T::default()),
        Err(e) => Err(e.to_string()),
    }
}

fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    let parent = path.parent().ok_or("repo-scripts-bad-path")?;
    std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let bytes = serde_json::to_vec_pretty(value).map_err(|e| e.to_string())?;
    let tmp = path.with_extension(format!("{}.tmp", std::process::id()));
    std::fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        e.to_string()
    })
}

/// 활성 표시가 묶이는 지문: 저장소·id·이름·스크립트·제한 시간·고친 시각이 하나라도 바뀌면 달라진다(고쳤다가
/// 원래대로 되돌려도 고친 시각이 달라 다시 켜야 한다).
fn fingerprint(key: &str, s: &Script) -> String {
    crate::link::protocol::sha256_hex(&format!("{key}\0{}\0{}\0{}\0{}\0{:?}", s.id, s.label, s.script, s.updated_at, s.timeout_min))
}

impl Script {
    pub fn timeout(&self) -> std::time::Duration {
        std::time::Duration::from_secs(u64::from(self.timeout_min.unwrap_or(runtime::DEFAULT_TIMEOUT_MIN)) * 60)
    }
}

/// 0이나 기본값은 따로 적지 않는다(None).
fn norm_timeout(min: Option<u32>) -> Result<Option<u32>, String> {
    match min {
        None | Some(0) => Ok(None),
        Some(m) if m == runtime::DEFAULT_TIMEOUT_MIN => Ok(None),
        Some(m) if m <= runtime::MAX_TIMEOUT_MIN => Ok(Some(m)),
        Some(_) => Err("repo-scripts-bad-timeout".into()),
    }
}

fn check(label: &str, script: &str, note: &str) -> Result<(), String> {
    if label.trim().is_empty() || script.trim().is_empty() {
        return Err("repo-scripts-empty".into());
    }
    if label.chars().count() > MAX_LABEL || label.contains('\n') {
        return Err("repo-scripts-bad-label".into());
    }
    if script.len() > MAX_SCRIPT || note.chars().count() > MAX_NOTE {
        return Err("repo-scripts-too-large".into());
    }
    if script.contains('\0') || label.contains('\0') || note.contains('\0') {
        return Err("repo-scripts-bad-text".into());
    }
    Ok(())
}

fn new_id(taken: &[Script]) -> String {
    loop {
        let id = format!("s-{}", &uuid::Uuid::new_v4().simple().to_string()[..8]);
        if !taken.iter().any(|s| s.id == id) {
            return id;
        }
    }
}

/// 저장소 하나의 스크립트와 활성 여부.
pub fn list(app_data: &Path, key: &str) -> Result<Vec<ScriptView>, String> {
    let file: ScriptsFile = read_json(&scripts_path(app_data))?;
    let approved: ApprovedFile = read_json(&approved_path(app_data)).unwrap_or_default();
    let Some(repo) = file.repos.into_iter().find(|r| r.key == key) else {
        return Ok(Vec::new());
    };
    Ok(repo
        .scripts
        .into_iter()
        .map(|s| {
            let hash = fingerprint(key, &s);
            let enabled = approved.approved.iter().any(|a| a.key == key && a.id == s.id && a.hash == hash);
            ScriptView { script: s, enabled }
        })
        .collect())
}

/// 저장소마다 스크립트 수(웹 캐릭터 목록이 스크립트 칸을 보일지 정한다). 활성인 것만 센다.
pub fn enabled_counts(app_data: &Path) -> std::collections::HashMap<String, usize> {
    let file: ScriptsFile = read_json(&scripts_path(app_data)).unwrap_or_default();
    let approved: ApprovedFile = read_json(&approved_path(app_data)).unwrap_or_default();
    file.repos
        .into_iter()
        .map(|r| {
            let n = r.scripts.iter().filter(|s| {
                let hash = fingerprint(&r.key, s);
                approved.approved.iter().any(|a| a.key == r.key && a.id == s.id && a.hash == hash)
            });
            (r.key.clone(), n.count())
        })
        .collect()
}

/// 바꿀 내용.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Edit {
    pub label: Option<String>,
    pub script: Option<String>,
    pub note: Option<String>,
    /// 제한 시간(분). 0이면 기본값으로.
    pub timeout_min: Option<u32>,
}

/// 새 스크립트(비활성으로 시작한다). 만든 것을 돌려준다.
pub fn add(app_data: &Path, repo: &RepoId, label: &str, script: &str, note: &str, timeout_min: Option<u32>, by: &str) -> Result<Script, String> {
    if repo.kind == "none" || repo.key.is_empty() {
        return Err("repo-scripts-no-repo".into());
    }
    check(label, script, note)?;
    let timeout_min = norm_timeout(timeout_min)?;
    let path = scripts_path(app_data);
    let mut file: ScriptsFile = read_json(&path)?;
    let pos = match file.repos.iter().position(|r| r.key == repo.key) {
        Some(i) => i,
        None => {
            file.repos.push(RepoEntry { key: repo.key.clone(), name: repo.name.clone(), scripts: Vec::new() });
            file.repos.len() - 1
        }
    };
    let entry = &mut file.repos[pos];
    if entry.scripts.len() >= MAX_SCRIPTS {
        return Err("repo-scripts-too-many".into());
    }
    if !repo.name.is_empty() {
        entry.name = repo.name.clone();
    }
    let s = Script {
        id: new_id(&entry.scripts),
        label: label.trim().to_string(),
        script: script.trim_end().to_string(),
        note: note.trim().to_string(),
        timeout_min,
        by: by.to_string(),
        updated_at: now_ms(),
    };
    entry.scripts.push(s.clone());
    file.version = 1;
    write_json(&path, &file)?;
    Ok(s)
}

/// 고친다. 무엇이든 바뀌면 지문이 달라져 다시 비활성이 된다.
pub fn edit(app_data: &Path, key: &str, id: &str, change: &Edit, by: &str) -> Result<Script, String> {
    let path = scripts_path(app_data);
    let mut file: ScriptsFile = read_json(&path)?;
    let s = file
        .repos
        .iter_mut()
        .find(|r| r.key == key)
        .and_then(|r| r.scripts.iter_mut().find(|s| s.id == id))
        .ok_or("repo-scripts-unknown")?;
    let label = change.label.as_deref().map(str::trim).unwrap_or(&s.label).to_string();
    let script = change.script.as_deref().map(str::trim_end).unwrap_or(&s.script).to_string();
    let note = change.note.as_deref().map(str::trim).unwrap_or(&s.note).to_string();
    check(&label, &script, &note)?;
    let timeout_min = match change.timeout_min {
        Some(m) => norm_timeout(Some(m))?,
        None => s.timeout_min,
    };
    if (label.as_str(), script.as_str(), note.as_str(), timeout_min) != (s.label.as_str(), s.script.as_str(), s.note.as_str(), s.timeout_min) {
        s.label = label;
        s.script = script;
        s.note = note;
        s.timeout_min = timeout_min;
        s.by = by.to_string();
        s.updated_at = now_ms();
    }
    let out = s.clone();
    write_json(&path, &file)?;
    Ok(out)
}

pub fn delete(app_data: &Path, key: &str, id: &str) -> Result<(), String> {
    let path = scripts_path(app_data);
    let mut file: ScriptsFile = read_json(&path)?;
    let repo = file.repos.iter_mut().find(|r| r.key == key).ok_or("repo-scripts-unknown")?;
    let before = repo.scripts.len();
    repo.scripts.retain(|s| s.id != id);
    if repo.scripts.len() == before {
        return Err("repo-scripts-unknown".into());
    }
    file.repos.retain(|r| !r.scripts.is_empty());
    write_json(&path, &file)?;
    let _ = set_enabled_inner(app_data, key, id, None);
    Ok(())
}

/// 순서 바꾸기: `ids` 순서대로(빠진 것은 뒤에 그대로).
pub fn reorder(app_data: &Path, key: &str, ids: &[String]) -> Result<(), String> {
    let path = scripts_path(app_data);
    let mut file: ScriptsFile = read_json(&path)?;
    let repo = file.repos.iter_mut().find(|r| r.key == key).ok_or("repo-scripts-unknown")?;
    let rank = |id: &str| ids.iter().position(|x| x == id).unwrap_or(usize::MAX);
    repo.scripts.sort_by_key(|s| rank(&s.id));
    write_json(&path, &file)
}

/// 활성·비활성. **앱 화면(사람)만 부른다** — CLI·웹 라우트에는 잇지 않는다.
pub fn set_enabled(app_data: &Path, key: &str, id: &str, enabled: bool) -> Result<(), String> {
    let file: ScriptsFile = read_json(&scripts_path(app_data))?;
    let s = file
        .repos
        .iter()
        .find(|r| r.key == key)
        .and_then(|r| r.scripts.iter().find(|s| s.id == id))
        .ok_or("repo-scripts-unknown")?;
    set_enabled_inner(app_data, key, id, enabled.then(|| fingerprint(key, s)))
}

fn set_enabled_inner(app_data: &Path, key: &str, id: &str, hash: Option<String>) -> Result<(), String> {
    let path = approved_path(app_data);
    let mut file: ApprovedFile = read_json(&path).unwrap_or_default();
    file.approved.retain(|a| !(a.key == key && a.id == id));
    if let Some(hash) = hash {
        file.approved.push(Approval { key: key.to_string(), id: id.to_string(), hash, at: now_ms() });
    }
    write_json(&path, &file)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

// ── 캐릭터 단위 실행 ──

/// 캐릭터가 지금 일하는 저장소.
pub struct Target {
    pub agent_id: String,
    pub agent_name: String,
    pub repo: RepoId,
    /// 저장소 최상위(실행 폴더). 저장소가 아니면 None.
    pub root: Option<String>,
    pub shell: Option<String>,
}

/// 캐릭터의 지금(없으면 마지막) 세션 시작 폴더 → 저장소(블로킹 — git을 부른다). 홈에서 뜬 세션은 저장소 없음.
pub fn target_of(ctl: &ControlContext, agent: &str) -> Result<Target, String> {
    let profile = ctl.store.load().agents.into_iter().find(|a| a.id == agent).ok_or("unknown-agent")?;
    let cwd = crate::webdash::snapshot::agent_cwd(ctl, agent).ok_or("unknown-agent")?;
    let found = if crate::session::manager::is_no_repo_dir(&cwd) { None } else { crate::link::repos::repo_of(Path::new(&cwd)) };
    let machine_id = crate::repo_memo::machine_id(&ctl.app_data_dir);
    let repo = RepoId::from_found(
        found.as_ref().map(|(r, u)| (r.to_str().unwrap_or(""), u.as_deref())),
        &machine_id,
        &crate::webdash::computer_name(),
    );
    Ok(Target {
        agent_id: profile.id,
        agent_name: profile.name,
        root: found.map(|(r, _)| r.to_string_lossy().into_owned()),
        repo,
        shell: profile.shell,
    })
}

/// 캐릭터 화면 하나(웹·앱 공용). TS `RepoScriptsView` 미러.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    pub agent_id: String,
    pub repo: RepoRefView,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub root: Option<String>,
    pub scripts: Vec<ScriptView>,
    /// 이 클론의 실행들(최신이 뒤).
    pub runs: Vec<RunView>,
    /// 스크립트에 정하지 않았을 때의 제한 시간(초).
    pub timeout_sec: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct RepoRefView {
    pub key: String,
    pub name: String,
    pub kind: String,
}

/// 웹 저장소 탭의 저장소(등록부 항목): 그 폴더의 git 최상위에서 돈다. 시작한 캐릭터는 없다(`agent_id` 빈 문자열).
pub fn repo_target(ctl: &ControlContext, repo_id: &str) -> Result<Target, String> {
    let entry = crate::repo_registry::RepoStore::new(&ctl.app_data_dir).list()?.into_iter().find(|r| r.id == repo_id).ok_or("repo-not-found")?;
    let found = crate::link::repos::repo_of(Path::new(&entry.path));
    let kind = match entry.kind {
        crate::repo_registry::RepoKind::Remote => "remote",
        crate::repo_registry::RepoKind::Local => "local",
        crate::repo_registry::RepoKind::Folder => "none",
    };
    Ok(Target {
        agent_id: String::new(),
        agent_name: String::new(),
        repo: RepoId { key: entry.key, name: entry.name, kind },
        root: found.map(|(r, _)| r.to_string_lossy().into_owned()).filter(|_| kind != "none"),
        shell: None,
    })
}

pub fn view(ctl: &ControlContext, agent: &str) -> Result<View, String> {
    view_at(ctl, target_of(ctl, agent)?)
}

pub fn view_at(ctl: &ControlContext, t: Target) -> Result<View, String> {
    let scripts = if t.repo.kind == "none" { Vec::new() } else { list(&ctl.app_data_dir, &t.repo.key)? };
    let runs = t.root.as_deref().map(|r| runtime().runs_in(r)).unwrap_or_default();
    Ok(View {
        agent_id: t.agent_id,
        repo: RepoRefView { key: t.repo.key, name: t.repo.name, kind: t.repo.kind.to_string() },
        root: t.root,
        scripts,
        runs,
        timeout_sec: u64::from(runtime::DEFAULT_TIMEOUT_MIN) * 60,
    })
}

/// 실행 결과: 시작했으면 `run`, 같은 클론에서 작업 중인 캐릭터가 있어 확인이 필요하면 `busy`.
#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Started {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub run: Option<RunView>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub busy: Vec<String>,
}

/// 같은 클론을 쓰며 지금 턴이 도는(또는 사람 답을 기다리는) 캐릭터 이름들.
fn busy_in(ctl: &ControlContext, root: &str) -> Vec<String> {
    use crate::control::turns::TurnPhase;
    let agents = ctl.store.load().agents;
    let mut out = Vec::new();
    for (sid, agent, _) in ctl.registry.snapshot() {
        let working = ctl.turns.get(&sid).is_some_and(|t| matches!(t.phase, TurnPhase::Working | TurnPhase::NeedsHuman));
        if !working {
            continue;
        }
        let Some(cwd) = crate::webdash::snapshot::agent_cwd(ctl, &agent) else { continue };
        let same = crate::link::repos::repo_of(Path::new(&cwd)).is_some_and(|(r, _)| r.to_string_lossy() == root);
        if same {
            out.push(agents.iter().find(|a| a.id == agent).map(|a| a.name.clone()).unwrap_or(agent));
        }
    }
    out
}

pub fn start(ctl: &ControlContext, agent: &str, script_id: &str, force: bool, origin: &str) -> Result<Started, String> {
    start_at(ctl, target_of(ctl, agent)?, script_id, force, origin)
}

pub fn start_at(ctl: &ControlContext, t: Target, script_id: &str, force: bool, origin: &str) -> Result<Started, String> {
    let root = t.root.clone().ok_or("repo-scripts-no-repo")?;
    let s = list(&ctl.app_data_dir, &t.repo.key)?.into_iter().find(|s| s.script.id == script_id).ok_or("repo-scripts-unknown")?;
    if !s.enabled {
        return Err("repo-scripts-disabled".into());
    }
    if runtime().running_in(&root).is_some() {
        return Err("repo-scripts-running".into());
    }
    if !force {
        let busy = busy_in(ctl, &root);
        if !busy.is_empty() {
            return Ok(Started { run: None, busy });
        }
    }
    let run = runtime().start(runtime::Spec {
        agent_id: t.agent_id,
        agent_name: t.agent_name,
        repo_key: t.repo.key,
        root,
        script_id: s.script.id.clone(),
        label: s.script.label.clone(),
        script: s.script.script.clone(),
        shell: t.shell,
        origin: origin.to_string(),
        timeout: s.script.timeout(),
    })?;
    Ok(Started { run: Some(run), busy: Vec::new() })
}

pub fn stop(ctl: &ControlContext, agent: &str, run_id: &str) -> Result<(), String> {
    stop_at(target_of(ctl, agent)?, run_id)
}

pub fn stop_at(t: Target, run_id: &str) -> Result<(), String> {
    let root = t.root.ok_or("repo-scripts-no-repo")?;
    runtime().stop(&root, run_id)
}

// ── 실패 뒤: 설명 받기·캐릭터에게 맡기기 ──

/// 그 캐릭터 클론의 끝난 실행 하나.
pub fn finished_run(ctl: &ControlContext, agent: &str, run_id: &str) -> Result<RunView, String> {
    finished_at(&target_of(ctl, agent)?, run_id)
}

pub fn finished_at(t: &Target, run_id: &str) -> Result<RunView, String> {
    let root = t.root.as_deref().ok_or("repo-scripts-no-repo")?;
    runtime().finished(root, run_id).ok_or_else(|| "repo-scripts-unknown-run".into())
}

fn status_line(r: &RunView) -> String {
    match (r.status, r.exit) {
        (runtime::RunStatus::Timeout, _) => format!("timed out after {} min and was killed", r.timeout_sec / 60),
        (runtime::RunStatus::Stopped, _) => "stopped by a person".into(),
        (_, Some(code)) => format!("failed with exit code {code}"),
        _ => "failed (killed by a signal)".into(),
    }
}

/// 출력의 마지막 `n`줄.
fn tail(text: &str, n: usize) -> String {
    let lines: Vec<&str> = text.lines().collect();
    lines[lines.len().saturating_sub(n)..].join("\n")
}

/// 실패 설명·맡기기에 싣는 사실들(모델이 읽는 글이라 영어).
fn facts(r: &RunView, output_lines: usize) -> String {
    let state = if r.repo_state.is_empty() { "nothing unusual".to_string() } else { r.repo_state.join(", ") };
    format!(
        "Script: {label}\nFolder (repository top level): {root}\nResult: {status}\nRepository state afterwards: {state}\n\n--- script ---\n{script}\n\n--- output (stdout and stderr, last {n} lines{dropped}) ---\n{out}",
        label = r.label,
        root = r.root,
        status = status_line(r),
        script = r.script,
        n = output_lines,
        dropped = if r.dropped > 0 { format!("; {} earlier lines were not kept", r.dropped) } else { String::new() },
        out = tail(&r.output, output_lines),
    )
}

fn explain_instruction(lang: crate::i18n::Lang) -> &'static str {
    match lang {
        crate::i18n::Lang::Ko => "너는 git 저장소에서 사람이 미리 정해 둔 셸 스크립트가 왜 실패했는지 설명한다. 스크립트는 사람이 없는 상태로(입력 없음, 터미널 없음) 저장소 최상위 폴더에서 돌았다. 아래 사실을 읽고 한국어 평문(Markdown 없이)으로 짧게 답한다.\n1) 어디서 무엇이 실패했는지(단계, 핵심 오류 문구)\n2) 가장 그럴듯한 원인(추측이면 추측이라고 밝힌다)\n3) 저장소에 남은 상태(진행 중 병합·rebase, index.lock, 충돌, 앞섬·뒤처짐)가 있으면 그 뜻\n4) 사람이 할 다음 행동 1~3개(명령은 그대로 적는다). 되돌리기 어려운 명령(push --force, reset --hard, clean)은 꼭 필요할 때만 경고와 함께 적는다.",
        _ => "You explain why a canned shell script failed in a git repository. It ran with nobody present (no input, no terminal) from the repository's top-level folder. Read the facts below and answer briefly in plain text (no Markdown):\n1) what failed and where (step, key error line)\n2) the most likely cause (say when you are guessing)\n3) what any leftover repository state means (merge or rebase in progress, index.lock, conflicts, ahead/behind)\n4) one to three next steps for the person (write commands verbatim). Suggest hard-to-undo commands (push --force, reset --hard, clean) only when truly needed, with a warning.",
    }
}

/// 사람이 고른 provider(없으면 요약기 설정의 것)로 실패를 설명받는다. 바로 `pending`을 돌려주고, 답은 실행 기록에 붙는다.
pub fn explain(ctl: std::sync::Arc<ControlContext>, agent: &str, run_id: &str, provider: Option<&str>) -> Result<RunView, String> {
    let t = target_of(&ctl, agent)?;
    explain_at(ctl, &t, run_id, provider)
}

pub fn explain_at(ctl: std::sync::Arc<ControlContext>, t: &Target, run_id: &str, provider: Option<&str>) -> Result<RunView, String> {
    use crate::persistence::settings_store::SummaryProvider;
    let run = finished_at(t, run_id)?;
    if run.status == runtime::RunStatus::Ok {
        return Err("repo-scripts-not-failed".into());
    }
    if run.explanation.as_ref().is_some_and(|e| e.state == "pending") {
        return Ok(run);
    }
    let (default_provider, models, lang) = {
        let s = ctl.settings.read().unwrap();
        (s.summary_provider, s.summary_models.clone(), crate::i18n::ui_lang(&s))
    };
    let provider: SummaryProvider = match provider.map(str::trim).filter(|p| !p.is_empty()) {
        Some(p) => serde_json::from_value(serde_json::json!(p)).map_err(|_| "repo-scripts-bad-provider".to_string())?,
        None => default_provider,
    };
    let key = (provider == SummaryProvider::Openrouter).then(|| ctl.key_store.openrouter_key()).flatten();
    let pending = runtime::Explanation { state: "pending".into(), text: String::new(), source: provider.as_str().into(), error: String::new() };
    let view = runtime().update(&run.id, |r| r.explanation = Some(pending)).ok_or("repo-scripts-unknown-run")?;
    let text = facts(&run, 200);
    let id = run.id.clone();
    tauri::async_runtime::spawn(async move {
        let result = crate::summarizer::summarize(
            provider,
            crate::summarizer::SummaryPurpose::Study,
            explain_instruction(lang),
            &text,
            &models,
            key.as_deref(),
            lang,
        )
        .await;
        let done = match result {
            Ok(text) => runtime::Explanation { state: "done".into(), text: text.trim().to_string(), source: provider.as_str().into(), error: String::new() },
            Err(e) => runtime::Explanation { state: "failed".into(), text: String::new(), source: provider.as_str().into(), error: e.chars().take(300).collect() },
        };
        runtime().update(&id, |r| r.explanation = Some(done));
    });
    Ok(view)
}

/// 캐릭터에게 넘길 메시지(에이전트가 읽는 글이라 영어).
pub fn handoff_text(r: &RunView) -> String {
    format!(
        "[Agent Office · repository script failed] A person ran the repository script \"{label}\" in this repository and it {status}. They are handing it to you: find out why, tell them in a few lines, and fix what is safe to fix. Do not re-run destructive steps, force-push, reset or delete anything without asking first.\n\n{facts}",
        label = r.label,
        status = status_line(r),
        facts = facts(r, 80),
    )
}

/// 맡긴 것으로 적는다.
pub fn mark_handed_off(run_id: &str) {
    runtime().update(run_id, |r| r.handed_off_at = Some(now_ms()));
}

#[cfg(test)]
mod tests {
    use super::*;

    fn data() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("repo-scripts-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn repo() -> RepoId {
        RepoId { key: "github.com/acme/app".into(), name: "acme/app".into(), kind: "remote" }
    }

    #[test]
    fn new_and_changed_scripts_start_disabled_until_a_person_enables_them() {
        let d = data();
        let s = add(&d, &repo(), "Pull", "git pull --ff-only", "", None, "Ada").unwrap();
        assert!(!list(&d, &repo().key).unwrap()[0].enabled);
        set_enabled(&d, &repo().key, &s.id, true).unwrap();
        assert!(list(&d, &repo().key).unwrap()[0].enabled);
        assert_eq!(enabled_counts(&d).get(&repo().key), Some(&1));
        // 아무것도 안 바뀐 저장은 그대로, 바뀌면 다시 비활성 — 원래대로 되돌려도 마찬가지다.
        edit(&d, &repo().key, &s.id, &Edit { script: Some("git pull --ff-only".into()), ..Edit::default() }, "Ada").unwrap();
        assert!(list(&d, &repo().key).unwrap()[0].enabled);
        edit(&d, &repo().key, &s.id, &Edit { script: Some("git pull --rebase".into()), ..Edit::default() }, "Ada").unwrap();
        assert!(!list(&d, &repo().key).unwrap()[0].enabled);
        std::thread::sleep(std::time::Duration::from_millis(2));
        edit(&d, &repo().key, &s.id, &Edit { script: Some("git pull --ff-only".into()), ..Edit::default() }, "Ada").unwrap();
        assert!(!list(&d, &repo().key).unwrap()[0].enabled);
        delete(&d, &repo().key, &s.id).unwrap();
        assert!(list(&d, &repo().key).unwrap().is_empty());
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn rejects_bad_input_and_non_repositories() {
        let d = data();
        assert_eq!(add(&d, &RepoId::none(), "x", "y", "", None, "h").unwrap_err(), "repo-scripts-no-repo");
        assert_eq!(add(&d, &repo(), " ", "y", "", None, "h").unwrap_err(), "repo-scripts-empty");
        assert_eq!(add(&d, &repo(), "a\nb", "y", "", None, "h").unwrap_err(), "repo-scripts-bad-label");
        assert_eq!(edit(&d, &repo().key, "nope", &Edit::default(), "h").unwrap_err(), "repo-scripts-unknown");
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn timeout_is_part_of_the_reviewed_content() {
        let d = data();
        assert_eq!(add(&d, &repo(), "X", "true", "", Some(61), "h").unwrap_err(), "repo-scripts-bad-timeout");
        let s = add(&d, &repo(), "X", "true", "", Some(30), "h").unwrap();
        assert_eq!(s.timeout(), std::time::Duration::from_secs(1800));
        set_enabled(&d, &repo().key, &s.id, true).unwrap();
        edit(&d, &repo().key, &s.id, &Edit { timeout_min: Some(0), ..Edit::default() }, "h").unwrap();
        let now = &list(&d, &repo().key).unwrap()[0];
        assert_eq!((now.script.timeout_min, now.enabled), (None, false));
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn handoff_carries_the_facts_and_the_safety_rule() {
        let r = RunView {
            id: "r1".into(), agent_id: "a".into(), agent_name: "Ada".into(), repo_key: "k".into(), root: "/w/app".into(),
            script_id: "s".into(), label: "Push".into(), script: "git push".into(), origin: "web".into(), started_at: 1,
            ended_at: Some(2), exit: Some(1), status: runtime::RunStatus::Failed,
            output: (1..=100).map(|i| format!("l{i}")).collect::<Vec<_>>().join("\n"), lines: 100, dropped: 0, timeout_sec: 600,
            repo_state: vec!["ahead:2".into()], explanation: None, handed_off_at: None,
        };
        let text = handoff_text(&r);
        assert!(text.contains("failed with exit code 1") && text.contains("ahead:2") && text.contains("force-push"), "{text}");
        assert!(text.contains("l100") && !text.contains("l20\n"), "keeps only the tail");
    }

    #[test]
    fn reorder_follows_the_given_ids() {
        let d = data();
        let a = add(&d, &repo(), "A", "true", "", None, "h").unwrap();
        let b = add(&d, &repo(), "B", "true", "", None, "h").unwrap();
        reorder(&d, &repo().key, &[b.id.clone(), a.id.clone()]).unwrap();
        let ids: Vec<String> = list(&d, &repo().key).unwrap().into_iter().map(|s| s.script.id).collect();
        assert_eq!(ids, vec![b.id, a.id]);
        let _ = std::fs::remove_dir_all(d);
    }
}
