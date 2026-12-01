// src-tauri/src/session_log/agent_transcript/pi.rs
//
// Pi(pi.dev) 전사 소스. pi는 세션마다
// `~/.pi/agent/sessions/--<cwd의 /·\·:를 -로>--/<시각>_<id>.jsonl`을 남긴다(pi 1.7.0
// session-manager `getDefaultSessionDirPath`). 같은 폴더의 가장 최근 파일을 따라간다
// (Codex 소스와 같은 결 — 훅이 경로를 알려 주지 않는다).
//
// 줄 모양(pi 1.7.0 실측, session-format v3):
//   {"type":"session","version":3,"id":"…","cwd":"/w"}
//   {"type":"message","message":{"role":"user","content":[{"type":"text","text":"…"},{"type":"image","data":"…","mimeType":"image/png"}]}}
//   {"type":"message","message":{"role":"assistant","content":[{"type":"text"},{"type":"thinking"},{"type":"toolCall","id":"…","name":"read","arguments":{"path":"…"}}],"stopReason":"…","errorMessage":"…"}}
//   {"type":"message","message":{"role":"toolResult","toolCallId":"…","toolName":"read","content":[{"type":"text","text":"Read image file [image/png]"},{"type":"image",…}],"isError":false}}
//   {"type":"message","message":{"role":"bashExecution","command":"ls","output":"…","exitCode":0}}
// thinking·system·custom·요약 메시지는 항목으로 만들지 않는다.

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use serde_json::Value;

use super::{str_of, ItemImage, ItemRole, TranscriptItem, TranscriptSource};

/// 이보다 오래 조용한 세션 파일에는 붙지 않는다(Codex 소스와 같은 창).
const LIVE_WINDOW: Duration = Duration::from_secs(30 * 60);
/// 같은 폴더를 다시 훑기 전 최소 간격.
const RESCAN_EVERY: Duration = Duration::from_secs(5);

pub struct PiSource {
    sessions_root: PathBuf,
    paths: super::ImagePaths,
    last_scan: Option<(SystemTime, String, Option<PathBuf>)>,
}

impl PiSource {
    pub fn new(sessions_root: PathBuf) -> Self {
        Self { sessions_root, paths: Default::default(), last_scan: None }
    }

    fn newest_for(&self, cwd: &str, now: SystemTime) -> Option<PathBuf> {
        let dir = self.sessions_root.join(session_dir_name(cwd));
        let mut best: Option<(SystemTime, PathBuf)> = None;
        for entry in std::fs::read_dir(dir).ok()?.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("jsonl") {
                continue;
            }
            let Ok(modified) = entry.metadata().and_then(|m| m.modified()) else {
                continue;
            };
            if now.duration_since(modified).is_ok_and(|age| age > LIVE_WINDOW) {
                continue;
            }
            if best.as_ref().is_none_or(|(t, _)| modified > *t) {
                best = Some((modified, path));
            }
        }
        best.map(|(_, p)| p)
    }
}

/// pi가 cwd로 짓는 세션 폴더 이름: 앞 구분자 하나를 떼고 `/`·`\`·`:`를 `-`로, 앞뒤에 `--`.
fn session_dir_name(cwd: &str) -> String {
    let trimmed = cwd.strip_prefix(['/', '\\']).unwrap_or(cwd);
    let body: String = trimmed.chars().map(|c| if matches!(c, '/' | '\\' | ':') { '-' } else { c }).collect();
    format!("--{body}--")
}

impl TranscriptSource for PiSource {
    fn label(&self) -> &'static str {
        "pi"
    }

    fn locate(&mut self, _agent_id: &str, cwd: &str) -> Option<PathBuf> {
        if cwd.is_empty() {
            return None;
        }
        let now = SystemTime::now();
        if let Some((at, scanned, cached)) = &self.last_scan {
            if scanned == cwd && now.duration_since(*at).unwrap_or_default() < RESCAN_EVERY {
                return cached.clone();
            }
        }
        // 붙어 있던 파일이 창(30분)보다 오래 조용해도 더 새 파일이 없으면 놓지 않는다 —
        // 쉬는 세션이 떨어져 나가지 않게(놓친 대상은 수집기가 뗀다).
        let kept = self.last_scan.take().filter(|(_, scanned, _)| scanned == cwd).and_then(|(_, _, p)| p);
        let found = self.newest_for(cwd, now).or_else(|| kept.filter(|p| p.is_file()));
        self.last_scan = Some((now, cwd.to_string(), found.clone()));
        found
    }

    fn parse(&self, raw: &str) -> Vec<TranscriptItem> {
        serde_json::from_str::<Value>(raw).map(|v| parse_entry(&v, &self.paths)).unwrap_or_default()
    }
}

fn parse_entry(v: &Value, paths: &super::ImagePaths) -> Vec<TranscriptItem> {
    if str_of(v, "type") != "message" {
        return Vec::new();
    }
    let Some(m) = v.get("message") else {
        return Vec::new();
    };
    let content = m.get("content");
    match str_of(m, "role") {
        "user" => {
            let mut out = Vec::new();
            match content {
                Some(Value::String(s)) if !s.trim().is_empty() => out.push(TranscriptItem::speech(ItemRole::User, s.trim())),
                Some(Value::Array(blocks)) => {
                    let text = joined_text(blocks);
                    if !text.is_empty() {
                        out.push(TranscriptItem::speech(ItemRole::User, text));
                    }
                    out.extend(blocks.iter().filter_map(image_block).map(|img| TranscriptItem::image(ItemRole::User, img)));
                }
                _ => {}
            }
            out
        }
        "assistant" => {
            let mut out = Vec::new();
            for b in content.and_then(Value::as_array).into_iter().flatten() {
                match str_of(b, "type") {
                    "text" => {
                        let text = str_of(b, "text").trim();
                        if !text.is_empty() {
                            out.push(TranscriptItem::speech(ItemRole::Assistant, text));
                        }
                    }
                    "toolCall" => {
                        let name = str_of(b, "name");
                        let args = b.get("arguments").unwrap_or(&Value::Null);
                        if let (Some(id), Some(path)) = (b.get("id").and_then(Value::as_str), args.get("path").and_then(Value::as_str)) {
                            if name == "read" {
                                paths.remember(id, path);
                            }
                        }
                        out.push(TranscriptItem::tool_use((!name.is_empty()).then(|| name.to_string()), args_text(args)));
                    }
                    _ => {}
                }
            }
            // 모델 호출이 실패한 턴(로그인 만료·API 오류)은 빈 응답에 오류만 남는다.
            if str_of(m, "stopReason") == "error" {
                let error = str_of(m, "errorMessage").trim();
                if !error.is_empty() {
                    out.push(TranscriptItem::tool_result(error, true));
                }
            }
            out
        }
        "toolResult" => {
            let blocks = content.and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]);
            let failed = m.get("isError").and_then(Value::as_bool).unwrap_or(false);
            let mut out = Vec::new();
            let text = joined_text(blocks);
            if !text.is_empty() {
                out.push(TranscriptItem::tool_result(text, failed));
            }
            out.extend(blocks.iter().filter_map(image_block).map(|img| TranscriptItem::image(ItemRole::User, img)));
            super::attach_sources(&mut out, m.get("toolCallId").and_then(Value::as_str).and_then(|id| paths.get(id)));
            out
        }
        // 사람이 `!`로 직접 돌린 셸 명령.
        "bashExecution" => {
            let mut out = vec![TranscriptItem::tool_use(Some("bash".into()), str_of(m, "command"))];
            let output = str_of(m, "output").trim_end();
            let failed = m.get("exitCode").and_then(Value::as_i64).is_some_and(|c| c != 0);
            if !output.is_empty() {
                out.push(TranscriptItem::tool_result(output, failed));
            }
            out
        }
        _ => Vec::new(),
    }
}

fn joined_text(blocks: &[Value]) -> String {
    blocks
        .iter()
        .filter(|b| str_of(b, "type") == "text")
        .map(|b| str_of(b, "text").trim())
        .filter(|t| !t.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

/// `{type:"image", data, mimeType}` 블록의 이미지.
fn image_block(b: &Value) -> Option<ItemImage> {
    if str_of(b, "type") != "image" {
        return None;
    }
    ItemImage::new(b.get("mimeType")?.as_str()?, b.get("data")?.as_str()?)
}

/// 도구 인자 → 한 덩어리 글. 뜻이 서는 값(명령·경로·검색어)이 있으면 그것, 없으면 null을 뺀 JSON.
fn args_text(args: &Value) -> String {
    let Some(obj) = args.as_object() else {
        return String::new();
    };
    for key in ["command", "path", "pattern", "query", "url", "prompt"] {
        if let Some(value) = obj.get(key).and_then(Value::as_str).map(str::trim).filter(|v| !v.is_empty()) {
            return value.to_string();
        }
    }
    let rest: serde_json::Map<String, Value> =
        obj.iter().filter(|(_, v)| !v.is_null()).map(|(k, v)| (k.clone(), v.clone())).collect();
    if rest.is_empty() {
        String::new()
    } else {
        Value::Object(rest).to_string()
    }
}

/// pi 설정 폴더(`PI_CODING_AGENT_DIR`, 없으면 `~/.pi/agent`)의 sessions.
fn default_sessions_root() -> PathBuf {
    let agent_dir = match std::env::var_os("PI_CODING_AGENT_DIR").filter(|v| !v.is_empty()) {
        Some(dir) => PathBuf::from(dir),
        None => Path::new(&crate::session::manager::home_dir()).join(".pi").join("agent"),
    };
    agent_dir.join("sessions")
}

/// pi 소스를 만든다. 세션 폴더가 아직 없어도 만든다 — 처음 띄운 pi가 곧 만든다.
pub fn source() -> Option<Box<dyn TranscriptSource>> {
    Some(Box::new(PiSource::new(default_sessions_root())))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::session_log::agent_transcript::ItemKind;

    fn parse_all(lines: &[&str]) -> Vec<TranscriptItem> {
        let paths = super::super::ImagePaths::default();
        lines.iter().flat_map(|l| parse_entry(&serde_json::from_str(l).unwrap(), &paths)).collect()
    }

    #[test]
    fn session_dir_name_matches_pi() {
        assert_eq!(session_dir_name("/Volumes/ssd4tb/dev/agent-office"), "--Volumes-ssd4tb-dev-agent-office--");
        assert_eq!(session_dir_name("/private/tmp/x/-Volumes-a"), "--private-tmp-x--Volumes-a--");
        assert_eq!(session_dir_name("C:\\Users\\me\\dev"), "--C--Users-me-dev--");
    }

    /// pi 1.7.0 실측 턴: 그림 읽기 + bash + 답.
    #[test]
    fn a_real_turn_yields_prompt_tools_image_and_answer() {
        let items = parse_all(&[
            r#"{"type":"session","version":3,"id":"s","cwd":"/w"}"#,
            r#"{"type":"message","message":{"role":"system","content":"","sections":{}}}"#,
            r#"{"type":"message","message":{"role":"user","content":[{"type":"text","text":"Open red.png"}]}}"#,
            r#"{"type":"message","message":{"role":"assistant","content":[{"type":"thinking","thinking":"hmm"},{"type":"toolCall","id":"t1","name":"read","arguments":{"path":"/w/red.png","offset":null,"limit":null}},{"type":"toolCall","id":"t2","name":"bash","arguments":{"command":"echo hi","timeout":null}}],"stopReason":"toolUse"}}"#,
            r#"{"type":"message","message":{"role":"toolResult","toolCallId":"t1","toolName":"read","content":[{"type":"text","text":"Read image file [image/png]"},{"type":"image","data":"iVBORw0KGgo=","mimeType":"image/png"}],"isError":false}}"#,
            r#"{"type":"message","message":{"role":"toolResult","toolCallId":"t2","toolName":"bash","content":[{"type":"text","text":"hi\n"}],"isError":false}}"#,
            r#"{"type":"message","message":{"role":"assistant","content":[{"type":"text","text":"Red."}],"stopReason":"stop"}}"#,
        ]);
        let kinds: Vec<_> = items.iter().map(|i| (i.role, i.kind)).collect();
        assert_eq!(
            kinds,
            vec![
                (ItemRole::User, ItemKind::Text),
                (ItemRole::Assistant, ItemKind::ToolUse),
                (ItemRole::Assistant, ItemKind::ToolUse),
                (ItemRole::User, ItemKind::ToolResult),
                (ItemRole::User, ItemKind::Image),
                (ItemRole::User, ItemKind::ToolResult),
                (ItemRole::Assistant, ItemKind::Text),
            ]
        );
        assert_eq!(items[1].tool_name.as_deref(), Some("read"));
        assert_eq!(items[1].text, "/w/red.png");
        assert_eq!(items[2].text, "echo hi");
        let image = items[4].image.as_ref().unwrap();
        assert_eq!(image.media_type, "image/png");
        assert_eq!(image.source.as_deref(), Some("/w/red.png"));
        assert_eq!(items[5].text, "hi");
        assert_eq!(items[6].text, "Red.");
    }

    #[test]
    fn pasted_images_failed_calls_and_bang_commands() {
        let items = parse_all(&[
            r#"{"type":"message","message":{"role":"user","content":[{"type":"text","text":"look"},{"type":"image","data":"AAAA","mimeType":"image/jpeg"},{"type":"image","data":"<svg/>","mimeType":"image/svg+xml"}]}}"#,
            r#"{"type":"message","message":{"role":"assistant","content":[],"stopReason":"error","errorMessage":"OAuth refresh failed"}}"#,
            r#"{"type":"message","message":{"role":"bashExecution","command":"false","output":"nope\n","exitCode":1}}"#,
            r#"{"type":"message","message":{"role":"custom","customType":"x","content":"hidden","display":false}}"#,
            r#"{"type":"model_change","provider":"anthropic","modelId":"m"}"#,
        ]);
        assert_eq!(items.len(), 5);
        assert_eq!(items[0].text, "look");
        assert_eq!(items[1].kind, ItemKind::Image);
        assert_eq!(items[2], TranscriptItem::tool_result("OAuth refresh failed", true));
        assert_eq!(items[3].tool_name.as_deref(), Some("bash"));
        assert_eq!(items[4], TranscriptItem::tool_result("nope", true));
    }

    #[test]
    fn locate_follows_the_newest_session_file_of_this_cwd() {
        let root = std::env::temp_dir().join(format!("agent-office-pi-src-test-{}", uuid::Uuid::new_v4()));
        let dir = root.join(session_dir_name("/w/proj"));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::create_dir_all(root.join(session_dir_name("/w/other"))).unwrap();
        std::fs::write(root.join(session_dir_name("/w/other")).join("b.jsonl"), "{}\n").unwrap();
        let old = dir.join("a.jsonl");
        std::fs::write(&old, "{}\n").unwrap();
        std::thread::sleep(Duration::from_millis(20));
        let new = dir.join("b.jsonl");
        std::fs::write(&new, "{}\n").unwrap();
        let mut source = PiSource::new(root.clone());
        assert_eq!(source.locate("a", "/w/proj"), Some(new));
        assert_eq!(source.locate("a", "/w/none"), None);
        let _ = std::fs::remove_dir_all(&root);
    }
}
