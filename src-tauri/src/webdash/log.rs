// src-tauri/src/webdash/log.rs
//
// 웹 상태판의 대화 로그. 캐릭터마다 CLI 전사(JSONL)를 tail 하는 수집기를
// 하나씩 두고, 최근 항목을 순번(seq)과 함께 버퍼에 쌓는다. 브라우저는
// `after`(마지막으로 받은 seq)와 `epoch`를 보내 새 항목만 받는다. 붙은 전사
// 파일이 바뀌면(새 세션) 버퍼를 새 epoch로 다시 채운다 — 브라우저는 epoch가
// 바뀌면 들고 있던 항목을 버린다.
//
// 수집기는 누군가 그 캐릭터 로그를 볼 때만 만들고, 한동안 아무도 안 보면 버린다.
//
// 전사에 실린 이미지(붙여 넣은 그림, 도구가 읽은 그림)는 항목에 base64로 싣지 않는다.
// 디코딩한 바이트를 캐릭터별 상자에 넣고 항목에는 id만 둔다 — 브라우저는
// `/api/image/<캐릭터>/<id>`로 따로 받는다. 상자는 개수·바이트 상한에서 오래된 것부터 버린다.
use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;

use super::files::{self, FileLink};
use crate::session_log::agent_transcript::{
    self, AgentSessionLookup, ItemKind, ItemRole, TranscriptItem, TranscriptTailer, BACKFILL_MAX_BYTES,
    BACKFILL_MAX_ITEMS,
};

/// 캐릭터당 들고 있는 이미지 수 상한.
const MAX_IMAGES: usize = 60;
/// 캐릭터당 들고 있는 이미지 바이트 상한.
const MAX_IMAGE_STORE_BYTES: usize = 64 * 1024 * 1024;
/// 이보다 큰 이미지 하나는 받지 않는다.
const MAX_IMAGE_BYTES: usize = 24 * 1024 * 1024;

/// 항목에 붙는 이미지 참조.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageMeta {
    pub id: String,
    pub media_type: String,
    pub bytes: usize,
    /// 그림이 온 파일 경로나 URL(전사가 알려 줄 때만). 로그에 그림과 함께 늘 보인다.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
}

struct StoredImage {
    id: String,
    media_type: String,
    bytes: Arc<Vec<u8>>,
}

/// 캐릭터당 들고 있는 최대 항목 수. 백필 상한과 같아, 진입할 때 읽은 과거를 버리지 않는다.
const MAX_ITEMS: usize = BACKFILL_MAX_ITEMS;
/// 같은 캐릭터 전사를 다시 읽기 전 최소 간격.
const MIN_TICK: Duration = Duration::from_millis(1000);
/// 이만큼 아무도 안 본 수집기는 버린다.
const IDLE_DROP: Duration = Duration::from_secs(600);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogItem {
    pub seq: u64,
    #[serde(flatten)]
    pub item: TranscriptItem,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image: Option<ImageMeta>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    files: Vec<FileLink>,
    /// 에이전트 말을 Markdown으로 그려 거른 HTML(웹 상태판만, `markdown::render`).
    #[serde(skip_serializing_if = "Option::is_none")]
    html: Option<String>,
    /// 사람 쪽 말을 감싸기 태그(`<pasted_content>`·`<task-notification>` …)로 나눈 조각(`wrapped::split`).
    /// 웹 상태판과 앱 대화 보기가 함께 쓴다(앱에는 `html`을 싣지 않는다).
    #[serde(skip_serializing_if = "Option::is_none")]
    parts: Option<Vec<super::wrapped::Part>>,
    /// 하네스가 넣은 알림뿐인 사람 쪽 메시지. 웹은 말풍선 대신 알림 카드로 그린다.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    notice: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogPage {
    pub epoch: u64,
    /// 버퍼의 마지막 seq(없으면 0). 다음 요청의 `after`.
    pub last: u64,
    /// 전사 파일에 붙어 있는가. false면 대화 로그를 보일 수 없다(일반 셸 등).
    pub attached: bool,
    /// 붙은 전사 파일이 마지막으로 쓰인 시각(유닉스 ms) — 마지막 입출력 시각. 붙은 파일이 없으면 없다.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_at: Option<u64>,
    pub items: Vec<LogItem>,
}

impl LogPage {
    /// 마지막 `n`개 항목만 남긴다. 목록 미리보기처럼 최근 몇 줄만 볼 때 2000개 백필을 다 보내지 않는다.
    /// 앞부분이 빠지므로 받는 쪽은 이 쪽을 전체 로그로 쓰면 안 된다.
    pub fn keep_last(mut self, n: usize) -> Self {
        let cut = self.items.len().saturating_sub(n);
        self.items.drain(..cut);
        self
    }
}

/// 로그를 붙일 곳: 작업 폴더와 지금 터미널 세션.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct LogTarget {
    pub cwd: String,
    /// 지금 터미널 세션 id. 바뀌면(셸 재시작·새 세션) 들고 있던 로그를 버리고 새로 붙는다.
    pub session: Option<String>,
    /// 그 세션 PTY를 띄운 시각(유닉스 ms). 그 전에 끝난 전사는 붙이지 않는다.
    pub started_ms: Option<u64>,
    /// 지금 터미널에서 도는 에이전트 CLI(`session::agent_cli`, 전사 소스 이름과 같다). 알면 그 CLI 전사만
    /// 붙인다 — Codex 전사는 작업 폴더로만 찾아, 같은 폴더에서 다른 캐릭터가 Codex를 돌리면 Claude
    /// 캐릭터 로그에 그 대화가 섞인다. 모르면(프롬프트·입양한 세션) 모든 소스를 본다.
    pub cli: Option<String>,
}

impl LogTarget {
    /// 세션을 모르는 대상(작업 폴더만).
    pub fn cwd(cwd: impl Into<String>) -> Self {
        Self { cwd: cwd.into(), ..Self::default() }
    }
}

/// 미디어 응답 원본: 메모리 버퍼(전사 인라인 이미지) 또는 검증된 로컬 파일(영상·오디오·PDF·로컬 이미지).
pub enum MediaSource {
    Memory { media_type: String, bytes: Arc<Vec<u8>> },
    File { media_type: String, file: std::fs::File, size: u64 },
}

const MAX_RECENT_DIRS: usize = 16;

struct AgentLog {
    cwd: String,
    session: Option<String>,
    /// 붙을 전사를 이 CLI 것으로 거른 수집기인가(None이면 모든 소스).
    cli: Option<String>,
    file_roots: Vec<PathBuf>,
    recent_dirs: VecDeque<PathBuf>,
    tailer: TranscriptTailer,
    targets: Vec<PathBuf>,
    items: VecDeque<LogItem>,
    next_seq: u64,
    epoch: u64,
    last_tick: Option<Instant>,
    last_access: Instant,
    /// 이미지를 보이는가(웹 상태판 설정). 끄면 이미지 항목을 아예 쌓지 않는다.
    show_images: bool,
    /// 에이전트 말을 HTML로 그려 싣는가(웹 상태판). 앱 대화 보기는 렌더러가 그린다.
    markdown: bool,
    images: VecDeque<StoredImage>,
    /// 지난 업무의 대화 로그(`read_history`)면 읽을 전사 파일들. 이때는 tailer를 쓰지 않는다.
    history: Option<History>,
}

/// 지난 업무의 대화 로그가 읽는 전사 파일들과 마지막으로 읽은 때의 크기.
struct History {
    files: Vec<HistoryFile>,
    stamp: Vec<u64>,
    built: Option<Instant>,
}

/// 지난 업무가 붙었던 전사 파일 하나(소스 이름은 `TranscriptSource::label`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HistoryFile {
    pub label: String,
    pub path: PathBuf,
}

/// 지난 업무의 대화 로그가 거슬러 읽는 전사 바이트 총량(최근 파일부터 나눠 쓴다).
const HISTORY_MAX_BYTES: u64 = agent_transcript::BACKFILL_SEARCH_MAX_BYTES;
/// 아직 쓰이는 전사(진행 중인 업무)를 다시 읽는 최소 간격. 지난 로그는 파일을 통째로 다시 읽으므로 tail보다 드물게 본다.
const HISTORY_REFRESH: Duration = Duration::from_secs(5);

impl AgentLog {
    fn refresh_roots(&mut self) {
        let mut roots = Vec::new();
        if let Some(root) = files::working_root(&self.cwd) {
            files::push_unique_root(&mut roots, root);
        }
        let transcript_paths: Vec<PathBuf> = match &self.history {
            Some(h) => h.files.iter().map(|f| f.path.clone()).collect(),
            None => self.targets.clone(),
        };
        for path in &transcript_paths {
            if let Some(tcwd) = files::transcript_cwd(path) {
                if let Some(root) = files::working_root(&tcwd) {
                    files::push_unique_root(&mut roots, root);
                }
            }
            if let Some(conv) = agent_transcript::agy::conversation_root(path) {
                if let Ok(canon) = std::fs::canonicalize(conv) {
                    if canon.is_dir() {
                        files::push_unique_root(&mut roots, canon);
                    }
                }
            }
        }
        let base_roots = roots.clone();
        for root in &base_roots {
            if let Some(git) = files::git_root(root) {
                files::push_unique_root(&mut roots, git);
            }
        }
        self.file_roots = roots;
    }

    fn note_recent_dir(&mut self, dir: PathBuf) {
        if !self.file_roots.iter().any(|r| dir.starts_with(r)) {
            return;
        }
        if let Some(pos) = self.recent_dirs.iter().position(|d| d == &dir) {
            self.recent_dirs.remove(pos);
        }
        self.recent_dirs.push_front(dir);
        while self.recent_dirs.len() > MAX_RECENT_DIRS {
            self.recent_dirs.pop_back();
        }
    }

    fn push(&mut self, mut item: TranscriptItem) {
        let image = match (item.kind, item.image.take()) {
            (ItemKind::Image, Some(img)) => {
                if !self.show_images {
                    return;
                }
                let Some(bytes) = img.read_bytes(MAX_IMAGE_BYTES) else {
                    return;
                };
                let mut meta = self.store_image(&img.media_type, bytes);
                meta.source = img.source;
                if let Some(dir) = meta.source.as_deref().and_then(|s| files::hint_dir(&self.file_roots, s)) {
                    self.note_recent_dir(dir);
                }
                Some(meta)
            }
            (ItemKind::Image, None) => return,
            _ => None,
        };
        let item = item.clamped_for_web();
        if item.kind == ItemKind::ToolUse {
            if let Some(dir) = files::hint_dir(&self.file_roots, &item.text) {
                self.note_recent_dir(dir);
            }
        }
        let wrapped = (item.kind == ItemKind::Text && item.role == ItemRole::User)
            .then(|| super::wrapped::split(&item.text))
            .flatten();
        let files = if !self.file_roots.is_empty() && item.kind == ItemKind::Text {
            let recent: Vec<PathBuf> = self.recent_dirs.iter().cloned().collect();
            let seq = self.next_seq + 1;
            let found = match (item.role, wrapped.as_ref()) {
                (ItemRole::Assistant, _) => {
                    files::links(&self.file_roots, &recent, &item.text, self.show_images, self.epoch, seq)
                }
                (ItemRole::User, Some(w)) => {
                    let mut slices: Vec<(&str, bool)> = Vec::new();
                    for part in &w.parts {
                        match part {
                            super::wrapped::Part::Text { text } => slices.push((text.as_str(), true)),
                            super::wrapped::Part::Tag(tag) => {
                                let allow_all = tag.tag == "agent-message" || tag.tag == "compact-summary";
                                if !tag.body.is_empty() {
                                    slices.push((tag.body.as_str(), allow_all));
                                }
                                for (_, val) in &tag.fields {
                                    if !val.is_empty() {
                                        slices.push((val.as_str(), false));
                                    }
                                }
                            }
                        }
                    }
                    files::links_many(&self.file_roots, &recent, &slices, self.show_images, self.epoch, seq)
                }
                (ItemRole::User, None) => {
                    files::links(&self.file_roots, &recent, &item.text, self.show_images, self.epoch, seq)
                }
            };
            let dirs: Vec<PathBuf> = found.iter().filter_map(|f| f.path().parent().map(PathBuf::from)).collect();
            for dir in dirs {
                self.note_recent_dir(dir);
            }
            found
        } else {
            Vec::new()
        };
        let html = (self.markdown && item.kind == ItemKind::Text && item.role == ItemRole::Assistant && !item.text.is_empty())
            .then(|| super::markdown::render(&item.text));
        let notice = wrapped.as_ref().is_some_and(|w| w.notice);
        let mut parts = wrapped.map(|w| w.parts);
        if !self.markdown {
            // 앱 대화 보기는 조각 본문을 렌더러가 Markdown으로 그린다.
            for part in parts.iter_mut().flatten() {
                if let super::wrapped::Part::Tag(tag) = part {
                    tag.html = None;
                }
            }
        }
        self.next_seq += 1;
        self.items.push_back(LogItem { seq: self.next_seq, item, image, files, html, parts, notice });
        while self.items.len() > MAX_ITEMS {
            self.items.pop_front();
        }
    }

    /// 읽은 이미지를 상자에 넣는다. 같은 그림이면 있던 것을 쓴다.
    fn store_image(&mut self, media_type: &str, bytes: Vec<u8>) -> ImageMeta {
        let id = image_id(&bytes);
        if let Some(pos) = self.images.iter().position(|i| i.id == id) {
            let found = self.images.remove(pos).expect("position is in range");
            let meta = ImageMeta { id, media_type: found.media_type.clone(), bytes: found.bytes.len(), source: None };
            self.images.push_back(found);
            return meta;
        }
        let meta = ImageMeta { id: id.clone(), media_type: media_type.to_string(), bytes: bytes.len(), source: None };
        self.images.push_back(StoredImage { id, media_type: media_type.to_string(), bytes: Arc::new(bytes) });
        let mut total: usize = self.images.iter().map(|i| i.bytes.len()).sum();
        while self.images.len() > MAX_IMAGES || (total > MAX_IMAGE_STORE_BYTES && self.images.len() > 1) {
            if let Some(old) = self.images.pop_front() {
                total -= old.bytes.len();
            }
        }
        meta
    }

    fn image(&self, id: &str) -> Option<(String, Arc<Vec<u8>>)> {
        self.images.iter().find(|i| i.id == id).map(|i| (i.media_type.clone(), i.bytes.clone()))
    }

    /// 붙은 파일의 최근 항목으로 버퍼를 새로 채운다.
    fn reseed(&mut self) {
        self.items.clear();
        self.images.clear();
        self.recent_dirs.clear();
        self.refresh_roots();
        self.epoch = new_epoch();
        for item in self.tailer.backfill(BACKFILL_MAX_BYTES, BACKFILL_MAX_ITEMS) {
            self.push(item);
        }
    }

    fn tick(&mut self) {
        if self.last_tick.is_some_and(|t| t.elapsed() < MIN_TICK) {
            return;
        }
        let first = self.last_tick.is_none();
        self.last_tick = Some(Instant::now());
        let fresh = self.tailer.tick_items();
        let targets = self.tailer.targets();
        if first || targets != self.targets {
            // 처음 붙었거나 다른 파일로 옮겨 갔다. 새로 연 파일은 끝부터 읽으므로
            // 최근 대화는 거슬러 읽어 채운다.
            self.targets = targets;
            self.reseed();
            return;
        }
        for item in fresh {
            self.push(item);
        }
    }

    /// 지난 업무의 전사를 다시 읽을 때가 됐으면 새 epoch로 채운다. 파일 크기가 그대로면 들고 있던 것을 쓴다.
    fn tick_history(&mut self, sources: &SourceFactory) {
        let Some(history) = self.history.as_mut() else {
            return;
        };
        let stamp: Vec<u64> = history
            .files
            .iter()
            .map(|f| std::fs::metadata(&f.path).map(|m| m.len()).unwrap_or(0))
            .collect();
        let due = match history.built {
            None => true,
            Some(at) => stamp != history.stamp && at.elapsed() >= HISTORY_REFRESH,
        };
        if !due {
            return;
        }
        history.stamp = stamp;
        history.built = Some(Instant::now());
        let files = history.files.clone();
        self.items.clear();
        self.images.clear();
        self.recent_dirs.clear();
        self.refresh_roots();
        self.epoch = new_epoch();
        // 최근 파일부터 바이트 예산을 나눠 거슬러 읽고, 오래된 것부터 쌓는다(넘친 앞부분은 `push`가 버린다).
        let mut budget = HISTORY_MAX_BYTES;
        let mut chunks = Vec::new();
        for file in files.iter().rev() {
            if budget == 0 {
                break;
            }
            let Some(source) = sources_for(sources, Some(&file.label)).into_iter().next() else {
                continue;
            };
            let size = std::fs::metadata(&file.path).map(|m| m.len()).unwrap_or(0);
            let (items, _) = agent_transcript::read_file_items(source.as_ref(), &file.path, budget);
            budget = budget.saturating_sub(size);
            chunks.push(items);
        }
        for items in chunks.into_iter().rev() {
            for item in items {
                self.push(item);
            }
        }
    }

    fn page(&self, after: Option<u64>, epoch: Option<u64>) -> LogPage {
        let from = if epoch == Some(self.epoch) { after.unwrap_or(0) } else { 0 };
        let attached = match &self.history {
            Some(h) => !h.files.is_empty(),
            None => self.tailer.has_target(),
        };
        let last_at = if attached {
            match &self.history {
                Some(h) => latest_mtime_ms(h.files.iter().map(|f| f.path.as_path())),
                None => latest_mtime_ms(self.targets.iter().map(PathBuf::as_path)),
            }
        } else {
            None
        };
        LogPage {
            epoch: self.epoch,
            last: self.next_seq,
            attached,
            last_at,
            items: self.items.iter().filter(|i| i.seq > from).cloned().collect(),
        }
    }
}

/// 파일들 가운데 가장 늦게 쓰인 시각(유닉스 ms). 읽을 수 있는 파일이 없으면 None.
fn latest_mtime_ms<'a>(paths: impl Iterator<Item = &'a std::path::Path>) -> Option<u64> {
    paths
        .filter_map(|p| std::fs::metadata(p).and_then(|m| m.modified()).ok())
        .filter_map(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .max()
}

/// 내용으로 정한 이미지 id(같은 그림은 같은 id).
fn image_id(bytes: &[u8]) -> String {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    bytes.len().hash(&mut h);
    bytes.hash(&mut h);
    format!("{:016x}", h.finish())
}

fn parse_file_media_id(id: &str) -> Option<(u64, u64, usize)> {
    let key = id.strip_prefix("file-")?;
    let mut parts = key.split('-');
    let epoch = parts.next()?.parse().ok()?;
    let seq = parts.next()?.parse().ok()?;
    let index = parts.next()?.parse().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Some((epoch, seq, index))
}

fn new_epoch() -> u64 {
    let id = uuid::Uuid::new_v4();
    u64::from_le_bytes(id.as_bytes()[..8].try_into().expect("8 bytes")) >> 11
}

/// 전사 소스 묶음을 만든다. 시험이 가짜 소스를 넣을 수 있게 주입한다.
pub type SourceFactory =
    Arc<dyn Fn() -> Vec<Box<dyn agent_transcript::TranscriptSource>> + Send + Sync>;

pub fn production_sources(
    lookup: Arc<dyn AgentSessionLookup>,
    agy_store: Arc<crate::persistence::agy_resume_store::AgyResumeStore>,
) -> SourceFactory {
    Arc::new(move || {
        let mut sources: Vec<Box<dyn agent_transcript::TranscriptSource>> = Vec::new();
        sources.extend(agent_transcript::claude::source(lookup.clone()));
        sources.extend(agent_transcript::codex::source());
        sources.extend(agent_transcript::agy::source(agy_store.clone()));
        sources.extend(agent_transcript::pi::source());
        sources
    })
}

/// 지금 CLI의 전사 소스만(모르면 전부). 전사 소스가 없는 CLI면 비어 대화 로그를 붙이지 않는다.
fn sources_for(factory: &SourceFactory, cli: Option<&str>) -> Vec<Box<dyn agent_transcript::TranscriptSource>> {
    let mut sources = factory();
    if let Some(cli) = cli {
        sources.retain(|s| s.label() == cli);
    }
    sources
}

pub struct LogCache {
    sources: SourceFactory,
    agents: Mutex<HashMap<String, Arc<Mutex<AgentLog>>>>,
    show_images: AtomicBool,
    markdown: bool,
}

impl LogCache {
    /// `markdown`: 에이전트 말을 HTML로 그려 싣는가(웹 상태판).
    pub fn new(sources: SourceFactory, markdown: bool) -> Self {
        Self { sources, agents: Mutex::new(HashMap::new()), show_images: AtomicBool::new(true), markdown }
    }

    /// 이미지 보이기 설정. 바뀌면 들고 있던 로그를 버린다 — 다음 요청이 새 epoch로 다시 채운다.
    pub fn set_show_images(&self, on: bool) {
        if self.show_images.swap(on, Ordering::SeqCst) != on {
            self.agents.lock().unwrap().clear();
        }
    }

    /// 로그에 실린 이미지·미디어 하나(형식, 바이트). 설정이 꺼졌거나 상자에서 밀려났으면 None.
    pub fn image(&self, agent_id: &str, id: &str) -> Option<(String, Arc<Vec<u8>>)> {
        if !self.show_images.load(Ordering::SeqCst) {
            return None;
        }
        // 답변의 파일 첨부는 화면에서 요청할 때 읽는다. 과거 대화를 펼쳐도
        // 전사에만 존재하는 도구 이미지가 캐시에서 밀려나지 않는다.
        if let Some((epoch, seq, index)) = parse_file_media_id(id) {
            let (roots, link) = self.file_link(agent_id, epoch, seq, index)?;
            let meta = link.preview_meta().filter(|m| m.id == id)?;
            let bytes = link.read_image(&roots)?;
            return Some((meta.media_type.clone(), Arc::new(bytes)));
        }
        let log = self.agents.lock().unwrap().get(agent_id).cloned()?;
        let log = log.lock().unwrap();
        log.image(id)
    }

    /// 로그에 실린 이미지·미디어를 스트리밍·Range 응답용으로 연다.
    pub fn open_media(&self, agent_id: &str, id: &str) -> Option<MediaSource> {
        if !self.show_images.load(Ordering::SeqCst) {
            return None;
        }
        if let Some((epoch, seq, index)) = parse_file_media_id(id) {
            let (roots, link) = self.file_link(agent_id, epoch, seq, index)?;
            let _ = link.preview_meta().filter(|m| m.id == id)?;
            let (media_type, file, size) = link.open_media(&roots)?;
            return Some(MediaSource::File { media_type, file, size });
        }
        let log = self.agents.lock().unwrap().get(agent_id).cloned()?;
        let log = log.lock().unwrap();
        let (media_type, bytes) = log.image(id)?;
        Some(MediaSource::Memory { media_type, bytes })
    }

    fn file_link(&self, agent_id: &str, epoch: u64, seq: u64, index: usize) -> Option<(Vec<PathBuf>, FileLink)> {
        let log = self.agents.lock().unwrap().get(agent_id).cloned()?;
        let log = log.lock().unwrap();
        if log.epoch != epoch || log.file_roots.is_empty() {
            return None;
        }
        let item = log.items.iter().find(|item| item.seq == seq)?;
        Some((log.file_roots.clone(), item.files.get(index)?.clone()))
    }

    pub(crate) fn file(&self, agent_id: &str, epoch: u64, seq: u64, index: usize) -> Option<(String, Vec<u8>)> {
        let (roots, link) = self.file_link(agent_id, epoch, seq, index)?;
        let bytes = files::read(&roots, &link)?;
        Some((link.name, bytes))
    }

    /// 한 캐릭터의 로그 쪽. 파일을 읽으므로 블로킹 스레드에서 부른다.
    ///
    /// 터미널 세션이 바뀌었으면(셸 재시작, 새 세션) 들고 있던 수집기를 버린다 — 새 수집기는
    /// 그 세션이 뜬 뒤에 쓰인 전사에만 붙는다. 새 CLI가 아직 아무것도 안 썼으면 붙은 파일이
    /// 없어(attached=false) 앞 세션 대화를 진행 중처럼 보이지 않는다. 세션이 끝나 없을 때는
    /// 들고 있던 로그를 그대로 둔다(마지막 대화).
    pub fn read(&self, agent_id: &str, target: &LogTarget, after: Option<u64>, epoch: Option<u64>) -> LogPage {
        let cwd = target.cwd.as_str();
        let entry = {
            let mut agents = self.agents.lock().unwrap();
            agents.retain(|_, log| log.lock().map(|l| l.last_access.elapsed() < IDLE_DROP).unwrap_or(false));
            let stale = agents.get(agent_id).is_some_and(|log| {
                log.lock()
                    .map(|l| {
                        l.cwd != cwd
                            || (target.session.is_some() && l.session != target.session)
                            || (target.cli.is_some() && l.cli != target.cli)
                    })
                    .unwrap_or(true)
            });
            if stale {
                agents.remove(agent_id);
            }
            agents
                .entry(agent_id.to_string())
                .or_insert_with(|| {
                    let mut agent_log = AgentLog {
                        cwd: cwd.to_string(),
                        session: target.session.clone(),
                        cli: target.cli.clone(),
                        file_roots: Vec::new(),
                        recent_dirs: VecDeque::new(),
                        tailer: TranscriptTailer::new(agent_id, cwd, sources_for(&self.sources, target.cli.as_deref()))
                            .with_since(target.started_ms),
                        targets: Vec::new(),
                        items: VecDeque::new(),
                        next_seq: 0,
                        epoch: new_epoch(),
                        last_tick: None,
                        last_access: Instant::now(),
                        show_images: self.show_images.load(Ordering::SeqCst),
                        markdown: self.markdown,
                        images: VecDeque::new(),
                        history: None,
                    };
                    agent_log.refresh_roots();
                    Arc::new(Mutex::new(agent_log))
                })
                .clone()
        };
        let mut log = entry.lock().unwrap();
        log.last_access = Instant::now();
        log.tick();
        log.page(after, epoch)
    }

    /// 지난 업무의 대화 로그 한 쪽. `key`는 이 캐시 안의 이름(`task_log::KEY_PREFIX`로 시작해 캐릭터 id와
    /// 겹치지 않는다) — 이미지·파일 받기도 같은 이름으로 찾는다. `transcripts`는 오래된 것부터, `cwd`는 답변 속
    /// 파일 링크를 풀 작업 폴더. `transcripts` 목록이 바뀌면 새로 읽는다. 파일을 읽으므로 블로킹 스레드에서 부른다.
    pub fn read_history(
        &self,
        key: &str,
        cwd: &str,
        transcripts: Vec<HistoryFile>,
        after: Option<u64>,
        epoch: Option<u64>,
    ) -> LogPage {
        let entry = {
            let mut agents = self.agents.lock().unwrap();
            agents.retain(|_, log| log.lock().map(|l| l.last_access.elapsed() < IDLE_DROP).unwrap_or(false));
            let stale = agents.get(key).is_some_and(|log| {
                log.lock()
                    .map(|l| l.cwd != cwd || l.history.as_ref().map(|h| &h.files) != Some(&transcripts))
                    .unwrap_or(true)
            });
            if stale {
                agents.remove(key);
            }
            agents
                .entry(key.to_string())
                .or_insert_with(|| {
                    let mut agent_log = AgentLog {
                        cwd: cwd.to_string(),
                        session: None,
                        cli: None,
                        file_roots: Vec::new(),
                        recent_dirs: VecDeque::new(),
                        tailer: TranscriptTailer::new(key, cwd, Vec::new()),
                        targets: Vec::new(),
                        items: VecDeque::new(),
                        next_seq: 0,
                        epoch: new_epoch(),
                        last_tick: None,
                        last_access: Instant::now(),
                        show_images: self.show_images.load(Ordering::SeqCst),
                        markdown: self.markdown,
                        images: VecDeque::new(),
                        history: Some(History { files: transcripts.clone(), stamp: Vec::new(), built: None }),
                    };
                    agent_log.refresh_roots();
                    Arc::new(Mutex::new(agent_log))
                })
                .clone()
        };
        let mut log = entry.lock().unwrap();
        log.last_access = Instant::now();
        log.tick_history(&self.sources);
        log.page(after, epoch)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::session_log::agent_transcript::{ItemRole, TranscriptSource};
    use base64::Engine as _;
    use std::io::Write;

    /// 지정한 파일을 붙고 줄마다 발화 하나를 내는 가짜 소스.
    struct FileSource(Arc<Mutex<PathBuf>>, ItemRole);
    impl TranscriptSource for FileSource {
        fn label(&self) -> &'static str {
            "fake"
        }
        fn locate(&mut self, _: &str, _: &str) -> Option<PathBuf> {
            Some(self.0.lock().unwrap().clone())
        }
        fn parse(&self, raw: &str) -> Vec<TranscriptItem> {
            vec![TranscriptItem::speech(self.1, raw)]
        }
    }

    /// 줄마다 이미지 항목 하나(본문은 줄 그대로 base64로 본다).
    struct ImageSource(PathBuf);
    impl TranscriptSource for ImageSource {
        fn label(&self) -> &'static str {
            "img"
        }
        fn locate(&mut self, _: &str, _: &str) -> Option<PathBuf> {
            Some(self.0.clone())
        }
        fn parse(&self, raw: &str) -> Vec<TranscriptItem> {
            let img = agent_transcript::ItemImage::new("image/png", raw).unwrap();
            vec![TranscriptItem::speech(ItemRole::User, "보세요"), TranscriptItem::image(ItemRole::User, img)]
        }
    }

    #[test]
    fn images_are_served_by_id_not_sent_inline_and_can_be_turned_off() {
        let dir = std::env::temp_dir().join(format!("webdash-img-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("i.jsonl");
        let engine = base64::engine::general_purpose::STANDARD;
        append(&path, &engine.encode(b"PNG-ONE"));
        append(&path, "%%not base64%%");
        let cache = LogCache::new({
            let path = path.clone();
            Arc::new(move || vec![Box::new(ImageSource(path.clone())) as Box<dyn TranscriptSource>])
        }, false);
        let page = cache.read("x", &LogTarget::cwd("/w"), None, None);
        let images: Vec<&ImageMeta> = page.items.iter().filter_map(|i| i.image.as_ref()).collect();
        // 풀 수 없는 base64는 버리고, 글 항목은 그대로 남는다.
        assert_eq!(images.len(), 1);
        assert_eq!(page.items.len(), 3);
        let wire = serde_json::to_string(&page).unwrap();
        assert!(!wire.contains(&engine.encode(b"PNG-ONE")), "{wire}");
        assert!(wire.contains(r#""kind":"image""#), "{wire}");
        let (media, bytes) = cache.image("x", &images[0].id).unwrap();
        assert_eq!((media.as_str(), bytes.as_slice()), ("image/png", b"PNG-ONE".as_slice()));
        assert!(cache.image("x", "nope").is_none());

        cache.set_show_images(false);
        assert!(cache.image("x", &images[0].id).is_none());
        let off = cache.read("x", &LogTarget::cwd("/w"), None, None);
        assert_ne!(off.epoch, page.epoch);
        assert!(off.items.iter().all(|i| i.item.kind != ItemKind::Image));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn agy_media_is_available_in_web_and_app_backfill_and_live_updates() {
        let dir = tempfile::tempdir().unwrap();
        let conversation = dir.path().join("conversation");
        let logs = conversation.join(".system_generated/logs");
        let media_dir = logs.join("media");
        std::fs::create_dir_all(&media_dir).unwrap();
        let transcript = logs.join("transcript_full.jsonl");
        let read_image = media_dir.join("step 1 미리보기.png");
        let generated_image = conversation.join("generated.png");
        let engine = base64::engine::general_purpose::STANDARD;
        let red = engine.decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC").unwrap();
        let blue = engine.decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYPgPAAEDAQAIicLsAAAAAElFTkSuQmCC").unwrap();
        std::fs::write(&read_image, &red).unwrap();
        std::fs::write(&generated_image, &blue).unwrap();
        let media_line = |path: &std::path::Path, content: &str| serde_json::json!({
            "step_index": 1, "source": "MODEL", "type": "GENERIC", "status": "DONE", "content": content,
            "media": [{"mime_type": "image/png", "uri": reqwest::Url::from_file_path(path).unwrap().as_str()}]
        });
        append(&transcript, &media_line(
            &read_image, "Created At: a\nCompleted At: b\nShowing binary file of type image/png",
        ).to_string());

        let store = Arc::new(crate::persistence::agy_resume_store::AgyResumeStore::new(
            dir.path().join("agy-resume.json"),
        ));
        assert!(store.record("x", "conversation", None, transcript.to_str(), 1));
        let sources: SourceFactory = Arc::new(move || agent_transcript::agy::source(store.clone()).into_iter().collect());
        let web = LogCache::new(sources.clone(), true);
        let app = LogCache::new(sources, false);
        let target = LogTarget::cwd(dir.path().to_string_lossy());
        let check_image = |cache: &LogCache, item: &LogItem, path: &std::path::Path, expected: &[u8]| {
            let meta = item.image.as_ref().unwrap();
            assert_eq!(meta.source.as_deref(), path.to_str());
            let (mime, bytes) = cache.image("x", &meta.id).unwrap();
            assert_eq!(mime, "image/png");
            assert_eq!(bytes.as_slice(), expected);
        };
        let mut cursors = Vec::new();
        for cache in [&web, &app] {
            let page = cache.read("x", &target, None, None);
            assert_eq!(page.items.len(), 2);
            assert_eq!(page.items[0].item.text, "Showing binary file of type image/png");
            check_image(cache, &page.items[1], &read_image, &red);
            cursors.push((page.last, page.epoch));
        }

        append(&transcript, &media_line(&generated_image, "Generated image").to_string());
        for (cache, (last, epoch)) in [&web, &app].into_iter().zip(cursors) {
            cache.agents.lock().unwrap()["x"].lock().unwrap().last_tick = Some(Instant::now() - MIN_TICK);
            let page = cache.read("x", &target, Some(last), Some(epoch));
            assert_eq!(page.epoch, epoch);
            assert_eq!(page.items.len(), 2);
            assert_eq!(page.items[0].item.text, "Generated image");
            check_image(cache, &page.items[1], &generated_image, &blue);
        }
    }

    /// 줄마다 사람 말 하나.
    struct LineSource(&'static str);
    impl TranscriptSource for LineSource {
        fn label(&self) -> &'static str {
            self.0
        }
        fn locate(&mut self, _: &str, _: &str) -> Option<PathBuf> {
            None
        }
        fn parse(&self, raw: &str) -> Vec<TranscriptItem> {
            vec![TranscriptItem::speech(ItemRole::User, raw)]
        }
    }

    #[test]
    fn history_reads_whole_files_in_order_and_rereads_when_they_grow() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a.jsonl");
        let b = dir.path().join("b.jsonl");
        std::fs::write(&a, "하나\n둘\n").unwrap();
        std::fs::write(&b, "셋\n").unwrap();
        let cache = LogCache::new(
            Arc::new(|| vec![Box::new(LineSource("claude")) as Box<dyn TranscriptSource>, Box::new(LineSource("codex"))]),
            false,
        );
        let files = vec![
            HistoryFile { label: "claude".into(), path: a.clone() },
            HistoryFile { label: "codex".into(), path: b.clone() },
        ];
        let page = cache.read_history("task~w", "/w", files.clone(), None, None);
        assert!(page.attached);
        let texts = |p: &LogPage| p.items.iter().map(|i| i.item.text.clone()).collect::<Vec<_>>();
        assert_eq!(texts(&page), ["하나", "둘", "셋"]);

        // 같은 크기면 그대로(새 항목 없음).
        let same = cache.read_history("task~w", "/w", files.clone(), Some(page.last), Some(page.epoch));
        assert_eq!(same.epoch, page.epoch);
        assert!(same.items.is_empty());

        // 파일이 자라면 간격이 지난 뒤 새 epoch로 처음부터 다시 읽는다.
        std::fs::write(&b, "셋\n넷\n").unwrap();
        cache.agents.lock().unwrap()["task~w"].lock().unwrap().history.as_mut().unwrap().built = Some(Instant::now() - HISTORY_REFRESH);
        let grown = cache.read_history("task~w", "/w", files, Some(page.last), Some(page.epoch));
        assert_ne!(grown.epoch, page.epoch);
        assert_eq!(texts(&grown), ["하나", "둘", "셋", "넷"]);

        let none = cache.read_history("task~x", "/w", Vec::new(), None, None);
        assert!(!none.attached);
    }

    fn append(path: &PathBuf, line: &str) {
        let mut f = std::fs::OpenOptions::new().create(true).append(true).open(path).unwrap();
        writeln!(f, "{line}").unwrap();
    }

    #[test]
    fn downloads_only_linked_workspace_files_from_the_current_log() {
        let dir = tempfile::tempdir().unwrap();
        let workspace = dir.path().join("work");
        std::fs::create_dir(&workspace).unwrap();
        let report = workspace.join("실행 결과.pdf");
        let outside = dir.path().join("private.txt");
        std::fs::write(&report, b"report").unwrap();
        std::fs::write(&outside, b"private").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&outside, workspace.join("alias.txt")).unwrap();

        let path = dir.path().join("chat.jsonl");
        append(&path, "[결과](실행%20결과.pdf) [외부](../private.txt) [별칭](alias.txt) [웹](https://example.org)");
        let current = Arc::new(Mutex::new(path));
        let cache = LogCache::new(Arc::new(move || {
            vec![Box::new(FileSource(current.clone(), ItemRole::Assistant))]
        }), false);
        let page = cache.read("a", &LogTarget::cwd(workspace.to_str().unwrap()), None, None);
        let seq = page.items[0].seq;
        let wire = serde_json::to_value(&page.items[0]).unwrap();
        assert_eq!(wire["files"], serde_json::json!([{ "name": "실행 결과.pdf" }]));
        assert_eq!(
            cache.file("a", page.epoch, seq, 0),
            Some(("실행 결과.pdf".into(), b"report".to_vec()))
        );
        assert!(cache.file("a", page.epoch, seq, 1).is_none());
        assert!(cache.file("a", page.epoch + 1, seq, 0).is_none());

        std::fs::remove_file(&report).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&outside, &report).unwrap();
        assert!(cache.file("a", page.epoch, seq, 0).is_none());
    }

    #[cfg(windows)]
    #[test]
    fn codex_web_log_attaches_when_windows_path_separators_differ() {
        let dir = tempfile::tempdir().unwrap();
        let sessions = dir.path().join("sessions");
        let day = sessions.join(chrono::Local::now().format("%Y/%m/%d").to_string());
        std::fs::create_dir_all(&day).unwrap();
        let log = day.join("rollout-main.jsonl");
        append(&log, &serde_json::json!({
            "type": "session_meta",
            "payload": { "cwd": r"C:\Users\agent-office\work", "thread_source": "user" }
        }).to_string());
        append(&log, r#"{"type":"event_msg","payload":{"type":"item_completed","item":{"type":"AgentMessage","phase":"final_answer","content":[{"type":"Text","text":"웹 채팅 테스트"}]}}}"#);

        let cache = LogCache::new(Arc::new(move || {
            vec![Box::new(agent_transcript::codex::CodexSource::new(sessions.clone()))]
        }), true);
        let target = LogTarget::cwd("C:/Users/agent-office/work");
        let page = cache.read("agent", &target, None, None);
        assert!(page.attached);
        assert_eq!(page.items[0].item.text, "웹 채팅 테스트");
    }

    #[test]
    fn codex_reply_image_links_are_previewed_in_web_and_app_logs() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("work");
        std::fs::create_dir(&root).unwrap();
        let path = root.join("r007 비교.jpg");
        let jpg = b"\xff\xd8\xff";
        std::fs::write(&path, jpg).unwrap();
        std::fs::write(root.join("fake.png"), b"plain text").unwrap();
        std::fs::write(root.join("example.jpg"), jpg).unwrap();
        std::fs::write(dir.path().join("outside.jpg"), jpg).unwrap();
        let sessions = dir.path().join("sessions");
        let day = sessions.join(chrono::Local::now().format("%Y/%m/%d").to_string());
        std::fs::create_dir_all(&day).unwrap();
        let log = day.join("rollout-main.jsonl");
        append(&log, &serde_json::json!({"type":"session_meta","payload":{"cwd": root}}).to_string());
        let original = format!("[원화와 조립본 비교](<{}>) · ![그림](r007%20비교.jpg)", path.display());
        let reply = |text: &str| serde_json::json!({
            "type":"event_msg", "payload":{"type":"item_completed","item":{
                "type":"AgentMessage","phase":"final_answer","content":[{"type":"Text","text":text}]
            }}
        }).to_string();
        append(&log, &reply(&original));
        let sources: SourceFactory = Arc::new(move || vec![Box::new(agent_transcript::codex::CodexSource::new(sessions.clone()))]);
        let target = LogTarget::cwd(root.to_str().unwrap());
        let caches = [LogCache::new(sources.clone(), true), LogCache::new(sources, false)];
        let mut cursors = Vec::new();
        for cache in &caches {
            let page = cache.read("agent", &target, None, None);
            let item = &page.items[0];
            assert_eq!(item.item.text, original);
            assert_eq!(item.files.len(), 1);
            let meta = item.files[0].image.as_ref().unwrap();
            assert_eq!(meta.source.as_deref(), path.to_str());
            let (media, bytes) = cache.image("agent", &meta.id).unwrap();
            assert_eq!((media.as_str(), bytes.as_slice()), ("image/jpeg", jpg.as_slice()));
            cursors.push((page.epoch, page.last, meta.id.clone()));
        }
        append(&log, &reply("`r007 비교.jpg` fake.png [외부](../outside.jpg) [example.jpg](https://example.org)\n\n```sh\nexample.jpg\n```"));
        for (cache, (epoch, last, id)) in caches.iter().zip(cursors) {
            cache.agents.lock().unwrap()["agent"].lock().unwrap().last_tick = Some(Instant::now() - MIN_TICK);
            let page = cache.read("agent", &target, Some(last), Some(epoch));
            let files = &page.items[0].files;
            assert_eq!(files.iter().map(|f| f.name.as_str()).collect::<Vec<_>>(), ["r007 비교.jpg", "fake.png"]);
            assert!(cache.image("agent", &files[0].image.as_ref().unwrap().id).is_some());
            assert!(cache.image("agent", &files[1].image.as_ref().unwrap().id).is_none());
            cache.set_show_images(false);
            assert!(cache.image("agent", &id).is_none());
            let off = cache.read("agent", &target, None, None);
            assert!(off.items.iter().flat_map(|i| &i.files).all(|f| f.image.is_none()));
        }
    }

    fn mtime_ms(path: &PathBuf) -> u64 {
        let t = std::fs::metadata(path).unwrap().modified().unwrap();
        t.duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64
    }

    /// 셸을 다시 띄우면(세션 id가 바뀌면) 앞 세션 전사가 아직 "가장 새 파일"이어도 붙지 않는다.
    /// 새 CLI가 쓰기 시작하면 그 파일로 붙고, 세션이 그대로면 수집기·epoch도 그대로다.
    #[test]
    fn a_new_terminal_session_drops_the_previous_transcript_until_the_new_one_writes() {
        let dir = tempfile::tempdir().unwrap();
        let old = dir.path().join("old.jsonl");
        let new = dir.path().join("new.jsonl");
        append(&old, "옛 세션 대화");
        let current = Arc::new(Mutex::new(old.clone()));
        let cache = LogCache::new({
            let current = current.clone();
            Arc::new(move || vec![Box::new(FileSource(current.clone(), ItemRole::User)) as Box<dyn TranscriptSource>])
        }, false);
        let target = |sid: &str, started_ms: u64| LogTarget { cwd: "/w".into(), session: Some(sid.into()), started_ms: Some(started_ms), cli: None };

        let before = cache.read("x", &target("s1", 0), None, None);
        assert!(before.attached);
        assert_eq!(before.items.len(), 1);

        // 새 터미널 세션: 옛 파일은 그 전에 쓰였다 — 붙지 않고 로그가 비워진다.
        let restart = mtime_ms(&old) + 1;
        let fresh = cache.read("x", &target("s2", restart), Some(before.last), Some(before.epoch));
        assert!(!fresh.attached);
        assert!(fresh.items.is_empty());
        assert_ne!(fresh.epoch, before.epoch);

        // 새 CLI 세션이 쓰기 시작하면 그 파일에 붙는다.
        std::thread::sleep(Duration::from_millis(30));
        append(&new, "새 세션 첫 줄");
        *current.lock().unwrap() = new.clone();
        cache.agents.lock().unwrap()["x"].lock().unwrap().last_tick = Some(Instant::now() - MIN_TICK);
        let live = cache.read("x", &target("s2", restart), Some(fresh.last), Some(fresh.epoch));
        assert!(live.attached);
        assert_eq!(live.items.iter().map(|i| i.item.text.as_str()).collect::<Vec<_>>(), ["새 세션 첫 줄"]);

        // 세션이 끝나 모르게 되면(None) 들고 있던 로그를 그대로 둔다.
        let ended = cache.read("x", &LogTarget::cwd("/w"), Some(live.last), Some(live.epoch));
        assert_eq!(ended.epoch, live.epoch);
        assert!(ended.attached);
    }

    #[test]
    fn backfills_then_streams_new_items_and_resets_on_file_switch() {
        let dir = std::env::temp_dir().join(format!("webdash-log-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let a = dir.join("a.jsonl");
        let b = dir.join("b.jsonl");
        append(&a, "one");
        append(&a, "two");
        let current = Arc::new(Mutex::new(a.clone()));
        let cache = LogCache::new({
            let current = current.clone();
            Arc::new(move || vec![Box::new(FileSource(current.clone(), ItemRole::User)) as Box<dyn TranscriptSource>])
        }, false);

        let first = cache.read("x", &LogTarget::cwd("/w"), None, None);
        assert!(first.attached);
        assert_eq!(first.items.iter().map(|i| i.item.text.as_str()).collect::<Vec<_>>(), ["one", "two"]);

        append(&a, "three");
        // 최소 간격 안에서는 다시 읽지 않는다.
        cache.agents.lock().unwrap()["x"].lock().unwrap().last_tick = Some(Instant::now() - MIN_TICK);
        let next = cache.read("x", &LogTarget::cwd("/w"), Some(first.last), Some(first.epoch));
        assert_eq!(next.epoch, first.epoch);
        assert_eq!(next.items.iter().map(|i| i.item.text.as_str()).collect::<Vec<_>>(), ["three"]);

        append(&b, "fresh");
        *current.lock().unwrap() = b.clone();
        cache.agents.lock().unwrap()["x"].lock().unwrap().last_tick = Some(Instant::now() - MIN_TICK);
        let switched = cache.read("x", &LogTarget::cwd("/w"), Some(next.last), Some(next.epoch));
        assert_ne!(switched.epoch, first.epoch);
        assert_eq!(switched.items.iter().map(|i| i.item.text.as_str()).collect::<Vec<_>>(), ["fresh"]);

        // 미리보기는 최근 항목만 받는다. 순번(`last`)은 그대로라 이어 받기가 된다.
        append(&b, "later");
        cache.agents.lock().unwrap()["x"].lock().unwrap().last_tick = Some(Instant::now() - MIN_TICK);
        let tail = cache.read("x", &LogTarget::cwd("/w"), None, None).keep_last(1);
        assert_eq!(tail.items.iter().map(|i| i.item.text.as_str()).collect::<Vec<_>>(), ["later"]);
        assert_eq!(tail.last, switched.last + 1);
        let _ = std::fs::remove_dir_all(&dir);
    }
    /// 이름 붙은 가짜 CLI 소스(정해진 파일, 줄마다 에이전트 발화 하나).
    struct NamedSource(&'static str, PathBuf);
    impl TranscriptSource for NamedSource {
        fn label(&self) -> &'static str {
            self.0
        }
        fn locate(&mut self, _: &str, _: &str) -> Option<PathBuf> {
            Some(self.1.clone())
        }
        fn parse(&self, raw: &str) -> Vec<TranscriptItem> {
            vec![TranscriptItem::speech(ItemRole::Assistant, raw)]
        }
    }

    /// 같은 폴더에서 다른 캐릭터가 Codex를 돌려도, 지금 Claude가 도는 캐릭터 로그에는 Claude 전사만 붙는다.
    /// Codex 쪽이 더 늦게 쓰여도 백필이 그쪽으로 갈아타지 않는다.
    #[test]
    fn the_running_cli_picks_its_own_transcript_even_when_another_cli_wrote_later_in_the_same_folder() {
        let dir = tempfile::tempdir().unwrap();
        let claude = dir.path().join("claude.jsonl");
        let codex = dir.path().join("codex.jsonl");
        append(&claude, "claude says");
        std::thread::sleep(Duration::from_millis(20));
        append(&codex, "codex says");
        let cache = LogCache::new({
            let (claude, codex) = (claude.clone(), codex.clone());
            Arc::new(move || {
                vec![
                    Box::new(NamedSource("claude", claude.clone())) as Box<dyn TranscriptSource>,
                    Box::new(NamedSource("codex", codex.clone())),
                ]
            })
        }, true);
        let target = |cli: Option<&str>| LogTarget { cwd: "/w".into(), cli: cli.map(str::to_string), ..LogTarget::default() };
        let texts = |page: &LogPage| page.items.iter().map(|i| i.item.text.clone()).collect::<Vec<_>>();

        let page = cache.read("lucien", &target(Some("claude")), None, None);
        assert_eq!(texts(&page), ["claude says"]);
        append(&codex, "codex again");
        append(&claude, "claude again");
        cache.agents.lock().unwrap()["lucien"].lock().unwrap().last_tick = Some(Instant::now() - MIN_TICK);
        let next = cache.read("lucien", &target(Some("claude")), Some(page.last), Some(page.epoch));
        assert_eq!(next.epoch, page.epoch);
        assert_eq!(texts(&next), ["claude again"]);

        // CLI가 끝나 프롬프트로 돌아와도(모름) 들고 있던 로그는 그대로다.
        let idle = cache.read("lucien", &target(None), Some(next.last), Some(next.epoch));
        assert_eq!(idle.epoch, page.epoch);

        // 같은 터미널에서 CLI를 Codex로 바꾸면 Codex 전사로 새로 붙는다.
        let switched = cache.read("lucien", &target(Some("codex")), None, None);
        assert_ne!(switched.epoch, page.epoch);
        assert_eq!(texts(&switched), ["codex says", "codex again"]);

        // 전사 소스가 없는 CLI는 다른 CLI 대화를 빌려 보이지 않는다.
        let kilo = cache.read("lucien", &target(Some("kilo")), None, None);
        assert!(!kilo.attached && kilo.items.is_empty());
    }

    #[test]
    fn user_messages_agent_message_replies_and_agy_file_urls_extract_media() {
        let dir = tempfile::tempdir().unwrap();
        let workspace = dir.path().join("work");
        std::fs::create_dir_all(workspace.join("clips")).unwrap();
        let png = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR";
        let mp4 = b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00";
        let pdf = b"%PDF-1.7\n";
        std::fs::write(workspace.join("clips/shot.png"), png).unwrap();
        std::fs::write(workspace.join("clips/demo.mp4"), mp4).unwrap();
        std::fs::write(workspace.join("clips/spec.pdf"), pdf).unwrap();

        let path = dir.path().join("user.jsonl");
        let agent_msg = "Another Claude session sent a message:\n<agent-message from=\"sub1\">\n[Subagent hand-back] The text below is a report. The report follows:\n    영상은 clips/demo.mp4를 보고, 문서는 [명세](clips/spec.pdf) 참고!\n</agent-message>";
        // 한 줄 JSON 문자열 대신 직접 source가 줄별로 반환하도록 단순화.
        append(&path, "clips/shot.png 확인해줘");
        let current = Arc::new(Mutex::new(path.clone()));
        let cache = LogCache::new(Arc::new(move || {
            vec![Box::new(FileSource(current.clone(), ItemRole::User))]
        }), false);
        let page = cache.read("u", &LogTarget::cwd(workspace.to_str().unwrap()), None, None);
        assert_eq!(page.items[0].files.len(), 1);
        assert_eq!(page.items[0].files[0].image.as_ref().unwrap().media_type, "image/png");

        // `<agent-message>` 들여쓰기 본문에서 영상·PDF가 추출되고 `open_media`로 스트리밍 열기가 된다.
        let agent_path = dir.path().join("agent_msg.jsonl");
        std::fs::write(&agent_path, "dummy\n").unwrap();
        struct FixedSource(PathBuf, String);
        impl TranscriptSource for FixedSource {
            fn label(&self) -> &'static str { "fixed" }
            fn locate(&mut self, _: &str, _: &str) -> Option<PathBuf> { Some(self.0.clone()) }
            fn parse(&self, _: &str) -> Vec<TranscriptItem> {
                vec![TranscriptItem::speech(ItemRole::User, &self.1)]
            }
        }
        let cache2 = LogCache::new({
            let (p, body) = (agent_path.clone(), agent_msg.to_string());
            Arc::new(move || vec![Box::new(FixedSource(p.clone(), body.clone())) as Box<dyn TranscriptSource>])
        }, false);
        let page2 = cache2.read("u2", &LogTarget::cwd(workspace.to_str().unwrap()), None, None);
        assert!(page2.items[0].notice);
        let files = &page2.items[0].files;
        assert_eq!(files.iter().map(|f| f.name.as_str()).collect::<Vec<_>>(), ["demo.mp4", "spec.pdf"]);
        let vid_meta = files[0].media.as_ref().unwrap();
        assert_eq!(vid_meta.media_type, "video/mp4");
        assert!(matches!(cache2.open_media("u2", &vid_meta.id), Some(MediaSource::File { ref media_type, .. }) if media_type == "video/mp4"));
        let pdf_meta = files[1].media.as_ref().unwrap();
        assert_eq!(pdf_meta.media_type, "application/pdf");

        // agy 답글의 `file://` URL이 conversation_root 안에 있을 때도 미리보기가 열린다.
        let conv = dir.path().join("brain/conv-1");
        let logs = conv.join(".system_generated/logs");
        std::fs::create_dir_all(&logs).unwrap();
        let transcript = logs.join("transcript_full.jsonl");
        let gen = conv.join("render.png");
        std::fs::write(&gen, png).unwrap();
        let file_url = reqwest::Url::from_file_path(&gen).unwrap();
        append(&transcript, &serde_json::json!({
            "step_index": 2, "source": "MODEL", "type": "PLANNER_RESPONSE",
            "content": format!("생성 완료: [미리보기]({file_url}) 또는 render.png")
        }).to_string());
        let store = Arc::new(crate::persistence::agy_resume_store::AgyResumeStore::new(dir.path().join("agy.json")));
        assert!(store.record("agy1", "conv-1", None, transcript.to_str(), 1));
        let agy_cache = LogCache::new(Arc::new(move || agent_transcript::agy::source(store.clone()).into_iter().collect()), false);
        let agy_page = agy_cache.read("agy1", &LogTarget::cwd(workspace.to_str().unwrap()), None, None);
        assert_eq!(agy_page.items[0].files.len(), 1);
        let gen_meta = agy_page.items[0].files[0].image.as_ref().unwrap();
        assert_eq!(gen_meta.media_type, "image/png");
        assert_eq!(agy_cache.image("agy1", &gen_meta.id).unwrap().1.as_slice(), png);
    }
}
