// src-tauri/src/session/agy_trust.rs
//
// agy(Antigravity CLI) 폴더 신뢰. agy는 신뢰 목록(`~/.gemini/antigravity-cli/settings.json`의
// `trustedWorkspaces`, 정확히 같은 경로만 — 상위 폴더가 있어도 묻는다)에 없는 폴더에서 처음 뜨면
// "Do you trust the contents of this project?"를 띄운다. 기본값이 "Yes"라 업무 보내기가 넣은
// 첫 프롬프트의 Enter가 그 대화상자를 받아 폴더를 신뢰해 버리고 프롬프트는 사라진다(1.5.19 실측).
// 업무 보내기는 사람이 그 폴더에 agy를 띄우라고 시킨 것이므로 띄우기 전에 앱이 목록에 넣는다
// (2026-11-29 결정). 파일을 읽지 못하면 손대지 않는다(사용자 파일 보존 우선).

use std::io;
use std::path::{Path, PathBuf};

use serde_json::{Map, Value};

const TRUSTED_KEY: &str = "trustedWorkspaces";

/// 프로덕션 경로: `~/.gemini/antigravity-cli/settings.json`.
pub fn default_settings_file() -> PathBuf {
    PathBuf::from(crate::session::manager::home_dir())
        .join(".gemini")
        .join("antigravity-cli")
        .join("settings.json")
}

/// `cwd`를 agy 신뢰 목록에 넣는다. 새로 넣었으면 true, 이미 있었으면 false.
/// 파일이 없으면 이 키 하나로 만든다. 파싱에 실패하거나 모양이 다르면 쓰지 않고 오류를 돌려준다.
pub fn ensure_trusted(settings_file: &Path, cwd: &str) -> io::Result<bool> {
    let cwd = cwd.trim();
    if cwd.is_empty() || !Path::new(cwd).is_absolute() {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "cwd must be an absolute path"));
    }
    let original = match std::fs::read(settings_file) {
        Ok(bytes) => Some(bytes),
        Err(e) if e.kind() == io::ErrorKind::NotFound => None,
        Err(e) => return Err(e),
    };
    let mut root: Map<String, Value> = match &original {
        None => Map::new(),
        Some(bytes) => {
            // agy는 BOM 붙은 파일도 읽는다(1.5.x 변경 기록). 우리도 같이 받는다.
            let bytes = bytes.strip_prefix("\u{feff}".as_bytes()).unwrap_or(bytes);
            match serde_json::from_slice::<Value>(bytes) {
                Ok(Value::Object(map)) => map,
                Ok(_) => return Err(invalid("top level is not an object")),
                Err(e) => return Err(invalid(&e.to_string())),
            }
        }
    };
    let list = root.entry(TRUSTED_KEY).or_insert_with(|| Value::Array(Vec::new()));
    let Value::Array(items) = list else {
        return Err(invalid("trustedWorkspaces is not an array"));
    };
    if items.iter().any(|v| v.as_str() == Some(cwd)) {
        return Ok(false);
    }
    items.push(Value::String(cwd.to_string()));
    if let Some(parent) = settings_file.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let bytes = serde_json::to_vec_pretty(&Value::Object(root))?;
    write_atomic_keeping_mode(settings_file, &bytes, original.is_some())?;
    Ok(true)
}

fn invalid(why: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, format!("agy settings left untouched: {why}"))
}

/// tmp→rename 원자 쓰기. 원래 파일의 권한(agy는 0600으로 만든다)을 그대로 둔다. 새 파일도 0600.
fn write_atomic_keeping_mode(file: &Path, bytes: &[u8], existed: bool) -> io::Result<()> {
    let name = file.file_name().and_then(|n| n.to_str()).unwrap_or("settings.json");
    let tmp = file.with_file_name(format!("{name}.tmp-{}", uuid::Uuid::new_v4()));
    std::fs::write(&tmp, bytes)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = if existed { std::fs::metadata(file).map(|m| m.permissions().mode() & 0o777).unwrap_or(0o600) } else { 0o600 };
        if let Err(e) = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(mode)) {
            let _ = std::fs::remove_file(&tmp);
            return Err(e);
        }
    }
    #[cfg(not(unix))]
    let _ = existed;
    if let Err(e) = std::fs::rename(&tmp, file) {
        let _ = std::fs::remove_file(&tmp);
        return Err(e);
    }
    Ok(())
}

// 경로 예시가 POSIX 절대 경로다.
#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use serde_json::json;

    fn scratch() -> PathBuf {
        std::env::temp_dir().join(format!("agent-office-agy-trust-{}", uuid::Uuid::new_v4())).join("settings.json")
    }

    fn read(file: &Path) -> Value {
        serde_json::from_slice(&std::fs::read(file).unwrap()).unwrap()
    }

    #[test]
    fn adds_the_folder_once_and_keeps_other_settings() {
        let file = scratch();
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        let before = json!({ "model": "Gemini", "permissions": { "allow": ["command(ls)"] }, "trustedWorkspaces": ["/a"] });
        std::fs::write(&file, serde_json::to_vec_pretty(&before).unwrap()).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o600)).unwrap();
        }

        assert!(ensure_trusted(&file, "/a/b").unwrap());
        assert!(!ensure_trusted(&file, "/a/b").unwrap(), "already trusted");
        assert!(!ensure_trusted(&file, "/a").unwrap());
        let after = read(&file);
        assert_eq!(after["trustedWorkspaces"], json!(["/a", "/a/b"]));
        assert_eq!(after["model"], "Gemini");
        assert_eq!(after["permissions"]["allow"][0], "command(ls)");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
        }
        let _ = std::fs::remove_dir_all(file.parent().unwrap());
    }

    #[test]
    fn creates_a_missing_file_and_refuses_to_touch_a_broken_one() {
        let file = scratch();
        assert!(ensure_trusted(&file, "/w").unwrap());
        assert_eq!(read(&file), json!({ "trustedWorkspaces": ["/w"] }));

        std::fs::write(&file, b"{ not json").unwrap();
        assert!(ensure_trusted(&file, "/x").is_err());
        assert_eq!(std::fs::read(&file).unwrap(), b"{ not json");

        std::fs::write(&file, br#"{"trustedWorkspaces":"/w"}"#).unwrap();
        assert!(ensure_trusted(&file, "/x").is_err());
        assert!(ensure_trusted(&file, "relative/path").is_err());
        let _ = std::fs::remove_dir_all(file.parent().unwrap());
    }
}
