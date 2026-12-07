//! 모든 에이전트 세션에 덧붙이는 사무실 공통 안내문과 그 배선 조각.
//! CLI별 스킬 대신 짧은 안내문
//! 하나를 persona 뒤에 붙여 시스템 프롬프트에 **덧붙인다**.

use std::path::{Path, PathBuf};

/// 세션에 실을 사무실 기능. 켜진 것만 `Some(shim 경로)`.
#[derive(Default, Clone, Copy)]
pub struct Guide<'a> {
    pub task: Option<&'a Path>,
    pub md: Option<&'a Path>,
    pub file: Option<&'a Path>,
    pub peer: Option<&'a Path>,
    pub help: Option<&'a Path>,
    pub memo: Option<&'a Path>,
    /// 세션 시작 폴더의 저장소 메모 목차(`repo_memo::index_block`). `memo`가 켜졌을 때만 싣는다.
    pub memo_index: Option<&'a str>,
    /// 저장소 스크립트(`office-script`). 안내문엔 한 줄만, 작성 규칙은 `office-script guide`.
    pub script: Option<&'a Path>,
    /// 캐릭터 설정 변경·새 캐릭터 채용 제안(`office-character`). 안내문엔 한 줄만, 세부는 `office-character --help`.
    pub character: Option<&'a Path>,
}

/// Windows의 명령은 `.cmd`라 cmd.exe가 인자를 첫 줄바꿈에서 자른다 — 여러 줄 글은 표준 입력으로 넘긴다.
/// 에이전트가 스스로 알 수 없는 규칙이다(잘린 뒤만 받은 쪽이 본다).
pub const WINDOWS_MULTILINE: &str = " On Windows these commands are `.cmd` files and an argument ends at its first line break: pass text of more than one line as `-` on stdin (e.g. a heredoc).";

/// 모든 에이전트 세션에 덧붙이는 사무실 안내 하나. 모델이 읽는 지시문이라 화면 문자열(i18n)이 아니다.
/// "하고 싶은 일 → 명령" 목차와 꼭 지킬 규칙만 싣고, 옵션은 각 명령의 `--help`, 지금 켜진 기능·머신·캐릭터
/// 상태는 `office-help`가 실행 시점에 보여 준다(세션을 띄운 뒤 바뀐 것도 거기서 보인다). 켜진 기능이 없으면 None.
pub fn guide(g: &Guide) -> Option<String> {
    if g.task.is_none()
        && g.md.is_none()
        && g.file.is_none()
        && g.peer.is_none()
        && g.memo.is_none()
        && g.script.is_none()
        && g.character.is_none()
    {
        return None;
    }
    let p = |path: &Path| path.display().to_string();
    let mut out = String::from("# Agent Office\nThis session runs inside Agent Office. Run these commands by their full paths:\n\n");
    for (name, path) in [
        ("office-task", g.task),
        ("office-peer", g.peer),
        ("office-memo", g.memo),
        ("office-script", g.script),
        ("office-character", g.character),
        ("office-file", g.file),
        ("office-md", g.md),
        ("office-help", g.help),
    ] {
        if let Some(path) = path {
            out.push_str(&format!("- `{name}` = `{}`\n", p(path)));
        }
    }
    out.push_str("\n`<command> --help` lists every option.");
    if g.help.is_some() {
        out.push_str(" `office-help` shows what is turned on right now, the linked machines and each character's state; check it when this guide does not cover what you need.");
    }
    if cfg!(windows) {
        out.push_str(WINDOWS_MULTILINE);
    }
    out.push_str("\n\n## What you want → command\n");
    if g.peer.is_some() {
        out.push_str("- Have another character (here or on a linked machine) do work now, or ask it something → `office-peer ask <character> --repo <repo> \"<message>\"`. It works even when that character has no session running: its terminal opens in that repository (default: the repository of the folder you run it in; `--repo none` only for work that needs none, which starts in the character's desk folder). Write the message so it stands alone; add `--no-wait` for work longer than a quick answer.\n");
    }
    if g.memo.is_some() {
        out.push_str("- Facts this git repository's code and history do not show (environment, conventions, pitfalls, current situation, handoff), shared with every machine and character in it → `office-memo`.\n");
    }
    if g.script.is_some() {
        out.push_str("- A canned shell procedure for this repository (pull, push, …) that a person runs from the web dashboard and reads the output of → `office-script`. Only when the user asks; read `office-script guide` first.\n");
    }
    if g.character.is_some() {
        out.push_str("- Inspect your own profile, propose edits to your own character, propose hiring a new character, or send a character to a linked machine (a person previews and applies it) → `office-character` (see `office-character --help`).\n");
    }
    if g.task.is_some() {
        out.push_str("- See the shared task board → `office-task list`, `office-task show <id>`. Leave a follow-up for later or schedule a run → `office-task add` (only `add` creates a task). Split work into a plan or change one → `office-task import` (read `office-task import --help` first).\n");
        out.push_str("- Have a character work on a task now → `office-task start <id> --to <character>` (a plan root starts its auto-run). The registered repositories and who works in each → `office-task repos list`.\n");
    }
    if g.file.is_some() {
        out.push_str(&format!(
            "- Hand files or folders to another machine or character → `office-file send <target> <path>...`. Files only: {}\n",
            if g.peer.is_some() { "to give work, use `office-peer ask` and name the paths in the message." } else { "it does not give anyone work." }
        ));
    }
    if g.md.is_some() {
        out.push_str("- Show a Markdown document in the browser → `office-md` (see `office-md --help`). Only when the user asks.\n");
    }
    if g.task.is_some() {
        out.push_str("- A team discussion between colleagues → `office-task discuss` (see `office-task discuss --help`). Only when the user asks.\n");
    }
    if g.task.is_some() {
        out.push_str(
            r#"
## Task board rules
- Leave a task only when the user asks you to note something for later, or for follow-up work outside the current scope; not for work you finish in this turn. One follow-up per task, written so someone without this conversation can act on it. Tell the user in one line.
- A task belongs to a repository, not a person: `add` uses the repository of the folder you run it in; give another with `--repo <name|checkout ID|path>` (or `--repo none`). A remote URL uses the machine's default checkout. Nobody works on it until it is started: `office-task start <id> --to <character>` (`--restart` to replace a running CLI session).
- `done` and `delete` only on the user's instruction.
"#,
        );
    }
    if g.peer.is_some() {
        out.push_str(
            r#"
## Agent talk rules
- A message starting with `[Agent Office · message <id> from <character>@<machine>]` is waiting for you: answer it once with `office-peer reply <id> "<answer>"`, even if only to say you cannot help, and do not ask the sender back.
- `interrupt` and `unqueue` another character only when the user or the task asks.
- `office-peer ask` starts the character's agent CLI (its default, or `--cli <name>`) when its terminal is closed or at a shell prompt. If it answers restart-required (the terminal is busy with another program), tell the user and send again with `--restart` only after they confirm.
"#,
        );
    }
    if g.memo.is_some() {
        out.push_str(
            r#"
## Repository memo rules
- Add an entry on your own judgment when the user asks you to remember something or you learn a fact the code and git history cannot tell; keep the current situation and handoff in the context memo (`office-memo --help`).
"#,
        );
        if let Some(index) = g.memo_index.map(str::trim).filter(|i| !i.is_empty()) {
            out.push('\n');
            out.push_str(index);
            out.push('\n');
        }
    }
    Some(out.trim_end().to_string())
}

/// persona와 사무실 안내문 중 있는 것만 빈 줄로 잇는다. 모두 없으면 None.
pub fn appended_prompt(persona: Option<&str>, office: Option<&str>) -> Option<String> {
    let parts: Vec<&str> = [persona, office]
        .into_iter()
        .flatten()
        .map(str::trim)
        .filter(|part| !part.is_empty())
        .collect();
    (!parts.is_empty()).then(|| parts.join("\n\n"))
}

/// Claude 세션 `--settings`에 얹을 권한 조각. 켜진 기능의 shim 실행만 사전 승인한다.
pub fn permissions_fragment(shims: &[PathBuf]) -> Option<serde_json::Value> {
    if shims.is_empty() {
        return None;
    }
    let allow: Vec<String> = shims
        .iter()
        .map(|shim| format!("Bash({}:*)", shim.to_string_lossy()))
        .collect();
    Some(serde_json::json!({ "permissions": { "allow": allow } }))
}

/// 태스크 대화 세션의 `--settings` 조각. 훅은 없고 shim 실행과
/// `read_dirs`(세션 로그·작업자 보고 폴더) 아래 읽기만 사전 승인한다. 쓰기 도구는 넣지 않는다.
pub fn task_chat_permissions_fragment(shims: &[PathBuf], read_dirs: &[PathBuf]) -> Option<serde_json::Value> {
    let allow: Vec<String> = shims
        .iter()
        .map(|shim| format!("Bash({}:*)", shim.to_string_lossy()))
        .chain(read_dirs.iter().map(|dir| format!("Read({}/**)", claude_absolute_path(dir))))
        .collect();
    (!allow.is_empty()).then(|| serde_json::json!({ "permissions": { "allow": allow } }))
}

/// Claude 권한 규칙의 절대 경로 표기. 규칙의 `/x`는 설정 파일 기준 상대 경로라 절대 경로는
/// `//x`로 쓴다. Windows 경로는 Claude가 POSIX 꼴(`C:\a` → `/c/a`)로 바꿔 맞추므로 그 꼴로 쓴다.
pub fn claude_absolute_path(path: &Path) -> String {
    let text = path.to_string_lossy().replace('\\', "/");
    let text = text.trim_end_matches('/');
    let bytes = text.as_bytes();
    if bytes.len() >= 2 && bytes[1] == b':' && bytes[0].is_ascii_alphabetic() {
        let drive = (bytes[0] as char).to_ascii_lowercase();
        return format!("//{drive}/{}", text[2..].trim_start_matches('/'));
    }
    format!("/{}", text)
}

/// TOML 기본 문자열(큰따옴표) 하나로 감싼다. 제어 문자는 버리고 줄바꿈·탭은 이스케이프한다.
pub fn toml_basic_string(text: &str) -> String {
    let mut out = String::with_capacity(text.len() + 2);
    out.push('"');
    for ch in text.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\n' => out.push_str("\\n"),
            '\r' => {}
            '\t' => out.push_str("\\t"),
            c if c.is_control() => {}
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// Codex `-c` 인자 하나: `sandbox_workspace_write.writable_roots=[…]`.
/// 이 `-c`는 사용자 설정의 같은 배열을 **덮어쓰므로**(codex-cli 0.162 실측) 사용자
/// `config.toml`의 최상위 값을 읽어 `extra`(업무 수신함·문서 뷰어 캐시)를 덧붙인 배열을
/// 만든다. 설정이 없거나 깨졌으면 `extra`만 넣는다. 사용자 설정 파일에는 쓰지 않는다.
pub fn codex_writable_roots_config(user_config: Option<&str>, extra: &[&Path]) -> String {
    let mut roots: Vec<String> = user_config
        .and_then(|text| text.parse::<toml::Table>().ok())
        .and_then(|table| {
            table
                .get("sandbox_workspace_write")?
                .get("writable_roots")?
                .as_array()
                .map(|roots| roots.iter().filter_map(|v| v.as_str().map(String::from)).collect())
        })
        .unwrap_or_default();
    for root in extra {
        let root = root.to_string_lossy().into_owned();
        if !roots.contains(&root) {
            roots.push(root);
        }
    }
    let roots: Vec<String> = roots.iter().map(|root| toml_basic_string(root)).collect();
    format!("sandbox_workspace_write.writable_roots=[{}]", roots.join(","))
}

/// 관찰(observer)이 꺼져 있어 훅 설정 파일이 없는 세션을 위한 **권한 조각 전용**
/// 세션 설정 파일(업무 수신함 shim 승인). 관찰이 켜져 있으면 훅 설정 파일에 같은
/// 조각이 합쳐지므로(`ClaudeAdapter::with_extra_settings`) 이 경로는 쓰이지 않는다.
/// 파일명이 `.settings.json`으로 끝나 기존 GC가 그대로 청소한다.
pub fn write_permissions_only_settings(
    dir: &Path,
    session_id: &str,
    fragment: &serde_json::Value,
) -> std::io::Result<PathBuf> {
    std::fs::create_dir_all(dir)?;
    let path = dir.join(format!("{session_id}.settings.json"));
    let body = serde_json::to_vec_pretty(fragment).expect("settings fragment serializes");
    write_atomic(&path, &body)?;
    Ok(path)
}

pub(crate) fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let tmp = path.with_extension("aotmp");
    std::fs::write(&tmp, bytes)?;
    match std::fs::rename(&tmp, path) {
        Ok(()) => Ok(()),
        Err(e) => {
            let _ = std::fs::remove_file(&tmp);
            Err(e)
        }
    }
}

#[cfg(unix)]
pub(crate) fn set_executable(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755));
}
#[cfg(not(unix))]
pub(crate) fn set_executable(_path: &Path) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn task_chat_fragment_allows_shims_and_reads_without_writes() {
        let fragment = task_chat_permissions_fragment(
            &[PathBuf::from("/tmp/ao/bin/office-task")],
            &[PathBuf::from("/data/session-logs/v1"), PathBuf::from("/data/work-inbox/reports/")],
        )
        .unwrap();
        assert_eq!(
            fragment,
            serde_json::json!({ "permissions": { "allow": [
                "Bash(/tmp/ao/bin/office-task:*)",
                "Read(//data/session-logs/v1/**)",
                "Read(//data/work-inbox/reports/**)",
            ] } })
        );
        assert!(fragment.get("hooks").is_none());
        assert_eq!(task_chat_permissions_fragment(&[], &[]), None);
    }

    #[test]
    fn claude_absolute_path_uses_double_slash_and_posix_drive_form() {
        assert_eq!(claude_absolute_path(Path::new("/Users/me/Library/App Support/x")), "//Users/me/Library/App Support/x");
        assert_eq!(claude_absolute_path(Path::new("C:\\Users\\me\\AppData\\x")), "//c/Users/me/AppData/x");
        assert_eq!(claude_absolute_path(Path::new("D:/data/")), "//d/data");
    }

    #[test]
    fn guide_lists_only_enabled_commands_with_full_paths() {
        let (task, md, file, peer, help) = (
            Path::new("/tmp/ao/bin/office-task"),
            Path::new("/tmp/ao/bin/office-md"),
            Path::new("/tmp/ao/bin/office-file"),
            Path::new("/tmp/ao/bin/office-peer"),
            Path::new("/tmp/ao/bin/office-help"),
        );
        assert_eq!(guide(&Guide::default()), None);
        assert_eq!(guide(&Guide { help: Some(help), ..Guide::default() }), None, "도움말만으로는 싣지 않는다");

        let all = guide(&Guide { task: Some(task), md: Some(md), file: Some(file), peer: Some(peer), help: Some(help), ..Guide::default() }).unwrap();
        assert!(all.starts_with("# Agent Office\n"));
        for line in ["`office-task` = `/tmp/ao/bin/office-task`", "`office-peer` = `/tmp/ao/bin/office-peer`", "`office-file` = `/tmp/ao/bin/office-file`", "`office-md` = `/tmp/ao/bin/office-md`", "`office-help` = `/tmp/ao/bin/office-help`"] {
            assert!(all.contains(line), "{line}");
        }
        // 일 맡기기는 peer, 파일 보내기는 일 지시가 아님을 목차에서 못박는다.
        assert!(all.contains("even when that character has no session"));
        assert!(all.contains("to give work, use `office-peer ask`"));
        assert!(all.contains("office-peer reply <id>"));
        assert!(!all.contains("not the user"));
        assert!(!all.contains("another agent"));
        assert!(all.contains("`done` and `delete` only on the user's instruction") && all.contains("`office-task add`"));
        // 플랜 형식·단계 나누기는 `office-task import --help`에 있고 안내문엔 목차 한 줄만 둔다.
        assert!(all.contains("read `office-task import --help` first"));
        assert!(!all.contains("Size plan steps") && !all.contains("```step"));
        assert!(all.contains("Only when the user asks"));
        // 스스로 알아챌 수 없는 규칙(받은 메시지에 답하기·남의 세션 끊기)만 싣고, 옵션·출력이 알려 주는 것은 각 명령으로 옮겼다.
        for moved in ["exits with code 8", "Hourly and depth limits", "discussions/memos", "Schedules (`--at`", "Document viewer"] {
            assert!(!all.contains(moved), "{moved}");
        }

        // 문서 뷰어만 켜진 세션: 다른 기능 이름이 나오지 않는다.
        let md_only = guide(&Guide { md: Some(md), help: Some(help), ..Guide::default() }).unwrap();
        assert!(md_only.contains("`office-md` (see `office-md --help`)"));
        for absent in ["office-task", "office-peer", "office-file", "office-memo", "Task board rules", "Agent talk rules", "Repository memo"] {
            assert!(!md_only.contains(absent), "{absent}");
        }
        // peer가 꺼지면 파일 보내기가 일 지시 통로가 아니라고만 말한다.
        let no_peer = guide(&Guide { file: Some(file), md: Some(md), ..Guide::default() }).unwrap();
        assert!(no_peer.contains("it does not give anyone work") && !no_peer.contains("office-help"));
    }

    #[test]
    fn guide_carries_memo_command_rules_and_index() {
        let memo = Path::new("/tmp/ao/bin/office-memo");
        let index = "## Repository memo: acme/app\nEmpty so far; `office-memo add` records the first fact.";
        let g = guide(&Guide { memo: Some(memo), memo_index: Some(index), ..Guide::default() }).unwrap();
        assert!(g.contains("`office-memo` = `/tmp/ao/bin/office-memo`"));
        assert!(g.contains("→ `office-memo`."));
        assert!(g.contains("## Repository memo rules"));
        assert!(g.contains("context memo (`office-memo --help`)"));
        assert!(g.ends_with(index), "{g}");
        // 목차 없이(저장소가 아닌 폴더) 명령·규칙만.
        let bare = guide(&Guide { memo: Some(memo), memo_index: None, ..Guide::default() }).unwrap();
        assert!(bare.contains("Repository memo rules") && !bare.contains("## Repository memo: "));
        // 기능이 꺼지면 목차가 있어도 싣지 않는다.
        assert_eq!(guide(&Guide { memo_index: Some(index), ..Guide::default() }), None);
    }

    #[test]
    fn guide_names_repository_scripts_in_one_line_and_points_to_the_guide() {
        let script = Path::new("/tmp/ao/bin/office-script");
        let g = guide(&Guide { script: Some(script), ..Guide::default() }).unwrap();
        assert!(g.contains("`office-script` = `/tmp/ao/bin/office-script`"));
        assert_eq!(g.matches("office-script guide").count(), 1, "{g}");
        // 작성 규칙 본문은 안내문에 싣지 않는다(`office-script guide`가 보여 준다).
        assert!(!g.contains("set -eu") && !g.contains("--force"), "{g}");
    }

    #[test]
    fn guide_names_character_proposals_in_one_line_and_points_to_help() {
        let character = Path::new("/tmp/ao/bin/office-character");
        let g = guide(&Guide { character: Some(character), ..Guide::default() }).unwrap();
        assert!(g.contains("`office-character` = `/tmp/ao/bin/office-character`"));
        assert_eq!(g.matches("office-character --help").count(), 1, "{g}");
        assert!(!g.contains("--archetype") && !g.contains("--generate"), "{g}");
    }

    #[test]
    fn appended_prompt_joins_only_present_parts() {
        assert_eq!(appended_prompt(None, None), None);
        assert_eq!(appended_prompt(Some(" \n "), None), None);
        assert_eq!(appended_prompt(Some("persona"), None).as_deref(), Some("persona"));
        assert_eq!(appended_prompt(None, Some("office")).as_deref(), Some("office"));
        assert_eq!(appended_prompt(Some("persona\n"), Some("office")).as_deref(), Some("persona\n\noffice"));
    }

    #[test]
    fn permissions_fragment_lists_each_enabled_shim() {
        assert_eq!(permissions_fragment(&[]), None);
        let task = PathBuf::from("/tmp/agent-office/bin/office-task");
        let md = PathBuf::from("/tmp/agent-office/bin/office-md");
        let f = permissions_fragment(&[task.clone()]).unwrap();
        assert_eq!(f["permissions"]["allow"], serde_json::json!(["Bash(/tmp/agent-office/bin/office-task:*)"]));
        let f = permissions_fragment(&[task, md]).unwrap();
        assert_eq!(f["permissions"]["allow"][1], "Bash(/tmp/agent-office/bin/office-md:*)");
    }

    #[test]
    fn writable_roots_merge_user_roots_and_tolerate_broken_config() {
        let inbox: &[&Path] = &[Path::new("/data/Agent Office/work-inbox")];
        assert_eq!(
            codex_writable_roots_config(None, inbox),
            r#"sandbox_workspace_write.writable_roots=["/data/Agent Office/work-inbox"]"#
        );
        let both: &[&Path] = &[Path::new("/data/work-inbox"), Path::new("/data/doc-view")];
        assert_eq!(
            codex_writable_roots_config(Some("[sandbox_workspace_write]\nwritable_roots = [\"/data/doc-view\"]\n"), both),
            r#"sandbox_workspace_write.writable_roots=["/data/doc-view","/data/work-inbox"]"#
        );
        let user = "sandbox_mode = \"workspace-write\"\n[sandbox_workspace_write]\nwritable_roots = [\"/a\", \"/b \\\"q\\\"\"]\n";
        let merged = codex_writable_roots_config(Some(user), inbox);
        assert_eq!(
            merged,
            r#"sandbox_workspace_write.writable_roots=["/a","/b \"q\"","/data/Agent Office/work-inbox"]"#
        );
        // 결과는 codex가 TOML로 읽는 값이어야 한다.
        let value = merged.split_once('=').unwrap().1;
        let parsed: toml::Table = format!("v = {value}").parse().unwrap();
        assert_eq!(parsed["v"].as_array().unwrap()[1].as_str(), Some("/b \"q\""));
        assert_eq!(codex_writable_roots_config(Some("not = [toml"), inbox), codex_writable_roots_config(None, inbox));
        let already = "[sandbox_workspace_write]\nwritable_roots = [\"/data/Agent Office/work-inbox\"]\n";
        assert_eq!(codex_writable_roots_config(Some(already), inbox), codex_writable_roots_config(None, inbox));
    }
}
