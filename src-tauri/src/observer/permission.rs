// src-tauri/src/observer/permission.rs
//
// 권한 요청·선택지 중계. Claude Code의 `PermissionRequest` 훅은 권한 대화상자가 뜰 때
// 불리고, 훅이 결정(허용·거부, AskUserQuestion이면 답)을 돌려주면 Claude가 그대로 따른다.
// forwarder가 이 훅 body를 옵저버 서버 `/permission`에 보내고 답이 올 때까지 기다린다.
// 웹 상태판과 앱 터미널 탭의 대화 보기가 그 사이 이 대기열을 보여 주고 답을 넣는다.
// 중계는 앱이 도는 동안 늘 켜져 있다(`lib.rs`) — 꺼 두면 훅이 바로 끝난다(시험·앱 종료 직전).
//
// **터미널과 다투지 않는다**: 훅이 기다리는 동안에도 TUI에는 평소 대화상자가 함께 뜨고,
// 먼저 답한 쪽이 이긴다(2.1.332 실측 — 터미널에서 먼저 고르면 늦게 온 훅의 답은 버려진다).
// 그래서 웹 응답은 "추가 입력 경로"일 뿐 모드 전환이 없다. 키 입력을 흉내 내지 않는다.
//
// **예외 — agy `ask_question`**: agy 훅(`PreToolUse`)은 허용·거부만 돌려줄 수 있고 답을 넣을
// 길이 없다. 그래서 훅은 질문을 알리기만 하고(`open_agy_question`, 기다리지 않는다), 웹 답은
// 터미널 대화상자에 키 입력으로 넣는다(`agy_answer_keys`, 1.5.19 실측 키). 질문이 뜬 뒤 사람이
// 그 터미널에 무엇이든 쳤으면 대화상자 상태를 알 수 없으므로 키를 보내지 않는다(`ask-terminal-touched`).
//
// 대기 항목이 사라지는 경우:
// - 웹에서 답함 → 결정 JSON을 forwarder에 돌려준다.
// - 웹에서 닫음·중계 꺼짐·대기 상한 → 빈 답(결정 없음). 터미널 대화상자는 그대로다.
// - 터미널에서 먼저 답함 → 그 뒤 오는 훅(같은 도구의 PostToolUse, 턴 경계)으로 정리한다.
// - forwarder가 죽음(CLI 종료) → 연결이 끊겨 서버 쪽 대기가 풀리며 지운다.
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::{json, Map, Value};
use tokio::sync::oneshot;

/// 세션 하나가 동시에 들고 있을 수 있는 대기 수(병렬 도구 호출이라도 이 정도면 넉넉하다).
const MAX_PENDING_PER_SESSION: usize = 16;
/// 웹으로 보내는 도구 입력의 문자열 하나 상한(Write 본문 같은 것).
const MAX_INPUT_STRING: usize = 6000;
/// 웹으로 보내는 배열 하나의 항목 상한.
const MAX_INPUT_ITEMS: usize = 40;
/// 답 하나(선택지 라벨·직접 입력)의 문자 상한.
const MAX_ANSWER_CHARS: usize = 4000;
/// 거부 사유의 문자 상한.
const MAX_MESSAGE_CHARS: usize = 2000;
/// 웹에서 거부할 때 사유를 안 쓰면 에이전트에게 이렇게 알린다.
const DEFAULT_DENY_MESSAGE: &str = "The user denied this request from the Agent Office web dashboard.";

/// 웹에 보이는 대기 항목.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingAsk {
    pub id: String,
    pub tool_name: String,
    /// 도구 입력(긴 문자열은 잘라서).
    pub tool_input: Value,
    /// "다시 묻지 않기"(Claude가 제안한 권한 규칙)를 고를 수 있는가.
    pub can_always: bool,
    /// 서브에이전트가 낸 요청인가.
    pub sidechain: bool,
    /// 받은 시각(유닉스 ms).
    pub at: u64,
}

/// 웹에서 고른 답.
#[derive(Debug, Clone, PartialEq)]
pub enum AskDecision {
    /// 허용. `answers`는 AskUserQuestion의 질문 → 답, `always`는 제안된 권한 규칙까지 적용.
    Allow { answers: Option<HashMap<String, String>>, always: bool },
    Deny { message: Option<String> },
    /// 결정하지 않고 웹에서만 내린다(터미널 대화상자는 그대로).
    Dismiss,
}

impl AskDecision {
    /// 화면의 단추(`allow`·`always`·`deny`·`dismiss`) → 결정. 웹 상태판과 앱 대화 보기가 같이 쓴다.
    pub fn from_action(
        action: &str,
        answers: Option<HashMap<String, String>>,
        message: Option<String>,
    ) -> Result<Self, String> {
        Ok(match action {
            "allow" => Self::Allow { answers, always: false },
            "always" => Self::Allow { answers: None, always: true },
            "deny" => Self::Deny { message },
            "dismiss" => Self::Dismiss,
            _ => return Err("bad-request".into()),
        })
    }
}

struct Entry {
    session_id: String,
    view: PendingAsk,
    input: Value,
    suggestions: Option<Value>,
    reply: Reply,
}

/// 답을 돌려줄 곳.
enum Reply {
    /// Claude forwarder·pi 확장이 기다리는 요청 연결.
    Hook(oneshot::Sender<String>),
    /// agy `ask_question`: 터미널 대화상자에 키로 넣는다. `call_id`는 agy `toolCall.id`.
    Keys { call_id: Option<String> },
}

impl Reply {
    fn is_open(&self) -> bool {
        match self {
            Self::Hook(tx) => !tx.is_closed(),
            Self::Keys { .. } => true,
        }
    }
}

/// agy 질문의 답을 터미널에 넣는 함수: (세션 id, 질문이 뜬 시각 ms, 차례로 보낼 키 조각).
/// 앱이 켜질 때 `lib.rs`가 세션 관리자·입력 관문으로 만든다. 못 보내면 오류 코드.
pub type KeyWriter = Box<dyn Fn(&str, u64, Vec<String>) -> Result<(), String> + Send + Sync>;

#[derive(Default)]
pub struct PermissionRelay {
    enabled: AtomicBool,
    next: AtomicU64,
    entries: Mutex<HashMap<String, Entry>>,
    key_writer: Mutex<Option<KeyWriter>>,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

impl PermissionRelay {
    pub fn new() -> Self {
        Self::default()
    }

    /// 켜고 끈다. 끄면 기다리던 것은 모두 "결정 없음"으로 푼다.
    pub fn set_enabled(&self, on: bool) {
        self.enabled.store(on, Ordering::SeqCst);
        if !on {
            self.entries.lock().unwrap().clear();
        }
    }

    pub fn is_enabled(&self) -> bool {
        self.enabled.load(Ordering::SeqCst)
    }

    /// 훅 body를 대기열에 넣는다. 꺼져 있거나 body를 못 읽으면 None(forwarder는 바로 끝난다).
    pub fn open(&self, session_id: &str, body: &[u8]) -> Option<(String, oneshot::Receiver<String>)> {
        if !self.is_enabled() {
            return None;
        }
        let body: Value = serde_json::from_slice(body).ok()?;
        let tool_name = body.get("tool_name")?.as_str()?.to_string();
        let input = body.get("tool_input").cloned().unwrap_or(Value::Object(Map::new()));
        let suggestions = body
            .get("permission_suggestions")
            .filter(|s| s.as_array().is_some_and(|a| !a.is_empty()))
            .cloned();
        let sidechain = body.get("agent_id").and_then(Value::as_str).is_some_and(|s| !s.is_empty());
        let mut entries = self.entries.lock().unwrap();
        if entries.values().filter(|e| e.session_id == session_id).count() >= MAX_PENDING_PER_SESSION {
            return None;
        }
        let id = format!("ask-{}", self.next.fetch_add(1, Ordering::SeqCst) + 1);
        let (tx, rx) = oneshot::channel();
        let view = PendingAsk {
            id: id.clone(),
            tool_name,
            tool_input: clip_input(&input),
            // AskUserQuestion은 규칙이 없다(물을 때마다 답해야 한다).
            can_always: suggestions.is_some(),
            sidechain,
            at: now_ms(),
        };
        entries.insert(id.clone(), Entry { session_id: session_id.to_string(), view, input, suggestions, reply: Reply::Hook(tx) });
        Some((id, rx))
    }

    /// agy 질문에 답할 때 쓸 키 입력 함수를 단다(앱 부팅 때 한 번).
    pub fn set_key_writer(&self, writer: KeyWriter) {
        *self.key_writer.lock().unwrap() = Some(writer);
    }

    /// agy `PreToolUse`(`ask_question`) body를 대기열에 넣는다. 웹에는 Claude AskUserQuestion과
    /// 같은 모양으로 보인다. 같은 호출을 두 번 받으면(훅 재시도) 하나만 둔다. 넣었으면 id.
    pub fn open_agy_question(&self, session_id: &str, body: &Value) -> Option<String> {
        if !self.is_enabled() {
            return None;
        }
        let call = body.get("toolCall")?;
        if call.get("name")?.as_str()? != AGY_ASK_TOOL {
            return None;
        }
        let questions = agy_questions(call.get("args")?)?;
        let call_id = call.get("id").and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string);
        let mut entries = self.entries.lock().unwrap();
        let mine = |e: &&Entry| e.session_id == session_id;
        if call_id.is_some()
            && entries.values().filter(mine).any(|e| matches!(&e.reply, Reply::Keys { call_id: c } if *c == call_id))
        {
            return None;
        }
        if entries.values().filter(mine).count() >= MAX_PENDING_PER_SESSION {
            return None;
        }
        let id = format!("ask-{}", self.next.fetch_add(1, Ordering::SeqCst) + 1);
        let view_questions: Vec<Value> = questions
            .iter()
            .map(|q| {
                json!({
                    "question": q.question,
                    "multiSelect": q.multi,
                    "options": q.options.iter().map(|o| json!({ "label": o })).collect::<Vec<_>>(),
                })
            })
            .collect();
        let view = PendingAsk {
            id: id.clone(),
            tool_name: "AskUserQuestion".into(),
            tool_input: clip_input(&json!({ "questions": view_questions })),
            can_always: false,
            sidechain: false,
            at: now_ms(),
        };
        let input = call.get("args").cloned().unwrap_or(Value::Null);
        entries.insert(
            id.clone(),
            Entry { session_id: session_id.to_string(), view, input, suggestions: None, reply: Reply::Keys { call_id } },
        );
        Some(id)
    }

    /// agy 질문 호출이 끝났다(PostToolUse — 터미널이든 웹이든 답했다). id가 없으면 그 세션의 agy 질문을 모두 내린다.
    pub fn settle_agy_call(&self, session_id: &str, call_id: Option<&str>) {
        self.entries.lock().unwrap().retain(|_, e| {
            let Reply::Keys { call_id: c } = &e.reply else { return true };
            !(e.session_id == session_id && (call_id.is_none() || c.as_deref() == call_id))
        });
    }

    /// forwarder 연결이 끝났다(답했든 끊겼든). 남아 있으면 지운다.
    pub fn withdraw(&self, id: &str) {
        self.entries.lock().unwrap().remove(id);
    }

    /// 한 세션의 대기 항목(받은 순서).
    pub fn list(&self, session_id: &str) -> Vec<PendingAsk> {
        let entries = self.entries.lock().unwrap();
        let mut out: Vec<PendingAsk> = entries
            .values()
            .filter(|e| e.session_id == session_id && e.reply.is_open())
            .map(|e| e.view.clone())
            .collect();
        out.sort_by_key(|a| (a.at, a.id.clone()));
        out
    }

    /// 웹의 답을 넣는다. 이미 없어진 항목이면 `ask-gone`.
    pub fn answer(&self, id: &str, decision: AskDecision) -> Result<(), String> {
        let mut entries = self.entries.lock().unwrap();
        let entry = entries.get(id).ok_or_else(|| "ask-gone".to_string())?;
        if matches!(entry.reply, Reply::Keys { .. }) {
            match decision {
                AskDecision::Dismiss => {}
                AskDecision::Deny { .. } | AskDecision::Allow { always: true, .. } => return Err("ask-invalid".into()),
                AskDecision::Allow { answers, always: false } => {
                    let questions = agy_questions(&entry.input).ok_or("ask-invalid")?;
                    let answers = validate_answers(&entry.input, answers.unwrap_or_default())?;
                    let keys = agy_answer_keys(&questions, &answers)?;
                    let writer = self.key_writer.lock().unwrap();
                    let writer = writer.as_ref().ok_or("ask-gone")?;
                    writer(&entry.session_id, entry.view.at, keys)?;
                }
            }
            entries.remove(id);
            return Ok(());
        }
        let reply = match decision {
            AskDecision::Dismiss => None,
            AskDecision::Deny { message } => {
                let message = message
                    .map(|m| m.trim().to_string())
                    .filter(|m| !m.is_empty())
                    .unwrap_or_else(|| DEFAULT_DENY_MESSAGE.to_string());
                if message.chars().count() > MAX_MESSAGE_CHARS {
                    return Err("too-large".into());
                }
                Some(json!({ "behavior": "deny", "message": message }))
            }
            AskDecision::Allow { answers, always } => {
                let mut decision = json!({ "behavior": "allow" });
                if entry.view.tool_name == "AskUserQuestion" {
                    let answers = validate_answers(&entry.input, answers.unwrap_or_default())?;
                    let mut updated = entry.input.clone();
                    if let Some(map) = updated.as_object_mut() {
                        map.insert("answers".into(), json!(answers));
                    }
                    decision["updatedInput"] = updated;
                } else if always {
                    let Some(suggestions) = &entry.suggestions else {
                        return Err("ask-no-rule".into());
                    };
                    decision["updatedPermissions"] = suggestions.clone();
                }
                Some(decision)
            }
        };
        let entry = entries.remove(id).expect("checked above");
        if let (Some(decision), Reply::Hook(tx)) = (reply, entry.reply) {
            let out = json!({
                "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": decision }
            });
            // forwarder가 이미 끊겼으면 보낼 곳이 없다 — 터미널에서 답한 뒤라는 뜻이다.
            tx.send(out.to_string()).map_err(|_| "ask-gone".to_string())?;
        }
        Ok(())
    }

    /// 세션의 대기를 모두 푼다(턴이 끝나거나 새 프롬프트 — 터미널에서 이미 답했다).
    pub fn settle_session(&self, session_id: &str) {
        self.entries.lock().unwrap().retain(|_, e| e.session_id != session_id);
    }

    /// 같은 도구 호출이 끝났다(터미널에서 허용·실패했다). 입력이 같은 대기를 풀고,
    /// 입력에 부가 필드가 붙어 정확히 안 맞더라도 같은 도구의 대기 항목이 하나뿐이면 함께 푼다.
    pub fn settle_tool(&self, session_id: &str, tool_name: &str, tool_input: &Value) {
        let key = settle_key(tool_name, tool_input);
        let mut entries = self.entries.lock().unwrap();
        let before = entries.len();
        entries.retain(|_, e| {
            !(e.session_id == session_id && e.view.tool_name == tool_name && settle_key(tool_name, &e.input) == key)
        });
        if entries.len() == before {
            let mut matching = entries
                .iter()
                .filter(|(_, e)| e.session_id == session_id && e.view.tool_name == tool_name && e.reply.is_open())
                .map(|(id, _)| id.clone());
            if let (Some(only), None) = (matching.next(), matching.next()) {
                entries.remove(&only);
            }
        }
    }
}

/// PostToolUse 입력과 대기 항목을 맞춰 볼 열쇠. AskUserQuestion은 답한 뒤 입력에 `answers`와
/// `annotations`(2.1.333 실측, 메모가 없어도 `{}`) 같은 답 필드가 붙어 오므로 `questions`만 본다.
fn settle_key(tool_name: &str, input: &Value) -> Value {
    if tool_name == "AskUserQuestion" {
        return input.get("questions").cloned().unwrap_or(Value::Null);
    }
    input.clone()
}

/// AskUserQuestion 답 검사: 질문마다 비지 않은 답이 하나씩, 질문에 없는 키는 받지 않는다.
fn validate_answers(input: &Value, answers: HashMap<String, String>) -> Result<Map<String, Value>, String> {
    let questions: Vec<&str> = input
        .get("questions")
        .and_then(Value::as_array)
        .map(|qs| qs.iter().filter_map(|q| q.get("question").and_then(Value::as_str)).collect())
        .unwrap_or_default();
    if questions.is_empty() {
        return Err("ask-invalid".into());
    }
    if answers.keys().any(|k| !questions.contains(&k.as_str())) {
        return Err("ask-invalid".into());
    }
    let mut out = Map::new();
    for q in questions {
        let a = answers.get(q).map(|a| a.trim()).unwrap_or("");
        if a.is_empty() {
            return Err("ask-unanswered".into());
        }
        if a.chars().count() > MAX_ANSWER_CHARS {
            return Err("too-large".into());
        }
        out.insert(q.to_string(), Value::String(a.to_string()));
    }
    Ok(out)
}

/// agy가 질문을 띄우는 도구 이름.
pub const AGY_ASK_TOOL: &str = "ask_question";

/// agy `ask_question` 질문 하나. args 모양(1.5.19 실측):
/// `{"questions":[{"question":"…","options":["…"],"is_multi_select":false}]}`.
#[derive(Debug, Clone, PartialEq)]
pub struct AgyQuestion {
    pub question: String,
    pub options: Vec<String>,
    pub multi: bool,
}

/// agy 질문 목록. 질문 글이 빈 항목은 건너뛰고, 하나도 없으면 None.
pub fn agy_questions(args: &Value) -> Option<Vec<AgyQuestion>> {
    let out: Vec<AgyQuestion> = args
        .get("questions")?
        .as_array()?
        .iter()
        .filter_map(|q| {
            let question = q.get("question")?.as_str()?.to_string();
            let options = q
                .get("options")
                .and_then(Value::as_array)
                .map(|opts| {
                    opts.iter()
                        .filter_map(|o| o.as_str().or_else(|| o.get("label").and_then(Value::as_str)))
                        .map(str::to_string)
                        .collect()
                })
                .unwrap_or_default();
            let multi = q
                .get("is_multi_select")
                .or_else(|| q.get("multiSelect"))
                .and_then(Value::as_bool)
                .unwrap_or(false);
            (!question.trim().is_empty()).then_some(AgyQuestion { question, options, multi })
        })
        .collect();
    (!out.is_empty()).then_some(out)
}

const KEY_DOWN: &str = "\x1b[B";
const KEY_ENTER: &str = "\r";
const KEY_SPACE: &str = " ";

/// 웹 답(질문 → "고른 것, 고른 것, 직접 쓴 글")을 agy 대화상자 키 조각으로 바꾼다.
/// 대화상자는 첫 질문·첫 선택지에서 시작하고 질문을 하나씩 보인다(1.5.19 실측):
/// ↓ 이동, space 켜고 끄기(복수), Enter 고르기·다음 질문(마지막이면 모두 제출),
/// 선택지 뒤의 "Write-in…"에서 Enter → 입력칸, 붙여넣고 Enter → 다음 질문.
pub fn agy_answer_keys(questions: &[AgyQuestion], answers: &Map<String, Value>) -> Result<Vec<String>, String> {
    let mut keys = Vec::new();
    for q in questions {
        let answer = answers.get(&q.question).and_then(Value::as_str).ok_or("ask-unanswered")?;
        let (picks, typed) = split_agy_answer(q, answer);
        if picks.is_empty() && typed.is_none() {
            return Err("ask-invalid".into());
        }
        let write_in = q.options.len();
        let mut cursor = 0;
        let move_to = |keys: &mut Vec<String>, cursor: &mut usize, to: usize| {
            keys.extend(std::iter::repeat_n(KEY_DOWN.to_string(), to - *cursor));
            *cursor = to;
        };
        if q.multi {
            for k in picks {
                move_to(&mut keys, &mut cursor, k);
                keys.push(KEY_SPACE.into());
            }
        } else if let Some(&k) = picks.first() {
            move_to(&mut keys, &mut cursor, k);
        }
        match typed {
            Some(text) => {
                move_to(&mut keys, &mut cursor, write_in);
                keys.push(KEY_ENTER.into());
                keys.push(format!("\x1b[200~{text}\x1b[201~"));
                keys.push(KEY_ENTER.into());
            }
            None => keys.push(KEY_ENTER.into()),
        }
    }
    Ok(keys)
}

/// 답 글 → (고른 선택지 번호(오름차순), 직접 쓴 글). 웹은 고른 것을 앞에, 직접 쓴 글을 맨 뒤에
/// ", "로 잇는다. 단일 선택은 선택지와 똑같을 때만 고른 것으로 본다.
fn split_agy_answer(q: &AgyQuestion, answer: &str) -> (Vec<usize>, Option<String>) {
    let clean = |s: &str| {
        let s: String = s.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
        let s = s.trim().to_string();
        (!s.is_empty()).then_some(s)
    };
    let answer = answer.trim();
    if !q.multi {
        return match q.options.iter().position(|o| o == answer) {
            Some(k) => (vec![k], None),
            None => (Vec::new(), clean(answer)),
        };
    }
    let mut picks = Vec::new();
    let mut rest = answer;
    while !rest.is_empty() {
        // 긴 선택지부터 맞춰 본다("배"와 "배추"가 함께 있을 때).
        let hit = q
            .options
            .iter()
            .enumerate()
            .filter(|(_, o)| !o.is_empty() && (rest == o.as_str() || rest.starts_with(&format!("{o}, "))))
            .max_by_key(|(_, o)| o.len());
        let Some((k, o)) = hit else { break };
        if !picks.contains(&k) {
            picks.push(k);
        }
        rest = rest[o.len()..].trim_start_matches(", ");
    }
    picks.sort_unstable();
    (picks, clean(rest))
}

/// 웹에 보낼 도구 입력. 긴 문자열·배열은 자른다(원본은 답할 때 그대로 쓴다).
fn clip_input(v: &Value) -> Value {
    match v {
        Value::String(s) if s.chars().count() > MAX_INPUT_STRING => {
            let mut cut: String = s.chars().take(MAX_INPUT_STRING).collect();
            cut.push_str("\n…");
            Value::String(cut)
        }
        Value::Array(items) => Value::Array(items.iter().take(MAX_INPUT_ITEMS).map(clip_input).collect()),
        Value::Object(map) => Value::Object(map.iter().map(|(k, v)| (k.clone(), clip_input(v))).collect()),
        other => other.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ask_body() -> Vec<u8> {
        json!({
            "hook_event_name": "PermissionRequest",
            "tool_name": "AskUserQuestion",
            "tool_input": { "questions": [
                { "question": "Color?", "header": "C", "multiSelect": false, "options": [{ "label": "Red" }, { "label": "Blue" }] }
            ]}
        })
        .to_string()
        .into_bytes()
    }

    fn bash_body(cmd: &str) -> Vec<u8> {
        json!({
            "tool_name": "Bash",
            "tool_input": { "command": cmd },
            "permission_suggestions": [{ "type": "addRules", "rules": [{ "toolName": "Bash", "ruleContent": cmd }], "behavior": "allow", "destination": "localSettings" }]
        })
        .to_string()
        .into_bytes()
    }

    fn relay() -> PermissionRelay {
        let r = PermissionRelay::new();
        r.set_enabled(true);
        r
    }

    #[test]
    fn disabled_relay_lets_the_hook_return_at_once() {
        let r = PermissionRelay::new();
        assert!(r.open("s", &ask_body()).is_none());
    }

    #[test]
    fn answering_a_question_returns_updated_input_with_answers() {
        let r = relay();
        let (id, mut rx) = r.open("s", &ask_body()).unwrap();
        assert_eq!(r.list("s").len(), 1);
        assert_eq!(r.answer(&id, AskDecision::Allow { answers: Some(HashMap::new()), always: false }), Err("ask-unanswered".into()));
        let bad = HashMap::from([("Other?".to_string(), "x".to_string())]);
        assert_eq!(r.answer(&id, AskDecision::Allow { answers: Some(bad), always: false }), Err("ask-invalid".into()));
        let ok = HashMap::from([("Color?".to_string(), "Blue".to_string())]);
        r.answer(&id, AskDecision::Allow { answers: Some(ok), always: false }).unwrap();
        let out: Value = serde_json::from_str(&rx.try_recv().unwrap()).unwrap();
        let d = &out["hookSpecificOutput"]["decision"];
        assert_eq!(out["hookSpecificOutput"]["hookEventName"], "PermissionRequest");
        assert_eq!(d["behavior"], "allow");
        assert_eq!(d["updatedInput"]["answers"]["Color?"], "Blue");
        assert_eq!(d["updatedInput"]["questions"][0]["question"], "Color?");
        assert!(r.list("s").is_empty());
    }

    #[test]
    fn always_allow_applies_the_suggested_rule_and_deny_carries_a_message() {
        let r = relay();
        let (a, mut rx_a) = r.open("s", &bash_body("touch x")).unwrap();
        assert!(r.list("s")[0].can_always);
        r.answer(&a, AskDecision::Allow { answers: None, always: true }).unwrap();
        let out: Value = serde_json::from_str(&rx_a.try_recv().unwrap()).unwrap();
        assert_eq!(out["hookSpecificOutput"]["decision"]["updatedPermissions"][0]["type"], "addRules");

        let (b, mut rx_b) = r.open("s", &bash_body("rm -rf y")).unwrap();
        r.answer(&b, AskDecision::Deny { message: None }).unwrap();
        let out: Value = serde_json::from_str(&rx_b.try_recv().unwrap()).unwrap();
        assert_eq!(out["hookSpecificOutput"]["decision"]["behavior"], "deny");
        assert_eq!(out["hookSpecificOutput"]["decision"]["message"], DEFAULT_DENY_MESSAGE);
    }

    #[test]
    fn dismiss_and_terminal_answers_release_without_a_decision() {
        let r = relay();
        let (a, mut rx_a) = r.open("s", &bash_body("one")).unwrap();
        r.answer(&a, AskDecision::Dismiss).unwrap();
        assert!(matches!(rx_a.try_recv(), Err(oneshot::error::TryRecvError::Closed)));

        let (_b, mut rx_b) = r.open("s", &bash_body("two")).unwrap();
        let (_c, _rx_c) = r.open("s", &bash_body("three")).unwrap();
        let (_d, _rx_d) = r.open("other", &bash_body("two")).unwrap();
        r.settle_tool("s", "Bash", &json!({ "command": "two" }));
        assert!(matches!(rx_b.try_recv(), Err(oneshot::error::TryRecvError::Closed)));
        assert_eq!(r.list("s").len(), 1);
        assert_eq!(r.list("other").len(), 1);
        r.settle_session("s");
        assert!(r.list("s").is_empty());
        assert_eq!(r.answer("ask-1", AskDecision::Dismiss), Err("ask-gone".into()));
    }

    #[test]
    fn answered_question_is_settled_by_post_tool_use_even_with_answers_attached() {
        let r = relay();
        let (_id, _rx) = r.open("s", &ask_body()).unwrap();
        let other = String::from_utf8(ask_body()).unwrap().replace("Color?", "Size?");
        let (_other, _rx_other) = r.open("s", other.as_bytes()).unwrap();
        let body: Value = serde_json::from_slice(&ask_body()).unwrap();
        let mut input = body["tool_input"].clone();
        input["answers"] = json!({ "Color?": "Red" });
        // 2.1.333 PostToolUse 실측: 메모가 없어도 `annotations: {}`가 붙는다.
        input["annotations"] = json!({});
        r.settle_tool("s", "AskUserQuestion", &input);
        let left = r.list("s");
        assert_eq!(left.len(), 1, "only the answered question settles");
        assert_eq!(left[0].tool_input["questions"][0]["question"], "Size?");
    }

    #[test]
    fn settle_tool_falls_back_only_when_a_single_pending_entry_exists_for_that_tool() {
        let r = relay();
        let (_id, _rx) = r.open("s", &bash_body("cargo test")).unwrap();
        // PostToolUse에 부가 필드가 붙어 tool_input이 정확히 일치하지 않아도 단일 항목이면 내린다.
        r.settle_tool("s", "Bash", &json!({ "command": "cargo test", "timeout": 120000 }));
        assert!(r.list("s").is_empty());

        // 같은 도구의 병렬 대기 2건이 있으면 불일치 입력으로 엉뚱한 항목을 지우지 않는다.
        let (_a, _rx_a) = r.open("s", &bash_body("cmd-a")).unwrap();
        let (_b, _rx_b) = r.open("s", &bash_body("cmd-b")).unwrap();
        r.settle_tool("s", "Bash", &json!({ "command": "cmd-unknown" }));
        assert_eq!(r.list("s").len(), 2);
    }

    fn agy_body(id: &str) -> Value {
        json!({
            "hookEventName": "PreToolUse",
            "toolCall": { "id": id, "name": "ask_question", "args": { "questions": [
                { "question": "과일?", "options": ["사과", "배", "귤"], "is_multi_select": true },
                { "question": "색?", "options": ["빨강", "파랑", "초록"], "is_multi_select": false },
                { "question": "동물?", "options": ["개", "고양이"], "is_multi_select": false },
            ]}}
        })
    }

    type Sent = std::sync::Arc<Mutex<Vec<(String, Vec<String>)>>>;

    fn keyed_relay() -> (PermissionRelay, Sent) {
        let r = relay();
        let sent: Sent = Default::default();
        let log = sent.clone();
        r.set_key_writer(Box::new(move |sid, _at, keys| {
            log.lock().unwrap().push((sid.to_string(), keys));
            Ok(())
        }));
        (r, sent)
    }

    fn answers(pairs: &[(&str, &str)]) -> Option<HashMap<String, String>> {
        Some(pairs.iter().map(|(q, a)| (q.to_string(), a.to_string())).collect())
    }

    #[test]
    fn agy_question_shows_like_ask_user_question_and_ignores_other_tools_and_repeats() {
        let r = relay();
        let id = r.open_agy_question("s", &agy_body("c1")).unwrap();
        assert!(r.open_agy_question("s", &agy_body("c1")).is_none(), "same call twice");
        let mut other = agy_body("c2");
        other["toolCall"]["name"] = json!("run_command");
        assert!(r.open_agy_question("s", &other).is_none());
        let list = r.list("s");
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].id, id);
        assert_eq!(list[0].tool_name, "AskUserQuestion");
        assert!(!list[0].can_always);
        let q = &list[0].tool_input["questions"];
        assert_eq!(q[0]["question"], "과일?");
        assert_eq!(q[0]["multiSelect"], true);
        assert_eq!(q[1]["options"][1]["label"], "파랑");
    }

    #[test]
    fn agy_answer_becomes_dialog_keys_matching_the_measured_ui() {
        let (r, sent) = keyed_relay();
        let id = r.open_agy_question("s", &agy_body("c1")).unwrap();
        let a = answers(&[("과일?", "귤, 사과"), ("색?", "망고, 키위"), ("동물?", "고양이")]);
        r.answer(&id, AskDecision::Allow { answers: a, always: false }).unwrap();
        let (sid, keys) = sent.lock().unwrap().pop().unwrap();
        assert_eq!(sid, "s");
        let (d, e, sp) = (KEY_DOWN, KEY_ENTER, KEY_SPACE);
        let paste = "\x1b[200~망고, 키위\x1b[201~";
        let want: Vec<&str> = vec![
            sp, d, d, sp, e, // 과일: 사과·귤 켜고 다음
            d, d, d, e, paste, e, // 색: Write-in → 입력칸 → 다음
            d, e, // 동물: 고양이, 모두 제출
        ];
        assert_eq!(keys, want);
        assert!(r.list("s").is_empty());
    }

    #[test]
    fn agy_multi_answer_with_typed_text_toggles_then_writes_in() {
        let q = agy_questions(&agy_body("c")["toolCall"]["args"]).unwrap();
        let mut a = Map::new();
        a.insert("과일?".into(), json!("배, 망고\n두 개"));
        a.insert("색?".into(), json!("빨강"));
        a.insert("동물?".into(), json!("개"));
        let keys = agy_answer_keys(&q, &a).unwrap();
        let want: Vec<String> = [KEY_DOWN, KEY_SPACE, KEY_DOWN, KEY_DOWN, KEY_ENTER, "\x1b[200~망고 두 개\x1b[201~", KEY_ENTER, KEY_ENTER, KEY_ENTER]
            .iter()
            .map(|s| s.to_string())
            .collect();
        assert_eq!(keys, want);
    }

    #[test]
    fn agy_answers_must_cover_every_question_and_dismiss_or_deny_send_no_keys() {
        let (r, sent) = keyed_relay();
        let id = r.open_agy_question("s", &agy_body("c1")).unwrap();
        let partial = answers(&[("과일?", "배")]);
        assert_eq!(r.answer(&id, AskDecision::Allow { answers: partial, always: false }), Err("ask-unanswered".into()));
        assert_eq!(r.answer(&id, AskDecision::Deny { message: None }), Err("ask-invalid".into()));
        let blank = answers(&[("과일?", "배"), ("색?", "\u{7}"), ("동물?", "개")]);
        assert_eq!(r.answer(&id, AskDecision::Allow { answers: blank, always: false }), Err("ask-invalid".into()));
        assert!(sent.lock().unwrap().is_empty());
        r.answer(&id, AskDecision::Dismiss).unwrap();
        assert!(sent.lock().unwrap().is_empty());
        assert!(r.list("s").is_empty());
    }

    #[test]
    fn agy_answer_refused_by_the_terminal_keeps_the_card_and_tool_end_settles_it() {
        let r = relay();
        r.set_key_writer(Box::new(|_, _, _| Err("ask-gone".into())));
        let id = r.open_agy_question("s", &agy_body("c1")).unwrap();
        let a = answers(&[("과일?", "배"), ("색?", "빨강"), ("동물?", "개")]);
        assert_eq!(r.answer(&id, AskDecision::Allow { answers: a, always: false }), Err("ask-gone".into()));
        assert_eq!(r.list("s").len(), 1);
        r.open_agy_question("other", &agy_body("c1")).unwrap();
        r.settle_agy_call("s", Some("c9"));
        assert_eq!(r.list("s").len(), 1);
        r.settle_agy_call("s", Some("c1"));
        assert!(r.list("s").is_empty());
        assert_eq!(r.list("other").len(), 1);
        r.settle_agy_call("other", None);
        assert!(r.list("other").is_empty());
    }

    #[test]
    fn turning_off_releases_everything_and_long_input_is_clipped() {
        let r = relay();
        let long = "x".repeat(MAX_INPUT_STRING + 50);
        let (_id, mut rx) = r.open("s", &bash_body(&long)).unwrap();
        let shown = r.list("s")[0].tool_input["command"].as_str().unwrap().chars().count();
        assert!(shown < MAX_INPUT_STRING + 5, "{shown}");
        r.set_enabled(false);
        assert!(matches!(rx.try_recv(), Err(oneshot::error::TryRecvError::Closed)));
        assert!(r.list("s").is_empty());
    }
}
