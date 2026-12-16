// src-tauri/src/repo_registry/mod.rs
//
// 저장소 등록부: 이 머신에서 일하는 저장소 목록(`<app_data>/repos.json`). 캐릭터와 상관없이 사람이 등록하고,
// 업무는 이 머신의 체크아웃을 id로, 머신 사이의 저장소를 원격 주소(key)로 가리킨다.
// TS 미러는 `src/shared/types/repoRegistry.ts`.
//
// - `key`: 원격이 있으면 원격 정규형(`github.com/acme/app`), 없으면 `local:<machineId>:<최상위>`,
//   git이 아닌 폴더(이주에서만 생김)는 `folder:<machineId>:<경로>`.
// - `order`: 타워 층 순서. 작은 값이 아래층이고, 새 항목은 맨 위(가장 큰 값 + 1)에 붙는다.
// - 쓰기는 `durable::write_atomic`(같은 폴더 tmp + fsync + rename)이고, 프로세스 안 잠금 하나로 읽고-고쳐-쓰기를 묶는다.
//
// 첫 실행 이주(프로필 cwd → 등록부, 업무 repo·담당 정리)는 `migrate`에 있다.
pub mod migrate;
pub mod worktree_name;
pub mod worktrees;

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use crate::link::repos::{self, RepoId};
use crate::persistence::durable;

pub const FILE_NAME: &str = "repos.json";
const SCHEMA_VERSION: u32 = 1;
const MAX_NAME_CHARS: usize = 80;
/// 폴더 메모 최대 글자 수(유니코드 스칼라).
pub const MAX_NOTE_CHARS: usize = 120;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RepoKind {
    /// git 저장소이고 원격이 있다(key = 원격 정규형).
    Remote,
    /// git 저장소인데 원격이 없다(key = `local:<machineId>:<최상위>`).
    Local,
    /// git이 아닌 폴더(이주에서만 생긴다).
    Folder,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoEntry {
    /// `r-xxxxxxxx`, 이 머신 안에서만 쓰는 id.
    pub id: String,
    pub key: String,
    /// 층 간판·목록 이름. 처음엔 최상위 폴더 이름이고 사람이 바꾼다.
    pub name: String,
    /// 이 머신의 저장소 최상위 경로(folder는 그 폴더).
    pub path: String,
    /// 원격 주소 정규형(`kind: remote`만).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remote_url: Option<String>,
    pub kind: RepoKind,
    pub order: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_used_at: Option<u64>,
    /// 이 저장소 업무의 워크트리 기본값(true 워크트리·false 저장소에서 바로). 없으면 머신 기본값(`workWorktreeDefault`)을
    /// 따른다. 업무에 고른 값이 있으면 그것이 먼저다(`uses_worktree`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub worktree: Option<bool>,
    /// 같은 key가 있는 다른 체크아웃을 기본값으로 쓴다.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub alternate: bool,
    /// 이 폴더(체크아웃)에만 붙는 짧은 한 줄 메모(이모지 가능, 예: `🕷️ 크롤링 전용`). 저장소를 보이는 곳마다 이름 옆에 붙는다.
    /// 같은 원격의 다른 클론과 나누지 않는다(원격 단위로 나누는 저장소 메모 `repo_memo`와 다르다).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

impl RepoEntry {
    /// 이름에 폴더 메모를 붙인 글(`app — 🕷️ 크롤링 전용`). 메모가 없으면 이름만.
    pub fn name_with_note(&self) -> String {
        match &self.note {
            Some(note) => format!("{} — {note}", self.name),
            None => self.name.clone(),
        }
    }

    /// 등록한 폴더가 이 머신에 없다(지웠거나 옮겼거나 디스크를 뗐다). 파일에 적지 않고 물을 때마다 디스크를 본다.
    pub fn folder_missing(&self) -> bool {
        !Path::new(&self.path).is_dir()
    }

    /// 화면에 보낼 저장소 값에 폴더 메모가 있으면 `note`로 싣는다.
    pub fn with_note(&self, mut value: serde_json::Value) -> serde_json::Value {
        if let Some(note) = &self.note {
            value["note"] = serde_json::json!(note);
        }
        value
    }

    pub fn work_ref(&self) -> serde_json::Value {
        serde_json::json!({ "key": self.key, "repoId": self.id })
    }

    /// 수신함의 repo: 줄에 쓰는 값. 등록이 없어져도 원격 key와 선택한 id를 보존한다.
    pub fn inbox_ref(&self) -> String {
        format!("checkout:{}:{}", self.id, self.key)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReposFile {
    version: u32,
    #[serde(default)]
    repos: Vec<RepoEntry>,
}

/// git이 아닌 폴더의 키.
pub fn folder_key(machine_id: &str, path: &str) -> String {
    format!("folder:{machine_id}:{path}")
}

pub fn new_id() -> String {
    format!("r-{}", &uuid::Uuid::new_v4().simple().to_string()[..8])
}

/// 경로의 마지막 이름(없으면 경로 그대로).
pub fn folder_name(path: &str) -> String {
    Path::new(path)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| path.to_string())
}

/// `<app_data>/repos.json` 읽기·쓰기. 같은 프로세스의 쓰기는 `LOCK` 하나로 줄 세운다.
pub struct RepoStore {
    file: PathBuf,
}

static LOCK: Mutex<()> = Mutex::new(());

impl RepoStore {
    pub fn new(app_data: &Path) -> Self {
        Self { file: app_data.join(FILE_NAME) }
    }

    fn read(&self) -> Result<Vec<RepoEntry>, String> {
        let bytes = match std::fs::read(&self.file) {
            Ok(b) => b,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(e.to_string()),
        };
        let file: ReposFile = serde_json::from_slice(&bytes).map_err(|e| format!("repos-corrupt: {e}"))?;
        if file.version != SCHEMA_VERSION {
            return Err(format!("repos-version: {}", file.version));
        }
        Ok(file.repos)
    }

    fn write(&self, repos: &[RepoEntry]) -> Result<(), String> {
        let bytes = serde_json::to_vec_pretty(&ReposFile { version: SCHEMA_VERSION, repos: repos.to_vec() })
            .map_err(|e| e.to_string())?;
        durable::write_atomic(&self.file, &bytes).map_err(|e| e.to_string())
    }

    /// 층 순서(아래층부터)로.
    pub fn list(&self) -> Result<Vec<RepoEntry>, String> {
        let _g = LOCK.lock().unwrap_or_else(|p| p.into_inner());
        let mut repos = self.read()?;
        sort(&mut repos);
        Ok(repos)
    }

    /// 읽고 고쳐 쓴다. `f`가 Err면 쓰지 않는다.
    pub fn update<T>(&self, f: impl FnOnce(&mut Vec<RepoEntry>) -> Result<T, String>) -> Result<T, String> {
        let _g = LOCK.lock().unwrap_or_else(|p| p.into_inner());
        let mut repos = self.read()?;
        let out = f(&mut repos)?;
        sort(&mut repos);
        self.write(&repos)?;
        Ok(out)
    }
}

fn sort(repos: &mut [RepoEntry]) {
    repos.sort_by(|a, b| a.order.partial_cmp(&b.order).unwrap_or(std::cmp::Ordering::Equal));
}

/// 맨 위 층 다음 순서.
pub fn next_order(repos: &[RepoEntry]) -> f64 {
    repos.iter().map(|r| r.order).fold(-1.0, f64::max) + 1.0
}

/// 찾은 저장소(최상위, 원격 정규형)로 새 항목을 만든다(순수). id·order는 호출자가 정한다.
pub fn entry_of(root: &str, remote: Option<&str>, machine_id: &str) -> (String, RepoKind, Option<String>) {
    let id = RepoId::from_found(Some((root, remote)), machine_id, "");
    let kind = if id.kind == "remote" { RepoKind::Remote } else { RepoKind::Local };
    (id.key, kind, remote.map(str::to_string))
}

/// 폴더를 등록부에 더한다(블로킹 — git을 부른다). 같은 체크아웃 경로의 중복 등록을 거절한다.
pub fn add(app_data: &Path, dir: &str, machine_id: &str) -> Result<RepoEntry, String> {
    let dir = crate::session::manager::expand_tilde(dir.trim().to_string());
    if dir.is_empty() || !Path::new(&dir).is_dir() {
        return Err("repo-not-dir".into());
    }
    let (root, remote) = repos::repo_of(Path::new(&dir)).ok_or("repo-not-git")?;
    let root = root.to_string_lossy().into_owned();
    let (key, kind, remote_url) = entry_of(&root, remote.as_deref(), machine_id);
    RepoStore::new(app_data).update(|repos| {
        if repos.iter().any(|r| same_dir(&r.path, &root)) {
            return Err("repo-exists".into());
        }
        let entry = RepoEntry {
            id: new_id(),
            alternate: repos.iter().any(|r| r.key == key),
            key,
            name: folder_name(&root),
            path: root,
            remote_url,
            kind,
            order: next_order(repos),
            last_used_at: None,
            worktree: None,
            note: None,
        };
        repos.push(entry.clone());
        Ok(entry)
    })
}

pub fn rename(app_data: &Path, id: &str, name: &str) -> Result<RepoEntry, String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > MAX_NAME_CHARS || name.chars().any(char::is_control) {
        return Err("repo-bad-name".into());
    }
    RepoStore::new(app_data).update(|repos| {
        let entry = repos.iter_mut().find(|r| r.id == id).ok_or("repo-not-found")?;
        entry.name = name.to_string();
        Ok(entry.clone())
    })
}

/// 저장소의 워크트리 기본값을 정한다. None이면 머신 기본값을 따른다.
pub fn set_worktree(app_data: &Path, id: &str, worktree: Option<bool>) -> Result<RepoEntry, String> {
    RepoStore::new(app_data).update(|repos| {
        let entry = repos.iter_mut().find(|r| r.id == id).ok_or("repo-not-found")?;
        entry.worktree = worktree;
        Ok(entry.clone())
    })
}

/// 폴더 메모를 정한다. 줄바꿈 같은 제어 문자는 빈칸으로 바꾸고, 비면 메모를 지운다.
pub fn set_note(app_data: &Path, id: &str, note: &str) -> Result<RepoEntry, String> {
    let note: String = note.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    let note = note.trim();
    if note.chars().count() > MAX_NOTE_CHARS {
        return Err("repo-bad-note".into());
    }
    RepoStore::new(app_data).update(|repos| {
        let entry = repos.iter_mut().find(|r| r.id == id).ok_or("repo-not-found")?;
        entry.note = (!note.is_empty()).then(|| note.to_string());
        Ok(entry.clone())
    })
}

/// 원격 주소만 지정한 업무가 이 머신에서 사용할 체크아웃을 정한다.
pub fn set_default_checkout(app_data: &Path, id: &str) -> Result<Vec<RepoEntry>, String> {
    RepoStore::new(app_data).update(|repos| {
        let key = repos.iter().find(|r| r.id == id).ok_or("repo-not-found")?.key.clone();
        for entry in repos.iter_mut().filter(|r| r.key == key) {
            entry.alternate = entry.id != id;
        }
        Ok(repos.clone())
    })
}

/// 등록부에서만 뺀다(폴더·업무는 그대로).
pub fn remove(app_data: &Path, id: &str) -> Result<(), String> {
    RepoStore::new(app_data).update(|repos| {
        let index = repos.iter().position(|r| r.id == id).ok_or("repo-not-found")?;
        let removed = repos.remove(index);
        if !removed.alternate {
            if let Some(next) = repos.iter_mut().filter(|r| r.key == removed.key).min_by(|a, b| a.id.cmp(&b.id)) {
                next.alternate = false;
            }
        }
        Ok(())
    })
}

/// 층 순서를 다시 정한다. `ids`는 아래층부터 모든 항목의 id(빠지거나 남거나 겹치면 거절).
pub fn reorder(app_data: &Path, ids: &[String]) -> Result<Vec<RepoEntry>, String> {
    RepoStore::new(app_data).update(|repos| {
        let mut seen = std::collections::HashSet::new();
        if ids.len() != repos.len() || !ids.iter().all(|id| seen.insert(id.as_str()) && repos.iter().any(|r| &r.id == id)) {
            return Err("repo-reorder-mismatch".into());
        }
        for r in repos.iter_mut() {
            r.order = ids.iter().position(|id| *id == r.id).unwrap_or(0) as f64;
        }
        let mut out = repos.clone();
        sort(&mut out);
        Ok(out)
    })
}

// ── 세션 폴더 ↔ 등록부 ──

/// `dir`을 품은(같거나 그 아래) 가장 깊은 등록부 항목(순수).
pub fn entry_for_dir<'a>(repos: &'a [RepoEntry], dir: &Path) -> Option<&'a RepoEntry> {
    repos
        .iter()
        .filter(|r| !r.path.is_empty() && dir.starts_with(Path::new(&r.path)))
        .max_by_key(|r| Path::new(&r.path).components().count())
}

fn kind_str(kind: RepoKind) -> &'static str {
    match kind {
        RepoKind::Remote => "remote",
        RepoKind::Local => "local",
        RepoKind::Folder => "folder",
    }
}

/// 세션 시작 폴더의 저장소(블로킹 — 등록부에 없으면 git을 부른다). 홈이거나 저장소가 아니면 None.
/// 등록부 항목이 있으면 그 key·이름(kind `folder` 포함), 없으면 git으로 찾은 `RepoId`(remote|local).
pub fn session_repo(app_data: &Path, dir: &Path, home: &Path) -> Option<RepoId> {
    if dir.as_os_str().is_empty() || dir == home {
        return None;
    }
    let repos = RepoStore::new(app_data).list().unwrap_or_default();
    if let Some(e) = entry_for_dir(&repos, dir) {
        return Some(RepoId { key: e.key.clone(), name: e.name.clone(), kind: kind_str(e.kind) });
    }
    let id = crate::repo_memo::repo_of_dir(app_data, dir);
    (id.kind != "none").then_some(id)
}

/// 세션을 연 체크아웃을 방금 썼다고 적는다(`last_used_at`).
pub fn touch(app_data: &Path, dir: &Path, at_ms: u64) -> Result<(), String> {
    let store = RepoStore::new(app_data);
    let repos = store.list()?;
    let Some(id) = entry_for_dir(&repos, dir).map(|r| &r.id) else {
        return Ok(());
    };
    store.update(|repos| {
        if let Some(r) = repos.iter_mut().find(|r| &r.id == id) {
            r.last_used_at = Some(at_ms);
        }
        Ok(())
    })
}

/// 업무 `repo`(`{url}`·`{key}`·`{none:true}`, `subpath`)를 이 머신에서 열 폴더.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WorkPlace {
    /// 저장소 없음(캐릭터 책상 폴더에서 연다).
    Home,
    /// 등록부 경로(+하위 경로).
    Dir(PathBuf),
    /// 이 머신 등록부에 없는 저장소(또는 모양이 다른 값).
    Unknown,
}

/// 주소만 저장된 기존 업무에 사용할 체크아웃.
pub fn default_entry<'a>(repos: &'a [RepoEntry], key: &str) -> Option<&'a RepoEntry> {
    repos.iter().filter(|r| r.key == key).min_by_key(|r| (r.alternate, &r.id))
}

/// 명시적으로 고른 체크아웃이 사라지면 같은 원격의 다른 경로로 실행하지 않는다.
pub fn entry_of_repo<'a>(repos: &'a [RepoEntry], repo: &serde_json::Value) -> Option<&'a RepoEntry> {
    let key = repo_value_key(repo)?;
    match repo.get("repoId") {
        Some(id) => repos.iter().find(|r| id.as_str() == Some(r.id.as_str()) && r.key == key),
        None => default_entry(repos, &key),
    }
}

fn no_repo(repo: &serde_json::Value) -> bool {
    repo.get("none").and_then(|v| v.as_bool()) == Some(true)
}

/// `base`에 업무 하위 경로를 붙인다. 저장소 안 상대 경로만(`..`·절대 경로는 버린다).
fn with_subpath(mut dir: PathBuf, repo: &serde_json::Value) -> PathBuf {
    if let Some(sub) = repo.get("subpath").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()) {
        let rel = Path::new(sub);
        if rel.is_relative() && !rel.components().any(|c| matches!(c, std::path::Component::ParentDir)) {
            dir.push(rel);
        }
    }
    dir
}

/// 업무 `repo` 값 → 이 머신 폴더(순수). `{url}`은 원격 정규형으로 등록부 key와 맞춘다.
pub fn work_place(repos: &[RepoEntry], repo: &serde_json::Value) -> WorkPlace {
    if no_repo(repo) { return WorkPlace::Home; }
    match entry_of_repo(repos, repo) {
        None => WorkPlace::Unknown,
        Some(entry) => WorkPlace::Dir(with_subpath(PathBuf::from(&entry.path), repo)),
    }
}

/// 이 머신의 워크트리 기본값(`settings.json`의 `workWorktreeDefault`, 없으면 켜짐). 업무 저장소에 `worktree`가 없을 때 쓴다.
pub fn worktree_default(app_data: &Path) -> bool {
    std::fs::read(app_data.join("settings.json"))
        .ok()
        .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
        .and_then(|v| v["workWorktreeDefault"].as_bool())
        .unwrap_or(true)
}

/// 업무 저장소 값의 워크트리 기본값(순수): 등록부 항목의 `worktree`, 없으면(모르는 저장소 포함) 머신 기본값 `global`.
/// TS `workPlace.ts` `repoWorktreeDefault`와 같은 규칙이다.
pub fn repo_worktree_default(repos: &[RepoEntry], repo: &serde_json::Value, global: bool) -> bool {
    entry_of_repo(repos, repo).and_then(|e| e.worktree).unwrap_or(global)
}

/// 업무 저장소가 워크트리에서 일하는지(순수): 업무 저장소의 `worktree`(true 워크트리·false 저장소에서 바로), 없으면 기본값
/// (`repo_worktree_default`로 구한 저장소 기본값). TS `workStart.ts` `usesWorktree`와 같은 규칙이다.
pub fn uses_worktree(repo: &serde_json::Value, default: bool) -> bool {
    repo.get("worktree").and_then(|v| v.as_bool()).unwrap_or(default)
}

/// 업무를 보낼 폴더(순수, 부수 효과 없음): `work_place`에 워크트리(`uses_worktree`, 기본값은 등록부 항목의 `worktree` → 머신
/// 기본값 `default_worktree`)면 그 자리를 쓴다. `worktree_id`는
/// 워크트리 이름(`worktree_owner`)이고, 비면(업무 없이 저장소로 시작) 워크트리를 쓰지 않는다. 브랜치를 바꾸거나 워크트리를 만드는 일은 `prepare_work_dir`가 한다. `repo`가 없으면 홈.
pub fn planned_work_dir(repos: &[RepoEntry], repo: Option<&serde_json::Value>, worktree_id: &str, default_worktree: bool) -> WorkPlace {
    let Some(repo) = repo else { return WorkPlace::Home };
    if no_repo(repo) { return WorkPlace::Home; }
    match entry_of_repo(repos, repo) {
        None => WorkPlace::Unknown,
        Some(entry) => {
            let root = PathBuf::from(&entry.path);
            // 워크트리가 이미 있으면 그 실제 폴더(사람 읽기용 이름 `<슬러그>-<id>`), 없으면 id 자리.
            let base = if !worktree_id.is_empty() && uses_worktree(repo, entry.worktree.unwrap_or(default_worktree)) {
                repos::find_worktree(&root, worktree_id).unwrap_or_else(|| repos::worktree_path(&root, worktree_id))
            } else {
                root
            };
            WorkPlace::Dir(with_subpath(base, repo))
        }
    }
}

/// 업무 작업 폴더를 준비한다(블로킹): 등록부 경로에서 브랜치·워크트리·하위 경로를 `link::repos::prepare`로 맞춘다
/// (머신 연동의 받는 쪽과 같은 규칙). `worktree`가 없으면 등록부 항목의 기본값, 그것도 없으면 이 머신 기본값을 따른다. 저장소 없음·`repo` 없음이면 홈,
/// 등록부에 없는 저장소면 `work-repo-missing`, 등록했지만 폴더가 없으면 `work-repo-folder-missing`(없는 저장소 자리에
/// `.worktrees` 폴더를 만들지 않는다). 워크트리를 새로 만들면 `namer`로 사람 읽기용 이름을 붙인다.
pub fn prepare_work_dir(
    app_data: &Path,
    repo: Option<&serde_json::Value>,
    worktree_id: &str,
    home: &str,
    namer: &worktree_name::WorktreeNamer,
) -> Result<String, String> {
    let Some(repo) = repo else { return Ok(home.to_string()) };
    if no_repo(repo) { return Ok(home.to_string()); }
    let list = RepoStore::new(app_data).list()?;
    let entry = entry_of_repo(&list, repo).ok_or("work-repo-missing")?;
    if entry.folder_missing() { return Err("work-repo-folder-missing".into()); }
    let text = |k: &str| repo.get(k).and_then(|v| v.as_str());
    let worktree = !worktree_id.is_empty() && uses_worktree(repo, entry.worktree.unwrap_or_else(|| worktree_default(app_data)));
    repos::prepare_named(Path::new(&entry.path), worktree_id, text("subpath"), text("branch"), worktree, &|| namer.slug())
        .map(|p| p.to_string_lossy().into_owned())
}

/// 업무가 일할 저장소 값(순수): 자기 `repo`, 없으면 큐 요청은 큐 루트의 것, 플랜 단계는 그 단계를 품은 플랜 루트의 것.
/// 렌더러 `workpanels/workStart.ts` `inheritedRepo`와 같은 규칙이다. 어디에도 없으면 None(홈).
pub fn inherited_repo<'a>(items: &'a [crate::types::WorkItem], item: &'a crate::types::WorkItem) -> Option<&'a serde_json::Value> {
    if let Some(repo) = item.repo.as_ref() {
        return Some(repo);
    }
    if let Some(root) = item.queue_root.as_deref().and_then(|id| items.iter().find(|i| i.id == id)) {
        return root.repo.as_ref();
    }
    containing_plan(items, item, true).and_then(|root| root.repo.as_ref())
}

/// 업무의 워크트리 이름(순수): 큐 요청은 큐 루트, 반복 예약 회차는 템플릿, 플랜 단계는 그 플랜 루트, 아니면 자기 id.
/// 한 흐름의 업무들이 워크트리 하나를 이어 쓰게 한다(플랜 단계가 앞 단계 결과를 보고, 회차마다 워크트리가 쌓이지 않는다).
/// TS `workStart.ts` `worktreeOwner`와 같은 규칙이다.
pub fn worktree_owner<'a>(items: &'a [crate::types::WorkItem], item: &'a crate::types::WorkItem) -> &'a str {
    if let Some(root) = item.queue_root.as_deref() {
        return root;
    }
    if let Some(template) = item.scheduled_from.as_deref() {
        return template;
    }
    containing_plan(items, item, false).map_or(item.id.as_str(), |root| root.id.as_str())
}

/// 업무를 단계로 품은 플랜 루트(선행 업무를 따라 올라가며 찾는다). `with_repo`면 저장소를 정한 루트만 본다.
fn containing_plan<'a>(items: &'a [crate::types::WorkItem], item: &crate::types::WorkItem, with_repo: bool) -> Option<&'a crate::types::WorkItem> {
    let by_id: std::collections::HashMap<&str, &crate::types::WorkItem> = items.iter().map(|i| (i.id.as_str(), i)).collect();
    items.iter().filter(|r| r.plan && r.id != item.id && (!with_repo || r.repo.is_some())).find(|root| {
        let mut seen = std::collections::HashSet::new();
        let mut stack: Vec<&str> = root.depends_on.iter().map(String::as_str).collect();
        while let Some(id) = stack.pop() {
            if id == item.id {
                return true;
            }
            if id == root.id || !seen.insert(id) {
                continue;
            }
            if let Some(dep) = by_id.get(id) {
                stack.extend(dep.depends_on.iter().map(String::as_str));
            }
        }
        false
    })
}

// ── 저장소 지정(`office-task --repo`, 플랜 문서 `repo:`) ──

/// `--repo` 값이 가리키는 것.
#[derive(Debug, Clone, PartialEq)]
pub enum RepoSpec<'a> {
    /// 등록부 항목.
    Entry(&'a RepoEntry),
    /// 저장소 없음(`none`, 캐릭터 책상 폴더에서 연다).
    None,
}

impl RepoSpec<'_> {
    /// 업무 `repo` 값: `{key}` 또는 `{none:true}`.
    pub fn value(&self) -> serde_json::Value {
        match self {
            Self::Entry(e) => e.work_ref(),
            Self::None => serde_json::json!({ "none": true }),
        }
    }
    /// 수신함·문서에 쓰는 값: key 또는 `none`.
    pub fn wire(&self) -> String {
        match self {
            Self::Entry(e) => e.inbox_ref(),
            Self::None => "none".into(),
        }
    }
}

/// 저장소 지정 하나를 등록부에서 찾는다(순수). 받는 모양: `none`, `.`(= `cwd`를 품은 등록 저장소), 등록부 id(`r-…`),
/// key, 원격 주소(정규형이 key와 같은 것), 이름(같은 이름이 하나뿐일 때, 대소문자 무시는 정확히 맞는 것이 없을 때만).
/// 실패하면 오류 코드: `repo-unknown`, `repo-ambiguous`, `repo-cwd-unknown`(`.`인데 그 폴더가 등록되지 않음), `repo-empty`.
pub fn resolve_spec<'a>(repos: &'a [RepoEntry], spec: &str, cwd: Option<&Path>) -> Result<RepoSpec<'a>, &'static str> {
    let spec = spec.trim();
    if spec.is_empty() {
        return Err("repo-empty");
    }
    if spec.eq_ignore_ascii_case("none") {
        return Ok(RepoSpec::None);
    }
    if spec == "." {
        return cwd.and_then(|dir| entry_for_dir(repos, dir)).map(RepoSpec::Entry).ok_or("repo-cwd-unknown");
    }
    if let Some(e) = repos.iter().find(|r| r.id == spec) {
        return Ok(RepoSpec::Entry(e));
    }
    if let Some(e) = default_entry(repos, spec) {
        return Ok(RepoSpec::Entry(e));
    }
    let named = |exact: bool| -> Vec<&'a RepoEntry> {
        repos.iter().filter(|r| if exact { r.name.trim() == spec } else { r.name.trim().to_lowercase() == spec.to_lowercase() }).collect()
    };
    for exact in [true, false] {
        match named(exact).as_slice() {
            [one] => return Ok(RepoSpec::Entry(one)),
            [] => {}
            _ => return Err("repo-ambiguous"),
        }
    }
    if let Some(key) = repos::normalize_remote(spec) {
        if let Some(e) = default_entry(repos, &key) {
            return Ok(RepoSpec::Entry(e));
        }
    }
    // 폴더 경로로 준 것: 그 폴더를 품은 등록 저장소.
    let path = Path::new(spec);
    if path.is_absolute() {
        if let Some(e) = entry_for_dir(repos, path) {
            return Ok(RepoSpec::Entry(e));
        }
    }
    Err("repo-unknown")
}

/// 업무 `repo` 값이 가리키는 key(`{key}` 또는 `{url}`의 정규형). 저장소 없음·모양이 다르면 None.
pub fn repo_value_key(repo: &serde_json::Value) -> Option<String> {
    if no_repo(repo) {
        return None;
    }
    match (repo.get("key").and_then(|v| v.as_str()), repo.get("url").and_then(|v| v.as_str())) {
        (Some(k), _) if !k.is_empty() => Some(k.to_string()),
        (_, Some(url)) => repos::normalize_remote(url),
        _ => None,
    }
}

/// 사람에게 보일 저장소 이름: 등록부 이름, 없으면 key의 짧은 이름. 저장소 없음은 None(`{none:true}`·값 없음).
pub fn repo_label(repos: &[RepoEntry], repo: Option<&serde_json::Value>) -> Option<String> {
    let repo = repo?;
    let key = repo_value_key(repo)?;
    Some(match entry_of_repo(repos, repo) {
        Some(e) => e.name.clone(),
        None if key.starts_with("local:") || key.starts_with("folder:") => folder_name(key.rsplit(':').next().unwrap_or(&key)),
        None => repos::remote_name(&key),
    })
}

/// 두 폴더가 같은 곳인가. 끝 구분자·심볼릭 링크 차이는 무시한다(없는 경로는 글자로 비교).
pub fn same_dir(a: &str, b: &str) -> bool {
    let norm = |p: &str| {
        let path = Path::new(p);
        std::fs::canonicalize(path).unwrap_or_else(|_| path.components().collect::<PathBuf>())
    };
    norm(a) == norm(b)
}

/// `repos.json` 바뀜 감시: `office-task repos add|remove`는 앱 밖에서 파일을 바로 고치므로, 앱이 1초마다 바이트를 견주어
/// 바뀌면 렌더러에 알린다(`repo-registry-changed`). 처음 한 번은 기준만 잡는다.
pub struct RegistryWatcher {
    file: PathBuf,
    last: Option<Option<Vec<u8>>>,
}

impl RegistryWatcher {
    pub fn new(app_data: &Path) -> Self {
        Self { file: app_data.join(FILE_NAME), last: None }
    }

    /// 지난번과 달라졌으면 true.
    pub fn poll(&mut self) -> bool {
        let now = match std::fs::read(&self.file) {
            Ok(b) => Some(b),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
            Err(_) => return false,
        };
        let changed = self.last.as_ref().is_some_and(|last| *last != now);
        self.last = Some(now);
        changed
    }
}

/// 등록부 감시 스레드. 바뀔 때마다 `on_change`.
pub fn spawn_watcher(app_data: PathBuf, interval: std::time::Duration, mut on_change: impl FnMut() + Send + 'static) {
    let _ = std::thread::Builder::new().name("repo-registry-watch".into()).spawn(move || {
        let mut watcher = RegistryWatcher::new(&app_data);
        watcher.poll();
        loop {
            std::thread::sleep(interval);
            if watcher.poll() { on_change(); }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn git(dir: &Path, args: &[&str]) {
        let ok = std::process::Command::new("git").args(args).current_dir(dir).output().map(|o| o.status.success()).unwrap_or(false);
        assert!(ok, "git {args:?}");
    }

    #[test]
    fn add_registers_the_toplevel_rejects_same_path_and_non_git() {
        let data = tempfile::tempdir().unwrap();
        let work = tempfile::tempdir().unwrap();
        let app = work.path().join("app");
        std::fs::create_dir_all(app.join("web")).unwrap();
        git(&app, &["init", "-q"]);
        git(&app, &["remote", "add", "origin", "git@github.com:Acme/App.git"]);

        let e = add(data.path(), app.join("web").to_str().unwrap(), "m1").unwrap();
        assert_eq!(e.key, "github.com/Acme/App");
        assert_eq!(e.kind, RepoKind::Remote);
        assert_eq!(e.name, "app");
        assert_eq!(e.remote_url.as_deref(), Some("github.com/Acme/App"));
        assert_eq!(e.order, 0.0);
        assert!(e.id.starts_with("r-") && e.id.len() == 10);
        assert_eq!(add(data.path(), app.to_str().unwrap(), "m1").unwrap_err(), "repo-exists");

        let plain = work.path().join("plain");
        std::fs::create_dir_all(&plain).unwrap();
        assert_eq!(add(data.path(), plain.to_str().unwrap(), "m1").unwrap_err(), "repo-not-git");
        assert_eq!(add(data.path(), work.path().join("nope").to_str().unwrap(), "m1").unwrap_err(), "repo-not-dir");

        let local = work.path().join("local");
        std::fs::create_dir_all(&local).unwrap();
        git(&local, &["init", "-q"]);
        let l = add(data.path(), local.to_str().unwrap(), "m1").unwrap();
        assert_eq!(l.kind, RepoKind::Local);
        assert!(l.key.starts_with("local:m1:"), "{}", l.key);
        assert_eq!(l.order, 1.0, "새 저장소는 맨 위");
        assert_eq!(RepoStore::new(data.path()).list().unwrap().len(), 2);
    }

    #[test]
    fn duplicate_checkouts_keep_an_explicit_target_and_a_configurable_default() {
        let data = tempfile::tempdir().unwrap();
        let work = tempfile::tempdir().unwrap();
        let register = |name: &str| {
            let root = work.path().join(name);
            std::fs::create_dir(&root).unwrap();
            git(&root, &["init", "-q", "-b", "main"]);
            git(&root, &["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "base", "--allow-empty"]);
            git(&root, &["remote", "add", "origin", "https://github.com/acme/app.git"]);
            add(data.path(), root.to_str().unwrap(), "m1").unwrap()
        };
        let first = register("app");
        let second = register("app-nightly");
        let legacy = serde_json::json!({ "key": first.key });
        let ordered = reorder(data.path(), &[second.id.clone(), first.id.clone()]).unwrap();
        assert_eq!(entry_of_repo(&ordered, &legacy).unwrap().id, first.id);
        assert_eq!(entry_of_repo(&ordered, &second.work_ref()).unwrap().id, second.id);
        touch(data.path(), Path::new(&second.path), 42).unwrap();
        let updated = set_default_checkout(data.path(), &second.id).unwrap();
        assert_eq!(entry_of_repo(&updated, &legacy).unwrap().id, second.id);
        assert_eq!(entry_of_repo(&updated, &first.work_ref()).unwrap().id, first.id);
        assert_eq!(entry_of_repo(&updated, &legacy).unwrap().last_used_at, Some(42));
        assert_eq!(entry_of_repo(&updated, &first.work_ref()).unwrap().last_used_at, None);
        assert_eq!(resolve_spec(&updated, "git@github.com:acme/app.git", None), Ok(RepoSpec::Entry(&updated[0])));

        let nightly_root = Path::new(&second.path);
        git(nightly_root, &["branch", "report-source"]);
        git(nightly_root, &["switch", "report-source"]);
        git(nightly_root, &["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "report", "--allow-empty"]);
        git(nightly_root, &["update-ref", "refs/remotes/origin/report", "HEAD"]);
        git(nightly_root, &["switch", "main"]);
        let mut nightly = second.work_ref();
        nightly["branch"] = serde_json::json!("report");
        nightly["worktree"] = serde_json::json!(true);
        let namer = worktree_name::WorktreeNamer::plain("");
        let path = prepare_work_dir(data.path(), Some(&nightly), "scheduled-template", "", &namer).unwrap();
        assert!(Path::new(&path).starts_with(nightly_root));
        assert_eq!(repos::git(Path::new(&path), &["rev-parse", "HEAD"]), repos::git(nightly_root, &["rev-parse", "refs/remotes/origin/report"]));
        assert_eq!(repos::git(Path::new(&first.path), &["branch", "--show-current"]).as_deref(), Some("main"));

        remove(data.path(), &second.id).unwrap();
        let remaining = RepoStore::new(data.path()).list().unwrap();
        assert_eq!(entry_of_repo(&remaining, &legacy).unwrap().id, first.id);
        assert_eq!(prepare_work_dir(data.path(), Some(&nightly), "scheduled-template", "", &namer).unwrap_err(), "work-repo-missing");
    }

    fn entry(id: &str, key: &str, path: &str, kind: RepoKind) -> RepoEntry {
        RepoEntry { id: id.into(), key: key.into(), name: id.into(), path: path.into(), remote_url: None, kind, order: 0.0, last_used_at: None, worktree: None, alternate: false, note: None }
    }

    #[test]
    fn resolve_spec_accepts_names_keys_urls_dot_and_none() {
        let mut app = entry("r-app00001", "github.com/acme/app", "/w/app", RepoKind::Remote);
        app.name = "app".into();
        app.remote_url = Some("github.com/acme/app".into());
        let mut docs = entry("r-docs0001", "local:m1:/w/docs", "/w/docs", RepoKind::Local);
        docs.name = "Docs".into();
        let mut twin = entry("r-twin0001", "local:m1:/x/docs", "/x/docs", RepoKind::Local);
        twin.name = "twin".into();
        let repos = vec![app, docs, twin];
        let id = |s: Result<RepoSpec, &str>| match s { Ok(RepoSpec::Entry(e)) => e.id.clone(), Ok(RepoSpec::None) => "none".into(), Err(c) => c.into() };
        assert_eq!(id(resolve_spec(&repos, "app", None)), "r-app00001");
        assert_eq!(id(resolve_spec(&repos, "docs", None)), "r-docs0001", "대소문자 무시");
        assert_eq!(id(resolve_spec(&repos, "r-twin0001", None)), "r-twin0001");
        assert_eq!(id(resolve_spec(&repos, "local:m1:/w/docs", None)), "r-docs0001");
        assert_eq!(id(resolve_spec(&repos, "git@github.com:acme/app.git", None)), "r-app00001");
        assert_eq!(id(resolve_spec(&repos, "https://github.com/acme/app", None)), "r-app00001");
        assert_eq!(id(resolve_spec(&repos, ".", Some(Path::new("/w/app/src")))), "r-app00001");
        assert_eq!(id(resolve_spec(&repos, ".", Some(Path::new("/elsewhere")))), "repo-cwd-unknown");
        assert_eq!(id(resolve_spec(&repos, "/w/docs/a", None)), "r-docs0001");
        assert_eq!(id(resolve_spec(&repos, "NONE", None)), "none");
        assert_eq!(id(resolve_spec(&repos, "nope", None)), "repo-unknown");
        assert_eq!(id(resolve_spec(&repos, " ", None)), "repo-empty");
        let mut dup = repos.clone();
        dup[2].name = "Docs".into();
        assert_eq!(id(resolve_spec(&dup, "Docs", None)), "repo-ambiguous");
        assert_eq!(RepoSpec::Entry(&repos[0]).value(), serde_json::json!({ "key": "github.com/acme/app", "repoId": "r-app00001" }));
        assert_eq!(RepoSpec::None.wire(), "none");
        assert_eq!(repo_label(&repos, Some(&serde_json::json!({ "url": "git@github.com:acme/app.git" }))).as_deref(), Some("app"));
        assert_eq!(repo_label(&repos, Some(&serde_json::json!({ "key": "github.com/other/site" }))).as_deref(), Some("other/site"));
        assert_eq!(repo_label(&repos, Some(&serde_json::json!({ "none": true }))), None);
    }

    #[test]
    fn entry_for_dir_picks_the_deepest_containing_entry() {
        let repos = vec![entry("outer", "k-outer", "/w/app", RepoKind::Local), entry("inner", "k-inner", "/w/app/vendor/lib", RepoKind::Local)];
        assert_eq!(entry_for_dir(&repos, Path::new("/w/app/src")).unwrap().id, "outer");
        assert_eq!(entry_for_dir(&repos, Path::new("/w/app/vendor/lib/x")).unwrap().id, "inner");
        assert_eq!(entry_for_dir(&repos, Path::new("/w/app")).unwrap().id, "outer");
        assert!(entry_for_dir(&repos, Path::new("/w/application")).is_none(), "경로 경계로만 맞춘다");
    }

    #[test]
    fn session_repo_skips_home_and_prefers_the_registry() {
        let data = tempfile::tempdir().unwrap();
        let work = tempfile::tempdir().unwrap();
        let plain = work.path().join("plain");
        std::fs::create_dir_all(plain.join("sub")).unwrap();
        assert_eq!(session_repo(data.path(), work.path(), work.path()), None, "홈은 저장소 없음");
        assert_eq!(session_repo(data.path(), &plain, work.path()), None, "git 아님·등록부 없음");
        let key = folder_key("m1", plain.to_str().unwrap());
        RepoStore::new(data.path())
            .update(|r| {
                r.push(RepoEntry { name: "평범".into(), ..entry("r-1", &key, plain.to_str().unwrap(), RepoKind::Folder) });
                Ok(())
            })
            .unwrap();
        let got = session_repo(data.path(), &plain.join("sub"), work.path()).unwrap();
        assert_eq!((got.key.as_str(), got.name.as_str(), got.kind), (key.as_str(), "평범", "folder"));
        touch(data.path(), &plain, 42).unwrap();
        touch(data.path(), Path::new("no-such"), 43).unwrap();
        assert_eq!(RepoStore::new(data.path()).list().unwrap()[0].last_used_at, Some(42));
    }

    #[test]
    fn work_place_resolves_key_url_none_and_subpath() {
        let repos = vec![RepoEntry { remote_url: Some("github.com/acme/app".into()), ..entry("r-1", "github.com/acme/app", "/w/app", RepoKind::Remote) }];
        assert_eq!(work_place(&repos, &serde_json::json!({ "none": true })), WorkPlace::Home);
        assert_eq!(work_place(&repos, &serde_json::json!({ "key": "github.com/acme/app" })), WorkPlace::Dir("/w/app".into()));
        assert_eq!(work_place(&repos, &serde_json::json!({ "url": "git@github.com:acme/app.git", "subpath": "web" })), WorkPlace::Dir("/w/app/web".into()));
        assert_eq!(work_place(&repos, &serde_json::json!({ "key": "github.com/acme/app", "subpath": "../x" })), WorkPlace::Dir("/w/app".into()));
        assert_eq!(work_place(&repos, &serde_json::json!({ "key": "github.com/acme/other" })), WorkPlace::Unknown);
        assert_eq!(work_place(&repos, &serde_json::json!({})), WorkPlace::Unknown);
    }

    #[test]
    fn planned_work_dir_follows_worktree_and_none() {
        let repos = vec![entry("r-1", "github.com/acme/app", "/w/app", RepoKind::Remote)];
        let repo = serde_json::json!({ "key": "github.com/acme/app", "worktree": true, "subpath": "web" });
        assert_eq!(planned_work_dir(&repos, Some(&repo), "t-1", false), WorkPlace::Dir("/w/app/.worktrees/t-1/web".into()));
        // `worktree`가 없으면 기본값, false면 기본값이 켜져 있어도 저장소에서 바로.
        let plain = serde_json::json!({ "key": "github.com/acme/app" });
        assert_eq!(planned_work_dir(&repos, Some(&plain), "t-1", false), WorkPlace::Dir("/w/app".into()));
        assert_eq!(planned_work_dir(&repos, Some(&plain), "t-1", true), WorkPlace::Dir("/w/app/.worktrees/t-1".into()));
        let direct = serde_json::json!({ "key": "github.com/acme/app", "worktree": false });
        assert_eq!(planned_work_dir(&repos, Some(&direct), "t-1", true), WorkPlace::Dir("/w/app".into()));
        assert_eq!(planned_work_dir(&repos, Some(&plain), "", true), WorkPlace::Dir("/w/app".into()), "업무 없는 시작은 저장소에서");
        assert_eq!(planned_work_dir(&repos, None, "t-1", true), WorkPlace::Home);
        assert_eq!(planned_work_dir(&repos, Some(&serde_json::json!({ "none": true })), "t-1", true), WorkPlace::Home);
        assert_eq!(planned_work_dir(&repos, Some(&serde_json::json!({ "key": "local:m:/x" })), "t-1", true), WorkPlace::Unknown);
    }

    #[test]
    fn repo_worktree_default_sits_between_task_and_machine() {
        let off = RepoEntry { worktree: Some(false), ..entry("r-1", "github.com/acme/app", "/w/app", RepoKind::Remote) };
        let on = RepoEntry { worktree: Some(true), ..entry("r-2", "github.com/acme/web", "/w/web", RepoKind::Remote) };
        let plain = entry("r-3", "github.com/acme/doc", "/w/doc", RepoKind::Remote);
        let repos = vec![off, on, plain];
        let app = serde_json::json!({ "key": "github.com/acme/app" });
        let web = serde_json::json!({ "url": "https://github.com/acme/web.git" });
        let doc = serde_json::json!({ "key": "github.com/acme/doc" });
        assert!(!repo_worktree_default(&repos, &app, true), "저장소 값이 머신 기본값보다 먼저");
        assert!(repo_worktree_default(&repos, &web, false));
        assert!(repo_worktree_default(&repos, &doc, true), "저장소 값이 없으면 머신 기본값");
        assert!(!repo_worktree_default(&repos, &serde_json::json!({ "key": "local:m:/x" }), false));
        assert_eq!(planned_work_dir(&repos, Some(&app), "t-1", true), WorkPlace::Dir("/w/app".into()));
        assert_eq!(planned_work_dir(&repos, Some(&web), "t-1", false), WorkPlace::Dir("/w/web/.worktrees/t-1".into()));
        let forced = serde_json::json!({ "key": "github.com/acme/app", "worktree": true });
        assert_eq!(planned_work_dir(&repos, Some(&forced), "t-1", false), WorkPlace::Dir("/w/app/.worktrees/t-1".into()), "업무 값이 맨 먼저");
    }

    #[test]
    fn inherited_repo_uses_own_then_queue_root_then_plan_root() {
        let item = |v: serde_json::Value| -> crate::types::WorkItem {
            let mut base = serde_json::json!({ "title": "", "body": "b", "status": "todo", "order": 0.0, "sessionIds": [], "createdAt": 1, "updatedAt": 1 });
            base.as_object_mut().unwrap().extend(v.as_object().unwrap().clone());
            serde_json::from_value(base).unwrap()
        };
        let items = vec![
            item(serde_json::json!({ "id": "plan", "plan": true, "dependsOn": ["s2"], "repo": { "key": "k-plan" } })),
            item(serde_json::json!({ "id": "s1" })),
            item(serde_json::json!({ "id": "s2", "dependsOn": ["s1"] })),
            item(serde_json::json!({ "id": "own", "dependsOn": [], "repo": { "none": true } })),
            item(serde_json::json!({ "id": "q", "repo": { "key": "k-q" } })),
            item(serde_json::json!({ "id": "req", "queueRoot": "q" })),
            item(serde_json::json!({ "id": "lone" })),
        ];
        let repo = |id: &str| inherited_repo(&items, items.iter().find(|i| i.id == id).unwrap()).cloned();
        assert_eq!(repo("s1"), Some(serde_json::json!({ "key": "k-plan" })), "간접 단계도 플랜 루트를 따른다");
        assert_eq!(repo("own"), Some(serde_json::json!({ "none": true })));
        assert_eq!(repo("req"), Some(serde_json::json!({ "key": "k-q" })));
        assert_eq!(repo("lone"), None);
        let owner = |id: &str| worktree_owner(&items, items.iter().find(|i| i.id == id).unwrap()).to_string();
        assert_eq!(owner("s1"), "plan", "플랜 단계는 루트 워크트리를 이어 쓴다");
        assert_eq!(owner("req"), "q");
        assert_eq!(owner("lone"), "lone");
        let run = item(serde_json::json!({ "id": "run-1", "scheduledFrom": "tpl" }));
        assert_eq!(worktree_owner(&items, &run), "tpl");
    }

    #[test]
    fn prepare_work_dir_resolves_registry_and_rejects_unknown() {
        let data = tempfile::tempdir().unwrap();
        let work = tempfile::tempdir().unwrap();
        let app = work.path().join("app");
        std::fs::create_dir_all(app.join("web")).unwrap();
        git(&app, &["init", "-q"]);
        let e = add(data.path(), app.to_str().unwrap(), "m1").unwrap();
        let home = work.path().to_str().unwrap();
        let got = prepare_work_dir(data.path(), Some(&serde_json::json!({ "key": e.key, "subpath": "web", "worktree": false })), "t-1", home, &worktree_name::WorktreeNamer::plain("")).unwrap();
        assert!(same_dir(&got, app.join("web").to_str().unwrap()), "{got}");
        // `worktree`가 없으면 이 머신 기본값(`settings.json`, 없으면 켜짐)을 따른다.
        assert!(worktree_default(data.path()));
        std::fs::write(data.path().join("settings.json"), r#"{"workWorktreeDefault":false}"#).unwrap();
        assert!(!worktree_default(data.path()));
        let got = prepare_work_dir(data.path(), Some(&serde_json::json!({ "key": e.key, "subpath": "web" })), "t-1", home, &worktree_name::WorktreeNamer::plain("")).unwrap();
        assert!(same_dir(&got, app.join("web").to_str().unwrap()), "{got}");
        assert_eq!(prepare_work_dir(data.path(), Some(&serde_json::json!({ "none": true })), "t-1", home, &worktree_name::WorktreeNamer::plain("")).unwrap(), home);
        assert_eq!(prepare_work_dir(data.path(), None, "t-1", home, &worktree_name::WorktreeNamer::plain("")).unwrap(), home);
        assert_eq!(prepare_work_dir(data.path(), Some(&serde_json::json!({ "key": "local:m9:/nope" })), "t-1", home, &worktree_name::WorktreeNamer::plain("")).unwrap_err(), "work-repo-missing");
        assert!(same_dir(&format!("{}/", app.display()), app.to_str().unwrap()));
        assert!(!same_dir(app.to_str().unwrap(), app.join("web").to_str().unwrap()));
        // 등록한 폴더가 사라졌으면 거절하고, 그 자리에 워크트리 폴더를 만들지 않는다.
        assert!(!e.folder_missing());
        std::fs::remove_dir_all(&app).unwrap();
        assert!(e.folder_missing());
        for worktree in [true, false] {
            let repo = serde_json::json!({ "key": e.key, "worktree": worktree });
            assert_eq!(prepare_work_dir(data.path(), Some(&repo), "t-1", home, &worktree_name::WorktreeNamer::plain("")).unwrap_err(), "work-repo-folder-missing");
        }
        assert!(!app.exists());
    }

    #[test]
    fn missing_checkout_stays_listed_and_can_be_removed() {
        let data = tempfile::tempdir().unwrap();
        let work = tempfile::tempdir().unwrap();
        let app = work.path().join("app");
        let moved = work.path().join("moved");
        std::fs::create_dir(&app).unwrap();
        git(&app, &["init", "-q"]);
        let entry = add(data.path(), app.to_str().unwrap(), "m1").unwrap();
        std::fs::rename(&app, &moved).unwrap();

        let store = RepoStore::new(data.path());
        let listed = store.list().unwrap();
        assert_eq!(listed.as_slice(), std::slice::from_ref(&entry));
        assert!(listed[0].folder_missing());
        remove(data.path(), &entry.id).unwrap();
        assert!(store.list().unwrap().is_empty());
        assert!(moved.join(".git").is_dir());
    }

    #[test]
    fn watcher_reports_changes_after_the_baseline() {
        let data = tempfile::tempdir().unwrap();
        let mut w = RegistryWatcher::new(data.path());
        assert!(!w.poll(), "처음은 기준만");
        assert!(!w.poll());
        std::fs::write(data.path().join(FILE_NAME), "{}").unwrap();
        assert!(w.poll());
        assert!(!w.poll());
        std::fs::remove_file(data.path().join(FILE_NAME)).unwrap();
        assert!(w.poll());
    }

    #[test]
    fn rename_remove_reorder() {
        let data = tempfile::tempdir().unwrap();
        let store = RepoStore::new(data.path());
        store
            .update(|repos| {
                for (i, id) in ["r-a", "r-b", "r-c"].iter().enumerate() {
                    repos.push(RepoEntry {
                        id: id.to_string(),
                        key: format!("k{i}"),
                        name: id.to_string(),
                        path: format!("/p/{i}"),
                        remote_url: None,
                        kind: RepoKind::Local,
                        order: i as f64,
                        last_used_at: None,
                        worktree: None,
                        note: None,
                        alternate: false,
                    });
                }
                Ok(())
            })
            .unwrap();
        assert_eq!(rename(data.path(), "r-b", "  새 이름 ").unwrap().name, "새 이름");
        assert_eq!(rename(data.path(), "r-b", " ").unwrap_err(), "repo-bad-name");
        assert_eq!(rename(data.path(), "r-x", "a").unwrap_err(), "repo-not-found");
        assert_eq!(set_worktree(data.path(), "r-b", Some(false)).unwrap().worktree, Some(false));
        assert_eq!(store.list().unwrap().iter().find(|r| r.id == "r-b").unwrap().worktree, Some(false));
        assert_eq!(set_worktree(data.path(), "r-b", None).unwrap().worktree, None);
        assert!(!std::fs::read_to_string(data.path().join(FILE_NAME)).unwrap().contains("worktree"), "따름이면 칸을 쓰지 않는다");
        assert_eq!(set_worktree(data.path(), "r-x", Some(true)).unwrap_err(), "repo-not-found");

        // 폴더 메모: 이모지(여러 글자로 된 것 포함) 그대로, 줄바꿈은 빈칸, 비면 지움.
        let noted = set_note(data.path(), "r-b", " 🕷️ 크롤링\n전용 👩‍💻 ").unwrap();
        assert_eq!(noted.note.as_deref(), Some("🕷️ 크롤링 전용 👩‍💻"));
        assert_eq!(noted.name_with_note(), "새 이름 — 🕷️ 크롤링 전용 👩‍💻");
        let notes: Vec<_> = store.list().unwrap().into_iter().map(|r| r.note).collect();
        assert_eq!(notes, [None, noted.note, None], "다른 폴더에는 붙지 않는다");
        assert_eq!(set_note(data.path(), "r-b", &"🕷".repeat(MAX_NOTE_CHARS + 1)).unwrap_err(), "repo-bad-note");
        assert_eq!(set_note(data.path(), "r-x", "a").unwrap_err(), "repo-not-found");
        assert_eq!(set_note(data.path(), "r-b", "  ").unwrap().note, None);
        assert!(!std::fs::read_to_string(data.path().join(FILE_NAME)).unwrap().contains("note"), "없으면 칸을 쓰지 않는다");

        let ids = |v: Vec<RepoEntry>| v.into_iter().map(|r| r.id).collect::<Vec<_>>();
        let out = reorder(data.path(), &["r-c".into(), "r-a".into(), "r-b".into()]).unwrap();
        assert_eq!(ids(out), ["r-c", "r-a", "r-b"]);
        assert_eq!(ids(store.list().unwrap()), ["r-c", "r-a", "r-b"]);
        assert_eq!(reorder(data.path(), &["r-c".into(), "r-a".into()]).unwrap_err(), "repo-reorder-mismatch");
        assert_eq!(reorder(data.path(), &["r-c".into(), "r-c".into(), "r-b".into()]).unwrap_err(), "repo-reorder-mismatch");

        remove(data.path(), "r-a").unwrap();
        assert_eq!(remove(data.path(), "r-a").unwrap_err(), "repo-not-found");
        assert_eq!(ids(store.list().unwrap()), ["r-c", "r-b"]);
    }

    #[test]
    fn unreadable_file_is_an_error_not_an_empty_list() {
        let data = tempfile::tempdir().unwrap();
        std::fs::write(data.path().join(FILE_NAME), b"{oops").unwrap();
        assert!(RepoStore::new(data.path()).list().is_err());
        assert!(rename(data.path(), "r-a", "x").is_err());
        assert_eq!(std::fs::read(data.path().join(FILE_NAME)).unwrap(), b"{oops", "읽지 못한 파일을 덮어쓰지 않는다");
    }
}
