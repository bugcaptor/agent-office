// src-tauri/src/repo_memo/mod.rs
//
// 저장소 공유 메모: 같은 저장소(웹 상태판 저장소별 묶기의 `repo.key`)를 쓰는 모든 머신·캐릭터가 함께 보는
// 항목형 메모리(항목 하나 = 사실 하나)와 컨텍스트 메모 한 장. 정본은 호스트(연동이 없으면 이 머신)의
// `<app_data>/repo-memos/`다(`store.rs`).
//
// 연동 클라이언트는 호스트가 보낸 사본(`link-host-board/repo-memos/`)을 읽는다. 쓰기는 사본에 바로 반영하고
// (다음 읽기에 보이게) 같은 쓰기를 `link-host-board/repo-memo-ops/`에 파일로 남긴다. 앱이 그 파일을
// `Up::Event`(outbox)로 올리고, 호스트가 반영한 뒤 사본을 다시 보낸다(`sync.rs`). 끊겨 있으면 쌓였다가
// 다시 붙을 때 반영된다.
//
// 여기 함수들은 `office-memo`(앱 밖 프로세스)와 화면(IPC·웹 상태판, 3단계)이 같이 쓰는 계약이다:
// `list_repos`·`read`·`write`·`resolve_repo`, 오류는 `MemoError::code()`(`repo-memo-*`) 또는 `MEMO_OFF`·`NO_REPO`.
pub mod cli;
pub mod screen;
pub mod store;
pub mod sync;

use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::link::repos::RepoId;
pub use store::{Change, Context, Entry, MemoError, Op, RepoMemo, RepoMeta, RepoSummary, Store};

/// 호스트(연동 없으면 이 머신)의 정본 폴더(앱 데이터 아래).
pub const DIR: &str = "repo-memos";
/// 연동 클라이언트의 사본 폴더(`link-host-board/` 아래).
pub const COPY_DIR: &str = "repo-memos";
/// 연동 클라이언트가 올릴 쓰기 파일 폴더(`link-host-board/` 아래).
pub const OPS_DIR: &str = "repo-memo-ops";
/// 연동 클라이언트가 지금 호스트에 붙어 있는지(`{connected, at}`, 앱이 쓴다. `link-host-board/` 아래).
pub const LINK_STATE_FILE: &str = "repo-memo-link.json";
/// 설정 키(`settings.json`). 없으면 켜짐.
pub const SETTING_KEY: &str = "repoMemoEnabled";
/// 이 머신 설정에서 껐다.
pub const MEMO_OFF: &str = "repo-memo-off";
/// 폴더가 git 저장소가 아니다(메모가 없다).
pub const NO_REPO: &str = "repo-memo-no-repo";
/// `--repo`로 고른 저장소를 모른다 / 이름이 여럿과 맞는다.
pub const UNKNOWN_REPO: &str = "repo-memo-unknown-repo";
pub const AMBIGUOUS_REPO: &str = "repo-memo-ambiguous-repo";

/// 세션 안내문 목차 상한.
pub const INDEX_MAX_ENTRIES: usize = 30;
pub const INDEX_MAX_BYTES: usize = 2048;
/// 클라이언트 연결 표식이 이보다 오래되면 끊긴 것으로 본다(앱이 꺼졌을 수 있다).
const LINK_STATE_STALE_MS: u64 = 30_000;

/// 이 머신에서 기능이 켜져 있는지(`settings.json`의 `repoMemoEnabled`, 없으면 켜짐).
pub fn enabled(app_data: &Path) -> bool {
    std::fs::read(app_data.join("settings.json"))
        .ok()
        .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
        .and_then(|v| v[SETTING_KEY].as_bool())
        .unwrap_or(true)
}

/// 메모를 읽고 쓰는 곳.
pub enum Backend {
    /// 호스트이거나 연동이 꺼져 있다: 정본에 바로.
    Local(Store),
    /// 연동 클라이언트: 호스트 사본 + 올릴 쓰기.
    Client { copy: Store, ops: PathBuf, online: bool },
}

impl Backend {
    pub fn store(&self) -> &Store {
        match self {
            Backend::Local(s) | Backend::Client { copy: s, .. } => s,
        }
    }
}

fn link_mode(app_data: &Path) -> crate::link::LinkMode {
    std::fs::read(app_data.join(crate::link::CONFIG_FILE))
        .ok()
        .and_then(|b| serde_json::from_slice::<crate::link::LinkConfig>(&b).ok())
        .map(|c| c.mode)
        .unwrap_or_default()
}

pub fn host_root(app_data: &Path) -> PathBuf {
    app_data.join(DIR)
}

pub fn copy_root(app_data: &Path) -> PathBuf {
    crate::link::work::host_board_dir(app_data).join(COPY_DIR)
}

pub fn ops_dir(app_data: &Path) -> PathBuf {
    crate::link::work::host_board_dir(app_data).join(OPS_DIR)
}

/// 클라이언트가 호스트에 붙어 있다고 앱이 최근에 적었는지.
fn client_online(app_data: &Path) -> bool {
    let path = crate::link::work::host_board_dir(app_data).join(LINK_STATE_FILE);
    let Some(v) = std::fs::read(path).ok().and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok()) else { return false };
    v["connected"].as_bool().unwrap_or(false) && crate::types::now_ms().saturating_sub(v["at"].as_u64().unwrap_or(0)) < LINK_STATE_STALE_MS
}

pub fn backend(app_data: &Path) -> Backend {
    if link_mode(app_data) == crate::link::LinkMode::Client {
        Backend::Client { copy: Store::new(copy_root(app_data)), ops: ops_dir(app_data), online: client_online(app_data) }
    } else {
        Backend::Local(Store::new(host_root(app_data)))
    }
}

/// 이 머신의 연동 id(로컬 저장소 키에 들어간다). 앱이 쓰는 `link-machine-id`와 같다.
pub fn machine_id(app_data: &Path) -> String {
    crate::link::load_machine_id(Some(app_data))
}

/// 폴더가 든 저장소(블로킹 — git을 부른다). git이 아니면 kind `none`.
pub fn repo_of_dir(app_data: &Path, dir: &Path) -> RepoId {
    RepoId::of_dir(dir, &machine_id(app_data), &crate::webdash::computer_name())
}

/// 메모가 있는 저장소들.
pub fn list_repos(app_data: &Path) -> Vec<RepoSummary> {
    backend(app_data).store().list()
}

/// 저장소 하나의 메모. 연동 클라이언트 사본에 없으면 호스트에 보내 달라고 남긴다(다음 사본에 온다).
pub fn read(app_data: &Path, repo: &RepoId) -> Option<RepoMemo> {
    let backend = backend(app_data);
    let memo = backend.store().read(&repo.key);
    if memo.is_none() {
        if let Backend::Client { ops, .. } = &backend {
            let want = Change { key: repo.key.clone(), name: repo.name.clone(), kind: repo.kind.into(), by: String::new(), at: String::new(), op: Op::Want };
            let _ = queue_op(ops, &want);
        }
    }
    memo
}

/// 쓰기 결과.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Written {
    /// 바뀐 항목 id(컨텍스트면 `context`).
    pub id: String,
    /// 호스트로 올릴 쓰기로 쌓았다(연동 클라이언트).
    pub queued: bool,
    /// 쌓을 때 호스트에 붙어 있었다.
    pub online: bool,
}

fn queue_op(ops: &Path, change: &Change) -> std::io::Result<()> {
    let name = format!("{}-{}.json", chrono::Utc::now().format("%Y%m%dT%H%M%S%3fZ"), &uuid::Uuid::new_v4().simple().to_string()[..8]);
    crate::persistence::durable::write_atomic(&ops.join(name), &serde_json::to_vec(change).unwrap_or_default())
}

/// 메모 쓰기. 시각이 비었으면 지금으로 채운다. 연동 클라이언트는 사본에 반영하고 올릴 쓰기로 쌓는다.
pub fn write(app_data: &Path, mut change: Change) -> Result<Written, MemoError> {
    if change.kind == "none" || change.key.is_empty() {
        return Err(MemoError::BadKey);
    }
    if change.at.trim().is_empty() {
        change.at = store::now_rfc3339();
    }
    match backend(app_data) {
        Backend::Local(store) => Ok(Written { id: store.apply(&change)?, queued: false, online: true }),
        Backend::Client { copy, ops, online } => {
            let id = copy.apply(&change)?;
            queue_op(&ops, &change).map_err(|e| MemoError::Io(e.to_string()))?;
            Ok(Written { id, queued: true, online })
        }
    }
}

/// `--repo`에 준 것(키 또는 이름)으로 저장소를 고른다. 아는 키(메모가 있는 것)를 먼저, 다음 이름(대소문자 무시),
/// 원격 주소 꼴이면 정규형으로 고친 새 저장소. 못 고르면 오류 코드와 설명.
pub fn resolve_repo(app_data: &Path, query: &str) -> Result<RepoId, (String, String)> {
    let q = query.trim();
    let known = list_repos(app_data);
    let id_of = |m: &RepoMeta| RepoId { key: m.key.clone(), name: m.name.clone(), kind: if m.kind == "local" { "local" } else { "remote" } };
    if let Some(m) = known.iter().find(|s| s.meta.key == q) {
        return Ok(id_of(&m.meta));
    }
    // 이름 전체, 없으면 이름 끝 부분(`acme/app`의 `app`, `notes · mac`의 `notes`).
    let tail = |name: &str| -> String {
        let name = name.split(" · ").next().unwrap_or(name);
        name.rsplit('/').next().unwrap_or(name).to_string()
    };
    let mut by_name: Vec<&RepoSummary> = known.iter().filter(|s| s.meta.name.eq_ignore_ascii_case(q)).collect();
    if by_name.is_empty() {
        by_name = known.iter().filter(|s| tail(&s.meta.name).eq_ignore_ascii_case(q)).collect();
    }
    match by_name.as_slice() {
        [one] => return Ok(id_of(&one.meta)),
        [] => {}
        many => {
            let keys: Vec<&str> = many.iter().map(|s| s.meta.key.as_str()).collect();
            return Err((AMBIGUOUS_REPO.into(), format!("{q:?} matches several repositories; pass one key: {}", keys.join(", "))));
        }
    }
    if let Some((mid, root)) = crate::link::repos::split_local_key(q) {
        if !mid.is_empty() && !root.is_empty() {
            let folder = Path::new(root).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| root.to_string());
            return Ok(RepoId { key: q.to_string(), name: folder, kind: "local" });
        }
    } else if q.contains('/') {
        if let Some(key) = crate::link::repos::normalize_remote(q) {
            if let Some(m) = known.iter().find(|s| s.meta.key == key) {
                return Ok(id_of(&m.meta));
            }
            let name = crate::link::repos::remote_name(&key);
            return Ok(RepoId { key, name, kind: "remote" });
        }
    }
    Err((UNKNOWN_REPO.into(), format!("no repository memo matches {q:?} (see `office-memo repos`, or pass a git remote URL)")))
}

/// 세션 안내문에 붙일 이 저장소 메모 목차(블로킹 — git을 부른다). 저장소가 아니면 None.
pub fn index_block(app_data: &Path, dir: &Path) -> Option<String> {
    index_block_for(app_data, &repo_of_dir(app_data, dir))
}

/// 이미 아는 저장소(세션 저장소)의 목차. git 저장소(remote|local)만 메모가 있다.
pub fn index_block_for(app_data: &Path, repo: &RepoId) -> Option<String> {
    if !matches!(repo.kind, "remote" | "local") {
        return None;
    }
    Some(format_index(repo, read(app_data, repo).as_ref()))
}

/// 목차 모양: 항목 제목·요약(최근 고친 것부터, `INDEX_MAX_ENTRIES`개·`INDEX_MAX_BYTES` 안)과 컨텍스트 유무 한 줄.
/// 비어 있으면 한 줄.
pub fn format_index(repo: &RepoId, memo: Option<&RepoMemo>) -> String {
    let entries = memo.map(|m| m.entries.as_slice()).unwrap_or_default();
    let context = memo.and_then(|m| m.context.as_ref()).filter(|c| !c.text.trim().is_empty());
    if entries.is_empty() && context.is_none() {
        return format!("## Repository memo: {}\nEmpty so far; `office-memo add` records the first fact.", repo.name);
    }
    let mut out = format!(
        "## Repository memo: {}\nShared with every machine and character in this repository. These are titles only: read a body with `office-memo show <id>` before relying on it.\n",
        repo.name
    );
    let mut shown = 0;
    for e in entries.iter().take(INDEX_MAX_ENTRIES) {
        let line = if e.summary.is_empty() { format!("- {} {}\n", e.id, e.title) } else { format!("- {} {} — {}\n", e.id, e.title, e.summary) };
        if out.len() + line.len() > INDEX_MAX_BYTES {
            break;
        }
        out.push_str(&line);
        shown += 1;
    }
    if shown < entries.len() {
        out.push_str(&format!("- … {} more (`office-memo list`)\n", entries.len() - shown));
    }
    match context {
        Some(c) => {
            let by = if c.updated_by.is_empty() { String::new() } else { format!(" by {}", c.updated_by) };
            out.push_str(&format!("Context memo: yes, updated {}{by} (`office-memo show context`)", c.updated_at));
        }
        None => out.push_str("Context memo: none"),
    }
    out
}

/// 쓴 사람 표시(`캐릭터@머신`). 세션의 캐릭터 id가 있으면 그 이름, 세션 안이면 `agent`, 아니면 `human`.
pub fn author(app_data: &Path, agent_id: Option<&str>, in_session: bool) -> String {
    let name = agent_id
        .and_then(|id| {
            let v: serde_json::Value = serde_json::from_slice(&std::fs::read(app_data.join("profiles.json")).ok()?).ok()?;
            v["agents"].as_array()?.iter().find(|a| a["id"].as_str() == Some(id))?["name"].as_str().map(str::to_string)
        })
        .filter(|n| !n.trim().is_empty())
        .unwrap_or_else(|| if in_session || agent_id.is_some() { "agent".into() } else { "human".into() });
    let machine = crate::webdash::computer_name();
    if machine.is_empty() {
        name
    } else {
        format!("{name}@{machine}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repo() -> RepoId {
        RepoId { key: "github.com/acme/app".into(), name: "acme/app".into(), kind: "remote" }
    }

    fn change(op: Op) -> Change {
        let r = repo();
        Change { key: r.key, name: r.name, kind: r.kind.into(), by: "Ada@mac".into(), at: String::new(), op }
    }

    fn add(id: &str, title: &str, summary: &str) -> Op {
        Op::Add { id: id.into(), title: title.into(), summary: summary.into(), body: "b".into() }
    }

    #[test]
    fn setting_defaults_on() {
        let tmp = tempfile::tempdir().unwrap();
        assert!(enabled(tmp.path()));
        std::fs::write(tmp.path().join("settings.json"), r#"{"repoMemoEnabled":false}"#).unwrap();
        assert!(!enabled(tmp.path()));
    }

    #[test]
    fn host_writes_go_to_the_store_and_client_writes_are_copied_and_queued() {
        let tmp = tempfile::tempdir().unwrap();
        let w = write(tmp.path(), change(add("m-1", "t", "s"))).unwrap();
        assert_eq!(w, Written { id: "m-1".into(), queued: false, online: true });
        assert_eq!(Store::new(host_root(tmp.path())).read(&repo().key).unwrap().entries.len(), 1);

        std::fs::write(tmp.path().join(crate::link::CONFIG_FILE), r#"{"mode":"client","hostAddress":"h"}"#).unwrap();
        assert_eq!(list_repos(tmp.path()), vec![], "클라이언트는 호스트 사본만 본다");
        assert_eq!(read(tmp.path(), &repo()), None);
        let w = write(tmp.path(), change(add("m-2", "t2", "s2"))).unwrap();
        assert_eq!(w, Written { id: "m-2".into(), queued: true, online: false });
        assert_eq!(read(tmp.path(), &repo()).unwrap().entries[0].id, "m-2", "사본에 바로 보인다");
        let ops: Vec<Change> = std::fs::read_dir(ops_dir(tmp.path()))
            .unwrap()
            .flatten()
            .map(|e| serde_json::from_slice(&std::fs::read(e.path()).unwrap()).unwrap())
            .collect();
        assert_eq!(ops.len(), 2, "사본에 없던 저장소를 읽을 때 보내 달라고 남기고, 쓰기를 쌓는다");
        assert!(ops.iter().any(|c| c.op == Op::Want));
        assert!(ops.iter().any(|c| matches!(&c.op, Op::Add { id, .. } if id == "m-2") && !c.at.is_empty()));

        crate::persistence::durable::write_atomic(
            &crate::link::work::host_board_dir(tmp.path()).join(LINK_STATE_FILE),
            format!(r#"{{"connected":true,"at":{}}}"#, crate::types::now_ms()).as_bytes(),
        )
        .unwrap();
        assert!(write(tmp.path(), change(Op::ContextSet { text: "x".into() })).unwrap().online);
    }

    #[test]
    fn resolve_by_key_name_or_remote_url() {
        let tmp = tempfile::tempdir().unwrap();
        write(tmp.path(), change(add("m-1", "t", "s"))).unwrap();
        assert_eq!(resolve_repo(tmp.path(), "github.com/acme/app").unwrap(), repo());
        assert_eq!(resolve_repo(tmp.path(), "ACME/app").unwrap(), repo());
        assert_eq!(resolve_repo(tmp.path(), "app").unwrap(), repo(), "이름 끝 부분");
        assert_eq!(resolve_repo(tmp.path(), "git@github.com:acme/app.git").unwrap(), repo());
        assert_eq!(resolve_repo(tmp.path(), "https://github.com/acme/new").unwrap().name, "acme/new");
        assert_eq!(resolve_repo(tmp.path(), "local:m1:/w/notes").unwrap(), RepoId { key: "local:m1:/w/notes".into(), name: "notes".into(), kind: "local" });
        assert_eq!(resolve_repo(tmp.path(), "nothing").unwrap_err().0, UNKNOWN_REPO);
        let mut other = change(add("m-2", "t", "s"));
        other.key = "gitlab.com/acme/app".into();
        write(tmp.path(), other).unwrap();
        assert_eq!(resolve_repo(tmp.path(), "acme/app").unwrap_err().0, AMBIGUOUS_REPO);
    }

    #[test]
    fn index_lists_titles_within_limits() {
        let r = repo();
        assert_eq!(format_index(&r, None), "## Repository memo: acme/app\nEmpty so far; `office-memo add` records the first fact.");
        let entry = |n: usize| Entry { id: format!("m-{n}"), title: format!("title {n}"), summary: "x".repeat(60), updated_at: String::new(), updated_by: String::new(), body: "secret body".into() };
        let memo = RepoMemo {
            meta: RepoMeta { key: r.key.clone(), name: r.name.clone(), kind: "remote".into() },
            context: Some(Context { text: "now".into(), updated_at: "2026-11-30T10:00:00+09:00".into(), updated_by: "Ada@mac".into() }),
            entries: (0..50).map(entry).collect(),
        };
        let index = format_index(&r, Some(&memo));
        assert!(index.contains("- m-0 title 0 — xxx"));
        assert!(!index.contains("secret body"), "본문은 싣지 않는다");
        assert!(index.len() <= INDEX_MAX_BYTES + 200, "{}", index.len());
        assert!(index.contains("more (`office-memo list`)"));
        assert!(index.ends_with("Context memo: yes, updated 2026-11-30T10:00:00+09:00 by Ada@mac (`office-memo show context`)"));
        let few = RepoMemo { context: None, entries: (0..2).map(entry).collect(), ..memo };
        let index = format_index(&r, Some(&few));
        assert!(!index.contains("more") && index.ends_with("Context memo: none"));
    }
}
