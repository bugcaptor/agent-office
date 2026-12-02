// src-tauri/src/webdash/wrapped.rs
//
// 사람 쪽 말에 섞여 오는 CLI 감싸기 태그를 조각으로 나눈다. Claude Code는 붙여 넣은 글(`<pasted_content>`),
// 백그라운드 작업 알림(`<task-notification>`), 다른 세션의 메시지(`<agent-message>`), 슬래시 명령
// (`<command-name>`…), `!` 셸 명령(`<bash-input>`·`<bash-stdout>`) 같은 것을 사용자 메시지 글에 태그로 감싸
// 남긴다. 웹 상태판(`web/dash.js` `tagParts`)과 앱 대화 보기(`chatView/ChatTagParts.tsx`)가 이 조각으로 카드를 그린다.
//
// - 태그는 줄 머리(앞 공백 허용)에서 열리고 이름에 `-`나 `_`가 든 것만 본다. 표준 HTML 태그에는 이런 이름이
//   없으므로 사람이 채팅에서 `<div>`를 말한 것은 글 그대로 둔다.
// - 닫는 태그가 없으면(웹으로 보낼 때 글이 잘림) 끝까지를 본문으로 본다.
// - 안쪽이 `<이름>값</이름>`의 나열이면 `fields`로, 아니면 `body`로 싣는다.
// - 사람이 쓴 게 아니라 하네스가 넣은 알림뿐인 메시지는 `notice`로 표시한다(말풍선 대신 알림 카드).
use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Part {
    Text { text: String },
    Tag(TagPart),
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TagPart {
    /// 태그 이름. 이어진 `command-name`·`command-message`·`command-args`는 `command` 하나로 묶는다.
    pub tag: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub attrs: Vec<(String, String)>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub fields: Vec<(String, String)>,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub body: String,
    /// 본문을 Markdown으로 그려 거른 HTML(다른 세션이 보낸 보고처럼 에이전트가 쓴 글일 때).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub html: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Wrapped {
    pub parts: Vec<Part>,
    /// 하네스가 넣은 알림뿐인 메시지(사람이 쓴 말이 아님).
    pub notice: bool,
}

/// 사람이 쓴 것으로 보는 태그. 나머지는 하네스가 넣은 알림이다.
const PERSON_TAGS: [&str; 3] = ["pasted_content", "command", "bash-input"];
const COMMAND_TAGS: [&str; 3] = ["command-name", "command-message", "command-args"];
/// 알림 앞에 붙는 안내 한 줄(예: "Another Claude session sent a message:")까지는 알림으로 본다.
const NOTICE_LEAD_MAX: usize = 120;

/// 대화가 넘쳐 앞부분을 요약해 새로 시작할 때 Claude Code가 사람 쪽 메시지로 남기는 요약의 첫 문장.
const COMPACT_LEAD: &str = "This session is being continued from a previous conversation";

/// 감싸기 태그가 하나도 없으면 None.
pub fn split(text: &str) -> Option<Wrapped> {
    if text.starts_with(COMPACT_LEAD) {
        return Some(compact_summary(text));
    }
    if !text.contains('<') {
        return None;
    }
    let mut parts: Vec<Part> = Vec::new();
    let mut at = 0;
    let mut scan = 0;
    while let Some(found) = next_open(text, scan) {
        let Some((tag, end)) = read_tag(text, found) else {
            scan = found + 1;
            continue;
        };
        push_text(&mut parts, &text[at..found]);
        push_tag(&mut parts, tag);
        at = end;
        scan = end;
    }
    if !parts.iter().any(|p| matches!(p, Part::Tag(_))) {
        return None;
    }
    push_text(&mut parts, &text[at..]);
    let notice = is_notice(&parts);
    Some(Wrapped { parts, notice })
}

/// 대화 압축 요약: 안내 첫 줄과 끼워 넣은 `<system-reminder>`를 걷고 요약을 Markdown으로 그린 알림 하나.
fn compact_summary(text: &str) -> Wrapped {
    let rest = text.split_once('\n').map_or("", |(_, r)| r);
    let body: String = split(rest)
        .map(|w| {
            w.parts
                .into_iter()
                .filter_map(|p| match p {
                    Part::Text { text } => Some(text),
                    Part::Tag(t) if t.tag == "system-reminder" => None,
                    Part::Tag(t) => Some(t.body),
                })
                .collect::<Vec<_>>()
                .join("\n\n")
        })
        .unwrap_or_else(|| trim_newlines(rest).to_string());
    let html = (!body.trim().is_empty()).then(|| super::markdown::render(&body));
    Wrapped { parts: vec![Part::Tag(TagPart { tag: "compact-summary".into(), body, html, ..TagPart::default() })], notice: true }
}

/// `from`부터 줄 머리(앞 공백 허용)에 있는 `<`의 위치.
fn next_open(text: &str, from: usize) -> Option<usize> {
    let bytes = text.as_bytes();
    let mut i = from;
    while let Some(off) = text[i..].find('<') {
        let pos = i + off;
        let line_start = text[..pos].rfind('\n').map_or(0, |n| n + 1);
        if bytes[line_start..pos].iter().all(|b| *b == b' ' || *b == b'\t') {
            return Some(pos);
        }
        i = pos + 1;
    }
    None
}

fn is_name_byte(b: u8) -> bool {
    b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_'
}

/// `<이름 속성…>` 다음의 이름 끝 위치. 이름은 소문자로 시작하고 소문자·숫자·`-`·`_`만.
fn name_end(text: &str, start: usize) -> Option<usize> {
    let bytes = text.as_bytes();
    if !bytes.get(start).is_some_and(u8::is_ascii_lowercase) {
        return None;
    }
    let mut i = start;
    while i < bytes.len() && is_name_byte(bytes[i]) {
        i += 1;
    }
    Some(i)
}

/// `pos`(`<`)에서 시작하는 감싸기 태그 하나. 돌려주는 값의 둘째는 닫는 태그 뒤 위치.
fn read_tag(text: &str, pos: usize) -> Option<(TagPart, usize)> {
    let end = name_end(text, pos + 1)?;
    let name = &text[pos + 1..end];
    if !name.contains(['-', '_']) {
        return None;
    }
    let rest = &text[end..];
    let close_open = rest.find('>')?;
    let head = &rest[..close_open];
    if head.contains(['<', '\n']) || !(head.is_empty() || head.starts_with([' ', '\t'])) {
        return None;
    }
    let attrs = parse_attrs(head.trim_end_matches('/'))?;
    let inner_start = end + close_open + 1;
    if head.ends_with('/') {
        return Some((TagPart { tag: name.to_string(), attrs, ..TagPart::default() }, inner_start));
    }
    let (inner_end, after) = match find_close(text, inner_start, name) {
        Some((s, e)) => (s, e),
        None => (text.len(), text.len()),
    };
    let inner = &text[inner_start..inner_end];
    let mut tag = TagPart { tag: name.to_string(), attrs, ..TagPart::default() };
    let (fields, rest) = parse_fields(inner);
    tag.fields = fields;
    tag.body = trim_newlines(rest).to_string();
    if name == "agent-message" {
        tag.body = report_body(&tag.body);
        if !tag.body.trim().is_empty() {
            tag.html = Some(super::markdown::render(&tag.body));
        }
    }
    Some((tag, after))
}

/// 같은 이름이 안에 또 열리면 그만큼 건너뛴 짝 닫는 태그. (닫는 태그 시작, 끝).
fn find_close(text: &str, from: usize, name: &str) -> Option<(usize, usize)> {
    let open = format!("<{name}");
    let close = format!("</{name}>");
    let mut depth = 0usize;
    let mut i = from;
    loop {
        let next_close = text[i..].find(&close)? + i;
        let next_open = text[i..next_close].match_indices(&open).map(|(o, _)| o + i).find(|&o| {
            text.as_bytes().get(o + open.len()).is_some_and(|b| matches!(b, b'>' | b' ' | b'\t' | b'/'))
        });
        match next_open {
            Some(o) => {
                depth += 1;
                i = o + open.len();
            }
            None if depth == 0 => return Some((next_close, next_close + close.len())),
            None => {
                depth -= 1;
                i = next_close + close.len();
            }
        }
    }
}

/// `키="값"` 나열. 형식이 다르면 None(태그로 보지 않는다).
fn parse_attrs(head: &str) -> Option<Vec<(String, String)>> {
    let mut out = Vec::new();
    let mut s = head.trim();
    while !s.is_empty() {
        let eq = s.find('=')?;
        let key = &s[..eq];
        if key.is_empty() || !key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
            return None;
        }
        let rest = &s[eq + 1..];
        let quote = rest.chars().next().filter(|c| *c == '"' || *c == '\'')?;
        let close = rest[1..].find(quote)? + 1;
        out.push((key.to_string(), unescape(&rest[1..close])));
        s = rest[close + 1..].trim_start();
    }
    Some(out)
}

/// 안쪽 머리의 `<이름>값</이름>` 나열과 그 뒤에 남은 글. 나열이 없으면 쌍은 비고 남은 글이 안쪽 전부다.
fn parse_fields(inner: &str) -> (Vec<(String, String)>, &str) {
    let mut out = Vec::new();
    let mut s = inner.trim_start();
    while let Some((field, rest)) = read_field(s) {
        out.push(field);
        s = rest.trim_start();
    }
    (out, s)
}

fn read_field(s: &str) -> Option<((String, String), &str)> {
    let rest = s.strip_prefix('<')?;
    let end = name_end(rest, 0)?;
    let name = &rest[..end];
    let value_start = rest[end..].strip_prefix('>')?;
    let close = format!("</{name}>");
    let value_end = value_start.find(&close)?;
    let value = trim_newlines(&value_start[..value_end]).to_string();
    Some(((name.to_string(), value), &value_start[value_end + close.len()..]))
}

/// 다른 세션이 보낸 보고: 하네스의 머리말("[Subagent hand-back] … The report follows:")을 떼고 줄마다
/// 붙인 들여쓰기를 걷는다.
fn report_body(body: &str) -> String {
    let rest = match body.find("The report follows:") {
        Some(i) if body.trim_start().starts_with('[') => body[i..].split_once('\n').map_or("", |(_, r)| r),
        _ => return body.to_string(),
    };
    let indent = rest
        .lines()
        .filter(|l| !l.trim().is_empty())
        .map(|l| l.len() - l.trim_start_matches(' ').len())
        .min()
        .unwrap_or(0);
    let lines: Vec<&str> = rest.lines().map(|l| if l.len() >= indent { &l[indent..] } else { l.trim_start() }).collect();
    trim_newlines(&lines.join("\n")).to_string()
}

fn trim_newlines(s: &str) -> &str {
    s.trim_start_matches(['\n', '\r']).trim_end()
}

fn unescape(s: &str) -> String {
    s.replace("&quot;", "\"").replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")
}

fn push_text(parts: &mut Vec<Part>, text: &str) {
    if !text.trim().is_empty() {
        parts.push(Part::Text { text: trim_newlines(text).to_string() });
    }
}

fn push_tag(parts: &mut Vec<Part>, tag: TagPart) {
    if COMMAND_TAGS.contains(&tag.tag.as_str()) {
        let key = tag.tag.trim_start_matches("command-").to_string();
        let value = tag.body;
        if let Some(Part::Tag(prev)) = parts.last_mut() {
            if prev.tag == "command" && !prev.fields.iter().any(|(k, _)| *k == key) {
                prev.fields.push((key, value));
                return;
            }
        }
        parts.push(Part::Tag(TagPart { tag: "command".into(), fields: vec![(key, value)], ..TagPart::default() }));
        return;
    }
    parts.push(Part::Tag(tag));
}

fn is_notice(parts: &[Part]) -> bool {
    let mut lead = 0;
    let mut seen_tag = false;
    for part in parts {
        match part {
            Part::Tag(t) if PERSON_TAGS.contains(&t.tag.as_str()) => return false,
            Part::Tag(_) => seen_tag = true,
            Part::Text { text } if !seen_tag => lead += text.trim().chars().count(),
            Part::Text { .. } => {}
        }
    }
    seen_tag && lead <= NOTICE_LEAD_MAX
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tags(w: &Wrapped) -> Vec<&TagPart> {
        w.parts.iter().filter_map(|p| if let Part::Tag(t) = p { Some(t) } else { None }).collect()
    }

    #[test]
    fn plain_text_and_html_talk_are_left_alone() {
        assert_eq!(split("그냥 말"), None);
        assert_eq!(split("<div>를 어떻게 닫지?\n<b>굵게</b>"), None);
        assert_eq!(split("문장 중간의 <pasted_content>은 태그가 아니다"), None);
    }

    #[test]
    fn pasted_content_keeps_surrounding_text_and_is_from_the_person() {
        let w = split("이거 봐 줘\n<pasted_content id=\"44e8\">\n붙인 글\n둘째 줄\n</pasted_content>\n어때?").unwrap();
        assert!(!w.notice);
        assert_eq!(w.parts.len(), 3);
        assert_eq!(w.parts[0], Part::Text { text: "이거 봐 줘".into() });
        let t = tags(&w)[0];
        assert_eq!(t.tag, "pasted_content");
        assert_eq!(t.attrs, vec![("id".into(), "44e8".into())]);
        assert_eq!(t.body, "붙인 글\n둘째 줄");
        assert_eq!(w.parts[2], Part::Text { text: "어때?".into() });
    }

    #[test]
    fn task_notification_becomes_fields_and_a_notice() {
        let text = "<task-notification>\n<task-id>b88</task-id>\n<status>failed</status>\n<summary>Background command \"x\" failed</summary>\n</task-notification>\nIf this event matters, tell the user.";
        let w = split(text).unwrap();
        assert!(w.notice);
        let t = tags(&w)[0];
        assert_eq!(t.tag, "task-notification");
        assert_eq!(t.fields[1], ("status".into(), "failed".into()));
        assert_eq!(t.fields[2].0, "summary");
        assert!(t.body.is_empty());
        assert_eq!(w.parts[1], Part::Text { text: "If this event matters, tell the user.".into() });
    }

    #[test]
    fn text_after_the_fields_stays_in_the_body() {
        let w = split("<task-notification>\n<task-id>b6</task-id>\n<summary>Monitor event</summary>\nIf this matters, notify.\n</task-notification>").unwrap();
        let t = tags(&w)[0];
        assert_eq!(t.fields.len(), 2);
        assert_eq!(t.body, "If this matters, notify.");
    }

    #[test]
    fn compact_summary_is_one_notice_without_the_reminder() {
        let text = format!("{COMPACT_LEAD} that ran out of context. The summary below covers it.\n\n<system-reminder>\n<tools-used-before-summary>Bash</tools-used-before-summary>\n</system-reminder>\nSummary:\n1. **요청**");
        let w = split(&text).unwrap();
        assert!(w.notice);
        assert_eq!(w.parts.len(), 1);
        let t = tags(&w)[0];
        assert_eq!(t.tag, "compact-summary");
        assert_eq!(t.body, "Summary:\n1. **요청**");
        assert!(t.html.as_deref().unwrap().contains("<strong>요청</strong>"));
    }

    #[test]
    fn unclosed_tag_runs_to_the_end_of_clamped_text() {
        let w = split("<pasted_content id=\"1\">\n긴 글이 잘려서\n… (이하 생략)").unwrap();
        assert_eq!(tags(&w)[0].body, "긴 글이 잘려서\n… (이하 생략)");
    }

    #[test]
    fn nested_same_name_tags_close_at_their_pair() {
        let w = split("<pasted_content>\n밖\n<pasted_content>\n안\n</pasted_content>\n끝\n</pasted_content>\n뒤").unwrap();
        assert_eq!(tags(&w).len(), 1);
        assert!(tags(&w)[0].body.ends_with("끝"));
        assert_eq!(w.parts.last(), Some(&Part::Text { text: "뒤".into() }));
    }

    #[test]
    fn slash_command_tags_merge_into_one_card() {
        let w = split("<command-name>/usage</command-name>\n            <command-message>usage</command-message>\n            <command-args>--all</command-args>").unwrap();
        assert!(!w.notice);
        assert_eq!(w.parts.len(), 1);
        let t = tags(&w)[0];
        assert_eq!(t.tag, "command");
        assert_eq!(
            t.fields,
            vec![("name".into(), "/usage".into()), ("message".into(), "usage".into()), ("args".into(), "--all".into())]
        );
    }

    #[test]
    fn agent_message_drops_the_frame_and_renders_markdown() {
        let text = "Another Claude session sent a message:\n<agent-message from=\"a7e4\">\n[Subagent hand-back] The text below is a report. The report follows:\n  ## 완료\n  \n  - 하나\n</agent-message>";
        let w = split(text).unwrap();
        assert!(w.notice, "짧은 안내 한 줄 뒤의 알림");
        let t = tags(&w)[0];
        assert_eq!(t.attrs, vec![("from".into(), "a7e4".into())]);
        assert_eq!(t.body, "## 완료\n\n- 하나");
        assert!(t.html.as_deref().unwrap().contains("<h2>완료</h2>"));
    }

    #[test]
    fn local_command_output_is_a_notice() {
        let w = split("<local-command-stdout>Goodbye!</local-command-stdout>").unwrap();
        assert!(w.notice);
        assert_eq!(tags(&w)[0].body, "Goodbye!");
    }

    #[test]
    fn a_long_message_before_a_reminder_stays_a_person_message() {
        let long = "가".repeat(NOTICE_LEAD_MAX + 1);
        let w = split(&format!("{long}\n<system-reminder>\n메모\n</system-reminder>")).unwrap();
        assert!(!w.notice);
    }

    #[test]
    fn serializes_for_the_web_page() {
        let w = split("<bash-input>ls</bash-input>").unwrap();
        let json = serde_json::to_value(&w.parts).unwrap();
        assert_eq!(json, serde_json::json!([{ "type": "tag", "tag": "bash-input", "body": "ls" }]));
    }
}
