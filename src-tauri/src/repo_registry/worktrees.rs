// src-tauri/src/repo_registry/worktrees.rs
//
// 업무 워크트리(`<저장소>/.worktrees/<id>`, `link::repos::prepare`가 만든다) 목록과 정리. 지워도 되는 워크트리만 지운다:
// 기본 브랜치(저장소 폴더가 체크아웃한 브랜치, 또는 `origin/HEAD`)에 병합됐고, 커밋하지 않은 변경이 없고, 그 폴더에서 연
// 세션이 없을 때. 자동 정리(앱 시작·주기·업무 완료)는 여기에 더해 주인 업무가 끝났고(없거나 완료) 만든 지 오래된 것만
// 지운다. 사람이 저장소 탭에서 누르는 정리는 업무가 안 끝났거나 막 만든 것도 지운다(병합·변경·세션 조건은 같다).
// 지울 때는 `git worktree remove`(강제 없음 — git도 변경이 있으면 거절)와, 앱이 만든 `office/…` 브랜치면 그 브랜치도 지운다.
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::link::repos::{self, git, git_arg_path, WORKTREES_DIR};
use crate::types::{WorkItem, WorkStatus};

/// 막 만든 워크트리는 자동 정리에서 건너뛴다(만든 뒤 세션이 뜨기 전 틈).
const RECENT_MS: u64 = 10 * 60 * 1000;

/// 워크트리 상태. `Removable`·`Missing`만 자동 정리 대상이다.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum WorktreeState {
    /// 병합됐고 깨끗하고 쓰는 세션이 없다.
    Removable,
    /// 폴더가 이미 지워졌다(git 기록만 남음 — 정리하면 기록을 지운다).
    Missing,
    /// 이 폴더에서 연 세션이 있다.
    InUse,
    /// 커밋하지 않은 변경(추적하지 않는 파일 포함)이 있다.
    Dirty,
    /// 기본 브랜치에 병합되지 않은 커밋이 있다.
    Unmerged,
    /// 주인 업무가 아직 끝나지 않았다(사람 정리는 지운다).
    TaskOpen,
    /// 막 만들었다(사람 정리는 지운다).
    Recent,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeTask {
    pub id: String,
    pub title: String,
    pub status: WorkStatus,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoWorktree {
    /// `.worktrees/` 아래 폴더 이름(업무 id, 업무 없는 저장소로 시작은 `r-…`).
    pub id: String,
    pub path: String,
    /// 체크아웃한 브랜치. 분리된 HEAD면 None.
    pub branch: Option<String>,
    pub state: WorktreeState,
    /// 기본 브랜치에 없는 커밋 수.
    pub ahead: u32,
    /// 커밋하지 않은 변경(추적하지 않는 파일 포함)이 있다(`state`가 쓰는 중 등 다른 것이어도).
    pub dirty: bool,
    /// 사람 정리로 지울 수 있다(병합·깨끗함·쓰는 세션 없음, 또는 폴더가 이미 없음).
    pub removable_by_hand: bool,
    /// 주인 업무(폴더 이름이 업무 id인 것).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub task: Option<WorktreeTask>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeCleanResult {
    pub removed: Vec<String>,
    pub failed: Vec<WorktreeCleanFailure>,
    /// 정리 뒤 남은 워크트리(상태 포함).
    pub remaining: Vec<RepoWorktree>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeCleanFailure {
    pub id: String,
    pub error: String,
}

/// 상태를 정하는 사실들(순수 판정용).
#[derive(Debug, Clone, Copy, Default)]
struct Facts {
    missing: bool,
    in_use: bool,
    dirty: bool,
    merged: bool,
    task_open: bool,
    recent: bool,
}

/// 사실 → 상태(순수). 세션·변경·병합이 먼저고(사람 정리도 막는다), 업무·최근은 자동 정리만 막는다.
fn decide(f: Facts) -> (WorktreeState, bool) {
    if f.missing {
        return (WorktreeState::Missing, true);
    }
    let state = if f.in_use {
        WorktreeState::InUse
    } else if f.dirty {
        WorktreeState::Dirty
    } else if !f.merged {
        WorktreeState::Unmerged
    } else if f.task_open {
        WorktreeState::TaskOpen
    } else if f.recent {
        WorktreeState::Recent
    } else {
        WorktreeState::Removable
    };
    (state, !f.in_use && !f.dirty && f.merged)
}

/// `git worktree list --porcelain`의 한 항목.
struct Listed {
    path: PathBuf,
    head: Option<String>,
    branch: Option<String>,
    prunable: bool,
}

fn listed(root: &Path) -> Vec<Listed> {
    let Some(text) = git(root, &["worktree", "list", "--porcelain"]) else { return Vec::new() };
    let mut out = Vec::new();
    for block in text.split("\n\n") {
        let mut item = Listed { path: PathBuf::new(), head: None, branch: None, prunable: false };
        for line in block.lines() {
            if let Some(p) = line.strip_prefix("worktree ") {
                item.path = PathBuf::from(p);
            } else if let Some(h) = line.strip_prefix("HEAD ") {
                item.head = Some(h.to_string());
            } else if let Some(b) = line.strip_prefix("branch ") {
                item.branch = Some(b.strip_prefix("refs/heads/").unwrap_or(b).to_string());
            } else if line.starts_with("prunable") {
                item.prunable = true;
            }
        }
        if !item.path.as_os_str().is_empty() {
            out.push(item);
        }
    }
    out
}

/// 실제 경로(없는 끝부분은 있는 조상까지 풀고 이어 붙인다 — macOS `/var` → `/private/var` 같은 차이를 없앤다).
fn canon(p: &Path) -> PathBuf {
    if let Ok(c) = std::fs::canonicalize(p) {
        return c;
    }
    match (p.parent(), p.file_name()) {
        (Some(parent), Some(name)) if !parent.as_os_str().is_empty() => canon(parent).join(name),
        _ => p.to_path_buf(),
    }
}

/// 병합 판정 기준: 저장소 폴더가 체크아웃한 브랜치와 `origin/HEAD`(있으면).
fn bases(root: &Path) -> Vec<String> {
    let mut out = Vec::new();
    if let Some(b) = git(root, &["symbolic-ref", "--quiet", "--short", "HEAD"]).filter(|b| !b.is_empty()) {
        out.push(b);
    }
    if git(root, &["rev-parse", "--verify", "--quiet", "refs/remotes/origin/HEAD"]).is_some() {
        out.push("refs/remotes/origin/HEAD".to_string());
    }
    out
}

fn task_of<'a>(items: &'a [WorkItem], id: &str) -> Option<&'a WorkItem> {
    items.iter().find(|i| repos::worktree_name_matches(id, &i.id))
}

fn task_title(item: &WorkItem) -> String {
    let title = item.title.trim();
    if !title.is_empty() {
        return title.to_string();
    }
    item.body.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("").chars().take(80).collect()
}

/// 저장소의 업무 워크트리와 상태(블로킹 — git을 부른다). `session_cwds`는 살아 있는 세션의 시작 폴더들.
pub fn list(root: &Path, items: &[WorkItem], session_cwds: &[String], now_ms: u64) -> Vec<RepoWorktree> {
    let dir = canon(&root.join(WORKTREES_DIR));
    let bases = bases(root);
    let sessions: Vec<PathBuf> = session_cwds.iter().map(|c| canon(Path::new(c))).collect();
    let mut out: Vec<RepoWorktree> = listed(root)
        .into_iter()
        .filter(|w| w.path.parent().is_some_and(|p| canon(p) == dir))
        .filter_map(|w| {
            let id = w.path.file_name()?.to_string_lossy().into_owned();
            let path = canon(&w.path);
            let missing = w.prunable || !w.path.is_dir();
            let task = task_of(items, &id);
            let head = w.head.clone().unwrap_or_default();
            let merged = !head.is_empty() && bases.iter().any(|b| git(root, &["merge-base", "--is-ancestor", &head, b]).is_some());
            let ahead = match bases.first() {
                Some(b) if !merged && !head.is_empty() => {
                    git(root, &["rev-list", "--count", &format!("{b}..{head}")]).and_then(|n| n.parse().ok()).unwrap_or(0)
                }
                _ => 0,
            };
            let facts = Facts {
                missing,
                in_use: !missing && sessions.iter().any(|s| s.starts_with(&path)),
                dirty: !missing && git(&w.path, &["status", "--porcelain"]).map_or(true, |s| !s.is_empty()),
                merged,
                task_open: task.is_some_and(|t| t.status != WorkStatus::Done),
                recent: !missing && created_ms(&w.path).is_some_and(|c| now_ms.saturating_sub(c) < RECENT_MS),
            };
            let (state, removable_by_hand) = decide(facts);
            Some(RepoWorktree {
                id,
                path: path.to_string_lossy().into_owned(),
                branch: w.branch,
                state,
                ahead,
                dirty: facts.dirty,
                removable_by_hand,
                task: task.map(|t| WorktreeTask { id: t.id.clone(), title: task_title(t), status: t.status.clone() }),
            })
        })
        .collect();
    out.sort_by(|a, b| a.id.cmp(&b.id));
    out
}

/// 워크트리를 만든 시각(`.git` 파일이 생긴 때).
fn created_ms(path: &Path) -> Option<u64> {
    let meta = std::fs::metadata(path.join(".git")).ok()?;
    let t = meta.created().or_else(|_| meta.modified()).ok()?;
    Some(t.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as u64)
}

/// 워크트리를 지운다. `only`면 그 목록만(검토 뒤 사람이 고른 것 — 지금 다시 판정해 조건이 바뀐 것은 건너뛴다), 아니면
/// 정리할 수 있는 것 모두. `by_hand`(사람이 줄마다 누른 지우기)면 업무가 안 끝났거나 막 만든 것도 지운다. 병합·변경·세션
/// 조건은 늘 지킨다.
pub fn clean(root: &Path, items: &[WorkItem], session_cwds: &[String], now_ms: u64, only: Option<&[String]>, by_hand: bool) -> WorktreeCleanResult {
    let mut result = WorktreeCleanResult::default();
    let mut pruned = false;
    for w in list(root, items, session_cwds, now_ms) {
        // 폴더 이름 그대로, 또는 워크트리 이름(업무 id — 폴더는 `<슬러그>-<id>`일 수 있다).
        if only.is_some_and(|ids| !ids.iter().any(|id| *id == w.id || repos::worktree_name_matches(&w.id, id))) {
            continue;
        }
        let ok = if by_hand { w.removable_by_hand } else { matches!(w.state, WorktreeState::Removable | WorktreeState::Missing) };
        if !ok {
            continue;
        }
        let removed = if w.state == WorktreeState::Missing {
            pruned = pruned || git(root, &["worktree", "prune"]).is_some();
            if pruned { Ok(()) } else { Err("worktree-prune-failed".to_string()) }
        } else {
            git(root, &["worktree", "remove", &git_arg_path(Path::new(&w.path))]).map(|_| ()).ok_or_else(|| "worktree-remove-failed".to_string())
        };
        match removed {
            Ok(()) => {
                // 앱이 만든 브랜치(`office/…`)만 지운다. 병합된 것만(폴더가 없어진 것은 병합됐을 때만).
                if let Some(b) = w.branch.as_deref().filter(|b| b.starts_with("office/")) {
                    if w.state != WorktreeState::Missing || is_merged(root, b) {
                        let _ = git(root, &["branch", "-D", b]);
                    }
                }
                result.removed.push(w.id);
            }
            Err(error) => result.failed.push(WorktreeCleanFailure { id: w.id, error }),
        }
    }
    result.remaining = list(root, items, session_cwds, now_ms);
    result
}

fn is_merged(root: &Path, branch: &str) -> bool {
    bases(root).iter().any(|b| git(root, &["merge-base", "--is-ancestor", branch, b]).is_some())
}

/// 떠나려는 워크트리에 남은 작업(재시작·종료 확인용).
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeWork {
    /// 저장소 폴더(워크트리를 품은 곳).
    pub root: String,
    /// 워크트리 폴더.
    pub path: String,
    /// 워크트리 폴더 이름.
    pub id: String,
    pub branch: Option<String>,
    /// 기본 브랜치(저장소 폴더가 체크아웃한 브랜치 또는 `origin/HEAD`)에 없는 커밋 수.
    pub ahead: u32,
    /// 커밋하지 않은 변경이 있다.
    pub dirty: bool,
}

/// 경로가 워크트리(`<저장소>/.worktrees/<이름>`·`<저장소>/.claude/worktrees/<이름>`) 안이면 (저장소, 워크트리 폴더).
fn worktree_dir_of(path: &Path) -> Option<(PathBuf, PathBuf)> {
    let comps: Vec<_> = path.components().collect();
    for (i, c) in comps.iter().enumerate() {
        let name = c.as_os_str();
        let (root_end, dir_end) = if name == WORKTREES_DIR {
            (i, i + 2)
        } else if name == ".claude" && comps.get(i + 1).is_some_and(|n| n.as_os_str() == "worktrees") {
            (i, i + 3)
        } else {
            continue;
        };
        if root_end == 0 || comps.len() < dir_end {
            return None;
        }
        let root: PathBuf = comps[..root_end].iter().collect();
        let dir: PathBuf = comps[..dir_end].iter().collect();
        return Some((root, dir));
    }
    None
}

/// `paths`(세션 시작 폴더·지금 폴더) 중 워크트리 안인 것의 남은 작업(병합 안 된 커밋이나 커밋 안 한 변경). `target`(새로 열
/// 폴더, 계획 경로여도 된다)이 그 워크트리 안이면 떠나는 게 아니라 뺀다. 블로킹(git을 부른다).
pub fn leaving_work(paths: &[String], target: Option<&str>) -> Vec<WorktreeWork> {
    let target = target.map(|t| canon(Path::new(&repos::resolve_planned(&crate::session::manager::expand_tilde(t.to_string())))));
    let mut seen: Vec<PathBuf> = Vec::new();
    let mut out = Vec::new();
    for p in paths {
        let Some((root, dir)) = worktree_dir_of(Path::new(&crate::session::manager::expand_tilde(p.clone()))) else { continue };
        let dir = canon(&dir);
        if seen.contains(&dir) || !dir.is_dir() || target.as_ref().is_some_and(|t| t.starts_with(&dir)) {
            continue;
        }
        seen.push(dir.clone());
        let Some(head) = git(&dir, &["rev-parse", "HEAD"]).filter(|h| !h.is_empty()) else { continue };
        let merged = bases(&root).iter().any(|b| git(&root, &["merge-base", "--is-ancestor", &head, b]).is_some());
        let ahead = match bases(&root).first() {
            Some(b) if !merged => git(&root, &["rev-list", "--count", &format!("{b}..{head}")]).and_then(|n| n.parse().ok()).unwrap_or(0),
            _ => 0,
        };
        let dirty = git(&dir, &["status", "--porcelain"]).is_some_and(|s| !s.is_empty());
        if ahead == 0 && !dirty {
            continue;
        }
        out.push(WorktreeWork {
            root: root.to_string_lossy().into_owned(),
            path: dir.to_string_lossy().into_owned(),
            id: dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
            branch: git(&dir, &["symbolic-ref", "--quiet", "--short", "HEAD"]).filter(|b| !b.is_empty()),
            ahead,
            dirty,
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decide_keeps_in_use_dirty_unmerged_even_by_hand() {
        let ok = Facts { merged: true, ..Facts::default() };
        assert_eq!(decide(ok), (WorktreeState::Removable, true));
        assert_eq!(decide(Facts { in_use: true, ..ok }), (WorktreeState::InUse, false));
        assert_eq!(decide(Facts { dirty: true, ..ok }), (WorktreeState::Dirty, false));
        assert_eq!(decide(Facts { merged: false, ..ok }), (WorktreeState::Unmerged, false));
        // 업무가 안 끝났거나 막 만든 것: 자동은 남기고 사람은 지울 수 있다.
        assert_eq!(decide(Facts { task_open: true, ..ok }), (WorktreeState::TaskOpen, true));
        assert_eq!(decide(Facts { recent: true, ..ok }), (WorktreeState::Recent, true));
        assert_eq!(decide(Facts { missing: true, in_use: true, ..Facts::default() }), (WorktreeState::Missing, true));
    }

    #[test]
    fn leaving_work_reports_unmerged_and_dirty_worktrees() {
        if std::process::Command::new("git").arg("--version").output().is_err() {
            return;
        }
        let base = std::env::temp_dir().join(format!("wt-leave-{}", uuid::Uuid::new_v4()));
        let root = base.join("app");
        std::fs::create_dir_all(&root).unwrap();
        git_ok(&root, &["init", "-q", "-b", "main"]);
        git_ok(&root, &["config", "user.email", "t@example.com"]);
        git_ok(&root, &["config", "user.name", "t"]);
        git_ok(&root, &["commit", "-q", "--allow-empty", "-m", "init"]);
        let root = canon(&root);
        let wt = repos::prepare_named(&root, "t-1", None, None, true, &|| Some("tab".into())).unwrap();
        let s = |p: &Path| p.to_string_lossy().into_owned();
        assert!(leaving_work(&[s(&wt)], None).is_empty(), "새 워크트리는 남은 작업이 없다");
        git_ok(&wt, &["commit", "-q", "--allow-empty", "-m", "a"]);
        std::fs::write(wt.join("x.txt"), "x").unwrap();
        let sub = wt.join("deep");
        let got = leaving_work(&[s(&sub), s(&wt), s(&root)], None);
        assert_eq!(got.len(), 1, "같은 워크트리는 한 번, 저장소 폴더는 대상이 아니다: {got:?}");
        assert_eq!((got[0].ahead, got[0].dirty, got[0].id.as_str(), got[0].branch.as_deref()), (1, true, "tab-t-1", Some("office/tab-t-1")));
        // 같은 워크트리로 다시 열면(계획 경로 `.worktrees/t-1`도) 떠나는 게 아니다.
        assert!(leaving_work(&[s(&wt)], Some(&s(&root.join(".worktrees/t-1")))).is_empty());
        assert_eq!(leaving_work(&[s(&wt)], Some(&s(&root))).len(), 1);
        let _ = std::fs::remove_dir_all(&base);
    }

    fn git_ok(dir: &Path, args: &[&str]) {
        let out = std::process::Command::new("git").args(args).current_dir(dir).output().unwrap();
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    }

    fn item(id: &str, status: WorkStatus) -> WorkItem {
        serde_json::from_value(serde_json::json!({ "id": id, "title": "", "body": "할 일\n둘째", "status": status, "order": 0.0, "sessionIds": [], "createdAt": 1, "updatedAt": 1 })).unwrap()
    }

    #[test]
    fn lists_and_cleans_only_safe_worktrees() {
        if std::process::Command::new("git").arg("--version").output().is_err() {
            return;
        }
        let root = std::env::temp_dir().join(format!("wt-clean-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        git_ok(&root, &["init", "-q", "-b", "main"]);
        git_ok(&root, &["config", "user.email", "t@example.com"]);
        git_ok(&root, &["config", "user.name", "t"]);
        std::fs::write(root.join("a.txt"), "a").unwrap();
        git_ok(&root, &["add", "."]);
        git_ok(&root, &["commit", "-q", "-m", "init"]);
        let make = |id: &str| repos::prepare(&root, id, None, None, true).unwrap();
        // merged: 커밋을 main에 병합. open: 병합됐지만 업무 진행 중. ahead: 병합 안 됨. dirty: 변경 있음. busy: 세션이 씀.
        // gone: 폴더를 손으로 지움. r-x: 업무 없음, 커밋 없음.
        let merged = make("merged");
        std::fs::write(merged.join("b.txt"), "b").unwrap();
        git_ok(&merged, &["add", "."]);
        git_ok(&merged, &["commit", "-q", "-m", "b"]);
        git_ok(&root, &["merge", "-q", "office/merged"]);
        make("open");
        let ahead = make("ahead");
        std::fs::write(ahead.join("c.txt"), "c").unwrap();
        git_ok(&ahead, &["add", "."]);
        git_ok(&ahead, &["commit", "-q", "-m", "c"]);
        let dirty = make("dirty");
        std::fs::write(dirty.join("d.txt"), "d").unwrap();
        let busy = make("busy");
        let gone = make("gone");
        std::fs::remove_dir_all(&gone).unwrap();
        make("r-x");
        let items = vec![item("merged", WorkStatus::Done), item("open", WorkStatus::Review)];
        let sessions = vec![busy.join("sub").to_string_lossy().into_owned(), root.to_string_lossy().into_owned()];
        let later = crate::types::now_ms() + RECENT_MS + 1;

        // 막 만든 것은 자동 정리에서 건너뛴다(폴더가 없어진 기록은 지운다).
        let now = crate::types::now_ms();
        let first = clean(&root, &items, &sessions, now, None, false);
        assert_eq!(first.removed, vec!["gone"]);
        assert!(first.remaining.iter().any(|w| w.id == "merged" && w.state == WorktreeState::Recent));

        let all = list(&root, &items, &sessions, later);
        let state = |id: &str| all.iter().find(|w| w.id == id).map(|w| w.state);
        assert_eq!(state("merged"), Some(WorktreeState::Removable));
        assert_eq!(state("open"), Some(WorktreeState::TaskOpen));
        assert_eq!(state("ahead"), Some(WorktreeState::Unmerged));
        assert_eq!(all.iter().find(|w| w.id == "ahead").unwrap().ahead, 1);
        assert_eq!(state("dirty"), Some(WorktreeState::Dirty));
        assert_eq!(state("busy"), Some(WorktreeState::InUse));
        assert_eq!(state("r-x"), Some(WorktreeState::Removable));
        assert_eq!(all.iter().find(|w| w.id == "open").unwrap().task.as_ref().unwrap().title, "할 일");

        let auto = clean(&root, &items, &sessions, later, None, false);
        assert_eq!(auto.removed, vec!["merged", "r-x"]);
        assert!(!root.join(".worktrees/merged").exists());
        assert!(git(&root, &["rev-parse", "--verify", "--quiet", "refs/heads/office/merged"]).is_none(), "병합된 office/ 브랜치도 지운다");
        assert!(git(&root, &["rev-parse", "--verify", "--quiet", "refs/heads/office/ahead"]).is_some());

        // 사람 정리: 업무가 안 끝난 것은 지우지만 병합 안 됨·변경·세션은 남긴다.
        let by_hand = clean(&root, &items, &sessions, later, None, true);
        assert_eq!(by_hand.removed, vec!["open"]);
        let mut left: Vec<_> = by_hand.remaining.iter().map(|w| w.id.as_str()).collect();
        left.sort();
        assert_eq!(left, vec!["ahead", "busy", "dirty"]);
        assert!(clean(&root, &items, &sessions, later, Some(&["dirty".to_string()]), true).removed.is_empty());
        let _ = std::fs::remove_dir_all(&root);
    }
}
