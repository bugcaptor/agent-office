use std::collections::HashMap;
use std::path::{Path, PathBuf};

use crate::types::SessionEventTokens;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum ObserverProvider {
    Claude,
    Codex,
}

impl ObserverProvider {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Claude => "claude",
            Self::Codex => "codex",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "claude" => Some(Self::Claude),
            "codex" => Some(Self::Codex),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ObserverEvent {
    Prompt {
        text: Option<String>,
        /// 훅 body top-level cwd — 라벨 프로젝트명 표시용(이슈 #44 작업 D). codex 등
        /// body에 cwd가 없으면 None.
        cwd: Option<String>,
    },
    Tool {
        /// 도구 요약("Bash: npm test" 등). 파싱 실패/서브에이전트 이벤트는 None.
        text: Option<String>,
        /// 턴 중간 assistant 내레이션(claude transcript 꼬리, 스로틀 적용). codex는 항상 None.
        assistant: Option<String>,
        /// 턴 "중간"에 지금까지 이 도구 이벤트가 관측한 토큰 델타(claude 어댑터
        /// 한정, PostToolUse의 5초 progress 스로틀을 그대로 얹는다 — 매 도구마다
        /// 전사를 다시 읽지 않는다). Stop의 `tokens`와 같은 워터마크 델타 추출을
        /// 쓰므로 이중 계산이 없다: 여기서 한 번 세면 다음 스캔(다른 Tool 또는
        /// 그 턴의 최종 Stop)은 그 뒤 증분만 잡는다. 스로틀 미통과·추출 실패·
        /// codex/pi는 항상 None.
        tokens: Option<SessionEventTokens>,
    },
    SubStart,
    SubStop,
    SubCount {
        running: u32,
    },
    Attention {
        message: Option<String>,
    },
    /// CLI가 턴을 마치고 입력창에서 기다린다는 리마인더(Claude `idle_prompt`). 알림은 Attention과
    /// 같지만 턴 신호로는 "턴 끝"이다 — Stop 훅을 놓쳤거나 출력으로 작업 중에 되돌려진 턴을 정산한다.
    InputIdle {
        message: Option<String>,
    },
    Stop {
        message: Option<String>,
        running: Option<u32>,
        /// 이 턴이 쓴 토큰(전사/rollout에서 뽑아 실음). 추출 실패·미지원
        /// 제공자는 None — 시계열에 tokens 필드 자체가 생기지 않는다.
        tokens: Option<SessionEventTokens>,
    },
}

pub struct RawObserverHook<'a> {
    pub event_name: &'a str,
    pub body: &'a [u8],
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WrapperArg {
    Literal(String),
    Env(String),
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CommandWrapperSpec {
    pub command: String,
    pub prefix_args: Vec<WrapperArg>,
    pub skip_if_present: Vec<String>,
    /// Some(env_name)이면, 렌더된 래퍼는 prefix를 붙이기 전에 그 env가 가리키는
    /// 파일의 존재를 확인한다 — 없으면 경고 후 관찰 없이 실행한다(이슈 #40).
    pub skip_prefix_if_env_file_missing: Option<String>,
    /// 위 파일이 없을 때 `prefix_args` 대신 붙일 인자. Pi는 `-e`를 빼도
    /// 시스템 프롬프트를 유지한다. 다른 우회 경로에서는 쓰지 않는다.
    pub prefix_args_if_file_missing: Vec<WrapperArg>,
    /// Some(env_name)이면, 렌더된 래퍼는 원본 명령을 실행하기 **전에** 호출
    /// 시점의 `$PWD`를 이 이름의 env로 export한다(agy: `workspacePaths`가 빈
    /// 배열로 올 때 서버가 쓸 cwd fallback, 스파이크 실측). POSIX 렌더러만 지원한다 — agy는 v1에서 Windows를
    /// 빼므로 PowerShell 렌더러는 이 필드를 무시한다.
    pub export_cwd_env: Option<String>,
    /// `(대상 env, 값을 가져올 env)` 목록. 렌더된 래퍼는 원본 명령을 실행하는
    /// 그 한 호출에만 대상 env를 소스 env 값으로 세팅한다(kilo:
    /// `KILO_CONFIG=$AGENT_OFFICE_KILO_CONFIG`, Kilo Code CLI가 플러그인
    /// 설정을 읽는 env). POSIX는 앞자리 대입, PowerShell은 set→try/finally
    /// 복원으로 구현한다 — 둘 다 그 호출이 끝나면 값이 원래대로 돌아온다.
    pub set_env_from_env: Vec<(String, String)>,
    /// Some(env_name)이면, 그 env가 셸 호출 시점에 이미 값이 있을 때 관찰을
    /// 포기하고 원본 명령을 그대로 실행한다(경고 한 줄만 남긴다). kilo처럼
    /// 사용자가 이미 자기 `KILO_CONFIG`를 쓰고 있으면, agent-office가 그 값을
    /// 덮어써 사용자 설정을 깨는 대신 관찰만 건너뛴다.
    pub skip_if_env_set: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ObserverSessionContext {
    pub session_id: String,
    pub hook_url: String,
}

impl ObserverSessionContext {
    pub fn new(session_id: impl Into<String>, hook_url: impl Into<String>) -> Self {
        Self {
            session_id: session_id.into(),
            hook_url: hook_url.into(),
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct AdapterSessionPlan {
    pub env: Vec<(String, String)>,
    pub wrappers: Vec<CommandWrapperSpec>,
    pub cleanup_paths: Vec<PathBuf>,
}

impl AdapterSessionPlan {
    pub fn merge(&mut self, mut other: Self) {
        self.env.append(&mut other.env);
        self.wrappers.append(&mut other.wrappers);
        self.cleanup_paths.append(&mut other.cleanup_paths);
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ObserverAdapterError(String);

impl ObserverAdapterError {
    pub fn new(message: impl Into<String>) -> Self {
        Self(message.into())
    }
}

impl std::fmt::Display for ObserverAdapterError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

pub const MAX_PROMPT_TEXT_CHARS: usize = 2_000;

fn is_command_prompt(value: &str) -> bool {
    value.starts_with('!') || value.starts_with('/') || value.starts_with('#')
}

pub fn prompt_text(body: &[u8]) -> Option<String> {
    let value: serde_json::Value = serde_json::from_slice(body).ok()?;
    let prompt = value.get("prompt")?.as_str()?.trim();
    if prompt.is_empty() || is_command_prompt(prompt) {
        return None;
    }
    Some(prompt.chars().take(MAX_PROMPT_TEXT_CHARS).collect())
}

pub fn message(body: &[u8]) -> Option<String> {
    let value: serde_json::Value = serde_json::from_slice(body).ok()?;
    let message = value.get("message")?.as_str()?;
    (!message.trim().is_empty()).then(|| message.to_string())
}

/// pi 질문 중계 body(`{tool_name, tool_input:{questions:[{question}]}}`)의 첫 질문 — 알림 문구.
pub fn ask_title(body: &[u8]) -> Option<String> {
    let value: serde_json::Value = serde_json::from_slice(body).ok()?;
    let question = value.pointer("/tool_input/questions/0/question")?.as_str()?.trim();
    (!question.is_empty()).then(|| question.chars().take(MAX_PROMPT_TEXT_CHARS).collect())
}

pub fn agent_id(body: &[u8]) -> Option<String> {
    let value: serde_json::Value = serde_json::from_slice(body).ok()?;
    let agent_id = value.get("agent_id")?.as_str()?;
    (!agent_id.trim().is_empty()).then(|| agent_id.to_string())
}

/// Claude 훅 body의 top-level `session_id`(= native 리줌 ID). 모든 이벤트마다
/// 실려 오므로 종료 전에도 캡처할 수 있다.
/// 공백/빈 값은 None.
pub fn native_session_id(body: &[u8]) -> Option<String> {
    let value: serde_json::Value = serde_json::from_slice(body).ok()?;
    let session_id = value.get("session_id")?.as_str()?;
    (!session_id.trim().is_empty()).then(|| session_id.to_string())
}

/// Claude 훅 body의 top-level `cwd`(리줌은 같은 프로젝트 디렉터리에서만 가능해
/// 함께 저장해 둔다). 공백/빈 값은 None.
pub fn hook_cwd(body: &[u8]) -> Option<String> {
    let value: serde_json::Value = serde_json::from_slice(body).ok()?;
    let cwd = value.get("cwd")?.as_str()?;
    (!cwd.trim().is_empty()).then(|| cwd.to_string())
}

/// Claude Stop/SubagentStop body의 background_tasks에서 실행 중 서브에이전트 수를 센다.
/// SubagentStop 스냅샷에는 정지 중인 자기 자신이 아직 "running"으로 포함되므로
/// top-level agent_id와 id가 일치하는 엔트리는 제외한다. 배열 부재/파싱 실패 = None.
pub fn running_subagents(body: &[u8]) -> Option<u32> {
    let value: serde_json::Value = serde_json::from_slice(body).ok()?;
    let tasks = value.get("background_tasks")?.as_array()?;
    let self_id = value.get("agent_id").and_then(|v| v.as_str());
    let count = tasks
        .iter()
        .filter(|t| {
            t.get("type").and_then(|v| v.as_str()) == Some("subagent")
                && t.get("status").and_then(|v| v.as_str()) == Some("running")
                && (self_id.is_none() || t.get("id").and_then(|v| v.as_str()) != self_id)
        })
        .count();
    Some(count as u32)
}

pub fn tool_description(body: &[u8]) -> Option<String> {
    let value: serde_json::Value = serde_json::from_slice(body).ok()?;
    let description = value.get("tool_input")?.get("description")?.as_str()?;
    (!description.trim().is_empty()).then(|| description.to_string())
}

/// 캐릭터 머리 위 도구 요약 최대 길이(chars). 라벨 2줄에 실리므로 짧게 자른다(이슈 #43).
pub const MAX_TOOL_TEXT_CHARS: usize = 60;

/// PostToolUse 훅 body에서 top-level `tool_name`(str)과 `tool_input`(object)을
/// 읽어 라벨용 도구 요약을 만든다(이슈 #43). 도구별로 가장 의미 있는 detail 한
/// 조각을 뽑아 `"{tool_name}: {detail}"`(detail 없으면 tool_name만)로 만들고,
/// chars 기준 MAX_TOOL_TEXT_CHARS로 절단한다(멀티바이트 안전, `…` 부착).
/// tool_name 부재/공백/비문자열이면 None.
pub fn tool_activity_text(body: &[u8]) -> Option<String> {
    tool_activity_text_with(body, tool_activity_detail)
}

/// `tool_activity_text`/`pi_tool_activity_text`/`kilo_tool_activity_text`가 공유하는
/// 껍데기: top-level `tool_name`을 읽고, 있으면 `detail_fn`으로 어댑터별 인자
/// 스키마에서 detail 한 조각을 뽑아 `"{tool_name}: {detail}"`(없으면 tool_name만)로
/// 합친 뒤 MAX_TOOL_TEXT_CHARS로 절단한다. tool_name 부재/공백/비문자열이면 None.
fn tool_activity_text_with(
    body: &[u8],
    detail_fn: impl Fn(&str, &serde_json::Value) -> Option<String>,
) -> Option<String> {
    let value: serde_json::Value = serde_json::from_slice(body).ok()?;
    let tool_name = value.get("tool_name")?.as_str()?.trim();
    if tool_name.is_empty() {
        return None;
    }
    let detail = value.get("tool_input").and_then(|input| detail_fn(tool_name, input));
    let summary = match detail {
        Some(detail) => format!("{tool_name}: {detail}"),
        None => tool_name.to_string(),
    };
    Some(truncate_tool_text(&summary))
}

/// tool_name 기준으로 tool_input에서 detail 한 조각을 뽑는다. 필드 부재/비문자열/
/// 공백뿐 또는 미지 도구면 None(→ tool_name만 표시).
fn tool_activity_detail(tool_name: &str, input: &serde_json::Value) -> Option<String> {
    let is_sep = |c: char| c == '/' || c == '\\';
    let raw = match tool_name {
        "Bash" => input
            .get("command")?
            .as_str()?
            .lines()
            .next()?
            .trim()
            .to_string(),
        "Edit" | "Write" | "Read" | "NotebookEdit" => {
            let path = input.get("file_path")?.as_str()?.trim();
            let trimmed = path.trim_end_matches(is_sep);
            match trimmed.rsplit(is_sep).next() {
                Some(name) if !name.is_empty() => name.to_string(),
                _ => trimmed.to_string(),
            }
        }
        "Grep" | "Glob" => input.get("pattern")?.as_str()?.trim().to_string(),
        "Task" => input.get("description")?.as_str()?.trim().to_string(),
        "WebFetch" => input.get("url")?.as_str()?.trim().to_string(),
        "WebSearch" => input.get("query")?.as_str()?.trim().to_string(),
        _ => return None,
    };
    (!raw.is_empty()).then_some(raw)
}

/// chars 기준 MAX_TOOL_TEXT_CHARS 절단 + 잘렸으면 `…`(truncate_stop_message 패턴).
fn truncate_tool_text(text: &str) -> String {
    if text.chars().count() > MAX_TOOL_TEXT_CHARS {
        let head: String = text.chars().take(MAX_TOOL_TEXT_CHARS).collect();
        format!("{head}…")
    } else {
        text.to_string()
    }
}

/// Pi 확장이 `tool_execution_start`에서 실어 보낸 `{tool_name, tool_input}`을
/// 라벨용 도구 요약으로 만든다(Claude의 `tool_activity_text` 대응). 도구 이름이
/// Claude와 다르고(소문자) 인자 필드명도 달라서(`path`/`command`/`pattern`)
/// 별도 매핑이 필요하다 — 실측 근거는 pi v0.84.2의
/// `dist/core/tools/{bash,read,write,edit,ls,find,grep}.js` 파라미터 스키마.
/// tool_name 부재/공백/비문자열이면 None.
pub fn pi_tool_activity_text(body: &[u8]) -> Option<String> {
    tool_activity_text_with(body, pi_tool_activity_detail)
}

/// pi 도구 이름 기준으로 인자에서 detail 한 조각을 뽑는다. 미지 도구(확장이 등록한
/// 커스텀 툴 포함)는 None → 도구 이름만 표시한다.
fn pi_tool_activity_detail(tool_name: &str, input: &serde_json::Value) -> Option<String> {
    let is_sep = |c: char| c == '/' || c == '\\';
    let raw = match tool_name {
        "bash" => input
            .get("command")?
            .as_str()?
            .lines()
            .next()?
            .trim()
            .to_string(),
        "read" | "write" | "edit" | "ls" => {
            let path = input.get("path")?.as_str()?.trim();
            let trimmed = path.trim_end_matches(is_sep);
            match trimmed.rsplit(is_sep).next() {
                Some(name) if !name.is_empty() => name.to_string(),
                _ => trimmed.to_string(),
            }
        }
        "find" | "grep" => input.get("pattern")?.as_str()?.trim().to_string(),
        _ => return None,
    };
    (!raw.is_empty()).then_some(raw)
}

/// Pi 확장이 `message_end`(assistant)에서 뽑아 실어 보낸 턴 중간 내레이션.
/// Claude는 전사 파일 tail에서 같은 것을 뽑지만(claude_transcript_progress_message),
/// pi 확장은 프로세스 안에서 메시지를 직접 보므로 body에 담아 온다. 절단 규칙은
/// 완료 메시지와 동일.
pub fn pi_assistant_text(body: &[u8]) -> Option<String> {
    let value: serde_json::Value = serde_json::from_slice(body).ok()?;
    truncate_stop_message(value.get("assistant")?.as_str()?)
}

// ── Kilo Code CLI(kilo/kilocode, OpenCode 포크) ───────────────────────────
// 스파이크 실측(2026-09-10). 플러그인이 `tool.execute.before`의
// `{tool: "read"|"write"|"bash"|"task"|..., }` + `output.args`를
// `{tool_name, tool_input}`로 다시 실어 보내므로 Claude/pi와 같은 껍데기
// (`tool_activity_text_with`)를 그대로 쓴다. 인자 키는 OpenCode 표준
// (read/write/edit→filePath, bash→command, list→path, glob/grep→pattern,
// webfetch→url, task→description) — glob/grep/list/webfetch는 스파이크에서
// 직접 확인하지 못하고 OpenCode 표준으로 추정한 값이다.

/// Kilo 플러그인이 `tool.execute.before`에서 실어 보낸 `{tool_name, tool_input}`을
/// 라벨용 도구 요약으로 만든다. tool_name 부재/공백/비문자열이면 None.
pub fn kilo_tool_activity_text(body: &[u8]) -> Option<String> {
    tool_activity_text_with(body, kilo_tool_activity_detail)
}

/// Kilo 도구 이름 기준으로 인자에서 detail 한 조각을 뽑는다. 미지 도구는
/// None(→ 도구 이름만 표시).
fn kilo_tool_activity_detail(tool_name: &str, input: &serde_json::Value) -> Option<String> {
    let is_sep = |c: char| c == '/' || c == '\\';
    let raw = match tool_name {
        "bash" => input
            .get("command")?
            .as_str()?
            .lines()
            .next()?
            .trim()
            .to_string(),
        "read" | "write" | "edit" => {
            let path = input.get("filePath")?.as_str()?.trim();
            let trimmed = path.trim_end_matches(is_sep);
            match trimmed.rsplit(is_sep).next() {
                Some(name) if !name.is_empty() => name.to_string(),
                _ => trimmed.to_string(),
            }
        }
        // list는 pi의 ls와 달리 basename으로 자르지 않고 경로 그대로 보인다
        // (스파이크 실측 근거가 없어 OpenCode 표준 필드명만 확정, 트림 규칙은
        // 원문 그대로가 안전한 기본값).
        "list" => input.get("path")?.as_str()?.trim().to_string(),
        "glob" | "grep" => input.get("pattern")?.as_str()?.trim().to_string(),
        "webfetch" => input.get("url")?.as_str()?.trim().to_string(),
        "task" => input.get("description")?.as_str()?.trim().to_string(),
        _ => return None,
    };
    (!raw.is_empty()).then_some(raw)
}

/// Kilo 플러그인이 `session.idle`/`session.status`에서 실어 보낸 top-level
/// `running`(자식 세션 수) 숫자만 읽는다. 부재/비정수는 None.
pub fn kilo_running_subagents(body: &[u8]) -> Option<u32> {
    let value: serde_json::Value = serde_json::from_slice(body).ok()?;
    let running = value.get("running")?.as_u64()?;
    Some(running as u32)
}

/// Kilo 플러그인·Pi 확장(`tool`·`stop`)이 body에 실어 보낸 top-level
/// `tokens`를 읽는다. 확장·플러그인이 이미 `SessionEventTokens` 와이어 모양
/// (camelCase, 순수 입력·output+reasoning·byModel)으로 정규화해 보내므로 그대로
/// 역직렬화하고, 유효 카운트가 하나도 없으면 None으로 접는다. 부재/파손이면 None —
/// 관찰은 계속되고 사용량만 빠진다.
pub fn turn_tokens(body: &[u8]) -> Option<SessionEventTokens> {
    parse_turn_tokens(body)?.non_empty()
}

fn parse_turn_tokens(body: &[u8]) -> Option<SessionEventTokens> {
    #[derive(serde::Deserialize)]
    struct Body {
        tokens: Option<SessionEventTokens>,
    }
    serde_json::from_slice::<Body>(body).ok()?.tokens
}

/// Pi는 도중에 사용량을 모두 내보냈어도 Stop에서 0 델타를 명시해 턴을 마감한다.
pub fn pi_stop_tokens(body: &[u8]) -> Option<SessionEventTokens> {
    let tokens = parse_turn_tokens(body)?;
    if [tokens.input, tokens.output, tokens.cache_read, tokens.cache_write] == [Some(0); 4]
        && tokens.by_model.as_ref().is_some_and(Vec::is_empty)
    {
        return Some(tokens);
    }
    tokens.non_empty()
}

// ── Antigravity CLI(agy) ─────────────────────────────────────────────────
// agy 훅 body는 camelCase다
// (`invocationNum`, `workspacePaths`, `transcriptPath`) — Claude/pi의
// snake_case body와 다르니 헬퍼를 공유하지 않는다.

// 호출부(`ingest_agy_source`)는 body를 한 번만 파싱해 `_from_value` 코어를
// 부른다. `&[u8]` 래퍼는 테스트가 body 리터럴을 바로 넣어 보려고 둔다.

/// agy 훅 body의 top-level `invocationNum`(정수, 0부터 시작 — 스파이크
/// 실측). 턴 시작 판정(`PreInvocation && invocationNum == 0`)에 쓰인다.
/// 부재/비정수는 None.
#[cfg(test)]
fn agy_invocation_num(body: &[u8]) -> Option<i64> {
    agy_invocation_num_from_value(&serde_json::from_slice(body).ok()?)
}

pub(crate) fn agy_invocation_num_from_value(value: &serde_json::Value) -> Option<i64> {
    value.get("invocationNum")?.as_i64()
}

/// agy 훅 body의 `workspacePaths[0]`. 배열이 비어 있을 수 있다 —
/// 그때는 None이라 호출부가 cwd_override(agy() 셸 래퍼가 실은 `$PWD`,
/// `X-Agent-Office-Cwd` 헤더로 옴)로 넘어간다.
#[cfg(test)]
fn agy_workspace_cwd(body: &[u8]) -> Option<String> {
    agy_workspace_cwd_from_value(&serde_json::from_slice(body).ok()?)
}

pub(crate) fn agy_workspace_cwd_from_value(value: &serde_json::Value) -> Option<String> {
    let first = value.get("workspacePaths")?.as_array()?.first()?.as_str()?;
    (!first.trim().is_empty()).then(|| first.to_string())
}

/// agy 훅 body의 top-level `conversationId`(리줌 ID). 모든 이벤트마다
/// 실려 온다. 공백/부재/비문자열은 None.
#[cfg(test)]
fn agy_conversation_id(body: &[u8]) -> Option<String> {
    agy_conversation_id_from_value(&serde_json::from_slice(body).ok()?)
}

pub(crate) fn agy_conversation_id_from_value(value: &serde_json::Value) -> Option<String> {
    let id = value.get("conversationId")?.as_str()?;
    (!id.trim().is_empty()).then(|| id.to_string())
}

/// agy 훅 body의 top-level `transcriptPath`(실측: 실제로는
/// `transcript_full.jsonl`을 가리킨다). 공백/부재/비문자열은 None.
pub(crate) fn agy_transcript_path_from_value(value: &serde_json::Value) -> Option<String> {
    let path = value.get("transcriptPath")?.as_str()?;
    (!path.trim().is_empty()).then(|| path.to_string())
}

/// `<USER_REQUEST>...</USER_REQUEST>` 안쪽을 trim해 뽑는다. 태그가 없거나
/// 안쪽이 공백뿐이면 None. 완료 메시지와 같은 길이 상한을 쓴다
/// (`MAX_PROMPT_TEXT_CHARS`, Claude의 `prompt_text`와 동일 규약).
fn extract_user_request(content: &str) -> Option<String> {
    const START: &str = "<USER_REQUEST>";
    const END: &str = "</USER_REQUEST>";
    let start = content.find(START)? + START.len();
    let end = start + content[start..].find(END)?;
    let inner = content[start..end].trim();
    (!inner.is_empty()).then(|| inner.chars().take(MAX_PROMPT_TEXT_CHARS).collect())
}

/// agy 훅 body의 `transcriptPath` 꼬리에서 마지막 `type=="USER_INPUT"` 줄의
/// `<USER_REQUEST>` 안쪽을 턴 라벨로 뽑는다(설계 결정 D2, 스파이크 실측 S3:
/// PreInvocation 시점에 이미 쓰여 있음을 확인했다). agy 훅 body에는 프롬프트
/// 원문이 실려 오지 않아 유일한 경로다. 파일 부재/포맷 이상/빈 텍스트는 모두
/// None — 호출부가 프롬프트 없이 턴만 여는 것으로 강등한다(pi에서 이미
/// 검증된 폴백).
#[cfg(test)]
fn agy_prompt_text(body: &[u8]) -> Option<String> {
    agy_prompt_text_from_value(&serde_json::from_slice(body).ok()?)
}

pub(crate) fn agy_prompt_text_from_value(value: &serde_json::Value) -> Option<String> {
    let path = agy_transcript_path_from_value(value)?;
    let tail = read_file_tail(std::path::Path::new(&path), TRANSCRIPT_TAIL_BYTES)?;
    let last_user_input = tail.lines().rev().find_map(|line| {
        let value: serde_json::Value = serde_json::from_str(line.trim()).ok()?;
        if value.get("type").and_then(|t| t.as_str()) != Some("USER_INPUT") {
            return None;
        }
        value.get("content").and_then(|c| c.as_str()).map(str::to_string)
    })?;
    extract_user_request(&last_user_input)
}

/// tool_activity_detail/pi_tool_activity_detail과 같은 결의 "가장 의미 있는
/// detail 한 조각" 탐색. agy(1.5.x 실측)는 인자 키를 PascalCase로 보낸다
/// (`run_command` → `CommandLine`, `read_file` → `Path`). 다른 도구의 키는
/// 실측하지 못해 흔한 키를 대소문자 무시로 찾고, 없으면 agy가 붙여 주는
/// `toolSummary`(사람이 읽는 한 줄 설명)로, 그것도 없으면 None(→ 도구 이름만).
fn agy_tool_activity_detail(input: &serde_json::Value) -> Option<String> {
    const KEYS: [&str; 15] = [
        "commandline",
        "command",
        "absolutepath",
        "targetfile",
        "path",
        "file_path",
        "directorypath",
        "searchpath",
        "pattern",
        "query",
        "url",
        "description",
        "summary",
        "toolsummary",
        "prompt",
    ];
    let obj = input.as_object()?;
    for key in KEYS {
        let Some(value) = obj
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(key))
            .and_then(|(_, v)| v.as_str())
        else {
            continue;
        };
        let first_line = value.lines().next().unwrap_or(value).trim();
        // 전사 쪽 args는 경로를 `"\"/a/b\""`처럼 따옴표째 싣는 일이 있다.
        let first_line = first_line.trim_matches('"').trim();
        if !first_line.is_empty() {
            return Some(first_line.to_string());
        }
    }
    None
}

/// agy PostToolUse 훅 body에서 라벨용 도구 요약을 만든다(Claude의
/// `tool_activity_text`/pi의 `pi_tool_activity_text` 대응). agy 1.5.x는
/// `toolCall: {name, args, id}`로 싣는다(실측). 예전 가정이던 top-level
/// `name` + `toolInput`/`tool_input`도 받아 둔다. 이름 부재/공백/비문자열은 None.
#[cfg(test)]
fn agy_tool_activity_text(body: &[u8]) -> Option<String> {
    agy_tool_activity_text_from_value(&serde_json::from_slice(body).ok()?)
}

pub(crate) fn agy_tool_activity_text_from_value(value: &serde_json::Value) -> Option<String> {
    let (tool_name, args) = match value.get("toolCall").filter(|c| c.is_object()) {
        Some(call) => (call.get("name")?.as_str()?.trim(), call.get("args").unwrap_or(&serde_json::Value::Null)),
        None => (
            value.get("name")?.as_str()?.trim(),
            value.get("toolInput").or_else(|| value.get("tool_input")).unwrap_or(value),
        ),
    };
    if tool_name.is_empty() {
        return None;
    }
    let detail = agy_tool_activity_detail(args);
    let summary = match detail {
        Some(detail) => format!("{tool_name}: {detail}"),
        None => tool_name.to_string(),
    };
    Some(truncate_tool_text(&summary))
}

/// agy Stop 훅 body에서 완료 메시지를 만든다. Stop payload에는 완료 서술
/// 텍스트가 없다(`executionNum`/`terminationReason`/`error`/`fullyIdle`/
/// `continuationActive` 등). 비어 있지 않은 `error`가 있거나
/// `terminationReason`이 대소문자 무시 `error`면 오류로 끝났음을 알리고, 그 외
/// (1.5.x 실측 `NO_TOOL_CALL` 등, 파싱 실패 포함)는 고정 완료 문구를 쓴다.
/// 항상 값을 돌려준다 — "메시지 없음"이 아니라 "말할 것이 고정 문구뿐"이라서.
#[cfg(test)]
fn agy_stop_message(body: &[u8]) -> String {
    match serde_json::from_slice::<serde_json::Value>(body) {
        Ok(value) => agy_stop_message_from_value(&value),
        Err(_) => agy_stop_message_from_value(&serde_json::Value::Null),
    }
}

pub(crate) fn agy_stop_message_from_value(value: &serde_json::Value) -> String {
    let reason_is_error = value
        .get("terminationReason")
        .and_then(|v| v.as_str())
        .is_some_and(|r| r.eq_ignore_ascii_case("error"));
    let has_error = value
        .get("error")
        .and_then(|v| v.as_str())
        .is_some_and(|e| !e.trim().is_empty());
    if reason_is_error || has_error {
        "Antigravity stopped with an error".to_string()
    } else {
        "Antigravity finished a task".to_string()
    }
}

// ── agy 사용량: 최소 protobuf 디코더 ──────────────────────────────────────
// 전사에는 토큰 수가 없지만 `~/.gemini/antigravity-cli/
// conversations/<conversationId>.db`(SQLite, agy가 열어둔 채 읽어야 함)의
// `steps.metadata` 블롭 안에 있다(재실측). .proto 정의가
// 없어 schema 없는 디코더를 직접 쓴다 — varint/length-delimited/64-bit/
// 32-bit 와이어타입만 다루면 충분하다(우리가 읽는 필드는 전부 스칼라).

fn pb_read_varint(buf: &[u8], pos: &mut usize) -> Option<u64> {
    let mut result: u64 = 0;
    let mut shift = 0u32;
    loop {
        let byte = *buf.get(*pos)?;
        *pos += 1;
        result |= u64::from(byte & 0x7f) << shift;
        if byte & 0x80 == 0 {
            return Some(result);
        }
        shift += 7;
        if shift >= 64 {
            return None; // 비정상적으로 긴 varint — 방어적으로 포기
        }
    }
}

/// 메시지 하나의 필드 번호별 varint 값과 length-delimited 바이트열을 모은다.
/// 같은 필드가 반복되면 마지막 값으로 덮어쓴다(우리가 읽는 필드는 반복 없는
/// 스칼라뿐). 64-bit/32-bit 필드는 건너뛰고, 모르는(그룹 등) wire type을
/// 만나면 그 지점까지 파싱한 결과로 조용히 종료한다(손상 데이터 방어).
fn pb_parse_fields(buf: &[u8]) -> (HashMap<u32, u64>, HashMap<u32, Vec<u8>>) {
    let mut varints = HashMap::new();
    let mut chunks = HashMap::new();
    let mut pos = 0usize;
    while pos < buf.len() {
        let Some(key) = pb_read_varint(buf, &mut pos) else { break };
        let field = (key >> 3) as u32;
        match key & 0x7 {
            0 => match pb_read_varint(buf, &mut pos) {
                Some(v) => {
                    varints.insert(field, v);
                }
                None => break,
            },
            2 => {
                let Some(len) = pb_read_varint(buf, &mut pos) else { break };
                let len = len as usize;
                if pos + len > buf.len() {
                    break;
                }
                chunks.insert(field, buf[pos..pos + len].to_vec());
                pos += len;
            }
            1 => {
                if pos + 8 > buf.len() {
                    break;
                }
                pos += 8;
            }
            5 => {
                if pos + 4 > buf.len() {
                    break;
                }
                pos += 4;
            }
            _ => break,
        }
    }
    (varints, chunks)
}

/// agy 스텝 하나(`step_type=15`, 모델 응답)의 `metadata` 블롭에서
/// `(input, output+thinking, cache_read)`를 뽑는다. 최상위 필드 9
/// (length-delimited)가 사용량 서브메시지이고, 그 안의 varint 필드
/// 2=input_tokens, 3=output_tokens, 5=cache_read_tokens, 9=thinking_tokens
/// (6은 무시) — 실측: 9.2=5571, 9.3=21, 9.5=8130, 9.9=19이며 `agy -p
/// --output-format json`의 usage(total_tokens=5592=5571+21, 별도
/// cache_read=8130)와 일치했다. 최상위 필드 9 자체가 없는 행(모델 스텝이라도
/// 빈 응답 등)은 None — 호출부가 건너뛴다.
fn agy_step_usage(metadata: &[u8]) -> Option<(u64, u64, u64)> {
    let (_, top_chunks) = pb_parse_fields(metadata);
    let usage_bytes = top_chunks.get(&9)?;
    let (usage, _) = pb_parse_fields(usage_bytes);
    let input = usage.get(&2).copied().unwrap_or(0);
    let output = usage.get(&3).copied().unwrap_or(0);
    let cache_read = usage.get(&5).copied().unwrap_or(0);
    let thinking = usage.get(&9).copied().unwrap_or(0);
    Some((input, output.saturating_add(thinking), cache_read))
}

/// agy 대화 db를 읽기 전용으로 연다. 우선 순정 `SQLITE_OPEN_READ_ONLY`로
/// 시도한다 — agy가 대화를 열어 둔 채(WAL 사이드카 `-wal`/`-shm`가 있음)라면
/// 이게 진행 중인 최신 WAL 프레임까지 읽는 유일한 방법이다.
///
/// sqlite는 파일 접근을 지연시켜(lazy) `open_with_flags` 자체는 사이드카가
/// 없어도 거의 항상 성공하고, 진짜 실패(`SQLITE_CANTOPEN`)는 첫
/// 쿼리(prepare)에서야 드러난다(실측) — 그래서 가벼운 확인 쿼리로 실제로
/// 열리는지 먼저 검증한다. 실패하면 `immutable=1` URI로 한 번 더 시도한다.
/// 사이드카가 없다는 것 자체가 "agy가 이미 대화를 닫고 체크포인트했다"는
/// 뜻이라(실측: 실제 conversations db가 그랬다) 이 경로에서는 놓칠 WAL
/// 프레임이 없으므로 immutable로 읽어도 최신 턴이 빠질 위험이 없다.
///
/// 두 시도 다 실패하면(파일 자체가 없음 등) None.
fn agy_open_readonly(db_path: &Path) -> Option<rusqlite::Connection> {
    if let Ok(conn) =
        rusqlite::Connection::open_with_flags(db_path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
    {
        if conn.query_row("SELECT 1", [], |_| Ok(())).is_ok() {
            return Some(conn);
        }
    }
    let uri = format!("file:{}?immutable=1", db_path.display());
    rusqlite::Connection::open_with_flags(
        &uri,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_URI,
    )
    .ok()
}

/// agy 대화 db의 현재 `max(idx)`. 새로 보는 세션의 첫 프롬프트에서 워터마크를
/// 여기로 찍어 두면(호출부 `ingest_agy_source`), 이미 대화가 쌓여 있던
/// 리줌·입양 세션의 첫 Stop이 그 전체 히스토리를 몽땅 이번 턴 것으로
/// 잘못 합산하는 사고를 막는다. db 부재/빈 테이블/잠김은 조용히 None.
pub fn agy_db_max_idx(db_path: &Path) -> Option<i64> {
    let conn = agy_open_readonly(db_path)?;
    conn.query_row("SELECT max(idx) FROM steps", [], |row| row.get::<_, Option<i64>>(0))
        .ok()
        .flatten()
}

/// `idx > watermark_idx`인 `step_type=15`(모델 응답) 행의 사용량을 합산해
/// `(합산 토큰, 새 워터마크)`를 돌려준다. `watermark_idx`가
/// None이면 처음부터(전체) 합산한다 — 브랜드 뉴 대화는 이게 정확한 전체이고,
/// 리줌·입양 세션의 과대 집계는 호출부가 첫 프롬프트에서 `agy_db_max_idx`로
/// 미리 워터마크를 찍어 방지한다.
///
/// `input`은 agy가 이미 캐시를 제외하고 주는 순수 입력이다(실측:
/// total_tokens=5592=input(5571)+output(21), cache_read=8130은 별도 필드).
/// `output`은 `output_tokens + thinking_tokens`. `cache_write`/`model`은
/// 여기서 알 수 없어 항상 None — model은 호출부가 훅 페이로드 `modelName`을
/// 채운다.
///
/// db가 없거나 잠겨 있거나(agy가 쓰기 중) 새 행이 없으면 None — 호출부는
/// 기존 워터마크를 그대로 유지한다(다음 Stop에서 재시도).
pub fn agy_turn_usage(
    db_path: &Path,
    watermark_idx: Option<i64>,
) -> Option<(SessionEventTokens, i64)> {
    let conn = agy_open_readonly(db_path)?;
    let baseline = watermark_idx.unwrap_or(-1);
    let mut stmt = conn
        .prepare("SELECT idx, metadata FROM steps WHERE step_type = 15 AND idx > ?1 ORDER BY idx")
        .ok()?;
    let rows: Vec<(i64, Option<Vec<u8>>)> = stmt
        .query_map([baseline], |row| Ok((row.get(0)?, row.get(1)?)))
        .ok()?
        .filter_map(Result::ok)
        .collect();
    let last_idx = rows.last()?.0;

    let mut input = 0u64;
    let mut output = 0u64;
    let mut cache_read = 0u64;
    let mut saw_usage = false;
    for (_, metadata) in &rows {
        let Some(metadata) = metadata else { continue };
        let Some((i, o, c)) = agy_step_usage(metadata) else {
            continue;
        };
        input += i;
        output += o;
        cache_read += c;
        saw_usage = true;
    }

    let tokens = if saw_usage {
        SessionEventTokens {
            input: Some(input),
            output: Some(output),
            cache_read: Some(cache_read),
            ..Default::default()
        }
    } else {
        SessionEventTokens::default()
    };
    Some((tokens, last_idx))
}

/// Claude 훅 body의 top-level `transcript_path`. 공백/부재/비문자열은 None.
pub fn transcript_path(body: &[u8]) -> Option<String> {
    let value: serde_json::Value = serde_json::from_slice(body).ok()?;
    let path = value.get("transcript_path")?.as_str()?;
    (!path.trim().is_empty()).then(|| path.to_string())
}

/// 완료(Stop) 알림 본문 최대 길이(chars). 티커/OS 알림에 실리므로 백엔드에서
/// 적당히 잘라 hub로 넘긴다(프런트 excerpt는 이 위에서 더 줄인다). 이슈 #39.
pub const MAX_STOP_MESSAGE_CHARS: usize = 300;

/// 완료 메시지 정규화: trim 후 공백뿐이면 None(→ hub의 STOP_FALLBACK 유지),
/// MAX_STOP_MESSAGE_CHARS 초과면 chars 기준 절단 + "…". 멀티바이트 안전.
pub fn truncate_stop_message(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if trimmed.chars().count() > MAX_STOP_MESSAGE_CHARS {
        let head: String = trimmed.chars().take(MAX_STOP_MESSAGE_CHARS).collect();
        Some(format!("{head}…"))
    } else {
        Some(trimmed.to_string())
    }
}

/// Codex Stop 훅 body의 `last_assistant_message`를 완료 메시지로 추출·절단한다.
/// 부재/비문자열/공백뿐이면 None(이슈 #39: 예전엔 의도적으로 버렸으나 이제 노출).
/// Stop 훅 body의 `last_assistant_message` 원문(자르지 않음). Codex와 Claude(2.1.x~) 모두 싣는다. 비었으면 None.
pub fn last_assistant_message(body: &[u8]) -> Option<String> {
    let value: serde_json::Value = serde_json::from_slice(body).ok()?;
    let message = value.get("last_assistant_message")?.as_str()?;
    (!message.trim().is_empty()).then(|| message.to_string())
}

pub fn codex_stop_message(body: &[u8]) -> Option<String> {
    let value: serde_json::Value = serde_json::from_slice(body).ok()?;
    let message = value.get("last_assistant_message")?.as_str()?;
    truncate_stop_message(message)
}

/// transcript 파일 끝에서 이만큼만 읽어 뒤에서부터 줄을 스캔한다(전체 로드 회피).
const TRANSCRIPT_TAIL_BYTES: u64 = 64 * 1024;

/// Claude Stop 훅 body의 `transcript_path`(JSONL)를 열어 마지막 assistant
/// 메시지 텍스트를 완료 메시지로 추출·절단한다(이슈 #39). 견고성 우선:
/// 파일 부재/포맷 이상/빈 텍스트는 모두 None으로 폴백한다. 파일이 클 수 있으니
/// 끝에서 TRANSCRIPT_TAIL_BYTES 만큼만 읽어 뒤에서부터 줄을 스캔하고, 가장
/// 마지막의 `type=="assistant"` 라인에서 `message.content[]` 중 `type=="text"`
/// 조각들을 이어붙인 값을 쓴다.
pub fn claude_transcript_message(body: &[u8]) -> Option<String> {
    let tail = read_transcript_tail(body)?;
    let last = tail.lines().rev().find_map(assistant_line_text)?;
    truncate_stop_message(&last)
}

/// 턴 "중간"의 최신 assistant 내레이션을 transcript 꼬리에서 뽑는다(이슈 #43).
/// `claude_transcript_message`와 같은 방식으로 transcript_path 꼬리
/// TRANSCRIPT_TAIL_BYTES를 읽어 뒤에서부터 스캔하되, **"진짜 사용자 프롬프트" 줄을
/// 만나면 즉시 None을 반환**한다 — 그 줄 이후 assistant 텍스트가 없다는 뜻(현재
/// 턴은 아직 도구 단계)이라, 직전 턴의 마지막 답변을 현재 실황으로 오인 표시하지
/// 않기 위해서다. tool_result 조각만 있는 user 줄은 턴 내부 도구 결과이므로 경계가
/// 아니며(스캔 계속), isSidechain 줄은 assistant/user 판정 모두에서 스킵한다.
pub fn claude_transcript_progress_message(body: &[u8]) -> Option<String> {
    let tail = read_transcript_tail(body)?;
    for line in tail.lines().rev() {
        match transcript_scan_line(line) {
            TranscriptScan::Assistant(text) => return truncate_stop_message(&text),
            TranscriptScan::UserPrompt => return None,
            TranscriptScan::Other => continue,
        }
    }
    None
}

/// body의 transcript_path를 열어 끝에서 TRANSCRIPT_TAIL_BYTES만큼 읽는다.
/// 부재/공백/파일 없음/비JSON은 모두 None.
fn read_transcript_tail(body: &[u8]) -> Option<String> {
    let path = transcript_path(body)?;
    read_file_tail(std::path::Path::new(&path), TRANSCRIPT_TAIL_BYTES)
}

/// transcript 한 줄의 스캔 결과. 뒤에서부터 스캔하며 경계/실황을 판정한다.
enum TranscriptScan {
    /// 턴 중간 실황으로 쓸 assistant 텍스트.
    Assistant(String),
    /// 진짜 사용자 프롬프트 줄(스캔 중단 경계).
    UserPrompt,
    /// 판정 무관(스캔 계속): tool_result-only user, sidechain, 파싱 실패 등.
    Other,
}

fn transcript_scan_line(line: &str) -> TranscriptScan {
    let value: serde_json::Value = match serde_json::from_str(line.trim()) {
        Ok(value) => value,
        Err(_) => return TranscriptScan::Other,
    };
    // 서브에이전트 사이드체인 줄은 assistant/user 판정 모두에서 스킵.
    if value.get("isSidechain").and_then(|v| v.as_bool()) == Some(true) {
        return TranscriptScan::Other;
    }
    match value.get("type").and_then(|t| t.as_str()) {
        Some("assistant") => match assistant_content_text(&value) {
            Some(text) => TranscriptScan::Assistant(text),
            None => TranscriptScan::Other,
        },
        Some("user") if is_real_user_prompt(&value) => TranscriptScan::UserPrompt,
        _ => TranscriptScan::Other,
    }
}

/// transcript의 user 줄이 "진짜 사용자 프롬프트"인지 — `message.content`가 문자열
/// 이거나, 배열에 `type=="text"` 조각이 있으면 true. tool_result 조각만 있는 줄은
/// 턴 내부 도구 결과이므로 false(경계가 아님).
fn is_real_user_prompt(value: &serde_json::Value) -> bool {
    let Some(content) = value.get("message").and_then(|m| m.get("content")) else {
        return false;
    };
    if content.is_string() {
        return true;
    }
    content
        .as_array()
        .is_some_and(|arr| {
            arr.iter()
                .any(|part| part.get("type").and_then(|t| t.as_str()) == Some("text"))
        })
}

/// 턴 사용량 합산을 위해 전사 꼬리에서 읽는 최대 바이트. 완료 메시지용
/// `TRANSCRIPT_TAIL_BYTES`(64KB)보다 훨씬 크다 — 한 턴이 도구 호출 수십 개로
/// 길어지면 그 턴의 첫 assistant 응답이 64KB 밖으로 밀려나 사용량이 통째로
/// 누락되기 때문이다. Stop 훅은 턴당 1회뿐이라 이 비용을 감당할 수 있다.
/// 이 상한 안에서 턴 경계(직전 사용자 프롬프트)를 못 찾으면 찾은 데까지만
/// 합산한다(과소 집계로 강등 — 조용한 폴백 원칙).
const TRANSCRIPT_USAGE_TAIL_BYTES: u64 = 2 * 1024 * 1024;

/// 전사 파일(JSONL) 꼬리를 읽어 **직전 스캔 이후** 그 파일이 쓴 토큰을 합산한다.
/// 메인 전사와 서브에이전트 전사(`claude_subagent_transcripts`)가 같은 함수를 쓴다.
/// 실패(파일 없음/유효 사용량 없음)는 모두 None. 성공하면 합산값과 함께 이번에
/// 센 것 중 **가장 최근** `message.id`(다음 호출의 워터마크 후보)를 돌려준다.
///
/// 스캔 종료 조건은 `watermark` 유무로 갈린다.
///
/// - `watermark == None`(앱 재시작 직후 등 직전 합산 지점을 모를 때): 뒤에서부터
///   스캔하다 만나는 첫 진짜 사용자 프롬프트(`claude_transcript_progress_message`가
///   쓰는 판정 `is_real_user_prompt`, tool_result-only user 줄은 경계가 아님)에서
///   break한다. 세션 누계의 델타를 기억하는 방식 대신 이 방식을 택한 이유는
///   (a) 전사에 누계 필드가 없어 어차피 전 구간을 합산해야 하고, (b) 앱 재시작·
///   세션 입양 후에도 상태 없이 정확하기 때문이다.
/// - `watermark == Some(id)`: 프롬프트 경계에서 멈추지 않고 **워터마크 id를 만날
///   때까지** 계속 스캔한다 — 서브에이전트가 끝나면 claude가 `task-notification`을
///   새 user 프롬프트로 주입하므로, 프롬프트 경계에서 멈추면 그 주입 줄이
///   워터마크보다 먼저 걸려 직전 Stop 이후의 몫이 새 나간다. 다만 워터마크
///   줄이 꼬리 상한(2MB) 밖으로 밀려나 무제한 과대 집계가 되는 걸 막기 위해,
///   **처음 만난(=가장 최근) 진짜 사용자 프롬프트 지점의 합계를 스냅샷**해
///   두었다가 워터마크를 끝내 못 만나면(꼬리 소진) 그 스냅샷으로 강등한다.
///   워터마크를 만나면 스냅샷은 버리고 그 지점까지의 **전체 합계**를 쓴다 —
///   이게 정상 경로다. **앱을 재시작하면 워터마크가 없어져** 그 세션의 다음
///   턴 창이 실제보다 한 턴만큼 과대 집계될 수 있다(수용된 한계, 결정 C와 별개).
///
/// **같은 응답이 여러 줄로 쪼개져 기록된다** — Claude는 assistant 응답 하나를
/// content 블록별(thinking/text/tool_use)로 나눠 여러 줄에 쓰면서 `message.usage`를
/// 매 줄에 그대로 복사한다. 줄 단위로 더하면 2~3배 과대 집계되므로 `message.id`로
/// 중복을 제거한다.
///
/// `isSidechain` 줄(서브에이전트)의 사용량은 합산하되 **경계 판정에서는 스킵**한다.
/// 지금 CLI는 그 줄들을 별도 파일에 쓰지만(`claude_subagent_transcripts`), 그
/// 파일을 이 함수로 읽을 때 "모든 줄이 사이드체인"이라는 사실이 곧 "프롬프트
/// 경계가 안 잡힌다 = 워터마크 뒤 전부가 이 턴 몫"이라는 원하는 동작이 된다.
/// 옛 전사(사이드체인이 메인 파일에 섞여 있던 시절)도 같은 규칙으로 그대로 읽힌다.
pub fn claude_file_usage(
    path: &std::path::Path,
    watermark: Option<&str>,
) -> Option<(SessionEventTokens, Option<String>)> {
    let tail = read_file_tail(path, TRANSCRIPT_USAGE_TAIL_BYTES)?;
    let (totals, newest_id) = sum_claude_turn_usage(&tail, watermark);
    // 못 셌으면 None — 호출부가 기존 워터마크를 그대로 유지한다(전사에 애초에
    // 유효 사용량 줄이 없는 경우 등, 조용한 폴백 원칙).
    totals.non_empty().map(|t| (t, newest_id))
}

/// 훅 body의 `transcript_path`로 위 함수를 부르는 얇은 래퍼. 프로덕션 경로는
/// 메인/서브 전사를 경로로 직접 다루므로(`ClaudeAdapter::turn_usage`) 테스트에서만
/// 쓴다 — body 파싱까지 묶어 검증하기 위해 남겨 둔다.
#[cfg(test)]
pub fn claude_transcript_usage(
    body: &[u8],
    watermark: Option<&str>,
) -> Option<(SessionEventTokens, Option<String>)> {
    let path = transcript_path(body)?;
    claude_file_usage(std::path::Path::new(&path), watermark)
}

/// 메인 전사 경로에서 **이 세션의 서브에이전트 전사들**을 유도한다.
/// `<dir>/<session>.jsonl` → `<dir>/<session>/subagents/*.jsonl`.
///
/// CLI 2.1.x는 Task 서브에이전트 대화를 메인 전사가 아니라 이 디렉터리에 쓴다
/// (2026-06-05 이후 파일이 실측된다). 예전에는 `isSidechain:true` 줄로 메인
/// 전사에 섞여 있어 메인 꼬리 스캔만으로 잡혔지만, 지금은 여기를 따로 읽지
/// 않으면 서브에이전트 토큰이 **통째로** 빠진다(실측 누락 비중 약 2/3).
/// 디렉터리가 없으면 빈 벡터 — 서브에이전트를 안 쓴 세션의 정상 경로다.
pub fn claude_subagent_transcripts(transcript: &std::path::Path) -> Vec<std::path::PathBuf> {
    let (Some(stem), Some(parent)) = (transcript.file_stem(), transcript.parent()) else {
        return Vec::new();
    };
    let Ok(entries) = std::fs::read_dir(parent.join(stem).join("subagents")) else {
        return Vec::new();
    };
    let mut files: Vec<std::path::PathBuf> = entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.extension().and_then(|ext| ext.to_str()) == Some("jsonl"))
        .collect();
    // 읽기 순서는 OS 마음이라 정렬해 둔다(로그·테스트 재현성).
    files.sort();
    files
}

/// 전사 꼬리 문자열에서 마지막 턴의 사용량을 합산한다(위 규칙). 순수 함수라
/// 테스트가 파일 없이 직접 부른다.
fn sum_claude_turn_usage(
    tail: &str,
    watermark: Option<&str>,
) -> (SessionEventTokens, Option<String>) {
    let mut totals = SessionEventTokens::default();
    let mut seen_messages: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut newest_id: Option<String> = None;
    let mut input = 0u64;
    let mut output = 0u64;
    let mut cache_read = 0u64;
    let mut cache_write = 0u64;
    // watermark가 있을 때만 쓰는 폴백: 처음(=가장 최근) 만난 진짜 사용자 프롬프트
    // 지점까지의 합계 스냅샷. 워터마크를 끝내 못 만나면(꼬리 밖으로 밀려남) 이걸로
    // 강등한다.
    let mut prompt_boundary_snapshot: Option<(u64, u64, u64, u64)> = None;
    let mut watermark_hit = false;

    for line in tail.lines().rev() {
        let Ok(value) = serde_json::from_str::<serde_json::Value>(line.trim()) else {
            continue; // 손상/절단 라인(꼬리 앞머리 포함)은 조용히 스킵
        };
        let sidechain = value.get("isSidechain").and_then(|v| v.as_bool()) == Some(true);
        match value.get("type").and_then(|t| t.as_str()) {
            // 메인 세션의 진짜 사용자 프롬프트 = 턴 시작.
            // watermark가 없으면 지금까지가 전부다 → 스캔 종료.
            // watermark가 있으면 그 뒤(더 과거)에 워터마크가 있을 수 있으니
            // 스냅샷만 남기고 계속 스캔한다(필수 1).
            Some("user") if !sidechain && is_real_user_prompt(&value) => {
                if watermark.is_none() {
                    break;
                }
                prompt_boundary_snapshot
                    .get_or_insert((input, output, cache_read, cache_write));
            }
            Some("assistant") => {
                let Some(message) = value.get("message") else {
                    continue;
                };
                let msg_id = message.get("id").and_then(|v| v.as_str());
                // 결정 E: 워터마크 비교는 dedup 삽입보다 **먼저** — 꼬리부터
                // 스캔하므로 같은 id의 더 새 줄이 먼저 나온다. dedup을 먼저
                // 태우면 그 줄이 카운트된 뒤 break해 이중 계산이 된다.
                if msg_id == watermark && msg_id.is_some() {
                    watermark_hit = true;
                    break;
                }
                if let Some(id) = msg_id {
                    newest_id.get_or_insert_with(|| id.to_string());
                }
                // 같은 응답이 블록별로 쪼개져 usage를 반복 기록한다 → id로 1회만.
                if let Some(id) = msg_id {
                    if !seen_messages.insert(id.to_string()) {
                        continue;
                    }
                }
                // 대표 모델 = 뒤에서부터 처음 만난 메인 세션 응답의 모델
                // (서브에이전트는 다른 모델을 쓸 수 있어 대표로 삼지 않는다).
                if totals.model.is_none() && !sidechain {
                    totals.model = message
                        .get("model")
                        .and_then(|v| v.as_str())
                        .filter(|m| !m.trim().is_empty())
                        .map(str::to_string);
                }
                let Some(usage) = message.get("usage") else {
                    continue;
                };
                let field = |name: &str| usage.get(name).and_then(serde_json::Value::as_u64);
                input = input.saturating_add(field("input_tokens").unwrap_or(0));
                output = output.saturating_add(field("output_tokens").unwrap_or(0));
                cache_read =
                    cache_read.saturating_add(field("cache_read_input_tokens").unwrap_or(0));
                cache_write =
                    cache_write.saturating_add(field("cache_creation_input_tokens").unwrap_or(0));
            }
            _ => continue,
        }
    }

    // 워터마크가 있었는데 꼬리를 다 훑고도 못 만났다면(꼬리 밖으로 밀려남) 전체
    // 합계 대신 프롬프트 경계 스냅샷으로 강등한다. 프롬프트 경계조차 못 만났으면
    // (전사가 온통 한 턴뿐이라 스냅샷이 없으면) 전체 합계를 그대로 쓴다.
    if watermark.is_some() && !watermark_hit {
        if let Some((si, so, sr, sw)) = prompt_boundary_snapshot {
            input = si;
            output = so;
            cache_read = sr;
            cache_write = sw;
        }
    }

    totals.input = Some(input);
    totals.output = Some(output);
    totals.cache_read = Some(cache_read);
    totals.cache_write = Some(cache_write);
    (totals, newest_id)
}

/// 파일 끝에서 최대 `max` 바이트를 읽어 String으로. 앞머리에서 잘린 멀티바이트는
/// lossy 변환으로 흡수한다(뒤에서부터 스캔하므로 앞머리 손상은 무해).
fn read_file_tail(path: &std::path::Path, max: u64) -> Option<String> {
    use std::io::{Read, Seek, SeekFrom};
    let mut file = std::fs::File::open(path).ok()?;
    let len = file.metadata().ok()?.len();
    let start = len.saturating_sub(max);
    file.seek(SeekFrom::Start(start)).ok()?;
    let mut buf = Vec::new();
    file.read_to_end(&mut buf).ok()?;
    Some(String::from_utf8_lossy(&buf).into_owned())
}

/// JSONL 한 줄이 assistant 메시지면 그 안의 text 조각들을 이어붙여 돌려준다.
/// assistant 아님/파싱 실패/텍스트 없음은 None.
fn assistant_line_text(line: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(line.trim()).ok()?;
    if value.get("type").and_then(|t| t.as_str()) != Some("assistant") {
        return None;
    }
    assistant_content_text(&value)
}

/// assistant 메시지 값의 `message.content[]`에서 `type=="text"` 조각들을 이어붙인다.
/// 텍스트 없음/구조 이상은 None.
fn assistant_content_text(value: &serde_json::Value) -> Option<String> {
    let content = value.get("message")?.get("content")?.as_array()?;
    let mut out = String::new();
    for part in content {
        if part.get("type").and_then(|t| t.as_str()) == Some("text") {
            if let Some(text) = part.get("text").and_then(|t| t.as_str()) {
                out.push_str(text);
            }
        }
    }
    (!out.trim().is_empty()).then_some(out)
}

#[cfg(test)]
mod tests {
    use super::{
        agent_id, hook_cwd, message, native_session_id, prompt_text,
        running_subagents, tool_description, AdapterSessionPlan, CommandWrapperSpec,
        ObserverProvider, ObserverSessionContext,
    };

    fn wrapper(command: &str) -> CommandWrapperSpec {
        CommandWrapperSpec {
            command: command.into(),
            prefix_args: vec![],
            skip_if_present: vec![],
            ..Default::default()
        }
    }

    #[test]
    fn observer_json_helpers_preserve_prompt_and_message_rules() {
        assert_eq!(prompt_text(b"not-json"), None);
        assert_eq!(prompt_text(br#"{"prompt":"   "}"#), None);
        assert_eq!(prompt_text(br#"{"prompt":"/clear"}"#), None);
        let long = serde_json::json!({ "prompt": "가".repeat(2_500) }).to_string();
        assert_eq!(prompt_text(long.as_bytes()).unwrap().chars().count(), 2_000);
        assert_eq!(
            message(br#"{"message":"attention"}"#).as_deref(),
            Some("attention")
        );
        assert_eq!(message(br#"{"message":" "}"#), None);
        assert_eq!(
            tool_description(br#"{"tool_input":{"description":"approval detail"}}"#).as_deref(),
            Some("approval detail"),
        );
    }

    #[test]
    fn agent_id_reads_only_non_empty_top_level_strings() {
        assert_eq!(
            agent_id(br#"{"agent_id":"uuid-123"}"#).as_deref(),
            Some("uuid-123")
        );
        assert_eq!(agent_id(br#"{}"#), None);
        assert_eq!(agent_id(b"not json"), None);
        assert_eq!(agent_id(br#"{"agent_id":""}"#), None);
        assert_eq!(agent_id(br#"{"agent_id":"   "}"#), None);
        assert_eq!(agent_id(br#"{"agent_id":42}"#), None);
        assert_eq!(agent_id(br#"{"agent_id":null}"#), None);
    }

    #[test]
    fn native_session_id_reads_only_non_empty_top_level_strings() {
        assert_eq!(
            native_session_id(br#"{"session_id":"native-abc"}"#).as_deref(),
            Some("native-abc")
        );
        assert_eq!(native_session_id(br#"{}"#), None);
        assert_eq!(native_session_id(b"not json"), None);
        assert_eq!(native_session_id(br#"{"session_id":""}"#), None);
        assert_eq!(native_session_id(br#"{"session_id":"   "}"#), None);
        assert_eq!(native_session_id(br#"{"session_id":42}"#), None);
        assert_eq!(native_session_id(br#"{"session_id":null}"#), None);
    }

    #[test]
    fn hook_cwd_reads_only_non_empty_top_level_strings() {
        assert_eq!(
            hook_cwd(br#"{"cwd":"/home/x/project"}"#).as_deref(),
            Some("/home/x/project")
        );
        assert_eq!(hook_cwd(br#"{}"#), None);
        assert_eq!(hook_cwd(b"not json"), None);
        assert_eq!(hook_cwd(br#"{"cwd":""}"#), None);
        assert_eq!(hook_cwd(br#"{"cwd":"  "}"#), None);
        assert_eq!(hook_cwd(br#"{"cwd":5}"#), None);
    }

    #[test]
    fn running_subagents_excludes_matching_self_id() {
        let body = br#"{
            "agent_id":"self",
            "background_tasks":[
                {"id":"self","type":"subagent","status":"running"},
                {"id":"other","type":"subagent","status":"running"}
            ]
        }"#;
        assert_eq!(running_subagents(body), Some(1));
    }

    #[test]
    fn running_subagents_stop_shape_without_agent_id_counts_all() {
        let body = br#"{"background_tasks":[
            {"id":"one","type":"subagent","status":"running"},
            {"id":"two","type":"subagent","status":"running"}
        ]}"#;
        assert_eq!(running_subagents(body), Some(2));
    }

    #[test]
    fn running_subagents_does_not_subtract_when_self_is_absent() {
        let body = br#"{"agent_id":"missing","background_tasks":[
            {"id":"other","type":"subagent","status":"running"}
        ]}"#;
        assert_eq!(running_subagents(body), Some(1));
    }

    #[test]
    fn running_subagents_filters_status_and_type() {
        let body = br#"{"background_tasks":[
            {"id":"running-sub","type":"subagent","status":"running"},
            {"id":"stopped-sub","type":"subagent","status":"stopped"},
            {"id":"running-shell","type":"shell","status":"running"}
        ]}"#;
        assert_eq!(running_subagents(body), Some(1));
    }

    #[test]
    fn running_subagents_distinguishes_missing_invalid_and_empty_arrays() {
        assert_eq!(running_subagents(br#"{}"#), None);
        assert_eq!(running_subagents(b"not-json"), None);
        assert_eq!(running_subagents(br#"{"background_tasks":[]}"#), Some(0));
    }

    #[test]
    fn prompt_text_preserves_plain_text_and_filters_command_prefixes() {
        assert_eq!(
            prompt_text(r#"{"prompt":"  버그 고쳐줘  "}"#.as_bytes()).as_deref(),
            Some("버그 고쳐줘"),
        );
        assert_eq!(prompt_text(br#"{"prompt":"!git status"}"#), None);
        assert_eq!(prompt_text(br##"{"prompt":"#remember"}"##), None);
        assert_eq!(prompt_text(br#"{"prompt":"git status"}"#).as_deref(), Some("git status"));
        // 절대경로도 슬래시 명령으로 취급하는 기존 계약.
        assert_eq!(prompt_text(br#"{"prompt":"/home/x"}"#), None);
        assert_eq!(prompt_text(br#"{"session_id":"s1"}"#), None);
    }

    #[test]
    fn truncate_stop_message_trims_blanks_and_caps_length() {
        use super::{truncate_stop_message, MAX_STOP_MESSAGE_CHARS};
        assert_eq!(truncate_stop_message("   "), None);
        assert_eq!(truncate_stop_message(""), None);
        assert_eq!(truncate_stop_message("  done  ").as_deref(), Some("done"));
        // 멀티바이트 안전 + "…" 부착
        let long: String = "가".repeat(MAX_STOP_MESSAGE_CHARS + 50);
        let out = truncate_stop_message(&long).unwrap();
        assert_eq!(out.chars().count(), MAX_STOP_MESSAGE_CHARS + 1); // +1 은 ellipsis
        assert!(out.ends_with('…'));
    }

    #[test]
    fn codex_stop_message_extracts_last_assistant_message() {
        use super::codex_stop_message;
        assert_eq!(
            codex_stop_message(r#"{"last_assistant_message":"작업 완료"}"#.as_bytes()).as_deref(),
            Some("작업 완료"),
        );
        assert_eq!(codex_stop_message(br#"{"last_assistant_message":"   "}"#), None);
        assert_eq!(codex_stop_message(br#"{}"#), None);
        assert_eq!(codex_stop_message(b"not json"), None);
    }

    #[test]
    fn claude_transcript_message_reads_last_assistant_text_from_tail() {
        use super::claude_transcript_message;
        let dir = std::env::temp_dir().join(format!(
            "agent-office-transcript-test-{}",
            uuid::Uuid::new_v4(),
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("transcript.jsonl");
        // user 줄 + 두 개의 assistant 줄. 마지막 assistant 의 text 조각이 이어붙어야 한다.
        let lines = [
            r#"{"type":"user","message":{"role":"user","content":[{"type":"text","text":"안녕"}]}}"#,
            r#"{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"첫 응답"}]}}"#,
            r#"{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"두 번째 "},{"type":"tool_use","name":"bash"},{"type":"text","text":"응답"}]}}"#,
        ];
        std::fs::write(&path, lines.join("\n")).unwrap();

        let body = serde_json::json!({ "transcript_path": path.to_string_lossy() })
            .to_string()
            .into_bytes();
        assert_eq!(claude_transcript_message(&body).as_deref(), Some("두 번째 응답"));

        // 파일 부재/필드 부재/포맷 이상은 None 폴백.
        let missing = serde_json::json!({ "transcript_path": dir.join("nope.jsonl").to_string_lossy() })
            .to_string()
            .into_bytes();
        assert_eq!(claude_transcript_message(&missing), None);
        assert_eq!(claude_transcript_message(br#"{}"#), None);
        assert_eq!(claude_transcript_message(b"not json"), None);

        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn tool_activity_text_summarizes_by_tool_name() {
        use super::{tool_activity_text, MAX_TOOL_TEXT_CHARS};

        // Bash → command 첫 줄(trim).
        assert_eq!(
            tool_activity_text(br#"{"tool_name":"Bash","tool_input":{"command":"  npm test  \nsecond"}}"#)
                .as_deref(),
            Some("Bash: npm test"),
        );
        // Edit/Write/Read/NotebookEdit → file_path basename(양쪽 구분자).
        assert_eq!(
            tool_activity_text(br#"{"tool_name":"Edit","tool_input":{"file_path":"/a/b/c.rs"}}"#)
                .as_deref(),
            Some("Edit: c.rs"),
        );
        assert_eq!(
            tool_activity_text(br#"{"tool_name":"Write","tool_input":{"file_path":"C:\\x\\y.rs"}}"#)
                .as_deref(),
            Some("Write: y.rs"),
        );
        assert_eq!(
            tool_activity_text(br#"{"tool_name":"Read","tool_input":{"file_path":"/only/dir/"}}"#)
                .as_deref(),
            Some("Read: dir"),
        );
        // Grep/Glob → pattern.
        assert_eq!(
            tool_activity_text(br#"{"tool_name":"Grep","tool_input":{"pattern":"TODO"}}"#).as_deref(),
            Some("Grep: TODO"),
        );
        // Task → description(멀티바이트 안전).
        assert_eq!(
            tool_activity_text(
                r#"{"tool_name":"Task","tool_input":{"description":"조사하기"}}"#.as_bytes()
            )
            .as_deref(),
            Some("Task: 조사하기"),
        );
        // WebFetch → url, WebSearch → query.
        assert_eq!(
            tool_activity_text(br#"{"tool_name":"WebFetch","tool_input":{"url":"https://x.dev"}}"#)
                .as_deref(),
            Some("WebFetch: https://x.dev"),
        );
        // 미지 도구/필드 부재 → 도구 이름만.
        assert_eq!(
            tool_activity_text(br#"{"tool_name":"MysteryTool","tool_input":{"foo":"bar"}}"#)
                .as_deref(),
            Some("MysteryTool"),
        );
        assert_eq!(
            tool_activity_text(br#"{"tool_name":"Bash","tool_input":{}}"#).as_deref(),
            Some("Bash"),
        );
        // tool_name 부재/공백 → None. not-json → None.
        assert_eq!(tool_activity_text(br#"{"tool_input":{"command":"x"}}"#), None);
        assert_eq!(tool_activity_text(br#"{"tool_name":"   "}"#), None);
        assert_eq!(tool_activity_text(b"not json"), None);

        // 멀티바이트 절단 + "…" 부착: 긴 Bash 명령.
        let long_cmd = "가".repeat(200);
        let body = serde_json::json!({
            "tool_name": "Bash",
            "tool_input": { "command": long_cmd },
        })
        .to_string()
        .into_bytes();
        let out = tool_activity_text(&body).unwrap();
        assert_eq!(out.chars().count(), MAX_TOOL_TEXT_CHARS + 1); // +1 은 ellipsis
        assert!(out.ends_with('…'));
    }

    // pi v0.84.2 `tool_execution_start` 실측 페이로드(spy 확장으로 덤프)를 픽스처로
    // 쓴다: {"toolName":"read","args":{"path":"..."}} / {"toolName":"bash",
    // "args":{"command":"echo done"}}. 확장이 이를 {tool_name, tool_input}로
    // 감싸 POST한다.
    #[test]
    fn pi_tool_activity_text_summarizes_pi_tool_names_and_arguments() {
        use super::{pi_tool_activity_text, MAX_TOOL_TEXT_CHARS};

        assert_eq!(
            pi_tool_activity_text(
                br#"{"tool_name":"bash","tool_input":{"command":"  echo done  \nsecond"}}"#
            )
            .as_deref(),
            Some("bash: echo done"),
        );
        assert_eq!(
            pi_tool_activity_text(br#"{"tool_name":"read","tool_input":{"path":"/a/b/spy2.ts"}}"#)
                .as_deref(),
            Some("read: spy2.ts"),
        );
        assert_eq!(
            pi_tool_activity_text(br#"{"tool_name":"write","tool_input":{"path":"C:\\x\\y.rs"}}"#)
                .as_deref(),
            Some("write: y.rs"),
        );
        assert_eq!(
            pi_tool_activity_text(br#"{"tool_name":"edit","tool_input":{"path":"src/main.rs"}}"#)
                .as_deref(),
            Some("edit: main.rs"),
        );
        assert_eq!(
            pi_tool_activity_text(br#"{"tool_name":"ls","tool_input":{"path":"/only/dir/"}}"#)
                .as_deref(),
            Some("ls: dir"),
        );
        assert_eq!(
            pi_tool_activity_text(br#"{"tool_name":"grep","tool_input":{"pattern":"TODO"}}"#)
                .as_deref(),
            Some("grep: TODO"),
        );
        assert_eq!(
            pi_tool_activity_text(br#"{"tool_name":"find","tool_input":{"pattern":"**/*.ts"}}"#)
                .as_deref(),
            Some("find: **/*.ts"),
        );
        // 확장이 등록한 커스텀 툴 등 미지 도구 / 인자 부재 → 도구 이름만.
        assert_eq!(
            pi_tool_activity_text(br#"{"tool_name":"my_tool","tool_input":{"foo":"bar"}}"#)
                .as_deref(),
            Some("my_tool"),
        );
        assert_eq!(
            pi_tool_activity_text(br#"{"tool_name":"bash","tool_input":{}}"#).as_deref(),
            Some("bash"),
        );
        // Claude 대문자 이름은 pi 매핑에 없다 → 이름만(교차 오염 방지).
        assert_eq!(
            pi_tool_activity_text(br#"{"tool_name":"Bash","tool_input":{"command":"x"}}"#)
                .as_deref(),
            Some("Bash"),
        );
        // tool_name 부재/공백/비JSON → None.
        assert_eq!(
            pi_tool_activity_text(br#"{"tool_input":{"command":"x"}}"#),
            None
        );
        assert_eq!(pi_tool_activity_text(br#"{"tool_name":"  "}"#), None);
        assert_eq!(pi_tool_activity_text(b"not json"), None);

        // 멀티바이트 절단 + "…" 부착.
        let long_cmd = "가".repeat(200);
        let body = serde_json::json!({ "tool_name": "bash", "tool_input": { "command": long_cmd } })
            .to_string()
            .into_bytes();
        let out = pi_tool_activity_text(&body).unwrap();
        assert_eq!(out.chars().count(), MAX_TOOL_TEXT_CHARS + 1);
        assert!(out.ends_with('…'));
    }

    // Kilo 스파이크 실측(2026-09-10): tool.execute.before의 {tool, output.args}를
    // 플러그인이 {tool_name, tool_input}로 다시 실어 보낸다. 인자 키는 OpenCode
    // 표준(read/write/edit→filePath, bash→command, ...).
    #[test]
    fn kilo_tool_activity_text_summarizes_kilo_tool_names_and_arguments() {
        use super::{kilo_tool_activity_text, MAX_TOOL_TEXT_CHARS};

        assert_eq!(
            kilo_tool_activity_text(
                br#"{"tool_name":"bash","tool_input":{"command":"  echo done  \nsecond"}}"#
            )
            .as_deref(),
            Some("bash: echo done"),
        );
        assert_eq!(
            kilo_tool_activity_text(
                br#"{"tool_name":"read","tool_input":{"filePath":"/a/b/spy2.ts"}}"#
            )
            .as_deref(),
            Some("read: spy2.ts"),
        );
        assert_eq!(
            kilo_tool_activity_text(
                br#"{"tool_name":"write","tool_input":{"filePath":"C:\\x\\y.rs"}}"#
            )
            .as_deref(),
            Some("write: y.rs"),
        );
        assert_eq!(
            kilo_tool_activity_text(
                br#"{"tool_name":"edit","tool_input":{"filePath":"src/main.rs"}}"#
            )
            .as_deref(),
            Some("edit: main.rs"),
        );
        assert_eq!(
            kilo_tool_activity_text(br#"{"tool_name":"list","tool_input":{"path":"/only/dir/"}}"#)
                .as_deref(),
            Some("list: /only/dir/"),
        );
        assert_eq!(
            kilo_tool_activity_text(br#"{"tool_name":"grep","tool_input":{"pattern":"TODO"}}"#)
                .as_deref(),
            Some("grep: TODO"),
        );
        assert_eq!(
            kilo_tool_activity_text(br#"{"tool_name":"glob","tool_input":{"pattern":"**/*.ts"}}"#)
                .as_deref(),
            Some("glob: **/*.ts"),
        );
        assert_eq!(
            kilo_tool_activity_text(
                br#"{"tool_name":"webfetch","tool_input":{"url":"https://example.com"}}"#
            )
            .as_deref(),
            Some("webfetch: https://example.com"),
        );
        assert_eq!(
            kilo_tool_activity_text(
                r#"{"tool_name":"task","tool_input":{"description":"조사","subagent_type":"explore"}}"#
                    .as_bytes()
            )
            .as_deref(),
            Some("task: 조사"),
        );
        // 미지 도구 / 인자 부재 → 도구 이름만.
        assert_eq!(
            kilo_tool_activity_text(br#"{"tool_name":"my_tool","tool_input":{"foo":"bar"}}"#)
                .as_deref(),
            Some("my_tool"),
        );
        assert_eq!(
            kilo_tool_activity_text(br#"{"tool_name":"bash","tool_input":{}}"#).as_deref(),
            Some("bash"),
        );
        // Claude 대문자 이름은 kilo 매핑에 없다 → 이름만(교차 오염 방지).
        assert_eq!(
            kilo_tool_activity_text(br#"{"tool_name":"Bash","tool_input":{"command":"x"}}"#)
                .as_deref(),
            Some("Bash"),
        );
        assert_eq!(
            kilo_tool_activity_text(br#"{"tool_input":{"command":"x"}}"#),
            None
        );
        assert_eq!(kilo_tool_activity_text(br#"{"tool_name":"  "}"#), None);
        assert_eq!(kilo_tool_activity_text(b"not json"), None);

        let long_cmd = "가".repeat(200);
        let body = serde_json::json!({ "tool_name": "bash", "tool_input": { "command": long_cmd } })
            .to_string()
            .into_bytes();
        let out = kilo_tool_activity_text(&body).unwrap();
        assert_eq!(out.chars().count(), MAX_TOOL_TEXT_CHARS + 1);
        assert!(out.ends_with('…'));
    }

    // 스파이크 실측(2026-09-11): 플러그인이 step-finish 파트를 합산해 보내는
    // `tokens`는 SessionEventTokens 와이어 모양 그대로다.
    #[test]
    fn turn_tokens_reads_the_normalized_tokens_object() {
        use super::turn_tokens;
        let body = br#"{"message":"Kilo finished a task","running":0,"tokens":{"input":23691,"output":3,"cacheRead":0,"cacheWrite":0,"model":"deepseek/deepseek-v4.1-flash","byModel":[{"input":23691,"output":3,"cacheRead":0,"cacheWrite":0,"model":"deepseek/deepseek-v4.1-flash"}]}}"#;
        let tokens = turn_tokens(body).expect("tokens present");
        assert_eq!(tokens.input, Some(23691));
        assert_eq!(tokens.output, Some(3));
        assert_eq!(tokens.cache_read, Some(0));
        assert_eq!(tokens.cache_write, Some(0));
        assert_eq!(tokens.model.as_deref(), Some("deepseek/deepseek-v4.1-flash"));
        let by_model = tokens.by_model.expect("byModel present");
        assert_eq!(by_model.len(), 1);
        assert_eq!(by_model[0].input, Some(23691));
        assert_eq!(by_model[0].model.as_deref(), Some("deepseek/deepseek-v4.1-flash"));

        // tool body(partial)에도 같은 모양으로 실린다 — 다른 필드는 무시.
        let tool = br#"{"tool_name":"bash","tool_input":{"command":"ls"},"tokens":{"input":10,"output":5}}"#;
        let tokens = turn_tokens(tool).expect("tokens present");
        assert_eq!(tokens.input, Some(10));
        assert_eq!(tokens.output, Some(5));
        assert_eq!(tokens.by_model, None);

        // 부재·전부 0·파손은 None(사용량 레코드를 만들지 않는다).
        assert_eq!(turn_tokens(br#"{"message":"x","running":0}"#), None);
        assert_eq!(
            turn_tokens(br#"{"tokens":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0}}"#),
            None
        );
        assert_eq!(turn_tokens(br#"{"tokens":"nope"}"#), None);
        assert_eq!(turn_tokens(b"not json"), None);
    }

    #[test]
    fn kilo_running_subagents_reads_the_top_level_running_field() {
        use super::kilo_running_subagents;

        assert_eq!(kilo_running_subagents(br#"{"running":3}"#), Some(3));
        assert_eq!(kilo_running_subagents(br#"{"running":0}"#), Some(0));
        assert_eq!(kilo_running_subagents(br#"{"message":"x"}"#), None);
        assert_eq!(kilo_running_subagents(br#"{"running":"3"}"#), None);
        assert_eq!(kilo_running_subagents(b"not json"), None);
    }

    #[test]
    fn pi_assistant_text_trims_and_truncates_like_stop_messages() {
        use super::{pi_assistant_text, MAX_STOP_MESSAGE_CHARS};
        assert_eq!(
            pi_assistant_text(r#"{"assistant":"  파일을 읽는 중  "}"#.as_bytes()).as_deref(),
            Some("파일을 읽는 중"),
        );
        assert_eq!(pi_assistant_text(br#"{"assistant":"   "}"#), None);
        assert_eq!(pi_assistant_text(br#"{"tool_name":"bash"}"#), None);
        assert_eq!(pi_assistant_text(b"not json"), None);

        let long = "가".repeat(MAX_STOP_MESSAGE_CHARS + 50);
        let body = serde_json::json!({ "assistant": long }).to_string().into_bytes();
        let out = pi_assistant_text(&body).unwrap();
        assert_eq!(out.chars().count(), MAX_STOP_MESSAGE_CHARS + 1);
        assert!(out.ends_with('…'));
    }

    // ── agy(Antigravity CLI) ─────────────────────────────────────────────

    #[test]
    fn agy_invocation_num_reads_the_zero_based_counter() {
        use super::agy_invocation_num;
        assert_eq!(agy_invocation_num(br#"{"invocationNum":0}"#), Some(0));
        assert_eq!(agy_invocation_num(br#"{"invocationNum":1}"#), Some(1));
        assert_eq!(agy_invocation_num(br#"{}"#), None);
        assert_eq!(agy_invocation_num(b"not json"), None);
    }

    #[test]
    fn agy_conversation_id_reads_top_level_field() {
        use super::agy_conversation_id;
        assert_eq!(
            agy_conversation_id(br#"{"conversationId":"conv-1"}"#).as_deref(),
            Some("conv-1"),
        );
        assert_eq!(agy_conversation_id(br#"{"conversationId":"  "}"#), None);
        assert_eq!(agy_conversation_id(br#"{}"#), None);
    }

    #[test]
    fn agy_workspace_cwd_reads_first_element_and_tolerates_empty_array() {
        use super::agy_workspace_cwd;
        assert_eq!(
            agy_workspace_cwd(br#"{"workspacePaths":["/a","/b"]}"#).as_deref(),
            Some("/a"),
        );
        assert_eq!(agy_workspace_cwd(br#"{"workspacePaths":[]}"#), None);
        assert_eq!(agy_workspace_cwd(br#"{}"#), None);
    }

    /// 스파이크 실측 근거 그대로: transcriptPath 꼬리의 마지막 USER_INPUT 줄
    /// content에서 `<USER_REQUEST>` 안쪽만 trim해 뽑는다.
    #[test]
    fn agy_prompt_text_extracts_the_last_user_request_from_transcript_tail() {
        use super::agy_prompt_text;
        let dir = std::env::temp_dir().join(format!(
            "agent-office-agy-transcript-test-{}",
            uuid::Uuid::new_v4(),
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("transcript_full.jsonl");
        let line1 = serde_json::json!({
            "step_index": 0,
            "source": "USER_EXPLICIT",
            "type": "USER_INPUT",
            "status": "DONE",
            "created_at": "2026-09-06T00:00:00Z",
            "content": "<USER_REQUEST>\nReply with PONG.\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nx\n</ADDITIONAL_METADATA>",
        })
        .to_string();
        let line2 = serde_json::json!({
            "step_index": 1,
            "type": "MODEL_OUTPUT",
            "content": "PONG",
        })
        .to_string();
        std::fs::write(&path, format!("{line1}\n{line2}\n")).unwrap();

        let body = serde_json::json!({ "transcriptPath": path.to_string_lossy() })
            .to_string()
            .into_bytes();
        assert_eq!(agy_prompt_text(&body).as_deref(), Some("Reply with PONG."));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn agy_prompt_text_is_none_without_a_readable_transcript() {
        use super::agy_prompt_text;
        assert_eq!(agy_prompt_text(br#"{"transcriptPath":"/no/such/file.jsonl"}"#), None);
        assert_eq!(agy_prompt_text(br#"{}"#), None);
        assert_eq!(agy_prompt_text(b"not json"), None);
    }

    #[test]
    fn agy_tool_activity_text_reads_top_level_name_and_common_argument_keys() {
        use super::agy_tool_activity_text;
        assert_eq!(
            agy_tool_activity_text(br#"{"name":"run_terminal_cmd","command":"echo hi"}"#)
                .as_deref(),
            Some("run_terminal_cmd: echo hi"),
        );
        assert_eq!(
            agy_tool_activity_text(
                br#"{"name":"read_file","toolInput":{"path":"/a/b/c.rs"}}"#
            )
            .as_deref(),
            Some("read_file: /a/b/c.rs"),
        );
        assert_eq!(
            agy_tool_activity_text(br#"{"name":"unknown_tool"}"#).as_deref(),
            Some("unknown_tool"),
        );
        assert_eq!(agy_tool_activity_text(br#"{"name":"  "}"#), None);
        assert_eq!(agy_tool_activity_text(br#"{}"#), None);
        assert_eq!(agy_tool_activity_text(b"not json"), None);
    }

    /// agy 1.5.18 PostToolUse 실측 body(경로만 줄였다): `toolCall.{name,args}`, PascalCase 인자.
    #[test]
    fn agy_tool_activity_text_reads_tool_call_object_from_real_payloads() {
        use super::agy_tool_activity_text;
        let read = br#"{"conversationId":"c","hookEventName":"PostToolUse","error":"","stepIdx":2,
            "toolCall":{"args":{"Path":"/w/note.txt"},"id":"call_1","name":"read_file"},
            "workspacePaths":["/w"]}"#;
        assert_eq!(agy_tool_activity_text(read).as_deref(), Some("read_file: /w/note.txt"));
        let shell = br#"{"toolCall":{"args":{"CommandLine":"ls -la","WaitMsBeforeAsync":5000,
            "toolSummary":"List directory contents"},"id":"call_2","name":"run_command"}}"#;
        assert_eq!(agy_tool_activity_text(shell).as_deref(), Some("run_command: ls -la"));
        let summary_only = br#"{"toolCall":{"args":{"Foo":1,"toolSummary":"Doing a thing"},"name":"mystery"}}"#;
        assert_eq!(agy_tool_activity_text(summary_only).as_deref(), Some("mystery: Doing a thing"));
        let quoted = br#"{"toolCall":{"args":{"Path":"\"/w/a.rs\""},"name":"read_file"}}"#;
        assert_eq!(agy_tool_activity_text(quoted).as_deref(), Some("read_file: /w/a.rs"));
        assert_eq!(agy_tool_activity_text(br#"{"toolCall":{"name":"bare"}}"#).as_deref(), Some("bare"));
        assert_eq!(agy_tool_activity_text(br#"{"toolCall":{"args":{}}}"#), None);
    }

    #[test]
    fn agy_stop_message_reads_real_uppercase_reason_and_error_field() {
        use super::agy_stop_message;
        assert_eq!(
            agy_stop_message(br#"{"terminationReason":"NO_TOOL_CALL","error":"","fullyIdle":true}"#),
            "Antigravity finished a task",
        );
        assert_eq!(agy_stop_message(br#"{"terminationReason":"ERROR"}"#), "Antigravity stopped with an error");
        assert_eq!(
            agy_stop_message(br#"{"terminationReason":"NO_TOOL_CALL","error":"model capacity exhausted"}"#),
            "Antigravity stopped with an error",
        );
    }

    #[test]
    fn agy_stop_message_reports_error_termination_distinctly() {
        use super::agy_stop_message;
        assert_eq!(
            agy_stop_message(br#"{"terminationReason":"model_stop"}"#),
            "Antigravity finished a task",
        );
        assert_eq!(
            agy_stop_message(br#"{"terminationReason":"error"}"#),
            "Antigravity stopped with an error",
        );
        assert_eq!(agy_stop_message(br#"{}"#), "Antigravity finished a task");
        assert_eq!(agy_stop_message(b"not json"), "Antigravity finished a task");
    }

    // ── agy 사용량: protobuf 디코더 + sqlite 워터마크 ──────────────

    /// varint 인코더(테스트 전용) — 손으로 protobuf 바이트열을 만든다.
    fn pb_test_encode_varint(mut v: u64, out: &mut Vec<u8>) {
        loop {
            let byte = (v & 0x7f) as u8;
            v >>= 7;
            if v == 0 {
                out.push(byte);
                break;
            }
            out.push(byte | 0x80);
        }
    }

    fn pb_test_field(field: u32, wire: u8, out: &mut Vec<u8>) {
        pb_test_encode_varint(((field as u64) << 3) | wire as u64, out);
    }

    /// 실측과 같은 모양의 usage 서브메시지: 2=input, 3=output,
    /// 5=cache_read, 9=thinking. 무시해야 할 필드 6도 섞어 넣는다.
    fn pb_test_usage_submessage(input: u64, output: u64, cache_read: u64, thinking: u64) -> Vec<u8> {
        let mut usage = Vec::new();
        pb_test_field(2, 0, &mut usage);
        pb_test_encode_varint(input, &mut usage);
        pb_test_field(3, 0, &mut usage);
        pb_test_encode_varint(output, &mut usage);
        pb_test_field(5, 0, &mut usage);
        pb_test_encode_varint(cache_read, &mut usage);
        pb_test_field(6, 0, &mut usage); // 무시해야 할 필드 — 섞여도 결과에 영향 없어야 한다
        pb_test_encode_varint(999, &mut usage);
        pb_test_field(9, 0, &mut usage);
        pb_test_encode_varint(thinking, &mut usage);
        usage
    }

    /// 최상위 필드 9(length-delimited)에 usage 서브메시지를 담은 `steps.metadata` 블롭.
    fn pb_test_metadata(input: u64, output: u64, cache_read: u64, thinking: u64) -> Vec<u8> {
        let usage = pb_test_usage_submessage(input, output, cache_read, thinking);
        let mut metadata = Vec::new();
        pb_test_field(1, 0, &mut metadata); // 무관한 다른 필드도 섞는다
        pb_test_encode_varint(42, &mut metadata);
        pb_test_field(9, 2, &mut metadata);
        pb_test_encode_varint(usage.len() as u64, &mut metadata);
        metadata.extend_from_slice(&usage);
        metadata
    }

    #[test]
    fn agy_step_usage_decodes_hand_built_protobuf_bytes() {
        use super::agy_step_usage;
        // 실측값: 9.2=5571, 9.3=21, 9.5=8130, 9.9=19.
        let metadata = pb_test_metadata(5571, 21, 8130, 19);
        assert_eq!(agy_step_usage(&metadata), Some((5571, 21 + 19, 8130)));
    }

    #[test]
    fn agy_step_usage_returns_none_when_field_nine_is_absent() {
        use super::agy_step_usage;
        // 최상위 필드 9가 아예 없는 행(모델 스텝이라도 빈 응답 등) — 필드 1만 있음.
        let mut metadata = Vec::new();
        pb_test_field(1, 0, &mut metadata);
        pb_test_encode_varint(7, &mut metadata);
        assert_eq!(agy_step_usage(&metadata), None);
    }

    /// `steps(idx, step_type, metadata)` 최소 스키마의 임시 sqlite 파일을
    /// 만들어 채운다. 반환하는 `TempPath`가 스코프를 벗어나면 파일이 지워지므로
    /// 호출부가 변수에 묶어 둬야 한다.
    fn agy_test_db(rows: &[(i64, i64, Option<Vec<u8>>)]) -> tempfile::TempPath {
        let path = tempfile::NamedTempFile::new().unwrap().into_temp_path();
        let conn = rusqlite::Connection::open(&path).unwrap();
        conn.execute_batch(
            "CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, metadata BLOB)",
        )
        .unwrap();
        for (idx, step_type, metadata) in rows {
            conn.execute(
                "INSERT INTO steps (idx, step_type, metadata) VALUES (?1, ?2, ?3)",
                rusqlite::params![idx, step_type, metadata],
            )
            .unwrap();
        }
        path
    }

    /// `agy_test_db`와 같은 스키마를 **WAL 모드로, 사이드카(-wal/-shm) 없이
    /// 닫힌 상태**로 만든다 — agy가 대화를 이미 닫고 체크포인트한 실제 db와
    /// 같은 조건(실측: 순정 `SQLITE_OPEN_READ_ONLY`만으로는
    /// `SQLITE_CANTOPEN`이 난다)을 재현한다. `wal_checkpoint(TRUNCATE)`는
    /// wal 파일을 0바이트로 줄일 뿐 지우지는 않으므로, 사이드카가 아예 없는
    /// 상태를 만들려면 체크포인트 후 파일 자체를 지워야 한다(journal_mode를
    /// DELETE로 되돌리면 헤더의 journal_mode 자체가 바뀌어 재현하려는 조건과
    /// 달라지므로 쓰지 않는다).
    fn agy_test_closed_wal_db(rows: &[(i64, i64, Option<Vec<u8>>)]) -> tempfile::TempPath {
        let path = tempfile::NamedTempFile::new().unwrap().into_temp_path();
        {
            let conn = rusqlite::Connection::open(&path).unwrap();
            conn.execute_batch("PRAGMA journal_mode=WAL;").unwrap();
            conn.execute_batch(
                "CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, metadata BLOB)",
            )
            .unwrap();
            for (idx, step_type, metadata) in rows {
                conn.execute(
                    "INSERT INTO steps (idx, step_type, metadata) VALUES (?1, ?2, ?3)",
                    rusqlite::params![idx, step_type, metadata],
                )
                .unwrap();
            }
            conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);").unwrap();
            // conn이 여기서 drop(닫힘)된다 — 사이드카 삭제는 아래에서 명시적으로 한다.
        }
        let _ = std::fs::remove_file(format!("{}-wal", path.display()));
        let _ = std::fs::remove_file(format!("{}-shm", path.display()));
        path
    }

    #[test]
    fn agy_turn_usage_falls_back_to_immutable_uri_when_wal_sidecars_are_missing() {
        use super::agy_turn_usage;
        // 재현 조건 확인: 이 db는 헤더상 WAL 모드이면서 사이드카가 없다 —
        // 순정 read-only 오픈만으로는 실패하는 조건과 같다.
        let db = agy_test_closed_wal_db(&[(1, 15, Some(pb_test_metadata(100, 10, 5, 0)))]);
        assert!(!std::path::Path::new(&format!("{}-wal", db.display())).exists());
        assert!(!std::path::Path::new(&format!("{}-shm", db.display())).exists());

        let (tokens, watermark) = agy_turn_usage(std::path::Path::new(&db), None)
            .expect("immutable URI 폴백으로 읽혀야 한다");
        assert_eq!(tokens.input, Some(100));
        assert_eq!(tokens.output, Some(10));
        assert_eq!(tokens.cache_read, Some(5));
        assert_eq!(watermark, 1);
    }

    #[test]
    fn agy_db_max_idx_also_falls_back_to_immutable_uri() {
        use super::agy_db_max_idx;
        let db = agy_test_closed_wal_db(&[(1, 15, None), (9, 15, None)]);
        assert_eq!(agy_db_max_idx(std::path::Path::new(&db)), Some(9));
    }

    #[test]
    fn agy_turn_usage_sums_model_steps_past_the_watermark() {
        use super::agy_turn_usage;
        let db = agy_test_db(&[
            (1, 15, Some(pb_test_metadata(100, 10, 5, 0))),
            (2, 3, None), // step_type != 15 — 무시
            (3, 15, Some(pb_test_metadata(200, 20, 0, 5))), // thinking 5 → output 25
            (4, 15, None), // metadata 없는 모델 스텝(예: 마지막 빈 응답) — 건너뛴다
        ]);
        let (tokens, watermark) = agy_turn_usage(std::path::Path::new(&db), None).unwrap();
        assert_eq!(tokens.input, Some(300));
        assert_eq!(tokens.output, Some(10 + 25));
        assert_eq!(tokens.cache_read, Some(5));
        assert_eq!(watermark, 4); // 사용량 없는 idx=4도 스캔했으니 워터마크에 포함

        // 워터마크 이후로 새 행이 없으면 None(재합산하지 않는다).
        assert_eq!(agy_turn_usage(std::path::Path::new(&db), Some(4)), None);
    }

    #[test]
    fn agy_turn_usage_only_counts_rows_after_the_watermark() {
        use super::agy_turn_usage;
        let db = agy_test_db(&[
            (1, 15, Some(pb_test_metadata(100, 10, 5, 0))),
            (2, 15, Some(pb_test_metadata(1, 1, 1, 1))),
        ]);
        // idx=1까지는 이미 이전 턴에서 합산했다고 가정 — 이번엔 idx=2만 잡는다.
        let (tokens, watermark) = agy_turn_usage(std::path::Path::new(&db), Some(1)).unwrap();
        assert_eq!(tokens.input, Some(1));
        assert_eq!(tokens.output, Some(1 + 1));
        assert_eq!(tokens.cache_read, Some(1));
        assert_eq!(watermark, 2);
    }

    #[test]
    fn agy_turn_usage_is_none_when_db_missing() {
        use super::agy_turn_usage;
        let missing = std::path::Path::new("/no/such/agy-conversation.db");
        assert_eq!(agy_turn_usage(missing, None), None);
    }

    #[test]
    fn agy_db_max_idx_reads_current_high_watermark() {
        use super::agy_db_max_idx;
        let db = agy_test_db(&[(1, 15, None), (7, 15, None)]);
        assert_eq!(agy_db_max_idx(std::path::Path::new(&db)), Some(7));

        let empty_db = agy_test_db(&[]);
        assert_eq!(agy_db_max_idx(std::path::Path::new(&empty_db)), None);

        assert_eq!(
            agy_db_max_idx(std::path::Path::new("/no/such/agy-conversation.db")),
            None,
        );
    }

    #[test]
    fn claude_transcript_progress_message_returns_mid_turn_narration() {
        use super::claude_transcript_progress_message;
        let dir = std::env::temp_dir().join(format!(
            "agent-office-progress-test-{}",
            uuid::Uuid::new_v4(),
        ));
        std::fs::create_dir_all(&dir).unwrap();

        // 턴 중간: 진짜 프롬프트 → assistant 내레이션 → tool_result-only user.
        // 마지막 user는 도구 결과이므로 경계가 아니고, 그 앞 assistant를 실황으로 쓴다.
        let mid_turn = [
            r#"{"type":"user","message":{"role":"user","content":"작업 시작"}}"#,
            r#"{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"파일을 살펴보는 중"}]}}"#,
            r#"{"type":"user","message":{"role":"user","content":[{"type":"tool_result","content":"ok"}]}}"#,
        ];
        let path = dir.join("mid.jsonl");
        std::fs::write(&path, mid_turn.join("\n")).unwrap();
        let body = serde_json::json!({ "transcript_path": path.to_string_lossy() })
            .to_string()
            .into_bytes();
        assert_eq!(
            claude_transcript_progress_message(&body).as_deref(),
            Some("파일을 살펴보는 중"),
        );

        // 마지막 진짜 프롬프트 이후 assistant 텍스트가 없으면(직전 턴 답변만 있음) None.
        let new_turn = [
            r#"{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"이전 턴 답변"}]}}"#,
            r#"{"type":"user","message":{"role":"user","content":"다음 지시"}}"#,
        ];
        let path2 = dir.join("new-turn.jsonl");
        std::fs::write(&path2, new_turn.join("\n")).unwrap();
        let body2 = serde_json::json!({ "transcript_path": path2.to_string_lossy() })
            .to_string()
            .into_bytes();
        assert_eq!(claude_transcript_progress_message(&body2), None);

        // isSidechain assistant는 스킵하고 그 앞의 메인 assistant를 쓴다.
        let sidechain = [
            r#"{"type":"user","message":{"role":"user","content":"메인 지시"}}"#,
            r#"{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"메인 실황"}]}}"#,
            r#"{"type":"assistant","isSidechain":true,"message":{"role":"assistant","content":[{"type":"text","text":"서브 내레이션"}]}}"#,
        ];
        let path3 = dir.join("sidechain.jsonl");
        std::fs::write(&path3, sidechain.join("\n")).unwrap();
        let body3 = serde_json::json!({ "transcript_path": path3.to_string_lossy() })
            .to_string()
            .into_bytes();
        assert_eq!(
            claude_transcript_progress_message(&body3).as_deref(),
            Some("메인 실황"),
        );

        // 파일 부재/필드 부재/비JSON → None.
        let missing = serde_json::json!({ "transcript_path": dir.join("nope.jsonl").to_string_lossy() })
            .to_string()
            .into_bytes();
        assert_eq!(claude_transcript_progress_message(&missing), None);
        assert_eq!(claude_transcript_progress_message(br#"{}"#), None);
        assert_eq!(claude_transcript_progress_message(b"not json"), None);

        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn claude_transcript_usage_sums_one_turn_and_deduplicates_split_lines() {
        use super::claude_transcript_usage;
        let dir = std::env::temp_dir().join(format!(
            "agent-office-usage-test-{}",
            uuid::Uuid::new_v4(),
        ));
        std::fs::create_dir_all(&dir).unwrap();

        // 직전 턴(경계 밖) → 사용자 프롬프트 → 이번 턴 응답들.
        // msg-2 는 thinking/tool_use 로 쪼개져 usage 가 두 줄에 복제돼 있다(1회만 세야 한다).
        let usage = |input, out, read, write| {
            format!(
                r#""usage":{{"input_tokens":{input},"output_tokens":{out},"cache_read_input_tokens":{read},"cache_creation_input_tokens":{write}}}"#
            )
        };
        let lines = [
            format!(
                r#"{{"type":"assistant","message":{{"id":"msg-old","model":"claude-opus-5","content":[{{"type":"text","text":"직전 턴"}}],{}}}}}"#,
                usage(9_999, 9_999, 9_999, 9_999)
            ),
            r#"{"type":"user","message":{"role":"user","content":"이번 턴 지시"}}"#.into(),
            format!(
                r#"{{"type":"assistant","message":{{"id":"msg-1","model":"claude-opus-5","content":[{{"type":"text","text":"첫 응답"}}],{}}}}}"#,
                usage(10, 100, 1_000, 50)
            ),
            // 도구 결과 user 줄은 턴 경계가 아니다(스캔 계속).
            r#"{"type":"user","message":{"role":"user","content":[{"type":"tool_result","content":"ok"}]}}"#.into(),
            format!(
                r#"{{"type":"assistant","message":{{"id":"msg-2","model":"claude-opus-5","content":[{{"type":"thinking"}}],{}}}}}"#,
                usage(20, 200, 2_000, 60)
            ),
            format!(
                r#"{{"type":"assistant","message":{{"id":"msg-2","model":"claude-opus-5","content":[{{"type":"tool_use"}}],{}}}}}"#,
                usage(20, 200, 2_000, 60)
            ),
            // 서브에이전트 줄: 사용량은 합산하되 프롬프트 줄은 경계로 보지 않는다.
            r#"{"type":"user","isSidechain":true,"message":{"role":"user","content":"서브 지시"}}"#.into(),
            format!(
                r#"{{"type":"assistant","isSidechain":true,"message":{{"id":"msg-sub","model":"claude-haiku-4-5","content":[{{"type":"text","text":"서브 응답"}}],{}}}}}"#,
                usage(5, 50, 500, 5)
            ),
        ];
        let path = dir.join("transcript.jsonl");
        std::fs::write(&path, lines.join("\n")).unwrap();
        let body = serde_json::json!({ "transcript_path": path.to_string_lossy() })
            .to_string()
            .into_bytes();

        let (tokens, newest_id) = claude_transcript_usage(&body, None).unwrap();
        assert_eq!(tokens.input, Some(10 + 20 + 5));
        assert_eq!(tokens.output, Some(100 + 200 + 50));
        assert_eq!(tokens.cache_read, Some(1_000 + 2_000 + 500));
        assert_eq!(tokens.cache_write, Some(50 + 60 + 5));
        // 대표 모델은 가장 최근 **메인 세션** 응답의 모델(서브에이전트 모델 아님).
        assert_eq!(tokens.model.as_deref(), Some("claude-opus-5"));
        // 워터마크 후보 = 뒤에서부터 처음 만난(=가장 최근) message.id.
        assert_eq!(newest_id.as_deref(), Some("msg-sub"));

        // 워터마크가 msg-1이면 msg-1과 그 이전(직전 턴 msg-old 포함)은 스캔에서
        // 제외되고, msg-2/msg-sub 몫만 합산된다.
        let (tokens, newest_id) = claude_transcript_usage(&body, Some("msg-1")).unwrap();
        assert_eq!(tokens.input, Some(20 + 5));
        assert_eq!(tokens.output, Some(200 + 50));
        assert_eq!(newest_id.as_deref(), Some("msg-sub"));

        // 워터마크가 이번 스캔에서 가장 최근 id(msg-sub)와 같으면 합산할 게
        // 없어 합계가 전부 0 → non_empty()가 걸러내 None.
        assert_eq!(claude_transcript_usage(&body, Some("msg-sub")), None);

        // 사용량 라인이 하나도 없으면(프롬프트만 있는 파일) None.
        let empty = dir.join("empty-turn.jsonl");
        std::fs::write(
            &empty,
            r#"{"type":"user","message":{"role":"user","content":"방금 보낸 지시"}}"#,
        )
        .unwrap();
        let empty_body = serde_json::json!({ "transcript_path": empty.to_string_lossy() })
            .to_string()
            .into_bytes();
        assert_eq!(claude_transcript_usage(&empty_body, None), None);

        // 파일 부재/필드 부재/비JSON → None 폴백.
        let missing =
            serde_json::json!({ "transcript_path": dir.join("nope.jsonl").to_string_lossy() })
                .to_string()
                .into_bytes();
        assert_eq!(claude_transcript_usage(&missing, None), None);
        assert_eq!(claude_transcript_usage(br#"{}"#, None), None);
        assert_eq!(claude_transcript_usage(b"not json", None), None);

        let _ = std::fs::remove_dir_all(dir);
    }

    /// 필수 1 회귀 테스트: 서브에이전트가 Stop 이후에도 사이드체인 줄을 계속
    /// append하고, 그 완료가 `task-notification`을 새 user 프롬프트로 주입하는
    /// 경로에서 워터마크가 프롬프트 경계보다 우선해야 사이드체인 몫이 안 새어
    /// 나간다. 워터마크 뒤에 사이드체인 줄 → user 프롬프트 주입 줄 → 새 메인
    /// 응답 순서로 쌓는다.
    #[test]
    fn watermark_scan_reaches_past_a_prompt_boundary_to_collect_trailing_sidechain_usage() {
        use super::claude_transcript_usage;
        let dir = std::env::temp_dir().join(format!(
            "agent-office-usage-watermark-test-{}",
            uuid::Uuid::new_v4(),
        ));
        std::fs::create_dir_all(&dir).unwrap();

        let usage = |input, out, read, write| {
            format!(
                r#""usage":{{"input_tokens":{input},"output_tokens":{out},"cache_read_input_tokens":{read},"cache_creation_input_tokens":{write}}}"#
            )
        };
        let lines = [
            // 직전 Stop이 이미 합산한 지점(워터마크) — 다시 세면 안 된다.
            format!(
                r#"{{"type":"assistant","message":{{"id":"msg-wm","model":"claude-opus-5","content":[{{"type":"text","text":"워터마크 응답"}}],{}}}}}"#,
                usage(1, 1, 1, 1)
            ),
            // 백그라운드 서브에이전트가 Stop#1 이후에도 계속 append한 사이드체인.
            r#"{"type":"user","isSidechain":true,"message":{"role":"user","content":"서브 지시"}}"#.into(),
            format!(
                r#"{{"type":"assistant","isSidechain":true,"message":{{"id":"msg-sub","model":"claude-haiku-4-5","content":[{{"type":"text","text":"서브 응답"}}],{}}}}}"#,
                usage(5, 50, 500, 5)
            ),
            // 서브 완료 후 claude가 task-notification을 새 user 프롬프트로 주입.
            r#"{"type":"user","message":{"role":"user","content":"[task-notification] 서브 완료"}}"#.into(),
            // Stop#2 직전 새 메인 응답.
            format!(
                r#"{{"type":"assistant","message":{{"id":"msg-new","model":"claude-opus-5","content":[{{"type":"text","text":"새 응답"}}],{}}}}}"#,
                usage(10, 100, 1_000, 50)
            ),
        ];
        let path = dir.join("transcript.jsonl");
        std::fs::write(&path, lines.join("\n")).unwrap();
        let body = serde_json::json!({ "transcript_path": path.to_string_lossy() })
            .to_string()
            .into_bytes();

        let (tokens, newest_id) = claude_transcript_usage(&body, Some("msg-wm")).unwrap();
        // 사이드체인(msg-sub) 몫과 메인(msg-new) 몫이 프롬프트 경계를 넘어 모두 합산된다.
        assert_eq!(tokens.input, Some(5 + 10));
        assert_eq!(tokens.output, Some(50 + 100));
        assert_eq!(tokens.cache_read, Some(500 + 1_000));
        assert_eq!(tokens.cache_write, Some(5 + 50));
        assert_eq!(newest_id.as_deref(), Some("msg-new"));

        let _ = std::fs::remove_dir_all(dir);
    }

    /// 필수 1 회귀 테스트: 워터마크 id가 2MB 꼬리 안에 없으면(꼬리 밖으로
    /// 밀려남) 무제한 과대 집계 대신 프롬프트 경계 스냅샷으로 강등한다 —
    /// 그 앞(더 과거) 구간의 사용량은 섞이지 않는다. 결과가 워터마크 없이
    /// 프롬프트 경계에서 멈춘 스캔과 같아야 한다.
    #[test]
    fn watermark_not_found_in_tail_demotes_to_the_prompt_boundary_snapshot() {
        use super::claude_transcript_usage;
        let dir = std::env::temp_dir().join(format!(
            "agent-office-usage-watermark-demote-test-{}",
            uuid::Uuid::new_v4(),
        ));
        std::fs::create_dir_all(&dir).unwrap();

        let usage = |input, out, read, write| {
            format!(
                r#""usage":{{"input_tokens":{input},"output_tokens":{out},"cache_read_input_tokens":{read},"cache_creation_input_tokens":{write}}}"#
            )
        };
        let lines = [
            // 프롬프트 경계보다 앞(더 과거) 구간 — 섞이면 안 된다.
            format!(
                r#"{{"type":"assistant","message":{{"id":"msg-old","model":"claude-opus-5","content":[{{"type":"text","text":"직전 턴"}}],{}}}}}"#,
                usage(999, 999, 999, 999)
            ),
            r#"{"type":"user","message":{"role":"user","content":"이번 턴 지시"}}"#.into(),
            format!(
                r#"{{"type":"assistant","message":{{"id":"msg-new","model":"claude-opus-5","content":[{{"type":"text","text":"응답"}}],{}}}}}"#,
                usage(10, 100, 1_000, 50)
            ),
            format!(
                r#"{{"type":"assistant","isSidechain":true,"message":{{"id":"msg-sub","model":"claude-haiku-4-5","content":[{{"type":"text","text":"서브 응답"}}],{}}}}}"#,
                usage(5, 50, 500, 5)
            ),
        ];
        let path = dir.join("transcript.jsonl");
        std::fs::write(&path, lines.join("\n")).unwrap();
        let body = serde_json::json!({ "transcript_path": path.to_string_lossy() })
            .to_string()
            .into_bytes();

        let (no_watermark, _) = claude_transcript_usage(&body, None).unwrap();
        let (demoted, newest_id) =
            claude_transcript_usage(&body, Some("msg-does-not-exist")).unwrap();

        // 워터마크를 못 찾았을 때의 결과는 워터마크 없이 프롬프트 경계에서
        // 멈춘 스캔과 정확히 같다 — 그 앞 msg-old의 999는 안 섞인다.
        assert_eq!(demoted.input, no_watermark.input);
        assert_eq!(demoted.output, no_watermark.output);
        assert_eq!(demoted.cache_read, no_watermark.cache_read);
        assert_eq!(demoted.cache_write, no_watermark.cache_write);
        assert_eq!(demoted.input, Some(10 + 5));
        assert_eq!(demoted.output, Some(100 + 50));
        // newest_id는 스냅샷/폴백과 무관하게 "뒤에서부터 처음 만난 것" 그대로.
        assert_eq!(newest_id.as_deref(), Some("msg-sub"));

        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn observer_contract_constructors_preserve_exact_values() {
        assert_eq!(ObserverProvider::Claude.as_str(), "claude");
        assert_eq!(ObserverProvider::Codex.as_str(), "codex");
        assert_eq!(
            ObserverProvider::parse("claude"),
            Some(ObserverProvider::Claude)
        );
        assert_eq!(
            ObserverProvider::parse("codex"),
            Some(ObserverProvider::Codex)
        );
        assert_eq!(ObserverProvider::parse("other"), None);

        let codex_wrapper = wrapper("codex");
        assert_eq!(codex_wrapper.command, "codex");
        assert!(codex_wrapper.prefix_args.is_empty());
        assert!(codex_wrapper.skip_if_present.is_empty());

        let context = ObserverSessionContext::new("s1", "http://127.0.0.1/hook");
        assert_eq!(context.session_id, "s1");
        assert_eq!(context.hook_url, "http://127.0.0.1/hook");

        let mut merged = AdapterSessionPlan {
            env: vec![("FIRST".into(), "1".into())],
            wrappers: vec![wrapper("claude")],
            cleanup_paths: vec!["first.json".into()],
        };
        merged.merge(AdapterSessionPlan {
            env: vec![("SECOND".into(), "2".into())],
            wrappers: vec![wrapper("codex")],
            cleanup_paths: vec!["second.json".into()],
        });
        assert_eq!(merged.env[1], ("SECOND".into(), "2".into()));
        assert_eq!(merged.wrappers[1].command, "codex");
        assert_eq!(
            merged.cleanup_paths[1],
            std::path::PathBuf::from("second.json")
        );
    }
}
