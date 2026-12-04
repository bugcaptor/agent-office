// src-tauri/src/character_proposal/mod.rs
//
// 캐릭터 설정 변경·새 캐릭터 채용 제안(`office-character`).
// 캐릭터가 자기 세션에서 CLI로 제안하면 `<app_data>/character-proposals/`에 저장되고,
// 사람이 앱 카드·웹 상태판에서 diff·이미지를 보고 필드별로 골라 적용한다.
// 결과는 세션에 주입하지 않고 `office-character status`로 조회한다.

pub mod bundle;
pub mod cli;
pub mod store;
pub mod watch;

use std::path::{Path, PathBuf};

use crate::types::{AgentProfile, CharacterImageKind, CharacterProposalFields, ColorOverrides};

/// 저장소 루트 폴더 이름(`<app_data>/character-proposals`).
pub const DIR: &str = "character-proposals";
/// 머신 간 보내기·목록 조회용 CLI ↔ 앱 요청 폴더(`<app_data>/character-requests`).
pub const REQUESTS_DIR: &str = "character-requests";
/// 설정 키(`settings.json`). 없으면 켜짐.
pub const SETTING_KEY: &str = "characterProposalEnabled";
/// 기능이 꺼져 있을 때 CLI 오류 코드.
pub const OFF_CODE: &str = "character-proposal-off";
/// 첨부 PNG 크기 상한(8 MiB — Codex 1024×1536 원본도 크롭 전 그대로 보관할 수 있게).
pub const MAX_ATTACHMENT_BYTES: usize = 8 * 1024 * 1024;
/// 웹 상태판에서 전체 등급(full)만 체크할 수 있는 작업 설정 필드 키.
pub const WORK_SETTING_FIELDS: &[&str] = &["cwd", "startupCommand", "shell"];

/// 저장소 루트 경로(`<app_data>/character-proposals`).
pub fn root(app_data: &Path) -> PathBuf {
    app_data.join(DIR)
}

/// 이 머신에서 기능이 켜져 있는지(`settings.json`의 `characterProposalEnabled`, 없으면 켜짐).
pub fn enabled(app_data: &Path) -> bool {
    std::fs::read(app_data.join("settings.json"))
        .ok()
        .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
        .and_then(|v| v[SETTING_KEY].as_bool())
        .unwrap_or(true)
}

/// 현재 프로필(선택) 위에 제안 필드를 얹어 Codex 이미지 생성 프롬프트를 만든다.
/// 렌더러 `src/renderer/portrait/promptBuilder.ts`의 Codex 프롬프트 톤·규격을 따른다.
pub fn compose_codex_prompt(
    kind: CharacterImageKind,
    current: Option<&AgentProfile>,
    proposed: &CharacterProposalFields,
    extra_prompt: Option<&str>,
) -> String {
    let name = proposed
        .name
        .as_deref()
        .or_else(|| current.map(|p| p.name.as_str()))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Character");
    let role = proposed
        .role
        .as_deref()
        .or_else(|| current.map(|p| p.role.as_str()))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("teammate");
    let personality = resolve_opt_str(&proposed.personality_prompt, current.and_then(|p| p.personality_prompt.as_deref()));
    let archetype = resolve_opt_str(&proposed.archetype, current.and_then(|p| p.archetype.as_deref()));
    let colors = resolve_opt_colors(&proposed.colors, current.and_then(|p| p.colors.as_ref()));
    let portrait_req = resolve_opt_str(&proposed.portrait_request, current.and_then(|p| p.portrait_request.as_deref()));
    let sprite_req = resolve_opt_str(&proposed.sprite_request, current.and_then(|p| p.sprite_request.as_deref()));
    let minimi_req = resolve_opt_str(&proposed.minimi_request, current.and_then(|p| p.minimi_request.as_deref()));
    let extra = extra_prompt.map(str::trim).filter(|s| !s.is_empty());

    let subject_suffix = archetype
        .filter(|a| !a.eq_ignore_ascii_case("auto") && !a.eq_ignore_ascii_case("human"))
        .map(|a| format!(" ({a})"))
        .unwrap_or_default();
    let color_hint = format_color_hints(colors);
    let humanoid = !matches!(
        archetype.map(|a| a.to_ascii_lowercase()).as_deref(),
        Some("robot" | "slime" | "ghost")
    );

    match kind {
        CharacterImageKind::Portrait => {
            let details = extra.or(portrait_req);
            let mut lines = vec![
                if humanoid {
                    "A bust-up character portrait in the visual style of an early-1990s Japanese PC bishoujo game (PC-98 era)."
                } else {
                    "A bust-up character portrait in the visual style of an early-1990s Japanese PC game (PC-98 era)."
                }
                .to_string(),
                if humanoid {
                    "Low-resolution pixel art, visible dithering, a limited indexed color palette, a hand-drawn anime face with a friendly smile, and soft CRT-like shading."
                } else {
                    "Low-resolution pixel art, visible dithering, a limited indexed color palette, an anime style character design with a friendly, cheerful look, and soft CRT-like shading."
                }
                .to_string(),
                "Bright and cute mood: cheerful pastel color grading and soft warm light.".to_string(),
                "Vertical 3:4 aspect ratio, head-and-shoulders framing, the character facing the viewer.".to_string(),
            ];
            if let Some(hint) = color_hint {
                lines.push(hint);
            }
            lines.push(format!("Character: {name}, a {role}{subject_suffix}."));
            if let Some(p) = personality {
                lines.push(format!("Personality / notes: {p}."));
            }
            if let Some(d) = details {
                lines.push(format!("Appearance details: {d}."));
            }
            lines.push("Generate a single PNG image, portrait orientation, 1024x1536. No text, no watermark, no border.".to_string());
            lines.join("\n")
        }
        CharacterImageKind::Sprite => {
            let details = extra.or(sprite_req);
            let mut lines = vec![
                "A single full-body video game character sprite in 16x16 pixel art style, in the bright and cheerful look of a 16-bit SNES-era Japanese RPG.".to_string(),
                if humanoid {
                    "Cute chibi super-deformed proportions with a large head, big expressive sparkling eyes, and a friendly smiling expression; soft bright pastel colors, warm cheerful lighting, clean black outlines, crisp pixel grid, no anti-aliasing, plain solid background, the character centered and facing the viewer."
                } else {
                    "A cute mascot-like anime style character design with big expressive eyes and a friendly, cheerful look; soft bright pastel colors, warm cheerful lighting, clean black outlines, crisp pixel grid, no anti-aliasing, plain solid background, the character centered and facing the viewer."
                }
                .to_string(),
            ];
            if let Some(hint) = color_hint {
                lines.push(hint);
            }
            lines.push(format!("Character: {name}, a {role}{subject_suffix}."));
            if let Some(d) = details {
                lines.push(format!("Details: {d}."));
            }
            lines.push("The character fills most of the frame. Generate a single PNG image, square, 1024x1024, with a fully transparent background. No text, no watermark, no border.".to_string());
            lines.join("\n")
        }
        CharacterImageKind::Minimi => {
            let details = extra.or(minimi_req);
            let mut lines = vec![
                "A single tiny summoned familiar creature sprite in 16x16 pixel art style, in the bright and cheerful look of a 16-bit SNES-era Japanese RPG.".to_string(),
                "The familiar is a palm-sized companion that floats beside its master's head, so it must read clearly at a very small size: a simple bold silhouette, few colors, big expressive eyes, and a friendly cheerful look.".to_string(),
                "Soft bright pastel colors, warm cheerful lighting, clean black outlines, crisp pixel grid, no anti-aliasing, plain solid background, the creature centered and facing the viewer.".to_string(),
            ];
            if let Some(hint) = color_hint {
                lines.push(hint);
            }
            lines.push(format!("Master: {name}, a {role}{subject_suffix}."));
            if let Some(m) = sprite_req {
                lines.push(format!("Master's appearance: {m}."));
            }
            if let Some(d) = details {
                lines.push(format!("Familiar: {d}."));
            } else {
                lines.push(format!(
                    "No specific request was given: invent a small summoned familiar that suits {name} — echo their colors, silhouette motifs and role so it reads at a glance as their own companion."
                ));
            }
            lines.push("The creature fills most of the frame. Generate a single PNG image, square, 1024x1024, with a fully transparent background. No text, no watermark, no border.".to_string());
            lines.join("\n")
        }
    }
}

fn resolve_opt_str<'a>(proposed: &'a Option<Option<String>>, current: Option<&'a str>) -> Option<&'a str> {
    match proposed {
        Some(Some(v)) => Some(v.as_str()).map(str::trim).filter(|s| !s.is_empty()),
        Some(None) => None,
        None => current.map(str::trim).filter(|s| !s.is_empty()),
    }
}

fn resolve_opt_colors<'a>(
    proposed: &'a Option<Option<ColorOverrides>>,
    current: Option<&'a ColorOverrides>,
) -> Option<&'a ColorOverrides> {
    match proposed {
        Some(Some(c)) => Some(c),
        Some(None) => None,
        None => current,
    }
}

fn format_color_hints(colors: Option<&ColorOverrides>) -> Option<String> {
    let c = colors?;
    let mut parts = Vec::new();
    if let Some(skin) = c.skin.as_deref().filter(|s| !s.is_empty()) {
        parts.push(format!("skin/body color {skin}"));
    }
    if let Some(hair) = c.hair.as_deref().filter(|s| !s.is_empty()) {
        parts.push(format!("hair/fur color {hair}"));
    }
    if let Some(shirt) = c.shirt.as_deref().filter(|s| !s.is_empty()) {
        parts.push(format!("outfit/accent color {shirt}"));
    }
    (!parts.is_empty()).then(|| format!("Key colors: {}.", parts.join(", ")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn setting_defaults_on_and_respects_false() {
        let tmp = tempfile::tempdir().unwrap();
        assert!(enabled(tmp.path()));
        std::fs::write(tmp.path().join("settings.json"), r#"{"characterProposalEnabled":false}"#).unwrap();
        assert!(!enabled(tmp.path()));
        std::fs::write(tmp.path().join("settings.json"), r#"{"characterProposalEnabled":true}"#).unwrap();
        assert!(enabled(tmp.path()));
    }

    #[test]
    fn compose_codex_prompt_overlays_proposed_fields_and_extra_prompt() {
        let fields = CharacterProposalFields {
            name: Some("루나".into()),
            role: Some("디자이너".into()),
            archetype: Some(Some("elf".into())),
            colors: Some(Some(ColorOverrides {
                skin: None,
                hair: Some("#3366aa".into()),
                shirt: Some("#224466".into()),
            })),
            portrait_request: Some(Some("은테 안경".into())),
            ..Default::default()
        };
        let p = compose_codex_prompt(CharacterImageKind::Portrait, None, &fields, None);
        assert!(p.contains("Character: 루나, a 디자이너 (elf)."), "{p}");
        assert!(p.contains("hair/fur color #3366aa"), "{p}");
        assert!(p.contains("Appearance details: 은테 안경."), "{p}");
        assert!(p.contains("1024x1536"), "{p}");

        let s = compose_codex_prompt(CharacterImageKind::Sprite, None, &fields, Some("파란 망토"));
        assert!(s.contains("Details: 파란 망토."), "{s}");
        assert!(s.contains("1024x1024, with a fully transparent background"), "{s}");

        let m = compose_codex_prompt(CharacterImageKind::Minimi, None, &fields, None);
        assert!(m.contains("Master: 루나, a 디자이너 (elf)."), "{m}");
        assert!(m.contains("invent a small summoned familiar that suits 루나"), "{m}");
    }
}
