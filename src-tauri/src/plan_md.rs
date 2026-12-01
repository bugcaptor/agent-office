//! 자동화 플랜 마크다운. `# 제목`이 플랜 루트(플랜 메모), `## 제목`이 단계다. 제목 바로 아래 ```plan·```step
//! 코드블록에 `key: value` 메타데이터를 쓴다(키는 영어 고정).
//!
//! - `parse`: 문법·필수값 검사. 문제를 모두 모아 줄 번호와 함께 돌려준다.
//! - `resolve`: 보드와 맞춰 바뀔 것(만들기·고치기·지우기)을 계산하고 갱신 규칙(이력·진행 중 단계)을 검사한다.
//!   쓰기는 렌더러가 주인이라 결과(`PlanChange`)만 돌려준다. CLI·웹·앱이 모두 이 함수를 쓴다.
//! - `export`: 보드의 플랜을 마크다운으로(정의 + 읽기용 상태 주석).
//! - `template`: 사람·에이전트가 채울 템플릿(설명은 UI 언어).
//!
//! 본문에서 `#`·`##` 제목 줄과 `<!--`로 시작하는 줄은 앞에 `\`를 붙여 쓴다(가져올 때 하나 뺀다).
//! 코드 펜스 안은 그대로다. 펜스 밖의 HTML 주석 줄은 가져올 때 버린다(템플릿 설명용).
use std::collections::{BTreeMap, HashMap, HashSet};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::persistence::work_inbox::valid_task_id;
use crate::types::{WorkAgent, WorkCli, WorkItem, WorkStatus};

/// 가져올 문서 상한. 단계마다 본문 64 KiB까지지만 문서 전체는 이 정도로 막는다.
pub const MAX_DOC_BYTES: usize = 256 * 1024;
pub const MAX_STEPS: usize = 100;
const MAX_TITLE_BYTES: usize = 1024;
const MAX_BODY_BYTES: usize = 64 * 1024;
const MAX_KEY_LEN: usize = 64;

// ── 문제 ─────────────────────────────────────────────────────────────

/// 문제 하나. `code`는 안정적인 식별자(UI가 번역한다), `message`는 영어 설명(CLI가 그대로 쓴다).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Issue {
    pub code: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line: Option<usize>,
    /// 문제가 된 값(키·id·이름 등). 번역 문구에 끼운다.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<String>,
    pub message: String,
}

fn issue(code: &str, line: Option<usize>, value: Option<&str>) -> Issue {
    let v = value.unwrap_or("");
    let message = match code {
        "too-large" => format!("the document exceeds {} KiB", MAX_DOC_BYTES / 1024),
        "control-char" => format!("control character {v} is not allowed; only tab and newline"),
        "text-before-title" => "text before the `# ` plan title; the document must start with `# <plan title>`".into(),
        "missing-title" => "no `# <plan title>` heading; the plan root needs one".into(),
        "multiple-titles" => "a second `# ` heading; a document holds one plan (use `## ` for steps, `\\#` for a literal line)".into(),
        "empty-title" => "the heading has no title".into(),
        "empty-plan-memo" => "the plan memo (text under the `# ` title) is empty; every step gets it, so write the goal and context".into(),
        "no-steps" => "no `## ` step; a plan needs at least one step".into(),
        "too-many-steps" => format!("more than {MAX_STEPS} steps"),
        "title-too-long" => format!("the title exceeds {MAX_TITLE_BYTES} bytes"),
        "body-too-long" => format!("the text exceeds {} KiB", MAX_BODY_BYTES / 1024),
        "unclosed-fence" => "a code fence opened here is never closed".into(),
        "unclosed-comment" => "an HTML comment opened here is never closed (`-->`)".into(),
        "unclosed-meta" => "the metadata block opened here is never closed".into(),
        "wrong-meta-block" => format!("```{v} block in the wrong place; use ```plan under the `# ` title and ```step under a `## ` step"),
        "bad-meta-line" => format!("{v:?} is not `key: value`"),
        "unknown-key" => format!("unknown metadata key {v:?}"),
        "duplicate-key" => format!("metadata key {v:?} appears twice"),
        "bad-id" => format!("{v:?} is not a task id (letters, digits, - and _)"),
        "duplicate-id" => format!("task id {v} appears twice in the document"),
        "bad-cli" => format!("unknown cli {v:?}; use claude, codex, agy, kilo or pi"),
        "needs-cli" => "model and effort need a cli".into(),
        "bad-value" => format!("invalid value {v:?}"),
        "bad-limit" => v.to_string(),
        "bad-key" => format!("step key {v:?}: use letters, digits, - and _ (up to {MAX_KEY_LEN})"),
        "duplicate-step-key" => format!("step key {v:?} is used by two steps"),
        "unknown-after" => format!("after: {v:?} is neither a step key or id in this document nor a task on the board"),
        "self-after" => "a step cannot wait on itself".into(),
        "after-root" => "a step cannot wait on the plan root".into(),
        "after-removed" => format!("after: {v} is a step of this plan that the document removes"),
        "cycle" => format!("the prerequisites form a cycle through {v}"),
        "unknown-assignee" => format!("no character has the name or id {v:?}"),
        "ambiguous-assignee" => format!("several characters are named {v:?}; use the id"),
        "unknown-id" => format!("no task {v} on the board; remove the id line to create a new task"),
        "not-plan-root" => format!("{v} is on the board but is not a plan root"),
        "not-in-plan" => format!("{v} is on the board but is not a step of this plan"),
        "step-is-root" => format!("{v} is the plan root, not a step"),
        "history-step" => format!("step {v} has already been sent (it has run history); changing or removing it needs --force (Force in the app)"),
        "current-step" => format!("step {v} is running in auto-run right now; a plan import never changes it, even with --force. Change it with `office-task edit {v}` or report with `office-task report {v}`, or pause the plan first"),
        "external-dependents" => format!("tasks outside the plan wait on {v}; they lose that prerequisite"),
        "not-found" => format!("no task {v} on the board"),
        "not-a-plan" => format!("{v} is not a plan root (a task with --plan that waits on its steps)"),
        "unsafe-body" => format!("task {v} has text that does not survive a Markdown round trip (an unclosed code fence?)"),
        _ => code.to_string(),
    };
    Issue { code: code.into(), line, value: value.map(str::to_string), message }
}

/// CLI 출력 한 줄.
pub fn issue_line(i: &Issue) -> String {
    match i.line {
        Some(line) => format!("line {line}: {}", i.message),
        None => i.message.clone(),
    }
}

// ── 문서 ─────────────────────────────────────────────────────────────

#[derive(Debug, Clone, PartialEq, Default)]
pub enum After {
    /// 키가 없다: 바로 앞 단계(첫 단계면 없음).
    #[default]
    Default,
    /// `after: none`.
    None,
    /// 문서 안 단계 키·id 또는 보드의 업무 id.
    Refs(Vec<String>),
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Node {
    /// 제목 줄 번호(1부터).
    pub line: usize,
    pub title: String,
    pub body: String,
    pub id: Option<String>,
    pub key: Option<String>,
    pub after: After,
    pub to: Option<String>,
    pub agent: Option<WorkAgent>,
    pub max_follow_ups: Option<u32>,
    pub permission_wait_minutes: Option<u32>,
    /// 키 → 줄 번호(검사 문제를 그 줄에 단다).
    lines: HashMap<&'static str, usize>,
    /// 내보내기 전용 읽기 주석(가져올 때는 읽지 않는다).
    pub status: Option<String>,
    pub auto_run: Option<String>,
    pub handoff: Option<String>,
}

impl Node {
    fn line_of(&self, key: &str) -> usize {
        self.lines.get(key).copied().unwrap_or(self.line)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct PlanDoc {
    pub root: Node,
    pub steps: Vec<Node>,
}

const ROOT_KEYS: &[&str] = &["id", "to", "cli", "model", "effort", "max-follow-ups", "permission-wait-minutes", "status", "auto-run"];
const STEP_KEYS: &[&str] = &["id", "key", "after", "to", "cli", "model", "effort", "max-follow-ups", "permission-wait-minutes", "status"];

fn static_key(key: &str) -> Option<&'static str> {
    ROOT_KEYS.iter().chain(STEP_KEYS).copied().find(|k| *k == key)
}

/// 3칸까지 들여 쓴 줄의 나머지.
fn unindent(line: &str) -> Option<&str> {
    let spaces = line.len() - line.trim_start_matches(' ').len();
    (spaces <= 3).then(|| &line[spaces..])
}

/// `#`·`##` 제목이면 (수준, 제목).
fn heading(line: &str) -> Option<(usize, &str)> {
    let rest = unindent(line)?;
    let level = rest.len() - rest.trim_start_matches('#').len();
    if !(1..=2).contains(&level) { return None; }
    let after = &rest[level..];
    if !after.is_empty() && !after.starts_with([' ', '\t']) { return None; }
    Some((level, after.trim()))
}

/// 펜스 여는 줄이면 (문자, 길이, 정보 문자열).
fn fence_open(line: &str) -> Option<(char, usize, &str)> {
    let rest = unindent(line)?;
    let ch = rest.chars().next().filter(|c| *c == '`' || *c == '~')?;
    let len = rest.len() - rest.trim_start_matches(ch).len();
    if len < 3 { return None; }
    let info = rest[len..].trim();
    if ch == '`' && info.contains('`') { return None; }
    Some((ch, len, info))
}

fn fence_close(line: &str, ch: char, len: usize) -> bool {
    let Some(rest) = unindent(line) else { return false };
    let run = rest.len() - rest.trim_start_matches(ch).len();
    run >= len && rest[run..].trim().is_empty()
}

fn comment_start(line: &str) -> bool {
    unindent(line).is_some_and(|r| r.starts_with("<!--"))
}

/// 가져올 때 본문 줄의 `\` 하나를 뺀다(`\#`, `\<!--`).
fn unescape(line: &str) -> String {
    if let Some(rest) = unindent(line) {
        let slashes = rest.len() - rest.trim_start_matches('\\').len();
        if slashes > 0 && (rest[slashes..].starts_with('#') || rest[slashes..].starts_with("<!--")) {
            let indent = line.len() - rest.len();
            return format!("{}{}", &line[..indent], &rest[1..]);
        }
    }
    line.to_string()
}

/// 내보낼 때 본문 줄이 제목·주석으로 읽히지 않게 `\`를 붙인다. `unescape`의 역이다.
fn escape(line: &str) -> String {
    if let Some(rest) = unindent(line) {
        let slashes = rest.len() - rest.trim_start_matches('\\').len();
        let tail = &rest[slashes..];
        let marked = tail.starts_with('#') || tail.starts_with("<!--");
        if marked && (slashes > 0 || heading(line).is_some() || comment_start(line)) {
            let indent = line.len() - rest.len();
            return format!("{}\\{}", &line[..indent], rest);
        }
    }
    line.to_string()
}

fn trim_blank_lines(lines: &[String]) -> String {
    let start = lines.iter().position(|s| !s.trim().is_empty()).unwrap_or(lines.len());
    let end = lines.iter().rposition(|s| !s.trim().is_empty()).map_or(start, |i| i + 1);
    lines[start..end].join("\n")
}

fn forbidden_control(text: &str) -> Option<char> {
    text.chars().find(|c| c.is_control() && !matches!(c, '\n' | '\t'))
}

fn parse_cli(name: &str) -> Option<WorkCli> {
    Some(match name {
        "claude" => WorkCli::Claude,
        "codex" => WorkCli::Codex,
        "agy" => WorkCli::Agy,
        "kilo" => WorkCli::Kilo,
        "pi" => WorkCli::Pi,
        _ => return None,
    })
}

fn cli_name(cli: &WorkCli) -> &'static str {
    match cli {
        WorkCli::Claude => "claude",
        WorkCli::Codex => "codex",
        WorkCli::Agy => "agy",
        WorkCli::Kilo => "kilo",
        WorkCli::Pi => "pi",
    }
}

fn valid_key(key: &str) -> bool {
    (1..=MAX_KEY_LEN).contains(&key.len()) && key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// 메타데이터 블록 줄들을 노드에 채운다.
fn read_meta(node: &mut Node, is_root: bool, lines: &[(usize, &str)], issues: &mut Vec<Issue>) {
    let allowed = if is_root { ROOT_KEYS } else { STEP_KEYS };
    let mut seen: HashSet<&'static str> = HashSet::new();
    let (mut cli, mut model, mut effort) = (None::<(String, usize)>, None::<String>, None::<String>);
    for &(no, raw) in lines {
        let text = raw.trim();
        if text.is_empty() || text.starts_with('#') { continue; }
        let Some((key, value)) = text.split_once(':') else {
            issues.push(issue("bad-meta-line", Some(no), Some(text)));
            continue;
        };
        let key_text = key.trim().to_ascii_lowercase();
        let Some(key) = static_key(&key_text).filter(|k| allowed.contains(k)) else {
            issues.push(issue("unknown-key", Some(no), Some(&key_text)));
            continue;
        };
        if !seen.insert(key) {
            issues.push(issue("duplicate-key", Some(no), Some(key)));
            continue;
        }
        node.lines.insert(key, no);
        let value = value.trim();
        if let Some(c) = forbidden_control(value) {
            issues.push(issue("control-char", Some(no), Some(&format!("U+{:04X}", c as u32))));
            continue;
        }
        match key {
            "id" if value.is_empty() => {}
            "id" if valid_task_id(value) => node.id = Some(value.into()),
            "id" => issues.push(issue("bad-id", Some(no), Some(value))),
            "key" if value.is_empty() => {}
            "key" if valid_key(value) => node.key = Some(value.into()),
            "key" => issues.push(issue("bad-key", Some(no), Some(value))),
            "after" => {
                let refs: Vec<String> = value.split(|c: char| c == ',' || c.is_whitespace()).filter(|s| !s.is_empty()).map(String::from).collect();
                node.after = if refs.is_empty() || (refs.len() == 1 && refs[0].eq_ignore_ascii_case("none")) {
                    After::None
                } else {
                    let mut unique: Vec<String> = vec![];
                    for r in refs {
                        if !valid_task_id(&r) { issues.push(issue("bad-id", Some(no), Some(&r))); continue; }
                        if !unique.contains(&r) { unique.push(r); }
                    }
                    After::Refs(unique)
                };
            }
            "to" => node.to = Some(value.to_string()).filter(|v| !v.is_empty()),
            "cli" if value.is_empty() => {}
            "cli" => cli = Some((value.to_ascii_lowercase(), no)),
            "model" => model = Some(value.to_string()).filter(|v| !v.is_empty()),
            "effort" => effort = Some(value.to_string()).filter(|v| !v.is_empty()),
            "max-follow-ups" | "permission-wait-minutes" => {
                if value.is_empty() || value == "inherit" { continue; }
                let (min, max) = if key == "max-follow-ups" { (0, 99) } else { (1, 1440) };
                match value.parse::<u32>().ok().filter(|n| (min..=max).contains(n)) {
                    Some(n) if key == "max-follow-ups" => node.max_follow_ups = Some(n),
                    Some(n) => node.permission_wait_minutes = Some(n),
                    None => issues.push(issue("bad-limit", Some(no), Some(&format!("{key} needs an integer from {min} to {max}, or inherit")))),
                }
            }
            // 읽기 전용 주석. 가져올 때는 무시한다.
            _ => {}
        }
    }
    if model.as_deref().is_some_and(|m| m.len() > 256) || effort.as_deref().is_some_and(|e| e.len() > 64) {
        issues.push(issue("bad-value", node.lines.get("model").or(node.lines.get("effort")).copied(), model.as_deref().or(effort.as_deref())));
    }
    match cli {
        Some((name, no)) => match parse_cli(&name) {
            Some(cli) => node.agent = Some(WorkAgent { cli, model, effort }),
            None => issues.push(issue("bad-cli", Some(no), Some(&name))),
        },
        None if model.is_some() || effort.is_some() => {
            let no = node.lines.get("model").or(node.lines.get("effort")).copied();
            issues.push(issue("needs-cli", no, None));
        }
        None => {}
    }
}

/// 문서를 읽는다. 문제가 하나라도 있으면 모두 돌려준다.
pub fn parse(text: &str) -> Result<PlanDoc, Vec<Issue>> {
    if text.len() > MAX_DOC_BYTES { return Err(vec![issue("too-large", None, None)]); }
    let text = text.strip_prefix('\u{feff}').unwrap_or(text).replace("\r\n", "\n");
    let lines: Vec<&str> = text.split('\n').collect();
    let mut issues = vec![];
    let mut root: Option<Node> = None;
    let mut steps: Vec<Node> = vec![];
    // 지금 채우는 노드의 본문 줄.
    let mut body: Vec<String> = vec![];
    // 제목 뒤 빈 줄만 지났으면 메타 블록·인계 블록을 받는다.
    let (mut want_meta, mut want_handoff) = (false, false);
    let mut fence: Option<(char, usize, usize)> = None;
    let mut before_title_reported = false;
    let finish = |root: &mut Option<Node>, steps: &mut Vec<Node>, body: &mut Vec<String>| {
        let text = trim_blank_lines(body);
        body.clear();
        if let Some(step) = steps.last_mut() { step.body = text; } else if let Some(root) = root.as_mut() { root.body = text; }
    };
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i];
        let no = i + 1;
        i += 1;
        if let Some((ch, len, _)) = fence {
            body.push(line.to_string());
            if fence_close(line, ch, len) { fence = None; }
            continue;
        }
        if comment_start(line) {
            // 주석은 `-->`까지 버린다.
            let mut end = line.find("<!--").map(|p| line[p + 4..].contains("-->")).unwrap_or(false);
            while !end && i < lines.len() {
                end = lines[i].contains("-->");
                i += 1;
            }
            if !end { issues.push(issue("unclosed-comment", Some(no), None)); }
            continue;
        }
        if let Some((ch, len, info)) = fence_open(line) {
            let block = matches!(info, "plan" | "step" | "handoff");
            let meta_here = want_meta && matches!(info, "plan" | "step");
            let handoff_here = (want_meta || want_handoff) && info == "handoff";
            if block && (meta_here || handoff_here) {
                let mut content = vec![];
                let mut closed = false;
                while i < lines.len() {
                    let l = lines[i];
                    i += 1;
                    if fence_close(l, ch, len) { closed = true; break; }
                    content.push((i, l));
                }
                if !closed {
                    issues.push(issue(if info == "handoff" { "unclosed-fence" } else { "unclosed-meta" }, Some(no), None));
                    continue;
                }
                if meta_here {
                    want_meta = false;
                    want_handoff = true;
                    let is_root = steps.is_empty();
                    if (info == "plan") != is_root {
                        issues.push(issue("wrong-meta-block", Some(no), Some(info)));
                    } else {
                        let node = if is_root { root.as_mut() } else { steps.last_mut() };
                        if let Some(node) = node { read_meta(node, is_root, &content, &mut issues); }
                    }
                } else {
                    want_meta = false;
                    want_handoff = false;
                }
                continue;
            }
            if root.is_none() && !before_title_reported {
                issues.push(issue("text-before-title", Some(no), None));
                before_title_reported = true;
            }
            if matches!(info, "plan" | "step") && (want_meta || root.is_none()) {
                issues.push(issue("wrong-meta-block", Some(no), Some(info)));
            }
            want_meta = false;
            want_handoff = false;
            fence = Some((ch, len, no));
            body.push(line.to_string());
            continue;
        }
        if let Some((level, title)) = heading(line) {
            if level == 1 && root.is_some() {
                issues.push(issue("multiple-titles", Some(no), None));
                continue;
            }
            if level == 2 && root.is_none() {
                if !before_title_reported { issues.push(issue("text-before-title", Some(no), None)); before_title_reported = true; }
                continue;
            }
            finish(&mut root, &mut steps, &mut body);
            if title.is_empty() { issues.push(issue("empty-title", Some(no), None)); }
            if title.len() > MAX_TITLE_BYTES { issues.push(issue("title-too-long", Some(no), None)); }
            let node = Node { line: no, title: title.to_string(), ..Default::default() };
            if level == 1 { root = Some(node); } else { steps.push(node); }
            want_meta = true;
            want_handoff = false;
            continue;
        }
        if root.is_none() {
            if !line.trim().is_empty() && !before_title_reported {
                issues.push(issue("text-before-title", Some(no), None));
                before_title_reported = true;
            }
            continue;
        }
        if !line.trim().is_empty() { want_meta = false; want_handoff = false; }
        body.push(unescape(line));
    }
    if let Some((_, _, opened)) = fence { issues.push(issue("unclosed-fence", Some(opened), None)); }
    finish(&mut root, &mut steps, &mut body);
    let Some(root) = root else {
        issues.push(issue("missing-title", None, None));
        return Err(issues);
    };
    if root.body.trim().is_empty() { issues.push(issue("empty-plan-memo", Some(root.line), None)); }
    if steps.is_empty() { issues.push(issue("no-steps", None, None)); }
    if steps.len() > MAX_STEPS { issues.push(issue("too-many-steps", None, None)); }
    for node in std::iter::once(&root).chain(&steps) {
        if node.body.len() > MAX_BODY_BYTES { issues.push(issue("body-too-long", Some(node.line), None)); }
        if let Some(c) = forbidden_control(&node.title).or_else(|| forbidden_control(&node.body)) {
            issues.push(issue("control-char", Some(node.line), Some(&format!("U+{:04X}", c as u32))));
        }
    }
    // 문서 안 id·키 중복.
    let mut ids: HashSet<&str> = HashSet::new();
    for node in std::iter::once(&root).chain(&steps) {
        if let Some(id) = node.id.as_deref() {
            if !ids.insert(id) { issues.push(issue("duplicate-id", Some(node.line_of("id")), Some(id))); }
        }
    }
    let mut keys: HashSet<&str> = HashSet::new();
    for step in &steps {
        if let Some(key) = step.key.as_deref() {
            if !keys.insert(key) || (ids.contains(key) && step.id.as_deref() != Some(key)) {
                issues.push(issue("duplicate-step-key", Some(step.line_of("key")), Some(key)));
            }
        }
    }
    sort_issues(&mut issues);
    if issues.is_empty() { Ok(PlanDoc { root, steps }) } else { Err(issues) }
}

fn sort_issues(issues: &mut [Issue]) {
    issues.sort_by_key(|i| i.line.unwrap_or(usize::MAX));
}

// ── 쓰기 ─────────────────────────────────────────────────────────────

/// 본문을 문서에 쓸 모양으로(펜스 밖 제목·주석 줄에 `\`).
fn render_body(body: &str) -> String {
    let mut fence: Option<(char, usize)> = None;
    body.split('\n').map(|line| {
        if let Some((ch, len)) = fence {
            if fence_close(line, ch, len) { fence = None; }
            return line.to_string();
        }
        if let Some((ch, len, _)) = fence_open(line) {
            fence = Some((ch, len));
            return line.to_string();
        }
        escape(line)
    }).collect::<Vec<_>>().join("\n")
}

/// 내용에 없는 길이의 백틱 펜스.
fn fence_for(text: &str) -> String {
    let mut longest = 0;
    let mut run = 0;
    for c in text.chars() {
        if c == '`' { run += 1; longest = longest.max(run); } else { run = 0; }
    }
    "`".repeat((longest + 1).max(3))
}

fn render_node(out: &mut String, node: &Node, is_root: bool) {
    out.push_str(if is_root { "# " } else { "## " });
    out.push_str(&node.title);
    out.push_str("\n\n");
    let mut meta: Vec<(&str, String)> = vec![];
    if let Some(id) = &node.id { meta.push(("id", id.clone())); }
    if let Some(key) = &node.key { meta.push(("key", key.clone())); }
    match &node.after {
        After::Default => {}
        After::None => meta.push(("after", "none".into())),
        After::Refs(refs) => meta.push(("after", refs.join(", "))),
    }
    if let Some(to) = &node.to { meta.push(("to", to.clone())); }
    if let Some(agent) = &node.agent {
        meta.push(("cli", cli_name(&agent.cli).into()));
        if let Some(m) = &agent.model { meta.push(("model", m.clone())); }
        if let Some(e) = &agent.effort { meta.push(("effort", e.clone())); }
    }
    if let Some(n) = node.max_follow_ups { meta.push(("max-follow-ups", n.to_string())); }
    if let Some(n) = node.permission_wait_minutes { meta.push(("permission-wait-minutes", n.to_string())); }
    if let Some(s) = &node.status { meta.push(("status", s.clone())); }
    if let Some(s) = &node.auto_run { meta.push(("auto-run", s.clone())); }
    if !meta.is_empty() {
        out.push_str(if is_root { "```plan\n" } else { "```step\n" });
        for (k, v) in meta { out.push_str(&format!("{k}: {v}\n")); }
        out.push_str("```\n\n");
    }
    if let Some(note) = node.handoff.as_deref().filter(|n| !n.trim().is_empty()) {
        let fence = fence_for(note);
        out.push_str(&format!("{fence}handoff\n{}\n{fence}\n\n", note.trim_end()));
    }
    if !node.body.is_empty() {
        out.push_str(&render_body(&node.body));
        out.push_str("\n\n");
    }
}

/// 문서를 마크다운으로. `parse(render(doc))`는 같은 정의를 돌려준다.
pub fn render(doc: &PlanDoc) -> String {
    let mut out = String::new();
    render_node(&mut out, &doc.root, true);
    for step in &doc.steps { render_node(&mut out, step, false); }
    let trimmed = out.trim_end().len();
    out.truncate(trimmed);
    out.push('\n');
    out
}

// ── 보드와 맞추기 ─────────────────────────────────────────────────────

/// 루트가 (거쳐서) 기다리는 업무들, 진행 순서대로. 렌더러 `planItems`와 같은 규칙이다.
pub fn plan_items<'a>(root: &WorkItem, items: &'a [WorkItem]) -> Vec<&'a WorkItem> {
    let by_id: HashMap<&str, &WorkItem> = items.iter().map(|i| (i.id.as_str(), i)).collect();
    let mut members: Vec<&WorkItem> = vec![];
    let mut seen: HashSet<&str> = HashSet::new();
    let mut stack: Vec<&str> = root.depends_on.iter().map(String::as_str).collect();
    while let Some(id) = stack.pop() {
        let Some(item) = by_id.get(id) else { continue };
        if id == root.id || !seen.insert(id) { continue; }
        members.push(item);
        stack.extend(item.depends_on.iter().map(String::as_str));
    }
    let rank = |i: &WorkItem| (if i.status == WorkStatus::Done { 0.0 } else { 1e9 }) + i.order;
    let member_ids: HashSet<&str> = members.iter().map(|i| i.id.as_str()).collect();
    let mut placed: HashSet<&str> = HashSet::new();
    let mut ordered = vec![];
    let mut rest = members;
    while !rest.is_empty() {
        let mut ready: Vec<&WorkItem> = rest.iter().copied()
            .filter(|i| i.depends_on.iter().all(|d| !member_ids.contains(d.as_str()) || placed.contains(d.as_str())))
            .collect();
        if ready.is_empty() { ready = rest.clone(); }
        ready.sort_by(|a, b| rank(a).partial_cmp(&rank(b)).unwrap_or(std::cmp::Ordering::Equal));
        let next = ready[0];
        placed.insert(next.id.as_str());
        ordered.push(next);
        rest.retain(|i| i.id != next.id);
    }
    ordered
}

/// 새로 만들 업무.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewItem {
    pub id: String,
    pub title: String,
    pub body: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub assignee_agent_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<WorkAgent>,
    #[serde(default)]
    pub depends_on: Vec<String>,
    #[serde(default)]
    pub plan: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_follow_ups: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub permission_wait_minutes: Option<u32>,
}

/// 기존 업무 고치기. `patch`는 바뀐 필드만(`assigneeAgentId`·`agent`·한도의 null은 지우기).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemUpdate {
    pub id: String,
    pub title: String,
    pub fields: Vec<String>,
    pub patch: serde_json::Map<String, Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Removed {
    pub id: String,
    pub title: String,
}

/// 가져오기 결과. 렌더러가 한 번에 적용한다.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanChange {
    pub root_id: String,
    pub root_title: String,
    /// 새 플랜(루트를 새로 만든다).
    pub created_plan: bool,
    /// 루트를 맨 뒤에 둔 만들 업무(단계는 문서 순서).
    pub creates: Vec<NewItem>,
    pub updates: Vec<ItemUpdate>,
    pub deletes: Vec<Removed>,
    /// 바뀌지 않은 업무 수(루트 포함).
    pub unchanged: usize,
    #[serde(default)]
    pub warnings: Vec<Issue>,
}

impl PlanChange {
    pub fn is_noop(&self) -> bool {
        self.creates.is_empty() && self.updates.is_empty() && self.deletes.is_empty()
    }
}

pub struct ResolveOpts<'a> {
    /// (id, 이름). 담당 해석용.
    pub members: &'a [(String, String)],
    /// 모르는 `기기id:캐릭터id` 담당을 그대로 받는다(CLI: 다른 머신 캐릭터 목록이 없다).
    pub accept_remote_ids: bool,
    pub force: bool,
    /// 보드에 없으면 이 id로 새로 만든다(CLI가 미리 정해 수신함에 쓴 id).
    pub new_ids: &'a HashSet<String>,
    /// 보드에는 아직 없지만 곧 생길 업무(수신함에 남은 업무). `after`로 가리킬 수 있다.
    pub pending: &'a HashSet<String>,
}

fn new_task_id(taken: &HashSet<String>) -> String {
    loop {
        let random = uuid::Uuid::new_v4().simple().to_string();
        let id = format!("t-{}", &random[..8]);
        if !taken.contains(&id) { return id; }
    }
}

fn resolve_assignee(value: &str, opts: &ResolveOpts) -> Result<String, &'static str> {
    match crate::work_inbox_cli::member_id(value, opts.members.iter().map(|(id, name)| (id.as_str(), name.as_str()))) {
        Ok(id) => Ok(id.to_string()),
        Err(_) if opts.accept_remote_ids && value.contains(':') && valid_task_id(&value.replace(':', "")) => Ok(value.trim().to_string()),
        Err(0) => Err("unknown-assignee"),
        Err(_) => Err("ambiguous-assignee"),
    }
}

fn has_history(item: &WorkItem) -> bool {
    item.status != WorkStatus::Todo || !item.session_ids.is_empty()
}

fn running_step(root: &WorkItem) -> Option<String> {
    let run = root.auto_run.as_ref()?;
    if run.get("state").and_then(Value::as_str) != Some("running") { return None; }
    run.get("currentId").and_then(Value::as_str).map(String::from)
}

fn norm(text: &str) -> String {
    let lines: Vec<String> = text.replace("\r\n", "\n").split('\n').map(|l| l.trim_end().to_string()).collect();
    trim_blank_lines(&lines)
}

/// 노드가 정한 값.
struct Wanted {
    title: String,
    body: String,
    assignee: Option<String>,
    agent: Option<WorkAgent>,
    depends_on: Vec<String>,
    max_follow_ups: Option<u32>,
    permission_wait_minutes: Option<u32>,
}

fn diff(item: &WorkItem, w: &Wanted) -> (Vec<String>, serde_json::Map<String, Value>) {
    let mut fields = vec![];
    let mut patch = serde_json::Map::new();
    // 빈 제목 업무는 본문 첫 줄을 제목으로 내보낸다. 그대로 돌아오면 바뀐 것이 아니다.
    let shown = if item.title.trim().is_empty() { item.body.lines().next().unwrap_or("").trim() } else { item.title.trim() };
    if shown != w.title { fields.push("title".into()); patch.insert("title".into(), json!(w.title)); }
    if norm(&item.body) != norm(&w.body) { fields.push("body".into()); patch.insert("body".into(), json!(w.body)); }
    if item.assignee_agent_id != w.assignee { fields.push("to".into()); patch.insert("assigneeAgentId".into(), json!(w.assignee)); }
    if item.agent != w.agent { fields.push("cli".into()); patch.insert("agent".into(), json!(w.agent)); }
    let same_deps = item.depends_on.len() == w.depends_on.len() && item.depends_on.iter().all(|d| w.depends_on.contains(d));
    if !same_deps { fields.push("after".into()); patch.insert("dependsOn".into(), json!(w.depends_on)); }
    if item.max_follow_ups != w.max_follow_ups { fields.push("max-follow-ups".into()); patch.insert("maxFollowUps".into(), json!(w.max_follow_ups)); }
    if item.permission_wait_minutes != w.permission_wait_minutes {
        fields.push("permission-wait-minutes".into());
        patch.insert("permissionWaitMinutes".into(), json!(w.permission_wait_minutes));
    }
    (fields, patch)
}

/// 문서를 보드에 맞춘다. 문제가 있으면 모두 돌려주고 아무것도 바꾸지 않는다.
pub fn resolve(doc: &PlanDoc, items: &[WorkItem], opts: &ResolveOpts) -> Result<PlanChange, Vec<Issue>> {
    let mut issues = vec![];
    let by_id: HashMap<&str, &WorkItem> = items.iter().map(|i| (i.id.as_str(), i)).collect();
    let mut taken: HashSet<String> = items.iter().map(|i| i.id.clone()).collect();
    taken.extend(opts.pending.iter().cloned());
    for node in std::iter::once(&doc.root).chain(&doc.steps) {
        if let Some(id) = &node.id { taken.insert(id.clone()); }
    }
    // 루트.
    let existing_root: Option<&WorkItem> = match doc.root.id.as_deref() {
        Some(id) => match by_id.get(id) {
            Some(item) if item.plan => Some(item),
            Some(_) => { issues.push(issue("not-plan-root", Some(doc.root.line_of("id")), Some(id))); None }
            None if opts.new_ids.contains(id) => None,
            None => { issues.push(issue("unknown-id", Some(doc.root.line_of("id")), Some(id))); None }
        },
        None => None,
    };
    let root_id = doc.root.id.clone().unwrap_or_else(|| { let id = new_task_id(&taken); taken.insert(id.clone()); id });
    let members: Vec<&WorkItem> = existing_root.map(|r| plan_items(r, items)).unwrap_or_default();
    let member_ids: HashSet<&str> = members.iter().map(|i| i.id.as_str()).collect();
    // 단계 id.
    let mut step_ids: Vec<String> = vec![];
    for step in &doc.steps {
        let id = match step.id.as_deref() {
            Some(id) if id == root_id => { issues.push(issue("step-is-root", Some(step.line_of("id")), Some(id))); id.to_string() }
            Some(id) => {
                if by_id.contains_key(id) {
                    if !member_ids.contains(id) { issues.push(issue("not-in-plan", Some(step.line_of("id")), Some(id))); }
                } else if !opts.new_ids.contains(id) {
                    issues.push(issue("unknown-id", Some(step.line_of("id")), Some(id)));
                }
                id.to_string()
            }
            None => { let id = new_task_id(&taken); taken.insert(id.clone()); id }
        };
        step_ids.push(id);
    }
    let doc_ids: HashSet<&str> = step_ids.iter().map(String::as_str).collect();
    // 선행.
    let mut deps: Vec<Vec<String>> = vec![];
    let mut external: Vec<String> = vec![];
    for (n, step) in doc.steps.iter().enumerate() {
        let line = step.line_of("after");
        let list = match &step.after {
            After::Default => if n == 0 { vec![] } else { vec![step_ids[n - 1].clone()] },
            After::None => vec![],
            After::Refs(refs) => {
                let mut out = vec![];
                for r in refs {
                    let target = doc.steps.iter().position(|s| s.key.as_deref() == Some(r.as_str()))
                        .or_else(|| step_ids.iter().position(|id| id == r))
                        .map(|k| step_ids[k].clone());
                    let target = match target {
                        Some(t) => t,
                        None if r == &root_id => { issues.push(issue("after-root", Some(line), Some(r))); continue; }
                        None if member_ids.contains(r.as_str()) => { issues.push(issue("after-removed", Some(line), Some(r))); continue; }
                        None if by_id.contains_key(r.as_str()) || opts.pending.contains(r) => { external.push(r.clone()); r.clone() }
                        None => { issues.push(issue("unknown-after", Some(line), Some(r))); continue; }
                    };
                    if target == step_ids[n] { issues.push(issue("self-after", Some(line), None)); continue; }
                    if !out.contains(&target) { out.push(target); }
                }
                out
            }
        };
        deps.push(list);
    }
    // 순환: 문서 단계는 새 선행, 나머지는 보드 선행으로 본다.
    {
        let mut graph: HashMap<&str, Vec<&str>> = items.iter().map(|i| (i.id.as_str(), i.depends_on.iter().map(String::as_str).collect())).collect();
        for (n, id) in step_ids.iter().enumerate() { graph.insert(id.as_str(), deps[n].iter().map(String::as_str).collect()); }
        #[derive(Clone, Copy, PartialEq)]
        enum Mark { Visiting, Done }
        let mut marks: HashMap<&str, Mark> = HashMap::new();
        fn visit<'a>(id: &'a str, graph: &HashMap<&'a str, Vec<&'a str>>, marks: &mut HashMap<&'a str, Mark>) -> Option<&'a str> {
            match marks.get(id) {
                Some(Mark::Done) => return None,
                Some(Mark::Visiting) => return Some(id),
                None => {}
            }
            marks.insert(id, Mark::Visiting);
            for next in graph.get(id).cloned().unwrap_or_default() {
                if let Some(found) = visit(next, graph, marks) { return Some(found); }
            }
            marks.insert(id, Mark::Done);
            None
        }
        for (n, id) in step_ids.iter().enumerate() {
            if let Some(found) = visit(id.as_str(), &graph, &mut marks) {
                issues.push(issue("cycle", Some(doc.steps[n].line_of("after")), Some(found)));
                break;
            }
        }
    }
    // 루트는 어느 단계도 기다리지 않는 단계(끝)들을 기다린다.
    let waited: HashSet<&str> = deps.iter().flatten().map(String::as_str).collect();
    let root_deps: Vec<String> = step_ids.iter().filter(|id| !waited.contains(id.as_str())).cloned().collect();
    // 담당.
    let assignee = |node: &Node, issues: &mut Vec<Issue>| -> Option<String> {
        let value = node.to.as_deref()?;
        match resolve_assignee(value, opts) {
            Ok(id) => Some(id),
            Err(code) => { issues.push(issue(code, Some(node.line_of("to")), Some(value))); None }
        }
    };
    let root_assignee = assignee(&doc.root, &mut issues);
    let step_assignees: Vec<Option<String>> = doc.steps.iter().map(|s| assignee(s, &mut issues)).collect();
    if !issues.is_empty() { sort_issues(&mut issues); return Err(issues); }

    // 바뀔 것.
    let running = existing_root.and_then(running_step);
    let mut change = PlanChange {
        root_id: root_id.clone(), root_title: doc.root.title.clone(), created_plan: existing_root.is_none(),
        creates: vec![], updates: vec![], deletes: vec![], unchanged: 0, warnings: vec![],
    };
    let wanted = |node: &Node, assignee: Option<String>, depends_on: Vec<String>| Wanted {
        title: node.title.clone(), body: node.body.clone(), assignee, agent: node.agent.clone(), depends_on,
        max_follow_ups: node.max_follow_ups, permission_wait_minutes: node.permission_wait_minutes,
    };
    for (n, step) in doc.steps.iter().enumerate() {
        let w = wanted(step, step_assignees[n].clone(), deps[n].clone());
        match by_id.get(step_ids[n].as_str()) {
            Some(item) => {
                let (fields, patch) = diff(item, &w);
                if fields.is_empty() { change.unchanged += 1; continue; }
                if running.as_deref() == Some(item.id.as_str()) {
                    issues.push(issue("current-step", Some(step.line), Some(&item.id)));
                } else if has_history(item) && !opts.force {
                    issues.push(issue("history-step", Some(step.line), Some(&item.id)));
                }
                change.updates.push(ItemUpdate { id: item.id.clone(), title: step.title.clone(), fields, patch });
            }
            None => change.creates.push(NewItem {
                id: step_ids[n].clone(), title: w.title, body: w.body, assignee_agent_id: w.assignee, agent: w.agent,
                depends_on: w.depends_on, plan: false, max_follow_ups: w.max_follow_ups, permission_wait_minutes: w.permission_wait_minutes,
            }),
        }
    }
    let w = wanted(&doc.root, root_assignee, root_deps);
    match existing_root {
        Some(item) => {
            let (fields, patch) = diff(item, &w);
            if fields.is_empty() { change.unchanged += 1; } else {
                change.updates.insert(0, ItemUpdate { id: item.id.clone(), title: doc.root.title.clone(), fields, patch });
            }
        }
        None => change.creates.push(NewItem {
            id: root_id.clone(), title: w.title, body: w.body, assignee_agent_id: w.assignee, agent: w.agent,
            depends_on: w.depends_on, plan: true, max_follow_ups: w.max_follow_ups, permission_wait_minutes: w.permission_wait_minutes,
        }),
    }
    // 지울 단계: 플랜에 있었지만 문서에 없고, 문서가 밖 업무로 가리키지도 않는 것.
    let mut kept: HashSet<String> = HashSet::new();
    let mut stack = external.clone();
    while let Some(id) = stack.pop() {
        if !kept.insert(id.clone()) { continue; }
        if let Some(item) = by_id.get(id.as_str()) { stack.extend(item.depends_on.iter().cloned()); }
    }
    for item in &members {
        if doc_ids.contains(item.id.as_str()) || kept.contains(&item.id) { continue; }
        if running.as_deref() == Some(item.id.as_str()) {
            issues.push(issue("current-step", None, Some(&item.id)));
        } else if has_history(item) && !opts.force {
            issues.push(issue("history-step", None, Some(&item.id)));
        }
        let outside: Vec<&str> = items.iter()
            .filter(|i| i.depends_on.contains(&item.id) && i.id != root_id && !doc_ids.contains(i.id.as_str()) && !member_ids.contains(i.id.as_str()))
            .map(|i| i.id.as_str()).collect();
        if !outside.is_empty() { change.warnings.push(issue("external-dependents", None, Some(&item.id))); }
        let title = if item.title.trim().is_empty() { item.body.lines().next().unwrap_or("").to_string() } else { item.title.clone() };
        change.deletes.push(Removed { id: item.id.clone(), title });
    }
    if !issues.is_empty() { sort_issues(&mut issues); return Err(issues); }
    Ok(change)
}

// ── 내보내기 ─────────────────────────────────────────────────────────

fn status_name(s: &WorkStatus) -> &'static str {
    match s {
        WorkStatus::Todo => "todo",
        WorkStatus::InProgress => "in_progress",
        WorkStatus::Review => "review",
        WorkStatus::Done => "done",
    }
}

/// 담당을 문서에 쓸 값: 하나뿐인 이름이면 이름, 아니면 id.
fn assignee_label(id: &str, members: &[(String, String)]) -> String {
    let name = members.iter().find(|(m, _)| m == id).map(|(_, n)| n.trim());
    match name {
        Some(name) if !name.is_empty() && !name.contains(['\n', ':']) && members.iter().filter(|(_, n)| n.trim() == name).count() == 1 => name.to_string(),
        _ => id.to_string(),
    }
}

/// 보드의 플랜 하나를 마크다운으로. 단계는 진행 순서이고, 상태·인계 메모는 읽기용 주석이다.
pub fn export(root_id: &str, items: &[WorkItem], members: &[(String, String)]) -> Result<String, Issue> {
    let root = items.iter().find(|i| i.id == root_id).ok_or_else(|| issue("not-found", None, Some(root_id)))?;
    if !root.plan || root.depends_on.is_empty() { return Err(issue("not-a-plan", None, Some(root_id))); }
    let steps = plan_items(root, items);
    let handoffs: HashMap<String, String> = root.auto_run.as_ref()
        .and_then(|r| r.get("log")).and_then(Value::as_array)
        .map(|log| log.iter().filter(|e| e.get("kind").and_then(Value::as_str) == Some("next"))
            .filter_map(|e| Some((e.get("taskId")?.as_str()?.to_string(), e.get("text")?.as_str()?.to_string())))
            .collect())
        .unwrap_or_default();
    let node = |item: &WorkItem| Node {
        title: if item.title.trim().is_empty() { item.body.lines().next().unwrap_or("").trim().to_string() } else { item.title.trim().to_string() },
        body: norm(&item.body),
        id: Some(item.id.clone()),
        to: item.assignee_agent_id.as_deref().map(|a| assignee_label(a, members)),
        agent: item.agent.clone(),
        max_follow_ups: item.max_follow_ups,
        permission_wait_minutes: item.permission_wait_minutes,
        status: Some(status_name(&item.status).into()),
        ..Default::default()
    };
    let mut doc = PlanDoc { root: node(root), steps: vec![] };
    doc.root.auto_run = root.auto_run.as_ref().and_then(|r| {
        let state = r.get("state").and_then(Value::as_str)?;
        Some(match r.get("pauseReason").and_then(Value::as_str) {
            Some(reason) if state == "paused" => format!("paused ({reason})"),
            _ => state.to_string(),
        })
    });
    let ids: Vec<&str> = steps.iter().map(|s| s.id.as_str()).collect();
    for (n, item) in steps.iter().enumerate() {
        let mut step = node(item);
        let default: Vec<&str> = if n == 0 { vec![] } else { vec![ids[n - 1]] };
        let same = item.depends_on.len() == default.len() && item.depends_on.iter().all(|d| default.contains(&d.as_str()));
        step.after = if same { After::Default } else if item.depends_on.is_empty() { After::None } else { After::Refs(item.depends_on.clone()) };
        step.handoff = handoffs.get(&item.id).cloned();
        doc.steps.push(step);
    }
    let text = format!("<!-- Agent Office plan. Edit it and import it again to update the plan; status, auto-run and handoff are read-only. -->\n\n{}", render(&doc));
    // 다시 읽어 같은 정의가 나오는지 확인한다(본문의 닫히지 않은 펜스 등).
    match parse(&text) {
        Ok(back) if back.steps.len() == doc.steps.len()
            && std::iter::once((&back.root, &doc.root)).chain(back.steps.iter().zip(&doc.steps)).all(|(a, b)| a.title == b.title && a.body == b.body) => Ok(text),
        Ok(back) => {
            let bad = std::iter::once((&back.root, &doc.root)).chain(back.steps.iter().zip(&doc.steps))
                .find(|(a, b)| a.title != b.title || a.body != b.body).and_then(|(_, b)| b.id.clone()).unwrap_or_else(|| root_id.to_string());
            Err(issue("unsafe-body", None, Some(&bad)))
        }
        Err(_) => Err(issue("unsafe-body", None, Some(root_id))),
    }
}

/// CLI가 정한 id를 문서에 채운다(수신함 파일용). 모든 노드에 id가 생긴다.
pub fn with_ids(doc: &PlanDoc, change: &PlanChange) -> PlanDoc {
    let mut doc = doc.clone();
    doc.root.id = Some(change.root_id.clone());
    let named: HashSet<String> = doc.steps.iter().filter_map(|s| s.id.clone()).collect();
    let mut fresh = change.creates.iter().filter(|c| !c.plan && !named.contains(&c.id));
    for step in doc.steps.iter_mut().filter(|s| s.id.is_none()) {
        if let Some(created) = fresh.next() { step.id = Some(created.id.clone()); }
    }
    doc
}

// ── 템플릿 ───────────────────────────────────────────────────────────

struct TemplateText {
    head: &'static str,
    title: &'static str,
    memo: &'static str,
    step1: &'static str,
    step1_body: &'static str,
    step2: &'static str,
    step2_body: &'static str,
    step3: &'static str,
    step3_body: &'static str,
}

fn template_text(lang: &str) -> TemplateText {
    match lang {
        "ko" => TemplateText {
            head: "Agent Office 자동화 플랜 템플릿.
- `# 제목`은 플랜 루트(플랜 메모)입니다. 그 아래 본문이 플랜 메모이고 모든 단계가 받습니다. 비워 둘 수 없습니다.
- `## 제목`이 단계입니다. 하나 이상 필요하고, 문서 순서대로 앞 단계를 기다립니다.
- 제목 바로 아래 ```plan / ```step 블록에 `키: 값`을 씁니다. 모두 선택입니다.
  id(있으면 그 업무를 고침, 새 플랜이면 쓰지 않음) · to(담당 캐릭터 이름이나 id, 비우면 자동 진행이 진행자에게 맡김) ·
  cli(claude·codex·agy·kilo·pi) · model · effort · max-follow-ups(0~99) · permission-wait-minutes(1~1440) ·
  단계만: key(다른 단계가 가리킬 이름) · after(기다릴 단계 key·id 또는 보드 업무 id, 쉼표로, 기다리지 않으면 none)
- status·auto-run·handoff는 내보내기의 읽기용 주석이라 가져올 때 무시합니다.
- 본문에서 #·## 로 시작하는 줄을 쓰려면 앞에 \\ 를 붙이세요(### 이하는 그대로). 이 안내 같은 HTML 주석은 가져올 때 버립니다.
- 저장소·예약 같은 나머지 설정은 가져온 뒤 office-task edit 이나 앱에서 정합니다.",
            title: "플랜 제목",
            memo: "목표: 이 플랜으로 이루려는 것.\n\n맥락: 단계들이 알아야 할 배경·제약·완료 기준.",
            step1: "첫 단계",
            step1_body: "이 단계에서 할 일과 끝났다고 볼 기준.",
            step2: "두 번째 단계",
            step2_body: "앞 단계가 끝나면 이어서 할 일.",
            step3: "갈래 단계",
            step3_body: "after로 기다릴 단계를 직접 정한 예. 첫 단계만 기다립니다.",
        },
        "ja" => TemplateText {
            head: "Agent Office 自動化プランのテンプレート。
- `# タイトル` がプランルート(プランメモ)です。その下の本文がプランメモで、すべてのステップに渡されます。空にはできません。
- `## タイトル` がステップです。1つ以上必要で、文書の順に前のステップを待ちます。
- タイトル直下の ```plan / ```step ブロックに `キー: 値` を書きます。すべて任意です。
  id(あればそのタスクを更新、新しいプランでは書かない) · to(担当キャラクターの名前か id、空なら自動進行が進行役に任せる) ·
  cli(claude・codex・agy・kilo・pi) · model · effort · max-follow-ups(0〜99) · permission-wait-minutes(1〜1440) ·
  ステップのみ: key(他のステップが指す名前) · after(待つステップの key・id またはボードのタスク id、カンマ区切り、待たないなら none)
- status・auto-run・handoff はエクスポートの読み取り専用の注記で、インポート時は無視します。
- 本文で # や ## で始まる行を書くには先頭に \\ を付けてください(### 以下はそのまま)。この案内のような HTML コメントはインポート時に捨てます。
- リポジトリや予約などの残りの設定は、インポート後に office-task edit かアプリで設定します。",
            title: "プランのタイトル",
            memo: "目標: このプランで達成したいこと。\n\n背景: ステップが知っておくべき前提・制約・完了基準。",
            step1: "最初のステップ",
            step1_body: "このステップでやることと完了の基準。",
            step2: "2番目のステップ",
            step2_body: "前のステップが終わったら続けてやること。",
            step3: "分岐ステップ",
            step3_body: "after で待つステップを直接指定した例。最初のステップだけを待ちます。",
        },
        "fr" => TemplateText {
            head: "Modèle de plan d'automatisation Agent Office.
- `# Titre` est la racine du plan (le mémo du plan). Le texte en dessous est le mémo, transmis à chaque étape. Il ne peut pas être vide.
- `## Titre` est une étape. Il en faut au moins une ; chaque étape attend la précédente dans l'ordre du document.
- Juste sous un titre, un bloc ```plan / ```step contient des lignes `clé: valeur`, toutes facultatives :
  id (présent : met à jour cette tâche ; absent pour un nouveau plan) · to (nom ou id du personnage ; vide : l'auto-exécution confie l'étape à son meneur) ·
  cli (claude, codex, agy, kilo, pi) · model · effort · max-follow-ups (0–99) · permission-wait-minutes (1–1440) ·
  étapes seulement : key (nom que d'autres étapes citent) · after (clés ou id des étapes attendues, ou id de tâches du tableau, séparés par des virgules ; none pour n'attendre rien)
- status, auto-run et handoff sont des notes en lecture seule de l'export ; l'import les ignore.
- Pour écrire dans un texte une ligne qui commence par # ou ##, faites-la précéder de \\ (### et au-delà restent tels quels). Les commentaires HTML comme ce guide sont ignorés à l'import.
- Les autres réglages (dépôt, planification) se font après l'import avec office-task edit ou dans l'app.",
            title: "Titre du plan",
            memo: "Objectif : ce que ce plan doit accomplir.\n\nContexte : ce que les étapes doivent savoir (contraintes, critère de fin).",
            step1: "Première étape",
            step1_body: "Ce qu'il faut faire dans cette étape et quand elle est finie.",
            step2: "Deuxième étape",
            step2_body: "La suite, une fois l'étape précédente terminée.",
            step3: "Étape en parallèle",
            step3_body: "Exemple d'after explicite : elle n'attend que la première étape.",
        },
        "zh-Hans" => TemplateText {
            head: "Agent Office 自动化计划模板。
- `# 标题` 是计划根(计划备忘)。其下正文就是计划备忘,每个步骤都会收到,不能为空。
- `## 标题` 是步骤。至少需要一个,按文档顺序等待前一步骤。
- 标题正下方的 ```plan / ```step 块里写 `键: 值`,全部可选:
  id(有则更新该任务,新计划不写) · to(负责角色的名字或 id,留空则由自动执行交给主持者) ·
  cli(claude·codex·agy·kilo·pi) · model · effort · max-follow-ups(0~99) · permission-wait-minutes(1~1440) ·
  仅步骤: key(供其他步骤引用的名字) · after(要等待的步骤 key·id 或看板任务 id,用逗号分隔,不等待写 none)
- status·auto-run·handoff 是导出时的只读注释,导入时忽略。
- 正文中要写以 # 或 ## 开头的行,请在前面加 \\(### 及以下照常)。像这段说明一样的 HTML 注释导入时会被丢弃。
- 仓库、定时等其余设置,导入后用 office-task edit 或在应用中设置。",
            title: "计划标题",
            memo: "目标:这个计划要达成什么。\n\n背景:各步骤需要知道的前提、限制和完成标准。",
            step1: "第一步",
            step1_body: "这一步要做什么,以及怎样算完成。",
            step2: "第二步",
            step2_body: "前一步完成后接着做的事。",
            step3: "分支步骤",
            step3_body: "用 after 直接指定等待步骤的例子。只等待第一步。",
        },
        "zh-Hant" => TemplateText {
            head: "Agent Office 自動化計畫範本。
- `# 標題` 是計畫根(計畫備忘)。其下內文就是計畫備忘,每個步驟都會收到,不能留空。
- `## 標題` 是步驟。至少需要一個,依文件順序等待前一步驟。
- 標題正下方的 ```plan / ```step 區塊寫 `鍵: 值`,全部可選:
  id(有則更新該任務,新計畫不寫) · to(負責角色的名稱或 id,留空則由自動進行交給主持者) ·
  cli(claude·codex·agy·kilo·pi) · model · effort · max-follow-ups(0~99) · permission-wait-minutes(1~1440) ·
  僅步驟: key(供其他步驟引用的名稱) · after(要等待的步驟 key·id 或看板任務 id,以逗號分隔,不等待寫 none)
- status·auto-run·handoff 是匯出時的唯讀註記,匯入時忽略。
- 內文中要寫以 # 或 ## 開頭的行,請在前面加 \\(### 以下照常)。像這段說明一樣的 HTML 註解匯入時會被捨棄。
- 儲存庫、排程等其餘設定,匯入後用 office-task edit 或在 App 中設定。",
            title: "計畫標題",
            memo: "目標:這個計畫要達成什麼。\n\n背景:各步驟需要知道的前提、限制與完成標準。",
            step1: "第一步",
            step1_body: "這一步要做什麼,以及怎樣算完成。",
            step2: "第二步",
            step2_body: "前一步完成後接著做的事。",
            step3: "分支步驟",
            step3_body: "用 after 直接指定等待步驟的例子。只等待第一步。",
        },
        _ => TemplateText {
            head: "Agent Office automation plan template.
- `# Title` is the plan root (the plan memo). The text under it is the plan memo, given to every step. It cannot be empty.
- `## Title` is a step. A plan needs at least one; each step waits on the one before it, in document order.
- Right under a title, a ```plan / ```step block holds `key: value` lines, all optional:
  id (present: updates that task; leave it out for a new plan) · to (character name or id; empty: auto-run gives the step to its runner) ·
  cli (claude, codex, agy, kilo, pi) · model · effort · max-follow-ups (0-99) · permission-wait-minutes (1-1440) ·
  steps only: key (a name other steps refer to) · after (keys or ids of the steps to wait on, or board task ids, comma separated; none to wait on nothing)
- status, auto-run and handoff are read-only notes in an export; import ignores them.
- To write a line starting with # or ## in a text, put \\ in front of it (### and deeper stay as they are). HTML comments like this guide are dropped on import.
- Set the rest (repository, schedule) after the import with office-task edit or in the app.",
            title: "Plan title",
            memo: "Goal: what this plan should achieve.\n\nContext: what the steps need to know (background, constraints, when it is done).",
            step1: "First step",
            step1_body: "What to do in this step and how to tell it is done.",
            step2: "Second step",
            step2_body: "What comes next, once the step before is done.",
            step3: "Parallel step",
            step3_body: "An explicit after: this step waits only on the first step.",
        },
    }
}

/// 언어 코드(설정값·로케일)를 템플릿 언어로.
pub fn template_lang(code: &str) -> &'static str {
    let lower = code.trim().to_ascii_lowercase().replace('_', "-");
    if lower.starts_with("ko") { "ko" }
    else if lower.starts_with("ja") { "ja" }
    else if lower.starts_with("fr") { "fr" }
    else if lower.starts_with("zh-hant") || lower.starts_with("zh-tw") || lower.starts_with("zh-hk") || lower.starts_with("zh-mo") { "zh-Hant" }
    else if lower.starts_with("zh") { "zh-Hans" }
    else { "en" }
}

/// 설정값(`system`이면 OS 로케일)을 템플릿 언어로.
pub fn template_lang_for_setting(setting: &str) -> &'static str {
    let s = setting.trim();
    if s.is_empty() || s.eq_ignore_ascii_case("system") {
        return template_lang(&sys_locale::get_locale().unwrap_or_default());
    }
    template_lang(s)
}

/// 채워 쓸 템플릿. 그대로 가져와도 통과한다(세 단계, 마지막은 갈래 예시).
pub fn template(lang: &str) -> String {
    let t = template_text(template_lang(lang));
    format!(
        "<!--\n{head}\n-->\n\n# {title}\n\n```plan\nto:\n```\n\n{memo}\n\n## {s1}\n\n```step\nkey: first\n```\n\n{b1}\n\n## {s2}\n\n{b2}\n\n## {s3}\n\n```step\nafter: first\n```\n\n{b3}\n",
        head = t.head, title = t.title, memo = t.memo, s1 = t.step1, b1 = t.step1_body, s2 = t.step2, b2 = t.step2_body, s3 = t.step3, b3 = t.step3_body,
    )
}

/// 결과 요약(CLI 출력). 한 줄에 업무 하나.
pub fn summary_lines(change: &PlanChange) -> Vec<String> {
    let mut out = vec![format!(
        "plan {} {}: {} created, {} updated, {} deleted, {} unchanged",
        change.root_id, if change.created_plan { "(new)" } else { "(update)" },
        change.creates.len(), change.updates.len(), change.deletes.len(), change.unchanged,
    )];
    for c in &change.creates { out.push(format!("+ {} {}{}", c.id, c.title, if c.plan { " (plan root)" } else { "" })); }
    for u in &change.updates { out.push(format!("~ {} {} ({})", u.id, u.title, u.fields.join(", "))); }
    for d in &change.deletes { out.push(format!("- {} {}", d.id, d.title)); }
    for w in &change.warnings { out.push(format!("warning: {}", w.message)); }
    out
}

/// 렌더러·웹이 부르는 한 번의 맞추기 요청.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolveRequest {
    pub markdown: String,
    pub items: Vec<WorkItem>,
    #[serde(default)]
    pub members: Vec<Member>,
    #[serde(default)]
    pub force: bool,
    #[serde(default)]
    pub new_ids: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Member {
    pub id: String,
    pub name: String,
}

/// `{ok: true, change}` 또는 `{ok: false, issues}`.
pub fn resolve_request(req: ResolveRequest) -> Value {
    let doc = match parse(&req.markdown) {
        Ok(doc) => doc,
        Err(issues) => return json!({ "ok": false, "issues": issues }),
    };
    let members: Vec<(String, String)> = req.members.into_iter().map(|m| (m.id, m.name)).collect();
    let new_ids: HashSet<String> = req.new_ids.into_iter().collect();
    let pending = HashSet::new();
    let opts = ResolveOpts { members: &members, accept_remote_ids: false, force: req.force, new_ids: &new_ids, pending: &pending };
    match resolve(&doc, &req.items, &opts) {
        Ok(change) => json!({ "ok": true, "change": change }),
        Err(issues) => json!({ "ok": false, "issues": issues }),
    }
}

/// 수신함 가져오기 요청 파일(`plan-import:` 머리 + 문서).
pub fn inbox_request(doc: &PlanDoc, change: &PlanChange, force: bool) -> String {
    let filled = with_ids(doc, change);
    let new: Vec<&str> = change.creates.iter().map(|c| c.id.as_str()).collect();
    let mut head = format!("---\nplan-import: {}\n", change.root_id);
    if !new.is_empty() { head.push_str(&format!("new: {}\n", new.join(", "))); }
    if force { head.push_str("force: true\n"); }
    head.push_str("---\n");
    format!("{head}{}", render(&filled))
}

/// 내보내기의 담당 목록 모양 맞추기.
pub fn members_of(names: &BTreeMap<String, String>) -> Vec<(String, String)> {
    names.iter().map(|(id, name)| (id.clone(), name.clone())).collect()
}

#[cfg(test)]
mod tests;
