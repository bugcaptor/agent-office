// src-tauri/src/queue_trigger/cli.rs
//
// `office-task trigger <큐 id> set|show|off|test`. 앱이 떠 있지 않아도 파일만으로 쓴다. **켜기는 하지 않는다** — `set`은
// 언제나 꺼진 채로 저장하고(고친 시각이 바뀌어 지문이 달라진다), `off`도 고친 시각만 바꿔 끈다. 켜짐 파일은 사람 쪽(앱)만 쓴다.
// `test`는 이 프로세스에서 스크립트를 돌려 만들어질 것만 보여 준다(요청·본 key·상태 폴더는 그대로).
// 종료 코드: 0 성공, 1 실패, 2 사용법 오류.
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;

use super::{Change, RunStatus, TriggerView};
use crate::persistence::work_inbox::valid_task_id;

pub const HELP: &str = r#"usage: office-task trigger <queue root id> set [--every <rule>] [--timeout <minutes>] [<script...> | -]
       office-task trigger <queue root id> show [--json]
       office-task trigger <queue root id> off
       office-task trigger <queue root id> test
A trigger is a shell script attached to a work queue. The app runs it on a schedule, and every JSON line it
prints becomes one request in that queue; the queue's character then works through them one by one, each in
a fresh session, like requests from office-task add --queue. The script only decides what needs doing (and
what to leave out); the queue root's body says how to do it. Write one only when the user asks.

Output: one JSON object per stdout line
  {"key": "...", "title": "...", "body": "..."}
  key    required. A stable id of the thing to do. The app remembers every key that made a request in this
         queue and never makes it again, so print every current candidate on each run and let the app drop
         the ones it has seen. To repeat work, put the date or week in the key (review-2026-W49). To redo
         changed things, put the change in the key (page:42:2026-12-04T10:00).
  title  required. The request title, one line.
  body   optional. Details for the worker: URL, path, what changed.
  Lines that do not start with { and all of stderr are only the run log. A line that starts with { but is
  not such an object is skipped and counted as invalid. At most 20 requests are made per run; the rest are
  not marked as seen and come in the next run. A run that exits non-zero or times out makes nothing: its
  whole output is thrown away.

How it runs
  From the top-level folder of the queue character's repository (its working folder when that is not a
  repository), as <login shell> -lc <script> with no terminal and no input, like repository scripts
  (office-script guide): GIT_TERMINAL_PROMPT=0, PAGER=cat, TERM=dumb; .zshrc/.bashrc are not read.
  Time limit 10 minutes unless --timeout <minutes> (1-60). One run at a time per queue: a run that falls due
  while the last one is still going is skipped. It runs only while both the queue and the trigger are on.
  If the app was closed when a run fell due, it runs once when the app is back.
  --every: 30m, 2h, 1d, daily@HH:MM, mon,wed@HH:MM or weekdays@HH:MM (local time); at least 5 minutes.
  Environment: OFFICE_QUEUE_ID is the queue root id. OFFICE_TRIGGER_STATE is a folder kept for this queue
  between runs: keep a cursor or a baseline there when the source cannot be listed in full. A test run gets
  a throwaway copy of it and OFFICE_TRIGGER_TEST=1.
  The first failure is reported to a person; after 5 failures in a row the trigger turns itself off.

Turning on
  set always saves the trigger turned off: a person reads it in the app (the queue's details) and turns it
  on. Any later change, even back to the same text, and off turn it off again, and so does giving the queue
  another character. Requests a trigger makes are recorded as from "Trigger · <queue name>"; their results
  reach a person as app notifications. Tell the user the trigger waits for them to review and turn on.

Commands
  set [--every <rule>] [--timeout <minutes>] [<script...> | -]
        make or change the trigger (- reads the script from stdin). A new trigger needs a script and --every.
  show [--json]  the script, schedule, state and recent runs
  off            turn it off (only a person turns it on again)
  test           run the script now, here, and print what it would make, what it would skip as already seen
                 and which lines are invalid. Nothing is made or marked as seen. Run it after every change.
                 It runs in this folder's repository top level; the app runs it in the queue character's.

Rules
  Decide, do not work: list, compare and filter; leave the work to the queue. Keep it quick and read-only
  outside OFFICE_TRIGGER_STATE. Start with set -eu (and set -o pipefail in bash/zsh) so a broken source fails
  the run instead of making nothing silently. Print progress to stderr. No secrets in the output.

Examples
  1. Pages in a URL folder, leaving out notices (the update time in the key brings an edited page again):
     office-task trigger q-docs set --every 2h - <<'SH'
     set -eu
     curl -fsS https://docs.example.com/api/pages.json \
       | jq -c '.[] | select(.path | startswith("/guide/")) | select(.category != "notice")
                | {key: ("page:" + .id + ":" + .updated), title: ("Update the docs for " + .title), body: .url}'
     SH
  2. A source only an MCP server can read, through claude -p (allow just the tools it needs; filter with
     grep so only JSON lines count; the model's time counts against the limit):
     office-task trigger q-issues set --every daily@08:30 --timeout 20 - <<'SH'
     set -eu
     claude -p --allowedTools 'mcp__tracker__*' --output-format text \
       'Using the tracker MCP tools, list issues labelled docs that changed in the last day, except
        announcements. Print one JSON object per line and nothing else:
        {"key":"issue:<id>:<updated>","title":"Document <issue title>","body":"<issue url>"}' \
       | grep '^{' || true
     SH
  3. A weekly review, one request per week (the week in the key):
     office-task trigger q-review set --every mon@09:00 \
       'printf "{\"key\":\"review-%s\",\"title\":\"Weekly code review\"}\n" "$(date +%G-W%V)"'
"#;

pub struct Env {
    pub app_data: Option<PathBuf>,
    pub agent_id: Option<String>,
    pub cwd: Option<PathBuf>,
}

fn usage(err: &mut dyn Write, why: &str) -> i32 {
    let _ = writeln!(err, "office-task trigger: {why}\n(see office-task trigger --help)");
    2
}

fn fail(err: &mut dyn Write, why: &str) -> i32 {
    let _ = writeln!(err, "office-task trigger: {why}");
    1
}

fn fmt_time(ms: u64) -> String {
    use chrono::TimeZone;
    chrono::Local.timestamp_millis_opt(ms as i64).single().map(|t| t.format("%Y-%m-%d %H:%M").to_string()).unwrap_or_default()
}

fn status_text(s: RunStatus) -> &'static str {
    match s {
        RunStatus::Running => "running",
        RunStatus::Ok => "ok",
        RunStatus::Failed => "failed",
        RunStatus::Timeout => "timed out",
        RunStatus::Stopped => "stopped",
        RunStatus::Discarded => "discarded",
    }
}

fn state_line(v: &TriggerView) -> String {
    if !v.queue_exists {
        return "off: the queue root is gone".into();
    }
    match (v.enabled, v.off_reason.as_deref()) {
        (true, _) if !v.queue_enabled => "on, but the queue is off, so it does not run".into(),
        (true, _) => "on".into(),
        (false, Some(super::OFF_FAILURES)) => format!("off: it failed {} times in a row; a person turns it on in the app", v.failures),
        (false, Some(super::OFF_CHANGED)) => "off: changed since a person turned it on; a person turns it on again in the app".into(),
        (false, _) => "off: a person turns it on in the app".into(),
    }
}

fn run_line(r: &super::RunRecord) -> String {
    let mut line = format!("{} {} ({})", fmt_time(r.started_at), status_text(r.status), r.origin);
    if let Some(code) = r.exit {
        line.push_str(&format!(" exit {code}"));
    }
    line.push_str(&format!(" · made {} · seen {} · carried {} · invalid {}", r.created.len(), r.seen_skipped, r.carried, r.invalid_count));
    if !r.error.is_empty() {
        line.push_str(&format!(" · {}", r.error));
    }
    line
}

pub fn run(args: &[String], env: &Env, stdin: &mut dyn Read, out: &mut dyn Write, err: &mut dyn Write) -> i32 {
    match args.first().map(String::as_str) {
        None | Some("-h" | "--help" | "help") => {
            let _ = out.write_all(HELP.as_bytes());
            return 0;
        }
        _ => {}
    }
    let root = args[0].trim();
    if !valid_task_id(root) {
        return usage(err, &format!("invalid queue root id {root:?}"));
    }
    let Some(command) = args.get(1).map(String::as_str) else { return usage(err, "missing command: set, show, off or test") };
    let rest = &args[2..];
    if rest.first().is_some_and(|a| matches!(a.as_str(), "-h" | "--help")) {
        let _ = out.write_all(HELP.as_bytes());
        return 0;
    }
    let Some(data) = env.app_data.clone() else { return fail(err, "AGENT_OFFICE_APP_DATA is not set") };
    let by = env.agent_id.clone().unwrap_or_else(|| "human".into());
    match command {
        "set" => set(&data, root, rest, &by, stdin, out, err),
        "show" => match rest {
            [] => show(&data, root, false, out, err),
            [f] if f == "--json" => show(&data, root, true, out, err),
            _ => usage(err, "show takes only --json"),
        },
        "off" => match rest {
            [] => match super::touch_off(&data, root, &by) {
                Ok(_) => {
                    let _ = writeln!(out, "turned off; a person turns it on again in the app");
                    0
                }
                Err(e) if e == "queue-trigger-unknown" => fail(err, &format!("{root} has no trigger")),
                Err(e) => fail(err, &e),
            },
            _ => usage(err, "off takes no arguments"),
        },
        "test" => match rest {
            [] => test(&data, root, env, out, err),
            _ => usage(err, "test takes no arguments"),
        },
        other => usage(err, &format!("unknown command {other:?}; use set, show, off or test")),
    }
}

fn set(data: &std::path::Path, root: &str, args: &[String], by: &str, stdin: &mut dyn Read, out: &mut dyn Write, err: &mut dyn Write) -> i32 {
    let mut change = Change::default();
    let mut script: Vec<String> = Vec::new();
    let mut it = args.iter();
    while let Some(a) = it.next() {
        match a.as_str() {
            "--every" if script.is_empty() => match it.next() {
                Some(v) => change.schedule = Some(v.clone()),
                None => return usage(err, "--every needs a rule"),
            },
            "--timeout" if script.is_empty() => match it.next().map(|v| v.parse::<u32>()) {
                Some(Ok(m)) if (1..=super::MAX_TIMEOUT_MIN).contains(&m) => change.timeout_min = Some(m),
                _ => return usage(err, &format!("--timeout takes minutes from 1 to {}", super::MAX_TIMEOUT_MIN)),
            },
            "--" if script.is_empty() => script.extend(it.by_ref().cloned()),
            f if f.starts_with("--") && script.is_empty() => return usage(err, &format!("unknown option {f}")),
            _ => script.push(a.clone()),
        }
    }
    if !script.is_empty() {
        let text = if script.len() == 1 && script[0] == "-" {
            let mut bytes = Vec::new();
            if let Err(e) = stdin.take((super::MAX_SCRIPT + 1) as u64).read_to_end(&mut bytes) {
                return fail(err, &format!("failed to read stdin: {e}"));
            }
            match String::from_utf8(bytes) {
                Ok(s) => s,
                Err(_) => return fail(err, "stdin is not UTF-8"),
            }
        } else {
            script.join(" ")
        };
        change.script = Some(text);
    }
    if change.script.is_none() && change.schedule.is_none() && change.timeout_min.is_none() {
        return usage(err, "set needs a script, --every or --timeout");
    }
    match super::set(data, root, &change, by) {
        Ok(t) => {
            let _ = writeln!(out, "saved the trigger for {root} ({}), turned off", t.schedule);
            let _ = writeln!(err, "office-task trigger: a person must read it and turn it on in the app; run `office-task trigger {root} test` to check it");
            0
        }
        Err(e) => fail(err, e.split_once(": ").map_or(e.as_str(), |(_, why)| why)),
    }
}

fn show(data: &std::path::Path, root: &str, json: bool, out: &mut dyn Write, err: &mut dyn Write) -> i32 {
    let view = match super::view(data, root) {
        Ok(Some(v)) => v,
        Ok(None) => return fail(err, &format!("{root} has no trigger; make one with office-task trigger {root} set")),
        Err(e) => return fail(err, &e),
    };
    let runs = super::runs(data, root);
    if json {
        let mut value = serde_json::to_value(&view).unwrap_or_default();
        value["runs"] = serde_json::to_value(&runs).unwrap_or_default();
        let _ = writeln!(out, "{}", serde_json::to_string_pretty(&value).unwrap_or_default());
        return 0;
    }
    let t = &view.trigger;
    let mut lines = vec![
        format!("trigger of the queue {root} ({})", if view.queue_name.is_empty() { "?" } else { &view.queue_name }),
        format!("state: {}", state_line(&view)),
        format!("schedule: {} · time limit {} min{}", t.schedule, view.timeout_sec / 60, view.next_at.map(|n| format!(" · next run {}", fmt_time(n))).unwrap_or_default()),
        format!("seen keys: {} · failures in a row: {} of {}", view.seen_count, view.failures, view.max_failures),
        format!("changed by {} at {}", t.by, fmt_time(t.updated_at)),
    ];
    if view.overlaps > 0 {
        lines.push(format!("skipped runs while the previous one was still going: {}", view.overlaps));
    }
    lines.push("--- script ---".into());
    lines.push(t.script.clone());
    if !runs.is_empty() {
        lines.push("--- recent runs ---".into());
        lines.extend(runs.iter().rev().take(10).map(run_line));
    }
    let _ = writeln!(out, "{}", lines.join("\n"));
    0
}

fn test(data: &std::path::Path, root: &str, env: &Env, out: &mut dyn Write, err: &mut dyn Write) -> i32 {
    let t = match super::find(data, root) {
        Ok(Some(t)) => t,
        Ok(None) => return fail(err, &format!("{root} has no trigger; make one with office-task trigger {root} set")),
        Err(e) => return fail(err, &e),
    };
    let Some(cwd) = env.cwd.clone() else { return fail(err, "cannot read the current folder") };
    let folder = crate::link::repos::repo_of(&cwd).map(|(r, _)| r).unwrap_or(cwd);
    let seen = super::load_states(data).states.into_iter().find(|s| s.root == root).map(|s| s.seen_set()).unwrap_or_default();
    let place = super::run::Place { folder, shell: None };
    let _ = writeln!(err, "office-task trigger: running in {} (time limit {} min)…", place.folder.display(), t.timeout().as_secs() / 60);
    let report = super::run::test_run(data, &t, &place, &seen, |_| {}, &AtomicBool::new(false));
    let r = &report.run;
    let mut lines = vec![format!("result: {}{}", status_text(r.status), r.exit.map(|c| format!(" (exit {c})")).unwrap_or_default())];
    if !r.error.is_empty() {
        lines.push(format!("error: {}", r.error));
    }
    if r.status == RunStatus::Ok {
        lines.push(format!("would make {} request(s):", report.would_create.len()));
        lines.extend(report.would_create.iter().map(|c| format!("  + [{}] {}", c.key, c.title)));
        if !report.carried.is_empty() {
            lines.push(format!("over the limit of {} per run, would come in the next run: {}", super::MAX_PER_RUN, report.carried.len()));
            lines.extend(report.carried.iter().take(5).map(|c| format!("  > [{}] {}", c.key, c.title)));
        }
        lines.push(format!("already seen, would skip: {}", report.seen.len()));
        lines.extend(report.seen.iter().take(10).map(|k| format!("  = [{k}]")));
    } else {
        lines.push("a failed run makes nothing; its output is thrown away".into());
    }
    if r.invalid_count > 0 {
        lines.push(format!("invalid lines: {}", r.invalid_count));
        lines.extend(r.invalid.iter().map(|i| format!("  ! line {}: {} — {}", i.line, i.reason, i.text)));
    }
    if r.stdout_truncated {
        lines.push(format!("stdout was over {} KiB; the rest was not read", super::run::MAX_STDOUT / 1024));
    }
    if !r.log.is_empty() {
        lines.push(format!("--- log (last {} lines) ---", super::run::LOG_LINES));
        lines.push(r.log.clone());
    }
    let _ = writeln!(out, "{}", lines.join("\n"));
    i32::from(r.status != RunStatus::Ok)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn call(args: &[&str], env: &Env, stdin: &str) -> (i32, String, String) {
        let args: Vec<String> = args.iter().map(|s| s.to_string()).collect();
        let (mut out, mut err) = (Vec::new(), Vec::new());
        let code = run(&args, env, &mut stdin.as_bytes(), &mut out, &mut err);
        (code, String::from_utf8(out).unwrap(), String::from_utf8(err).unwrap())
    }

    #[test]
    fn set_saves_turned_off_show_explains_and_off_turns_it_off() {
        let d = crate::queue_trigger::tests::data_with_queue(true, "a1");
        let env = Env { app_data: Some(d.clone()), agent_id: Some("a1".into()), cwd: Some(std::env::temp_dir()) };
        let (code, out, _) = call(&["--help"], &env, "");
        assert!(code == 0 && out.contains("OFFICE_TRIGGER_STATE") && out.contains("claude -p") && out.contains("%G-W%V") && out.contains("notice"), "{out}");
        let (code, _, err) = call(&["q-docs", "set", "true"], &env, "");
        assert!(code == 2 || code == 1, "a new trigger needs --every: {err}");
        assert!(err.contains("needs a script and a schedule"), "{err}");
        let (code, out, err) = call(&["q-docs", "set", "--every", "daily@07:00", "--timeout", "5", "-"], &env, "echo '{\"key\":\"a\",\"title\":\"A\"}'\n");
        assert_eq!(code, 0, "{err}");
        assert!(out.contains("turned off") && err.contains("turn it on in the app"), "{out}{err}");
        let (_, out, _) = call(&["q-docs", "show"], &env, "");
        assert!(out.contains("state: off: a person turns it on") && out.contains("daily 07:00") && out.contains("time limit 5 min"), "{out}");
        crate::queue_trigger::set_enabled(&d, "q-docs", true).unwrap();
        let (_, out, _) = call(&["q-docs", "show", "--json"], &env, "");
        let v: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!((v["enabled"].as_bool(), v["by"].as_str()), (Some(true), Some("a1")));
        assert_eq!(call(&["q-docs", "off"], &env, "").0, 0);
        let (_, out, _) = call(&["q-docs", "show"], &env, "");
        assert!(out.contains("changed since a person turned it on"), "{out}");
        for (args, code) in [(vec!["bad/id", "show"], 2), (vec!["q-docs"], 2), (vec!["q-docs", "run"], 2), (vec!["t-plain", "set", "--every", "1h", "true"], 1), (vec!["t-plain", "off"], 1), (vec!["q-docs", "set", "--timeout", "90", "x"], 2)] {
            assert_eq!(call(&args, &env, "").0, code, "{args:?}");
        }
        let _ = std::fs::remove_dir_all(d);
    }

    #[cfg(unix)]
    #[test]
    fn test_prints_what_would_be_made_and_makes_nothing() {
        let d = crate::queue_trigger::tests::data_with_queue(true, "a1");
        let env = Env { app_data: Some(d.clone()), agent_id: Some("a1".into()), cwd: Some(std::env::temp_dir()) };
        call(&["q-docs", "set", "--every", "30m", "-"], &env, "echo '{\"key\":\"a\",\"title\":\"Page A\"}'\necho '{nope'\n");
        let (code, out, _) = call(&["q-docs", "test"], &env, "");
        assert_eq!(code, 0, "{out}");
        assert!(out.contains("would make 1 request(s)") && out.contains("+ [a] Page A") && out.contains("invalid lines: 1"), "{out}");
        assert!(!d.join("work-inbox").exists(), "a test writes no request");
        call(&["q-docs", "set", "exit 3"], &env, "");
        let (code, out, _) = call(&["q-docs", "test"], &env, "");
        assert!(code == 1 && out.contains("failed (exit 3)"), "{out}");
        let _ = std::fs::remove_dir_all(d);
    }
}
