// src-tauri/src/link/repos.rs
//
// 머신 연동 업무 분배의 작업 폴더: 업무는 저장소(git 원격 주소)로 머신과 상관없이 같은 곳을 가리킨다.
// 클라이언트는 이 머신의 클론들을 찾아 정규화한 원격 주소 목록만 호스트에 알리고(로컬 경로는 보내지 않는다),
// 업무를 받으면 그 주소의 클론에서 하위 경로·브랜치·워크트리를 정해 작업 폴더를 만든다.
//
// 찾는 곳: 캐릭터 시작 폴더와 그 바로 아래 폴더, 작업 기록(`session-events`)의 폴더. 각 폴더의
// 저장소 최상위에서 `origin`(없으면 첫 원격) 주소를 읽는다.
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::time::Duration;

use crate::proc_runner::{self, ProcOutcome, ProcSpec};

const GIT_TIMEOUT: Duration = Duration::from_secs(10);
/// 한 번 찾을 때 보는 폴더 상한(시작 폴더 아래가 아주 넓을 때).
const MAX_CANDIDATES: usize = 400;

/// git 원격 주소를 머신과 상관없이 같은 모양으로: `호스트/경로`(소문자 호스트, 사용자·포트·`.git`·끝 `/` 없음).
/// `git@github.com:acme/app.git`, `https://user@github.com/acme/app`, `ssh://git@github.com:22/acme/app.git`
/// 모두 `github.com/acme/app`이다. 로컬 경로(`/srv/app.git`, `file://`)는 그대로(끝 `.git`만 뗀다) 둔다.
pub fn normalize_remote(raw: &str) -> Option<String> {
    let s = raw.trim();
    if s.is_empty() || s.chars().any(char::is_control) {
        return None;
    }
    let trim_path = |p: &str| {
        let p = p.trim_matches('/');
        let p = p.strip_suffix(".git").unwrap_or(p);
        p.trim_end_matches('/').to_string()
    };
    if let Some(rest) = s.strip_prefix("file://") {
        let p = trim_path(rest);
        return (!p.is_empty()).then(|| format!("/{p}"));
    }
    if s.starts_with('/') || s.starts_with('.') || s.starts_with('~') || (s.len() > 2 && s.as_bytes()[1] == b':' && s.as_bytes()[0].is_ascii_alphabetic()) {
        let p = trim_path(s);
        let lead = if s.starts_with('/') { "/" } else { "" };
        return (!p.is_empty()).then(|| format!("{lead}{p}"));
    }
    let (host, path) = if let Some((_, rest)) = s.split_once("://") {
        // scheme://[user@]host[:port]/path
        let (authority, path) = rest.split_once('/').unwrap_or((rest, ""));
        let host = authority.rsplit_once('@').map(|(_, h)| h).unwrap_or(authority);
        // `ssh://git@host:owner/repo`처럼 포트 자리에 경로를 쓴 것도 받는다.
        let (host, extra) = match host.split_once(':') {
            Some((h, port)) if port.chars().all(|c| c.is_ascii_digit()) => (h, String::new()),
            Some((h, more)) => (h, format!("{more}/")),
            None => (host, String::new()),
        };
        (host.to_string(), format!("{extra}{path}"))
    } else if let Some((left, path)) = s.split_once(':') {
        // scp 모양: [user@]host:path
        let host = left.rsplit_once('@').map(|(_, h)| h).unwrap_or(left);
        (host.to_string(), path.to_string())
    } else if let Some((host, path)) = s.split_once('/').filter(|(h, _)| h.contains('.')) {
        // 이미 정규형(`github.com/acme/app`)인 것.
        (host.to_string(), path.to_string())
    } else {
        return None;
    };
    let host = host.trim().to_ascii_lowercase();
    let path = trim_path(&path);
    if host.is_empty() || path.is_empty() || host.contains('/') {
        return None;
    }
    Some(format!("{host}/{path}"))
}

pub(crate) fn git(cwd: &Path, args: &[&str]) -> Option<String> {
    let run = proc_runner::run(ProcSpec {
        program: "git",
        args,
        cwd: Some(cwd),
        envs: &[],
        timeout: GIT_TIMEOUT,
        max_stdout_bytes: Some(256 * 1024),
        cancel: None,
    });
    match run.outcome {
        ProcOutcome::Exited { success: true } => Some(String::from_utf8_lossy(&run.stdout).trim().to_string()),
        _ => None,
    }
}

/// 폴더가 든 저장소의 최상위.
fn toplevel(dir: &Path) -> Option<PathBuf> {
    if !dir.is_dir() {
        return None;
    }
    git(dir, &["rev-parse", "--show-toplevel"]).filter(|s| !s.is_empty()).map(PathBuf::from)
}

/// 저장소 최상위의 원격 주소(`origin`, 없으면 첫 원격) 정규형.
fn remote_of(root: &Path) -> Option<String> {
    if let Some(url) = git(root, &["remote", "get-url", "origin"]) {
        return normalize_remote(&url);
    }
    let first = git(root, &["remote"])?.lines().next()?.trim().to_string();
    normalize_remote(&git(root, &["remote", "get-url", &first])?)
}

/// 폴더가 든 저장소의 최상위와 원격 주소 정규형(원격이 없으면 None). 저장소가 아니면 None(블로킹 — git을 부른다).
/// 웹 상태판의 저장소별 묶기(`webdash::snapshot`)가 쓴다.
pub fn repo_of(dir: &Path) -> Option<(PathBuf, Option<String>)> {
    let root = toplevel(dir)?;
    let remote = remote_of(&root);
    Some((root, remote))
}

/// 정규형 원격 주소의 보일 이름: 호스트를 뗀 마지막 두 경로(`github.com/acme/app` → `acme/app`), 로컬 경로 원격은
/// 폴더 이름(`/srv/app` → `app`).
pub fn remote_name(canonical: &str) -> String {
    let parts: Vec<&str> = canonical.split('/').filter(|p| !p.is_empty()).collect();
    // 정규형에서 로컬 경로만 `/`·`.`·`~`·드라이브 문자로 시작한다(`normalize_remote`).
    let b = canonical.as_bytes();
    let local = matches!(b.first(), Some(b'/' | b'.' | b'~')) || (b.len() > 1 && b[1] == b':');
    let path = if local { &parts[..] } else { &parts[1.min(parts.len())..] };
    match path {
        [] => canonical.to_string(),
        [one] => one.to_string(),
        _ if local => path[path.len() - 1].to_string(),
        _ => path[path.len() - 2..].join("/"),
    }
}

/// 저장소 하나를 머신과 상관없이 가리키는 이름(웹 상태판 저장소별 묶기와 저장소 메모가 같이 쓴다).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RepoId {
    /// `remote`: 원격 정규형, `local`: `local:<machineId>:<최상위>`, `none`: 빈 문자열.
    pub key: String,
    /// `remote`: 호스트를 뗀 경로(`acme/app`), `local`: `폴더 이름 · 머신`(머신 이름이 없으면 폴더 이름).
    pub name: String,
    /// `remote` | `local` | `none`.
    pub kind: &'static str,
}

impl RepoId {
    pub fn none() -> Self {
        Self { key: String::new(), name: String::new(), kind: "none" }
    }

    /// `repo_of`의 결과(최상위, 원격 정규형)로. 저장소가 아니면 `none`.
    pub fn from_found(found: Option<(&str, Option<&str>)>, machine_id: &str, machine_name: &str) -> Self {
        match found {
            Some((_, Some(remote))) => Self { key: remote.to_string(), name: remote_name(remote), kind: "remote" },
            Some((root, None)) => {
                let folder = Path::new(root).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| root.to_string());
                let name = if machine_name.is_empty() { folder } else { format!("{folder} · {machine_name}") };
                Self { key: local_key(machine_id, root), name, kind: "local" }
            }
            None => Self::none(),
        }
    }

    /// 폴더가 든 저장소(블로킹 — git을 부른다).
    pub fn of_dir(dir: &Path, machine_id: &str, machine_name: &str) -> Self {
        let found = repo_of(dir).map(|(root, remote)| (root.to_string_lossy().into_owned(), remote));
        Self::from_found(found.as_ref().map(|(r, u)| (r.as_str(), u.as_deref())), machine_id, machine_name)
    }
}

/// 원격 없는 저장소의 키: 그 머신 안에서만 같은 저장소다.
pub fn local_key(machine_id: &str, root: &str) -> String {
    format!("local:{machine_id}:{root}")
}

/// `local:` 키의 머신 id와 최상위 경로. 원격 키면 None.
pub fn split_local_key(key: &str) -> Option<(&str, &str)> {
    key.strip_prefix("local:")?.split_once(':')
}

/// 폴더가 든 저장소의 원격 주소 정규형과 저장소 최상위에서의 하위 경로(없으면 빈 문자열). 저장소가 아니거나
/// 원격이 없으면 None(블로킹 — git을 부른다). 토의 작업 폴더를 다른 머신의 클론으로 옮길 때 쓴다.
pub fn locate(dir: &Path) -> Option<(String, String)> {
    let root = toplevel(dir)?;
    let url = remote_of(&root)?;
    let canon = |p: &Path| std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    let sub = canon(dir)
        .strip_prefix(canon(&root))
        .ok()
        .map(|p| p.components().filter_map(|c| match c {
            std::path::Component::Normal(n) => Some(n.to_string_lossy().into_owned()),
            _ => None,
        }).collect::<Vec<_>>().join("/"))
        .unwrap_or_default();
    Some((url, sub))
}

/// 찾아볼 폴더들: 시작 폴더와 그 바로 아래 폴더, 작업 기록의 폴더.
pub fn candidates(start_dirs: &[PathBuf], event_root: Option<&Path>) -> Vec<PathBuf> {
    let mut out = BTreeSet::new();
    for dir in start_dirs {
        out.insert(dir.clone());
        if let Ok(entries) = std::fs::read_dir(dir) {
            for entry in entries.flatten().take(MAX_CANDIDATES) {
                let name = entry.file_name();
                if name.to_string_lossy().starts_with('.') {
                    continue;
                }
                if entry.file_type().is_ok_and(|t| t.is_dir()) {
                    out.insert(entry.path());
                }
            }
        }
    }
    if let Some(root) = event_root {
        for cwd in crate::ipc::commands::repository_audit::event_cwds(root).into_keys() {
            out.insert(PathBuf::from(cwd));
        }
    }
    out.into_iter().take(MAX_CANDIDATES).collect()
}

/// 원격 주소 정규형 → 그 클론의 최상위 폴더들(같은 주소의 클론이 여럿일 수 있다).
pub fn scan(candidates: &[PathBuf]) -> BTreeMap<String, Vec<PathBuf>> {
    let mut roots = BTreeSet::new();
    for dir in candidates {
        // 저장소가 아닌 폴더에서 rev-parse를 덜 부르게 `.git`이 있거나 위로 저장소가 있을 법한 곳만 본다.
        if let Some(root) = toplevel(dir) {
            roots.insert(root);
        }
    }
    let mut out: BTreeMap<String, Vec<PathBuf>> = BTreeMap::new();
    for root in roots {
        if let Some(url) = remote_of(&root) {
            out.entry(url).or_default().push(root);
        }
    }
    out
}

fn valid_branch(root: &Path, branch: &str) -> bool {
    !branch.is_empty() && !branch.starts_with('-') && git(root, &["check-ref-format", "--branch", branch]).is_some()
}

fn branch_exists(root: &Path, branch: &str) -> bool {
    git(root, &["rev-parse", "--verify", "--quiet", &format!("refs/heads/{branch}")]).is_some()
}

fn tracking_ref(root: &Path, branch: &str) -> Result<Option<String>, String> {
    let refs = git(root, &["for-each-ref", "--format=%(refname)", "refs/remotes"]).unwrap_or_default();
    let mut matches = refs.lines().filter(|r| {
        r.strip_prefix("refs/remotes/").and_then(|r| r.split_once('/')).is_some_and(|(_, name)| name == branch)
    });
    if let Some(origin) = matches.clone().find(|r| r.starts_with("refs/remotes/origin/")) {
        return Ok(Some(origin.to_string()));
    }
    let first = matches.next();
    if matches.next().is_some() {
        return Err(format!("link-checkout-failed: {branch}"));
    }
    Ok(first.map(str::to_string))
}

fn checkout_branch(root: &Path, branch: &str) -> Result<(), String> {
    if git(root, &["symbolic-ref", "--quiet", "--short", "HEAD"]).as_deref() == Some(branch) {
        return Ok(());
    }
    if git(root, &["status", "--porcelain"]).is_none_or(|s| !s.is_empty()) {
        return Err("link-repo-dirty".into());
    }
    let result = if branch_exists(root, branch) {
        git(root, &["switch", branch])
    } else if let Some(remote) = tracking_ref(root, branch)? {
        git(root, &["switch", "--track", "-c", branch, &remote])
    } else {
        git(root, &["switch", "-c", branch])
    };
    result.map(|_| ()).ok_or_else(|| format!("link-checkout-failed: {branch}"))
}

/// 업무 id로 만든 워크트리 이름에 쓸 수 있는 글자만 남긴다.
pub(crate) fn safe_component(s: &str) -> String {
    s.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' }).collect()
}

/// git 인자로 넘길 경로. Windows `canonicalize`가 붙이는 `\\?\` 접두를 떼어 낸다 — Git for Windows가
/// 그 꼴의 경로를 인자로 받지 못한다.
pub(crate) fn git_arg_path(path: &Path) -> String {
    let text = path.to_string_lossy();
    match text.strip_prefix(r"\\?\") {
        Some(rest) if !rest.starts_with("UNC\\") => rest.to_string(),
        _ => text.into_owned(),
    }
}

/// 업무 워크트리를 두는 저장소 안 폴더 이름. git이 보지 않게 저장소의 `info/exclude`에 넣는다.
pub const WORKTREES_DIR: &str = ".worktrees";

/// 업무 워크트리 자리(순수): 저장소 안 `<저장소>/.worktrees/<업무 id>`. TS `repoRegistry/workPlace.ts`와 같은 규칙이다.
/// 저장소 안에 두어 CLI가 저장소에 준 신뢰·권한을 그대로 받는다(저장소 밖 폴더면 처음 열 때 신뢰를 다시 물어 자동 진행이 멈춘다).
pub fn worktree_path(root: &Path, task_id: &str) -> PathBuf {
    root.join(WORKTREES_DIR).join(safe_component(task_id))
}

/// 워크트리 폴더 이름 `name`이 워크트리 이름(업무 id) `id`의 것인가: 옛 이름 `<id>` 그대로이거나 사람이 읽을 이름
/// `<슬러그>-<id>`. TS `labels/worktreeTitle.ts`와 같은 규칙.
pub fn worktree_name_matches(name: &str, id: &str) -> bool {
    let id = safe_component(id);
    !id.is_empty() && (name == id || name.strip_suffix(id.as_str()).is_some_and(|head| head.len() > 1 && head.ends_with('-')))
}

/// 워크트리 이름(업무 id)의 실제 폴더. `worktree_path`(`<id>`, 옛 이름)가 워크트리면 그것, 아니면 `.worktrees/` 안에서
/// `<슬러그>-<id>`인 워크트리(이름 순 첫째). 아직 없으면 None.
pub fn find_worktree(root: &Path, task_id: &str) -> Option<PathBuf> {
    let exact = worktree_path(root, task_id);
    if is_worktree_root(&exact) {
        return Some(exact);
    }
    let mut found: Vec<PathBuf> = std::fs::read_dir(root.join(WORKTREES_DIR))
        .ok()?
        .filter_map(|e| e.ok())
        .filter(|e| e.file_name().to_str().is_some_and(|n| worktree_name_matches(n, task_id)))
        .map(|e| e.path())
        .filter(|p| is_worktree_root(p))
        .collect();
    found.sort();
    found.into_iter().next()
}

/// 계획한 작업 폴더(`worktree_path` 기준, 하위 경로가 붙었을 수 있음)를 실제 워크트리 폴더로 바꾼다. 워크트리는 사람이
/// 읽을 이름(`<슬러그>-<id>`)으로 만들어지므로, 이름을 모르는 계획 경로(`.worktrees/<id>`)와 세션 폴더를 맞대 볼 때 쓴다.
/// 워크트리 안이 아니거나 아직 없으면 그대로.
pub fn resolve_planned(path: &str) -> String {
    let p = Path::new(path);
    let comps: Vec<_> = p.components().collect();
    let Some(at) = comps.iter().position(|c| c.as_os_str() == WORKTREES_DIR) else { return path.to_string() };
    let Some(id) = comps.get(at + 1).and_then(|c| c.as_os_str().to_str()) else { return path.to_string() };
    let root: PathBuf = comps[..at].iter().collect();
    let Some(real) = find_worktree(&root, id) else { return path.to_string() };
    if real == root.join(WORKTREES_DIR).join(id) {
        return path.to_string();
    }
    comps[at + 2..].iter().fold(real, |acc, c| acc.join(c)).to_string_lossy().into_owned()
}

/// 예전 워크트리 자리(저장소 옆 `<이름>.worktrees/<업무 id>`). 있으면 새 자리로 옮긴다.
fn legacy_worktree_path(root: &Path, task_id: &str) -> Option<PathBuf> {
    let name = root.file_name()?.to_string_lossy().into_owned();
    Some(root.parent()?.join(format!("{name}.worktrees")).join(safe_component(task_id)))
}

/// 폴더가 그 자체로 git 작업 트리의 최상위인지(저장소 안 하위 폴더가 아니라).
fn is_worktree_root(dir: &Path) -> bool {
    let canon = |p: &Path| std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    toplevel(dir).is_some_and(|top| canon(&top) == canon(dir))
}

/// 저장소의 `info/exclude`에 워크트리 폴더를 넣는다(이미 있으면 그대로). 사람 변경으로 보이지 않게 하고
/// 직접 모드의 깨끗함 검사(`status --porcelain`)에 걸리지 않게 한다. 실패해도 워크트리는 만든다.
fn exclude_worktrees(root: &Path) {
    let Some(rel) = git(root, &["rev-parse", "--git-path", "info/exclude"]).filter(|s| !s.is_empty()) else { return };
    let path = if Path::new(&rel).is_absolute() { PathBuf::from(rel) } else { root.join(rel) };
    let line = format!("/{WORKTREES_DIR}/");
    let current = std::fs::read_to_string(&path).unwrap_or_default();
    if current.lines().any(|l| l.trim() == line) {
        return;
    }
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let sep = if current.is_empty() || current.ends_with('\n') { "" } else { "\n" };
    let _ = std::fs::write(&path, format!("{current}{sep}# Agent Office task worktrees\n{line}\n"));
}

/// 업무 하나의 작업 폴더를 정한다(필요하면 브랜치를 바꾸거나 워크트리를 만든다). 새 워크트리 이름은 id만(`prepare_named`).
/// 오류는 이유 코드(`link-repo-dirty`·`link-branch-invalid`·`link-worktree-failed:…`·`link-subpath-missing`).
pub fn prepare(root: &Path, task_id: &str, subpath: Option<&str>, branch: Option<&str>, worktree: bool) -> Result<PathBuf, String> {
    prepare_named(root, task_id, subpath, branch, worktree, &|| None)
}

/// `prepare`에 새 워크트리의 사람 읽기용 이름을 더한다: 워크트리를 **새로 만들 때만** `slug()`를 불러(요약기를 부를 수 있어
/// 느리다) `.worktrees/<슬러그>-<id>`, 브랜치 `office/<슬러그>-<id>`로 만든다. 슬러그가 없으면 `<id>`. 이미 있는 워크트리
/// (`<id>`·`<…>-<id>`)는 그대로 이어 쓴다.
pub fn prepare_named(
    root: &Path,
    task_id: &str,
    subpath: Option<&str>,
    branch: Option<&str>,
    worktree: bool,
    slug: &dyn Fn() -> Option<String>,
) -> Result<PathBuf, String> {
    let branch = branch.map(str::trim).filter(|b| !b.is_empty());
    if let Some(b) = branch {
        if !valid_branch(root, b) {
            return Err("link-branch-invalid".into());
        }
    }
    let base = if worktree {
        exclude_worktrees(root);
        match find_worktree(root, task_id) {
            Some(path) => {
                if let Some(b) = branch { checkout_branch(&path, b)?; }
                path
            }
            None => {
                let id = safe_component(task_id);
                let name = slug().map(|s| safe_component(&s)).filter(|s| !s.is_empty()).map_or_else(|| id.clone(), |s| format!("{s}-{id}"));
                let path = root.join(WORKTREES_DIR).join(&name);
                std::fs::create_dir_all(path.parent().unwrap_or(root)).map_err(|e| format!("link-worktree-failed: {e}"))?;
                let target = git_arg_path(&path);
                // 예전 자리(저장소 옆)에 이 업무의 워크트리가 있으면 새 자리로 옮긴다(브랜치가 거기 체크아웃돼 있어 새로 만들 수 없다).
                if let Some(old) = legacy_worktree_path(root, task_id).filter(|old| is_worktree_root(old)) {
                    if git(root, &["worktree", "move", &git_arg_path(&old), &target]).is_some() {
                        if let Some(b) = branch { checkout_branch(&path, b)?; }
                        return finish(path, subpath);
                    }
                }
                // 옛 이름의 브랜치(`office/<id>`)가 남아 있으면 그 작업을 이어 쓴다.
                let legacy_branch = format!("office/{id}");
                let default_branch = if branch_exists(root, &legacy_branch) { legacy_branch } else { format!("office/{name}") };
                let b = branch.unwrap_or(&default_branch);
                let remote = if branch.is_some() && !branch_exists(root, b) { tracking_ref(root, b)? } else { None };
                let args: Vec<&str> = if let Some(remote) = remote.as_deref() {
                    vec!["worktree", "add", "--track", "-b", b, &target, remote]
                } else if branch_exists(root, b) {
                    vec!["worktree", "add", &target, b]
                } else {
                    vec!["worktree", "add", "-b", b, &target]
                };
                if git(root, &args).is_none() {
                    return Err(format!("link-worktree-failed: {b}"));
                }
                path
            }
        }
    } else {
        if let Some(b) = branch {
            checkout_branch(root, b)?;
        }
        root.to_path_buf()
    };
    finish(base, subpath)
}

/// 준비한 작업 트리에 하위 경로를 붙인다(저장소 밖으로 나가는 하위 경로·없는 폴더는 `link-subpath-missing`).
fn finish(base: PathBuf, subpath: Option<&str>) -> Result<PathBuf, String> {
    let cwd = match subpath.map(|s| s.trim().trim_matches('/')).filter(|s| !s.is_empty()) {
        Some(sub) => {
            if Path::new(sub).components().any(|c| !matches!(c, std::path::Component::Normal(_))) {
                return Err("link-subpath-missing".into());
            }
            base.join(sub)
        }
        None => base,
    };
    if !cwd.is_dir() {
        return Err("link-subpath-missing".into());
    }
    Ok(cwd)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn remote_urls_normalize_to_host_and_path() {
        for raw in [
            "git@github.com:acme/app.git",
            "https://github.com/acme/app",
            "https://user:tok@GitHub.com/acme/app.git/",
            "ssh://git@github.com:22/acme/app.git",
            "ssh://git@github.com/acme/app",
            "git://github.com/acme/app.git",
            "github.com:acme/app",
            "github.com/acme/app",
        ] {
            assert_eq!(normalize_remote(raw).as_deref(), Some("github.com/acme/app"), "{raw}");
        }
        assert_eq!(normalize_remote("ssh://git@host.example:acme/app.git").as_deref(), Some("host.example/acme/app"));
        assert_eq!(normalize_remote("/srv/git/app.git").as_deref(), Some("/srv/git/app"));
        assert_eq!(normalize_remote("file:///srv/git/app.git").as_deref(), Some("/srv/git/app"));
        assert_eq!(normalize_remote(""), None);
        assert_eq!(normalize_remote("no-colon-or-scheme"), None);
        assert_eq!(normalize_remote("https://github.com/"), None);
        assert_ne!(normalize_remote("git@github.com:acme/App"), normalize_remote("git@github.com:acme/app"), "경로 대소문자는 다른 저장소");
    }

    #[test]
    fn remote_names_drop_the_host() {
        assert_eq!(remote_name("github.com/acme/app"), "acme/app");
        assert_eq!(remote_name("gitlab.com/group/sub/app"), "sub/app");
        assert_eq!(remote_name("myhost/app"), "app");
        assert_eq!(remote_name("/srv/git/app"), "app");
        assert_eq!(remote_name("C:/repos/app"), "app");
    }

    #[test]
    fn git_args_drop_the_windows_verbatim_prefix() {
        assert_eq!(git_arg_path(Path::new(r"\\?\C:\dev\app.worktrees\t-2")), r"C:\dev\app.worktrees\t-2");
        assert_eq!(git_arg_path(Path::new(r"\\?\UNC\srv\share\a")), r"\\?\UNC\srv\share\a");
        assert_eq!(git_arg_path(Path::new("/tmp/app.worktrees/t-2")), "/tmp/app.worktrees/t-2");
        assert_eq!(worktree_path(Path::new("/w/app"), "t-1/x"), PathBuf::from("/w/app/.worktrees/t-1-x"));
    }

    fn git_ok(dir: &Path, args: &[&str]) {
        let out = std::process::Command::new("git").args(args).current_dir(dir).output().unwrap();
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    }

    fn repo(dir: &Path, remote: &str) {
        std::fs::create_dir_all(dir.join("web")).unwrap();
        git_ok(dir, &["init", "-q", "-b", "main"]);
        git_ok(dir, &["config", "user.email", "t@example.com"]);
        git_ok(dir, &["config", "user.name", "t"]);
        std::fs::write(dir.join("web/a.txt"), "a").unwrap();
        git_ok(dir, &["add", "."]);
        git_ok(dir, &["commit", "-q", "-m", "init"]);
        git_ok(dir, &["remote", "add", "origin", remote]);
    }

    #[test]
    fn worktree_names_match_by_id_suffix() {
        assert!(worktree_name_matches("t-1", "t-1"));
        assert!(worktree_name_matches("taep-pyosi-t-1", "t-1"));
        assert!(!worktree_name_matches("-t-1", "t-1"));
        assert!(!worktree_name_matches("xt-1", "t-1"));
        assert!(!worktree_name_matches("t-12", "t-1"));
        assert!(!worktree_name_matches("t-1", ""));
    }

    #[test]
    fn named_worktrees_are_created_once_and_found_by_id() {
        if std::process::Command::new("git").arg("--version").output().is_err() {
            return;
        }
        let base = std::env::temp_dir().join(format!("link-named-{}", uuid::Uuid::new_v4()));
        let app = base.join("app");
        repo(&app, "git@github.com:acme/app.git");
        let app = PathBuf::from(toplevel(&app).unwrap());
        let calls = std::cell::Cell::new(0);
        let slug = || { calls.set(calls.get() + 1); Some("tab-label".to_string()) };
        let wt = prepare_named(&app, "t-9", Some("web"), None, true, &slug).unwrap();
        assert_eq!(wt, app.join(".worktrees/tab-label-t-9/web"));
        assert_eq!(git(&app.join(".worktrees/tab-label-t-9"), &["rev-parse", "--abbrev-ref", "HEAD"]).as_deref(), Some("office/tab-label-t-9"));
        // 이어 쓰면 이름을 다시 짓지 않는다.
        assert_eq!(prepare_named(&app, "t-9", Some("web"), None, true, &slug).unwrap(), wt);
        assert_eq!(calls.get(), 1);
        assert_eq!(find_worktree(&app, "t-9"), Some(app.join(".worktrees/tab-label-t-9")));
        // 계획 경로(id 자리)를 실제 폴더로 바꾼다. 없는 워크트리·워크트리 밖은 그대로.
        let planned = app.join(".worktrees/t-9/web").to_string_lossy().into_owned();
        assert_eq!(resolve_planned(&planned), wt.to_string_lossy());
        let none = app.join(".worktrees/t-8").to_string_lossy().into_owned();
        assert_eq!(resolve_planned(&none), none);
        assert_eq!(resolve_planned(&app.to_string_lossy()), app.to_string_lossy());
        // 옛 이름(`<id>`) 워크트리는 그대로 이어 쓴다.
        let old = prepare(&app, "t-7", None, None, true).unwrap();
        assert_eq!(old, app.join(".worktrees/t-7"));
        assert_eq!(prepare_named(&app, "t-7", None, None, true, &slug).unwrap(), old);
        assert_eq!(calls.get(), 1);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn scans_clones_and_prepares_branches_and_worktrees() {
        if std::process::Command::new("git").arg("--version").output().is_err() {
            return;
        }
        let base = std::env::temp_dir().join(format!("link-repos-{}", uuid::Uuid::new_v4()));
        let app = base.join("dev").join("app");
        repo(&app, "git@github.com:acme/app.git");
        std::fs::create_dir_all(base.join("dev").join("notes")).unwrap();
        let found = scan(&candidates(&[base.join("dev")], None));
        let roots = found.get("github.com/acme/app").expect("시작 폴더 아래 클론을 찾는다");
        assert_eq!(
            roots.iter().map(|r| std::fs::canonicalize(r).unwrap()).collect::<Vec<_>>(),
            vec![std::fs::canonicalize(&app).unwrap()]
        );
        // 앱처럼 git이 알려 준 최상위 경로로 준비한다(Windows `canonicalize`의 `\\?\` 꼴이 아니다).
        let app = roots[0].clone();
        assert_eq!(found.len(), 1, "저장소가 아닌 폴더는 없다: {found:?}");

        assert_eq!(locate(&app.join("web")), Some(("github.com/acme/app".to_string(), "web".to_string())));
        assert_eq!(locate(&app), Some(("github.com/acme/app".to_string(), String::new())));
        assert_eq!(locate(&base.join("dev").join("notes")), None);
        // 하위 경로.
        assert_eq!(prepare(&app, "t-1", Some("web"), None, false).unwrap(), app.join("web"));
        assert_eq!(prepare(&app, "t-1", Some("nope"), None, false).unwrap_err(), "link-subpath-missing");
        assert_eq!(prepare(&app, "t-1", Some("../dev"), None, false).unwrap_err(), "link-subpath-missing");
        // 브랜치: 깨끗하면 만들어 바꾼다. 변경이 있으면 거절한다.
        assert_eq!(prepare(&app, "t-1", None, Some("feature/x"), false).unwrap(), app);
        assert_eq!(git(&app, &["rev-parse", "--abbrev-ref", "HEAD"]).as_deref(), Some("feature/x"));
        std::fs::write(app.join("web/a.txt"), "changed").unwrap();
        assert_eq!(prepare(&app, "t-1", None, Some("main"), false).unwrap_err(), "link-repo-dirty");
        assert_eq!(prepare(&app, "t-1", None, Some("bad..name"), false).unwrap_err(), "link-branch-invalid");
        // 워크트리: 업무마다 따로, 두 번째는 그대로 쓴다. 사람이 하던 변경과 섞이지 않는다.
        let wt = prepare(&app, "t-2", Some("web"), None, true).unwrap();
        assert!(wt.ends_with(".worktrees/t-2/web"), "{wt:?}");
        assert!(std::fs::canonicalize(&wt).unwrap().starts_with(std::fs::canonicalize(&app).unwrap()), "저장소 안에 만든다: {wt:?}");
        // 워크트리 폴더는 사람 변경으로 보이지 않는다(info/exclude).
        assert_eq!(git(&app, &["status", "--porcelain", "--", ".worktrees"]).as_deref(), Some(""));
        assert_eq!(std::fs::read_to_string(wt.join("a.txt")).unwrap(), "a");
        assert_eq!(prepare(&app, "t-2", Some("web"), None, true).unwrap(), wt);
        assert_eq!(git(&wt, &["rev-parse", "--abbrev-ref", "HEAD"]).as_deref(), Some("office/t-2"));
        // 예전 자리(저장소 옆)의 워크트리는 새 자리로 옮겨 쓴다.
        let legacy = app.parent().unwrap().join("app.worktrees").join("t-3");
        git(&app, &["worktree", "add", "-b", "office/t-3", &git_arg_path(&legacy)]).expect("예전 자리 워크트리");
        let moved = prepare(&app, "t-3", None, None, true).unwrap();
        assert!(moved.ends_with(".worktrees/t-3"), "{moved:?}");
        assert!(!legacy.exists());
        assert_eq!(git(&moved, &["rev-parse", "--abbrev-ref", "HEAD"]).as_deref(), Some("office/t-3"));
        let _ = std::fs::remove_dir_all(&base);
    }
}
