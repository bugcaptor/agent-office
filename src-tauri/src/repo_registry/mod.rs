// src-tauri/src/repo_registry/mod.rs
//
// 저장소 등록부: 이 머신에서 일하는 저장소 목록(`<app_data>/repos.json`). 캐릭터와 상관없이 사람이 등록하고,
// 업무는 등록부 항목의 `key`(`link/repos.rs` RepoId.key)로 저장소를 가리킨다. 머신마다 따로 두고, 머신 사이에서는
// 원격 주소(key)로 맞춘다. TS 미러는 `src/shared/types/repoRegistry.ts`.
//
// - `key`: 원격이 있으면 원격 정규형(`github.com/acme/app`), 없으면 `local:<machineId>:<최상위>`,
//   git이 아닌 폴더(이주에서만 생김)는 `folder:<machineId>:<경로>`.
// - `order`: 타워 층 순서. 작은 값이 아래층이고, 새 항목은 맨 위(가장 큰 값 + 1)에 붙는다.
// - 쓰기는 `durable::write_atomic`(같은 폴더 tmp + fsync + rename)이고, 프로세스 안 잠금 하나로 읽고-고쳐-쓰기를 묶는다.
//
// 첫 실행 이주(프로필 cwd → 등록부, 업무 repo·담당 정리)는 `migrate`에 있다.
pub mod migrate;

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use crate::link::repos::{self, RepoId};
use crate::persistence::durable;

pub const FILE_NAME: &str = "repos.json";
const SCHEMA_VERSION: u32 = 1;
const MAX_NAME_CHARS: usize = 80;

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

/// 폴더를 등록부에 더한다(블로킹 — git을 부른다). 폴더가 든 저장소의 최상위를 등록하고, 같은 key가 있으면 거절한다.
pub fn add(app_data: &Path, dir: &str, machine_id: &str) -> Result<RepoEntry, String> {
    let dir = crate::session::manager::expand_tilde(dir.trim().to_string());
    if dir.is_empty() || !Path::new(&dir).is_dir() {
        return Err("repo-not-dir".into());
    }
    let (root, remote) = repos::repo_of(Path::new(&dir)).ok_or("repo-not-git")?;
    let root = root.to_string_lossy().into_owned();
    let (key, kind, remote_url) = entry_of(&root, remote.as_deref(), machine_id);
    RepoStore::new(app_data).update(|repos| {
        if repos.iter().any(|r| r.key == key) {
            return Err("repo-exists".into());
        }
        let entry = RepoEntry {
            id: new_id(),
            key,
            name: folder_name(&root),
            path: root,
            remote_url,
            kind,
            order: next_order(repos),
            last_used_at: None,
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

/// 등록부에서만 뺀다(폴더·업무는 그대로).
pub fn remove(app_data: &Path, id: &str) -> Result<(), String> {
    RepoStore::new(app_data).update(|repos| {
        let before = repos.len();
        repos.retain(|r| r.id != id);
        if repos.len() == before {
            return Err("repo-not-found".into());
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

#[cfg(test)]
mod tests {
    use super::*;

    fn git(dir: &Path, args: &[&str]) {
        let ok = std::process::Command::new("git").args(args).current_dir(dir).output().map(|o| o.status.success()).unwrap_or(false);
        assert!(ok, "git {args:?}");
    }

    #[test]
    fn add_registers_the_toplevel_rejects_same_key_and_non_git() {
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
                    });
                }
                Ok(())
            })
            .unwrap();
        assert_eq!(rename(data.path(), "r-b", "  새 이름 ").unwrap().name, "새 이름");
        assert_eq!(rename(data.path(), "r-b", " ").unwrap_err(), "repo-bad-name");
        assert_eq!(rename(data.path(), "r-x", "a").unwrap_err(), "repo-not-found");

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
