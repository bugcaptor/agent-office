// src-tauri/src/session/claude_trust.rs
//
// Claude Code 폴더 신뢰. 신뢰 목록(전역 설정 `.claude.json`의 `projects.<폴더>.hasTrustDialogAccepted`)에
// 없는 폴더에서 claude가 뜨면 먼저 폴더 신뢰 확인을 띄운다. 업무 보내기가 넣은 첫 프롬프트가 그
// 대화상자를 받아 "종료"로 닫혀 claude가 종료코드 1로 셸에 돌아온다(2.1.337, 책상 폴더
// `~/AgentOffice/<이름>`에서 실측 — office-peer ask가 work-send-cli-exited:1로 실패).
// agy와 같은 결정(agy_trust.rs): 사람이 그 폴더에 띄우라고 시킨 것이므로 띄우기 전에 앱이 넣는다.
// 설정 파일이 없거나 읽지 못하면 손대지 않는다(사용자 파일 보존 우선, 새 파일은 만들지 않는다).

use std::io;
use std::path::{Path, PathBuf};

use serde_json::{Map, Value};

const PROJECTS_KEY: &str = "projects";
const TRUST_KEY: &str = "hasTrustDialogAccepted";

/// 프로덕션 경로: `CLAUDE_CONFIG_DIR`가 있으면 `<그 폴더>/.claude.json`, 아니면 `~/.claude.json`.
pub fn default_config_file() -> PathBuf {
    match std::env::var("CLAUDE_CONFIG_DIR").ok().filter(|v| !v.trim().is_empty()) {
        Some(dir) => PathBuf::from(dir.trim()).join(".claude.json"),
        None => PathBuf::from(crate::session::manager::home_dir()).join(".claude.json"),
    }
}

/// Claude가 쓰는 `projects` 키 모양. Windows는 구분자를 `/`로 바꾸고 드라이브 문자를 대문자로 둔다
/// (`C:/Users/me/dev`). 그 밖은 그대로.
fn project_key(cwd: &str) -> String {
    if !cfg!(windows) {
        return cwd.to_string();
    }
    let mut key = cwd.replace('\\', "/");
    if key.as_bytes().get(1) == Some(&b':') {
        key[..1].make_ascii_uppercase();
    }
    key
}

/// `cwd`를 Claude 신뢰 목록에 넣는다. 새로 넣었으면 true, 이미 있었거나 설정 파일이 없으면 false.
/// 파싱에 실패하거나 모양이 다르면 쓰지 않고 오류를 돌려준다.
pub fn ensure_trusted(config_file: &Path, cwd: &str) -> io::Result<bool> {
    let cwd = cwd.trim();
    if cwd.is_empty() || !Path::new(cwd).is_absolute() {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "cwd must be an absolute path"));
    }
    let bytes = match std::fs::read(config_file) {
        Ok(bytes) => bytes,
        // 첫 실행 전이다. 온보딩까지 claude가 만들 파일을 앱이 먼저 만들지 않는다.
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(false),
        Err(e) => return Err(e),
    };
    let bytes = bytes.strip_prefix("\u{feff}".as_bytes()).unwrap_or(&bytes);
    let mut root: Map<String, Value> = match serde_json::from_slice::<Value>(bytes) {
        Ok(Value::Object(map)) => map,
        Ok(_) => return Err(invalid("top level is not an object")),
        Err(e) => return Err(invalid(&e.to_string())),
    };
    let Value::Object(projects) = root.entry(PROJECTS_KEY).or_insert_with(|| Value::Object(Map::new())) else {
        return Err(invalid("projects is not an object"));
    };
    let Value::Object(project) = projects.entry(project_key(cwd)).or_insert_with(|| Value::Object(Map::new())) else {
        return Err(invalid("project entry is not an object"));
    };
    if project.get(TRUST_KEY) == Some(&Value::Bool(true)) {
        return Ok(false);
    }
    project.insert(TRUST_KEY.into(), Value::Bool(true));
    let bytes = serde_json::to_vec_pretty(&Value::Object(root))?;
    crate::session::agy_trust::write_atomic_keeping_mode(config_file, &bytes, true)?;
    Ok(true)
}

fn invalid(why: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, format!("claude config left untouched: {why}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn scratch() -> PathBuf {
        std::env::temp_dir().join(format!("agent-office-claude-trust-{}", uuid::Uuid::new_v4())).join(".claude.json")
    }

    fn read(file: &Path) -> Value {
        serde_json::from_slice(&std::fs::read(file).unwrap()).unwrap()
    }

    fn abs(path: &str) -> String {
        if cfg!(windows) { format!("C:{path}") } else { path.to_string() }
    }

    #[test]
    fn trusts_the_folder_once_and_keeps_other_settings() {
        let file = scratch();
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        let desk = abs("/u/AgentOffice/desk");
        let key = project_key(&desk);
        let mut before = json!({
            "hasCompletedOnboarding": true,
            "projects": { "/other": { "hasTrustDialogAccepted": true } }
        });
        before["projects"][&key] = json!({ "allowedTools": ["Bash"], "hasTrustDialogAccepted": false });
        std::fs::write(&file, serde_json::to_vec_pretty(&before).unwrap()).unwrap();

        assert!(ensure_trusted(&file, &desk).unwrap());
        assert!(!ensure_trusted(&file, &desk).unwrap(), "already trusted");
        let after = read(&file);
        assert_eq!(after["hasCompletedOnboarding"], true);
        assert_eq!(after["projects"]["/other"]["hasTrustDialogAccepted"], true);
        assert_eq!(after["projects"][&key]["hasTrustDialogAccepted"], true);
        assert_eq!(after["projects"][&key]["allowedTools"][0], "Bash");
        let _ = std::fs::remove_dir_all(file.parent().unwrap());
    }

    #[test]
    fn leaves_missing_or_broken_files_alone() {
        let file = scratch();
        let desk = abs("/w");
        assert!(!ensure_trusted(&file, &desk).unwrap());
        assert!(!file.exists(), "does not create the user's config");

        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(&file, b"{ not json").unwrap();
        assert!(ensure_trusted(&file, &desk).is_err());
        assert_eq!(std::fs::read(&file).unwrap(), b"{ not json");

        std::fs::write(&file, br#"{"projects":[]}"#).unwrap();
        assert!(ensure_trusted(&file, &desk).is_err());
        assert!(ensure_trusted(&file, "relative/path").is_err());
        let _ = std::fs::remove_dir_all(file.parent().unwrap());
    }

    #[cfg(windows)]
    #[test]
    fn windows_keys_use_forward_slashes_and_an_upper_drive() {
        assert_eq!(project_key(r"c:\Users\me\AgentOffice\벨벳"), "C:/Users/me/AgentOffice/벨벳");
        assert_eq!(project_key(r"C:/Users/me/dev/repo\.worktrees\t-1"), "C:/Users/me/dev/repo/.worktrees/t-1");
    }
}
