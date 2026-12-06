// src-tauri/src/ipc/commands.rs
//
// The renderer-facing Tauri commands, using the exact invoke names the
// frontend calls. Every command is a thin delegation into
// `SessionManager`/`NotificationHub`/`ProfileStore`/`SettingsStore` — no
// lock is held across an `.await` point. Most bodies have no `.await` at
// all (`async fn` is required by Tauri for commands that take `State`);
// the exceptions (`summarize_text`, `generate_codex_image`,
// `set_app_settings`) hold no lock when they yield.
//
// The `State<'_, AppState>` parameter is named `app_state` everywhere
// (not `state`) so it never collides with the `state: PersistedState`
// payload parameter on `save_state` -- Tauri's IPC argument binding matches
// JS argument keys to Rust parameter names, so a name collision there would
// silently break `save_state`'s payload mapping.
//
// This file is a parent hub only: the actual command bodies live in
// domain submodules below, split out for readability. Every submodule item
// referenced elsewhere in the crate (Tauri's `generate_handler!` in
// `lib.rs`, `control::settings_set`'s call to `apply_settings_patch`,
// and this module's own `tests` submodule) is re-exported here with
// `pub(crate) use <domain>::*;` so `crate::ipc::commands::<name>` keeps
// resolving exactly as it did before the split -- only the file each
// command's body lives in changed.
mod work_panels;
mod media;
mod misc;
pub(crate) mod repository_audit;
mod persistence;
mod session;
// pub: contract 테스트(src-tauri/tests/contract_fixtures.rs)가
// `agent_office_lib::ipc::commands::settings::GetAppSettingsResult`에 닿아야
// 한다. 기존 `pub(crate) use settings::*;` 글롭 재수출은 그대로 두고 모듈
// 자체만 승격 — 로직 변경 없음.
pub mod settings;
// 요약기용 API 키 저장소(존재 여부만 렌더러로).
mod api_keys;
mod usage;
// 문서 뷰어의 미리보기 버튼.
mod doc_view;
// 웹 상태판 설정·다리.
mod chat_view;
mod web_dash;
// 머신 연동 설정·페어링.
mod link;
// 머신 간 파일 보내기.
mod files;
// 셸 도우미(머신 셸) LLM 설정·명령 제안.
mod shell_assist;
// 저장소 공유 메모 창.
mod repo_memo;
mod repo_scripts;
// 저장소 등록부.
mod repo_registry;
mod queue_triggers;
// 앱 업데이트 확인·설치 파일 받기.
mod app_update;
// 캐릭터 설정 변경·채용 제안.
mod character_proposal;
// 캐릭터 묶음 zip 내보내기·가져오기.
mod character_zip;

// Re-imported here (in addition to each domain file's own scoped `use`s)
// purely so `commands/tests.rs`'s `use super::*;` keeps resolving the bare
// names (`State`, `AppState`, `CreateSessionRequest`, `PersistedState`, ...)
// it references -- glob re-exports below only surface each domain
// module's own public items, not the private `use` aliases inside them.
#[cfg(test)]
use tauri::State;
#[cfg(test)]
use crate::state::AppState;
#[cfg(test)]
use crate::types::*;

pub(crate) use work_panels::*;
pub(crate) use media::*;
pub(crate) use misc::*;
pub(crate) use repository_audit::*;
pub(crate) use persistence::*;
pub(crate) use session::*;
pub(crate) use settings::*;
pub(crate) use api_keys::*;
pub(crate) use usage::*;
pub(crate) use doc_view::*;
pub(crate) use chat_view::*;
pub(crate) use web_dash::*;
pub(crate) use link::*;
pub(crate) use files::*;
pub(crate) use shell_assist::*;
pub(crate) use repo_memo::*;
pub(crate) use repo_scripts::*;
pub(crate) use repo_registry::*;
pub(crate) use queue_triggers::*;
pub(crate) use app_update::*;
pub(crate) use character_proposal::*;
pub(crate) use character_zip::*;

#[cfg(test)]
mod tests;
