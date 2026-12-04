// src-tauri/src/webdash/proposal_routes.rs
//
// 웹 상태판의 캐릭터 설정 변경·새 캐릭터 채용 제안(`office-character`) 라우트.
// - `GET /api/proposals?rev=`: 대기 중 제안 목록 + `self` 제안의 현재 프로필 값 + 역할 목록 + `rev`.
// - `GET /api/proposals/:id/image/:kind`: 스테이징 이미지 PNG(`portrait` | `sprite` | `minimi`).
// - `GET /api/proposals/:id/current-image/:kind`: `self` 제안 대상 캐릭터의 현재 이미지 PNG.
// - `POST /api/proposals/:id/apply`: 선택·수정한 필드·이미지를 렌더러(`web-dash-control`)로 적용.
//   기본은 조작 등급(`Control`), 작업 설정 필드(`cwd`·`startupCommand`·`shell`)가 선택되면 전체 등급(`Full`) 필수.
// - `POST /api/proposals/:id/reject`: 제안 거절(조작 등급).

use std::collections::HashMap;
use std::fs;
use std::sync::Arc;

use axum::body::Body;
use axum::extract::{Extension, Json, Path, Query, State};
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::Router;
use base64::Engine as _;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::character_proposal::store::{validate_png, ProposalStore};
use crate::character_proposal::{self, WORK_SETTING_FIELDS};
use crate::httpapi::{fail, ok};
use crate::persistence::png_store::{PngStore, MAX_MINIMI_BYTES};
use crate::persistence::role_store::RoleStore;
use crate::types::{
    AgentProfile, CharacterImageKind, CharacterProposal, CharacterProposalKind,
    CharacterProposalStatus,
};

use super::access::{proposal_apply_level, Level, WebDevice};
use super::routes::{activity, bridged, with_rev, Dash};

type Ctx = State<Arc<Dash>>;

pub(super) fn routes() -> Router<Arc<Dash>> {
    Router::new()
        .route("/proposals", get(list))
        .route("/proposals/:id/image/:kind", get(staged_image))
        .route("/proposals/:id/current-image/:kind", get(current_image))
        .route("/proposals/:id/apply", post(apply))
        .route("/proposals/:id/reject", post(reject))
}

#[derive(Deserialize)]
struct ListQuery {
    rev: Option<String>,
}

fn current_profile_view(agent: &AgentProfile) -> Value {
    json!({
        "id": agent.id,
        "name": agent.name,
        "role": agent.role,
        "personalityPrompt": agent.personality_prompt,
        "archetype": agent.archetype,
        "colors": agent.colors,
        "seed": agent.seed,
        "keyboardSound": agent.keyboard_sound,
        "portraitRequest": agent.portrait_request,
        "spriteRequest": agent.sprite_request,
        "minimiRequest": agent.minimi_request,
        "cwd": agent.cwd,
        "startupCommand": agent.startup_command,
        "shell": agent.shell,
        "defaultAgent": agent.default_agent,
        "defaultRoleId": agent.default_role_id,
        "shellAssist": agent.shell_assist == Some(true),
        "portraitUpdatedAt": agent.portrait_updated_at,
        "spriteUpdatedAt": agent.sprite_updated_at,
        "minimiUpdatedAt": agent.minimi_updated_at,
    })
}

fn build_list_payload(
    app_data: &std::path::Path,
    agents: &[AgentProfile],
) -> Result<Value, String> {
    let enabled = character_proposal::enabled(app_data);
    let proposals = ProposalStore::in_app_data(app_data).list()?;
    let pending: Vec<Value> = proposals
        .into_iter()
        .filter(|p| p.status == CharacterProposalStatus::Pending)
        .map(|p| {
            let current = match (p.kind, p.proposer_agent_id.as_deref()) {
                (CharacterProposalKind::SelfEdit, Some(aid)) => {
                    agents.iter().find(|a| a.id == aid).map(current_profile_view)
                }
                _ => None,
            };
            let mut v = json!(p);
            v["current"] = current.unwrap_or(Value::Null);
            v
        })
        .collect();
    let roles: Vec<Value> = RoleStore::new(app_data.to_path_buf())
        .load()
        .ok()
        .flatten()
        .map(|f| {
            f.roles
                .into_iter()
                .map(|r| json!({ "id": r.id, "name": r.name }))
                .collect()
        })
        .unwrap_or_default();
    Ok(with_rev(json!({
        "enabled": enabled,
        "proposals": pending,
        "roles": roles,
        "workSettingFields": WORK_SETTING_FIELDS,
    })))
}

async fn list(State(ctx): Ctx, Query(q): Query<ListQuery>) -> Json<Value> {
    let app_data = ctx.ctl.app_data_dir.clone();
    let agents = ctx.ctl.store.load().agents;
    let rev = q.rev;
    let result = tokio::task::spawn_blocking(move || build_list_payload(&app_data, &agents)).await;
    match result {
        Ok(Ok(body)) => {
            if rev.as_deref() == body["rev"].as_str() {
                ok(json!({ "same": true, "rev": body["rev"] }))
            } else {
                ok(body)
            }
        }
        Ok(Err(e)) => fail(e),
        Err(e) => fail(e.to_string()),
    }
}

fn parse_image_kind(raw: &str) -> Option<CharacterImageKind> {
    match raw {
        "portrait" => Some(CharacterImageKind::Portrait),
        "sprite" => Some(CharacterImageKind::Sprite),
        "minimi" => Some(CharacterImageKind::Minimi),
        _ => None,
    }
}

fn png_response(bytes: Vec<u8>) -> Response {
    let mut res = Response::new(Body::from(bytes));
    res.headers_mut()
        .insert(header::CONTENT_TYPE, HeaderValue::from_static("image/png"));
    res
}

async fn staged_image(
    State(ctx): Ctx,
    Path((id, kind_raw)): Path<(String, String)>,
) -> Response {
    let Some(kind) = parse_image_kind(&kind_raw) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let app_data = ctx.ctl.app_data_dir.clone();
    let bytes = tokio::task::spawn_blocking(move || {
        let store = ProposalStore::in_app_data(&app_data);
        let proposal = store.list().ok()?.into_iter().find(|p| p.id == id)?;
        let file_name = proposal
            .images
            .into_iter()
            .find(|img| img.kind == kind)
            .and_then(|img| img.file_name)?;
        let path = store.image_path(&file_name).ok()?;
        let data = fs::read(&path).ok()?;
        validate_png(&data).ok()?;
        Some(data)
    })
    .await
    .ok()
    .flatten();
    match bytes {
        Some(b) => png_response(b),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

async fn current_image(
    State(ctx): Ctx,
    Path((id, kind_raw)): Path<(String, String)>,
) -> Response {
    let Some(kind) = parse_image_kind(&kind_raw) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let app_data = ctx.ctl.app_data_dir.clone();
    let agent_id = tokio::task::spawn_blocking(move || {
        let store = ProposalStore::in_app_data(&app_data);
        let proposal = store.list().ok()?.into_iter().find(|p| p.id == id)?;
        if proposal.kind != CharacterProposalKind::SelfEdit {
            return None;
        }
        proposal.proposer_agent_id
    })
    .await
    .ok()
    .flatten();
    let Some(agent_id) = agent_id else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let encoded = match kind {
        CharacterImageKind::Portrait => ctx.ctl.portrait_store.load(&agent_id).ok().flatten(),
        CharacterImageKind::Sprite => ctx.ctl.sprite_store.load(&agent_id).ok().flatten(),
        CharacterImageKind::Minimi => {
            let store = PngStore::new(ctx.ctl.app_data_dir.join("minimis"), MAX_MINIMI_BYTES);
            store.load(&agent_id).ok().flatten()
        }
    };
    let Some(encoded) = encoded else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(encoded) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    png_response(bytes)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ApplyBody {
    #[serde(default)]
    field_selections: HashMap<String, bool>,
    #[serde(default)]
    edited_values: HashMap<String, Value>,
    #[serde(default)]
    image_selections: HashMap<String, bool>,
}

/// 적용 요청의 등급·필수값 검증. 위반 시 `(HTTP 상태, 오류 코드)`를 돌려준다.
fn validate_apply(
    proposal: &CharacterProposal,
    body: &ApplyBody,
    device_level: Level,
) -> Result<(), (StatusCode, &'static str)> {
    if proposal.status != CharacterProposalStatus::Pending {
        return Err((StatusCode::OK, "character-not-pending"));
    }
    let selected_fields: Vec<String> = body
        .field_selections
        .iter()
        .filter(|(_, &on)| on)
        .map(|(k, _)| k.clone())
        .collect();
    let needed = proposal_apply_level(&selected_fields);
    if device_level < needed {
        return Err((StatusCode::FORBIDDEN, "web-dash-level"));
    }
    let selected_images = body.image_selections.values().filter(|&&on| on).count();
    if selected_fields.is_empty() && selected_images == 0 {
        return Err((StatusCode::OK, "bad-request"));
    }
    if proposal.kind == CharacterProposalKind::New {
        let name_selected = body.field_selections.get("name").copied().unwrap_or(false);
        let name_val = body
            .edited_values
            .get("name")
            .and_then(|v| v.as_str())
            .or(proposal.fields.name.as_deref())
            .unwrap_or("")
            .trim();
        if !name_selected || name_val.is_empty() {
            return Err((StatusCode::OK, "character-name-required"));
        }
    }
    Ok(())
}

fn find_proposal(app_data: &std::path::Path, id: &str) -> Result<Option<CharacterProposal>, String> {
    Ok(ProposalStore::in_app_data(app_data)
        .list()?
        .into_iter()
        .find(|p| p.id == id))
}

fn proposal_label(p: &CharacterProposal) -> String {
    match p.kind {
        CharacterProposalKind::New => p
            .fields
            .name
            .clone()
            .or_else(|| p.proposer_name.clone())
            .unwrap_or_else(|| p.id.clone()),
        CharacterProposalKind::SelfEdit => {
            p.proposer_name.clone().unwrap_or_else(|| p.id.clone())
        }
    }
}

async fn apply(
    State(ctx): Ctx,
    Path(id): Path<String>,
    device: Option<Extension<WebDevice>>,
    Json(body): Json<ApplyBody>,
) -> Response {
    let device_level = device.as_ref().map(|Extension(d)| d.level).unwrap_or(Level::View);
    let device_name = device.as_ref().map(|Extension(d)| d.name.clone());
    let app_data = ctx.ctl.app_data_dir.clone();
    let id_lookup = id.clone();
    let proposal = match tokio::task::spawn_blocking(move || find_proposal(&app_data, &id_lookup)).await {
        Ok(Ok(Some(p))) => p,
        Ok(Ok(None)) => return fail("character-not-found").into_response(),
        Ok(Err(e)) => return fail(e).into_response(),
        Err(e) => return fail(e.to_string()).into_response(),
    };

    if let Err((status, code)) = validate_apply(&proposal, &body, device_level) {
        if status == StatusCode::FORBIDDEN {
            ctx.dash.audit.record(
                "refused",
                device_name.as_deref(),
                None,
                Some(&format!("POST /api/proposals/{id}/apply needs full")),
            );
        }
        return (status, fail(code)).into_response();
    }

    let payload = json!({
        "op": "proposal-apply",
        "proposalId": id,
        "fieldSelections": body.field_selections,
        "editedValues": body.edited_values,
        "imageSelections": body.image_selections,
    });
    match bridged(&ctx, payload).await {
        Ok(data) => {
            let detail = proposal_label(&proposal);
            activity(
                &ctx,
                "proposal-apply",
                proposal.proposer_agent_id.as_deref(),
                Some(&detail),
            );
            ok(data).into_response()
        }
        Err(code) => fail(code).into_response(),
    }
}

async fn reject(State(ctx): Ctx, Path(id): Path<String>) -> Json<Value> {
    let app_data = ctx.ctl.app_data_dir.clone();
    let id_lookup = id.clone();
    let proposal = match tokio::task::spawn_blocking(move || find_proposal(&app_data, &id_lookup)).await {
        Ok(Ok(Some(p))) => p,
        Ok(Ok(None)) => return fail("character-not-found"),
        Ok(Err(e)) => return fail(e),
        Err(e) => return fail(e.to_string()),
    };
    if proposal.status != CharacterProposalStatus::Pending {
        return fail("character-not-pending");
    }
    let payload = json!({
        "op": "proposal-reject",
        "proposalId": id,
    });
    match bridged(&ctx, payload).await {
        Ok(data) => {
            let detail = proposal_label(&proposal);
            activity(
                &ctx,
                "proposal-reject",
                proposal.proposer_agent_id.as_deref(),
                Some(&detail),
            );
            ok(data)
        }
        Err(code) => fail(code),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::character_proposal::store::SubmitProposal;
    use crate::types::CharacterProposalFields;

    fn sample_proposal(kind: CharacterProposalKind) -> CharacterProposal {
        CharacterProposal {
            id: "cp-1".into(),
            proposer_agent_id: Some("a1".into()),
            proposer_name: Some("에이다".into()),
            source_machine: None,
            kind,
            fields: CharacterProposalFields {
                name: Some("루나".into()),
                role: Some("아키텍트".into()),
                cwd: Some(Some("/tmp/proj".into())),
                startup_command: Some(Some("claude".into())),
                shell: Some(Some("/bin/zsh".into())),
                ..Default::default()
            },
            images: Vec::new(),
            note: Some("역할 정리".into()),
            status: CharacterProposalStatus::Pending,
            field_results: None,
            created_agent_id: None,
            created_at: 1000,
            updated_at: 1000,
            resolved_at: None,
        }
    }

    #[test]
    fn control_level_can_apply_normal_fields_but_not_work_settings() {
        let p = sample_proposal(CharacterProposalKind::SelfEdit);
        let ok_body = ApplyBody {
            field_selections: HashMap::from([("role".into(), true), ("cwd".into(), false)]),
            edited_values: HashMap::new(),
            image_selections: HashMap::new(),
        };
        assert!(validate_apply(&p, &ok_body, Level::Control).is_ok());

        for work_key in ["cwd", "startupCommand", "shell"] {
            let blocked = ApplyBody {
                field_selections: HashMap::from([(work_key.into(), true)]),
                edited_values: HashMap::new(),
                image_selections: HashMap::new(),
            };
            assert_eq!(
                validate_apply(&p, &blocked, Level::Control),
                Err((StatusCode::FORBIDDEN, "web-dash-level")),
                "control must be blocked for {work_key}"
            );
            assert!(
                validate_apply(&p, &blocked, Level::Full).is_ok(),
                "full must be allowed for {work_key}"
            );
        }
    }

    #[test]
    fn view_level_and_empty_selection_and_new_without_name_are_rejected() {
        let p = sample_proposal(CharacterProposalKind::SelfEdit);
        let body = ApplyBody {
            field_selections: HashMap::from([("role".into(), true)]),
            edited_values: HashMap::new(),
            image_selections: HashMap::new(),
        };
        assert_eq!(
            validate_apply(&p, &body, Level::View),
            Err((StatusCode::FORBIDDEN, "web-dash-level"))
        );

        let empty = ApplyBody {
            field_selections: HashMap::new(),
            edited_values: HashMap::new(),
            image_selections: HashMap::new(),
        };
        assert_eq!(
            validate_apply(&p, &empty, Level::Full),
            Err((StatusCode::OK, "bad-request"))
        );

        let new_p = sample_proposal(CharacterProposalKind::New);
        let no_name = ApplyBody {
            field_selections: HashMap::from([("role".into(), true), ("name".into(), false)]),
            edited_values: HashMap::new(),
            image_selections: HashMap::new(),
        };
        assert_eq!(
            validate_apply(&new_p, &no_name, Level::Control),
            Err((StatusCode::OK, "character-name-required"))
        );
        let blank_name = ApplyBody {
            field_selections: HashMap::from([("name".into(), true)]),
            edited_values: HashMap::from([("name".into(), json!("   "))]),
            image_selections: HashMap::new(),
        };
        assert_eq!(
            validate_apply(&new_p, &blank_name, Level::Control),
            Err((StatusCode::OK, "character-name-required"))
        );
    }

    #[test]
    fn list_payload_includes_pending_with_current_profile_and_work_setting_keys() {
        let tmp = tempfile::tempdir().unwrap();
        let store = ProposalStore::in_app_data(tmp.path());
        store
            .submit(
                SubmitProposal {
                    proposer_agent_id: Some("a1".into()),
                    proposer_name: Some("에이다".into()),
                    source_machine: None,
                    kind: CharacterProposalKind::SelfEdit,
                    fields: CharacterProposalFields {
                        role: Some("수석".into()),
                        ..Default::default()
                    },
                    note: None,
                },
                1000,
            )
            .unwrap();
        let agents = vec![AgentProfile {
            id: "a1".into(),
            name: "에이다".into(),
            role: "개발".into(),
            seed: "s1".into(),
            created_at: 100,
            desk_index: 0,
            assigned_desk_index: None,
            cwd: Some("/work".into()),
            shell: None,
            startup_command: None,
            default_agent: None,
            personality_prompt: None,
            portrait_request: None,
            portrait_updated_at: None,
            sprite_request: None,
            sprite_updated_at: None,
            minimi_request: None,
            minimi_updated_at: None,
            archetype: Some("human".into()),
            colors: None,
            clocked_out: None,
            keyboard_sound: None,
            default_role_id: None,
            shell_assist: None,
            legacy_appearance: None,
            legacy_note: None,
        }];
        let payload = build_list_payload(tmp.path(), &agents).unwrap();
        assert_eq!(payload["enabled"], true);
        assert_eq!(payload["proposals"].as_array().unwrap().len(), 1);
        assert_eq!(payload["proposals"][0]["current"]["role"], "개발");
        assert_eq!(payload["workSettingFields"], json!(["cwd", "startupCommand", "shell"]));
        assert!(payload["rev"].as_str().is_some_and(|r| r.len() == 16));
    }
}
