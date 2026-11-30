// src-tauri/src/repo_memo/store.rs
//
// 저장소 메모 한 벌의 파일 저장. `<root>/<키 해시>/` 아래:
// - `meta.json`: `{key, name, kind}`.
// - `context.md`: 컨텍스트 메모(지금 상황·인계). frontmatter `updatedAt`·`updatedBy` + 자유 Markdown.
// - `entries/<id>.md`: 항목 하나 = 사실 하나. frontmatter `title`·`summary`·`updatedAt`·`updatedBy` + 본문.
// - `history/<id|context>/<시각>-<난수>.md`: 덮어쓰거나 지우기 전 판(최근 `HISTORY_KEEP`개).
//
// 사람이 에디터로 열어 고칠 수 있게 포스트잇 메모(`persistence/memo_store.rs`)와 같은 frontmatter 규칙을 쓴다:
// 헤더는 파일 첫 줄이 정확히 `---`일 때만 시작해 두 번째 `---` 줄까지다(닫히지 않으면 전체가 본문).
// 쓰기는 원자 교체(`durable::write_atomic`)고, 같은 것을 두 곳에서 고치면 마지막 쓰기가 이긴다.
//
// 호스트(연동이 없으면 이 머신)는 `<app_data>/repo-memos/`가 정본이고, 연동 클라이언트는
// `link-host-board/repo-memos/`에 같은 모양의 사본을 둔다(`replace_all`).
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::persistence::durable::write_atomic;

pub const MAX_TITLE: usize = 120;
pub const MAX_SUMMARY: usize = 240;
pub const MAX_BODY: usize = 64 * 1024;
pub const MAX_ENTRIES: usize = 500;
pub const MAX_KEY: usize = 1024;
/// 항목·컨텍스트마다 남기는 이전 판 수.
pub const HISTORY_KEEP: usize = 5;
/// 컨텍스트 메모를 가리키는 이름(`show context`, 이력 폴더).
pub const CONTEXT_ID: &str = "context";

const META_FILE: &str = "meta.json";
const CONTEXT_FILE: &str = "context.md";
const ENTRIES_DIR: &str = "entries";
const HISTORY_DIR: &str = "history";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoMeta {
    pub key: String,
    pub name: String,
    /// `remote` | `local`.
    pub kind: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: String,
    pub title: String,
    pub summary: String,
    /// RFC3339(쓴 머신의 로컬 오프셋).
    pub updated_at: String,
    /// `캐릭터@머신`(사람이면 `human@머신`).
    pub updated_by: String,
    #[serde(default)]
    pub body: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Context {
    pub text: String,
    pub updated_at: String,
    pub updated_by: String,
}

/// 저장소 하나의 메모 전부. 항목은 최근 고친 것부터.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoMemo {
    #[serde(flatten)]
    pub meta: RepoMeta,
    pub context: Option<Context>,
    pub entries: Vec<Entry>,
}

/// 목록 한 줄(본문 없이).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoSummary {
    #[serde(flatten)]
    pub meta: RepoMeta,
    pub entries: usize,
    pub context_updated_at: Option<String>,
}

/// 메모 한 벌에 대한 쓰기. 연동 클라이언트는 이것을 그대로 호스트에 올린다(`Up::Event`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "kebab-case")]
pub enum Op {
    /// 새 항목(쓴 쪽이 id를 정한다 — 호스트도 같은 id로 만든다). 같은 id가 있으면 덮는다.
    Add { id: String, title: String, summary: String, #[serde(default)] body: String },
    /// 준 필드만 바꾼다.
    Edit {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        summary: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        body: Option<String>,
    },
    Delete { id: String },
    ContextSet { text: String },
    ContextAppend { text: String },
    /// 바꾸지 않고 "이 저장소 메모를 보내 달라"만(클라이언트 사본에 없는 저장소를 처음 볼 때).
    Want,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    pub key: String,
    pub name: String,
    pub kind: String,
    #[serde(default)]
    pub by: String,
    /// 쓴 시각(RFC3339). 호스트도 이 값을 쓴다.
    #[serde(default)]
    pub at: String,
    #[serde(flatten)]
    pub op: Op,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MemoError {
    /// 키가 비었거나 너무 길다.
    BadKey,
    /// 항목 id가 파일 이름으로 안전하지 않다.
    BadId,
    NotFound,
    /// 길이·개수 상한, 빈 제목 등.
    Invalid(String),
    Io(String),
}

impl MemoError {
    /// 화면·CLI가 보는 오류 코드.
    pub fn code(&self) -> &'static str {
        match self {
            MemoError::BadKey => "repo-memo-bad-key",
            MemoError::BadId => "repo-memo-bad-id",
            MemoError::NotFound => "repo-memo-not-found",
            MemoError::Invalid(_) => "repo-memo-invalid",
            MemoError::Io(_) => "repo-memo-io",
        }
    }
}

impl std::fmt::Display for MemoError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            MemoError::BadKey => write!(f, "{}: invalid repository key", self.code()),
            MemoError::BadId => write!(f, "{}: invalid entry id", self.code()),
            MemoError::NotFound => write!(f, "{}: no such entry", self.code()),
            MemoError::Invalid(why) => write!(f, "{}: {why}", self.code()),
            MemoError::Io(e) => write!(f, "{}: {e}", self.code()),
        }
    }
}

fn io(e: std::io::Error) -> MemoError {
    MemoError::Io(e.to_string())
}

/// 저장소 키의 폴더 이름(sha256 앞 16자).
pub fn key_hash(key: &str) -> String {
    let digest = Sha256::digest(key.as_bytes());
    digest.iter().take(8).map(|b| format!("{b:02x}")).collect()
}

/// 항목 id로 받을 수 있는 것: 영숫자·`-`·`_`, 1~64자(`context`는 컨텍스트 메모 이름이라 안 된다).
pub fn valid_id(id: &str) -> bool {
    (1..=64).contains(&id.len()) && id != CONTEXT_ID && id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
}

pub fn new_id() -> String {
    format!("m-{}", &uuid::Uuid::new_v4().simple().to_string()[..8])
}

pub fn now_rfc3339() -> String {
    chrono::Local::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, false)
}

/// 정렬용 시각(읽을 수 없으면 0).
fn ts(text: &str) -> i64 {
    chrono::DateTime::parse_from_rfc3339(text.trim()).map(|d| d.timestamp()).unwrap_or(0)
}

/// 한 줄 필드(제목·요약·작성자): 줄바꿈은 공백으로, 앞뒤 공백은 뗀다.
fn one_line(text: &str) -> String {
    text.split(['\r', '\n']).map(str::trim).filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" ")
}

fn check_len(what: &str, text: &str, max: usize) -> Result<(), MemoError> {
    if text.chars().count() > max {
        return Err(MemoError::Invalid(format!("{what} is longer than {max} characters")));
    }
    Ok(())
}

fn check_body(what: &str, text: &str) -> Result<(), MemoError> {
    if text.len() > MAX_BODY {
        return Err(MemoError::Invalid(format!("{what} is larger than {} KB", MAX_BODY / 1024)));
    }
    Ok(())
}

// ── frontmatter ─────────────────────────────────────────────────────

/// `---` 헤더의 `key: value`들과 본문. 헤더가 없거나 닫히지 않으면 전체가 본문.
fn parse_frontmatter(text: &str) -> (Vec<(String, String)>, String) {
    let whole = || (Vec::new(), text.to_string());
    let mut lines = text.split_inclusive('\n');
    match lines.next() {
        Some(first) if first.trim_end_matches(['\r', '\n']) == "---" => {}
        _ => return whole(),
    }
    let mut fields = Vec::new();
    let mut consumed = text.split_inclusive('\n').next().map(str::len).unwrap_or(0);
    for line in lines {
        consumed += line.len();
        let bare = line.trim_end_matches(['\r', '\n']);
        if bare == "---" {
            return (fields, text[consumed..].to_string());
        }
        if let Some((k, v)) = bare.split_once(':') {
            fields.push((k.trim().to_string(), v.trim().to_string()));
        }
    }
    whole()
}

fn field<'a>(fields: &'a [(String, String)], key: &str) -> &'a str {
    fields.iter().find(|(k, _)| k == key).map(|(_, v)| v.as_str()).unwrap_or("")
}

fn format_frontmatter(fields: &[(&str, &str)], body: &str) -> String {
    let mut out = String::from("---\n");
    for (k, v) in fields {
        out.push_str(&format!("{k}: {}\n", one_line(v)));
    }
    out.push_str("---\n");
    out.push_str(body);
    out
}

fn entry_text(e: &Entry) -> String {
    format_frontmatter(
        &[("title", &e.title), ("summary", &e.summary), ("updatedAt", &e.updated_at), ("updatedBy", &e.updated_by)],
        &e.body,
    )
}

fn context_text(c: &Context) -> String {
    format_frontmatter(&[("updatedAt", &c.updated_at), ("updatedBy", &c.updated_by)], &c.text)
}

fn parse_entry(id: &str, text: &str) -> Entry {
    let (fields, body) = parse_frontmatter(text);
    Entry {
        id: id.to_string(),
        title: field(&fields, "title").to_string(),
        summary: field(&fields, "summary").to_string(),
        updated_at: field(&fields, "updatedAt").to_string(),
        updated_by: field(&fields, "updatedBy").to_string(),
        body,
    }
}

fn parse_context(text: &str) -> Context {
    let (fields, body) = parse_frontmatter(text);
    Context { text: body, updated_at: field(&fields, "updatedAt").to_string(), updated_by: field(&fields, "updatedBy").to_string() }
}

// ── 저장 ────────────────────────────────────────────────────────────

pub struct Store {
    root: PathBuf,
}

impl Store {
    pub fn new(root: PathBuf) -> Self {
        Self { root }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    fn dir(&self, key: &str) -> PathBuf {
        self.root.join(key_hash(key))
    }

    fn read_meta(dir: &Path) -> Option<RepoMeta> {
        serde_json::from_slice(&std::fs::read(dir.join(META_FILE)).ok()?).ok()
    }

    fn entry_ids(dir: &Path) -> Vec<String> {
        let mut ids: Vec<String> = std::fs::read_dir(dir.join(ENTRIES_DIR))
            .map(|rd| {
                rd.flatten()
                    .filter_map(|e| e.file_name().to_str()?.strip_suffix(".md").map(str::to_string))
                    .filter(|id| valid_id(id))
                    .collect()
            })
            .unwrap_or_default();
        ids.sort();
        ids
    }

    /// 메모가 있는 저장소들(이름 순).
    pub fn list(&self) -> Vec<RepoSummary> {
        let mut out: Vec<RepoSummary> = std::fs::read_dir(&self.root)
            .map(|rd| rd.flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect::<Vec<_>>())
            .unwrap_or_default()
            .into_iter()
            .filter_map(|dir| {
                let meta = Self::read_meta(&dir)?;
                let context_updated_at = std::fs::read_to_string(dir.join(CONTEXT_FILE)).ok().map(|t| parse_context(&t).updated_at);
                Some(RepoSummary { entries: Self::entry_ids(&dir).len(), context_updated_at, meta })
            })
            .collect();
        out.sort_by(|a, b| a.meta.name.to_lowercase().cmp(&b.meta.name.to_lowercase()).then(a.meta.key.cmp(&b.meta.key)));
        out
    }

    /// 저장소 하나의 메모. 그 저장소에 쓴 적이 없으면 None.
    pub fn read(&self, key: &str) -> Option<RepoMemo> {
        let dir = self.dir(key);
        let meta = Self::read_meta(&dir).filter(|m| m.key == key)?;
        let context = std::fs::read_to_string(dir.join(CONTEXT_FILE)).ok().map(|t| parse_context(&t));
        let mut entries: Vec<Entry> = Self::entry_ids(&dir)
            .into_iter()
            .filter_map(|id| std::fs::read_to_string(dir.join(ENTRIES_DIR).join(format!("{id}.md"))).ok().map(|t| parse_entry(&id, &t)))
            .collect();
        entries.sort_by(|a, b| ts(&b.updated_at).cmp(&ts(&a.updated_at)).then(a.id.cmp(&b.id)));
        Some(RepoMemo { meta, context, entries })
    }

    /// 쓰기 하나를 반영한다. 바뀐 것의 id(컨텍스트면 `context`, `Want`면 빈 문자열).
    pub fn apply(&self, change: &Change) -> Result<String, MemoError> {
        if change.key.trim().is_empty() || change.key.len() > MAX_KEY || change.key.chars().any(char::is_control) {
            return Err(MemoError::BadKey);
        }
        if matches!(change.op, Op::Want) {
            return Ok(String::new());
        }
        let dir = self.dir(&change.key);
        let at = if change.at.trim().is_empty() { now_rfc3339() } else { one_line(&change.at) };
        let by = one_line(&change.by);
        let entry_path = |id: &str| dir.join(ENTRIES_DIR).join(format!("{id}.md"));
        let read_entry = |id: &str| std::fs::read_to_string(entry_path(id)).ok().map(|t| parse_entry(id, &t));
        let id = match &change.op {
            Op::Add { id, title, summary, body } => {
                if !valid_id(id) {
                    return Err(MemoError::BadId);
                }
                let (title, summary) = (one_line(title), one_line(summary));
                if title.is_empty() {
                    return Err(MemoError::Invalid("an entry needs a title".into()));
                }
                check_len("title", &title, MAX_TITLE)?;
                check_len("summary", &summary, MAX_SUMMARY)?;
                check_body("body", body)?;
                let existing = read_entry(id);
                if existing.is_none() && Self::entry_ids(&dir).len() >= MAX_ENTRIES {
                    return Err(MemoError::Invalid(format!("a repository holds at most {MAX_ENTRIES} entries")));
                }
                self.write_meta(&dir, change)?;
                self.keep_history(&dir, id, &entry_path(id));
                let entry = Entry { id: id.clone(), title, summary, updated_at: at, updated_by: by, body: body.clone() };
                write_atomic(&entry_path(id), entry_text(&entry).as_bytes()).map_err(io)?;
                id.clone()
            }
            Op::Edit { id, title, summary, body } => {
                if !valid_id(id) {
                    return Err(MemoError::BadId);
                }
                let mut entry = read_entry(id).ok_or(MemoError::NotFound)?;
                if let Some(t) = title {
                    entry.title = one_line(t);
                    if entry.title.is_empty() {
                        return Err(MemoError::Invalid("an entry needs a title".into()));
                    }
                    check_len("title", &entry.title, MAX_TITLE)?;
                }
                if let Some(s) = summary {
                    entry.summary = one_line(s);
                    check_len("summary", &entry.summary, MAX_SUMMARY)?;
                }
                if let Some(b) = body {
                    check_body("body", b)?;
                    entry.body = b.clone();
                }
                entry.updated_at = at;
                entry.updated_by = by;
                self.write_meta(&dir, change)?;
                self.keep_history(&dir, id, &entry_path(id));
                write_atomic(&entry_path(id), entry_text(&entry).as_bytes()).map_err(io)?;
                id.clone()
            }
            Op::Delete { id } => {
                if !valid_id(id) {
                    return Err(MemoError::BadId);
                }
                let path = entry_path(id);
                if !path.is_file() {
                    return Err(MemoError::NotFound);
                }
                self.keep_history(&dir, id, &path);
                std::fs::remove_file(&path).map_err(io)?;
                id.clone()
            }
            Op::ContextSet { text } | Op::ContextAppend { text } => {
                let path = dir.join(CONTEXT_FILE);
                let old = std::fs::read_to_string(&path).ok().map(|t| parse_context(&t).text).unwrap_or_default();
                let text = match &change.op {
                    Op::ContextAppend { .. } if !old.trim().is_empty() => format!("{}\n\n{}", old.trim_end(), text.trim_matches('\n')),
                    _ => text.clone(),
                };
                check_body("context memo", &text)?;
                self.write_meta(&dir, change)?;
                self.keep_history(&dir, CONTEXT_ID, &path);
                let context = Context { text, updated_at: at, updated_by: by };
                write_atomic(&path, context_text(&context).as_bytes()).map_err(io)?;
                CONTEXT_ID.to_string()
            }
            Op::Want => unreachable!(),
        };
        Ok(id)
    }

    fn write_meta(&self, dir: &Path, change: &Change) -> Result<(), MemoError> {
        let name = one_line(&change.name);
        let old = Self::read_meta(dir);
        let meta = RepoMeta {
            key: change.key.clone(),
            name: if name.is_empty() { old.as_ref().map(|m| m.name.clone()).unwrap_or_else(|| change.key.clone()) } else { name },
            kind: if change.kind.is_empty() { old.map(|m| m.kind).unwrap_or_else(|| "remote".into()) } else { change.kind.clone() },
        };
        write_atomic(&dir.join(META_FILE), &serde_json::to_vec_pretty(&meta).unwrap_or_default()).map_err(io)
    }

    /// 덮어쓰기·지우기 전 판을 `history/<id>/`에 남기고 오래된 것은 버린다(최선 노력).
    fn keep_history(&self, dir: &Path, id: &str, path: &Path) {
        let Ok(old) = std::fs::read(path) else { return };
        let hist = dir.join(HISTORY_DIR).join(id);
        let name = format!("{}-{}.md", chrono::Utc::now().format("%Y%m%dT%H%M%S%3fZ"), &uuid::Uuid::new_v4().simple().to_string()[..6]);
        if write_atomic(&hist.join(name), &old).is_err() {
            return;
        }
        let mut files: Vec<PathBuf> = std::fs::read_dir(&hist).map(|rd| rd.flatten().map(|e| e.path()).collect()).unwrap_or_default();
        files.retain(|p| p.extension().is_some_and(|e| e == "md"));
        files.sort();
        for p in files.iter().take(files.len().saturating_sub(HISTORY_KEEP)) {
            let _ = std::fs::remove_file(p);
        }
    }

    /// 주어진 키들의 메모(있는 것만).
    pub fn export(&self, keys: &BTreeSet<String>) -> Vec<RepoMemo> {
        keys.iter().filter_map(|k| self.read(k)).collect()
    }

    /// 저장된 키 전부.
    pub fn keys(&self) -> Vec<String> {
        self.list().into_iter().map(|s| s.meta.key).collect()
    }

    /// 사본을 받은 것으로 통째로 바꾼다(연동 클라이언트). 바뀐 파일만 쓰고, 받은 것에 없는 저장소·항목은 지운다.
    pub fn replace_all(&self, memos: &[RepoMemo]) {
        let _ = std::fs::create_dir_all(&self.root);
        let keep: BTreeSet<String> = memos.iter().map(|m| key_hash(&m.meta.key)).collect();
        for dir in std::fs::read_dir(&self.root).map(|rd| rd.flatten().map(|e| e.path()).collect::<Vec<_>>()).unwrap_or_default() {
            let name = dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            if dir.is_dir() && !keep.contains(&name) {
                let _ = std::fs::remove_dir_all(&dir);
            }
        }
        let write_if_changed = |path: &Path, bytes: &[u8]| {
            if std::fs::read(path).ok().as_deref() != Some(bytes) {
                let _ = write_atomic(path, bytes);
            }
        };
        for memo in memos {
            if memo.meta.key.is_empty() || memo.meta.key.len() > MAX_KEY {
                continue;
            }
            let dir = self.dir(&memo.meta.key);
            write_if_changed(&dir.join(META_FILE), &serde_json::to_vec_pretty(&memo.meta).unwrap_or_default());
            match &memo.context {
                Some(c) => write_if_changed(&dir.join(CONTEXT_FILE), context_text(c).as_bytes()),
                None => {
                    let _ = std::fs::remove_file(dir.join(CONTEXT_FILE));
                }
            }
            let ids: BTreeSet<&str> = memo.entries.iter().filter(|e| valid_id(&e.id)).map(|e| e.id.as_str()).collect();
            for old in Self::entry_ids(&dir) {
                if !ids.contains(old.as_str()) {
                    let _ = std::fs::remove_file(dir.join(ENTRIES_DIR).join(format!("{old}.md")));
                }
            }
            for e in memo.entries.iter().filter(|e| valid_id(&e.id)) {
                write_if_changed(&dir.join(ENTRIES_DIR).join(format!("{}.md", e.id)), entry_text(e).as_bytes());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn change(key: &str, op: Op) -> Change {
        Change { key: key.into(), name: "acme/app".into(), kind: "remote".into(), by: "Ada@mac".into(), at: String::new(), op }
    }

    fn add(id: &str, title: &str) -> Op {
        Op::Add { id: id.into(), title: title.into(), summary: format!("{title} summary"), body: format!("body of {title}\n") }
    }

    #[test]
    fn add_edit_delete_round_trip_through_human_readable_files() {
        let tmp = tempfile::tempdir().unwrap();
        let store = Store::new(tmp.path().to_path_buf());
        let key = "github.com/acme/app";
        assert_eq!(store.read(key), None);
        assert_eq!(store.apply(&change(key, add("m-1", "Build needs\nNode 22"))).unwrap(), "m-1");
        let dir = tmp.path().join(key_hash(key));
        let text = std::fs::read_to_string(dir.join("entries/m-1.md")).unwrap();
        assert!(text.starts_with("---\ntitle: Build needs Node 22\nsummary: Build needs Node 22 summary\n"), "{text}");
        assert!(text.contains("updatedBy: Ada@mac\n---\nbody of Build needs\nNode 22\n"), "{text}");

        // 사람이 에디터로 고친 파일도 그대로 읽힌다(알 수 없는 키·CRLF·본문 속 `---`).
        std::fs::write(dir.join("entries/m-2.md"), "---\r\ntitle: Hand written\r\nextra: x\r\nupdatedAt: 2020-01-01T00:00:00+09:00\r\n---\r\nline\n---\nafter\n").unwrap();
        let memo = store.read(key).unwrap();
        assert_eq!(memo.meta, RepoMeta { key: key.into(), name: "acme/app".into(), kind: "remote".into() });
        assert_eq!(memo.entries.iter().map(|e| e.id.as_str()).collect::<Vec<_>>(), vec!["m-1", "m-2"], "최근 고친 것부터");
        assert_eq!(memo.entries[1].title, "Hand written");
        assert_eq!(memo.entries[1].body, "line\n---\nafter\n");

        store.apply(&change(key, Op::Edit { id: "m-2".into(), title: None, summary: Some("now summarized".into()), body: None })).unwrap();
        let memo = store.read(key).unwrap();
        let m2 = memo.entries.iter().find(|e| e.id == "m-2").unwrap();
        assert_eq!((m2.title.as_str(), m2.summary.as_str()), ("Hand written", "now summarized"));
        assert_eq!(m2.body, "line\n---\nafter\n", "준 필드만 바꾼다");
        assert_eq!(m2.updated_by, "Ada@mac");

        assert_eq!(store.apply(&change(key, Op::Delete { id: "m-1".into() })).unwrap(), "m-1");
        assert_eq!(store.apply(&change(key, Op::Delete { id: "m-1".into() })), Err(MemoError::NotFound));
        assert_eq!(store.apply(&change(key, Op::Edit { id: "nope".into(), title: None, summary: None, body: None })), Err(MemoError::NotFound));
        assert_eq!(store.read(key).unwrap().entries.len(), 1);
        // 지운 판은 이력에 남는다.
        assert_eq!(std::fs::read_dir(dir.join("history/m-1")).unwrap().count(), 1);
    }

    #[test]
    fn context_set_append_and_history_keeps_recent() {
        let tmp = tempfile::tempdir().unwrap();
        let store = Store::new(tmp.path().to_path_buf());
        let key = "local:m1:/w/notes";
        store.apply(&change(key, Op::ContextSet { text: "step 1 done".into() })).unwrap();
        store.apply(&change(key, Op::ContextAppend { text: "\nstep 2 next\n".into() })).unwrap();
        let memo = store.read(key).unwrap();
        assert_eq!(memo.context.as_ref().unwrap().text, "step 1 done\n\nstep 2 next");
        assert!(memo.entries.is_empty());
        for n in 0..HISTORY_KEEP + 3 {
            store.apply(&change(key, Op::ContextSet { text: format!("v{n}") })).unwrap();
        }
        let hist = tmp.path().join(key_hash(key)).join("history/context");
        assert_eq!(std::fs::read_dir(&hist).unwrap().count(), HISTORY_KEEP, "최근 판만 남긴다");
        let list = store.list();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].entries, 0);
        assert!(list[0].context_updated_at.is_some());
    }

    #[test]
    fn rejects_bad_ids_keys_and_limits() {
        let tmp = tempfile::tempdir().unwrap();
        let store = Store::new(tmp.path().to_path_buf());
        let key = "github.com/acme/app";
        for id in ["../x", "a/b", "", "context", "a.b"] {
            assert_eq!(store.apply(&change(key, add(id, "t"))), Err(MemoError::BadId), "{id}");
        }
        assert_eq!(store.apply(&change("", add("m-1", "t"))), Err(MemoError::BadKey));
        assert!(matches!(store.apply(&change(key, add("m-1", " \n "))), Err(MemoError::Invalid(_))));
        assert!(matches!(store.apply(&change(key, add("m-1", &"x".repeat(MAX_TITLE + 1)))), Err(MemoError::Invalid(_))));
        let big = Op::ContextSet { text: "x".repeat(MAX_BODY + 1) };
        assert!(matches!(store.apply(&change(key, big)), Err(MemoError::Invalid(_))));
        assert_eq!(store.apply(&change(key, Op::Want)).unwrap(), "");
        assert_eq!(store.read(key), None, "아무것도 쓰지 않았다");
    }

    #[test]
    fn replace_all_mirrors_the_snapshot() {
        let tmp = tempfile::tempdir().unwrap();
        let host = Store::new(tmp.path().join("host"));
        let copy = Store::new(tmp.path().join("copy"));
        host.apply(&change("github.com/acme/app", add("m-1", "one"))).unwrap();
        host.apply(&change("github.com/acme/app", Op::ContextSet { text: "ctx".into() })).unwrap();
        host.apply(&change("github.com/acme/other", add("m-9", "nine"))).unwrap();
        copy.replace_all(&host.export(&host.keys().into_iter().collect()));
        assert_eq!(copy.read("github.com/acme/app"), host.read("github.com/acme/app"));
        assert_eq!(copy.list().len(), 2);

        host.apply(&change("github.com/acme/app", Op::Delete { id: "m-1".into() })).unwrap();
        host.apply(&change("github.com/acme/app", Op::ContextSet { text: "ctx2".into() })).unwrap();
        let only: BTreeSet<String> = ["github.com/acme/app".to_string()].into();
        copy.replace_all(&host.export(&only));
        assert_eq!(copy.read("github.com/acme/app"), host.read("github.com/acme/app"));
        assert_eq!(copy.read("github.com/acme/other"), None, "받은 것에 없는 저장소는 지운다");
    }

    #[test]
    fn change_json_shape() {
        let c = change("k", Op::Edit { id: "m-1".into(), title: Some("t".into()), summary: None, body: None });
        let v = serde_json::to_value(&c).unwrap();
        assert_eq!(v, serde_json::json!({ "key": "k", "name": "acme/app", "kind": "remote", "by": "Ada@mac", "at": "", "op": "edit", "id": "m-1", "title": "t" }));
        assert_eq!(serde_json::from_value::<Change>(v).unwrap(), c);
        let want: Change = serde_json::from_value(serde_json::json!({ "key": "k", "name": "", "kind": "", "op": "want" })).unwrap();
        assert_eq!(want.op, Op::Want);
    }
}
