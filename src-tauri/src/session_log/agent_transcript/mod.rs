// src-tauri/src/session_log/agent_transcript/mod.rs
//
// 에이전트 CLI가 스스로 남기는 전사(JSONL)를 세션 로그로 끌어오는 경로.
//
// **왜 필요한가**: Claude Code(v2.1.x)와 Codex는 시작 즉시 대체 화면
// (`CSI ?1049h`)으로 들어간다. PTY 전사(transcript.rs)는 대체 화면 안을
// 기록하지 않으므로 -- 전면 재그리기 덩어리라 기록해도 못 읽는다 -- 에이전트
// 대화가 통째로 마커 두 줄로 남았다. 그런데 두 CLI 모두 자기 대화를 완전한
// JSONL로 이미 남긴다. 화면을 긁을 이유가 없다: 그 파일을 tail 해서 읽을 수
// 있는 줄로 바꿔 같은 세션 로그에 끼워 넣는다.
//
//   PTY 전사      → 사람이 친 셸 명령, 도구 출력, 전체 화면 앱 마커
//   JSONL 전사    → 사용자 프롬프트, 에이전트 응답, 도구 호출/결과  ← 이 모듈
//
// 어떤 실패도 세션이나 로그를 막지 않는다. 파일이 없으면 아무 일도 없고,
// 파싱이 깨진 줄은 조용히 건너뛴다.

pub mod agy;
pub mod claude;
pub mod codex;
pub mod pi;

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use base64::Engine as _;
use serde::{Deserialize, Serialize};

/// 한 번에 읽어 들이는 최대 바이트. 에이전트가 거대한 도구 결과를 한 번에
/// 쏟아도 기록 스레드가 한 틱에 묶이지 않게 한다(다음 틱에 이어 읽는다).
const MAX_READ_PER_TICK: u64 = 2 * 1024 * 1024;
/// 렌더한 값 하나의 문자 상한. 도구 결과 전문을 그대로 옮기면 로그가 원본
/// JSONL보다 커진다 -- 회고에 필요한 만큼만 남기고 자른다.
pub(crate) const MAX_VALUE_CHARS: usize = 1200;
/// 도구 결과에서 남길 줄 수 상한.
pub(crate) const MAX_VALUE_LINES: usize = 24;

/// 웹 채팅 프레임의 문자 상한. 로그와 달리 "펼치면 전문이 보인다"가 목적이라
/// 훨씬 넉넉하다 — 클라이언트가 접기/펼치기로 화면 점유를 관리한다.
/// 상한 산정: 폰이 들고 있는 항목 수(웹 `LOG_KEEP` 2000) × 이 한도가 최악의
/// 메모리지만, 항목 대부분은 수백 자라 실제로는 수 MB에 그친다.
pub const MAX_WEB_VALUE_CHARS: usize = 16_000;
/// 웹 채팅 프레임의 줄 수 상한.
pub const MAX_WEB_VALUE_LINES: usize = 240;

/// 백필(웹 채팅·대화 보기 진입)에서 파일 끝에서부터 거슬러 읽는 최대 바이트.
/// 긴 세션 전사도 대개 수 MB라 이 안에 세션 전체가 들어온다.
pub const BACKFILL_MAX_BYTES: u64 = 8 * 1024 * 1024;
/// 백필로 돌려주는 최대 항목 수(가장 최근 것부터 남긴다). 수집기 버퍼(`webdash::log`의
/// `MAX_ITEMS`)와 같다.
pub const BACKFILL_MAX_ITEMS: usize = 2000;
/// 백필 창 안에 사람이 친 프롬프트가 없을 때 거슬러 읽는 최대 바이트.
pub const BACKFILL_SEARCH_MAX_BYTES: u64 = 32 * 1024 * 1024;

// ── 구조화된 채팅 항목 ────────────────────────────────────────────────
//
// `TranscriptSource::parse`가 JSONL 한 줄을 이 항목들로 바꾸고,
// `format_items`가 그것을 로그 줄로 되돌린다. 포맷 결합(claude/codex/agy/pi JSONL
// 스키마)이 한 곳에만 남는다는 것이 이 분리의 목적이며, 웹 상태판·앱 대화 보기
// (`webdash::log`)도 같은 항목을 쓴다.

/// 항목의 화자.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ItemRole {
    User,
    Assistant,
}

/// 항목의 종류. thinking·서명 블롭은 애초에 항목이 되지 않는다.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ItemKind {
    Text,
    ToolUse,
    ToolResult,
    /// 대화에 실린 이미지(붙여 넣은 그림, 도구가 읽은 이미지 파일). 세션 로그에는 남기지
    /// 않고 웹 상태판·앱 대화 보기에서만 쓴다. `image`는 직렬화하지 않는다.
    Image,
}

/// 웹에서 보일 수 있는 이미지 형식. SVG는 스크립트를 품을 수 있어 받지 않는다.
pub const IMAGE_MEDIA_TYPES: [&str; 4] = ["image/png", "image/jpeg", "image/gif", "image/webp"];

/// 전사에 인라인으로 실렸거나 전사 옆에 저장된 이미지 하나.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ItemImage {
    pub media_type: String,
    data: ImageData,
    /// 그림이 온 파일 경로나 URL(도구가 읽은 파일, 붙여 넣은 파일). 전사가 알려 줄 때만 있다.
    pub source: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum ImageData {
    Base64(String),
    File { root: PathBuf, path: PathBuf },
}

impl ItemImage {
    fn supported_media_type(media_type: &str) -> Option<String> {
        let media_type = media_type.trim().to_ascii_lowercase();
        let media_type = if media_type == "image/jpg" { "image/jpeg".to_string() } else { media_type };
        IMAGE_MEDIA_TYPES.contains(&media_type.as_str()).then_some(media_type)
    }

    /// `media_type`이 받는 형식이고 본문이 있으면 만든다.
    pub fn new(media_type: &str, data: &str) -> Option<Self> {
        let media_type = Self::supported_media_type(media_type)?;
        let data = data.trim();
        (!data.is_empty()).then(|| Self { media_type, data: ImageData::Base64(data.to_string()), source: None })
    }

    /// `data:image/png;base64,....` 꼴(Codex `input_image`).
    pub fn from_data_url(url: &str) -> Option<Self> {
        let rest = url.strip_prefix("data:")?;
        let (meta, data) = rest.split_once(',')?;
        let media_type = meta.strip_suffix(";base64")?;
        Self::new(media_type, data)
    }

    fn from_local_file(media_type: &str, root: &Path, path: PathBuf) -> Option<Self> {
        let media_type = Self::supported_media_type(media_type)?;
        if !root.is_absolute() || !path.starts_with(root) {
            return None;
        }
        let source = Some(path.to_string_lossy().into_owned());
        Some(Self { media_type, data: ImageData::File { root: root.to_path_buf(), path }, source })
    }

    /// 미리보기를 실제로 쌓을 때만 읽는다(텍스트 로그와 이미지 비표시 모드에서는 읽지 않는다).
    pub fn read_bytes(&self, max_bytes: usize) -> Option<Vec<u8>> {
        let bytes = match &self.data {
            ImageData::Base64(data) => {
                let engine = base64::engine::general_purpose::STANDARD;
                engine.decode(data)
                    .or_else(|_| engine.decode(data.split_ascii_whitespace().collect::<String>()))
                    .ok()?
            }
            ImageData::File { root, path } => {
                let bytes = read_image_file(root, path, max_bytes)?;
                // 로컬 파일은 MIME 선언만 믿고 웹으로 내보내지 않는다.
                if !matches_image_type(&self.media_type, &bytes) {
                    return None;
                }
                bytes
            }
        };
        (!bytes.is_empty() && bytes.len() <= max_bytes).then_some(bytes)
    }
}

pub(crate) fn matches_image_type(media_type: &str, bytes: &[u8]) -> bool {
    match media_type {
        "image/png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        "image/jpeg" => bytes.starts_with(b"\xff\xd8\xff"),
        "image/gif" => bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a"),
        "image/webp" => bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP"),
        _ => false,
    }
}

fn read_image_file(root: &Path, path: &Path, max_bytes: usize) -> Option<Vec<u8>> {
    let root = root.canonicalize().ok()?;
    let path = path.canonicalize().ok()?;
    if !path.starts_with(&root) || !path.is_file() {
        return None;
    }
    let mut open = std::fs::OpenOptions::new();
    open.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        open.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let file = open.open(path).ok()?;
    let meta = file.metadata().ok()?;
    if !meta.is_file() || meta.len() > max_bytes as u64 {
        return None;
    }
    let mut bytes = Vec::new();
    file.take((max_bytes as u64).saturating_add(1)).read_to_end(&mut bytes).ok()?;
    Some(bytes)
}

/// 도구 호출 id → 그 호출이 연 그림 경로. 결과(그림)는 호출과 다른 줄에 실리므로 소스가 들고 있다
/// (Claude `Read`의 `file_path`, Codex `view_image`의 `path`). 최근 것만 남긴다.
#[derive(Default)]
pub struct ImagePaths(std::sync::Mutex<std::collections::VecDeque<(String, String)>>);

impl ImagePaths {
    const KEEP: usize = 64;

    pub fn remember(&self, call_id: &str, path: &str) {
        if call_id.is_empty() || path.trim().is_empty() {
            return;
        }
        let mut paths = self.0.lock().unwrap();
        paths.retain(|(id, _)| id != call_id);
        paths.push_back((call_id.to_string(), path.trim().to_string()));
        while paths.len() > Self::KEEP {
            paths.pop_front();
        }
    }

    pub fn get(&self, call_id: &str) -> Option<String> {
        self.0.lock().unwrap().iter().find(|(id, _)| id == call_id).map(|(_, p)| p.clone())
    }
}

/// JSON 객체에서 문자열 필드를 꺼낸다. 없거나 문자열이 아니면 빈 문자열.
pub(crate) fn str_of<'a>(v: &'a serde_json::Value, key: &str) -> &'a str {
    v.get(key).and_then(serde_json::Value::as_str).unwrap_or("")
}

/// 그림 항목들에 차례로 출처를 붙인다(이미 있는 것은 건너뛴다). 남는 출처는 버린다.
pub(crate) fn attach_sources(items: &mut [TranscriptItem], sources: impl IntoIterator<Item = String>) {
    let mut sources = sources.into_iter();
    for image in items.iter_mut().filter_map(|i| i.image.as_mut()).filter(|i| i.source.is_none()) {
        match sources.next() {
            Some(source) => image.source = Some(source),
            None => break,
        }
    }
}

/// 전사 한 조각(= 채팅 버블 하나 / 로그 블록 하나).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptItem {
    pub role: ItemRole,
    pub kind: ItemKind,
    /// 본문. **자르지 않은 원문**이다 — 로그 포매터가 `block`에서 한 번만
    /// 자르고(이중 클램프는 "… (이하 생략)"를 두 번 붙인다), 와이어로 나갈
    /// 때는 호출자가 `clamped()`로 자른다.
    pub text: String,
    /// 도구 이름. `ToolUse`인데 이름이 없으면 "이름 없는 활동 줄"이다
    /// (codex의 서브에이전트 활동 — 로그에서 `⤷ …` 한 줄로 나간다).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_name: Option<String>,
    #[serde(default)]
    pub is_error: bool,
    /// 서브에이전트(sidechain) 대화인가. 로그에서는 `⤷` 표식이 붙는다.
    #[serde(default)]
    pub sidechain: bool,
    /// `Image` 항목의 이미지. 직렬화하지 않는다(웹은 따로 받은 id로 내려받는다).
    #[serde(skip)]
    pub image: Option<ItemImage>,
}

impl TranscriptItem {
    pub fn speech(role: ItemRole, text: impl Into<String>) -> Self {
        Self {
            role,
            kind: ItemKind::Text,
            text: text.into(),
            tool_name: None,
            is_error: false,
            sidechain: false,
            image: None,
        }
    }

    pub fn tool_use(name: Option<String>, text: impl Into<String>) -> Self {
        Self {
            role: ItemRole::Assistant,
            kind: ItemKind::ToolUse,
            text: text.into(),
            tool_name: name,
            is_error: false,
            sidechain: false,
            image: None,
        }
    }

    pub fn tool_result(text: impl Into<String>, is_error: bool) -> Self {
        Self {
            role: ItemRole::User,
            kind: ItemKind::ToolResult,
            text: text.into(),
            tool_name: None,
            is_error,
            sidechain: false,
            image: None,
        }
    }

    pub fn image(role: ItemRole, image: ItemImage) -> Self {
        Self {
            role,
            kind: ItemKind::Image,
            text: String::new(),
            tool_name: None,
            is_error: false,
            sidechain: false,
            image: Some(image),
        }
    }

    pub fn with_sidechain(mut self, side: bool) -> Self {
        self.sidechain = side;
        self
    }

    /// 와이어로 내보내기 전 본문을 자른다(로그의 `block`과 같은 규칙).
    pub fn clamped(mut self) -> Self {
        self.text = clamp_value(&self.text).join("\n");
        self
    }

    /// 웹 채팅 프레임용 클램프. 로그 한도(1200자/24줄)로 자르면 브라우저에서
    /// 펼쳐도 원문이 없다 — 잘린 뒤라 되살릴 곳이 없기 때문이다. 그래서 웹은
    /// 별도의 넉넉한 한도를 쓰고, 접기/펼치기는 클라이언트가 한다.
    pub fn clamped_for_web(mut self) -> Self {
        self.text = clamp_value_with(&self.text, MAX_WEB_VALUE_CHARS, MAX_WEB_VALUE_LINES)
            .join("\n");
        self
    }
}

/// 항목들 → 세션 로그 줄들. **문자열 수준에서 예전 `render`와 동일해야 한다**
/// (기존 세션 로그 픽스처 테스트가 그 계약을 핀으로 박아 둔다).
pub fn format_items(items: &[TranscriptItem]) -> Vec<String> {
    items.iter().flat_map(format_item).collect()
}

fn format_item(item: &TranscriptItem) -> Vec<String> {
    let mark = |glyph: &str| {
        if item.sidechain {
            format!("⤷ {glyph}")
        } else {
            glyph.to_string()
        }
    };
    match item.kind {
        ItemKind::Text => {
            let glyph = match item.role {
                ItemRole::User => "▶ 사용자:",
                ItemRole::Assistant => "⏺ 에이전트:",
            };
            block(&mark(glyph), &item.text)
        }
        ItemKind::ToolUse => match &item.tool_name {
            Some(name) => block(&mark(&format!("⚒ {name}:")), &item.text),
            // 이름 없는 활동 줄 — 표식만 앞에 두고 본문을 그대로 흘린다.
            None => {
                let prefix = mark("");
                let prefix = prefix.trim_end();
                if prefix.is_empty() {
                    clamp_value(&item.text)
                } else {
                    block(prefix, &item.text)
                }
            }
        },
        // 세션 로그는 글로 읽는 회고 자료다 — 이미지는 남기지 않는다(예전과 같다).
        ItemKind::Image => Vec::new(),
        ItemKind::ToolResult => {
            let glyph = if item.is_error {
                "⇤ 결과(오류):"
            } else {
                "⇤ 결과:"
            };
            block(&mark(glyph), &item.text)
        }
    }
}

/// 훅이 알려 준 "지금 이 캐릭터가 쓰고 있는 네이티브 세션" 스냅샷.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AgentSessionSnapshot {
    pub session_id: String,
    /// 훅 body의 cwd(세션 도중 폴더가 바뀌었을 수 있다).
    pub cwd: Option<String>,
    /// 훅 body의 `transcript_path` — CLI가 **직접 알려 준** JSONL 절대 경로.
    /// 있으면 이게 정답이다: 사용자가 `CLAUDE_CONFIG_DIR`을 어디로 옮겼든
    /// 실제로 쓰고 있는 파일이라 경로를 추측할 필요가 없다.
    pub transcript_path: Option<String>,
    /// 훅이 이 세션을 마지막으로 기록한 시각(유닉스 ms). 터미널 세션 시작 뒤라면 그
    /// 터미널에서 도는 세션이 맞다 — 전사가 아직 안 쓰였어도(리줌 직후) 믿는다.
    pub reported_ms: Option<u64>,
}

/// 에이전트별 "지금 이 캐릭터가 쓰고 있는 네이티브 세션"을 알려주는 조회기.
/// 프로덕션 구현은 `ClaudeResumeStore`(훅이 채운다).
pub trait AgentSessionLookup: Send + Sync {
    /// 모르면 None.
    fn latest_session(&self, agent_id: &str) -> Option<AgentSessionSnapshot>;
}

/// 전사 파일 한 종류(= CLI 한 종류)를 다루는 소스.
pub trait TranscriptSource: Send + Sync {
    /// 사람이 읽을 소스 이름(마커에 쓴다).
    fn label(&self) -> &'static str;
    /// 지금 이 세션에 붙은 전사 파일. 없거나 모르면 None.
    fn locate(&mut self, agent_id: &str, cwd: &str) -> Option<PathBuf>;
    /// JSONL 한 줄 → 구조화된 항목들. 남길 것이 없으면 빈 벡터.
    /// **포맷 결합(claude/codex 스키마)은 이 함수 하나에만 있다.**
    fn parse(&self, raw: &str) -> Vec<TranscriptItem>;
    /// 전사 밖에 저장된 미디어를 참조하는 소스는 대화 보기에서 실제 전사 경로도 받는다.
    fn parse_for_chat(&self, raw: &str, _transcript: &Path) -> Vec<TranscriptItem> {
        self.parse(raw)
    }
    /// 터미널 세션이 `since_ms`(유닉스 ms)에 시작했을 때 붙을 전사 파일. 기본은
    /// `locate`가 찾은 파일이 그 뒤에 쓰였을 때만 — 셸을 다시 띄웠는데 새 CLI 세션이
    /// 아직 아무것도 안 썼으면 앞 세션 파일(같은 폴더의 옛 Codex rollout, 훅 저장소에
    /// 남은 옛 Claude 세션)을 지금 대화처럼 붙이지 않는다.
    fn locate_since(&mut self, agent_id: &str, cwd: &str, since_ms: Option<u64>) -> Option<PathBuf> {
        let path = self.locate(agent_id, cwd)?;
        written_since(&path, since_ms).then_some(path)
    }
    /// JSONL 한 줄 → 로그 줄들. 기본 구현이 `parse` + 포매터라 로그와 채팅이
    /// 절대 어긋나지 않는다(테스트용 가짜 소스만 이걸 덮어쓴다).
    fn render(&self, raw: &str) -> Vec<String> {
        format_items(&self.parse(raw))
    }
}

/// `path`가 `since_ms`(유닉스 ms) 이후에 쓰였는가. 기준이 없으면 늘 참, 파일을 못 보면 거짓.
pub(crate) fn written_since(path: &Path, since_ms: Option<u64>) -> bool {
    let Some(since) = since_ms else {
        return true;
    };
    std::fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .is_some_and(|d| d.as_millis() as u64 >= since)
}

/// 세션 로그에 남기는 전사 연결 마커. 지난 업무의 대화 로그(`webdash::task_log`)가
/// 이 줄로 그 터미널 세션이 붙었던 전사 파일을 되찾는다 — 형식을 바꾸면 `parse_link_marker`도 함께 바꾼다.
pub fn link_marker(label: &str, path: &Path) -> String {
    format!("[{label} 전사 연결: {}]", path.to_string_lossy())
}

/// `link_marker` 한 줄 → (소스 이름, 전사 경로). 마커가 아니면 None.
pub fn parse_link_marker(line: &str) -> Option<(&str, &str)> {
    let inner = line.trim_end().strip_prefix('[')?.strip_suffix(']')?;
    let (label, path) = inner.split_once(" 전사 연결: ")?;
    let ok_label = !label.is_empty() && label.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    (ok_label && !path.is_empty()).then_some((label, path))
}

/// 전사 파일 하나를 끝에서 `max_bytes`까지 거슬러 읽어 항목으로 바꾼다(지난 업무의 대화 로그).
/// 두 번째 값은 파일 전체를 읽었는가.
pub fn read_file_items(source: &dyn TranscriptSource, path: &Path, max_bytes: u64) -> (Vec<TranscriptItem>, bool) {
    let Some((chunk, from_start)) = read_tail(path, max_bytes.max(1)) else {
        return (Vec::new(), true);
    };
    let mut out = Vec::new();
    for line in complete_lines(&chunk, from_start) {
        out.extend(source.parse_for_chat(line, path));
    }
    (out, from_start)
}

/// 파일 하나를 어디까지 읽었는지.
struct Tail {
    offset: u64,
    /// 아직 개행이 오지 않은 마지막 조각.
    partial: String,
}

/// 소스들을 주기적으로 tail 해서 새 줄을 뽑아내는 수집기. 시계·파일시스템
/// 접근만 하고 쓰기는 호출자(기록 스레드)가 한다 -- 테스트가 틱을 직접 돌린다.
pub struct TranscriptTailer {
    agent_id: String,
    cwd: String,
    sources: Vec<Box<dyn TranscriptSource>>,
    tails: HashMap<PathBuf, Tail>,
    /// 소스별로 지금 붙어 있는 파일(바뀌면 마커를 남긴다).
    current: HashMap<&'static str, PathBuf>,
    /// 터미널 세션 시작 시각(유닉스 ms). 그 전에 마지막으로 쓰인 전사는 앞 세션 것이다.
    since_ms: Option<u64>,
}

impl TranscriptTailer {
    pub fn new(agent_id: &str, cwd: &str, sources: Vec<Box<dyn TranscriptSource>>) -> Self {
        Self {
            agent_id: agent_id.to_string(),
            cwd: cwd.to_string(),
            sources,
            tails: HashMap::new(),
            current: HashMap::new(),
            since_ms: None,
        }
    }

    /// 터미널 세션 시작 시각(`TranscriptSource::locate_since`). 모르면(입양한 세션 등) None.
    pub fn with_since(mut self, since_ms: Option<u64>) -> Self {
        self.since_ms = since_ms;
        self
    }

    pub fn is_empty(&self) -> bool {
        self.sources.is_empty()
    }

    /// 한 틱 분량을 읽어 새로 확정된 줄들을 돌려준다.
    ///
    /// 처음 만난 파일은 **끝에서부터** 읽는다. 앱이 이미 한참 돌던 세션에
    /// 붙었을 때 과거 대화 전체를 로그에 다시 쏟지 않기 위함이다 -- 대신
    /// 원본 경로를 한 줄 남겨 그쪽을 찾아갈 수 있게 한다.
    pub fn tick(&mut self) -> Vec<String> {
        self.tick_with(
            |source, raw, _| source.render(raw),
            |label, path| Some(link_marker(label, path)),
        )
    }

    /// 같은 틱을 **구조화된 항목**으로 받는다(웹 채팅 뷰). 연결 마커는 로그
    /// 전용이라 여기서는 나오지 않는다.
    pub fn tick_items(&mut self) -> Vec<TranscriptItem> {
        self.tick_with(|source, raw, path| source.parse_for_chat(raw, path), |_, _| None)
    }

    /// 지금 어떤 전사 파일에라도 붙어 있는가(없으면 채팅화 불가 = 터미널 폴백).
    pub fn has_target(&self) -> bool {
        !self.current.is_empty()
    }

    /// 지금 붙어 있는 전사 파일들(정렬 — 호출자가 "바뀌었는가"를 비교한다).
    pub fn targets(&self) -> Vec<PathBuf> {
        let mut v: Vec<PathBuf> = self.current.values().cloned().collect();
        v.sort();
        v
    }

    /// 지금 세션 전사의 **최근 항목**. 붙은 파일이 여럿이면(예: 같은 폴더의 옛 Codex
    /// 스레드와 새 Claude 세션) 가장 최근에 쓰인 파일 하나만 본다 — 새 세션을 열면
    /// 이전 세션 대화는 보이지 않는다. 파일 끝에서 `max_bytes`만큼 거슬러 읽어
    /// 파싱하고 마지막 `max_items`개만 남긴다. 그 안에 사람이 친 프롬프트가 없으면
    /// (도구 결과·요청 덩어리가 큰 세션) 창을 넓혀 `BACKFILL_SEARCH_MAX_BYTES`까지
    /// 거슬러 읽고, 마지막 프롬프트는 항목 상한에 밀려도 맨 앞에 남긴다.
    /// tick 계열이 파일을 찾은 뒤에 부른다(그 전에는 붙은 파일이 없어 빈 결과다).
    pub fn backfill(&mut self, max_bytes: u64, max_items: usize) -> Vec<TranscriptItem> {
        let newest = self
            .current
            .iter()
            .max_by_key(|(_, path)| std::fs::metadata(path).and_then(|m| m.modified()).ok())
            .map(|(label, path)| (*label, path.clone()));
        let Some((label, path)) = newest else {
            return Vec::new();
        };
        let Some(source) = self.sources.iter().find(|s| s.label() == label) else {
            return Vec::new();
        };
        let mut window = max_bytes.max(1);
        let mut out;
        loop {
            out = Vec::new();
            let Some((chunk, from_start)) = read_tail(&path, window) else {
                return Vec::new();
            };
            for line in complete_lines(&chunk, from_start) {
                out.extend(source.parse_for_chat(line, &path));
            }
            if from_start || window >= BACKFILL_SEARCH_MAX_BYTES {
                break;
            }
            // 창 시작이 이미지 base64 한가운데를 잘랐으면 그 이미지가 빠진다 — 넓혀서 다시 읽는다.
            if last_prompt(&out).is_some() && !cut_inside_blob(&chunk) {
                break;
            }
            window = window.saturating_mul(4).min(BACKFILL_SEARCH_MAX_BYTES);
        }
        keep_recent(out, max_items)
    }

    fn tick_with<T>(
        &mut self,
        mut convert: impl FnMut(&dyn TranscriptSource, &str, &Path) -> Vec<T>,
        mut marker: impl FnMut(&str, &Path) -> Option<T>,
    ) -> Vec<T> {
        let mut out = Vec::new();
        // sources를 &mut로 쓰면서 self의 다른 필드도 건드려야 해서 잠시 꺼낸다.
        let mut sources = std::mem::take(&mut self.sources);
        for source in sources.iter_mut() {
            let label = source.label();
            let Some(path) = source.locate_since(&self.agent_id, &self.cwd, self.since_ms) else {
                // 붙어 있던 파일이 더는 이 세션 것이 아니다(새 CLI 세션이 아직 안 썼다,
                // CLI가 바뀌었다). 붙잡고 있으면 끝난 대화가 진행 중처럼 보인다 — 뗀다.
                self.current.remove(label);
                continue;
            };
            let known = self.current.get(label) == Some(&path);
            if !known {
                let start = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
                self.current.insert(label, path.clone());
                self.tails.entry(path.clone()).or_insert(Tail {
                    offset: start,
                    partial: String::new(),
                });
                out.extend(marker(label, &path));
            }
            self.read_new(&path, source.as_ref(), &mut convert, &mut out);
        }
        self.sources = std::mem::take(&mut sources);
        out
    }

    fn read_new<T>(
        &mut self,
        path: &Path,
        source: &dyn TranscriptSource,
        convert: &mut impl FnMut(&dyn TranscriptSource, &str, &Path) -> Vec<T>,
        out: &mut Vec<T>,
    ) {
        let Some(tail) = self.tails.get_mut(path) else {
            return;
        };
        let Ok(meta) = std::fs::metadata(path) else {
            return;
        };
        let len = meta.len();
        if len < tail.offset {
            // 파일이 줄었다(교체·회전). 처음부터 다시 읽는 대신 끝으로 옮긴다.
            tail.offset = len;
            tail.partial.clear();
            return;
        }
        if len == tail.offset {
            return;
        }
        let Ok(file) = std::fs::File::open(path) else {
            return;
        };
        let mut reader = BufReader::new(file);
        if reader.seek(SeekFrom::Start(tail.offset)).is_err() {
            return;
        }
        let budget = (len - tail.offset).min(MAX_READ_PER_TICK);
        let mut read = 0u64;
        let mut buf = Vec::new();
        while read < budget {
            buf.clear();
            match reader.read_until(b'\n', &mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    read += n as u64;
                    let chunk = String::from_utf8_lossy(&buf);
                    if buf.last() != Some(&b'\n') {
                        // 아직 쓰이는 중인 마지막 줄 -- 다음 틱에 이어 붙인다.
                        tail.partial.push_str(&chunk);
                        break;
                    }
                    let line = if tail.partial.is_empty() {
                        chunk.into_owned()
                    } else {
                        let mut whole = std::mem::take(&mut tail.partial);
                        whole.push_str(&chunk);
                        whole
                    };
                    let line = line.trim_end_matches(['\n', '\r']);
                    if !line.is_empty() {
                        out.extend(convert(source, line, path));
                    }
                }
                Err(_) => break,
            }
        }
        tail.offset += read;
    }
}

/// 사람이 친 마지막 프롬프트(서브에이전트가 아닌 사용자 발화)의 위치.
fn last_prompt(items: &[TranscriptItem]) -> Option<usize> {
    items
        .iter()
        .rposition(|i| i.role == ItemRole::User && i.kind == ItemKind::Text && !i.sidechain)
}

/// 마지막 `max_items`개를 남기되, 잘려 나갈 마지막 프롬프트는 맨 앞에 붙여 둔다.
fn keep_recent(mut items: Vec<TranscriptItem>, max_items: usize) -> Vec<TranscriptItem> {
    if items.len() <= max_items {
        return items;
    }
    let cut = items.len() - max_items;
    let prompt = last_prompt(&items).filter(|&i| i < cut).map(|i| items[i].clone());
    items.drain(..cut);
    if let Some(prompt) = prompt {
        if max_items > 0 {
            items.remove(0);
        }
        items.insert(0, prompt);
    }
    items
}

/// 파일 끝에서 최대 `max_bytes`를 거슬러 읽는다. 두 번째 값은 **파일 전체를
/// 읽었는가** — false면 첫 줄이 중간에서 잘렸을 수 있다는 뜻이다.
fn read_tail(path: &Path, max_bytes: u64) -> Option<(String, bool)> {
    let mut file = std::fs::File::open(path).ok()?;
    let len = file.metadata().ok()?.len();
    let start = len.saturating_sub(max_bytes);
    file.seek(SeekFrom::Start(start)).ok()?;
    let mut buf = Vec::with_capacity((len - start) as usize);
    file.read_to_end(&mut buf).ok()?;
    Some((String::from_utf8_lossy(&buf).into_owned(), start == 0))
}

/// 꼬리 조각의 첫(잘린) 줄이 base64 덩어리 한가운데서 시작하는가. 이미지가 실린 줄은
/// 수 MB라 창 경계가 대개 그 본문 안에 떨어진다.
fn cut_inside_blob(chunk: &str) -> bool {
    const MIN_FRAGMENT: usize = 4096;
    let fragment = chunk.split('\n').next().unwrap_or("");
    fragment.len() >= MIN_FRAGMENT
        && fragment
            .bytes()
            .take(512)
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'='))
}

/// 꼬리 조각에서 **완전한 줄만** 골라낸다(순수 함수).
///
/// - `from_start`가 false면 첫 줄은 중간에서 잘렸을 수 있으므로 버린다.
///   (JSONL이라 잘린 줄은 어차피 파싱에 실패하지만, 운 나쁘게 파싱되는
///   조각으로 가짜 항목을 만들지 않도록 규칙으로 못 박는다.)
/// - 마지막 줄은 개행으로 끝나지 않았으면 "아직 쓰이는 중"이라 버린다.
pub fn complete_lines(chunk: &str, from_start: bool) -> Vec<&str> {
    let mut lines: Vec<&str> = chunk.split('\n').collect();
    // split('\n')의 마지막 조각은 개행 뒤의 나머지다 — 비어 있으면 파일이
    // 개행으로 끝난 것이고, 아니면 미완성 줄이다. 어느 쪽이든 버린다.
    lines.pop();
    if !from_start && !lines.is_empty() {
        lines.remove(0);
    }
    lines
        .into_iter()
        .map(|l| l.trim_end_matches('\r'))
        .filter(|l| !l.is_empty())
        .collect()
}

/// JSON 값 안의 긴 문자열은 자리표시로 바꾼 뒤 압축 JSON으로 만든다.
///
/// 도구 인자에는 암호화 블롭(Codex의 서브에이전트 `message`가 대표적이다)이나
/// 파일 전문이 그대로 들어 있다. 자르기(clamp) 전에 걸러야 한다 -- 안 그러면
/// 상한이 블롭으로 다 차서 정작 알아야 할 뒷 키들이 잘려 나간다.
pub(crate) fn compact_json_brief(v: &serde_json::Value) -> String {
    fn redact(v: &serde_json::Value) -> serde_json::Value {
        use serde_json::Value;
        const MAX_INLINE: usize = 200;
        match v {
            Value::String(s) if s.chars().count() > MAX_INLINE => {
                Value::String(format!("(생략 {}자)", s.chars().count()))
            }
            Value::Array(items) => Value::Array(items.iter().map(redact).collect()),
            Value::Object(map) => {
                Value::Object(map.iter().map(|(k, v)| (k.clone(), redact(v))).collect())
            }
            other => other.clone(),
        }
    }
    serde_json::to_string(&redact(v)).unwrap_or_default()
}

/// 여러 줄 값을 로그에 넣을 수 있게 자른다(줄 수·문자 수 둘 다).
/// **세션 로그 전용 한도**다 — 픽스처 테스트가 문자열 수준으로 핀을 박고 있어
/// 여기서 나오는 바이트는 바뀌면 안 된다.
pub(crate) fn clamp_value(text: &str) -> Vec<String> {
    clamp_value_with(text, MAX_VALUE_CHARS, MAX_VALUE_LINES)
}

/// 한도를 주입받는 클램프. 소비처마다 상한이 다르다(로그는 회고용 요약,
/// 웹 채팅은 "펼치면 전문이 보인다"가 목적).
pub(crate) fn clamp_value_with(text: &str, max_chars: usize, max_lines: usize) -> Vec<String> {
    let mut lines: Vec<String> = Vec::new();
    let mut chars = 0usize;
    let mut truncated = false;
    for raw in text.lines() {
        if lines.len() >= max_lines {
            truncated = true;
            break;
        }
        let line = raw.trim_end();
        let remaining = max_chars.saturating_sub(chars);
        if remaining == 0 {
            truncated = true;
            break;
        }
        if line.chars().count() > remaining {
            let cut: String = line.chars().take(remaining).collect();
            lines.push(cut);
            truncated = true;
            break;
        }
        chars += line.chars().count();
        lines.push(line.to_string());
    }
    if truncated {
        lines.push("… (이하 생략)".to_string());
    }
    lines
}

/// `"  들여쓴 본문"` 꼴로 접두어를 붙인다. 첫 줄에만 화살표를 두고 이어지는
/// 줄은 같은 폭으로 들여써 사람이 블록 경계를 알아볼 수 있게 한다.
pub(crate) fn block(prefix: &str, body: &str) -> Vec<String> {
    let lines = clamp_value(body);
    if lines.is_empty() {
        return Vec::new();
    }
    let mut out = Vec::with_capacity(lines.len());
    out.push(format!("{prefix} {}", lines[0]));
    let indent = " ".repeat(prefix.chars().count() + 1);
    for line in &lines[1..] {
        if line.is_empty() {
            out.push(String::new());
        } else {
            out.push(format!("{indent}{line}"));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn cut_inside_blob_spots_a_window_that_starts_inside_base64() {
        let blob = format!("{}\"}}]}}\n{{\"next\":1}}\n", "A".repeat(8000));
        assert!(cut_inside_blob(&blob));
        assert!(!cut_inside_blob("ab\"}\n{\"x\":1}\n"));
        let text = format!("{} 한글 {}\n", "word ".repeat(1000), "x");
        assert!(!cut_inside_blob(&text));
    }

    #[test]
    fn data_url_images_are_parsed_and_unknown_types_rejected() {
        let img = ItemImage::from_data_url("data:image/jpg;base64,/9j/").unwrap();
        assert_eq!(img.media_type, "image/jpeg");
        assert!(ItemImage::from_data_url("data:image/svg+xml;base64,PHN2Zz4=").is_none());
        assert!(ItemImage::from_data_url("https://x/y.png").is_none());
        assert!(ItemImage::from_data_url("data:image/png,raw").is_none());
    }

    struct EchoSource {
        path: PathBuf,
    }

    impl TranscriptSource for EchoSource {
        fn label(&self) -> &'static str {
            "echo"
        }
        fn locate(&mut self, _agent_id: &str, _cwd: &str) -> Option<PathBuf> {
            self.path.exists().then(|| self.path.clone())
        }
        fn parse(&self, raw: &str) -> Vec<TranscriptItem> {
            if raw.starts_with("skip") {
                Vec::new()
            } else {
                vec![TranscriptItem::speech(ItemRole::User, raw)]
            }
        }
        /// 이 가짜 소스만 포매터를 우회한다 — 틱 배관(오프셋·부분 줄·회전)을
        /// 글리프 없이 그대로 확인하기 위해서다.
        fn render(&self, raw: &str) -> Vec<String> {
            self.parse(raw).into_iter().map(|i| i.text).collect()
        }
    }

    fn scratch() -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "agent-office-tailer-test-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn append(path: &Path, text: &str) {
        let mut f = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)
            .unwrap();
        f.write_all(text.as_bytes()).unwrap();
    }

    fn tailer(path: &Path) -> TranscriptTailer {
        TranscriptTailer::new(
            "a1",
            "/tmp",
            vec![Box::new(EchoSource {
                path: path.to_path_buf(),
            })],
        )
    }

    #[test]
    fn existing_content_is_skipped_and_new_lines_are_tailed() {
        let dir = scratch();
        let path = dir.join("t.jsonl");
        append(&path, "old-1\nold-2\n");

        let mut t = tailer(&path);
        let first = t.tick();
        // 연결 마커만. 과거 내용은 다시 쏟지 않는다.
        assert_eq!(first.len(), 1, "{first:?}");
        assert!(first[0].contains("전사 연결"), "{first:?}");

        append(&path, "new-1\nskip-me\nnew-2\n");
        assert_eq!(t.tick(), vec!["new-1", "new-2"]);
        // 새 내용이 없으면 아무것도 내지 않는다.
        assert!(t.tick().is_empty());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn partial_line_is_held_until_newline_arrives() {
        let dir = scratch();
        let path = dir.join("t.jsonl");
        append(&path, "");
        let mut t = tailer(&path);
        t.tick();

        append(&path, "half");
        assert!(t.tick().is_empty(), "개행 전에는 내보내지 않는다");
        append(&path, "-and-half\n");
        assert_eq!(t.tick(), vec!["half-and-half"]);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn missing_file_is_not_an_error() {
        let dir = scratch();
        let mut t = tailer(&dir.join("nope.jsonl"));
        assert!(t.tick().is_empty());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn truncated_file_resets_without_replaying() {
        let dir = scratch();
        let path = dir.join("t.jsonl");
        append(&path, "a\nb\n");
        let mut t = tailer(&path);
        t.tick();
        append(&path, "c\n");
        assert_eq!(t.tick(), vec!["c"]);

        std::fs::write(&path, b"").unwrap(); // 파일이 줄어듦
        assert!(t.tick().is_empty());
        append(&path, "d\n");
        assert_eq!(t.tick(), vec!["d"]);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn clamp_value_caps_lines_and_chars() {
        let many: String = (0..100).map(|i| format!("line{i}\n")).collect();
        let out = clamp_value(&many);
        assert!(out.len() <= MAX_VALUE_LINES + 1, "{}", out.len());
        assert_eq!(out.last().unwrap(), "… (이하 생략)");

        let long = "가".repeat(5000);
        let out = clamp_value(&long);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].chars().count(), MAX_VALUE_CHARS);
    }

    #[test]
    fn compact_json_brief_redacts_long_blobs_but_keeps_short_keys() {
        let blob = "g".repeat(500);
        let v: serde_json::Value = serde_json::json!({
            "task_name": "inspect_gfx",
            "message": blob,
            "nested": {"deep": "x".repeat(300)},
        });
        let out = compact_json_brief(&v);
        assert!(out.contains("\"task_name\":\"inspect_gfx\""), "{out}");
        assert!(out.contains("(생략 500자)"), "{out}");
        assert!(out.contains("(생략 300자)"), "{out}");
        assert!(!out.contains("gggg"), "{out}");
    }

    #[test]
    fn block_indents_continuation_lines() {
        let out = block("⏺", "first\nsecond");
        assert_eq!(out, vec!["⏺ first", "  second"]);
    }

    // ── 구조화 항목 ↔ 로그 줄 ─────────────────────────────────────────

    #[test]
    fn formatter_reproduces_the_log_glyphs() {
        assert_eq!(
            format_items(&[TranscriptItem::speech(ItemRole::User, "고쳐줘")]),
            vec!["▶ 사용자: 고쳐줘"]
        );
        assert_eq!(
            format_items(&[TranscriptItem::speech(ItemRole::Assistant, "네")]),
            vec!["⏺ 에이전트: 네"]
        );
        assert_eq!(
            format_items(&[TranscriptItem::tool_use(
                Some("Bash".into()),
                "git status"
            )]),
            vec!["⚒ Bash: git status"]
        );
        assert_eq!(
            format_items(&[TranscriptItem::tool_result("clean", false)]),
            vec!["⇤ 결과: clean"]
        );
        assert_eq!(
            format_items(&[TranscriptItem::tool_result("boom", true)]),
            vec!["⇤ 결과(오류): boom"]
        );
        // sidechain은 표식만 앞에 붙는다.
        assert_eq!(
            format_items(&[
                TranscriptItem::speech(ItemRole::Assistant, "서브에이전트 응답").with_sidechain(true)
            ]),
            vec!["⤷ ⏺ 에이전트: 서브에이전트 응답"]
        );
        // 이름 없는 활동 줄(codex 서브에이전트) — 표식 + 본문.
        assert_eq!(
            format_items(&[
                TranscriptItem::tool_use(None, "서브에이전트 /a/b: spawn").with_sidechain(true)
            ]),
            vec!["⤷ 서브에이전트 /a/b: spawn"]
        );
    }

    /// 항목의 `text`는 자르지 않은 원문이고, 자르기는 포매터(또는 `clamped`)가
    /// **한 번만** 한다 — 두 번 자르면 생략 표시가 두 줄 붙는다.
    #[test]
    fn clamping_happens_once() {
        let long = "가".repeat(5000);
        let item = TranscriptItem::speech(ItemRole::User, long.clone());
        assert_eq!(item.text.chars().count(), 5000, "항목은 원문을 들고 있다");

        let lines = format_items(&[item.clone()]);
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[1].trim(), "… (이하 생략)");

        let clamped = item.clamped();
        assert!(clamped.text.ends_with("… (이하 생략)"));
        assert_eq!(clamped.text.lines().count(), 2);
    }

    /// 웹 채팅은 별도 한도다 — 로그가 자르는 길이도 여기서는 그대로 살아남아야
    /// 클라이언트가 "펼치기"로 전문을 보여줄 수 있다.
    #[test]
    fn web_clamp_keeps_what_the_log_would_cut() {
        let long = "가".repeat(5000);
        let item = TranscriptItem::speech(ItemRole::User, long.clone());

        // 로그 한도로는 잘린다.
        let logged = item.clone().clamped();
        assert_eq!(
            logged.text.lines().next().unwrap().chars().count(),
            MAX_VALUE_CHARS
        );
        assert!(logged.text.ends_with("… (이하 생략)"));
        // 웹 한도로는 원문 그대로.
        let web = item.clone().clamped_for_web();
        assert_eq!(web.text, long);
        assert!(!web.text.contains("… (이하 생략)"));

        // 웹 한도도 상한은 있다 — 넘으면 같은 마커가 붙는다.
        let huge = "나".repeat(MAX_WEB_VALUE_CHARS + 100);
        let cut = TranscriptItem::speech(ItemRole::User, huge).clamped_for_web();
        assert!(cut.text.ends_with("… (이하 생략)"));
        assert_eq!(cut.text.lines().next().unwrap().chars().count(), MAX_WEB_VALUE_CHARS);

        // 줄 수 상한도 웹 쪽이 넉넉하다.
        let many: String = (0..300).map(|i| format!("line{i}\n")).collect();
        let lines = clamp_value_with(&many, MAX_WEB_VALUE_CHARS, MAX_WEB_VALUE_LINES);
        assert_eq!(lines.len(), MAX_WEB_VALUE_LINES + 1);
        assert_eq!(lines.last().unwrap(), "… (이하 생략)");
    }

    /// 한도 파라미터화가 **세션 로그 출력을 바꾸지 않았다**는 핀.
    #[test]
    fn parameterized_clamp_preserves_the_log_defaults() {
        let cases: Vec<String> = vec![
            "짧은 줄".to_string(),
            "가".repeat(5000),
            (0..100).map(|i| format!("line{i}\n")).collect(),
            String::new(),
        ];
        for (i, text) in cases.iter().enumerate() {
            assert_eq!(
                clamp_value(text),
                clamp_value_with(text, MAX_VALUE_CHARS, MAX_VALUE_LINES),
                "case {i}"
            );
        }
    }

    #[test]
    fn complete_lines_drops_partial_head_and_tail() {
        // 중간부터 읽은 조각 — 첫 줄은 잘렸을 수 있으니 버린다.
        let out = complete_lines("f-line\"}\nsecond\nthird\npart", false);
        assert_eq!(out, vec!["second", "third"]);

        // 파일 전체를 읽었으면 첫 줄도 온전하다.
        let whole = complete_lines("first\nsecond\n", true);
        assert_eq!(whole, vec!["first", "second"]);

        // 개행이 하나도 없는 조각은 확정된 줄이 없다.
        assert!(complete_lines("no-newline-yet", false).is_empty());
        assert!(complete_lines("", true).is_empty());
        // CRLF와 빈 줄은 걸러진다.
        assert_eq!(complete_lines("a\r\n\r\nb\r\n", true), vec!["a", "b"]);
    }

    #[test]
    fn backfill_returns_the_most_recent_items_from_the_file_tail() {
        let dir = scratch();
        let path = dir.join("t.jsonl");
        for i in 0..10 {
            append(&path, &format!("line-{i}\n"));
        }
        let mut t = tailer(&path);
        // tick이 파일을 찾아 붙는다(끝에서 시작하므로 항목은 없다).
        assert!(t.tick_items().is_empty());
        assert!(t.has_target());

        let items = t.backfill(BACKFILL_MAX_BYTES, 3);
        assert_eq!(items.len(), 3, "가장 최근 3개만");
        assert_eq!(items[0].text, "line-7");
        assert_eq!(items[2].text, "line-9");

        // 상한이 넉넉하면 전부.
        let all = t.backfill(BACKFILL_MAX_BYTES, 100);
        assert_eq!(all.len(), 10);

        // 바이트 상한이 걸리면 잘린 첫 줄을 버린다.
        let small = t.backfill(20, 100);
        assert!(small.len() < 10, "{small:?}");
        assert_eq!(small.last().unwrap().text, "line-9");
        std::fs::remove_dir_all(&dir).ok();
    }

    /// 사용자 발화는 `user:`로 시작하는 줄, 나머지는 에이전트 발화로 내는 가짜 소스.
    struct RoleSource {
        label: &'static str,
        path: PathBuf,
    }
    impl TranscriptSource for RoleSource {
        fn label(&self) -> &'static str {
            self.label
        }
        fn locate(&mut self, _: &str, _: &str) -> Option<PathBuf> {
            Some(self.path.clone())
        }
        fn parse(&self, raw: &str) -> Vec<TranscriptItem> {
            match raw.strip_prefix("user:") {
                Some(t) => vec![TranscriptItem::speech(ItemRole::User, t)],
                None => vec![TranscriptItem::speech(ItemRole::Assistant, raw)],
            }
        }
    }

    #[test]
    fn backfill_reaches_back_for_the_last_prompt_and_keeps_it_past_the_item_cap() {
        let dir = scratch();
        let path = dir.join("t.jsonl");
        append(&path, "user:old prompt\n");
        append(&path, "user:마지막 프롬프트\n");
        for i in 0..50 {
            append(&path, &format!("{}-{i}\n", "x".repeat(200)));
        }
        let mut t = TranscriptTailer::new("a1", "/tmp", vec![Box::new(RoleSource { label: "r", path: path.clone() })]);
        t.tick_items();
        // 작은 창에는 프롬프트가 없다 — 넓혀 읽어 찾고, 항목 상한에 밀려도 맨 앞에 둔다.
        let items = t.backfill(1024, 5);
        assert_eq!(items.len(), 5);
        assert_eq!(items[0].text, "마지막 프롬프트");
        assert!(items[4].text.ends_with("-49"));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn backfill_shows_only_the_most_recently_written_transcript() {
        let dir = scratch();
        let old = dir.join("old.jsonl");
        let new = dir.join("new.jsonl");
        append(&old, "user:이전 세션\n");
        std::thread::sleep(std::time::Duration::from_millis(20));
        append(&new, "user:새 세션\n");
        let mut t = TranscriptTailer::new(
            "a1",
            "/tmp",
            vec![
                Box::new(RoleSource { label: "old", path: old.clone() }),
                Box::new(RoleSource { label: "new", path: new.clone() }),
            ],
        );
        t.tick_items();
        let items = t.backfill(BACKFILL_MAX_BYTES, 100);
        assert_eq!(items.iter().map(|i| i.text.as_str()).collect::<Vec<_>>(), ["새 세션"]);
        std::fs::remove_dir_all(&dir).ok();
    }

    /// 소스가 바꿀 수 있는 경로를 내는 가짜(없으면 None).
    struct SwitchSource(std::sync::Arc<std::sync::Mutex<Option<PathBuf>>>);
    impl TranscriptSource for SwitchSource {
        fn label(&self) -> &'static str {
            "switch"
        }
        fn locate(&mut self, _: &str, _: &str) -> Option<PathBuf> {
            self.0.lock().unwrap().clone()
        }
        fn parse(&self, raw: &str) -> Vec<TranscriptItem> {
            vec![TranscriptItem::speech(ItemRole::User, raw)]
        }
    }

    /// 소스가 더는 파일을 내지 않으면(새 CLI 세션이 아직 안 썼다) 붙어 있던 파일을 뗀다.
    /// 터미널 세션 시작 전에 마지막으로 쓰인 파일은 처음부터 붙지 않는다.
    #[test]
    fn tailer_detaches_a_lost_target_and_skips_files_older_than_the_session() {
        let dir = scratch();
        let path = dir.join("t.jsonl");
        append(&path, "x\n");
        let slot = std::sync::Arc::new(std::sync::Mutex::new(Some(path.clone())));
        let mut t = TranscriptTailer::new("a1", "/tmp", vec![Box::new(SwitchSource(slot.clone()))]);
        t.tick_items();
        assert_eq!(t.targets(), [path.clone()]);
        *slot.lock().unwrap() = None;
        t.tick_items();
        assert!(!t.has_target());

        *slot.lock().unwrap() = Some(path.clone());
        let written = std::fs::metadata(&path).unwrap().modified().unwrap();
        let written_ms = written.duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64;
        let mut later = TranscriptTailer::new("a1", "/tmp", vec![Box::new(SwitchSource(slot.clone()))])
            .with_since(Some(written_ms + 1));
        later.tick_items();
        assert!(!later.has_target());
        let mut same = TranscriptTailer::new("a1", "/tmp", vec![Box::new(SwitchSource(slot))]).with_since(Some(written_ms));
        same.tick_items();
        assert!(same.has_target());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn backfill_without_a_located_file_is_empty() {
        let dir = scratch();
        let mut t = tailer(&dir.join("nope.jsonl"));
        assert!(!t.has_target());
        assert!(t.backfill(BACKFILL_MAX_BYTES, 100).is_empty());
        std::fs::remove_dir_all(&dir).ok();
    }
}
