//! src-tauri/src/types.rs
//!
//! Serde mirror of `src/shared/types.ts` (the source of truth). Field-mapping
//! rules: structs use `#[serde(rename_all = "camelCase")]`, enums use
//! `#[serde(rename_all = "lowercase")]`, and `Option<T>` fields use
//! `skip_serializing_if = "Option::is_none"` to mirror `T | undefined`.

use serde::{Deserialize, Serialize};

pub type AgentId = String;
pub type SessionId = String;

/// 실행 레시피의 출처. 파일 소유자를 UI가 구분해 보이게 하는 wire 값이다.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RunRecipeSource { Agent, User }

/// 팔레트에 보내는 실행 레시피. TS `RunRecipe` 미러.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunRecipe {
    pub id: String,
    pub label: String,
    pub command: String,
    #[serde(skip_serializing_if = "Option::is_none", default)] pub cwd: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none", default)] pub long_running: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none", default)] pub note: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none", default)] pub created_at: Option<String>,
    pub source: RunRecipeSource,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RunRecipeUserInput { pub id: String, pub label: String, pub command: String, pub created_at: String }

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RunRecipesAgentState { Missing, Ready, Invalid }

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunRecipesReadResult {
    pub root: String, pub agent_file_path: String, pub agent_state: RunRecipesAgentState,
    #[serde(skip_serializing_if = "Option::is_none")] pub agent_error: Option<String>,
    pub agent_recipes: Vec<RunRecipe>, pub user_recipes: Vec<RunRecipe>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunRecipeProbeTarget { pub root: String, pub agent_file_path: String }

/// PTY와 분리해 실행하는 레시피 프로세스의 IPC 입력. command는 셸 문자열
/// 계약을 그대로 유지하고, cwd는 root 아래 상대 경로만 허용한다.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RunRecipeStartInput {
    pub agent_id: String, pub recipe_id: String, pub label: String, pub command: String,
    pub root: String,
    #[serde(skip_serializing_if = "Option::is_none", default)] pub cwd: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none", default)] pub shell: Option<String>,
}

/// 현재 살아 있는 전용 실행 프로세스의 UI 표시용 메타데이터.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunRecipeProcess {
    pub agent_id: String, pub recipe_id: String, pub label: String,
    pub command: String, pub started_at: u64,
}

/// 세션 라이프사이클 상태. TS SessionState('starting'|'running'|'exited'|'disposed')와 동일.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SessionState {
    Starting,
    Running,
    Exited,
    Disposed,
}

/// 세션 종료 사유. Exited/Disposed 전이 시 동반.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionExitInfo {
    pub session_id: SessionId,
    /// portable-pty ExitStatus.exit_code()를 i32로.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exit_code: Option<i32>,
    /// portable-pty는 크로스플랫폼 ExitStatus에서 시그널을 분리 노출하지 않는다 → 항상 None.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub signal: Option<i32>,
    /// true=앱이 의도적으로 kill(dispose/quit), false=예기치 않은 종료.
    pub intentional: bool,
}

/// 세션 상태 전이 브로드캐스트. 이벤트 "session-state".
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionStateEvent {
    pub session_id: SessionId,
    pub agent_id: AgentId,
    pub state: SessionState,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exit: Option<SessionExitInfo>,
    pub at: u64,
    /// 외부(논리) 세션인가 -- 앱 밖 터미널에 붙은 세션은 PTY가 없어 프런트가
    /// 터미널 대신 placeholder를 그린다. PTY 세션은 None이라 직렬화에서 통째로
    /// 빠진다(기존 계약 무변경, additive).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub external: Option<bool>,
    /// 이번 세션의 시작 폴더(PTY 세션만). 캐릭터와 저장소는 분리되어 있어 프런트는 이것으로 이름표·묶음을 정한다.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
    /// 시작 폴더의 저장소 key(등록부 → git). 홈·저장소 아님이면 없다.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repo_key: Option<String>,
    /// 시작 폴더가 홈이면 true(이름표에 프로젝트 이름을 보이지 않는다).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub home: Option<bool>,
    /// "터미널 유지하고 종료"를 골라도 앱과 함께 끝나는 세션이면 true. Windows에서 세션 호스트를
    /// 못 띄워 앱 프로세스 안에서 연 터미널이 그렇다. 유지되는 세션은 None이라 직렬화에서 빠진다.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub not_kept_on_exit: Option<bool>,
}

/// 한 턴이 소비한 토큰 사용량. TS `SessionModelTokens`와 동일(camelCase).
///
/// 턴 종료(Stop) 시 CLI 전사/rollout에서 뽑아 실어 보내고, 시계열 레코드의
/// `tokens` 필드로 남는다. 모든 항목이 옵션이다 — 제공자마다 주는 항목이
/// 다르고 추출 실패 항목은 조용히 생략한다(값이 하나도 없으면 아예 싣지
/// 않는다). `input`은 **캐시를 제외한** 순수 입력 토큰이다(Claude
/// `input_tokens`, Codex `input_tokens - cached_input_tokens - cache_write_input_tokens`) — 셋을 더해야
/// 그 턴의 전체 입력이 되므로 비용 환산에서 이중 계산이 나지 않는다.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionModelTokens {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub input: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub output: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cache_read: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cache_write: Option<u64>,
    /// 그 턴의 대표 모델 ID(예: "claude-opus-5", "gpt-5.4"). 비용 환산 키.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    /// CLI가 계산한 추정 비용(10⁻⁹ USD 단위), 없으면 앱의 요율표로 환산.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub estimated_cost_nano_usd: Option<u64>,
}

/// 컨텍스트는 누적 사용량과 달리 최신 관측치만 쓰며 압축 등으로 줄어들 수 있다.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionContextUsage {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tokens: Option<u64>,
    pub window: u64,
}

/// 표시용 전체 토큰과 비용 계산용 모델별 구성. by_model 부재는 과거 계약이다.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionEventTokens {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub input: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub output: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cache_read: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cache_write: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    /// 동일 구간의 모든 모델별 구성. 전체 토큰에 다시 더하지 않는다.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub by_model: Option<Vec<SessionModelTokens>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context: Option<SessionContextUsage>,
}

impl From<&SessionEventTokens> for SessionModelTokens {
    fn from(tokens: &SessionEventTokens) -> Self {
        Self {
            input: tokens.input,
            output: tokens.output,
            cache_read: tokens.cache_read,
            cache_write: tokens.cache_write,
            model: tokens.model.clone(),
            estimated_cost_nano_usd: None,
        }
    }
}

impl SessionEventTokens {
    /// 유효한 값이 하나도 없으면(전부 None 또는 카운트가 전부 0) None으로
    /// 접는다. 호출부가 "빈 tokens 객체"를 시계열에 남기지 않게 하는 관문.
    pub fn non_empty(self) -> Option<Self> {
        let counted = [self.input, self.output, self.cache_read, self.cache_write]
            .into_iter()
            .flatten()
            .any(|v| v > 0)
            || self.by_model.iter().flatten().any(|part| {
                [part.input, part.output, part.cache_read, part.cache_write]
                    .into_iter().flatten().any(|v| v > 0)
                    || part.estimated_cost_nano_usd.unwrap_or(0) > 0
            });
        counted.then_some(self)
    }

    /// 여러 원천의 사용량을 더한다(메인 전사 + 서브에이전트 전사, 메인
    /// rollout + 서브스레드 rollout). 항목은 한쪽만 있으면 그 값이 되고 둘 다
    /// 없으면 None을 유지한다 — "측정 안 됨"과 "0"을 뭉개지 않기 위해서다.
    /// `model`은 `self`(대개 메인 세션) 쪽을 우선한다: 서브에이전트는 다른
    /// 모델을 쓸 수 있어 대표로 삼지 않는다.
    pub fn merged(self, other: Self) -> Self {
        fn add(a: Option<u64>, b: Option<u64>) -> Option<u64> {
            match (a, b) {
                (None, None) => None,
                _ => Some(a.unwrap_or(0).saturating_add(b.unwrap_or(0))),
            }
        }
        let by_model = if self.by_model.is_some() || other.by_model.is_some() {
            let mut parts = self
                .by_model
                .clone()
                .filter(|parts| !parts.is_empty())
                .unwrap_or_else(|| self.clone().non_empty()
                    .map(|tokens| vec![SessionModelTokens::from(&tokens)]).unwrap_or_default());
            parts.extend(
                other
                    .by_model
                    .clone()
                    .filter(|parts| !parts.is_empty())
                    .unwrap_or_else(|| other.clone().non_empty()
                        .map(|tokens| vec![SessionModelTokens::from(&tokens)]).unwrap_or_default()),
            );
            Some(parts)
        } else {
            None
        };
        Self {
            input: add(self.input, other.input),
            output: add(self.output, other.output),
            cache_read: add(self.cache_read, other.cache_read),
            cache_write: add(self.cache_write, other.cache_write),
            model: self.model.or(other.model),
            by_model,
            context: self.context.or(other.context),
        }
    }
}

/// 알림 출처. TS NotificationSource와 동일.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum NotificationSource {
    Hook,
    Stop,
    Bell,
}

impl NotificationSource {
    /// dedupKey 계산용 안정 문자열.
    pub fn as_key(self) -> &'static str {
        match self {
            NotificationSource::Hook => "hook",
            NotificationSource::Stop => "stop",
            NotificationSource::Bell => "bell",
        }
    }
}

/// 정규화된 알림 이벤트. hook POST/BEL 모두 이 형태로 수렴. 이벤트 "notification-new".
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationEvent {
    pub id: String, // uuid v4, NotificationHub가 발급 (렌더러 재발급 금지)
    pub session_id: SessionId,
    pub agent_id: AgentId,
    pub source: NotificationSource,
    pub message: String,
    pub dedup_key: String,
    pub at: u64,
}

/// 한 턴의 토큰 사용량. 알림과 **독립된** 이벤트 "turn-usage". 억제된 Stop
/// (백그라운드 서브에이전트가 남아 `NotificationHub`가 알림을 삼킨 경우)에서도
/// 이 이벤트만은 반드시 나간다 -- 알림 방출에 업혀 있던 예전 계측은 그 턴의
/// 토큰이 영구 유실되는 원인이었다.
/// `tokens`가 Option이 아닌 이유: 값이 있을 때만 방출한다는 계약을 타입으로
/// 못박는다 -- 호출부가 빈 사용량으로 이벤트를 만들 일이 아예 없다.
///
/// `partial`: 이 사용량이 턴이 끝나기 **전**의 중간 관측인지(true, claude
/// 어댑터의 PostToolUse 스로틀 통과 시) 턴이 실제로 끝난 시점의 것인지(false,
/// Stop)를 구분한다. 워터마크 델타 추출이라 이중 계산은 없지만
/// (같은 구간을 두 번 세지 않는다), "턴이 몇 번 있었는지" 세는 소비자
/// (`sessionCost.addTurn`)는 partial인 방출로 턴 수를 올리면 안 된다 — 한
/// 턴 안에서 도구를 여러 번 부르면 그만큼 partial 이벤트가 여러 번 나가기
/// 때문이다.
///
/// `subagents_running`: Stop(partial=false)이 왔지만 백그라운드 서브에이전트가 아직 돈다. 턴 경계일
/// 뿐 완료가 아니다 — 서브가 끝나면 CLI가 결과를 새 프롬프트로 넣어 턴을 다시 연다. 이 사용량도 그
/// 턴의 몫이라 비용은 세되, 턴 종료로 보면 안 된다(완료 알림도 이때는 나가지 않는다).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnUsageEvent {
    pub agent_id: AgentId,
    pub session_id: SessionId,
    pub at: u64,
    pub tokens: SessionEventTokens,
    pub partial: bool,
    pub subagents_running: bool,
}

impl TurnUsageEvent {
    /// 턴이 정말 끝났다는 신호인가(중간 관측도, 서브에이전트가 남은 경계도 아니다).
    pub fn ends_turn(&self) -> bool {
        !self.partial && !self.subagents_running
    }
}

/// activity 신호 종류. TS ActivityKind와 동일.
/// prompt = UserPromptSubmit(턴 시작), tool = PostToolUse(하트비트).
/// sub-start = PreToolUse:Task(서브에이전트 소환), sub-stop = SubagentStop(종료),
/// sub-count = 현재 실행 중 서브에이전트 절대 수.
/// resume = 완료 알림 이후 출력이 계속 쏟아져 "아직 작업중"으로 복귀시키는 신호
/// (NotificationHub의 출력 휴리스틱이 방출, 이슈 #39). 세 sub-* 는 카운트 기반
/// 미니 캐릭터 전용이라 시간 추적/시계열엔 기록하지 않지만, resume 은 렌더러의
/// 턴 상태를 working 으로 되돌리는 신호로 쓰인다(tool 과 동일하게 취급).
/// idle = 열린 턴을 **알림 없이** 정산하는 신호(kbm #2f9, 셸 포그라운드 명령
/// 종료). 완료 알림(NotificationSource::Stop)은 에이전트 턴에만 어울리므로,
/// 셸 명령마다 알림이 쌓이지 않도록 정산만 하는 갈래를 따로 둔다.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ActivityKind {
    Prompt,
    Tool,
    #[serde(rename = "sub-start")]
    SubStart,
    #[serde(rename = "sub-stop")]
    SubStop,
    #[serde(rename = "sub-count")]
    SubCount,
    Resume,
    Idle,
}

/// 세션 시간 추적용 활동 이벤트. NotificationHub의 dedup/큐를 우회해
/// "activity-event"로 렌더러 직행. TS ActivityEvent와 1:1.
/// at은 백엔드 now_ms() epoch ms — 렌더러 정산의 유일한 시계.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityEvent {
    pub agent_id: AgentId,
    pub session_id: SessionId,
    pub kind: ActivityKind,
    pub at: u64,
    /// kind=Prompt일 때 사용자 프롬프트 원문(최대 2,000자, chars 기준 절단),
    /// kind=Tool일 때 도구 요약("Bash: npm test" 등, 최대 60자). 부재 시 None —
    /// None이면 wire에서 필드 생략.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    /// kind=Tool일 때 턴 중간 assistant 내레이션(claude transcript 꼬리, 스로틀
    /// 적용). 그 외 kind/codex/부재는 None — None이면 wire에서 필드 생략.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub assistant_text: Option<String>,
    /// kind=Prompt일 때 훅 body top-level cwd(세션 실제 작업 디렉터리, 라벨
    /// 프로젝트명 표시용, 이슈 #44 작업 D). 그 외 kind/부재는 None — None이면 wire에서 필드 생략.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
    /// kind=SubCount일 때 현재 실행 중 서브에이전트 절대 수.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub count: Option<u32>,
}

/// 완료된 턴 1건의 시계열 기록. TS `SessionTurnRecord` 미러.
/// 모든 시각은 백엔드 epoch ms. append-only 로그(session-times.jsonl)의 한 줄.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionTurnRecord {
    pub agent_id: AgentId,
    pub started_at: u64,
    pub ended_at: u64,
    pub total_ms: u64,
    pub worked_ms: u64,
    pub waited_ms: u64,
}

/// 세션 로그 파일 하나의 요약 정보.
/// 목록 UI가 쓰는 메타데이터 -- 본문은 담지 않는다(파일이 수십 MB일 수 있다).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionLogItem {
    /// 로그 파일 절대 경로. 후속 동작(열기·학습자료)의 키다.
    pub path: String,
    /// 헤더에 기록된 sessionId. 헤더가 없으면 빈 문자열.
    pub session_id: String,
    /// 세션 시작 시각(epoch ms). 헤더 우선, 없으면 파일 생성 시각.
    pub started_at: u64,
    /// 마지막 기록 시각(epoch ms) -- 목록에서 지속 시간을 보여주는 데 쓴다.
    pub modified_at: u64,
    pub bytes: u64,
    /// 세션의 시작 작업 폴더(헤더). 없으면 빈 문자열.
    pub cwd: String,
}

/// `list_session_logs`의 한 페이지.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionLogPage {
    /// 페이징 전 전체 개수(페이지 표시용).
    pub total: usize,
    pub items: Vec<SessionLogItem>,
}

/// `generate_study_material`의 결과. `dir`/`fileName`을 그대로
/// 마크다운 뷰어(`markdown_read_file`)에 넘기면 인앱 미리보기가 열린다.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudyMaterialResult {
    pub path: String,
    pub dir: String,
    pub file_name: String,
}

/// 캐릭터 일기 한 편(#56). 성격 프롬프트 문체로 쓴 작업 로그 겸 일기.
/// per-agent append-only 로그(`diaries/<agentId>.jsonl`)의 한 줄. TS `DiaryEntry` 미러.
/// agentId는 파일명이 담으므로 레코드엔 넣지 않는다.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiaryEntry {
    /// 작성 시각(백엔드 epoch ms).
    pub at: u64,
    /// 이 일기가 다룬 세션의 sessionId(재시작 경계 추적용).
    pub session_id: String,
    /// 일기 본문(LLM 생성, 성격 문체 반영).
    pub body: String,
}

/// 캐릭터 일기(#60)의 원천 데이터 한 조각 — 렌더러 작업 로그 버퍼(`workLog.ts`)의
/// `WorkLogItem`을 미러한다. 일기화 전까지 디스크에 스냅샷 보존되며
/// (`worklogs/<agentId>.json`), 일기 생성 성공 시 렌더러가 소진한다.
/// `kind`는 렌더러 유니온("prompt" | "tool" | "narration")이지만 백엔드는
/// 저장·복원만 하므로 String으로 둔다(불투명 통과).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkLogItem {
    /// 캡처 시각(epoch ms).
    pub at: u64,
    /// 이 항목이 속한 세션(재시작 경계 추적용).
    pub session_id: String,
    /// 항목 종류("prompt" | "tool" | "narration") — 백엔드는 불투명 문자열로 통과.
    pub kind: String,
    /// 항목 본문(프롬프트 원문·도구 요약·내레이션 꼬리).
    pub text: String,
    /// prompt 항목일 때의 LLM 목표(goal). 없으면 생략.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub goal: Option<String>,
}

/// 에이전트별 포스트잇 메모(#79)의 장(sheet) 한 장. 디스크 원본은
/// `memos/<agentId>/<sheetId>.txt`(Obsidian식 frontmatter + plain text)이고,
/// 이 구조체는 그 파싱 결과다. TS `MemoSheet` 미러. agentId는 폴더명이 담으므로
/// 레코드엔 넣지 않는다. 시각은 로컬 오프셋 포함 RFC3339 문자열 — 사람이
/// 파일을 직접 열어 읽는 헤더이므로 epoch ms가 아니다.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoSheet {
    /// 생성 시각 기반 식별자(사전순 = 시간순). 파일명에서 확장자를 뗀 것.
    pub sheet_id: String,
    /// 장이 만들어진 시각(RFC3339, 로컬 오프셋).
    pub created: String,
    /// 마지막 본문 저장 시각(RFC3339, 로컬 오프셋).
    pub updated: String,
    /// 넘겨진(아카이브된) 시각. **없으면 이 장이 현재 장**이라는 뜻이다.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub archived: Option<String>,
    /// 본문(plain text, 마크다운 렌더링 없음).
    pub content: String,
}

/// 아카이브 목록 한 항목 — 본문을 뺀 메타만. TS `MemoSheetMeta` 미러.
/// `archived`가 필수인 점이 `MemoSheet`와 다르다(아카이브된 장만 담기므로).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoSheetMeta {
    pub sheet_id: String,
    pub created: String,
    pub updated: String,
    pub archived: String,
}

/// 이 달의 우수사원 시상 파일 전체. TS `AwardsFile` 미러. 디스크 원본은
/// `awards/awards.json` 단일 문서(temp+rename 원자적 쓰기)다.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AwardsFile {
    /// 스키마 버전(현재 1). 미래 값이면 로드를 거부하고 파일을 보존한다.
    pub version: u32,
    /// month 오름차순.
    pub awards: Vec<AwardRecord>,
}

/// 한 달치 시상 레코드. `month`가 파일 내 유일 키다. TS `AwardRecord` 미러.
/// 캐릭터가 삭제되거나 이름·초상이 바뀌어도 과거 시상 화면이 온전해야 하므로
/// 표시에 필요한 값을 전부 자기 안에 스냅샷한다.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AwardRecord {
    /// 로컬 기준 "YYYY-MM". 초상 스냅샷 파일명에도 쓰이므로 백엔드가 형식을 검증한다.
    pub month: String,
    /// 확정 시각(epoch ms).
    pub decided_at: u64,
    /// 이 레코드를 만든 선정 규칙 버전.
    pub rules_version: u32,
    /// 수상자. 자격 후보가 없던 달은 null(그래도 레코드는 남겨 재계산을 막는다).
    /// 키 자체는 항상 나간다 — TS가 `AwardWinner | null`(옵셔널 아님)로 받는다.
    pub winner: Option<AwardWinner>,
    /// 확정 시점 상위 5인 스냅샷(수상자 포함, 순위순).
    pub leaderboard: Vec<AwardStanding>,
    /// 수상 소감. 재생성하면 append하고 이전 소감은 보존한다. 마지막 원소가 대표 소감.
    pub speeches: Vec<AwardSpeech>,
}

/// 수상자 스냅샷. TS `AwardWinner` 미러.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AwardWinner {
    pub agent_id: String,
    /// 확정 시점 이름(개명·삭제에 영향받지 않게 스냅샷).
    pub name: String,
    /// 확정 시점 역할.
    pub role: String,
    /// 확정 시점 아키타입(있으면).
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub archetype: Option<String>,
    /// `awards/portraits/<month>.png` 스냅샷이 존재하는지.
    pub has_portrait: bool,
    pub stats: AwardStats,
}

/// 수상 근거가 된 그 달 통계 스냅샷. TS `AwardStats` 미러.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AwardStats {
    pub worked_ms: u64,
    pub turns: u64,
    pub tool_events: u64,
    pub active_days: u64,
    pub tokens_in: u64,
    pub tokens_out: u64,
    /// 비용은 소수라 유일하게 f64다(그래서 이 계열 타입은 `Eq`를 못 단다).
    pub cost_usd: f64,
}

/// 순위표 한 행 스냅샷. TS `AwardStanding` 미러.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AwardStanding {
    pub agent_id: String,
    /// 확정 시점 이름.
    pub name: String,
    pub worked_ms: u64,
    pub turns: u64,
    pub active_days: u64,
    /// 순위에서 빠진 봇 주입 턴의 작업시간(ms). 0이면 생략하고, 규칙 v1
    /// 레코드에는 아예 없다(옵션 추가라 파일 version은 1을 유지한다).
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub bot_worked_ms: Option<u64>,
}

/// 생성된 수상 소감 한 편. TS `AwardSpeech` 미러.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AwardSpeech {
    /// 생성 시각(epoch ms).
    pub at: u64,
    /// 생성에 쓴 요약 provider(claude/codex/gemini/openrouter/...).
    pub provider: String,
    /// 소감 본문(1인칭, 캐릭터 말투).
    pub text: String,
}

/// renderer→backend 세션 생성 옵션. 프런트 AgentOfficeApi.createSession(agentId, opts?).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateSessionRequest {
    pub agent_id: AgentId,
    pub cols: Option<u16>,
    pub rows: Option<u16>,
    pub cwd: Option<String>,
    /// 프로필의 셸 선택 id("powershell" | "pwsh" | "git-bash" | "wsl").
    /// None이면 자동 선택(`session::shells::resolve_observed`가 pwsh > powershell
    /// 순으로 고른다). Windows 전용 기능 -- 다른 플랫폼에서는 무시된다.
    pub shell: Option<String>,
    /// 세션이 Running으로 전이한 뒤 셸 stdin에 `{command}\n`으로 주입할 시작 명령어.
    /// None/공백이면 미주입. 셸 문법(bat/sh/pwsh 등)은 사용자가 선택 셸에 맞게 작성.
    pub startup_command: Option<String>,
    /// Claude Code에 `--append-system-prompt`로 전달할 캐릭터 성격 프롬프트.
    pub personality_prompt: Option<String>,
    /// 동결 API opts에는 없음 → 프런트 어댑터는 항상 미지정(=false). 기본 false:
    /// 세션은 자동 실행 없이 셸만 띄운다. Observation이 켜진 세션은 adapter가
    /// 제공한 command wrapper specs를 PowerShell 함수, Git Bash `--rcfile`,
    /// 또는 zsh ZDOTDIR shim으로 렌더링한다.
    pub autostart_claude: Option<bool>,
    /// 태스크 대화 세션. agentId가 `task-chat-` 접두사여야
    /// 한다. 관찰 훅·`AGENT_OFFICE_AGENT_ID`·persona·셸 작업중 감시를 빼고 대화용 권한 설정을 붙인다.
    #[serde(default)]
    pub task_chat: bool,
}

/// 태스크 대화 세션의 agentId 접두사. 프로필 id(nanoid 21자)와 겹치지 않는다.
pub const TASK_CHAT_PREFIX: &str = "task-chat-";

/// 태스크 대화 세션의 agentId인가.
pub fn is_task_chat_id(agent_id: &str) -> bool {
    agent_id.starts_with(TASK_CHAT_PREFIX)
}

/// 토의 세션의 agentId 접두사. 전체 id는 `discuss-<토의 id>.<참가자 agentId>`다.
/// 두 id는 `[A-Za-z0-9_-]`만 쓰므로 `.`이 경계다(`discussion_session::session_agent_id`).
pub const DISCUSSION_SESSION_PREFIX: &str = "discuss-";

/// 토의 참가자 세션의 agentId인가.
pub fn is_discussion_session_id(agent_id: &str) -> bool {
    agent_id.starts_with(DISCUSSION_SESSION_PREFIX)
}

/// 일반 에이전트(캐릭터 없는 사무실 세션)의 agentId. 웹 상태판에서 지시하는 한 칸짜리 세션이다.
/// 캐릭터처럼 관찰 훅·사무실 안내문을 다 싣되 persona·`AGENT_OFFICE_AGENT_ID`는 없다.
pub const OFFICE_AGENT_ID: &str = "office-agent";

/// 일반 에이전트 세션의 agentId인가.
pub fn is_office_agent_id(agent_id: &str) -> bool {
    agent_id == OFFICE_AGENT_ID
}

/// 머신 셸(셸 도우미)의 agentId. 캐릭터와 무관한 머신당 셸 세션 한 칸으로, 웹 상태판 셸 탭이나 앱
/// 입력줄에 말로 시키면 LLM이 명령을 제안한다(`crate::shell_assist`). CLI를 띄우지 않는다.
pub const MACHINE_SHELL_ID: &str = "office-shell";

/// 머신 셸 세션의 agentId인가.
pub fn is_machine_shell_id(agent_id: &str) -> bool {
    agent_id == MACHINE_SHELL_ID
}

/// 저장소 터미널(캐릭터·에이전트 없이 저장소 폴더에서 여는 순수 셸)의 agentId 접두사.
pub const REPO_TERMINAL_PREFIX: &str = "repo-term-";

/// 저장소 터미널 세션의 agentId인가.
pub fn is_repo_terminal_id(agent_id: &str) -> bool {
    agent_id.starts_with(REPO_TERMINAL_PREFIX)
}

/// 캐릭터 없이 앱이 여는 세션(일반 에이전트·머신 셸·저장소 터미널)인가. persona·`AGENT_OFFICE_AGENT_ID`·
/// 에이전트끼리 대화 안내를 싣지 않는다.
pub fn is_characterless_id(agent_id: &str) -> bool {
    is_office_agent_id(agent_id) || is_machine_shell_id(agent_id) || is_repo_terminal_id(agent_id)
}

/// 캐릭터가 아닌 전용 탭 세션(태스크 대화·토의·일반 에이전트·머신 셸·저장소 터미널)인가. 핸드오프·셸 작업중 감시·
/// 캐릭터 상태에서 뺀다.
pub fn is_side_session_id(agent_id: &str) -> bool {
    is_task_chat_id(agent_id)
        || is_discussion_session_id(agent_id)
        || is_office_agent_id(agent_id)
        || is_machine_shell_id(agent_id)
        || is_repo_terminal_id(agent_id)
}

/// createSession 응답.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateSessionResult {
    pub session_id: SessionId,
    pub state: SessionState,
}

/// 세션 핸드오프: 부트스트랩 시
/// `adopt_detached_sessions` 커맨드가 되찾은 세션 하나. 프론트는 이 목록으로
/// 상태를 Running 시드하고, 터미널을 재부착할 때 rows/cols로 redraw nudge를
/// 수행한다.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdoptedSessionInfo {
    pub agent_id: AgentId,
    pub session_id: SessionId,
    pub rows: u16,
    pub cols: u16,
    /// 되찾은 세션의 시작 폴더·저장소 key·홈 여부(`SessionStateEvent`와 같다). 입양 때의 상태 이벤트가
    /// 렌더러 구독보다 먼저 나갈 수 있어 시드에도 싣는다.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repo_key: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub home: Option<bool>,
}

/// PTY 출력 청크(배치). backend→webview, tauri::ipc::Channel로 전송.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutputChunk {
    pub session_id: SessionId,
    pub agent_id: AgentId, // 렌더러 필터링용
    pub data: String,      // UTF-8. OutputBatcher가 이어붙인 결과(경계 캐리 처리됨)
    pub frames: u32,       // 담은 원본 read 이벤트 수(진단용)
    pub seq: u64,          // 세션별 단조 증가
    pub bytes: u64, // 이 청크가 담은 원본(raw) 스트림 바이트 수(#49 offset 회계). data의 UTF-8 길이와 다를 수 있음.
}

/// 알림 클리어됨 브로드캐스트. 이벤트 "notification-cleared".
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationClearedEvent {
    pub agent_id: AgentId,
    pub ids: Vec<String>,
}

/// 스프라이트 팔레트 슬롯별 색 오버라이드("#rrggbb"). 시드를 바꾸지 않고
/// (= 스프라이트 재생성 없이) 색만 갈아 끼우는 수단이다. 검증(형식·범위)은
/// 렌더러가 하고 여기서는 값을 그대로 보관한다. TS `ColorOverrides` 미러.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ColorOverrides {
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub skin: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub hair: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub shirt: Option<String>,
}

/// 프로필 스키마(단일 정의).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentProfile {
    pub id: String,
    pub name: String,
    pub role: String,
    /// **레거시 전용**: 예전 "메모" 입력창의 값. 성격 프롬프트로 통합됐으므로
    /// 새로 쓰지 않는다(`skip_serializing`) — `ProfileStore::load`가
    /// `personality_prompt`에 합치고 비운다. 파일에는 `"note"` 키로만 남아 있다.
    #[serde(rename = "note", skip_serializing, default)]
    pub legacy_note: Option<String>,
    pub seed: String,
    pub created_at: u64,
    pub desk_index: u32,
    /// 예전 캐릭터 작업 폴더(읽지 않는다). 캐릭터·저장소 분리 이주(`repo_registry::migrate`)가 등록부로 옮겼고,
    /// 한 버전 동안 파일에 남기기만 한다. 세션 폴더는 세션을 띄울 때 정한다(`SessionManager::cwd_of`).
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub cwd: Option<String>,
    /// **레거시 전용**: 예전 "외모 힌트". 초상/스프라이트 양쪽 프롬프트에 함께
    /// 쓰이던 값이라 `portrait_request`/`sprite_request`로 갈라졌다. 새로 쓰지
    /// 않는다(`skip_serializing`) — `ProfileStore::load`가 한 번 옮기고 비운다.
    #[serde(rename = "appearance", skip_serializing, default)]
    pub legacy_appearance: Option<String>,
    /// 초상화 추가 프롬프트(자유 텍스트). 초상 이미지 프롬프트에만 덧붙는다.
    /// 없으면 프롬프트에서 생략. TS `portraitRequest?: string` 미러.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub portrait_request: Option<String>,
    /// 초상 존재 표시 + 프론트 캐시 무효화 키(epoch ms). 없으면 초상 없음.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub portrait_updated_at: Option<u64>,
    /// 스프라이트 추가 프롬프트(자유 텍스트). 스프라이트(픽셀아트) 프롬프트에만
    /// 덧붙는다 — 초상 쪽으로 폴백하지 않는다(레거시 값은 로드 시 복사된다).
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub sprite_request: Option<String>,
    /// 커스텀 스프라이트 존재 표시 + 프론트 캐시 무효화 키(epoch ms). 없으면 절차 생성 사용.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub sprite_updated_at: Option<u64>,
    /// 미니미(소환수) 추가 프롬프트(자유 텍스트). 비면 프롬프트가
    /// "본체에 어울리는 소환수" 자동 위임 문구로 폴백. TS `minimiRequest?: string` 미러.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub minimi_request: Option<String>,
    /// 서브에이전트 미니미용 커스텀 픽셀아트 존재 표시 + 프론트 캐시 무효화
    /// 키(epoch ms). 없으면 부모 스프라이트 idle0 축소판을 그대로 쓴다.
    /// TS `minimiUpdatedAt?: number` 미러.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub minimi_updated_at: Option<u64>,
    /// 캐릭터 아키타입(종족) id. 부재 = 레거시(로드 시 "human" 백필), 알 수 없음 = "human" 폴백.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub archetype: Option<String>,
    /// 팔레트 슬롯별 색 오버라이드(kbm #2fj). 없거나 슬롯이 비면 시드에서 뽑힌
    /// 기본색을 그대로 쓴다. 렌더러가 스프라이트·그림 프롬프트·분석 대표색에
    /// 모두 적용한다. TS `colors?: ColorOverrides` 미러.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub colors: Option<ColorOverrides>,
    /// 세션 셸 선택 id("powershell" | "pwsh" | "git-bash" | "wsl"). 없으면
    /// 자동 선택(session::shells::resolve_observed). Windows 전용 기능.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub shell: Option<String>,
    /// 새 세션이 뜰 때마다 셸 stdin에 주입할 시작 명령어. 없으면 미주입.
    /// 예: "source ./init.sh", "mysetup.bat". 셸 문법은 사용자 책임.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub startup_command: Option<String>,
    /// 업무 보내기의 기본 에이전트. 부재 = claude 기본값.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub default_agent: Option<WorkAgent>,
    /// Claude Code 세션에 추가 시스템 프롬프트로 주입할 캐릭터 성격(멀티라인 가능).
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub personality_prompt: Option<String>,
    /// 키보드 사운드 팩 id (렌더러 sound/packs.ts 참고). 없음/무효 = 기본 팩.
    /// TS `keyboardSound?: string` 미러.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub keyboard_sound: Option<String>,
    /// 토의 기본 역할(`roles.json`의 `DiscussionRole.id`). 없는 id를 가리키면
    /// 역할 없음으로 본다. TS `defaultRoleId?: string` 미러.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub default_role_id: Option<String>,
    // 예전 `shellAssist`(셸 캐릭터) 키는 읽지 않는다. 셸 도우미는 캐릭터와 무관한 머신 셸
    // (`MACHINE_SHELL_ID`)이 맡는다. 파일에 남은 키는 다음 저장 때 사라진다.
}

/// 영속 상태. version은 리터럴 1.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedState {
    pub agents: Vec<AgentProfile>,
    pub version: u32,
    /// 휴가 모드(보스 책상). TS `vacationMode?: boolean` 미러. 부재 = false.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub vacation_mode: Option<bool>,
}

impl PersistedState {
    pub fn empty() -> Self {
        Self {
            agents: Vec::new(),
            version: 1,
            vacation_mode: None,
        }
    }
}

/// epoch ms 헬퍼.
pub fn now_ms() -> u64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_components_survive_empty_merge_and_non_empty_filter() {
        let component = SessionModelTokens {
            input: Some(100), model: Some("gpt-6-astra".into()), ..Default::default()
        };
        let tokens = SessionEventTokens {
            by_model: Some(vec![component.clone()]), ..Default::default()
        };
        assert!(tokens.clone().non_empty().is_some());
        let merged = SessionEventTokens::default().merged(tokens);
        assert_eq!(merged.by_model, Some(vec![component]));
        let decoded: SessionEventTokens = serde_json::from_str("{\"input\":10,\"model\":\"gpt-5\"}").unwrap();
        assert!(decoded.by_model.is_none());
    }

    // ---- Step 3: enum roundtrip snapshots (lowercase) ----

    #[test]
    fn session_state_serializes_lowercase() {
        assert_eq!(
            serde_json::to_string(&SessionState::Starting).unwrap(),
            "\"starting\""
        );
        assert_eq!(
            serde_json::to_string(&SessionState::Running).unwrap(),
            "\"running\""
        );
        assert_eq!(
            serde_json::to_string(&SessionState::Exited).unwrap(),
            "\"exited\""
        );
        assert_eq!(
            serde_json::to_string(&SessionState::Disposed).unwrap(),
            "\"disposed\""
        );
    }

    #[test]
    fn session_state_roundtrips_from_ts_literal() {
        // Must deserialize the exact literal a TS `SessionState` union would send.
        let s: SessionState = serde_json::from_str("\"running\"").unwrap();
        assert_eq!(s, SessionState::Running);
    }

    #[test]
    fn notification_source_serializes_lowercase() {
        assert_eq!(
            serde_json::to_string(&NotificationSource::Hook).unwrap(),
            "\"hook\""
        );
        assert_eq!(
            serde_json::to_string(&NotificationSource::Stop).unwrap(),
            "\"stop\""
        );
        assert_eq!(
            serde_json::to_string(&NotificationSource::Bell).unwrap(),
            "\"bell\""
        );
    }

    #[test]
    fn activity_kind_serializes_lowercase() {
        assert_eq!(serde_json::to_string(&ActivityKind::Prompt).unwrap(), "\"prompt\"");
        assert_eq!(serde_json::to_string(&ActivityKind::Tool).unwrap(), "\"tool\"");
        assert_eq!(serde_json::to_string(&ActivityKind::Resume).unwrap(), "\"resume\"");
        let r: ActivityKind = serde_json::from_str("\"resume\"").unwrap();
        assert_eq!(r, ActivityKind::Resume);
    }

    #[test]
    fn activity_kind_serializes_subagent_variants_as_kebab() {
        assert_eq!(serde_json::to_string(&ActivityKind::SubStart).unwrap(), "\"sub-start\"");
        assert_eq!(serde_json::to_string(&ActivityKind::SubStop).unwrap(), "\"sub-stop\"");
    }

    #[test]
    fn activity_kind_deserializes_subagent_variants_from_ts_literal() {
        let a: ActivityKind = serde_json::from_str("\"sub-start\"").unwrap();
        let b: ActivityKind = serde_json::from_str("\"sub-stop\"").unwrap();
        let c: ActivityKind = serde_json::from_str("\"sub-count\"").unwrap();
        assert_eq!(a, ActivityKind::SubStart);
        assert_eq!(b, ActivityKind::SubStop);
        assert_eq!(c, ActivityKind::SubCount);
        assert_eq!(serde_json::to_string(&c).unwrap(), "\"sub-count\"");
    }

    #[test]
    fn activity_event_keys_are_camel_case() {
        let ev = ActivityEvent {
            agent_id: "a1".into(),
            session_id: "s1".into(),
            kind: ActivityKind::Prompt,
            at: 1_720_000_000_000,
            text: None,
            assistant_text: None,
            cwd: None,
            count: None,
        };
        let json = serde_json::to_string(&ev).unwrap();
        assert_eq!(
            json,
            "{\"agentId\":\"a1\",\"sessionId\":\"s1\",\"kind\":\"prompt\",\"at\":1720000000000}"
        );
    }

    #[test]
    fn activity_event_omits_cwd_when_none_and_serializes_when_some() {
        // 이슈 #44 작업 D: cwd는 None이면 wire에서 생략, Some이면 camelCase로 실린다.
        let ev = ActivityEvent {
            agent_id: "a1".into(),
            session_id: "s1".into(),
            kind: ActivityKind::Prompt,
            at: 1,
            text: None,
            assistant_text: None,
            cwd: None,
            count: None,
        };
        let j = serde_json::to_string(&ev).unwrap();
        assert!(!j.contains("\"cwd\""), "None이면 필드 자체가 생략돼야 한다: {j}");

        let ev2 = ActivityEvent {
            cwd: Some("/w/project".into()),
            ..ev
        };
        let j2 = serde_json::to_string(&ev2).unwrap();
        assert!(j2.contains(r#""cwd":"/w/project""#), "{j2}");
    }

    #[test]
    fn activity_event_omits_text_when_none_and_serializes_when_some() {
        let ev = ActivityEvent {
            agent_id: "a1".into(),
            session_id: "s1".into(),
            kind: ActivityKind::Prompt,
            at: 1,
            text: None,
            assistant_text: None,
            cwd: None,
            count: None,
        };
        let j = serde_json::to_string(&ev).unwrap();
        assert!(!j.contains("\"text\""), "None이면 필드 자체가 생략돼야 한다: {j}");

        let ev2 = ActivityEvent { text: Some("고쳐줘".into()), ..ev };
        let j2 = serde_json::to_string(&ev2).unwrap();
        assert!(j2.contains(r#""text":"고쳐줘""#), "{j2}");
    }

    #[test]
    fn activity_event_omits_count_when_none_and_serializes_when_some() {
        let ev = ActivityEvent {
            agent_id: "a1".into(),
            session_id: "s1".into(),
            kind: ActivityKind::SubCount,
            at: 1,
            text: None,
            assistant_text: None,
            cwd: None,
            count: None,
        };
        let json = serde_json::to_string(&ev).unwrap();
        assert!(!json.contains("\"count\""), "{json}");

        let counted = ActivityEvent {
            count: Some(2),
            ..ev
        };
        let counted_json = serde_json::to_string(&counted).unwrap();
        assert!(counted_json.contains(r#""count":2"#), "{counted_json}");
    }

    // ---- Step 3: struct roundtrip snapshots (camelCase keys) ----

    /// `partial: true`(PostToolUse 중간 갱신)도 다른 필드와 나란히 그대로
    /// 직렬화된다 — 옵션이 아니라 항상 실리는 필드다.
    #[test]
    fn turn_usage_event_serializes_partial_true_for_mid_turn_updates() {
        let ev = TurnUsageEvent {
            agent_id: "a1".into(),
            session_id: "s1".into(),
            at: 1,
            tokens: SessionEventTokens {
                input: Some(5),
                ..Default::default()
            },
            partial: true,
            subagents_running: false,
        };
        let json = serde_json::to_string(&ev).unwrap();
        assert!(json.contains("\"partial\":true"), "{json}");
    }

    #[test]
    fn session_state_event_omits_absent_exit() {
        let ev = SessionStateEvent {
            session_id: "s1".into(),
            agent_id: "a1".into(),
            state: SessionState::Running,
            exit: None,
            at: 1,
            external: None,
            cwd: None,
            repo_key: None,
            home: None,
            not_kept_on_exit: None,
        };
        let json = serde_json::to_string(&ev).unwrap();
        assert_eq!(
            json,
            "{\"sessionId\":\"s1\",\"agentId\":\"a1\",\"state\":\"running\",\"at\":1}"
        );
        assert!(!json.contains("exit"));
        // external도 None이면 통째로 빠진다(기존 계약 무변경).
        assert!(!json.contains("external"));
    }

    #[test]
    fn session_state_event_marks_external_sessions() {
        let ev = SessionStateEvent {
            session_id: "s1".into(),
            agent_id: "a1".into(),
            state: SessionState::Running,
            exit: None,
            at: 1,
            external: Some(true),
            cwd: None,
            repo_key: None,
            home: None,
            not_kept_on_exit: None,
        };
        let json = serde_json::to_string(&ev).unwrap();
        assert_eq!(
            json,
            "{\"sessionId\":\"s1\",\"agentId\":\"a1\",\"state\":\"running\",\"at\":1,\"external\":true}"
        );
    }

    #[test]
    fn create_session_request_deserializes_camel_case_from_ts() {
        // Matches the wire payload a TS `CreateSessionRequest` would produce.
        let json = "{\"agentId\":\"a1\",\"cols\":80,\"rows\":24,\"cwd\":null,\"autostartClaude\":null}";
        let req: CreateSessionRequest = serde_json::from_str(json).unwrap();
        assert_eq!(req.agent_id, "a1");
        assert_eq!(req.cols, Some(80));
        assert_eq!(req.rows, Some(24));
        assert_eq!(req.cwd, None);
        assert_eq!(req.autostart_claude, None);
    }

    #[test]
    fn create_session_request_allows_omitted_optionals() {
        let json = "{\"agentId\":\"a1\"}";
        let req: CreateSessionRequest = serde_json::from_str(json).unwrap();
        assert_eq!(req.agent_id, "a1");
        assert_eq!(req.cols, None);
        assert_eq!(req.rows, None);
        assert_eq!(req.cwd, None);
        assert_eq!(req.autostart_claude, None);
        assert!(!req.task_chat);
    }

    #[test]
    fn create_session_request_reads_task_chat_and_the_prefix_marks_chat_ids() {
        let req: CreateSessionRequest =
            serde_json::from_str("{\"agentId\":\"task-chat-abc\",\"taskChat\":true}").unwrap();
        assert!(req.task_chat);
        assert!(is_task_chat_id(&req.agent_id));
        assert!(!is_task_chat_id("V1StGXR8_Z5jdHi6B-myT"));
        assert!(!is_task_chat_id("task-chat"));
    }

    #[test]
    fn notification_cleared_event_camel_case() {
        let ev = NotificationClearedEvent {
            agent_id: "a1".into(),
            ids: vec!["n1".into(), "n2".into()],
        };
        assert_eq!(
            serde_json::to_string(&ev).unwrap(),
            "{\"agentId\":\"a1\",\"ids\":[\"n1\",\"n2\"]}"
        );
    }

    #[test]
    fn agent_profile_and_persisted_state_roundtrip() {
        let json = "{\"agents\":[{\"id\":\"p1\",\"name\":\"Ada\",\"role\":\"backend\",\
                     \"note\":\"\",\"seed\":\"abc123\",\"createdAt\":1720000000003,\
                     \"deskIndex\":0}],\"version\":1}";
        let parsed: PersistedState = serde_json::from_str(json).unwrap();
        assert_eq!(parsed.version, 1);
        assert_eq!(parsed.agents.len(), 1);
        assert_eq!(parsed.agents[0].id, "p1");
        assert_eq!(parsed.agents[0].desk_index, 0);

        // Roundtrip back out matches the same camelCase shape.
        let out = serde_json::to_string(&parsed).unwrap();
        let reparsed: PersistedState = serde_json::from_str(&out).unwrap();
        assert_eq!(reparsed.agents[0].name, "Ada");
    }

    #[test]
    fn agent_profile_deserializes_without_cwd() {
        // Backward compat: profiles.json files predating the `cwd` field have no
        // `cwd` key at all -> must still deserialize, with cwd == None.
        let json = "{\"id\":\"p1\",\"name\":\"Ada\",\"role\":\"backend\",\"note\":\"\",\
                     \"seed\":\"abc123\",\"createdAt\":1720000000003,\"deskIndex\":0}";
        let profile: AgentProfile = serde_json::from_str(json).unwrap();
        assert_eq!(profile.cwd, None);
    }

    #[test]
    fn agent_profile_ignores_removed_desk_pin_and_clock_out_keys() {
        // 지정석(`assignedDeskIndex`)·퇴근(`clockedOut`)은 없어졌다. 옛 profiles.json에 남은 키는
        // 파싱을 막지 않고, 다시 저장할 때 사라진다.
        let json = "{\"id\":\"p1\",\"name\":\"Ada\",\"role\":\"backend\",\"note\":\"\",\
                     \"seed\":\"abc123\",\"createdAt\":1720000000003,\"deskIndex\":0,\
                     \"assignedDeskIndex\":5,\"clockedOut\":true}";
        let profile: AgentProfile = serde_json::from_str(json).unwrap();
        let out = serde_json::to_string(&profile).unwrap();
        assert!(!out.contains("assignedDeskIndex"));
        assert!(!out.contains("clockedOut"));
    }

    #[test]
    fn agent_profile_deserializes_without_portrait_fields() {
        // 기존(프리-이번기능) profiles.json에는 appearance/portraitUpdatedAt 키가
        // 아예 없다 -> 여전히 파싱되고 셋 다 None 이어야 한다.
        let json = "{\"id\":\"p1\",\"name\":\"Ada\",\"role\":\"backend\",\"note\":\"\",\
                     \"seed\":\"abc123\",\"createdAt\":1720000000003,\"deskIndex\":0}";
        let profile: AgentProfile = serde_json::from_str(json).unwrap();
        assert_eq!(profile.legacy_appearance, None);
        assert_eq!(profile.portrait_request, None);
        assert_eq!(profile.portrait_updated_at, None);
    }

    #[test]
    fn agent_profile_reads_legacy_note_and_appearance_keys() {
        // 레거시 profiles.json: "note"/"appearance" 키만 있고 새 키는 없다.
        // 전용 legacy_* 필드로 읽히고(마이그레이션 입력), 다시 쓸 때는 사라진다.
        let json = "{\"id\":\"p1\",\"name\":\"Ada\",\"role\":\"backend\",\
                     \"note\":\"백엔드 담당\",\"appearance\":\"짧은 검은 머리\",\
                     \"seed\":\"abc123\",\"createdAt\":1,\"deskIndex\":0}";
        let profile: AgentProfile = serde_json::from_str(json).unwrap();
        assert_eq!(profile.legacy_note.as_deref(), Some("백엔드 담당"));
        assert_eq!(profile.legacy_appearance.as_deref(), Some("짧은 검은 머리"));
        assert_eq!(profile.portrait_request, None);

        let out = serde_json::to_string(&profile).unwrap();
        assert!(!out.contains("\"note\""), "레거시 note는 다시 쓰지 않는다: {out}");
        assert!(!out.contains("\"appearance\""), "레거시 appearance는 다시 쓰지 않는다: {out}");
    }

    #[test]
    fn agent_profile_serializes_portrait_fields_camel_case_when_present() {
        let profile = AgentProfile {
            id: "p1".into(),
            name: "Ada".into(),
            role: "backend".into(),
            legacy_note: None,
            seed: "abc123".into(),
            created_at: 1,
            desk_index: 0,
            cwd: None,
            legacy_appearance: None,
            portrait_request: Some("short black hair, glasses".into()),
            portrait_updated_at: Some(1_720_000_000_777),
            sprite_request: None,
            minimi_request: None,
            sprite_updated_at: None,
            minimi_updated_at: None,
            archetype: None,
            colors: None,
            shell: None,
            startup_command: None,
            personality_prompt: None,
        keyboard_sound: None,
        default_role_id: None,
        default_agent: None,
        };
        let json = serde_json::to_string(&profile).unwrap();
        assert!(json.contains("\"portraitRequest\":\"short black hair, glasses\""));
        assert!(json.contains("\"portraitUpdatedAt\":1720000000777"));
    }

    #[test]
    fn agent_profile_deserializes_without_sprite_fields() {
        // 기존 profiles.json에는 spriteRequest/spriteUpdatedAt 키가 없다 ->
        // 여전히 파싱되고 둘 다 None 이어야 한다.
        let json = "{\"id\":\"p1\",\"name\":\"Ada\",\"role\":\"backend\",\"note\":\"\",\
                     \"seed\":\"abc123\",\"createdAt\":1720000000003,\"deskIndex\":0}";
        let profile: AgentProfile = serde_json::from_str(json).unwrap();
        assert_eq!(profile.sprite_request, None);
        assert_eq!(profile.sprite_updated_at, None);
    }

    #[test]
    fn agent_profile_serializes_sprite_fields_camel_case_when_present() {
        let profile = AgentProfile {
            id: "p1".into(),
            name: "Ada".into(),
            role: "backend".into(),
            legacy_note: None,
            seed: "abc123".into(),
            created_at: 1,
            desk_index: 0,
            cwd: None,
            legacy_appearance: None,
            portrait_request: None,
            portrait_updated_at: None,
            sprite_request: Some("red cloak wizard".into()),
            minimi_request: None,
            sprite_updated_at: Some(1_720_000_000_888),
            minimi_updated_at: Some(1_720_000_000_999),
            archetype: None,
            colors: None,
            shell: None,
            startup_command: None,
            personality_prompt: None,
        keyboard_sound: None,
        default_role_id: None,
        default_agent: None,
        };
        let json = serde_json::to_string(&profile).unwrap();
        assert!(json.contains("\"spriteRequest\":\"red cloak wizard\""));
        assert!(json.contains("\"spriteUpdatedAt\":1720000000888"));
        assert!(json.contains("\"minimiUpdatedAt\":1720000000999"));
    }

    #[test]
    fn agent_profile_deserializes_without_archetype() {
        // 레거시 profiles.json엔 archetype 키가 없다 -> 파싱되고 None.
        let json = "{\"id\":\"p1\",\"name\":\"Ada\",\"role\":\"backend\",\"note\":\"\",\
                     \"seed\":\"abc123\",\"createdAt\":1720000000003,\"deskIndex\":0}";
        let profile: AgentProfile = serde_json::from_str(json).unwrap();
        assert_eq!(profile.archetype, None);
    }

    #[test]
    fn agent_profile_deserializes_without_minimi_updated_at() {
        // 미니미 도입 전 profiles.json엔 minimiUpdatedAt 키가 없다 -> 파싱되고 None.
        let json = "{\"id\":\"p1\",\"name\":\"Ada\",\"role\":\"backend\",\"note\":\"\",\
                     \"seed\":\"abc123\",\"createdAt\":1720000000003,\"deskIndex\":0}";
        let profile: AgentProfile = serde_json::from_str(json).unwrap();
        assert_eq!(profile.minimi_updated_at, None);
    }

    #[test]
    fn agent_profile_roundtrips_minimi_updated_at() {
        // save_state -> profiles.json -> load_state 왕복에서 값이 보존돼야 한다.
        let json = "{\"id\":\"p1\",\"name\":\"Ada\",\"role\":\"backend\",\"note\":\"\",\
                     \"seed\":\"abc123\",\"createdAt\":1720000000003,\"deskIndex\":0,\
                     \"minimiUpdatedAt\":1720000000777}";
        let profile: AgentProfile = serde_json::from_str(json).unwrap();
        assert_eq!(profile.minimi_updated_at, Some(1_720_000_000_777));
        let out = serde_json::to_string(&profile).unwrap();
        assert!(out.contains("\"minimiUpdatedAt\":1720000000777"));
    }

    #[test]
    fn agent_profile_serializes_archetype_camel_case_when_present() {
        let profile = AgentProfile {
            id: "p1".into(), name: "Ada".into(), role: "backend".into(), legacy_note: None,
            seed: "abc123".into(), created_at: 1, desk_index: 0, cwd: None, legacy_appearance: None,
            portrait_request: None,
            portrait_updated_at: None, sprite_request: None, minimi_request: None, sprite_updated_at: None, minimi_updated_at: None,
            archetype: Some("orc".into()),
            colors: None,
            shell: None,
            startup_command: None,
            personality_prompt: None,
        keyboard_sound: None,
        default_role_id: None,
        default_agent: None,
        };
        let json = serde_json::to_string(&profile).unwrap();
        assert!(json.contains("\"archetype\":\"orc\""));
    }

    #[test]
    fn agent_profile_deserializes_without_keyboard_sound() {
        // 레거시 profiles.json엔 keyboardSound 키가 없다 -> 파싱되고 None.
        let json = "{\"id\":\"p1\",\"name\":\"Ada\",\"role\":\"backend\",\"note\":\"\",\
                     \"seed\":\"abc123\",\"createdAt\":1720000000003,\"deskIndex\":0}";
        let profile: AgentProfile = serde_json::from_str(json).unwrap();
        assert_eq!(profile.keyboard_sound, None);
    }

    #[test]
    fn agent_profile_serializes_keyboard_sound_camel_case_when_present() {
        let profile = AgentProfile {
            id: "p1".into(), name: "Ada".into(), role: "backend".into(), legacy_note: None,
            seed: "abc123".into(), created_at: 1, desk_index: 0, cwd: None, legacy_appearance: None,
            portrait_request: None,
            portrait_updated_at: None, sprite_request: None, minimi_request: None, sprite_updated_at: None, minimi_updated_at: None,
            archetype: None,
            colors: None,
            shell: None,
            startup_command: None,
            personality_prompt: None,
                       keyboard_sound: Some("topre-hhkb".into()),
                       default_role_id: None,
                       default_agent: None,
        };
        let json = serde_json::to_string(&profile).unwrap();
        assert!(json.contains("\"keyboardSound\":\"topre-hhkb\""));
    }

    #[test]
    fn agent_profile_deserializes_without_shell() {
        // 레거시 profiles.json엔 shell 키가 없다 -> 파싱되고 None.
        let json = "{\"id\":\"p1\",\"name\":\"Ada\",\"role\":\"backend\",\"note\":\"\",\
                     \"seed\":\"abc123\",\"createdAt\":1720000000003,\"deskIndex\":0}";
        let profile: AgentProfile = serde_json::from_str(json).unwrap();
        assert_eq!(profile.shell, None);
    }

    #[test]
    fn agent_profile_serializes_shell_when_present() {
        let profile = AgentProfile {
            id: "p1".into(), name: "Ada".into(), role: "backend".into(), legacy_note: None,
            seed: "abc123".into(), created_at: 1, desk_index: 0, cwd: None, legacy_appearance: None,
            portrait_request: None,
            portrait_updated_at: None, sprite_request: None, minimi_request: None, sprite_updated_at: None, minimi_updated_at: None,
            archetype: None,
            colors: None, shell: Some("git-bash".into()), startup_command: None,
            personality_prompt: None,
        keyboard_sound: None,
        default_role_id: None,
        default_agent: None,
        };
        let json = serde_json::to_string(&profile).unwrap();
        assert!(json.contains("\"shell\":\"git-bash\""));
    }

    #[test]
    fn persisted_state_vacation_mode_roundtrip_and_backcompat() {
        // 필드 없는 기존 파일 로드
        let legacy: PersistedState = serde_json::from_str("{\"agents\":[],\"version\":1}").unwrap();
        assert_eq!(legacy.vacation_mode, None);
        // None은 직렬화에서 생략(구버전과 파일 모양 동일)
        assert!(!serde_json::to_string(&legacy).unwrap().contains("vacationMode"));
        // true 라운드트립
        let json = "{\"agents\":[],\"version\":1,\"vacationMode\":true}";
        let parsed: PersistedState = serde_json::from_str(json).unwrap();
        assert_eq!(parsed.vacation_mode, Some(true));
        assert!(serde_json::to_string(&parsed).unwrap().contains("\"vacationMode\":true"));
    }

    #[test]
    fn persisted_state_empty_has_version_one() {
        let empty = PersistedState::empty();
        assert_eq!(empty.version, 1);
        assert!(empty.agents.is_empty());
    }

    #[test]
    fn notification_source_as_key_matches_serde_value() {
        assert_eq!(NotificationSource::Hook.as_key(), "hook");
        assert_eq!(NotificationSource::Stop.as_key(), "stop");
        assert_eq!(NotificationSource::Bell.as_key(), "bell");
    }

    #[test]
    fn now_ms_is_plausible_epoch_millis() {
        // Sanity bound: must be after 2020-01-01 and not absurdly far in the future.
        let ms = now_ms();
        assert!(ms > 1_577_836_800_000);
    }

    #[test]
    fn session_turn_record_serializes_camel_case() {
        let rec = SessionTurnRecord {
            agent_id: "a1".into(),
            started_at: 1_000,
            ended_at: 4_000,
            total_ms: 3_000,
            worked_ms: 2_000,
            waited_ms: 1_000,
        };
        let json = serde_json::to_string(&rec).unwrap();
        assert!(json.contains("\"agentId\":\"a1\""), "{json}");
        assert!(json.contains("\"startedAt\":1000"), "{json}");
        assert!(json.contains("\"endedAt\":4000"), "{json}");
        assert!(json.contains("\"totalMs\":3000"), "{json}");
        assert!(json.contains("\"workedMs\":2000"), "{json}");
        assert!(json.contains("\"waitedMs\":1000"), "{json}");
    }

    #[test]
    fn session_turn_record_roundtrips() {
        let rec = SessionTurnRecord {
            agent_id: "a1".into(),
            started_at: 1_000,
            ended_at: 4_000,
            total_ms: 3_000,
            worked_ms: 2_000,
            waited_ms: 1_000,
        };
        let json = serde_json::to_string(&rec).unwrap();
        let parsed: SessionTurnRecord = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed, rec);
    }
}

// 업무 패널 영속 계약 — src/shared/types/workPanels.ts 미러.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum WorkCli { Claude, Codex, Agy, Kilo, Pi }
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkAgent {
    pub cli: WorkCli,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub effort: Option<String>,
}
// 토의 역할 목록 — src/shared/types/role.ts 미러. `roles.json`에 저장한다.
/// 토의에서 이 역할이 취하는 태도. 사회자(`Moderator`)는 의견을 내지 않고
/// 지목·수렴 판단·메모 작성만 한다.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DiscussionStance { Moderator, Free, Supportive, Critical, DevilsAdvocate, Divergent, Synthesizer }
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscussionRole {
    pub id: String,
    pub name: String,
    /// 관점·책임.
    #[serde(default)] pub perspective: String,
    pub stance: DiscussionStance,
    /// 판단 기준·금지사항.
    #[serde(default)] pub criteria: String,
    /// 토의 참가 시 미리 채울 CLI·모델. 없으면 참가자 프로필 기본값.
    #[serde(default, skip_serializing_if = "Option::is_none")] pub agent: Option<WorkAgent>,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RolesFile {
    pub version: u32,
    pub roles: Vec<DiscussionRole>,
}
// 팀 토의 — src/shared/types/discussion.ts 미러. `discussions.json`에 저장한다.
// 렌더러(실행기)와 CLI가 함께 쓰므로 저장은 토의 하나씩 upsert·삭제한다.
/// 토의 진행 상태. 준비(`Ready`)에서만 내용을 고칠 수 있다. `Review`는 사회자가 정리해 결정 메모를 남기고
/// 탭을 닫은 뒤 사람이 결론을 확인하기를 기다리는 상태다(확인하면 `Finished`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DiscussionState { Ready, Running, WaitingUser, WrappingUp, Review, Finished, Paused }
/// 참가자 한 명. 사회자도 참가자 목록에 들어 있다(`Discussion.moderator_agent_id`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscussionParticipant {
    pub agent_id: String,
    /// 이 토의에서 맡은 역할(`roles.json` id). 없거나 지워진 역할이면 역할 없음.
    #[serde(default, skip_serializing_if = "Option::is_none")] pub role_id: Option<String>,
    /// 토의용 CLI·모델. 열 때 역할 → 프로필 기본값 순으로 채워 확정한다.
    pub agent: WorkAgent,
}
/// 토론자로 들어온 사람(토의마다 한 명까지, AI 토론자 상한과 별개). 세션 없이 앱·웹 상태판에서 직접 발언하고,
/// 실행기·기록에서는 참가자 id `HUMAN_PARTICIPANT_ID`로 부른다. TS `DiscussionHuman` 미러.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscussionHuman {
    pub name: String,
    /// 토론자 역할(`roles.json` id). 없으면 역할 없음.
    #[serde(default, skip_serializing_if = "Option::is_none")] pub role_id: Option<String>,
}
/// 사람 토론자의 참가자 id. TS 미러.
pub const HUMAN_PARTICIPANT_ID: &str = "human";
/// 안전장치. 닿으면 사회자가 강제 정리한다.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscussionLimits {
    pub max_rounds: u32,
    pub max_minutes: u32,
    pub max_cost_usd: f64,
    /// 구독 사용량이 모자라면 한도 창 리셋을 기다린다.
    pub usage_guard: bool,
}
impl Default for DiscussionLimits {
    fn default() -> Self {
        Self { max_rounds: 4, max_minutes: 30, max_cost_usd: 5.0, usage_guard: true }
    }
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DiscussionUtteranceKind { Opening, Statement, Moderator, Question, Answer, Notice }
/// 발언 하나. 실행용 기록이다(전체 회의록 열람은 기능 범위 밖).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscussionUtterance {
    pub at: i64,
    pub round: u32,
    pub kind: DiscussionUtteranceKind,
    /// 말한 참가자. 사용자 답·시스템 알림이면 없다.
    #[serde(default, skip_serializing_if = "Option::is_none")] pub agent_id: Option<String>,
    pub text: String,
}
/// 진행 단계. TS `DiscussionPhase` 미러.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DiscussionPhase { Opening, Moderator, Speakers, User, WrapUp }
/// 멈춘 이유. TS `DiscussionPauseReason` 미러.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum DiscussionPauseReason { User, Restarted, HumanInput, OpenFailed, SendFailed, SessionEnded, NoUtterance, ModeratorInvalid, UsageWait, LinkOffline }
/// 강제 정리를 부른 상한. TS `DiscussionLimitReason` 미러.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DiscussionLimitReason { Rounds, Time, Cost }
/// 사용량 대기. 차례를 받을 참가자의 구독이 한도에 닿을 것 같아 기다린다. TS `DiscussionUsageWait` 미러.
/// 구독·창 종류는 렌더러 사용량 예측의 값이라 문자열로 그대로 보존한다.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscussionUsageWait {
    /// 기다리게 한 참가자(캐릭터) agentId.
    pub agent_id: String,
    pub provider: String,
    pub kind: String,
    pub label: Option<String>,
    pub now_percent: f64,
    pub add_percent: Option<f64>,
    /// 한도(%). 사용량 예측의 정수 상수(`USAGE_LIMIT_PERCENT`)다.
    pub limit: u32,
    /// 다시 볼 시각(epoch ms).
    pub until: i64,
    pub resets_at_ms: Option<i64>,
}
/// 이번 단계의 차례 하나. 보내기 전에는 `sent_at`이 없고, 발언을 받으면 `text`가 생긴다.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscussionTurn {
    pub agent_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub question: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub sent_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub nudged: Option<bool>,
    /// 동시 라운드는 전원이 낼 때까지 여기에만 두고 공개하지 않는다.
    #[serde(default, skip_serializing_if = "Option::is_none")] pub text: Option<String>,
}
/// 참가자 세션이 지금까지 받은 기록 길이. 세션이 바뀌면 처음부터 다시 전한다.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscussionSeen {
    pub session_id: String,
    pub count: u32,
}
/// 실행기 상태. 시작 전·끝난 뒤에는 없다. 앱을 다시 열어도 이어 가도록 함께 저장한다.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscussionRun {
    pub phase: DiscussionPhase,
    #[serde(default)] pub turns: Vec<DiscussionTurn>,
    /// 참가자 agentId → 그 세션이 본 기록.
    #[serde(default)] pub seen: std::collections::BTreeMap<String, DiscussionSeen>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub question: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub pause_reason: Option<DiscussionPauseReason>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub pause_detail: Option<String>,
    /// 상한에 닿아 사회자에게 강제 정리를 맡겼다(wrap_up 단계).
    #[serde(default, skip_serializing_if = "Option::is_none")] pub forced: Option<DiscussionLimitReason>,
    /// 강제 정리를 시작한 때의 진행 시간(ms). 정리 차례의 유예를 여기서 잰다.
    #[serde(default, skip_serializing_if = "Option::is_none")] pub forced_at_ms: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub usage_wait: Option<DiscussionUsageWait>,
    /// 사람이 사용량 대기를 건너뛰었다. 다음 차례 하나를 검사 없이 보낸다.
    #[serde(default, skip_serializing_if = "Option::is_none")] pub usage_override: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub pending_memo: Option<String>,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Discussion {
    pub id: String,
    pub topic: String,
    /// 맥락(본문).
    #[serde(default)] pub context: String,
    /// 작업 폴더. 없으면 `~/AgentOffice`.
    #[serde(default, skip_serializing_if = "Option::is_none")] pub cwd: Option<String>,
    pub participants: Vec<DiscussionParticipant>,
    pub moderator_agent_id: String,
    /// 토론자로 들어온 사람. 없으면 사람은 사회자 질문에만 답한다.
    #[serde(default, skip_serializing_if = "Option::is_none")] pub human: Option<DiscussionHuman>,
    #[serde(default)] pub limits: DiscussionLimits,
    pub state: DiscussionState,
    /// 지금 라운드. 시작 전 0.
    #[serde(default)] pub round: u32,
    #[serde(default)] pub transcript: Vec<DiscussionUtterance>,
    /// 결정 메모 파일(절대 경로). 쓰기 전에는 없다.
    #[serde(default, skip_serializing_if = "Option::is_none")] pub decision_memo_path: Option<String>,
    /// 참가자 CLI 비용 누계(USD).
    #[serde(default)] pub cost_usd: f64,
    pub created_at: i64,
    pub updated_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub started_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub ended_at: Option<i64>,
    /// 진행 시간 누계(ms). 진행 중·정리 중일 때만 흐르고, 멈춤·사람 대기·사용량 대기는 세지 않는다.
    #[serde(default, skip_serializing_if = "Option::is_none")] pub active_ms: Option<i64>,
    /// 지금 흐르는 구간의 시작(epoch ms). 진행 중·정리 중일 때만 있다.
    #[serde(default, skip_serializing_if = "Option::is_none")] pub active_since: Option<i64>,
    /// 실행기 상태(렌더러 실행기가 쓴다). 시작 전·끝난 뒤에는 없다.
    #[serde(default, skip_serializing_if = "Option::is_none")] pub run: Option<DiscussionRun>,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscussionsFile {
    pub version: u32,
    pub discussions: Vec<Discussion>,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WorkStatus { Todo, InProgress, Review, Done }
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkItem {
    pub id: String,
    pub title: String,
    pub body: String,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub assignee_agent_id: Option<String>,
    /// 지난 담당. 담당이 풀릴 때(저장소 분리 이주 등) 옮겨 둔다. 렌더러가 소유한다.
    #[serde(default, skip_serializing_if = "Option::is_none")] pub last_assignee_agent_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub agent: Option<WorkAgent>,
    pub status: WorkStatus,
    pub order: f64,
    pub session_ids: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub last_error: Option<String>,
    /// 선행 업무 id. 모두 완료돼야 이 업무를 보낼 수 있다.
    #[serde(default, skip_serializing_if = "Vec::is_empty")] pub depends_on: Vec<String>,
    /// 플랜 루트(플랜 메모 전용). 자동 진행은 이 업무를 실행하지 않고 기다리는 업무만 진행한다.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")] pub plan: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub max_follow_ups: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub permission_wait_minutes: Option<u32>,
    /// 자동 진행 상태. 렌더러가 소유하고 네이티브는 보존만 한다.
    #[serde(default, skip_serializing_if = "Option::is_none")] pub auto_run: Option<serde_json::Value>,
    /// 예약. 렌더러가 소유하고 네이티브는 보존만 한다.
    #[serde(default, skip_serializing_if = "Option::is_none")] pub schedule: Option<serde_json::Value>,
    /// 반복 예약 회차로 복제된 업무의 원본 템플릿 id.
    #[serde(default, skip_serializing_if = "Option::is_none")] pub scheduled_from: Option<String>,
    /// 업무의 저장소(`{url | key | none, subpath?, branch?, worktree?}`). `key`는 등록부 key(`repo_registry`),
    /// `url`은 git 원격 주소(머신 연동), `{none: true}`는 저장소 없음(홈). 렌더러가 소유하고 네이티브는 보존만 한다.
    #[serde(default, skip_serializing_if = "Option::is_none")] pub repo: Option<serde_json::Value>,
    /// 클라이언트: 호스트에서 받은 업무(`{hostName, cwd, receivedAt}`). 렌더러가 소유한다.
    #[serde(default, skip_serializing_if = "Option::is_none")] pub received: Option<serde_json::Value>,
    /// 작업 큐 루트(`{enabled, rejections?}`). 사람이 앱에서만 켠다. 렌더러가 소유하고 네이티브는 보존만 한다.
    #[serde(default, skip_serializing_if = "Option::is_none")] pub queue: Option<serde_json::Value>,
    /// 작업 큐 요청이면 그 큐 루트 id.
    #[serde(default, skip_serializing_if = "Option::is_none")] pub queue_root: Option<String>,
    /// 작업 큐 요청을 넣은 쪽(`{kind:"agent", agentId, sessionId?, label?}` 또는 `{kind:"human"}`).
    #[serde(default, skip_serializing_if = "Option::is_none")] pub requester: Option<serde_json::Value>,
    /// 작업 큐 요청의 시도 횟수(1부터). `retry_of`로 앞 시도를 잇는다.
    #[serde(default, skip_serializing_if = "Option::is_none")] pub attempt: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub retry_of: Option<String>,
    pub created_at: u64,
    pub updated_at: u64,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionSummaryPrompt {
    pub at: u64,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub origin: Option<String>,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionSummary {
    pub session_id: String,
    pub agent_id: String,
    pub agent_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub cwd: Option<String>,
    pub started_at: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub ended_at: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub goal: Option<String>,
    pub prompts: Vec<SessionSummaryPrompt>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub work_item_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkSendTarget {
    #[serde(skip_serializing_if = "Option::is_none")] pub session_id: Option<String>,
    pub human_input_revision: u64,
    pub restart_required: bool,
    pub has_uncommitted: bool,
    /// 살아 있는 세션의 시작 폴더가 업무를 보낼 폴더와 다르다(그래서 `restart_required`). 폴더를 묻지 않았으면 false.
    #[serde(default)] pub cwd_mismatch: bool,
}
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkSendRequest {
    pub agent_id: String,
    pub session_id: String,
    pub human_input_revision: u64,
    pub fresh_session: bool,
    pub agent: WorkAgent,
    pub title: String,
    pub body: String,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkSendResult { pub session_id: String, pub submitted_at: u64 }
/// 실행 중인 CLI에 넣는 후속 프롬프트 하나.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkFollowUpRequest {
    pub agent_id: String,
    pub session_id: String,
    pub text: String,
}
/// 태스크 대화 열기. 렌더러가 태스크·루트 스냅샷을 넘기고
/// 네이티브가 보고·세션 로그 경로·Git 기록을 붙여 첫 프롬프트를 만든다.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TaskChatRequest {
    pub task_id: String,
    /// 렌더러가 고른 작업 폴더. 없으면 세션 기본(홈)이고 Git 기록은 찾지 않는다.
    #[serde(default)] pub cwd: Option<String>,
    pub agent: WorkAgent,
    /// 담당 프로필의 셸 선택 id(Windows 전용, `CreateSessionRequest.shell`과 같다).
    #[serde(default)] pub shell: Option<String>,
    #[serde(default)] pub cols: Option<u16>,
    #[serde(default)] pub rows: Option<u16>,
    pub context: TaskChatContext,
}
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TaskChatContext {
    pub task: TaskChatTask,
    /// 이 태스크가 속한 자동 진행의 루트. 플랜 밖이면 없다.
    #[serde(default)] pub plan: Option<TaskChatPlan>,
}
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TaskChatTask {
    /// 표시 제목(빈 제목이면 렌더러가 본문 앞부분으로 만든 것).
    pub title: String,
    pub status: WorkStatus,
    /// 담당 캐릭터 이름. 미배정이면 없다.
    #[serde(default)] pub assignee: Option<String>,
    pub body: String,
    #[serde(default)] pub depends_on: Vec<TaskChatLink>,
    #[serde(default)] pub dependents: Vec<TaskChatLink>,
    /// 업무 `sessionIds`를 보낸 순서대로. 세션 로그 경로를 찾는 데 쓴다.
    #[serde(default)] pub sessions: Vec<TaskChatSession>,
}
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TaskChatLink {
    pub id: String,
    pub title: String,
    pub status: WorkStatus,
}
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TaskChatSession {
    pub session_id: String,
    pub agent_id: String,
    /// 이 세션에 태스크를 보낸 시각(epoch ms). 가장 이른 값 이후의 커밋을 찾는다.
    #[serde(default)] pub sent_at: Option<u64>,
}
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TaskChatPlan {
    pub id: String,
    pub title: String,
    pub body: String,
    /// `AutoRun.state`("running" | "paused" | "finished"). 자동 진행을 시작한 적이 없으면 없다.
    #[serde(default)] pub state: Option<String>,
    #[serde(default)] pub pause_reason: Option<String>,
    #[serde(default)] pub pause_detail: Option<String>,
    /// 루트 `autoRun.log`에서 이 태스크의 항목만, 시간순.
    #[serde(default)] pub log: Vec<TaskChatLogEntry>,
    /// 앞 태스크가 남긴 인계 메모 중 이 태스크에 넘어온 것.
    #[serde(default)] pub handoff_notes: Vec<TaskChatNote>,
}
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TaskChatLogEntry {
    pub at: u64,
    pub kind: String,
    #[serde(default)] pub text: Option<String>,
}
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TaskChatNote {
    pub task_id: String,
    pub title: String,
    pub text: String,
}
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskChatResult { pub agent_id: String, pub session_id: String }
/// 일반 에이전트 열기. 렌더러가 웹 상태판의 지시를 받아 탭을 마련한 뒤 넘긴다.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OfficeAgentRequest {
    /// 첫 프롬프트(웹에서 쓴 지시).
    pub prompt: String,
    /// 작업 폴더(절대 경로). 없으면 홈.
    #[serde(default)] pub cwd: Option<String>,
    pub agent: WorkAgent,
    #[serde(default)] pub cols: Option<u16>,
    #[serde(default)] pub rows: Option<u16>,
}
/// 토의 참가자 세션 열기. 토의·역할·프로필은 네이티브가 저장소에서 읽는다.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DiscussionSessionRequest {
    pub discussion_id: String,
    /// 참가자(캐릭터) agentId.
    pub agent_id: String,
    #[serde(default)] pub cols: Option<u16>,
    #[serde(default)] pub rows: Option<u16>,
    /// 첫 프롬프트 끝에 붙일 이번 차례 지시(실행기가 만든다). 세션은 늘 차례와 함께 연다.
    pub turn: String,
    /// 첫 프롬프트 언어(`ko`·`en`). 실행기가 차례 지시와 같은 언어를 싣는다. 없으면 화면 언어 설정을 따른다.
    #[serde(default)] pub lang: Option<String>,
}
/// 발언을 어떻게 받는가. CLI에서 정해진다(`discussion_session::collection_mode`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum DiscussionCollection {
    /// `office-discuss say`로 제출한다.
    Submit,
    /// 턴의 마지막 응답이 발언이다(Claude 전사·Codex Stop 훅).
    LastReply,
}
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscussionSessionResult {
    /// 토의 세션 agentId(`discuss-<토의 id>.<참가자>`).
    pub agent_id: String,
    pub session_id: String,
    /// 첫 프롬프트를 넣은 시각(epoch ms). 첫 프롬프트에 차례 지시를 실었다면 그 발언 수집의 `since`다.
    pub submitted_at: u64,
    pub collection: DiscussionCollection,
    /// 관찰 훅이 붙었는가. 거짓이면 턴 종료 신호가 오지 않는다.
    pub observed: bool,
}
/// 한 차례의 발언 수집. `since`(그 차례를 보낸 시각, epoch ms) 전 것은 지난 차례다.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DiscussionCollectRequest {
    /// 토의 세션 agentId.
    pub agent_id: String,
    pub session_id: String,
    pub cli: WorkCli,
    pub since: u64,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum DiscussionUtteranceSource { Submitted, LastReply }
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CollectedUtterance {
    pub text: String,
    pub source: DiscussionUtteranceSource,
}
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum JudgeCli { #[default] Claude, Codex, Pi }
/// Claude만 세션을 이어 간다. Codex·Pi는 매번 독립된 호출이다.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AutoRunJudgeRequest {
    #[serde(default)] pub cli: JudgeCli,
    pub session_id: String,
    pub resume: bool,
    pub prompt: String,
    #[serde(default)] pub model: Option<String>,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AutoRunDecision { Next, Followup, Wait, Stop }
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoRunJudgeResult {
    pub decision: AutoRunDecision,
    pub message: String,
    pub note: String,
    /// `wait`일 때 몇 분 뒤에 확인할지. 다른 결정이면 무시한다.
    #[serde(default, skip_serializing_if = "Option::is_none")] pub wait_minutes: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub cost_usd: Option<f64>,
}

// ── 캐릭터 설정 변경·채용 제안 (`office-character`) ──────────────────────────
// TS `src/shared/types/characterProposal.ts` 미러.

/// 키 부재(`None`)와 명시적 `null`(`Some(None)`)을 구분해 역직렬화한다.
fn deserialize_double_option<'de, T, D>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: serde::Deserializer<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}

/// 키 부재(`None`)와 명시적 `null`(`Some(Value::Null)`)을 구분해 역직렬화한다.
fn deserialize_optional_json_value<'de, D>(
    deserializer: D,
) -> Result<Option<serde_json::Value>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    serde_json::Value::deserialize(deserializer).map(Some)
}

/// 제안 종류. TS `CharacterProposalKind` 미러.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CharacterProposalKind {
    #[serde(rename = "self")]
    SelfEdit,
    New,
}

/// 제안 상태. TS `CharacterProposalStatus` 미러.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CharacterProposalStatus {
    Pending,
    Applied,
    Rejected,
    Superseded,
}

/// 첨부 이미지 슬롯. TS `CharacterImageKind` 미러.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CharacterImageKind {
    Portrait,
    Sprite,
    Minimi,
}

impl CharacterImageKind {
    pub fn as_str(self) -> &'static str {
        match self {
            CharacterImageKind::Portrait => "portrait",
            CharacterImageKind::Sprite => "sprite",
            CharacterImageKind::Minimi => "minimi",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "portrait" => Some(CharacterImageKind::Portrait),
            "sprite" => Some(CharacterImageKind::Sprite),
            "minimi" => Some(CharacterImageKind::Minimi),
            _ => None,
        }
    }
}

/// 첨부 이미지 출처. TS `CharacterImageSource` 미러.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CharacterImageSource {
    File,
    Codex,
    Bundle,
}

/// 첨부 이미지 상태. TS `CharacterImageState` 미러.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CharacterImageState {
    Ready,
    Generating,
    Failed,
}

/// 필드·이미지 하나에 대한 사람의 결정. TS `CharacterFieldDecision` 미러.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CharacterFieldDecision {
    Applied,
    Edited,
    Rejected,
}

/// 제안할 수 있는 프로필 필드 집합. TS `CharacterProposalFields` 미러.
/// `Option<Option<T>>` 필드는 `None`=미제안(생략), `Some(None)`=비우기(`null`), `Some(Some(v))`=값 설정.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CharacterProposalFields {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "deserialize_double_option")]
    pub personality_prompt: Option<Option<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "deserialize_double_option")]
    pub archetype: Option<Option<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "deserialize_double_option")]
    pub colors: Option<Option<ColorOverrides>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seed: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "deserialize_double_option")]
    pub keyboard_sound: Option<Option<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "deserialize_double_option")]
    pub portrait_request: Option<Option<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "deserialize_double_option")]
    pub sprite_request: Option<Option<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "deserialize_double_option")]
    pub minimi_request: Option<Option<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "deserialize_double_option")]
    pub cwd: Option<Option<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "deserialize_double_option")]
    pub startup_command: Option<Option<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "deserialize_double_option")]
    pub shell: Option<Option<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "deserialize_double_option")]
    pub default_agent: Option<Option<WorkAgent>>,
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "deserialize_double_option")]
    pub default_role_id: Option<Option<String>>,
    /// 예전 셸 캐릭터 플래그(`shellAssist`). 그 플래그가 없어져 읽기만 하고 버린다
    /// (남은 제안 파일이 `deny_unknown_fields`에 걸리지 않게).
    #[serde(rename = "shellAssist", default, skip_serializing)]
    pub legacy_shell_assist: Option<bool>,
}

impl CharacterProposalFields {
    pub fn is_empty(&self) -> bool {
        self.name.is_none()
            && self.role.is_none()
            && self.personality_prompt.is_none()
            && self.archetype.is_none()
            && self.colors.is_none()
            && self.seed.is_none()
            && self.keyboard_sound.is_none()
            && self.portrait_request.is_none()
            && self.sprite_request.is_none()
            && self.minimi_request.is_none()
            && self.cwd.is_none()
            && self.startup_command.is_none()
            && self.shell.is_none()
            && self.default_agent.is_none()
            && self.default_role_id.is_none()
    }
}

/// 제안에 붙은 이미지 첨부 하나. TS `CharacterProposalImage` 미러.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CharacterProposalImage {
    pub kind: CharacterImageKind,
    pub source: CharacterImageSource,
    pub state: CharacterImageState,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prompt: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    pub updated_at: u64,
}

/// 필드·이미지 하나의 처리 결과. TS `CharacterProposalFieldResult` 미러.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CharacterProposalFieldResult {
    pub decision: CharacterFieldDecision,
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "deserialize_optional_json_value")]
    pub applied_value: Option<serde_json::Value>,
}

/// 캐릭터 설정 변경·채용 제안 한 건. TS `CharacterProposal` 미러.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CharacterProposal {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub proposer_agent_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub proposer_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_machine: Option<String>,
    pub kind: CharacterProposalKind,
    #[serde(default)]
    pub fields: CharacterProposalFields,
    #[serde(default)]
    pub images: Vec<CharacterProposalImage>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    pub status: CharacterProposalStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub field_results: Option<std::collections::BTreeMap<String, CharacterProposalFieldResult>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub created_agent_id: Option<String>,
    pub created_at: u64,
    pub updated_at: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resolved_at: Option<u64>,
}

/// 디스크 저장 파일(`character-proposals/proposals.json`) 루트. TS `CharacterProposalsFile` 미러.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CharacterProposalsFile {
    pub version: u32,
    #[serde(default)]
    pub proposals: Vec<CharacterProposal>,
}

impl CharacterProposalsFile {
    pub fn empty() -> Self {
        Self { version: 1, proposals: Vec::new() }
    }
}
