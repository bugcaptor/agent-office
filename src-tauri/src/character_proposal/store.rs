// src-tauri/src/character_proposal/store.rs
//
// 캐릭터 설정 변경·채용 제안 영속 저장소(`<app_data>/character-proposals/`).
// - `proposals.json`: 모든 대기·완료 제안 목록(`CharacterProposalsFile`, version 1).
// - `images/<proposalId>-<kind>.png`: 첨부 이미지 사본(원본 경로에 의존하지 않음).
// - 불변식: 제안자(·출처 머신)·종류(`self` | `new`) 슬롯당 `pending` 제안은 최대 1개.
//   새 제안이 들어오면 이전 `pending`은 `superseded`로 바뀌고 스테이징 이미지는 정리된다.
//   완료된(`applied` | `rejected` | `superseded`) 기록은 `office-character status` 조회용으로 남긴다.

use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::{Path, PathBuf};

use crate::persistence::durable::{self, CorruptBackup};
use crate::types::{
    CharacterImageKind, CharacterImageSource, CharacterImageState, CharacterProposal,
    CharacterProposalFieldResult, CharacterProposalFields, CharacterProposalImage,
    CharacterProposalKind, CharacterProposalStatus, CharacterProposalsFile, ColorOverrides,
    WorkAgent,
};

const SCHEMA_VERSION: u32 = 1;
const PROPOSALS_FILE: &str = "proposals.json";
const IMAGES_DIR: &str = "images";
/// 슬롯당 보관할 최근 완료(applied/rejected/superseded) 이력 상한.
const MAX_RESOLVED_PER_SLOT: usize = 20;
/// PNG 8바이트 매직 헤더.
const PNG_MAGIC: [u8; 8] = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];

const MAX_SHORT_TEXT: usize = 120;
const MAX_PATH_TEXT: usize = 1024;
const MAX_PROMPT_TEXT: usize = 4_000;
const MAX_PERSONALITY_TEXT: usize = 16_000;
const MAX_NOTE_TEXT: usize = 2_000;

/// 새 제안 제출 입력.
#[derive(Debug, Clone)]
pub struct SubmitProposal {
    pub proposer_agent_id: Option<String>,
    pub proposer_name: Option<String>,
    pub source_machine: Option<String>,
    pub kind: CharacterProposalKind,
    pub fields: CharacterProposalFields,
    pub note: Option<String>,
}

/// 제안 등록 시 함께 첨부할 PNG 이미지 한 장(머신 간 번들 들여오기 등).
#[derive(Debug, Clone)]
pub struct StagedImage {
    pub kind: CharacterImageKind,
    pub source: CharacterImageSource,
    pub source_name: Option<String>,
    pub png_bytes: Vec<u8>,
}

/// 제출 결과: 새로 등록된 제안과 `superseded`로 밀린 이전 대기 제안 id들.
#[derive(Debug, Clone, PartialEq)]
pub struct SubmitResult {
    pub proposal: CharacterProposal,
    pub superseded_ids: Vec<String>,
}

#[derive(Clone)]
pub struct ProposalStore {
    root: PathBuf,
    backup: CorruptBackup,
}

impl ProposalStore {
    pub fn new(root: PathBuf) -> Self {
        Self { root, backup: CorruptBackup::default() }
    }

    pub fn in_app_data(app_data: &Path) -> Self {
        Self::new(super::root(app_data))
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn file_path(&self) -> PathBuf {
        self.root.join(PROPOSALS_FILE)
    }

    pub fn images_dir(&self) -> PathBuf {
        self.root.join(IMAGES_DIR)
    }

    /// 안전한 파일명 검증 후 스테이징 이미지 절대 경로를 돌려준다.
    pub fn image_path(&self, file_name: &str) -> Result<PathBuf, String> {
        validate_safe_file_name(file_name)?;
        Ok(self.images_dir().join(file_name))
    }

    fn read_disk(&self) -> Result<Option<CharacterProposalsFile>, String> {
        let bytes = match fs::read(self.file_path()) {
            Ok(b) => b,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(e.to_string()),
        };
        let file: CharacterProposalsFile =
            serde_json::from_slice(&bytes).map_err(|e| format!("JSON 해석 실패: {e}"))?;
        if file.version != SCHEMA_VERSION {
            return Err(format!("지원하지 않는 버전 {}", file.version));
        }
        Ok(Some(file))
    }

    /// 저장 파일을 읽는다. 파일이 없으면 빈 상태, 손상됐으면 백업 후 오류.
    pub fn try_load(&self) -> Result<CharacterProposalsFile, String> {
        match self.read_disk() {
            Ok(Some(file)) => Ok(file),
            Ok(None) => Ok(CharacterProposalsFile::empty()),
            Err(reason) => {
                let backup = self.backup.backup(&self.file_path());
                let suffix = backup
                    .as_ref()
                    .map(|p| format!(" (원본 보존: {})", p.display()))
                    .unwrap_or_default();
                Err(format!("proposals.json을 읽을 수 없습니다: {reason}{suffix}"))
            }
        }
    }

    fn save_file(&self, file: &CharacterProposalsFile) -> Result<(), String> {
        if let Err(reason) = self.read_disk() {
            return Err(format!("proposals.json을 읽을 수 없어 저장하지 않았습니다: {reason}"));
        }
        let bytes = serde_json::to_vec_pretty(file).map_err(|e| e.to_string())?;
        durable::write_atomic(&self.file_path(), &bytes).map_err(|e| e.to_string())
    }

    /// 모든 제안을 대기 중 먼저, 그다음 최근 갱신 순으로 돌려준다.
    pub fn list(&self) -> Result<Vec<CharacterProposal>, String> {
        let mut proposals = self.try_load()?.proposals;
        sort_proposals(&mut proposals);
        Ok(proposals)
    }

    /// 특정 제안자의 로컬 제안(`source_machine == None`)만 조회한다.
    pub fn list_for_proposer(
        &self,
        proposer_agent_id: Option<&str>,
        kind: Option<CharacterProposalKind>,
    ) -> Result<Vec<CharacterProposal>, String> {
        let mut proposals: Vec<CharacterProposal> = self
            .try_load()?
            .proposals
            .into_iter()
            .filter(|p| {
                p.proposer_agent_id.as_deref() == proposer_agent_id
                    && p.source_machine.is_none()
                    && kind.is_none_or(|k| p.kind == k)
            })
            .collect();
        sort_proposals(&mut proposals);
        Ok(proposals)
    }

    /// 특정 제안자의 현재 대기 중인 제안(있으면)을 돌려준다.
    pub fn pending_for(
        &self,
        proposer_agent_id: Option<&str>,
        kind: CharacterProposalKind,
    ) -> Result<Option<CharacterProposal>, String> {
        let file = self.try_load()?;
        Ok(file.proposals.into_iter().find(|p| {
            p.status == CharacterProposalStatus::Pending
                && p.proposer_agent_id.as_deref() == proposer_agent_id
                && p.source_machine.is_none()
                && p.kind == kind
        }))
    }

    /// 새 제안을 등록한다. 같은 슬롯의 기존 `pending` 제안은 `superseded`로 바뀐다.
    pub fn submit(&self, req: SubmitProposal, now: u64) -> Result<SubmitResult, String> {
        self.submit_with_images(req, Vec::new(), now)
    }

    /// 새 제안과 첨부 PNG 이미지들을 함께 등록한다.
    /// 이미지 검증을 먼저 수행해 잘못된 이미지가 있으면 제안을 저장하지 않는다.
    pub fn submit_with_images(
        &self,
        req: SubmitProposal,
        images: Vec<StagedImage>,
        now: u64,
    ) -> Result<SubmitResult, String> {
        let fields = normalize_and_validate_fields(&req.fields)?;
        match req.kind {
            CharacterProposalKind::SelfEdit => {
                if req.proposer_agent_id.as_deref().unwrap_or("").trim().is_empty() {
                    return Err("character-no-self: self proposal requires a character id".into());
                }
                if fields.is_empty() && images.is_empty() {
                    return Err("character-empty: propose at least one field to change".into());
                }
            }
            CharacterProposalKind::New => {
                if fields.name.as_deref().unwrap_or("").is_empty() {
                    return Err("character-name-required: new character proposal requires --name".into());
                }
            }
        }
        for img in &images {
            validate_png(&img.png_bytes)?;
        }
        let note = normalize_note(req.note)?;
        let mut file = self.try_load()?;
        let slot = slot_key(
            req.proposer_agent_id.as_deref(),
            req.source_machine.as_deref(),
            req.kind,
        );
        let mut superseded_ids = Vec::new();
        let mut files_to_delete = Vec::new();
        for existing in &mut file.proposals {
            if existing.status == CharacterProposalStatus::Pending
                && slot_key(
                    existing.proposer_agent_id.as_deref(),
                    existing.source_machine.as_deref(),
                    existing.kind,
                ) == slot
            {
                existing.status = CharacterProposalStatus::Superseded;
                existing.updated_at = now;
                existing.resolved_at = Some(now);
                superseded_ids.push(existing.id.clone());
                collect_image_files(existing, &mut files_to_delete);
            }
        }

        let id = next_id(&file.proposals);
        let mut attached = Vec::with_capacity(images.len());
        let mut written_files = Vec::new();
        for img in images {
            let file_name = format!("{id}-{}.png", img.kind.as_str());
            let dest = self.image_path(&file_name)?;
            if let Err(e) = durable::write_atomic(&dest, &img.png_bytes) {
                self.delete_image_files(&written_files);
                return Err(format!("failed to write image: {e}"));
            }
            written_files.push(file_name.clone());
            attached.push(CharacterProposalImage {
                kind: img.kind,
                source: img.source,
                state: CharacterImageState::Ready,
                file_name: Some(file_name),
                source_name: img.source_name.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
                prompt: None,
                error: None,
                updated_at: now,
            });
        }
        let proposal = CharacterProposal {
            id,
            proposer_agent_id: req.proposer_agent_id.filter(|s| !s.trim().is_empty()),
            proposer_name: req.proposer_name.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
            source_machine: req.source_machine.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
            kind: req.kind,
            fields,
            images: attached,
            note,
            status: CharacterProposalStatus::Pending,
            field_results: None,
            created_agent_id: None,
            created_at: now,
            updated_at: now,
            resolved_at: None,
        };
        file.proposals.push(proposal.clone());
        prune_resolved(&mut file.proposals, &mut files_to_delete);
        if let Err(e) = self.save_file(&file) {
            self.delete_image_files(&written_files);
            return Err(e);
        }
        self.delete_image_files(&files_to_delete);
        Ok(SubmitResult { proposal, superseded_ids })
    }

    /// 대기 중인 제안에 PNG 바이트를 복사·첨부한다(파일 경로에 의존하지 않도록 사본 저장).
    /// `self` 제안이 없으면 이미지만 담은 새 대기 제안을 만든다. `new`는 먼저 `propose --new`가 있어야 한다.
    #[allow(clippy::too_many_arguments)]
    pub fn attach_image_bytes(
        &self,
        proposer_agent_id: Option<&str>,
        proposer_name: Option<String>,
        kind: CharacterProposalKind,
        image_kind: CharacterImageKind,
        source: CharacterImageSource,
        source_name: Option<String>,
        prompt: Option<String>,
        png_bytes: &[u8],
        now: u64,
    ) -> Result<CharacterProposal, String> {
        validate_png(png_bytes)?;
        let mut file = self.try_load()?;
        let idx = self.ensure_pending_index(&mut file, proposer_agent_id, proposer_name, kind, now)?;
        let proposal_id = file.proposals[idx].id.clone();
        let file_name = format!("{proposal_id}-{}.png", image_kind.as_str());
        let dest = self.image_path(&file_name)?;
        durable::write_atomic(&dest, png_bytes).map_err(|e| format!("failed to write image: {e}"))?;

        let entry = CharacterProposalImage {
            kind: image_kind,
            source,
            state: CharacterImageState::Ready,
            file_name: Some(file_name),
            source_name: source_name.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
            prompt: prompt.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
            error: None,
            updated_at: now,
        };
        upsert_image(&mut file.proposals[idx], entry, now);
        let updated = file.proposals[idx].clone();
        self.save_file(&file)?;
        Ok(updated)
    }

    /// Codex 이미지 생성 시작을 기록한다(`state = generating`).
    pub fn begin_image_generation(
        &self,
        proposer_agent_id: Option<&str>,
        proposer_name: Option<String>,
        kind: CharacterProposalKind,
        image_kind: CharacterImageKind,
        prompt: String,
        now: u64,
    ) -> Result<CharacterProposal, String> {
        let mut file = self.try_load()?;
        let idx = self.ensure_pending_index(&mut file, proposer_agent_id, proposer_name, kind, now)?;
        let existing_file = file.proposals[idx]
            .images
            .iter()
            .find(|img| img.kind == image_kind)
            .and_then(|img| img.file_name.clone());
        let entry = CharacterProposalImage {
            kind: image_kind,
            source: CharacterImageSource::Codex,
            state: CharacterImageState::Generating,
            file_name: existing_file,
            source_name: None,
            prompt: Some(prompt),
            error: None,
            updated_at: now,
        };
        upsert_image(&mut file.proposals[idx], entry, now);
        let updated = file.proposals[idx].clone();
        self.save_file(&file)?;
        Ok(updated)
    }

    /// Codex 이미지 생성 실패를 기록한다(`state = failed`).
    pub fn fail_image_generation(
        &self,
        proposal_id: &str,
        image_kind: CharacterImageKind,
        prompt: String,
        error: String,
        now: u64,
    ) -> Result<Option<CharacterProposal>, String> {
        let mut file = self.try_load()?;
        let Some(p) = file
            .proposals
            .iter_mut()
            .find(|p| p.id == proposal_id && p.status == CharacterProposalStatus::Pending)
        else {
            return Ok(None);
        };
        let entry = CharacterProposalImage {
            kind: image_kind,
            source: CharacterImageSource::Codex,
            state: CharacterImageState::Failed,
            file_name: None,
            source_name: None,
            prompt: Some(prompt),
            error: Some(error),
            updated_at: now,
        };
        upsert_image(p, entry, now);
        let updated = p.clone();
        self.save_file(&file)?;
        Ok(Some(updated))
    }

    /// 대기 중인 제안을 철회(삭제)하고 스테이징 이미지 파일도 정리한다.
    pub fn withdraw(
        &self,
        proposer_agent_id: Option<&str>,
        kind: CharacterProposalKind,
    ) -> Result<Option<CharacterProposal>, String> {
        let mut file = self.try_load()?;
        let Some(pos) = file.proposals.iter().position(|p| {
            p.status == CharacterProposalStatus::Pending
                && p.proposer_agent_id.as_deref() == proposer_agent_id
                && p.source_machine.is_none()
                && p.kind == kind
        }) else {
            return Ok(None);
        };
        let removed = file.proposals.remove(pos);
        let mut files_to_delete = Vec::new();
        collect_image_files(&removed, &mut files_to_delete);
        self.save_file(&file)?;
        self.delete_image_files(&files_to_delete);
        Ok(Some(removed))
    }

    /// 사람이 제안을 적용·거절한 결과를 기록한다(`status` 조회용 이력으로 남긴다).
    pub fn resolve(
        &self,
        id: &str,
        status: CharacterProposalStatus,
        field_results: BTreeMap<String, CharacterProposalFieldResult>,
        created_agent_id: Option<String>,
        now: u64,
    ) -> Result<CharacterProposal, String> {
        if !matches!(status, CharacterProposalStatus::Applied | CharacterProposalStatus::Rejected) {
            return Err("character-bad-status: resolve status must be applied or rejected".into());
        }
        let mut file = self.try_load()?;
        let Some(p) = file.proposals.iter_mut().find(|p| p.id == id) else {
            return Err(format!("character-not-found: proposal {id} not found"));
        };
        if p.status != CharacterProposalStatus::Pending {
            return Err(format!("character-not-pending: proposal {id} is already {:?}", p.status));
        }
        p.status = status;
        p.field_results = (!field_results.is_empty()).then_some(field_results);
        p.created_agent_id = created_agent_id;
        p.updated_at = now;
        p.resolved_at = Some(now);
        let mut files_to_delete = Vec::new();
        collect_image_files(p, &mut files_to_delete);
        let resolved = p.clone();
        prune_resolved(&mut file.proposals, &mut files_to_delete);
        self.save_file(&file)?;
        self.delete_image_files(&files_to_delete);
        Ok(resolved)
    }

    fn ensure_pending_index(
        &self,
        file: &mut CharacterProposalsFile,
        proposer_agent_id: Option<&str>,
        proposer_name: Option<String>,
        kind: CharacterProposalKind,
        now: u64,
    ) -> Result<usize, String> {
        if let Some(idx) = file.proposals.iter().position(|p| {
            p.status == CharacterProposalStatus::Pending
                && p.proposer_agent_id.as_deref() == proposer_agent_id
                && p.source_machine.is_none()
                && p.kind == kind
        }) {
            return Ok(idx);
        }
        match kind {
            CharacterProposalKind::SelfEdit => {
                if proposer_agent_id.unwrap_or("").trim().is_empty() {
                    return Err("character-no-self: self proposal requires a character id".into());
                }
                let id = next_id(&file.proposals);
                file.proposals.push(CharacterProposal {
                    id,
                    proposer_agent_id: proposer_agent_id.map(str::to_string),
                    proposer_name: proposer_name.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
                    source_machine: None,
                    kind,
                    fields: CharacterProposalFields::default(),
                    images: Vec::new(),
                    note: None,
                    status: CharacterProposalStatus::Pending,
                    field_results: None,
                    created_agent_id: None,
                    created_at: now,
                    updated_at: now,
                    resolved_at: None,
                });
                Ok(file.proposals.len() - 1)
            }
            CharacterProposalKind::New => Err(
                "character-no-pending: no pending new-character proposal; run `office-character propose --new --name <name>` first".into(),
            ),
        }
    }

    fn delete_image_files(&self, names: &[String]) {
        for name in names {
            if let Ok(path) = self.image_path(name) {
                let _ = fs::remove_file(path);
            }
        }
    }
}

fn slot_key<'a>(
    proposer_agent_id: Option<&'a str>,
    source_machine: Option<&'a str>,
    kind: CharacterProposalKind,
) -> (Option<&'a str>, Option<&'a str>, CharacterProposalKind) {
    (proposer_agent_id, source_machine, kind)
}

fn next_id(existing: &[CharacterProposal]) -> String {
    loop {
        let candidate = format!("cp-{}", &uuid::Uuid::new_v4().simple().to_string()[..8]);
        if !existing.iter().any(|p| p.id == candidate) {
            return candidate;
        }
    }
}

fn sort_proposals(proposals: &mut [CharacterProposal]) {
    proposals.sort_by(|a, b| {
        let a_pending = a.status == CharacterProposalStatus::Pending;
        let b_pending = b.status == CharacterProposalStatus::Pending;
        b_pending
            .cmp(&a_pending)
            .then_with(|| b.updated_at.cmp(&a.updated_at))
            .then_with(|| b.created_at.cmp(&a.created_at))
    });
}

fn upsert_image(proposal: &mut CharacterProposal, entry: CharacterProposalImage, now: u64) {
    if let Some(slot) = proposal.images.iter_mut().find(|img| img.kind == entry.kind) {
        *slot = entry;
    } else {
        proposal.images.push(entry);
    }
    proposal.updated_at = now;
}

fn collect_image_files(proposal: &CharacterProposal, out: &mut Vec<String>) {
    for img in &proposal.images {
        if let Some(name) = &img.file_name {
            out.push(name.clone());
        }
    }
}

fn prune_resolved(proposals: &mut Vec<CharacterProposal>, files_to_delete: &mut Vec<String>) {
    type Key = (Option<String>, Option<String>, CharacterProposalKind);
    let mut by_slot: HashMap<Key, Vec<usize>> = HashMap::new();
    for (idx, p) in proposals.iter().enumerate() {
        if p.status != CharacterProposalStatus::Pending {
            let key = (p.proposer_agent_id.clone(), p.source_machine.clone(), p.kind);
            by_slot.entry(key).or_default().push(idx);
        }
    }
    let mut drop_indices = Vec::new();
    for mut indices in by_slot.into_values() {
        if indices.len() <= MAX_RESOLVED_PER_SLOT {
            continue;
        }
        indices.sort_by(|&a, &b| {
            proposals[b]
                .updated_at
                .cmp(&proposals[a].updated_at)
                .then_with(|| proposals[b].created_at.cmp(&proposals[a].created_at))
        });
        drop_indices.extend_from_slice(&indices[MAX_RESOLVED_PER_SLOT..]);
    }
    drop_indices.sort_unstable();
    for idx in drop_indices.into_iter().rev() {
        let removed = proposals.remove(idx);
        collect_image_files(&removed, files_to_delete);
    }
}

pub fn validate_png(bytes: &[u8]) -> Result<(), String> {
    if bytes.is_empty() {
        return Err("character-bad-image: image file is empty".into());
    }
    if bytes.len() > super::MAX_ATTACHMENT_BYTES {
        return Err(format!(
            "character-image-too-large: image exceeds {} bytes",
            super::MAX_ATTACHMENT_BYTES
        ));
    }
    if bytes.len() < PNG_MAGIC.len() || bytes[..PNG_MAGIC.len()] != PNG_MAGIC {
        return Err("character-bad-image: image must be a PNG file".into());
    }
    Ok(())
}

fn validate_safe_file_name(name: &str) -> Result<(), String> {
    if name.is_empty() || name.contains('/') || name.contains('\\') || name.contains("..") {
        return Err("character-bad-file: unsafe image file name".into());
    }
    Ok(())
}

/// 새 제안에 `cwd`가 있으면. 세션 폴더는 일을 시작할 때 저장소로 정한다.
pub const CWD_REMOVED: &str = "character-validation: cwd is no longer a character field (characters have no working folder; the repository is chosen when work starts)";

fn normalize_note(note: Option<String>) -> Result<Option<String>, String> {
    let Some(raw) = note else { return Ok(None) };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.chars().count() > MAX_NOTE_TEXT {
        return Err(format!("character-validation: note exceeds {MAX_NOTE_TEXT} characters"));
    }
    Ok(Some(trimmed.to_string()))
}

fn normalize_opt_string(
    field: &str,
    val: &Option<Option<String>>,
    max_chars: usize,
) -> Result<Option<Option<String>>, String> {
    match val {
        None => Ok(None),
        Some(None) => Ok(Some(None)),
        Some(Some(raw)) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                return Ok(Some(None));
            }
            if trimmed.chars().count() > max_chars {
                return Err(format!("character-validation: {field} exceeds {max_chars} characters"));
            }
            Ok(Some(Some(trimmed.to_string())))
        }
    }
}

pub fn normalize_hex_color(slot: &str, raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    let bytes = trimmed.as_bytes();
    if bytes.len() != 7 || bytes[0] != b'#' || !bytes[1..].iter().all(|b| b.is_ascii_hexdigit()) {
        return Err(format!(
            "character-validation: colors.{slot} must be #rrggbb hex, got {raw:?}"
        ));
    }
    Ok(trimmed.to_ascii_lowercase())
}

fn normalize_colors(val: &Option<Option<ColorOverrides>>) -> Result<Option<Option<ColorOverrides>>, String> {
    match val {
        None => Ok(None),
        Some(None) => Ok(Some(None)),
        Some(Some(c)) => {
            let skin = match &c.skin {
                Some(s) if !s.trim().is_empty() => Some(normalize_hex_color("skin", s)?),
                _ => None,
            };
            let hair = match &c.hair {
                Some(s) if !s.trim().is_empty() => Some(normalize_hex_color("hair", s)?),
                _ => None,
            };
            let shirt = match &c.shirt {
                Some(s) if !s.trim().is_empty() => Some(normalize_hex_color("shirt", s)?),
                _ => None,
            };
            if skin.is_none() && hair.is_none() && shirt.is_none() {
                Ok(Some(None))
            } else {
                Ok(Some(Some(ColorOverrides { skin, hair, shirt })))
            }
        }
    }
}

fn normalize_work_agent(val: &Option<Option<WorkAgent>>) -> Result<Option<Option<WorkAgent>>, String> {
    match val {
        None => Ok(None),
        Some(None) => Ok(Some(None)),
        Some(Some(a)) => {
            let model = a.model.as_deref().map(str::trim).filter(|s| !s.is_empty());
            let effort = a.effort.as_deref().map(str::trim).filter(|s| !s.is_empty());
            if let Some(m) = model {
                if m.chars().count() > MAX_SHORT_TEXT {
                    return Err(format!("character-validation: defaultAgent.model exceeds {MAX_SHORT_TEXT} characters"));
                }
            }
            if let Some(e) = effort {
                if e.chars().count() > MAX_SHORT_TEXT {
                    return Err(format!("character-validation: defaultAgent.effort exceeds {MAX_SHORT_TEXT} characters"));
                }
            }
            Ok(Some(Some(WorkAgent {
                cli: a.cli.clone(),
                model: model.map(str::to_string),
                effort: effort.map(str::to_string),
            })))
        }
    }
}

pub fn normalize_and_validate_fields(
    fields: &CharacterProposalFields,
) -> Result<CharacterProposalFields, String> {
    let name = match &fields.name {
        None => None,
        Some(raw) => {
            let t = raw.trim();
            if t.is_empty() {
                return Err("character-validation: name cannot be empty".into());
            }
            if t.chars().count() > 80 {
                return Err("character-validation: name exceeds 80 characters".into());
            }
            Some(t.to_string())
        }
    };
    let role = match &fields.role {
        None => None,
        Some(raw) => {
            let t = raw.trim();
            if t.chars().count() > MAX_SHORT_TEXT {
                return Err(format!("character-validation: role exceeds {MAX_SHORT_TEXT} characters"));
            }
            Some(t.to_string())
        }
    };
    let seed = match &fields.seed {
        None => None,
        Some(raw) => {
            let t = raw.trim();
            if t.is_empty() {
                return Err("character-validation: seed cannot be empty".into());
            }
            if t.chars().count() > MAX_SHORT_TEXT {
                return Err(format!("character-validation: seed exceeds {MAX_SHORT_TEXT} characters"));
            }
            Some(t.to_string())
        }
    };

    Ok(CharacterProposalFields {
        name,
        role,
        personality_prompt: normalize_opt_string("personalityPrompt", &fields.personality_prompt, MAX_PERSONALITY_TEXT)?,
        archetype: normalize_opt_string("archetype", &fields.archetype, 80)?,
        colors: normalize_colors(&fields.colors)?,
        seed,
        keyboard_sound: normalize_opt_string("keyboardSound", &fields.keyboard_sound, MAX_SHORT_TEXT)?,
        portrait_request: normalize_opt_string("portraitRequest", &fields.portrait_request, MAX_PROMPT_TEXT)?,
        sprite_request: normalize_opt_string("spriteRequest", &fields.sprite_request, MAX_PROMPT_TEXT)?,
        minimi_request: normalize_opt_string("minimiRequest", &fields.minimi_request, MAX_PROMPT_TEXT)?,
        // 캐릭터와 저장소는 분리되어 캐릭터에는 작업 폴더가 없다. 예전 제안 파일을 읽으려고 필드만 남긴다.
        cwd: match &fields.cwd {
            None => None,
            Some(_) => return Err(CWD_REMOVED.into()),
        },
        startup_command: normalize_opt_string("startupCommand", &fields.startup_command, MAX_PATH_TEXT)?,
        shell: normalize_opt_string("shell", &fields.shell, MAX_SHORT_TEXT)?,
        default_agent: normalize_work_agent(&fields.default_agent)?,
        default_role_id: normalize_opt_string("defaultRoleId", &fields.default_role_id, MAX_SHORT_TEXT)?,
        // 예전 셸 캐릭터 플래그는 읽기만 하고 버린다.
        legacy_shell_assist: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::CharacterFieldDecision;

    fn tiny_png(tag: &[u8]) -> Vec<u8> {
        let mut bytes = PNG_MAGIC.to_vec();
        bytes.extend_from_slice(tag);
        bytes
    }

    fn self_submit(agent_id: &str, name: &str) -> SubmitProposal {
        SubmitProposal {
            proposer_agent_id: Some(agent_id.into()),
            proposer_name: Some("Ada".into()),
            source_machine: None,
            kind: CharacterProposalKind::SelfEdit,
            fields: CharacterProposalFields { name: Some(name.into()), ..Default::default() },
            note: Some("rename".into()),
        }
    }

    #[test]
    fn one_pending_per_character_and_supersedes_previous_while_keeping_history() {
        let tmp = tempfile::tempdir().unwrap();
        let store = ProposalStore::new(tmp.path().to_path_buf());

        let first = store.submit(self_submit("a1", "Ada 1"), 1000).unwrap();
        assert_eq!(first.superseded_ids, Vec::<String>::new());
        assert_eq!(first.proposal.status, CharacterProposalStatus::Pending);

        // Attach an image to first so we verify its file gets cleaned up on supersede.
        let with_img = store
            .attach_image_bytes(
                Some("a1"),
                Some("Ada".into()),
                CharacterProposalKind::SelfEdit,
                CharacterImageKind::Portrait,
                CharacterImageSource::File,
                Some("p.png".into()),
                None,
                &tiny_png(b"v1"),
                1100,
            )
            .unwrap();
        let old_file = with_img.images[0].file_name.clone().unwrap();
        assert!(store.image_path(&old_file).unwrap().exists());

        // Second self proposal by same character supersedes the first.
        let second = store.submit(self_submit("a1", "Ada 2"), 2000).unwrap();
        assert_eq!(second.superseded_ids, vec![first.proposal.id.clone()]);
        assert!(!store.image_path(&old_file).unwrap().exists(), "superseded image cleaned up");

        // Another character's self proposal and a1's new-character proposal remain independent.
        let other = store.submit(self_submit("a2", "Bo 1"), 2100).unwrap();
        assert!(other.superseded_ids.is_empty());
        let recruit = store
            .submit(
                SubmitProposal {
                    proposer_agent_id: Some("a1".into()),
                    proposer_name: Some("Ada".into()),
                    source_machine: None,
                    kind: CharacterProposalKind::New,
                    fields: CharacterProposalFields { name: Some("루나".into()), ..Default::default() },
                    note: None,
                },
                2200,
            )
            .unwrap();
        assert!(recruit.superseded_ids.is_empty());

        let a1_list = store.list_for_proposer(Some("a1"), None).unwrap();
        assert_eq!(a1_list.len(), 3);
        let pending_self = store.pending_for(Some("a1"), CharacterProposalKind::SelfEdit).unwrap().unwrap();
        assert_eq!(pending_self.id, second.proposal.id);
        let superseded = a1_list.iter().find(|p| p.id == first.proposal.id).unwrap();
        assert_eq!(superseded.status, CharacterProposalStatus::Superseded);
        assert_eq!(superseded.resolved_at, Some(2000));
    }

    #[test]
    fn resolve_keeps_field_results_and_human_edited_values_for_status() {
        let tmp = tempfile::tempdir().unwrap();
        let store = ProposalStore::new(tmp.path().to_path_buf());
        let sub = store.submit(self_submit("a1", "Ada v2"), 1000).unwrap();

        let mut results = BTreeMap::new();
        results.insert(
            "name".into(),
            CharacterProposalFieldResult {
                decision: CharacterFieldDecision::Edited,
                applied_value: Some(serde_json::json!("Ada Prime")),
            },
        );
        results.insert(
            "cwd".into(),
            CharacterProposalFieldResult { decision: CharacterFieldDecision::Rejected, applied_value: None },
        );
        let resolved = store
            .resolve(&sub.proposal.id, CharacterProposalStatus::Applied, results, None, 2000)
            .unwrap();
        assert_eq!(resolved.status, CharacterProposalStatus::Applied);
        assert_eq!(resolved.resolved_at, Some(2000));
        assert!(store.pending_for(Some("a1"), CharacterProposalKind::SelfEdit).unwrap().is_none());

        let list = store.list_for_proposer(Some("a1"), Some(CharacterProposalKind::SelfEdit)).unwrap();
        assert_eq!(list.len(), 1);
        let fr = list[0].field_results.as_ref().unwrap();
        assert_eq!(fr["name"].decision, CharacterFieldDecision::Edited);
        assert_eq!(fr["name"].applied_value, Some(serde_json::json!("Ada Prime")));
        assert_eq!(fr["cwd"].decision, CharacterFieldDecision::Rejected);
    }

    #[test]
    fn withdraw_removes_pending_proposal_and_staged_image() {
        let tmp = tempfile::tempdir().unwrap();
        let store = ProposalStore::new(tmp.path().to_path_buf());
        let with_img = store
            .attach_image_bytes(
                Some("a1"),
                None,
                CharacterProposalKind::SelfEdit,
                CharacterImageKind::Sprite,
                CharacterImageSource::File,
                Some("s.png".into()),
                None,
                &tiny_png(b"sprite"),
                1000,
            )
            .unwrap();
        let fname = with_img.images[0].file_name.clone().unwrap();
        assert!(store.image_path(&fname).unwrap().exists());

        let removed = store.withdraw(Some("a1"), CharacterProposalKind::SelfEdit).unwrap().unwrap();
        assert_eq!(removed.id, with_img.id);
        assert!(!store.image_path(&fname).unwrap().exists());
        assert!(store.pending_for(Some("a1"), CharacterProposalKind::SelfEdit).unwrap().is_none());
        assert!(store.withdraw(Some("a1"), CharacterProposalKind::SelfEdit).unwrap().is_none());
    }

    #[test]
    fn corrupt_proposals_file_is_backed_up_and_not_overwritten() {
        let tmp = tempfile::tempdir().unwrap();
        let store = ProposalStore::new(tmp.path().to_path_buf());
        fs::write(store.file_path(), b"{broken").unwrap();
        assert!(store.try_load().is_err());
        assert!(store.submit(self_submit("a1", "Ada"), 1000).is_err());
        assert_eq!(fs::read(store.file_path()).unwrap(), b"{broken");
        let backups: Vec<_> = fs::read_dir(tmp.path())
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().starts_with("proposals.json.corrupt-"))
            .collect();
        assert_eq!(backups.len(), 1);
    }

    #[test]
    fn validates_colors_png_and_empty_fields() {
        let tmp = tempfile::tempdir().unwrap();
        let store = ProposalStore::new(tmp.path().to_path_buf());
        assert!(validate_png(b"not a png").is_err());
        assert!(validate_png(&tiny_png(b"ok")).is_ok());

        let bad_color = SubmitProposal {
            proposer_agent_id: Some("a1".into()),
            proposer_name: None,
            source_machine: None,
            kind: CharacterProposalKind::SelfEdit,
            fields: CharacterProposalFields {
                colors: Some(Some(ColorOverrides { skin: Some("red".into()), hair: None, shirt: None })),
                ..Default::default()
            },
            note: None,
        };
        assert!(store.submit(bad_color, 1000).is_err());

        let empty_self = SubmitProposal {
            proposer_agent_id: Some("a1".into()),
            proposer_name: None,
            source_machine: None,
            kind: CharacterProposalKind::SelfEdit,
            fields: CharacterProposalFields::default(),
            note: None,
        };
        assert!(store.submit(empty_self, 1000).is_err());

        let nameless_new = SubmitProposal {
            proposer_agent_id: None,
            proposer_name: None,
            source_machine: None,
            kind: CharacterProposalKind::New,
            fields: CharacterProposalFields { role: Some("qa".into()), ..Default::default() },
            note: None,
        };
        assert!(store.submit(nameless_new, 1000).is_err());
    }
}
