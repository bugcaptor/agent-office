// src-tauri/src/ipc/commands/character_proposal.rs
//
// 캐릭터 설정 변경·채용 제안(`office-character`) 앱 IPC 커맨드.
// 렌더러가 제안 목록·스테이징 이미지 미리보기·적용/거절 결과 기록을 호출한다.
// 프로필 저장 자체는 렌더러의 기존 `save_state`·`save_portrait/sprite/minimi` 경로를 쓴다.

use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use base64::Engine as _;
use tauri::{AppHandle, Emitter, State};

use crate::character_proposal::store::{validate_png, ProposalStore};
use crate::state::AppState;
use crate::types::{
    now_ms, CharacterImageKind, CharacterProposal, CharacterProposalFieldResult,
    CharacterProposalStatus,
};

pub const EVENT_PROPOSALS_CHANGED: &str = "character-proposals-changed";

/// 모든 캐릭터 제안 목록(대기 중 먼저, 최근 갱신 순).
#[tauri::command]
pub async fn character_proposals_list(
    app_state: State<'_, AppState>,
) -> Result<Vec<CharacterProposal>, String> {
    let app_data = app_state.app_data_dir.clone();
    tokio::task::spawn_blocking(move || ProposalStore::in_app_data(&app_data).list())
        .await
        .map_err(|e| e.to_string())?
}

/// 제안에 첨부된 스테이징 이미지를 `data:image/png;base64,...` URL로 돌려준다.
/// 이미지가 아직 없거나(생성 중·실패·정리됨) 제안이 없으면 `None`.
#[tauri::command(rename_all = "camelCase")]
pub async fn character_proposal_image(
    proposal_id: String,
    kind: CharacterImageKind,
    app_state: State<'_, AppState>,
) -> Result<Option<String>, String> {
    let app_data = app_state.app_data_dir.clone();
    tokio::task::spawn_blocking(move || read_proposal_image_data_url(&app_data, &proposal_id, kind))
        .await
        .map_err(|e| e.to_string())?
}

/// 사람이 제안을 적용·거절한 결과를 기록한다(`office-character status` 조회용).
/// 기록 직후 최신 목록을 `character-proposals-changed` 이벤트로 알린다.
#[tauri::command(rename_all = "camelCase")]
pub async fn character_proposal_resolve(
    app: AppHandle,
    id: String,
    status: CharacterProposalStatus,
    field_results: BTreeMap<String, CharacterProposalFieldResult>,
    created_agent_id: Option<String>,
    app_state: State<'_, AppState>,
) -> Result<CharacterProposal, String> {
    let app_data = app_state.app_data_dir.clone();
    let (resolved, list) = tokio::task::spawn_blocking(move || {
        let store = ProposalStore::in_app_data(&app_data);
        let resolved = store.resolve(&id, status, field_results, created_agent_id, now_ms())?;
        // 결과를 이미 기록했으면 목록 재조회 실패를 적용 실패로 돌리지 않는다.
        let list = store.list().ok();
        Ok::<_, String>((resolved, list))
    })
    .await
    .map_err(|e| e.to_string())??;
    if let Some(list) = list {
        let _ = app.emit(EVENT_PROPOSALS_CHANGED, &list);
    }
    Ok(resolved)
}

pub(crate) fn read_proposal_image_data_url(
    app_data: &Path,
    proposal_id: &str,
    kind: CharacterImageKind,
) -> Result<Option<String>, String> {
    let store = ProposalStore::in_app_data(app_data);
    let list = store.list()?;
    let Some(proposal) = list.into_iter().find(|p| p.id == proposal_id) else {
        return Ok(None);
    };
    let Some(file_name) = proposal
        .images
        .into_iter()
        .find(|img| img.kind == kind)
        .and_then(|img| img.file_name)
    else {
        return Ok(None);
    };
    let path = store.image_path(&file_name)?;
    let bytes = match fs::read(&path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.to_string()),
    };
    validate_png(&bytes)?;
    Ok(Some(format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(&bytes)
    )))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::character_proposal::store::SubmitProposal;
    use crate::types::{
        CharacterImageSource, CharacterProposalFields, CharacterProposalKind,
    };

    #[test]
    fn reads_attached_proposal_image_as_data_url_and_handles_missing() {
        let tmp = tempfile::tempdir().unwrap();
        let store = ProposalStore::in_app_data(tmp.path());
        let sub = store
            .submit(
                SubmitProposal {
                    proposer_agent_id: Some("a1".into()),
                    proposer_name: Some("Ada".into()),
                    source_machine: None,
                    kind: CharacterProposalKind::SelfEdit,
                    fields: CharacterProposalFields { name: Some("Ada 2".into()), ..Default::default() },
                    note: None,
                },
                1000,
            )
            .unwrap();
        assert_eq!(
            read_proposal_image_data_url(tmp.path(), &sub.proposal.id, CharacterImageKind::Portrait).unwrap(),
            None
        );

        let png = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3, 4];
        store
            .attach_image_bytes(
                Some("a1"),
                Some("Ada".into()),
                CharacterProposalKind::SelfEdit,
                CharacterImageKind::Portrait,
                CharacterImageSource::File,
                Some("face.png".into()),
                None,
                &png,
                1100,
            )
            .unwrap();
        let url = read_proposal_image_data_url(tmp.path(), &sub.proposal.id, CharacterImageKind::Portrait)
            .unwrap()
            .expect("should return data url");
        assert!(url.starts_with("data:image/png;base64,"));
        let decoded = base64::engine::general_purpose::STANDARD
            .decode(url.strip_prefix("data:image/png;base64,").unwrap())
            .unwrap();
        assert_eq!(decoded, png);
    }

    #[test]
    fn propose_apply_resolve_shows_updated_profile_and_status_results() {
        use crate::character_proposal::cli::{run_with, Env};
        use crate::persistence::profile_store::ProfileStore;
        use crate::types::{AgentProfile, CharacterFieldDecision, PersistedState};

        let tmp = tempfile::tempdir().unwrap();
        let profile_store = ProfileStore::new(tmp.path().join("profiles.json"));
        let mut state = PersistedState {
            version: 1,
            vacation_mode: Some(false),
            agents: vec![AgentProfile {
                id: "p1".into(),
                name: "Ada".into(),
                role: "engineer".into(),
                seed: "seed-1".into(),
                created_at: 1000,
                desk_index: 0,
                assigned_desk_index: None,
                cwd: Some("/old".into()),
                shell: None,
                startup_command: Some("echo old".into()),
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
            }],
        };
        profile_store.save(&state).unwrap();

        let env = Env {
            app_data: Some(tmp.path().to_path_buf()),
            agent_id: Some("p1".into()),
            cwd: tmp.path().to_path_buf(),
        };
        let gen = |_p: &str| Err("unused".into());

        // 1) 캐릭터가 CLI로 변경 제안.
        let mut out = Vec::new();
        let mut err = Vec::new();
        let code = run_with(
            &[
                "propose".into(),
                "--role".into(),
                "Rust architect".into(),
                "--cwd".into(),
                "/new".into(),
                "--clear".into(),
                "startupCommand".into(),
            ],
            &env,
            &mut std::io::empty(),
            &mut out,
            &mut err,
            &gen,
            2000,
        );
        assert_eq!(code, 0, "stderr: {}", String::from_utf8_lossy(&err));

        // 2) 앱이 제안 목록을 읽고 선택 적용(프로필 저장 + resolve 기록).
        let store = ProposalStore::in_app_data(tmp.path());
        let list = store.list().unwrap();
        assert_eq!(list.len(), 1);
        let proposal_id = list[0].id.clone();

        state.agents[0].role = "Staff Rust Engineer".into();
        state.agents[0].startup_command = None;
        profile_store.save(&state).unwrap();

        let mut results = BTreeMap::new();
        results.insert(
            "role".into(),
            CharacterProposalFieldResult {
                decision: CharacterFieldDecision::Edited,
                applied_value: Some(serde_json::json!("Staff Rust Engineer")),
            },
        );
        results.insert(
            "startupCommand".into(),
            CharacterProposalFieldResult {
                decision: CharacterFieldDecision::Applied,
                applied_value: None,
            },
        );
        results.insert(
            "cwd".into(),
            CharacterProposalFieldResult {
                decision: CharacterFieldDecision::Rejected,
                applied_value: None,
            },
        );
        store
            .resolve(&proposal_id, CharacterProposalStatus::Applied, results, None, 3000)
            .unwrap();

        // 3) `office-character status`로 적용·수정·거절 결과 확인.
        let mut status_out = Vec::new();
        let mut status_err = Vec::new();
        let scode = run_with(
            &["status".into()],
            &env,
            &mut std::io::empty(),
            &mut status_out,
            &mut status_err,
            &gen,
            3100,
        );
        assert_eq!(scode, 0, "stderr: {}", String::from_utf8_lossy(&status_err));
        let status_text = String::from_utf8(status_out).unwrap();
        assert!(status_text.contains("[self · applied]"), "{status_text}");
        assert!(status_text.contains("role: edited -> \"Staff Rust Engineer\""), "{status_text}");
        assert!(status_text.contains("startupCommand: applied"), "{status_text}");
        assert!(status_text.contains("cwd: rejected"), "{status_text}");

        // 4) `office-character show`로 바뀐 프로필 확인.
        let mut show_out = Vec::new();
        let mut show_err = Vec::new();
        let shcode = run_with(
            &["show".into()],
            &env,
            &mut std::io::empty(),
            &mut show_out,
            &mut show_err,
            &gen,
            3200,
        );
        assert_eq!(shcode, 0, "stderr: {}", String::from_utf8_lossy(&show_err));
        let show_text = String::from_utf8(show_out).unwrap();
        assert!(show_text.contains("role: Staff Rust Engineer"), "{show_text}");
        assert!(show_text.contains("cwd: /old"), "{show_text}");
        assert!(show_text.contains("startupCommand: (none)"), "{show_text}");
    }
}
