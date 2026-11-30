// src-tauri/src/repo_memo/screen.rs
//
// 화면(앱 IPC `repo_memo_*`, 웹 상태판 `/api/memo*`)이 같이 쓰는 저장소 메모 읽기·쓰기 계약.
// - `status`: 이 머신에서 켜져 있는지, 연동 클라이언트인지(쓰기가 호스트로 올라간다), 지금 호스트에 붙어 있는지.
// - `overview`: 메모가 있는 저장소 + 지금 캐릭터들이 쓰는 저장소(메모 0개)를 한 목록으로.
// - `read`: 저장소 하나의 메모. 항목·컨텍스트마다 판 지문(`rev`)을 붙인다. 쓴 적이 없으면 빈 메모.
// - `write`: 편집기가 본 판(`base`)을 함께 받아, 그사이 다른 곳(에이전트·다른 머신·다른 창)에서 고쳤으면
//   `repo-memo-conflict`로 거절한다(`force`면 덮어쓴다). 새 항목 id는 비어 있으면 여기서 정한다.
use std::path::Path;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::store::{Context, Entry, Op, RepoMemo, RepoSummary};
use super::{Change, MemoError, Written};
use crate::link::repos::RepoId;

/// 다른 곳에서 고쳐 편집기가 본 판과 다르다.
pub const CONFLICT: &str = "repo-memo-conflict";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub enabled: bool,
    /// 연동 클라이언트: 호스트 사본을 읽고, 쓰기는 호스트로 올린다.
    pub client: bool,
    /// 클라이언트일 때 지금 호스트에 붙어 있는지(호스트·단독이면 늘 true).
    pub online: bool,
}

pub fn status(app_data: &Path) -> Status {
    let (client, online) = match super::backend(app_data) {
        super::Backend::Local(_) => (false, true),
        super::Backend::Client { online, .. } => (true, online),
    };
    Status { enabled: super::enabled(app_data), client, online }
}

/// 화면이 주고받는 저장소 이름(`RepoId`의 직렬화 꼴).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoRef {
    pub key: String,
    pub name: String,
    /// `remote` | `local` | `none`.
    pub kind: String,
}

impl RepoRef {
    pub fn id(&self) -> RepoId {
        let kind = match self.kind.as_str() {
            "remote" => "remote",
            "local" => "local",
            _ => "none",
        };
        RepoId { key: self.key.clone(), name: self.name.clone(), kind }
    }
}

impl From<RepoId> for RepoRef {
    fn from(r: RepoId) -> Self {
        Self { key: r.key, name: r.name, kind: r.kind.into() }
    }
}

/// 목록 한 줄.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoRow {
    pub key: String,
    pub name: String,
    pub kind: String,
    pub entries: usize,
    pub context_updated_at: Option<String>,
    /// 지금 이 저장소에서 일하는 캐릭터 이름들(이 머신·붙은 머신).
    pub characters: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Overview {
    #[serde(flatten)]
    pub status: Status,
    pub repos: Vec<RepoRow>,
}

/// 메모가 있는 저장소와 캐릭터들의 저장소(`(캐릭터 이름, 저장소)`, `none`은 뺀다)를 합친다.
/// 정렬: 원격 → 로컬, 이름순.
pub fn merge_rows(stored: Vec<RepoSummary>, characters: &[(String, RepoRef)]) -> Vec<RepoRow> {
    let mut rows: Vec<RepoRow> = stored
        .into_iter()
        .map(|s| RepoRow { key: s.meta.key, name: s.meta.name, kind: s.meta.kind, entries: s.entries, context_updated_at: s.context_updated_at, characters: Vec::new() })
        .collect();
    for (who, repo) in characters {
        if repo.key.is_empty() || !matches!(repo.kind.as_str(), "remote" | "local") {
            continue;
        }
        let row = match rows.iter_mut().position(|r| r.key == repo.key) {
            Some(i) => &mut rows[i],
            None => {
                rows.push(RepoRow { key: repo.key.clone(), name: repo.name.clone(), kind: repo.kind.clone(), entries: 0, context_updated_at: None, characters: Vec::new() });
                rows.last_mut().unwrap()
            }
        };
        if !who.is_empty() && !row.characters.contains(who) {
            row.characters.push(who.clone());
        }
    }
    let rank = |k: &str| if k == "local" { 1 } else { 0 };
    rows.sort_by(|a, b| rank(&a.kind).cmp(&rank(&b.kind)).then(a.name.to_lowercase().cmp(&b.name.to_lowercase())).then(a.key.cmp(&b.key)));
    rows
}

pub fn overview(app_data: &Path, characters: &[(String, RepoRef)]) -> Overview {
    Overview { status: status(app_data), repos: merge_rows(super::list_repos(app_data), characters) }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenEntry {
    #[serde(flatten)]
    pub entry: Entry,
    pub rev: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenContext {
    #[serde(flatten)]
    pub context: Context,
    pub rev: String,
}

/// 화면에 보일 저장소 하나의 메모. 쓴 적이 없으면 항목·컨텍스트가 빈 채로.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenMemo {
    pub key: String,
    pub name: String,
    pub kind: String,
    pub context: Option<ScreenContext>,
    pub entries: Vec<ScreenEntry>,
    /// 전체 지문(바뀌었는지 보기).
    pub rev: String,
    #[serde(flatten)]
    pub status: Status,
}

fn digest(parts: &[&str]) -> String {
    let mut h = Sha256::new();
    for p in parts {
        h.update(p.as_bytes());
        h.update([0u8]);
    }
    h.finalize().iter().take(8).map(|b| format!("{b:02x}")).collect()
}

pub fn entry_rev(e: &Entry) -> String {
    digest(&[&e.title, &e.summary, &e.body, &e.updated_at, &e.updated_by])
}

pub fn context_rev(c: &Context) -> String {
    digest(&[&c.text, &c.updated_at, &c.updated_by])
}

pub fn screen_memo(repo: &RepoId, memo: Option<RepoMemo>, status: Status) -> ScreenMemo {
    let (name, kind, context, entries) = match memo {
        Some(m) => (m.meta.name, m.meta.kind, m.context, m.entries),
        None => (repo.name.clone(), repo.kind.to_string(), None, Vec::new()),
    };
    let context = context.map(|c| ScreenContext { rev: context_rev(&c), context: c });
    let entries: Vec<ScreenEntry> = entries.into_iter().map(|e| ScreenEntry { rev: entry_rev(&e), entry: e }).collect();
    let mut parts: Vec<&str> = vec![&name, &kind, context.as_ref().map(|c| c.rev.as_str()).unwrap_or("")];
    parts.extend(entries.iter().map(|e| e.rev.as_str()));
    let flags = format!("{}{}{}", status.enabled, status.client, status.online);
    parts.push(&flags);
    let rev = digest(&parts);
    ScreenMemo { key: repo.key.clone(), name, kind, context, entries, rev, status }
}

/// 저장소 하나의 메모(블로킹 — 파일을 읽는다).
pub fn read(app_data: &Path, repo: &RepoId) -> ScreenMemo {
    screen_memo(repo, super::read(app_data, repo), status(app_data))
}

/// 화면의 쓰기 하나.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenWrite {
    pub key: String,
    #[serde(default)]
    pub name: String,
    pub kind: String,
    /// 편집기를 열 때 본 판(`rev`, 컨텍스트가 없었으면 빈 문자열). 없으면 확인하지 않는다.
    #[serde(default)]
    pub base: Option<String>,
    /// 판이 달라도 덮어쓴다.
    #[serde(default)]
    pub force: bool,
    #[serde(flatten)]
    pub op: Op,
}

/// 화면 쓰기. 오류는 코드(`repo-memo-*`, `MEMO_OFF`, `CONFLICT`).
pub fn write(app_data: &Path, mut req: ScreenWrite, by: String) -> Result<Written, String> {
    if !super::enabled(app_data) {
        return Err(super::MEMO_OFF.into());
    }
    if !matches!(req.kind.as_str(), "remote" | "local") || req.key.trim().is_empty() {
        return Err(MemoError::BadKey.code().into());
    }
    if let Op::Add { id, .. } = &mut req.op {
        if id.trim().is_empty() {
            *id = super::store::new_id();
        }
    }
    if matches!(req.op, Op::Want) {
        return Err(MemoError::Invalid(String::new()).code().into());
    }
    if let (Some(base), false) = (&req.base, req.force) {
        let current = super::backend(app_data).store().read(&req.key);
        let now = match &req.op {
            Op::Edit { id, .. } | Op::Delete { id } => current.and_then(|m| m.entries.into_iter().find(|e| &e.id == id)).map(|e| entry_rev(&e)),
            Op::ContextSet { .. } | Op::ContextAppend { .. } => current.and_then(|m| m.context).map(|c| context_rev(&c)),
            Op::Add { id, .. } => current.and_then(|m| m.entries.into_iter().find(|e| &e.id == id)).map(|e| entry_rev(&e)),
            Op::Want => None,
        };
        if now.unwrap_or_default() != *base {
            return Err(CONFLICT.into());
        }
    }
    let change = Change { key: req.key, name: req.name, kind: req.kind, by, at: String::new(), op: req.op };
    super::write(app_data, change).map_err(|e| e.code().to_string())
}

/// 화면에서 쓴 사람 표시(`human@머신`).
pub fn human() -> String {
    let machine = crate::webdash::computer_name();
    if machine.is_empty() {
        "human".into()
    } else {
        format!("human@{machine}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn req(op: Op, base: Option<&str>) -> ScreenWrite {
        ScreenWrite { key: "github.com/acme/app".into(), name: "acme/app".into(), kind: "remote".into(), base: base.map(str::to_string), force: false, op }
    }

    fn repo() -> RepoId {
        RepoId { key: "github.com/acme/app".into(), name: "acme/app".into(), kind: "remote" }
    }

    #[test]
    fn empty_repo_reads_as_empty_memo() {
        let tmp = tempfile::tempdir().unwrap();
        let m = read(tmp.path(), &repo());
        assert_eq!((m.name.as_str(), m.kind.as_str(), m.entries.len(), m.context.is_none()), ("acme/app", "remote", 0, true));
        assert!(m.status.enabled && !m.status.client && m.status.online);
    }

    #[test]
    fn add_assigns_an_id_and_stale_edits_are_refused() {
        let tmp = tempfile::tempdir().unwrap();
        let w = write(tmp.path(), req(Op::Add { id: String::new(), title: "t".into(), summary: "s".into(), body: "b".into() }, None), "human@mac".into()).unwrap();
        assert!(w.id.starts_with("m-"), "{}", w.id);
        let m = read(tmp.path(), &repo());
        let rev = m.entries[0].rev.clone();
        assert_eq!(m.entries[0].entry.updated_by, "human@mac");

        // 본 판이 맞으면 고친다.
        let edit = |title: &str, base: &str| req(Op::Edit { id: w.id.clone(), title: Some(title.into()), summary: None, body: None }, Some(base));
        write(tmp.path(), edit("t2", &rev), "human@mac".into()).unwrap();
        // 낡은 판이면 거절, force면 덮는다.
        assert_eq!(write(tmp.path(), edit("t3", &rev), "human@mac".into()).unwrap_err(), CONFLICT);
        let mut forced = edit("t3", &rev);
        forced.force = true;
        write(tmp.path(), forced, "human@mac".into()).unwrap();
        assert_eq!(read(tmp.path(), &repo()).entries[0].entry.title, "t3");

        // 컨텍스트: 없던 것은 빈 판, 그사이 누가 썼으면 거절.
        write(tmp.path(), req(Op::ContextSet { text: "now".into() }, Some("")), "human@mac".into()).unwrap();
        assert_eq!(write(tmp.path(), req(Op::ContextSet { text: "x".into() }, Some("")), "human@mac".into()).unwrap_err(), CONFLICT);
        let ctx_rev = read(tmp.path(), &repo()).context.unwrap().rev;
        write(tmp.path(), req(Op::ContextSet { text: "x".into() }, Some(&ctx_rev)), "human@mac".into()).unwrap();

        // 지우기.
        let rev = read(tmp.path(), &repo()).entries[0].rev.clone();
        write(tmp.path(), req(Op::Delete { id: w.id.clone() }, Some(&rev)), "human@mac".into()).unwrap();
        assert!(read(tmp.path(), &repo()).entries.is_empty());
        assert_eq!(write(tmp.path(), req(Op::Delete { id: w.id }, None), "h".into()).unwrap_err(), "repo-memo-not-found");
    }

    #[test]
    fn refuses_when_off_or_without_a_repository() {
        let tmp = tempfile::tempdir().unwrap();
        let mut none = req(Op::ContextSet { text: "x".into() }, None);
        none.kind = "none".into();
        assert_eq!(write(tmp.path(), none, "h".into()).unwrap_err(), "repo-memo-bad-key");
        std::fs::write(tmp.path().join("settings.json"), r#"{"repoMemoEnabled":false}"#).unwrap();
        assert_eq!(write(tmp.path(), req(Op::ContextSet { text: "x".into() }, None), "h".into()).unwrap_err(), super::super::MEMO_OFF);
        assert!(!status(tmp.path()).enabled);
    }

    #[test]
    fn write_request_parses_flat_ops() {
        let r: ScreenWrite = serde_json::from_str(r#"{"key":"k","kind":"remote","op":"edit","id":"m-1","body":"x","base":"ab"}"#).unwrap();
        assert_eq!(r.op, Op::Edit { id: "m-1".into(), title: None, summary: None, body: Some("x".into()) });
        assert_eq!(r.base.as_deref(), Some("ab"));
    }

    #[test]
    fn overview_merges_stored_and_character_repos() {
        let tmp = tempfile::tempdir().unwrap();
        write(tmp.path(), req(Op::Add { id: "m-1".into(), title: "t".into(), summary: "s".into(), body: String::new() }, None), "h".into()).unwrap();
        let r = |key: &str, name: &str, kind: &str| RepoRef { key: key.into(), name: name.into(), kind: kind.into() };
        let chars = vec![
            ("Ada".to_string(), r("github.com/acme/app", "acme/app", "remote")),
            ("Bo".to_string(), r("local:m1:/w/notes", "notes · mac", "local")),
            ("Cy".to_string(), r("", "", "none")),
            ("Di".to_string(), r("github.com/acme/api", "acme/api", "remote")),
        ];
        let o = overview(tmp.path(), &chars);
        let keys: Vec<(&str, usize, Vec<String>)> = o.repos.iter().map(|r| (r.key.as_str(), r.entries, r.characters.clone())).collect();
        assert_eq!(
            keys,
            vec![
                ("github.com/acme/api", 0, vec!["Di".to_string()]),
                ("github.com/acme/app", 1, vec!["Ada".to_string()]),
                ("local:m1:/w/notes", 0, vec!["Bo".to_string()]),
            ]
        );
    }
}
