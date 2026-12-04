// src-tauri/src/repo_memo/cli.rs
//
// `agent-office memo` 오프라인 서브커맨드(`office-memo` shim). 앱이 떠 있지 않아도 파일만으로 읽고 쓴다
// (호스트·연동 없음: 정본, 연동 클라이언트: 호스트 사본 + 올릴 쓰기 — `mod.rs`).
// 종료 코드: 0 성공, 1 실패(기능 꺼짐·저장소 아님·없는 항목 등, 오류 코드를 앞에 찍는다), 2 사용법 오류.
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use serde_json::{json, Value};

use super::store::{self, Change, Op, RepoMemo};
use crate::link::repos::RepoId;

const USAGE: &str = "usage: office-memo list [--json]
       office-memo show <id>|context [--json]
       office-memo add --title <title> --summary <summary> [<body...>|-]
       office-memo edit <id> [--title <title>] [--summary <summary>] [<body...>|-]
       office-memo delete <id>
       office-memo context [--json]
       office-memo context set|append <text...>|-
       office-memo repos [--json]
Reads and writes the memo shared by every machine and character working in the same git repository:
entries (one fact each: title, one-line summary, body) and one context memo (current situation, handoff).
--repo <key|name> picks another repository (default: the git repository of the current folder; see `repos`).
Write an entry when the user asks you to remember something, or when you learn a fact the code and git
history cannot tell (environment, conventions, pitfalls). If an entry already covers it, `edit` that one
instead of adding. `-` reads the text from stdin.
";

const EXIT_FAIL: i32 = 1;
const EXIT_USAGE: i32 = 2;

pub struct MemoEnv {
    pub app_data: Option<PathBuf>,
    pub agent_id: Option<String>,
    pub in_session: bool,
    pub cwd: PathBuf,
}

impl MemoEnv {
    pub(crate) fn from_process() -> Self {
        let peer = crate::peer::cli::PeerEnv::from_process();
        Self { app_data: peer.app_data, agent_id: peer.agent_id, in_session: peer.in_session, cwd: std::env::current_dir().unwrap_or_default() }
    }
}

pub fn shim_path() -> PathBuf {
    crate::work_inbox_cli::office_shim_path("office-memo")
}

pub fn run(args: Vec<String>) -> i32 {
    run_with(&args, &MemoEnv::from_process(), &mut std::io::stdin(), &mut std::io::stdout(), &mut std::io::stderr())
}

#[derive(Default)]
struct Opts {
    json: bool,
    repo: Option<String>,
    title: Option<String>,
    summary: Option<String>,
    positional: Vec<String>,
}

fn parse(args: &[String]) -> Result<Opts, String> {
    let mut o = Opts::default();
    let mut it = args.iter();
    while let Some(a) = it.next() {
        let mut value = |name: &str| it.next().cloned().ok_or_else(|| format!("{name} needs a value"));
        match a.as_str() {
            "--json" => o.json = true,
            "--repo" => o.repo = Some(value("--repo")?),
            "--title" => o.title = Some(value("--title")?),
            "--summary" => o.summary = Some(value("--summary")?),
            "--" => o.positional.extend(it.by_ref().cloned()),
            f if f.starts_with("--") => return Err(format!("unknown option {f}")),
            _ => o.positional.push(a.clone()),
        }
    }
    Ok(o)
}

fn usage(err: &mut dyn Write, why: &str) -> i32 {
    let _ = writeln!(err, "office-memo: {why}\n{USAGE}");
    EXIT_USAGE
}

fn fail(err: &mut dyn Write, why: &str) -> i32 {
    let _ = writeln!(err, "office-memo: {why}");
    EXIT_FAIL
}

/// 본문 인자. `-` 하나면 stdin. CRLF는 LF로. 아무것도 없으면 None.
fn text_arg(rest: &[String], stdin: &mut dyn Read) -> Result<Option<String>, String> {
    if rest.is_empty() {
        return Ok(None);
    }
    let text = if rest.len() == 1 && rest[0] == "-" {
        let mut bytes = Vec::new();
        stdin.take((store::MAX_BODY + 1) as u64).read_to_end(&mut bytes).map_err(|e| format!("failed to read stdin: {e}"))?;
        String::from_utf8(bytes).map_err(|_| "stdin is not UTF-8".to_string())?
    } else {
        rest.join(" ")
    };
    Ok(Some(text.replace("\r\n", "\n")))
}

pub fn run_with(args: &[String], env: &MemoEnv, stdin: &mut dyn Read, out: &mut dyn Write, err: &mut dyn Write) -> i32 {
    let Some(cmd) = args.first().map(String::as_str) else {
        let _ = write!(err, "{USAGE}");
        return EXIT_USAGE;
    };
    if matches!(cmd, "-h" | "--help" | "help") || args.iter().any(|a| a == "--help" || a == "-h") {
        let _ = write!(out, "{USAGE}");
        return 0;
    }
    if !matches!(cmd, "list" | "show" | "add" | "edit" | "delete" | "context" | "repos") {
        return usage(err, &format!("unknown command {cmd:?}"));
    }
    let o = match parse(&args[1..]) {
        Ok(o) => o,
        Err(e) => return usage(err, &e),
    };
    let Some(data) = env.app_data.as_deref() else {
        return fail(err, "Agent Office data folder not found (AGENT_OFFICE_APP_DATA is not set)");
    };
    if !super::enabled(data) {
        return fail(err, &format!("{}: repository memo is turned off on this machine (a person turns it on in Settings)", super::MEMO_OFF));
    }
    let current = || super::repo_of_dir(data, &env.cwd);
    if cmd == "repos" {
        return repos(data, &current(), &o, out);
    }
    let repo = match &o.repo {
        Some(q) => match super::resolve_repo(data, q) {
            Ok(r) => r,
            Err((code, why)) => return fail(err, &format!("{code}: {why}")),
        },
        None => current(),
    };
    if repo.kind == "none" {
        return fail(err, &format!("{}: {} is not inside a git repository, so it has no repository memo (use --repo <key|name>)", super::NO_REPO, env.cwd.display()));
    }
    let pos = o.positional.as_slice();
    let reading = matches!(cmd, "list" | "show") || (cmd == "context" && pos.is_empty());
    if reading {
        let memo = super::read(data, &repo);
        if let super::Backend::Client { online: false, .. } = super::backend(data) {
            let _ = writeln!(err, "office-memo: not connected to the host; showing this machine's last copy");
        }
        return match cmd {
            "list" => list(&repo, memo.as_ref(), &o, out),
            "show" => match pos {
                [id] => show(&repo, memo.as_ref(), id, &o, out, err),
                _ => usage(err, "show takes one entry id or `context`"),
            },
            _ => show(&repo, memo.as_ref(), store::CONTEXT_ID, &o, out, err),
        };
    }
    let op = match cmd {
        "add" => {
            let (Some(title), Some(summary)) = (o.title.clone(), o.summary.clone()) else {
                return usage(err, "add needs --title and --summary");
            };
            let body = match text_arg(pos, stdin) {
                Ok(b) => b.unwrap_or_default(),
                Err(e) => return fail(err, &e),
            };
            Op::Add { id: store::new_id(), title, summary, body }
        }
        "edit" => {
            let [id, rest @ ..] = pos else { return usage(err, "edit takes an entry id") };
            let body = match text_arg(rest, stdin) {
                Ok(b) => b,
                Err(e) => return fail(err, &e),
            };
            if o.title.is_none() && o.summary.is_none() && body.is_none() {
                return usage(err, "edit needs --title, --summary or a new body");
            }
            Op::Edit { id: id.clone(), title: o.title.clone(), summary: o.summary.clone(), body }
        }
        "delete" => match pos {
            [id] => Op::Delete { id: id.clone() },
            _ => return usage(err, "delete takes one entry id"),
        },
        _ => {
            let [verb, rest @ ..] = pos else { unreachable!() };
            let text = match text_arg(rest, stdin) {
                Ok(Some(t)) => t,
                Ok(None) => return usage(err, &format!("context {verb} needs text (or - for stdin)")),
                Err(e) => return fail(err, &e),
            };
            match verb.as_str() {
                "set" => Op::ContextSet { text },
                "append" => Op::ContextAppend { text },
                _ => return usage(err, "context takes set or append"),
            }
        }
    };
    let verb = match &op {
        Op::Add { .. } => "added",
        Op::Edit { .. } => "updated",
        Op::Delete { .. } => "deleted",
        _ => "saved",
    };
    let by = super::author(data, env.agent_id.as_deref(), env.in_session);
    let change = Change { key: repo.key.clone(), name: repo.name.clone(), kind: repo.kind.into(), by, at: String::new(), op };
    match super::write(data, change) {
        Ok(w) => {
            let what = if w.id == store::CONTEXT_ID { "context memo".to_string() } else { w.id.clone() };
            let _ = writeln!(out, "{verb} {what} in {}", repo.name);
            if w.queued && w.online {
                let _ = writeln!(out, "Sent to the host; other machines get it within a few seconds.");
            } else if w.queued {
                let _ = writeln!(out, "Not connected to the host: saved in this machine's copy and queued; it reaches the host when the link reconnects.");
            }
            0
        }
        Err(e) => fail(err, &e.to_string()),
    }
}

fn entry_head(e: &store::Entry) -> Value {
    json!({ "id": e.id, "title": e.title, "summary": e.summary, "updatedAt": e.updated_at, "updatedBy": e.updated_by })
}

fn list(repo: &RepoId, memo: Option<&RepoMemo>, o: &Opts, out: &mut dyn Write) -> i32 {
    let entries = memo.map(|m| m.entries.as_slice()).unwrap_or_default();
    let context = memo.and_then(|m| m.context.as_ref());
    if o.json {
        let v = json!({
            "key": repo.key, "name": repo.name, "kind": repo.kind,
            "context": context.map(|c| json!({ "updatedAt": c.updated_at, "updatedBy": c.updated_by })),
            "entries": entries.iter().map(entry_head).collect::<Vec<_>>(),
        });
        let _ = writeln!(out, "{v}");
        return 0;
    }
    let _ = writeln!(out, "{} ({})", repo.name, repo.key);
    match context {
        Some(c) => {
            let _ = writeln!(out, "context memo: updated {} by {} (show context)", c.updated_at, c.updated_by);
        }
        None => {
            let _ = writeln!(out, "context memo: none");
        }
    }
    if entries.is_empty() {
        let _ = writeln!(out, "no entries yet");
    }
    for e in entries {
        let summary = if e.summary.is_empty() { String::new() } else { format!(" — {}", e.summary) };
        let _ = writeln!(out, "{}  {}{summary}  ({} {})", e.id, e.title, e.updated_at, e.updated_by);
    }
    0
}

fn show(repo: &RepoId, memo: Option<&RepoMemo>, id: &str, o: &Opts, out: &mut dyn Write, err: &mut dyn Write) -> i32 {
    if id == store::CONTEXT_ID {
        let context = memo.and_then(|m| m.context.as_ref());
        if o.json {
            let _ = writeln!(out, "{}", json!({ "key": repo.key, "context": context }));
            return 0;
        }
        match context {
            Some(c) => {
                let _ = writeln!(out, "# Context memo · {}\nupdated {} by {}\n\n{}", repo.name, c.updated_at, c.updated_by, c.text.trim_end());
            }
            None => {
                let _ = writeln!(out, "{} has no context memo yet (office-memo context set <text>)", repo.name);
            }
        }
        return 0;
    }
    let Some(e) = memo.and_then(|m| m.entries.iter().find(|e| e.id == id)) else {
        return fail(err, &format!("{}: {} has no entry {id:?} (see `office-memo list`)", store::MemoError::NotFound.code(), repo.name));
    };
    if o.json {
        let mut v = entry_head(e);
        v["body"] = json!(e.body);
        v["key"] = json!(repo.key);
        let _ = writeln!(out, "{v}");
        return 0;
    }
    let _ = writeln!(out, "# {}\n{}\n{} · updated {} by {}\n\n{}", e.title, e.summary, e.id, e.updated_at, e.updated_by, e.body.trim_end());
    0
}

fn repos(data: &Path, current: &RepoId, o: &Opts, out: &mut dyn Write) -> i32 {
    let list = super::list_repos(data);
    if o.json {
        let v: Vec<Value> = list
            .iter()
            .map(|s| {
                let mut v = serde_json::to_value(s).unwrap_or_default();
                v["current"] = json!(s.meta.key == current.key);
                v
            })
            .collect();
        let _ = writeln!(out, "{}", json!({ "current": if current.kind == "none" { Value::Null } else { json!(current.key) }, "repos": v }));
        return 0;
    }
    if current.kind == "none" {
        let _ = writeln!(out, "this folder is not in a git repository");
    } else if !list.iter().any(|s| s.meta.key == current.key) {
        let _ = writeln!(out, "* {} ({}) — empty", current.name, current.key);
    }
    if list.is_empty() {
        let _ = writeln!(out, "no repository has a memo yet");
    }
    for s in &list {
        let mark = if s.meta.key == current.key { "*" } else { "-" };
        let context = if s.context_updated_at.is_some() { ", context memo" } else { "" };
        let count = if s.entries == 1 { "1 entry".to_string() } else { format!("{} entries", s.entries) };
        let _ = writeln!(out, "{mark} {} ({}) — {count}{context}", s.meta.name, s.meta.key);
    }
    0
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 원격이 있는 git 저장소 하나(시험용).
    fn repo_dir(remote: Option<&str>) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let git = |args: &[&str]| {
            let ok = std::process::Command::new("git").args(args).current_dir(dir.path()).output().unwrap().status.success();
            assert!(ok, "git {args:?}");
        };
        git(&["init", "-q"]);
        if let Some(url) = remote {
            git(&["remote", "add", "origin", url]);
        }
        dir
    }

    fn call(args: &[&str], env: &MemoEnv, stdin: &str) -> (i32, String, String) {
        let (mut out, mut err) = (Vec::new(), Vec::new());
        let args: Vec<String> = args.iter().map(|s| s.to_string()).collect();
        let code = run_with(&args, env, &mut stdin.as_bytes(), &mut out, &mut err);
        (code, String::from_utf8(out).unwrap(), String::from_utf8(err).unwrap())
    }

    fn env(data: &Path, cwd: &Path) -> MemoEnv {
        MemoEnv { app_data: Some(data.to_path_buf()), agent_id: Some("a-1".into()), in_session: true, cwd: cwd.to_path_buf() }
    }

    #[test]
    fn add_list_show_edit_delete_and_context() {
        let data = tempfile::tempdir().unwrap();
        std::fs::write(data.path().join("profiles.json"), r#"{"agents":[{"id":"a-1","name":"Ada"}]}"#).unwrap();
        let repo = repo_dir(Some("git@github.com:acme/app.git"));
        let e = env(data.path(), repo.path());

        let (code, out, _) = call(&["list"], &e, "");
        assert_eq!(code, 0);
        assert!(out.starts_with("acme/app (github.com/acme/app)\ncontext memo: none\nno entries yet"), "{out}");

        let (code, out, err) = call(&["add", "--title", "Tests need Docker", "--summary", "run colima first", "-"], &e, "colima start\r\n");
        assert_eq!(code, 0, "{err}");
        assert!(out.starts_with("added m-") && out.contains(" in acme/app"), "{out}");
        let id = out.split_whitespace().nth(1).unwrap().to_string();

        let (_, out, _) = call(&["list"], &e, "");
        assert!(out.contains(&format!("{id}  Tests need Docker — run colima first")), "{out}");
        assert!(out.contains("Ada@"), "{out}");
        let (_, out, _) = call(&["show", &id], &e, "");
        assert!(out.starts_with("# Tests need Docker\nrun colima first\n") && out.ends_with("\n\ncolima start\n"), "{out}");
        let (_, out, _) = call(&["show", &id, "--json"], &e, "");
        let v: Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["body"], json!("colima start\n"));

        assert_eq!(call(&["edit", &id, "--summary", "colima, not Docker Desktop"], &e, "").0, 0);
        let (_, out, _) = call(&["list", "--json"], &e, "");
        let v: Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["entries"][0]["summary"], json!("colima, not Docker Desktop"));
        assert!(v["entries"][0].get("body").is_none(), "목록에는 본문이 없다");

        assert_eq!(call(&["context", "set", "migrating", "the", "db"], &e, "").0, 0);
        assert_eq!(call(&["context", "append", "-"], &e, "half done").0, 0);
        let (_, out, _) = call(&["context"], &e, "");
        assert!(out.starts_with("# Context memo · acme/app\n") && out.ends_with("migrating the db\n\nhalf done\n"), "{out}");
        let (_, out, _) = call(&["show", "context"], &e, "");
        assert!(out.contains("half done"));

        let (code, _, err) = call(&["show", "m-nope"], &e, "");
        assert_eq!(code, 1);
        assert!(err.contains("repo-memo-not-found"), "{err}");
        assert_eq!(call(&["delete", &id], &e, "").0, 0);
        assert_eq!(call(&["delete", &id], &e, "").0, 1);

        // 다른 폴더(저장소 아님)에서는 --repo로 고른다.
        let plain = tempfile::tempdir().unwrap();
        let e2 = env(data.path(), plain.path());
        let (code, _, err) = call(&["list"], &e2, "");
        assert_eq!(code, 1);
        assert!(err.contains("repo-memo-no-repo"), "{err}");
        let (code, out, _) = call(&["show", "context", "--repo", "acme/app"], &e2, "");
        assert_eq!(code, 0);
        assert!(out.contains("half done"));
        let (_, out, _) = call(&["repos"], &e2, "");
        assert!(out.contains("this folder is not in a git repository") && out.contains("- acme/app (github.com/acme/app) — 0 entries, context memo"), "{out}");
    }

    #[test]
    fn local_repo_key_includes_machine_and_repos_marks_current() {
        let data = tempfile::tempdir().unwrap();
        let repo = repo_dir(None);
        let e = env(data.path(), repo.path());
        assert_eq!(call(&["add", "--title", "t", "--summary", "s"], &e, "").0, 0);
        let (_, out, _) = call(&["repos", "--json"], &e, "");
        let v: Value = serde_json::from_str(&out).unwrap();
        let key = v["current"].as_str().unwrap();
        let machine = std::fs::read_to_string(data.path().join(crate::link::MACHINE_ID_FILE)).unwrap();
        assert!(key.starts_with(&format!("local:{}:", machine.trim())), "{key}");
        assert_eq!(v["repos"][0]["kind"], json!("local"));
        assert_eq!(v["repos"][0]["current"], json!(true));
    }

    #[test]
    fn usage_errors_and_switch_off() {
        let data = tempfile::tempdir().unwrap();
        let repo = repo_dir(Some("https://github.com/acme/app"));
        let e = env(data.path(), repo.path());
        assert_eq!(call(&["--help"], &e, "").0, 0);
        assert_eq!(call(&[], &e, "").0, 2);
        assert_eq!(call(&["bogus"], &e, "").0, 2);
        assert_eq!(call(&["add", "--title", "only title"], &e, "").0, 2);
        assert_eq!(call(&["edit", "m-1"], &e, "").0, 2);
        assert_eq!(call(&["context", "set"], &e, "").0, 2);
        assert_eq!(call(&["context", "replace", "x"], &e, "").0, 2);
        assert_eq!(call(&["list", "--wat"], &e, "").0, 2);
        let none = MemoEnv { app_data: None, ..env(data.path(), repo.path()) };
        assert_eq!(call(&["list"], &none, "").0, 1);
        std::fs::write(data.path().join("settings.json"), r#"{"repoMemoEnabled":false}"#).unwrap();
        let (code, _, err) = call(&["list"], &e, "");
        assert_eq!(code, 1);
        assert!(err.contains("repo-memo-off"), "{err}");
    }

    #[test]
    fn client_mode_reads_the_copy_and_reports_queued_writes() {
        let data = tempfile::tempdir().unwrap();
        std::fs::write(data.path().join(crate::link::CONFIG_FILE), r#"{"mode":"client","hostAddress":"h"}"#).unwrap();
        let repo = repo_dir(Some("https://github.com/acme/app"));
        let e = env(data.path(), repo.path());
        let (code, out, err) = call(&["add", "--title", "t", "--summary", "s"], &e, "");
        assert_eq!(code, 0);
        assert!(out.contains("queued; it reaches the host when the link reconnects"), "{out}");
        let (_, out, err2) = call(&["list"], &e, "");
        assert!(out.contains("  t — s"), "{out}");
        assert!(err.is_empty() && err2.contains("showing this machine's last copy"), "{err2}");
        assert!(std::fs::read_dir(super::super::ops_dir(data.path())).unwrap().count() >= 1);
    }
}
