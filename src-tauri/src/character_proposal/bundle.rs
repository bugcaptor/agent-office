// src-tauri/src/character_proposal/bundle.rs
//
// 머신 간 캐릭터 내보내기·들여오기 번들(`PortableProfile` + `CharacterBundle`).
// TS `src/shared/types/characterBundle.ts`·`src/renderer/profile/characterIo.ts`와 같은 스키마를 쓴다.
// 로컬 환경 필드(cwd·startupCommand·shell·defaultAgent·defaultRoleId·shellAssist)는 내보내지 않고,
// 받는 쪽에서는 새 캐릭터 제안(`kind: "new"`, `sourceMachine` 표시)으로 등록해 사람이 승인하면
// 퇴근 상태로 생성한다.

use std::path::Path;

use base64::Engine as _;
use serde::{Deserialize, Serialize};

use super::store::{validate_png, ProposalStore, StagedImage, SubmitProposal, SubmitResult};
use crate::persistence::png_store::{MAX_MINIMI_BYTES, MAX_PORTRAIT_BYTES, MAX_SPRITE_BYTES};
use crate::types::{
    AgentProfile, CharacterImageKind, CharacterImageSource, CharacterProposalFields,
    CharacterProposalKind, ColorOverrides,
};

pub const CHARACTER_BUNDLE_KIND: &str = "agent-office.character";
pub const CHARACTER_BUNDLE_SCHEMA_VERSION: u32 = 1;

/// `AgentProfile`에서 이식 가능한 정체성·외형 필드만 추린 부분집합.
/// TS `PortableProfile` 미러.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PortableProfile {
    pub name: String,
    #[serde(default)]
    pub role: String,
    #[serde(default)]
    pub seed: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub archetype: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub colors: Option<ColorOverrides>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub portrait_request: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sprite_request: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub minimi_request: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub personality_prompt: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub keyboard_sound: Option<String>,
    /// 레거시 번들의 `note`(가져올 때 `personality_prompt`에 합쳐 읽는다).
    #[serde(default, rename = "note", skip_serializing_if = "Option::is_none")]
    pub legacy_note: Option<String>,
    /// 레거시 번들의 `appearance`(가져올 때 비어 있는 초상·스프라이트 프롬프트에 복사).
    #[serde(default, rename = "appearance", skip_serializing_if = "Option::is_none")]
    pub legacy_appearance: Option<String>,
}

/// 자기완결형 캐릭터 번들(프로필 + base64 PNG 임베드). TS `CharacterBundle` 미러.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CharacterBundle {
    pub kind: String,
    pub schema_version: u32,
    pub profile: PortableProfile,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub portrait_png_base64: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sprite_png_base64: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub minimi_png_base64: Option<String>,
}

/// 다른 머신에서 들어온 캐릭터 번들 수신 입력.
#[derive(Debug, Clone)]
pub struct ReceiveBundle {
    pub bundle: CharacterBundle,
    pub from_machine_id: String,
    pub from_machine_name: String,
    pub source_agent_id: Option<String>,
    pub from_agent_name: Option<String>,
    pub note: Option<String>,
}

fn optional_trim(s: Option<&str>) -> Option<String> {
    s.map(str::trim).filter(|v| !v.is_empty()).map(str::to_string)
}

fn normalize_colors(colors: Option<&ColorOverrides>) -> Option<ColorOverrides> {
    let c = colors?;
    let skin = optional_trim(c.skin.as_deref());
    let hair = optional_trim(c.hair.as_deref());
    let shirt = optional_trim(c.shirt.as_deref());
    if skin.is_none() && hair.is_none() && shirt.is_none() {
        None
    } else {
        Some(ColorOverrides { skin, hair, shirt })
    }
}

fn read_png_base64(path: &Path, max_bytes: usize, label: &str) -> Result<Option<String>, String> {
    let bytes = match std::fs::read(path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("character-read-{label}: {e}")),
    };
    if bytes.len() > max_bytes {
        return Err(format!("bundle-{label}-too-large: exceeds {max_bytes} bytes"));
    }
    validate_png(&bytes)?;
    Ok(Some(base64::engine::general_purpose::STANDARD.encode(bytes)))
}

/// 로컬 `AgentProfile`과 커스텀 이미지(초상·스프라이트·미니미)를 `CharacterBundle`로 내보낸다.
/// 로컬 환경 필드(`cwd`·`startupCommand`·`shell`·`defaultAgent`·`defaultRoleId`·`shellAssist`)는 제외한다.
pub fn export_bundle(app_data: &Path, profile: &AgentProfile) -> Result<CharacterBundle, String> {
    let name = profile.name.trim();
    if name.is_empty() {
        return Err("bundle-profile-name-missing: character name is empty".into());
    }
    let archetype = optional_trim(profile.archetype.as_deref()).filter(|a| !a.eq_ignore_ascii_case("auto"));
    let portable = PortableProfile {
        name: name.to_string(),
        role: profile.role.trim().to_string(),
        seed: profile.seed.trim().to_string(),
        archetype,
        colors: normalize_colors(profile.colors.as_ref()),
        portrait_request: optional_trim(profile.portrait_request.as_deref()),
        sprite_request: optional_trim(profile.sprite_request.as_deref()),
        minimi_request: optional_trim(profile.minimi_request.as_deref()),
        personality_prompt: optional_trim(profile.personality_prompt.as_deref()),
        keyboard_sound: optional_trim(profile.keyboard_sound.as_deref()),
        legacy_note: None,
        legacy_appearance: None,
    };
    let file_name = format!("{}.png", profile.id);
    let portrait_png_base64 =
        read_png_base64(&app_data.join("portraits").join(&file_name), MAX_PORTRAIT_BYTES, "portrait")?;
    let sprite_png_base64 =
        read_png_base64(&app_data.join("sprites").join(&file_name), MAX_SPRITE_BYTES, "sprite")?;
    let minimi_png_base64 =
        read_png_base64(&app_data.join("minimis").join(&file_name), MAX_MINIMI_BYTES, "minimi")?;
    Ok(CharacterBundle {
        kind: CHARACTER_BUNDLE_KIND.to_string(),
        schema_version: CHARACTER_BUNDLE_SCHEMA_VERSION,
        profile: portable,
        portrait_png_base64,
        sprite_png_base64,
        minimi_png_base64,
    })
}

fn decode_bundle_png(
    b64: Option<&str>,
    kind: CharacterImageKind,
    max_bytes: usize,
) -> Result<Option<StagedImage>, String> {
    let Some(raw) = b64.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    let label = kind.as_str();
    let approx = (raw.len() * 3) / 4;
    if approx > max_bytes + 4 {
        return Err(format!("bundle-{label}-too-large: exceeds {max_bytes} bytes"));
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(raw.as_bytes())
        .map_err(|_| format!("bundle-{label}-invalid: invalid base64"))?;
    if bytes.len() > max_bytes {
        return Err(format!("bundle-{label}-too-large: exceeds {max_bytes} bytes"));
    }
    validate_png(&bytes).map_err(|_| format!("bundle-{label}-invalid: not a valid PNG"))?;
    Ok(Some(StagedImage {
        kind,
        source: CharacterImageSource::Bundle,
        source_name: Some(format!("{label}.png")),
        png_bytes: bytes,
    }))
}

fn merge_legacy_note(personality: Option<&str>, legacy_note: Option<&str>) -> Option<String> {
    let p = optional_trim(personality);
    let n = optional_trim(legacy_note);
    match (p, n) {
        (Some(p), Some(n)) => Some(format!("{p}\n\n{n}")),
        (Some(p), None) => Some(p),
        (None, Some(n)) => Some(n),
        (None, None) => None,
    }
}

/// 번들을 검증하고 새 캐릭터 제안용 필드 + 첨부 이미지 목록으로 변환한다.
pub fn bundle_to_proposal(
    bundle: &CharacterBundle,
) -> Result<(CharacterProposalFields, Vec<StagedImage>), String> {
    if bundle.kind != CHARACTER_BUNDLE_KIND {
        return Err("bundle-not-character-file: unexpected bundle kind".into());
    }
    if bundle.schema_version > CHARACTER_BUNDLE_SCHEMA_VERSION {
        return Err("bundle-schema-version-newer: unsupported newer schema version".into());
    }
    if bundle.schema_version != CHARACTER_BUNDLE_SCHEMA_VERSION {
        return Err("bundle-schema-version-unsupported: unsupported schema version".into());
    }
    let name = bundle.profile.name.trim();
    if name.is_empty() {
        return Err("bundle-profile-name-missing: profile name is required".into());
    }

    let mut images = Vec::new();
    if let Some(img) = decode_bundle_png(
        bundle.portrait_png_base64.as_deref(),
        CharacterImageKind::Portrait,
        MAX_PORTRAIT_BYTES,
    )? {
        images.push(img);
    }
    if let Some(img) = decode_bundle_png(
        bundle.sprite_png_base64.as_deref(),
        CharacterImageKind::Sprite,
        MAX_SPRITE_BYTES,
    )? {
        images.push(img);
    }
    if let Some(img) = decode_bundle_png(
        bundle.minimi_png_base64.as_deref(),
        CharacterImageKind::Minimi,
        MAX_MINIMI_BYTES,
    )? {
        images.push(img);
    }

    let p = &bundle.profile;
    let legacy_app = optional_trim(p.legacy_appearance.as_deref());
    let portrait_req = optional_trim(p.portrait_request.as_deref()).or_else(|| legacy_app.clone());
    let sprite_req = optional_trim(p.sprite_request.as_deref()).or(legacy_app);
    let minimi_req = optional_trim(p.minimi_request.as_deref());
    let personality = merge_legacy_note(p.personality_prompt.as_deref(), p.legacy_note.as_deref());

    let fields = CharacterProposalFields {
        name: Some(name.to_string()),
        role: optional_trim(Some(p.role.as_str())),
        personality_prompt: personality.map(Some),
        archetype: optional_trim(p.archetype.as_deref())
            .filter(|a| !a.eq_ignore_ascii_case("auto"))
            .map(Some),
        colors: normalize_colors(p.colors.as_ref()).map(Some),
        seed: optional_trim(Some(p.seed.as_str())),
        keyboard_sound: optional_trim(p.keyboard_sound.as_deref()).map(Some),
        portrait_request: portrait_req.map(Some),
        sprite_request: sprite_req.map(Some),
        minimi_request: minimi_req.map(Some),
        // 로컬 환경 필드는 머신 간 이식하지 않는다.
        cwd: None,
        startup_command: None,
        shell: None,
        default_agent: None,
        default_role_id: None,
        shell_assist: None,
    };

    Ok((fields, images))
}

/// 다른 머신에서 받은 캐릭터 번들을 이 머신의 새 캐릭터 제안(`kind: "new"`)으로 등록한다.
pub fn receive_bundle(
    app_data: &Path,
    req: ReceiveBundle,
    now: u64,
) -> Result<SubmitResult, String> {
    if !super::enabled(app_data) {
        let machine = crate::webdash::computer_name();
        return Err(format!(
            "{}: character proposals are turned off on {machine}",
            super::OFF_CODE
        ));
    }
    let (fields, images) = bundle_to_proposal(&req.bundle)?;
    let from_machine = req.from_machine_name.trim().to_string();
    if from_machine.is_empty() {
        return Err("character-bad-source: missing source machine name".into());
    }
    let slot_suffix = req
        .source_agent_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| req.bundle.profile.name.trim());
    let proposer_slot_id = format!("remote:{}:{slot_suffix}", req.from_machine_id.trim());
    let proposer_name = optional_trim(req.from_agent_name.as_deref())
        .or_else(|| Some(req.bundle.profile.name.trim().to_string()));

    let store = ProposalStore::in_app_data(app_data);
    store.submit_with_images(
        SubmitProposal {
            proposer_agent_id: Some(proposer_slot_id),
            proposer_name,
            source_machine: Some(from_machine),
            kind: CharacterProposalKind::New,
            fields,
            note: req.note,
        },
        images,
        now,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::{CharacterProposalStatus, WorkAgent, WorkCli};

    const FAKE_PNG: &[u8] = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01";

    fn sample_profile(id: &str, name: &str) -> AgentProfile {
        AgentProfile {
            id: id.into(),
            name: name.into(),
            role: "Rust Engineer".into(),
            seed: "seed-ada".into(),
            archetype: Some("elf".into()),
            colors: Some(ColorOverrides {
                skin: None,
                hair: Some("#3366aa".into()),
                shirt: Some("#224466".into()),
            }),
            desk_index: 2,
            assigned_desk_index: Some(2),
            cwd: Some("/secret/local/path".into()),
            shell: Some("pwsh".into()),
            startup_command: Some("claude --resume".into()),
            default_agent: Some(WorkAgent {
                cli: WorkCli::Claude,
                model: Some("opus".into()),
                effort: None,
            }),
            default_role_id: Some("role-dev".into()),
            shell_assist: Some(true),
            created_at: 1000,
            portrait_request: Some("silver glasses".into()),
            sprite_request: Some("blue cloak".into()),
            minimi_request: Some("tiny owl".into()),
            portrait_updated_at: Some(1000),
            sprite_updated_at: Some(1000),
            minimi_updated_at: Some(1000),
            personality_prompt: Some("Calm and thorough".into()),
            keyboard_sound: Some("topre-hhkb".into()),
            clocked_out: Some(false),
            legacy_note: None,
            legacy_appearance: None,
        }
    }

    #[test]
    fn export_omits_local_env_fields_and_embeds_images() {
        let tmp = tempfile::tempdir().unwrap();
        let profile = sample_profile("a1", "Ada");
        std::fs::create_dir_all(tmp.path().join("portraits")).unwrap();
        std::fs::create_dir_all(tmp.path().join("sprites")).unwrap();
        std::fs::write(tmp.path().join("portraits/a1.png"), FAKE_PNG).unwrap();
        std::fs::write(tmp.path().join("sprites/a1.png"), FAKE_PNG).unwrap();

        let bundle = export_bundle(tmp.path(), &profile).unwrap();
        assert_eq!(bundle.kind, CHARACTER_BUNDLE_KIND);
        assert_eq!(bundle.schema_version, CHARACTER_BUNDLE_SCHEMA_VERSION);
        assert_eq!(bundle.profile.name, "Ada");
        assert_eq!(bundle.profile.role, "Rust Engineer");
        assert_eq!(bundle.profile.archetype.as_deref(), Some("elf"));
        assert!(bundle.portrait_png_base64.is_some());
        assert!(bundle.sprite_png_base64.is_some());
        assert!(bundle.minimi_png_base64.is_none());

        // 직렬화 JSON에 로컬 환경 필드가 없는지 확인.
        let text = serde_json::to_string(&bundle).unwrap();
        assert!(!text.contains("/secret/local/path"));
        assert!(!text.contains("claude --resume"));
        assert!(!text.contains("pwsh"));
        assert!(!text.contains("shellAssist"));
    }

    #[test]
    fn receive_registers_new_proposal_with_images_and_source_machine() {
        let src = tempfile::tempdir().unwrap();
        let dst = tempfile::tempdir().unwrap();
        let profile = sample_profile("a1", "Ada");
        std::fs::create_dir_all(src.path().join("portraits")).unwrap();
        std::fs::create_dir_all(src.path().join("minimis")).unwrap();
        std::fs::write(src.path().join("portraits/a1.png"), FAKE_PNG).unwrap();
        std::fs::write(src.path().join("minimis/a1.png"), FAKE_PNG).unwrap();

        let bundle = export_bundle(src.path(), &profile).unwrap();
        let res = receive_bundle(
            dst.path(),
            ReceiveBundle {
                bundle,
                from_machine_id: "m-src".into(),
                from_machine_name: "studio-pc".into(),
                source_agent_id: Some("a1".into()),
                from_agent_name: Some("Ada".into()),
                note: Some("copied from studio-pc".into()),
            },
            2000,
        )
        .unwrap();

        assert_eq!(res.proposal.kind, CharacterProposalKind::New);
        assert_eq!(res.proposal.source_machine.as_deref(), Some("studio-pc"));
        assert_eq!(res.proposal.fields.name.as_deref(), Some("Ada"));
        assert_eq!(res.proposal.fields.role.as_deref(), Some("Rust Engineer"));
        assert!(res.proposal.fields.cwd.is_none());
        assert!(res.proposal.fields.startup_command.is_none());
        assert!(res.proposal.fields.shell.is_none());
        assert_eq!(res.proposal.images.len(), 2);

        let store = ProposalStore::in_app_data(dst.path());
        for img in &res.proposal.images {
            let p = store.image_path(img.file_name.as_deref().unwrap()).unwrap();
            assert_eq!(std::fs::read(p).unwrap(), FAKE_PNG);
        }

        // 같은 머신에서 다른 캐릭터를 보내면 기존 대기 제안을 덮지 않는다.
        let bob_bundle = export_bundle(src.path(), &sample_profile("a2", "Bob")).unwrap();
        let res2 = receive_bundle(
            dst.path(),
            ReceiveBundle {
                bundle: bob_bundle,
                from_machine_id: "m-src".into(),
                from_machine_name: "studio-pc".into(),
                source_agent_id: Some("a2".into()),
                from_agent_name: Some("Bob".into()),
                note: None,
            },
            3000,
        )
        .unwrap();
        assert!(res2.superseded_ids.is_empty());
        let pending: Vec<_> = store
            .list()
            .unwrap()
            .into_iter()
            .filter(|p| p.status == CharacterProposalStatus::Pending)
            .collect();
        assert_eq!(pending.len(), 2);

        // 같은 캐릭터(a1)를 다시 보내면 이전 a1 제안만 supersede 된다.
        let ada_again = export_bundle(src.path(), &sample_profile("a1", "Ada v2")).unwrap();
        let res3 = receive_bundle(
            dst.path(),
            ReceiveBundle {
                bundle: ada_again,
                from_machine_id: "m-src".into(),
                from_machine_name: "studio-pc".into(),
                source_agent_id: Some("a1".into()),
                from_agent_name: Some("Ada".into()),
                note: None,
            },
            4000,
        )
        .unwrap();
        assert_eq!(res3.superseded_ids, vec![res.proposal.id]);
    }

    #[test]
    fn receive_rejects_when_disabled_or_bad_bundle() {
        let dst = tempfile::tempdir().unwrap();
        std::fs::write(dst.path().join("settings.json"), r#"{"characterProposalEnabled":false}"#).unwrap();
        let bundle = export_bundle(dst.path(), &sample_profile("a1", "Ada")).unwrap();
        let err = receive_bundle(
            dst.path(),
            ReceiveBundle {
                bundle: bundle.clone(),
                from_machine_id: "m1".into(),
                from_machine_name: "pc".into(),
                source_agent_id: Some("a1".into()),
                from_agent_name: None,
                note: None,
            },
            1000,
        )
        .unwrap_err();
        assert!(err.starts_with(crate::character_proposal::OFF_CODE), "{err}");

        // 잘못된 kind 거부.
        std::fs::write(dst.path().join("settings.json"), r#"{"characterProposalEnabled":true}"#).unwrap();
        let mut bad = bundle;
        bad.kind = "other".into();
        let err = bundle_to_proposal(&bad).unwrap_err();
        assert!(err.starts_with("bundle-not-character-file"), "{err}");
    }
}
