// src-tauri/src/session_log/agent_transcript/codex.rs
//
// Codex 전사 소스. `<CODEX_HOME|~/.codex>/sessions/<YYYY>/<MM>/<DD>/rollout-*.jsonl`.
//
// Claude와 달리 Codex 세션 ID를 훅으로 받는 경로가 없다. 대신 rollout 파일
// 첫 줄(`session_meta`)에 `cwd`와 스레드 신원이 들어 있어 그것으로 고른다:
//
//   - `cwd`가 이 세션의 작업 폴더와 같고,
//   - 부모 스레드(`parent_thread_id`)가 없고(서브에이전트·guardian_review 등
//     서브스레드는 부모에 딸린 별도 파일 — `observer/codex_usage.rs`의
//     `read_head_meta`와 같은 기준. 옛 rollout을 위해 `thread_source ==
//     "subagent"`도 함께 거른다),
//   - 최근에 쓰인(=살아 있는) 파일 중 가장 새 것.
//
// 한계: 같은 폴더에서 agent-office 밖의 터미널로 codex를 돌리면 그 대화가 이
// 캐릭터 로그에 붙을 수 있다. 캐릭터-폴더가 1:1인 이 앱의 사용 방식에서는
// 실질적으로 드물고, 대신 세션 ID 추적 배선 없이 동작한다.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use serde_json::Value;

use super::{
    clamp_value, compact_json_brief, ItemImage, ItemRole, TranscriptItem, TranscriptSource,
};

/// 이보다 오래 쓰이지 않은 rollout은 "이미 끝난 세션"으로 보고 붙지 않는다.
const LIVE_WINDOW: Duration = Duration::from_secs(30 * 60);
/// 날짜 디렉터리를 다시 훑는 최소 간격. claude와 달리 세션 ID가 없어 매번
/// 디렉터리를 읽어야 하는데, 세션마다 2초 틱으로 그러면 낭비다. 새 codex 세션이
/// 붙기까지 이만큼 늦어질 뿐이다.
const RESCAN_EVERY: Duration = Duration::from_secs(10);

/// `<CODEX_HOME 또는 ~/.codex>/sessions`. Claude의 `CLAUDE_CONFIG_DIR`과 같은
/// 사례 -- 홈만 보고 조립하면 CODEX_HOME을 옮겨 쓰는 환경에서 세션 로그에
/// Codex 대화가 통째로 빠진다(agent_paths).
pub fn default_sessions_root() -> Option<PathBuf> {
    Some(crate::agent_paths::codex_home_from_env()?.join("sessions"))
}

pub struct CodexSource {
    sessions_root: PathBuf,
    /// rollout 경로 → 그 파일이 붙을 수 있는 cwd(첫 줄 파싱 결과).
    /// 서브에이전트 스레드/파싱 실패는 `None`으로 기억해 다시 읽지 않는다.
    probed: HashMap<PathBuf, Option<String>>,
    /// 마지막 디렉터리 훑기(시각, 그때의 cwd, 결과). 훑기 사이에는 같은 cwd에
    /// 대해서만 이 결과를 재사용한다.
    last_scan: Option<(SystemTime, String, Option<PathBuf>)>,
    /// `view_image` 호출 id → 연 파일(그림 결과의 출처).
    paths: super::ImagePaths,
}

impl CodexSource {
    pub fn new(sessions_root: PathBuf) -> Self {
        Self {
            sessions_root,
            probed: HashMap::new(),
            last_scan: None,
            paths: Default::default(),
        }
    }

    /// 최근 이틀치 날짜 디렉터리(`<root>/YYYY/MM/DD`). 자정을 넘겨도 어제 시작한
    /// 세션을 계속 따라가야 하므로 이틀을 본다.
    fn day_dirs(&self, now: SystemTime) -> Vec<PathBuf> {
        let today = chrono::DateTime::<chrono::Local>::from(now);
        (0..2)
            .filter_map(|back| today.checked_sub_signed(chrono::Duration::days(back)))
            .map(|d| {
                self.sessions_root
                    .join(d.format("%Y").to_string())
                    .join(d.format("%m").to_string())
                    .join(d.format("%d").to_string())
            })
            .collect()
    }

    /// 첫 줄의 `session_meta`에서 cwd를 뽑는다. 사용자 스레드가 아니면 None.
    fn probe(&mut self, path: &PathBuf) -> Option<String> {
        if let Some(cached) = self.probed.get(path) {
            return cached.clone();
        }
        let cwd = read_first_line(path).and_then(|line| {
            let v: Value = serde_json::from_str(&line).ok()?;
            if v.get("type").and_then(Value::as_str) != Some("session_meta") {
                return None;
            }
            let payload = v.get("payload")?;
            let has_parent = payload
                .get("parent_thread_id")
                .and_then(Value::as_str)
                .is_some_and(|id| !id.trim().is_empty());
            if has_parent
                || payload.get("thread_source").and_then(Value::as_str) == Some("subagent")
            {
                return None;
            }
            payload
                .get("cwd")
                .and_then(Value::as_str)
                .map(str::to_string)
        });
        self.probed.insert(path.clone(), cwd.clone());
        cwd
    }

    fn newest_for(&mut self, cwd: &str, now: SystemTime) -> Option<PathBuf> {
        let cwd = Path::new(cwd);
        let mut best: Option<(SystemTime, PathBuf)> = None;
        for dir in self.day_dirs(now) {
            let Ok(entries) = std::fs::read_dir(&dir) else {
                continue;
            };
            for entry in entries.flatten() {
                let path = entry.path();
                if path.extension().and_then(|e| e.to_str()) != Some("jsonl") {
                    continue;
                }
                let Ok(modified) = entry.metadata().and_then(|m| m.modified()) else {
                    continue;
                };
                // 오래 조용한 파일은 첫 줄을 읽어 보지도 않는다(디스크 절약).
                if now
                    .duration_since(modified)
                    .map(|age| age > LIVE_WINDOW)
                    .unwrap_or(false)
                {
                    continue;
                }
                // Windows에서 앱과 Codex가 cwd에 서로 다른 경로 구분자를 쓸 수 있다.
                if self.probe(&path).as_deref().map(Path::new) != Some(cwd) {
                    continue;
                }
                if best.as_ref().is_none_or(|(t, _)| modified > *t) {
                    best = Some((modified, path));
                }
            }
        }
        best.map(|(_, p)| p)
    }
}

fn read_first_line(path: &PathBuf) -> Option<String> {
    use std::io::{BufRead, BufReader};
    let file = std::fs::File::open(path).ok()?;
    let mut line = String::new();
    BufReader::new(file).read_line(&mut line).ok()?;
    Some(line)
}

impl TranscriptSource for CodexSource {
    fn label(&self) -> &'static str {
        "codex"
    }

    fn locate(&mut self, _agent_id: &str, cwd: &str) -> Option<PathBuf> {
        if cwd.is_empty() {
            return None;
        }
        let now = SystemTime::now();
        if let Some((at, scanned_cwd, cached)) = &self.last_scan {
            if scanned_cwd == cwd && now.duration_since(*at).unwrap_or_default() < RESCAN_EVERY {
                return cached.clone();
            }
        }
        // 붙어 있던 rollout이 창(30분)보다 오래 조용해도 더 새 파일이 없으면 놓지 않는다 —
        // 쉬는 세션이 떨어져 나가지 않게(놓친 대상은 수집기가 뗀다).
        let kept = self.last_scan.take().filter(|(_, scanned, _)| scanned == cwd).and_then(|(_, _, p)| p);
        let found = self.newest_for(cwd, now).or_else(|| kept.filter(|p| p.is_file()));
        self.last_scan = Some((now, cwd.to_string(), found.clone()));
        found
    }

    fn parse(&self, raw: &str) -> Vec<TranscriptItem> {
        let Ok(v) = serde_json::from_str::<Value>(raw) else {
            return Vec::new();
        };
        parse_entry(&v, &self.paths)
    }
}

fn parse_entry(v: &Value, paths: &super::ImagePaths) -> Vec<TranscriptItem> {
    let Some(payload) = v.get("payload") else {
        return Vec::new();
    };
    let sub = payload.get("type").and_then(Value::as_str).unwrap_or("");
    let text = |key: &str| {
        payload
            .get(key)
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string()
    };

    match (v.get("type").and_then(Value::as_str).unwrap_or(""), sub) {
        // 사용자·에이전트 발화는 event_msg 쪽을 쓴다(response_item/message는
        // 시스템 지침이 섞이거나 item_completed와 중복된다).
        // 구형 Codex는 user_message/agent_message, 신형은 item_completed로 온다.
        // 빈 발화는 로그에서도 줄이 되지 않았다 — 항목도 만들지 않는다.
        ("event_msg", "user_message") => speech(ItemRole::User, text("message")),
        ("event_msg", "agent_message") => speech(ItemRole::Assistant, text("message")),
        ("event_msg", "item_completed") => parse_completed_item(payload.get("item")),
        ("event_msg", "patch_apply_end") => {
            vec![TranscriptItem::tool_use(
                Some("패치 적용".into()),
                text("stdout"),
            )]
        }
        // 도구 이름이 없는 활동 줄 — 로그에서는 `⤷ …` 한 줄이 된다.
        ("event_msg", "sub_agent_activity") => {
            let path = text("agent_path");
            let kind = text("kind");
            vec![
                TranscriptItem::tool_use(None, format!("서브에이전트 {path}: {kind}"))
                    .with_sidechain(true),
            ]
        }
        ("response_item", "custom_tool_call") | ("response_item", "function_call") => {
            let name = text("name");
            // function_call의 arguments는 JSON 문자열이다. 서브에이전트
            // spawn 인자에는 암호화 블롭이 실려 오므로 걸러서 넣는다.
            let input = if sub == "function_call" {
                let raw = text("arguments");
                if name == "view_image" {
                    let path = serde_json::from_str::<Value>(&raw)
                        .ok()
                        .and_then(|a| a.get("path").and_then(Value::as_str).map(str::to_string));
                    if let Some(path) = path {
                        paths.remember(&text("call_id"), &path);
                    }
                }
                serde_json::from_str::<Value>(&raw)
                    .map(|v| compact_json_brief(&v))
                    .unwrap_or(raw)
            } else {
                text("input")
            };
            vec![TranscriptItem::tool_use(Some(name), input)]
        }
        ("response_item", "custom_tool_call_output")
        | ("response_item", "function_call_output") => {
            let body = flatten_output(payload.get("output"));
            let images = input_images(payload.get("output"));
            let mut out = Vec::new();
            if !body.trim().is_empty() {
                out.push(TranscriptItem::tool_result(body, false));
            }
            // 도구가 본 이미지(view_image, 스크린샷)는 결과 뒤에 붙인다. 출처는 `view_image`가 연 파일.
            out.extend(images.into_iter().map(|img| TranscriptItem::image(ItemRole::User, img)));
            super::attach_sources(&mut out, paths.get(&text("call_id")));
            out
        }
        // 사람이 붙여 넣은 이미지. 글은 event_msg 쪽에서 이미 받으므로 이미지만 꺼낸다.
        ("response_item", "message")
            if payload.get("role").and_then(Value::as_str) == Some("user") =>
        {
            input_images(payload.get("content"))
                .into_iter()
                .map(|img| TranscriptItem::image(ItemRole::User, img))
                .collect()
        }
        // 나머지(reasoning=암호화, token_count, world_state, turn_context,
        // task_started/complete=중복)는 남기지 않는다.
        _ => Vec::new(),
    }
}

/// Codex 신형 rollout의 사용자·에이전트 발화(`event_msg` `item_completed`).
/// `UserMessage`의 `content[].type`은 `"text"`, `AgentMessage`는 `"Text"`다.
/// `CommandExecution`·`FileChange`·`McpToolCall` 등 도구 항목은 `response_item`
/// (`custom_tool_call`·`function_call`)과 짝으로 이미 나오므로 건너뛴다.
fn parse_completed_item(item: Option<&Value>) -> Vec<TranscriptItem> {
    let Some(item) = item else {
        return Vec::new();
    };
    let role = match item.get("type").and_then(Value::as_str).unwrap_or("") {
        "UserMessage" => ItemRole::User,
        "AgentMessage" => ItemRole::Assistant,
        _ => return Vec::new(),
    };
    speech(role, extract_item_text(item.get("content")))
}

fn extract_item_text(content: Option<&Value>) -> String {
    match content {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Array(blocks)) => blocks
            .iter()
            .filter(|b| {
                b.get("type").and_then(Value::as_str).is_some_and(|t| {
                    t.eq_ignore_ascii_case("text") || matches!(t, "input_text" | "output_text")
                })
            })
            .filter_map(|b| b.get("text").and_then(Value::as_str))
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

fn speech(role: ItemRole, text: String) -> Vec<TranscriptItem> {
    if text.trim().is_empty() {
        return Vec::new();
    }
    vec![TranscriptItem::speech(role, text)]
}

fn flatten_output(output: Option<&Value>) -> String {
    match output {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Array(items)) => items
            .iter()
            .filter_map(|i| i.get("text").and_then(Value::as_str).map(str::to_string))
            .collect::<Vec<_>>()
            .join("\n"),
        Some(other) => clamp_value(&compact_json_brief(other)).join("\n"),
        None => String::new(),
    }
}

/// `[{type:"input_image", image_url:"data:image/png;base64,…"}]` 배열의 이미지들. 붙인 파일은
/// 바로 앞 `<image name=[Image #1] path="…">` 글이 경로를 알려 준다.
fn input_images(items: Option<&Value>) -> Vec<ItemImage> {
    let Some(Value::Array(items)) = items else {
        return Vec::new();
    };
    let mut pending: Option<String> = None;
    let mut out = Vec::new();
    for item in items {
        match item.get("type").and_then(Value::as_str) {
            Some("input_text") => {
                let text = item.get("text").and_then(Value::as_str).unwrap_or("");
                if let Some(path) = image_tag_path(text) {
                    pending = Some(path);
                }
            }
            Some("input_image") => {
                let image = item.get("image_url").and_then(Value::as_str).and_then(ItemImage::from_data_url);
                if let Some(mut image) = image {
                    image.source = pending.take();
                    out.push(image);
                }
            }
            _ => {}
        }
    }
    out
}

/// `<image name=[Image #1] path="art.png">`의 path.
fn image_tag_path(text: &str) -> Option<String> {
    let rest = text.trim_start().strip_prefix("<image ")?;
    let rest = &rest[rest.find("path=\"")? + 6..];
    let path = &rest[..rest.find('"')?];
    (!path.trim().is_empty()).then(|| path.to_string())
}

/// 홈의 기본 위치에서 Codex 소스를 만든다. 세션 디렉터리가 없으면 None.
pub fn source() -> Option<Box<dyn TranscriptSource>> {
    let root = default_sessions_root()?;
    if !root.is_dir() {
        return None;
    }
    Some(Box::new(CodexSource::new(root)))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 세션 로그가 실제로 받는 줄 — 파서 분리 후에도 그대로여야 한다.
    fn render(raw: &str) -> Vec<String> {
        super::super::format_items(&parse_entry(&serde_json::from_str(raw).unwrap(), &Default::default()))
    }

    fn parse(raw: &str) -> Vec<TranscriptItem> {
        parse_entry(&serde_json::from_str(raw).unwrap(), &Default::default())
    }

    #[test]
    fn image_sources_come_from_image_tags_and_view_image_calls() {
        let paths = super::super::ImagePaths::default();
        let parse = |raw: &str| parse_entry(&serde_json::from_str(raw).unwrap(), &paths);
        let user = parse(r#"{"type":"response_item","payload":{"type":"message","role":"user","content":[
            {"type":"input_text","text":"<image name=[Image #1] path=\"../art-a.png\">"},{"type":"input_image","image_url":"data:image/png;base64,iVBORw0KGgo="},
            {"type":"input_text","text":"</image>"},{"type":"input_image","image_url":"data:image/png;base64,iVBORw0KGgo="}]}}"#);
        assert_eq!(user[0].image.as_ref().unwrap().source.as_deref(), Some("../art-a.png"));
        assert_eq!(user[1].image.as_ref().unwrap().source, None);
        parse(r#"{"type":"response_item","payload":{"type":"function_call","name":"view_image","call_id":"c1","arguments":"{\"path\":\"/tmp/v.png\"}"}}"#);
        let out = parse(r#"{"type":"response_item","payload":{"type":"function_call_output","call_id":"c1","output":[
            {"type":"input_image","image_url":"data:image/png;base64,iVBORw0KGgo="}]}}"#);
        assert_eq!(out.last().unwrap().image.as_ref().unwrap().source.as_deref(), Some("/tmp/v.png"));
    }

    #[test]
    fn input_images_in_user_messages_and_tool_outputs_become_image_items() {
        let user = parse(
            r#"{"type":"response_item","payload":{"type":"message","role":"user","content":[
                {"type":"input_text","text":"<image>"},{"type":"input_image","image_url":"data:image/png;base64,iVBORw0KGgo="}]}}"#,
        );
        assert_eq!(user.len(), 1);
        assert_eq!(user[0].kind, super::super::ItemKind::Image);
        assert_eq!(user[0].image.as_ref().unwrap().read_bytes(8).unwrap(), b"\x89PNG\r\n\x1a\n");
        // 에이전트 쪽 message(암호화·중복)는 그대로 버린다.
        assert!(parse(r#"{"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"x"}]}}"#).is_empty());

        let out = parse(
            r#"{"type":"response_item","payload":{"type":"function_call_output","output":[
                {"type":"input_text","text":"Wall time: 0.1s"},{"type":"input_image","image_url":"data:image/jpeg;base64,/9j/4AAQ"}]}}"#,
        );
        assert_eq!(out.iter().map(|i| i.kind).collect::<Vec<_>>(), [super::super::ItemKind::ToolResult, super::super::ItemKind::Image]);
        assert_eq!(out[1].image.as_ref().unwrap().media_type, "image/jpeg");
    }

    #[test]
    fn user_and_agent_messages_are_rendered() {
        assert_eq!(
            render(r#"{"type":"event_msg","payload":{"type":"user_message","message":"성운 만들어줘"}}"#),
            vec!["▶ 사용자: 성운 만들어줘"]
        );
        assert_eq!(
            render(r#"{"type":"event_msg","payload":{"type":"agent_message","message":"만들겠습니다."}}"#),
            vec!["⏺ 에이전트: 만들겠습니다."]
        );
    }

    /// 신형 Codex rollout은 사용자·에이전트 발화를 `event_msg/item_completed`의
    /// `UserMessage`(소문자 `text`)·`AgentMessage`(대문자 `Text`, commentary/final_answer)로 남긴다.
    #[test]
    fn item_completed_user_and_agent_messages_are_parsed_and_non_speech_items_ignored() {
        let user = parse(
            r#"{"type":"event_msg","payload":{"type":"item_completed","item":{"type":"UserMessage","id":"u1","content":[
                {"type":"local_image","path":"/tmp/ref.png"},
                {"type":"text","text":"문서를 갱신해 줘","text_elements":[]}]}}}"#,
        );
        assert_eq!(user.len(), 1);
        assert_eq!(user[0].role, ItemRole::User);
        assert_eq!(user[0].kind, super::super::ItemKind::Text);
        assert_eq!(user[0].text, "문서를 갱신해 줘");

        let commentary = parse(
            r#"{"type":"event_msg","payload":{"type":"item_completed","item":{"type":"AgentMessage","id":"a1","phase":"commentary","content":[
                {"type":"Text","text":"먼저 커밋을 확인하겠습니다."}]}}}"#,
        );
        assert_eq!(commentary.len(), 1);
        assert_eq!(commentary[0].role, ItemRole::Assistant);
        assert_eq!(commentary[0].kind, super::super::ItemKind::Text);
        assert_eq!(commentary[0].text, "먼저 커밋을 확인하겠습니다.");

        assert_eq!(
            render(
                r#"{"type":"event_msg","payload":{"type":"item_completed","item":{"type":"AgentMessage","id":"a2","phase":"final_answer","content":[
                    {"type":"Text","text":"갱신했습니다."}]}}}"#
            ),
            vec!["⏺ 에이전트: 갱신했습니다."]
        );

        // 이미지뿐이거나 빈 발화는 항목이 되지 않는다.
        assert!(parse(
            r#"{"type":"event_msg","payload":{"type":"item_completed","item":{"type":"UserMessage","content":[{"type":"local_image","path":"/tmp/a.png"}]}}}"#
        )
        .is_empty());
        assert!(parse(
            r#"{"type":"event_msg","payload":{"type":"item_completed","item":{"type":"AgentMessage","content":[{"type":"Text","text":"   "}]}}}"#
        )
        .is_empty());

        // 도구·추론 item_completed는 response_item과 겹치므로 남기지 않는다.
        for raw in [
            r#"{"type":"event_msg","payload":{"type":"item_completed","item":{"type":"CommandExecution","command":["ls"]}}}"#,
            r#"{"type":"event_msg","payload":{"type":"item_completed","item":{"type":"Reasoning","summary_text":[],"raw_content":[]}}}"#,
            r#"{"type":"event_msg","payload":{"type":"item_completed","item":{"type":"FileChange","changes":{}}}}"#,
            r#"{"type":"event_msg","payload":{"type":"item_completed","item":{"type":"McpToolCall","tool":"js"}}}"#,
            r#"{"type":"event_msg","payload":{"type":"item_completed","item":{"type":"ImageView","path":"file:///tmp/a.png"}}}"#,
        ] {
            assert!(parse(raw).is_empty(), "{raw}");
        }
    }

    #[test]
    fn tool_calls_and_outputs_are_rendered() {
        assert_eq!(
            render(
                r#"{"type":"response_item","payload":{"type":"custom_tool_call","name":"exec","input":"git status"}}"#
            ),
            vec!["⚒ exec: git status"]
        );
        assert_eq!(
            render(
                r#"{"type":"response_item","payload":{"type":"custom_tool_call_output","output":[{"type":"input_text","text":"clean"}]}}"#
            ),
            vec!["⇤ 결과: clean"]
        );
    }

    /// 서브에이전트 활동은 **도구 이름이 없는 활동 줄**로 표현한다 — 로그
    /// 문자열이 예전과 같아야 하므로(`⤷ 서브에이전트 …`) 이 표현이 계약이다.
    #[test]
    fn sub_agent_activity_stays_a_single_marked_line() {
        let raw = r#"{"type":"event_msg","payload":{"type":"sub_agent_activity","agent_path":"/a/b","kind":"spawn"}}"#;
        assert_eq!(render(raw), vec!["⤷ 서브에이전트 /a/b: spawn"]);
        let items = parse(raw);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].kind, super::super::ItemKind::ToolUse);
        assert!(items[0].tool_name.is_none());
        assert!(items[0].sidechain);
    }

    #[test]
    fn structured_items_mirror_the_log_lines() {
        let items = parse(
            r#"{"type":"event_msg","payload":{"type":"user_message","message":"성운 만들어줘"}}"#,
        );
        assert_eq!(items[0].role, ItemRole::User);
        assert_eq!(items[0].text, "성운 만들어줘");

        let call = parse(
            r#"{"type":"response_item","payload":{"type":"custom_tool_call","name":"exec","input":"git status"}}"#,
        );
        assert_eq!(call[0].tool_name.as_deref(), Some("exec"));
        assert_eq!(call[0].kind, super::super::ItemKind::ToolUse);

        let out = parse(
            r#"{"type":"response_item","payload":{"type":"custom_tool_call_output","output":[{"type":"input_text","text":"clean"}]}}"#,
        );
        assert_eq!(out[0].kind, super::super::ItemKind::ToolResult);
        assert!(!out[0].is_error, "codex 출력에는 오류 플래그가 없다");

        // 빈 발화는 항목이 되지 않는다.
        assert!(parse(
            r#"{"type":"event_msg","payload":{"type":"user_message","message":""}}"#
        )
        .is_empty());
    }

    #[test]
    fn noise_entries_are_dropped() {
        for raw in [
            r#"{"type":"event_msg","payload":{"type":"token_count","info":{}}}"#,
            r#"{"type":"response_item","payload":{"type":"reasoning","encrypted_content":"gAAA"}}"#,
            r#"{"type":"world_state","payload":{"full":true}}"#,
            r#"{"type":"turn_context","payload":{"cwd":"/w"}}"#,
            r#"{"type":"event_msg","payload":{"type":"task_complete","last_agent_message":"중복"}}"#,
        ] {
            assert!(render(raw).is_empty(), "{raw}");
        }
    }

    #[test]
    fn locate_picks_the_newest_live_user_thread_for_this_cwd() {
        let root = std::env::temp_dir().join(format!(
            "agent-office-codex-src-test-{}",
            uuid::Uuid::new_v4()
        ));
        let now = SystemTime::now();
        let day = chrono::DateTime::<chrono::Local>::from(now);
        let dir = root
            .join(day.format("%Y").to_string())
            .join(day.format("%m").to_string())
            .join(day.format("%d").to_string());
        std::fs::create_dir_all(&dir).unwrap();

        let meta = |cwd: &str, source: &str| {
            format!(
                r#"{{"type":"session_meta","payload":{{"cwd":"{cwd}","thread_source":"{source}"}}}}"#
            )
        };
        let mine = dir.join("rollout-mine.jsonl");
        std::fs::write(&mine, format!("{}\n", meta("/w/proj", "user"))).unwrap();
        std::fs::write(
            dir.join("rollout-other-folder.jsonl"),
            format!("{}\n", meta("/w/elsewhere", "user")),
        )
        .unwrap();
        std::fs::write(
            dir.join("rollout-subagent.jsonl"),
            format!("{}\n", meta("/w/proj", "subagent")),
        )
        .unwrap();
        // 실측 형식: thread_source가 "subagent"가 아니어도 부모를 들면 서브스레드다.
        std::fs::write(
            dir.join("rollout-guardian.jsonl"),
            r#"{"type":"session_meta","payload":{"cwd":"/w/proj","thread_source":"guardian_review","parent_thread_id":"t-main"}}
"#,
        )
        .unwrap();

        let mut src = CodexSource::new(root.clone());
        assert_eq!(src.locate("a1", "/w/proj"), Some(mine));
        assert_eq!(src.locate("a1", "/w/nothing-here"), None);
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn stale_rollout_is_not_attached() {
        let root = std::env::temp_dir().join(format!(
            "agent-office-codex-stale-test-{}",
            uuid::Uuid::new_v4()
        ));
        let now = SystemTime::now();
        let day = chrono::DateTime::<chrono::Local>::from(now);
        let dir = root
            .join(day.format("%Y").to_string())
            .join(day.format("%m").to_string())
            .join(day.format("%d").to_string());
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("rollout-old.jsonl");
        std::fs::write(
            &path,
            "{\"type\":\"session_meta\",\"payload\":{\"cwd\":\"/w/proj\",\"thread_source\":\"user\"}}\n",
        )
        .unwrap();

        // 파일은 지금 쓰였지만 "현재 시각"을 한참 뒤로 잡으면 창을 벗어난다.
        let mut src = CodexSource::new(root.clone());
        let later = now + LIVE_WINDOW + Duration::from_secs(60);
        assert_eq!(src.newest_for("/w/proj", later), None);
        std::fs::remove_dir_all(&root).ok();
    }
}
