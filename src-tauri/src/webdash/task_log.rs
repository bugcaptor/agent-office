// src-tauri/src/webdash/task_log.rs
//
// 지난 업무의 대화 로그. 업무를 눌러 그 업무가 진행된 대화를 웹 상태판·앱 대화 보기와 같은 모양으로 본다.
//
//   업무(`WorkItem::session_ids`, 터미널 세션 id)
//     → 세션 로그 파일(`session_log::store`, 캐릭터 폴더 아래 `<시각>-<sid8>.log`)
//     → 그 안의 전사 연결 마커(`[claude 전사 연결: <경로>]`, `agent_transcript::link_marker`)
//     → CLI 전사(JSONL)를 처음부터 읽어 같은 로그 항목으로(`log::LogCache::read_history`)
//
// 로그 수집기 안에서 이 업무는 `task~<업무 id>`라는 이름을 쓴다. 웹 `/api/log/<이름>`과 앱 `chat_view_log`가
// 이 이름을 알아보고 여기로 넘기므로, 두 화면은 캐릭터 로그를 그리던 코드를 그대로 쓰고 이미지·파일 받기도
// 같은 이름으로 된다. 캐릭터 id에는 `~`가 들어가지 않는다.
//
// 거르기: 마커는 세션 로그 수집기가 붙은 전사마다 남긴다. 이 기능 전에 쓰인 로그에는 세션을 띄우기 전에 끝난
// 전사(앞 세션, 같은 폴더의 옛 Codex 대화)도 마커가 남았으므로 그 세션 시작 뒤에 쓰인 파일만 쓴다. 업무에
// 실행 CLI가 정해져 있으면 그 CLI 전사만 쓴다. 정해져 있지 않으면 세션마다 Claude 전사가 있을 때 그것만 쓴다 —
// Claude 전사는 훅이 이 캐릭터 세션이라고 알려 준 파일이지만 Codex·Pi는 작업 폴더로만 찾아, 같은 폴더에서
// 다른 캐릭터가 돌린 대화나 에이전트가 하위 실행으로 띄운 `codex exec` 대화까지 붙는다.
//
// 한계: 세션 로그 기록을 끈 채 돈 세션, 보존 기간(30일)이 지나 지워진 로그, 세션 로그 수집기가 다루지 않는
// CLI(Antigravity·Kilo)는 대화를 찾지 못한다. 그 업무는 붙은 전사가 없다(attached=false)로 보인다.
use std::collections::HashSet;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};

use super::log::{HistoryFile, LogCache, LogPage};
use crate::control::ControlContext;
use crate::session_log::agent_transcript::parse_link_marker;
use crate::session_log::store::{self, FoundLog};
use crate::types::{WorkCli, WorkItem};

/// 로그 수집기 안에서 지난 업무를 가리키는 이름의 머리.
pub const KEY_PREFIX: &str = "task~";

/// 업무 대화 로그 이름(`task~<id>`)이면 업무 id.
pub fn task_id_of(key: &str) -> Option<&str> {
    key.strip_prefix(KEY_PREFIX).filter(|id| !id.is_empty())
}

/// 마커를 찾느라 세션 로그 한 파일에서 읽는 최대 바이트. 로그가 이보다 길면 앞부분만 본다 — 마커는
/// 전사에 처음 붙을 때 남으므로 대개 앞쪽에 있다.
const MAX_SCAN_BYTES: u64 = 64 * 1024 * 1024;
/// 훅이 캐릭터 세션을 알려 주는 전사 소스(`agent_transcript::claude`).
const CLAUDE: &str = "claude";
/// 세션 시작 시각과 전사 마지막 쓰기 사이에 두는 여유(시계·파일시스템 해상도).
const SINCE_SLACK_MS: u64 = 2_000;

/// 업무의 대화 로그 한 쪽. 업무가 없으면 `unknown-task`.
pub fn read(
    ctl: &ControlContext,
    logs: &LogCache,
    key: &str,
    after: Option<u64>,
    epoch: Option<u64>,
) -> Result<LogPage, String> {
    let task_id = task_id_of(key).ok_or("unknown-task")?;
    let items = ctl.work_panels.load_work_items()?;
    let item = items.iter().find(|i| i.id == task_id).ok_or("unknown-task")?;
    let root = store::root_for(&ctl.app_data_dir);
    let (cwd, files) = transcripts_of(&root, item);
    let cwd = cwd.unwrap_or_else(crate::session::manager::home_dir);
    Ok(logs.read_history(key, &cwd, files, after, epoch))
}

/// 업무가 붙었던 전사 파일들(오래된 것부터)과 첫 세션의 작업 폴더.
pub fn transcripts_of(root: &Path, item: &WorkItem) -> (Option<String>, Vec<HistoryFile>) {
    let cli = item.agent.as_ref().and_then(|a| transcript_label(&a.cli));
    let logs: Vec<FoundLog> = item.session_ids.iter().filter_map(|sid| store::find_session_log_any(root, sid)).collect();
    let cwd = logs.iter().find_map(|l| l.cwd.clone());
    (cwd, linked_transcripts(&logs, cli))
}

/// 업무 실행 CLI → 전사 소스 이름(`TranscriptSource::label`). 세션 로그가 전사를 받지 않는 CLI는 None.
fn transcript_label(cli: &WorkCli) -> Option<&'static str> {
    match cli {
        WorkCli::Claude => Some("claude"),
        WorkCli::Codex => Some("codex"),
        WorkCli::Pi => Some("pi"),
        WorkCli::Agy => Some("agy"),
        WorkCli::Kilo => None,
    }
}

/// 세션 로그들의 연결 마커 → 쓸 전사 파일들. 같은 파일(리줌으로 이어 쓴 전사)은 한 번만, 마지막 쓰기 순으로.
fn linked_transcripts(logs: &[FoundLog], cli: Option<&str>) -> Vec<HistoryFile> {
    let mut seen = HashSet::new();
    let mut out: Vec<(u64, HistoryFile)> = Vec::new();
    for log in logs {
        let since = log.started_at.map(|ms| ms.saturating_sub(SINCE_SLACK_MS));
        let mut found: Vec<(u64, HistoryFile)> = Vec::new();
        for (label, path) in markers(&log.path) {
            if cli.is_some_and(|c| c != label) || found.iter().any(|(_, f)| f.path == path) {
                continue;
            }
            let Some(modified) = modified_ms(&path) else {
                continue;
            };
            if since.is_some_and(|s| modified < s) {
                continue;
            }
            found.push((modified, HistoryFile { label, path }));
        }
        if cli.is_none() && found.iter().any(|(_, f)| f.label == CLAUDE) {
            found.retain(|(_, f)| f.label == CLAUDE);
        }
        out.extend(found.into_iter().filter(|(_, f)| seen.insert(f.path.clone())));
    }
    out.sort_by_key(|(at, _)| *at);
    out.into_iter().map(|(_, f)| f).collect()
}

/// 세션 로그 한 파일의 전사 연결 마커들(나온 순서대로).
fn markers(path: &Path) -> Vec<(String, PathBuf)> {
    let Ok(file) = std::fs::File::open(path) else {
        return Vec::new();
    };
    let mut reader = BufReader::new(std::io::Read::take(file, MAX_SCAN_BYTES));
    let mut out = Vec::new();
    let mut buf = Vec::new();
    loop {
        buf.clear();
        match reader.read_until(b'\n', &mut buf) {
            Ok(0) | Err(_) => break,
            Ok(_) => {}
        }
        if buf.first() != Some(&b'[') {
            continue;
        }
        let line = String::from_utf8_lossy(&buf);
        if let Some((label, path)) = parse_link_marker(line.trim_end_matches(['\n', '\r'])) {
            out.push((label.to_string(), PathBuf::from(path)));
        }
    }
    out
}

fn modified_ms(path: &Path) -> Option<u64> {
    let t = std::fs::metadata(path).ok()?.modified().ok()?;
    Some(t.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as u64)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::session_log::agent_transcript::link_marker;

    fn work_item(id: &str, sessions: &[&str], cli: Option<WorkCli>) -> WorkItem {
        let mut v = serde_json::json!({
            "id": id, "title": "t", "body": "", "status": "done", "order": 0.0,
            "sessionIds": sessions, "createdAt": 0, "updatedAt": 0,
        });
        if let Some(cli) = cli {
            v["agent"] = serde_json::json!({ "cli": cli });
        }
        serde_json::from_value(v).unwrap()
    }

    fn write_log(root: &Path, agent: &str, sid: &str, started: &str, body: &str) {
        let dir = root.join(agent);
        std::fs::create_dir_all(&dir).unwrap();
        let header = format!(
            "{}\n# agentId: {agent}\n# sessionId: {sid}\n# cwd: /work/{agent}\n# started: {started}\n\n",
            store::HEADER_MAGIC
        );
        std::fs::write(dir.join(format!("20261209-100000-{}.log", store::short_session_id(sid))), header + body).unwrap();
    }

    fn set_mtime(path: &Path, ms: u64) {
        let t = std::time::UNIX_EPOCH + std::time::Duration::from_millis(ms);
        std::fs::File::options().write(true).open(path).unwrap().set_modified(t).unwrap();
    }

    #[test]
    fn marker_round_trips_and_rejects_other_lines() {
        let line = link_marker("claude", Path::new("/a b/세션.jsonl"));
        assert_eq!(parse_link_marker(&line), Some(("claude", "/a b/세션.jsonl")));
        assert_eq!(parse_link_marker("[claude 전사 연결: ]"), None);
        assert_eq!(parse_link_marker("echo [x 전사 연결: /p]"), None);
        assert_eq!(parse_link_marker("[a b 전사 연결: /p]"), None);
        assert_eq!(task_id_of("task~t-1"), Some("t-1"));
        assert_eq!(task_id_of("task~"), None);
        assert_eq!(task_id_of("agent-1"), None);
    }

    /// 세션 로그 두 개(다른 캐릭터 폴더)에 흩어진 마커에서, 세션 시작 전에 끝난 전사·다른 CLI 전사는 빼고
    /// 리줌으로 겹친 파일은 한 번만, 마지막 쓰기 순으로 고른다.
    #[test]
    fn picks_transcripts_written_during_the_tasks_sessions() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("logs");
        let t = |name: &str| {
            let p = dir.path().join(name);
            std::fs::write(&p, "{}\n").unwrap();
            p
        };
        let old = t("old.jsonl");
        let first = t("first.jsonl");
        let second = t("second.jsonl");
        let other = t("rollout.jsonl");
        // 2026-12-09T01:00:00Z, 02:00:00Z
        let s1 = 1_796_778_000_000u64;
        let s2 = s1 + 3_600_000;
        set_mtime(&old, s1 - 60_000);
        set_mtime(&first, s1 + 10_000);
        set_mtime(&second, s2 + 10_000);
        set_mtime(&other, s1 + 20_000);
        let m = |label: &str, p: &Path| link_marker(label, p) + "\n";
        write_log(&root, "a1", "11111111-aaaa", "2026-12-09T01:00:00Z",
            &format!("$ claude\n{}{}{}", m("claude", &old), m("claude", &first), m("codex", &other)));
        write_log(&root, "a2", "22222222-bbbb", "2026-12-09T02:00:00Z",
            &format!("{}{}", m("claude", &second), m("claude", &first)));
        // 짧은 id가 같은 다른 세션은 헤더로 거른다.
        write_log(&root, "a3", "11111111-cccc", "2026-12-09T01:00:00Z", &m("claude", &other));

        let item = work_item("w", &["11111111-aaaa", "22222222-bbbb", "missing"], Some(WorkCli::Claude));
        let (cwd, files) = transcripts_of(&root, &item);
        assert_eq!(cwd.as_deref(), Some("/work/a1"));
        assert_eq!(files.iter().map(|f| f.path.clone()).collect::<Vec<_>>(), [first.clone(), second.clone()]);

        // 실행 CLI를 모르면 세션에 Claude 전사가 있을 때 그것만 쓴다(폴더로 찾은 Codex 대화는 남의 것일 수 있다).
        let any = work_item("w", &["11111111-aaaa"], None);
        let (_, files) = transcripts_of(&root, &any);
        assert_eq!(files.iter().map(|f| &f.path).collect::<Vec<_>>(), [&first]);
        // Claude 전사가 없는 세션(Codex 캐릭터)은 Codex 전사를 쓴다. 업무 CLI가 Codex면 Claude 전사는 뺀다.
        write_log(&root, "a4", "44444444-dddd", "2026-12-09T01:00:00Z", &m("codex", &other));
        let (_, files) = transcripts_of(&root, &work_item("w", &["44444444-dddd"], None));
        assert_eq!(files.iter().map(|f| f.label.as_str()).collect::<Vec<_>>(), ["codex"]);
        let (_, files) = transcripts_of(&root, &work_item("w", &["11111111-aaaa"], Some(WorkCli::Codex)));
        assert_eq!(files.iter().map(|f| &f.path).collect::<Vec<_>>(), [&other]);
    }
}
