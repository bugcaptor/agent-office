// src-tauri/src/webdash/audit.rs
//
// 웹 상태판 접속 기록(`web-dash-audit.jsonl`, 0600). 기기 등록·허용·거부·해제, 등급 변경, 새 주소 접속,
// 인증 실패·차단, 등급·기능 때문에 거절한 요청, 웹에서 실행된 쓰기 요청을 한 줄씩 남긴다.
// 설정 화면이 최근 것을 보여 준다. `MAX_BYTES`를 넘으면 `.1`로 한 번 밀어 둔다.
use std::io::Write;
use std::net::IpAddr;
use std::path::PathBuf;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use crate::httpapi::set_owner_only;
use crate::types::now_ms;

pub const AUDIT_FILE: &str = "web-dash-audit.jsonl";
const MAX_BYTES: u64 = 512 * 1024;
const DETAIL_CHARS: usize = 200;

/// 기록 한 줄. TS `WebDashAuditEntry` 미러.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditEntry {
    pub at: u64,
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ip: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

pub struct Audit {
    path: PathBuf,
    lock: Mutex<()>,
}

impl Audit {
    pub fn new(data_dir: &std::path::Path) -> Self {
        Self { path: data_dir.join(AUDIT_FILE), lock: Mutex::new(()) }
    }

    pub fn record(&self, kind: &str, device: Option<&str>, ip: Option<IpAddr>, detail: Option<&str>) {
        let entry = AuditEntry {
            at: now_ms(),
            kind: kind.to_string(),
            device: device.map(str::to_string),
            ip: ip.map(|i| i.to_string()),
            detail: detail.map(|d| d.chars().filter(|c| !c.is_control()).take(DETAIL_CHARS).collect()),
        };
        let Ok(mut line) = serde_json::to_string(&entry) else { return };
        line.push('\n');
        let _guard = self.lock.lock().unwrap();
        if let Some(dir) = self.path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        if std::fs::metadata(&self.path).is_ok_and(|m| m.len() > MAX_BYTES) {
            let _ = std::fs::rename(&self.path, self.path.with_extension("jsonl.1"));
        }
        let fresh = !self.path.exists();
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&self.path) {
            let _ = f.write_all(line.as_bytes());
        }
        if fresh {
            set_owner_only(&self.path);
        }
    }

    /// 최근 기록(새것이 앞).
    pub fn recent(&self, limit: usize) -> Vec<AuditEntry> {
        let _guard = self.lock.lock().unwrap();
        let text = std::fs::read_to_string(&self.path).unwrap_or_default();
        let mut out: Vec<AuditEntry> = text.lines().rev().filter_map(|l| serde_json::from_str(l).ok()).take(limit).collect();
        if out.len() < limit {
            let older = std::fs::read_to_string(self.path.with_extension("jsonl.1")).unwrap_or_default();
            out.extend(older.lines().rev().filter_map(|l| serde_json::from_str(l).ok()).take(limit - out.len()));
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn records_newest_first_and_rotates() {
        let dir = std::env::temp_dir().join(format!("webdash-audit-{}", uuid::Uuid::new_v4()));
        let a = Audit::new(&dir);
        a.record("pair-request", None, Some("10.0.0.1".parse().unwrap()), Some("iPhone\u{7}"));
        a.record("revoke", Some("iPhone"), None, None);
        let r = a.recent(10);
        assert_eq!(r.len(), 2);
        assert_eq!(r[0].kind, "revoke");
        assert_eq!(r[1].detail.as_deref(), Some("iPhone"), "제어 문자는 뺀다");
        assert_eq!(r[1].ip.as_deref(), Some("10.0.0.1"));
        // 크기를 넘기면 밀어 두고, 읽을 때 앞 파일까지 본다.
        std::fs::write(dir.join(AUDIT_FILE), "x".repeat(MAX_BYTES as usize + 1) + "\n").unwrap();
        a.record("op", None, None, Some("POST /x"));
        assert!(dir.join("web-dash-audit.jsonl.1").exists());
        assert_eq!(a.recent(1)[0].kind, "op");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
