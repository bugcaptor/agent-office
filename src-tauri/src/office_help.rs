//! `office-help` shim(`agent-office help`): 세션 안 에이전트가 지금 켜진 사무실 기능과 쓸 명령을 한 번에 본다.
//! 세션 안내문은 띄울 때 정해지지만, 이 명령은 실행 시점의 설정(머신 연동·에이전트끼리 대화·저장소 메모)을
//! 읽어 같은 목차를 다시 찍고, 에이전트끼리 대화가 켜져 있으면 머신·캐릭터 상태(`office-peer agents`)를 붙인다.
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;

const USAGE: &str = "usage: office-help
Shows the Agent Office commands this session can use right now, which features are on, and (with
agent talk on) every linked machine and character with its state.
";

pub fn shim_path() -> PathBuf {
    crate::work_inbox_cli::office_shim_path("office-help")
}

pub fn run(args: Vec<String>) -> i32 {
    let env = crate::peer::cli::PeerEnv::from_process();
    let cwd = std::env::current_dir().unwrap_or_default();
    run_with(&args, env.app_data.as_deref(), &cwd, &env, &mut std::io::stdout(), &mut std::io::stderr())
}

/// 이 머신에서 지금 켜진 기능.
#[derive(Debug, PartialEq, Eq)]
struct Features {
    file: bool,
    peer: bool,
    memo: bool,
    character: bool,
}

fn features(data: &Path) -> Features {
    Features {
        file: crate::files::cli::instructions_wanted(data),
        peer: crate::peer::instructions_wanted(data),
        memo: crate::repo_memo::enabled(data),
        character: crate::character_proposal::enabled(data),
    }
}

fn run_with(args: &[String], data: Option<&Path>, cwd: &Path, env: &crate::peer::cli::PeerEnv, out: &mut dyn Write, err: &mut dyn Write) -> i32 {
    if args.iter().any(|a| matches!(a.as_str(), "-h" | "--help" | "help")) {
        let _ = write!(out, "{USAGE}");
        return 0;
    }
    if let Some(extra) = args.first() {
        let _ = writeln!(err, "office-help: unexpected argument {extra:?}\n{USAGE}");
        return 2;
    }
    let Some(data) = data else {
        let _ = writeln!(err, "office-help: Agent Office data folder not found (AGENT_OFFICE_APP_DATA is not set)");
        return 1;
    };
    let f = features(data);
    let script = crate::repo_scripts::cli::shim_path();
    let character = crate::character_proposal::cli::shim_path();
    let (task, md, file, peer, help, memo) = (
        crate::work_inbox_cli::shim_path(),
        crate::doc_view_cli::shim_path(),
        crate::files::cli::shim_path(),
        crate::peer::cli::shim_path(),
        shim_path(),
        crate::repo_memo::cli::shim_path(),
    );
    // 지금 폴더의 저장소 메모(목차는 안내문에, 수는 아래 상태에).
    let repo = f.memo.then(|| crate::repo_memo::repo_of_dir(data, cwd)).filter(|r| r.kind != "none");
    let repo_memo = repo.as_ref().map(|r| (r, crate::repo_memo::read(data, r)));
    let memo_index = repo_memo.as_ref().map(|(r, m)| crate::repo_memo::format_index(r, m.as_ref()));
    let guide = crate::office_instructions::guide(&crate::office_instructions::Guide {
        task: Some(task.as_path()),
        md: Some(md.as_path()),
        file: f.file.then_some(file.as_path()),
        peer: f.peer.then_some(peer.as_path()),
        help: Some(help.as_path()),
        memo: f.memo.then_some(memo.as_path()),
        memo_index: memo_index.as_deref(),
        script: Some(script.as_path()),
        character: f.character.then_some(character.as_path()),
    })
    .unwrap_or_default();
    let _ = writeln!(out, "{guide}\n");
    let on = |b: bool| if b { "on" } else { "off" };
    let _ = writeln!(out, "## Right now on this machine");
    let _ = writeln!(out, "- file transfer: {}{}", on(f.file), if f.file { "" } else { " (needs a machine link or file receiving in Settings)" });
    let _ = writeln!(
        out,
        "- agent talk: {}{}",
        on(f.peer),
        if f.peer { "" } else { " (other characters cannot be reached; a person turns it on in Settings › Machine link › Agent talk)" }
    );
    let memo_state = match (&repo_memo, f.memo) {
        (_, false) => " (a person turns it on in Settings › Machine link › Repository memo)".to_string(),
        (None, true) => " (this folder is not in a git repository)".to_string(),
        (Some((r, m)), true) => format!(
            "; {}: {} entries, context memo {}",
            r.name,
            m.as_ref().map_or(0, |m| m.entries.len()),
            if m.as_ref().and_then(|m| m.context.as_ref()).is_some() { "yes" } else { "none" }
        ),
    };
    let _ = writeln!(out, "- repository memo: {}{memo_state}", on(f.memo));
    // 업무 저장소: 등록부와 지금 폴더의 저장소(`office-task add`가 기본으로 쓰는 것).
    let repos = crate::repo_registry::RepoStore::new(data).list().unwrap_or_default();
    let here = crate::repo_registry::entry_for_dir(&repos, cwd).map(|e| e.name_with_note());
    let _ = writeln!(
        out,
        "- task repositories: {} registered (office-task repos list); {}",
        repos.len(),
        match here {
            Some(name) => format!("this folder is {name}, so office-task add uses it"),
            None => "this folder is not registered, so office-task add needs --repo <name> (or makes a task with no repository)".into(),
        }
    );
    let _ = writeln!(
        out,
        "- character proposals: {}{}",
        on(f.character),
        if f.character { "" } else { " (a person turns it on in Settings › System)" }
    );
    if !f.peer {
        return 0;
    }
    let _ = writeln!(out, "\n## Characters (office-peer agents)");
    let timing = crate::peer::cli::Timing { pickup: Duration::from_secs(6), answer: Duration::from_secs(20) };
    let code = crate::peer::cli::run_with(&["agents".to_string()], env, "", out, err, timing);
    if code == 0 {
        let _ = writeln!(out, "\n\"no session\" or \"shell prompt\" is fine for `office-peer ask`: it opens the terminal in the repository you name with --repo (default: the one you run it in) and starts the CLI. An offline machine cannot be reached.");
    }
    code
}

#[cfg(test)]
mod tests {
    use super::*;

    fn call(args: &[&str], data: Option<&Path>) -> (i32, String, String) {
        let env = crate::peer::cli::PeerEnv { app_data: data.map(Path::to_path_buf), agent_id: None, in_session: false, cwd: None };
        let (mut out, mut err) = (Vec::new(), Vec::new());
        let args: Vec<String> = args.iter().map(|s| s.to_string()).collect();
        let cwd = tempfile::tempdir().unwrap();
        let code = run_with(&args, data, cwd.path(), &env, &mut out, &mut err);
        (code, String::from_utf8(out).unwrap(), String::from_utf8(err).unwrap())
    }

    #[test]
    fn reads_features_at_run_time() {
        let tmp = tempfile::tempdir().unwrap();
        let (code, out, _) = call(&[], Some(tmp.path()));
        assert_eq!(code, 0);
        assert!(out.starts_with("# Agent Office"));
        assert!(out.contains("office-md") && out.contains("`office-task` ="), "{out}");
        assert!(out.contains("- agent talk: off"), "{out}");
        assert!(out.contains("- repository memo: on (this folder is not in a git repository)") && out.contains("`office-memo` ="), "{out}");
        assert!(out.contains("- character proposals: on") && out.contains("`office-character` ="), "{out}");

        std::fs::write(tmp.path().join("settings.json"), r#"{"repoMemoEnabled":false,"characterProposalEnabled":false}"#).unwrap();
        let (_, out, _) = call(&[], Some(tmp.path()));
        assert!(out.contains("- repository memo: off") && !out.contains("`office-memo` ="), "{out}");
        assert!(out.contains("- character proposals: off") && !out.contains("`office-character` ="), "{out}");
    }

    #[test]
    fn usage_and_missing_data() {
        assert_eq!(call(&["--help"], None).0, 0);
        assert_eq!(call(&["bogus"], None).0, 2);
        assert_eq!(call(&[], None).0, 1);
    }
}
