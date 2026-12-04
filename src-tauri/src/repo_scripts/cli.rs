// src-tauri/src/repo_scripts/cli.rs
//
// `agent-office script` 오프라인 서브커맨드(`office-script` shim). 에이전트가 지금 폴더 저장소의 저장소
// 스크립트를 보고 만들고 고친다. 앱이 떠 있지 않아도 파일만으로 쓴다. **켜기(활성화)와 실행은 하지 않는다** —
// 사람이 앱에서 켜야 웹·앱에서 돌릴 수 있다. 세션 안내문에는 한 줄만 싣고 작성 규칙은 `guide`가 보여 준다.
// 종료 코드: 0 성공, 1 실패(저장소 아님·없는 스크립트 등, 오류 코드를 앞에 찍는다), 2 사용법 오류.
use std::io::{Read, Write};
use std::path::PathBuf;

use serde_json::json;

const USAGE: &str = "usage: office-script list [--json]
       office-script show <id> [--json]
       office-script add --label <label> [--note <text>] [--timeout <minutes>] <script...>|-
       office-script edit <id> [--label <label>] [--note <text>] [--timeout <minutes>] [<script...>|-]
       office-script delete <id>
       office-script guide
Canned shell scripts for the git repository of the current folder, kept on this machine only. A person
runs one from the web dashboard or the app as a button on a character, and sees its output.
Every script you add or change is inactive until a person turns it on in the app; you cannot turn it
on or run it. Read `office-script guide` before writing one. `-` reads the script from stdin.
";

const GUIDE: &str = "# Writing a repository script

A repository script is a short, mechanical shell procedure for one git repository (pull, push, update
submodules, regenerate a lock file, …). A person presses its button on a character in the web dashboard
or the app; it runs without an LLM and the person reads the output. Write one only when the user asks.

## How it runs
- From the repository's top-level folder of the character that runs it, as `<login shell> -lc <script>`
  ($SHELL on macOS/Linux; PowerShell on Windows unless the character uses Git Bash).
  Interactive startup files (.zshrc, .bashrc) are not read: do not rely on aliases or functions there.
- No terminal and no input: stdin is closed, GIT_TERMINAL_PROMPT=0, GIT_EDITOR=true, PAGER=cat, TERM=dumb.
  Anything that asks a question fails or hangs until the time limit.
- Time limit: 10 minutes unless you set `--timeout <minutes>` (1-60), then the whole process group is
  killed. One script at a time per clone.
- stdout and stderr are shown together, colours removed, last 1000 lines kept. Exit code 0 shows as OK,
  anything else as failed.

## Rules
- Do one obvious job; the label is the button text: a short imperative (\"Pull\", \"Push main\").
- Non-interactive flags always: `git pull --ff-only`, `git merge --no-edit`, `npm ci`, `--yes`.
- Stop at the first error: start POSIX scripts with `set -eu` (PowerShell: `$ErrorActionPreference = 'Stop'`).
- Print what it is doing (`echo \"== fetch\"`), and end with a short state, e.g. `git status -sb`.
- Safe to run twice and safe when there is nothing to do.
- Never destroy work unless the user asked for exactly that: no `git push --force`, `git reset --hard`,
  `git clean -fd`, `rm -rf`, branch deletion or history rewrite.
- No servers, watchers or anything that does not end; no `sudo`; do not print secrets or tokens.
- Use `--note` for what a person should know before pressing it (preconditions, side effects).

## When it fails
A failed or timed-out run shows the person the output and the repository state left behind (merge or
rebase in progress, index.lock, conflicts, ahead/behind). They can ask an LLM to explain it, or hand it to
a character as a message. So keep the output telling: name each step before it runs.

## After you add or change one
It stays inactive until a person turns it on in the app (character tab menu › Repository scripts).
Changing a script, even back to how it was, turns it off again. Tell the user it is waiting for them to
review and turn it on; do not say it is ready to run.
";

const EXIT_FAIL: i32 = 1;
const EXIT_USAGE: i32 = 2;

pub fn shim_path() -> PathBuf {
    crate::work_inbox_cli::office_shim_path("office-script")
}

pub fn run(args: Vec<String>) -> i32 {
    let memo = crate::repo_memo::cli::MemoEnv::from_process();
    let env = Env { app_data: memo.app_data, agent_id: memo.agent_id, in_session: memo.in_session, cwd: memo.cwd };
    run_with(&args, &env, &mut std::io::stdin(), &mut std::io::stdout(), &mut std::io::stderr())
}

pub struct Env {
    pub app_data: Option<PathBuf>,
    pub agent_id: Option<String>,
    pub in_session: bool,
    pub cwd: PathBuf,
}

#[derive(Default)]
struct Opts {
    json: bool,
    label: Option<String>,
    note: Option<String>,
    timeout: Option<u32>,
    positional: Vec<String>,
}

fn parse(args: &[String]) -> Result<Opts, String> {
    let mut o = Opts::default();
    let mut it = args.iter();
    while let Some(a) = it.next() {
        let mut value = |name: &str| it.next().cloned().ok_or_else(|| format!("{name} needs a value"));
        match a.as_str() {
            "--json" => o.json = true,
            "--label" => o.label = Some(value("--label")?),
            "--note" => o.note = Some(value("--note")?),
            "--timeout" => {
                let v = value("--timeout")?;
                o.timeout = Some(v.parse().map_err(|_| format!("--timeout takes minutes (1-{}), not {v:?}", super::runtime::MAX_TIMEOUT_MIN))?);
            }
            "--" => o.positional.extend(it.by_ref().cloned()),
            f if f.starts_with("--") => return Err(format!("unknown option {f}")),
            _ => o.positional.push(a.clone()),
        }
    }
    Ok(o)
}

fn usage(err: &mut dyn Write, why: &str) -> i32 {
    let _ = writeln!(err, "office-script: {why}\n{USAGE}");
    EXIT_USAGE
}

fn fail(err: &mut dyn Write, why: &str) -> i32 {
    let _ = writeln!(err, "office-script: {why}");
    EXIT_FAIL
}

/// 스크립트 인자. `-` 하나면 stdin. CRLF는 LF로. 아무것도 없으면 None.
fn script_arg(rest: &[String], stdin: &mut dyn Read) -> Result<Option<String>, String> {
    if rest.is_empty() {
        return Ok(None);
    }
    let text = if rest.len() == 1 && rest[0] == "-" {
        let mut bytes = Vec::new();
        stdin.take((super::MAX_SCRIPT + 1) as u64).read_to_end(&mut bytes).map_err(|e| format!("failed to read stdin: {e}"))?;
        String::from_utf8(bytes).map_err(|_| "stdin is not UTF-8".to_string())?
    } else {
        rest.join(" ")
    };
    Ok(Some(text.replace("\r\n", "\n")))
}

fn state(enabled: bool) -> &'static str {
    if enabled {
        "active"
    } else {
        "inactive (a person turns it on in the app)"
    }
}

pub fn run_with(args: &[String], env: &Env, stdin: &mut dyn Read, out: &mut dyn Write, err: &mut dyn Write) -> i32 {
    let Some(cmd) = args.first().map(String::as_str) else {
        let _ = write!(err, "{USAGE}");
        return EXIT_USAGE;
    };
    if matches!(cmd, "-h" | "--help" | "help") || args.iter().any(|a| a == "--help" || a == "-h") {
        let _ = write!(out, "{USAGE}");
        return 0;
    }
    if cmd == "guide" {
        let _ = write!(out, "{GUIDE}");
        return 0;
    }
    if !matches!(cmd, "list" | "show" | "add" | "edit" | "delete") {
        return usage(err, &format!("unknown command {cmd:?}"));
    }
    let o = match parse(&args[1..]) {
        Ok(o) => o,
        Err(e) => return usage(err, &e),
    };
    let Some(data) = env.app_data.as_deref() else {
        return fail(err, "Agent Office data folder not found (AGENT_OFFICE_APP_DATA is not set)");
    };
    let repo = crate::repo_memo::repo_of_dir(data, &env.cwd);
    if repo.kind == "none" {
        return fail(err, &format!("repo-scripts-no-repo: {} is not inside a git repository", env.cwd.display()));
    }
    let pos = o.positional.as_slice();
    let by = crate::repo_memo::author(data, env.agent_id.as_deref(), env.in_session);
    match cmd {
        "list" => {
            let scripts = match super::list(data, &repo.key) {
                Ok(s) => s,
                Err(e) => return fail(err, &e),
            };
            if o.json {
                let _ = writeln!(out, "{}", json!({ "key": repo.key, "name": repo.name, "scripts": scripts }));
                return 0;
            }
            let _ = writeln!(out, "{} ({})", repo.name, repo.key);
            if scripts.is_empty() {
                let _ = writeln!(out, "No scripts yet. `office-script guide`, then `office-script add`.");
            }
            for s in &scripts {
                let _ = writeln!(out, "- {} {:?}: {}", s.script.id, s.script.label, state(s.enabled));
            }
            0
        }
        "show" => {
            let [id] = pos else { return usage(err, "show takes one script id") };
            let scripts = match super::list(data, &repo.key) {
                Ok(s) => s,
                Err(e) => return fail(err, &e),
            };
            let Some(s) = scripts.into_iter().find(|s| &s.script.id == id) else {
                return fail(err, &format!("repo-scripts-unknown: no script {id} in {}", repo.name));
            };
            if o.json {
                let _ = writeln!(out, "{}", json!(s));
                return 0;
            }
            let _ = writeln!(out, "{} {:?} — {}, time limit {} min", s.script.id, s.script.label, state(s.enabled), s.script.timeout().as_secs() / 60);
            if !s.script.note.is_empty() {
                let _ = writeln!(out, "note: {}", s.script.note);
            }
            let _ = writeln!(out, "---\n{}", s.script.script);
            0
        }
        "add" => {
            let Some(label) = o.label.clone() else { return usage(err, "add needs --label") };
            let script = match script_arg(pos, stdin) {
                Ok(Some(s)) => s,
                Ok(None) => return usage(err, "add needs the script (or - for stdin)"),
                Err(e) => return fail(err, &e),
            };
            match super::add(data, &repo, &label, &script, o.note.as_deref().unwrap_or(""), o.timeout, &by) {
                Ok(s) => {
                    let _ = writeln!(out, "added {} {:?} to {}: inactive until a person reviews it and turns it on in the app", s.id, s.label, repo.name);
                    0
                }
                Err(e) => fail(err, &e),
            }
        }
        "edit" => {
            let [id, rest @ ..] = pos else { return usage(err, "edit takes a script id") };
            let script = match script_arg(rest, stdin) {
                Ok(s) => s,
                Err(e) => return fail(err, &e),
            };
            if o.label.is_none() && o.note.is_none() && o.timeout.is_none() && script.is_none() {
                return usage(err, "edit needs --label, --note, --timeout or a new script");
            }
            let change = super::Edit { label: o.label.clone(), script, note: o.note.clone(), timeout_min: o.timeout };
            match super::edit(data, &repo.key, id, &change, &by) {
                Ok(s) => {
                    let _ = writeln!(out, "updated {} {:?}: inactive until a person turns it on again in the app", s.id, s.label);
                    0
                }
                Err(e) => fail(err, &e),
            }
        }
        _ => {
            let [id] = pos else { return usage(err, "delete takes one script id") };
            match super::delete(data, &repo.key, id) {
                Ok(()) => {
                    let _ = writeln!(out, "deleted {id} from {}", repo.name);
                    0
                }
                Err(e) => fail(err, &e),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn call(args: &[&str], env: &Env, stdin: &str) -> (i32, String, String) {
        let args: Vec<String> = args.iter().map(|s| s.to_string()).collect();
        let (mut out, mut err) = (Vec::new(), Vec::new());
        let code = run_with(&args, env, &mut stdin.as_bytes(), &mut out, &mut err);
        (code, String::from_utf8(out).unwrap(), String::from_utf8(err).unwrap())
    }

    fn git_repo() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("repo-scripts-cli-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let ok = std::process::Command::new("git").args(["init", "-q"]).current_dir(&dir).status().map(|s| s.success()).unwrap_or(false);
        assert!(ok, "git init");
        dir
    }

    #[test]
    fn help_and_guide_print_without_app_data() {
        let env = Env { app_data: None, agent_id: None, in_session: true, cwd: PathBuf::from("/") };
        let (code, out, _) = call(&["--help"], &env, "");
        assert_eq!(code, 0);
        assert!(out.contains("office-script guide"));
        let (code, out, _) = call(&["guide"], &env, "");
        assert_eq!(code, 0);
        assert!(out.contains("inactive until a person turns it on"));
    }

    #[test]
    fn agent_adds_an_inactive_script_from_stdin_and_cannot_enable_it() {
        let repo = git_repo();
        let data = repo.join(".data");
        let env = Env { app_data: Some(data.clone()), agent_id: None, in_session: true, cwd: repo.clone() };
        let (code, out, err) = call(&["add", "--label", "Pull", "-"], &env, "set -eu\r\ngit pull --ff-only\n");
        assert_eq!(code, 0, "{err}");
        assert!(out.contains("inactive"), "{out}");
        let (_, list, _) = call(&["list", "--json"], &env, "");
        let v: serde_json::Value = serde_json::from_str(list.trim()).unwrap();
        assert_eq!(v["scripts"][0]["enabled"], false);
        assert_eq!(v["scripts"][0]["script"], "set -eu\ngit pull --ff-only");
        assert_eq!(call(&["enable", "x"], &env, "").0, EXIT_USAGE);
        let _ = std::fs::remove_dir_all(repo);
    }
}
