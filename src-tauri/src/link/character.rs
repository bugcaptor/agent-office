// src-tauri/src/link/character.rs
//
// 머신 간 캐릭터 내보내기·들여오기(`office-character send`)의 연동 배선.
// `link/peer.rs`와 같은 요청·중계 패턴을 쓰며, 에이전트 대화(`peer.json`)나
// 파일 받기(`files.json`) 설정과 무관하게 머신 연동 + 받는 쪽 `characterProposalEnabled`만으로 동작한다.
//
// - 호스트 → 클라이언트: `Down::Request` 종류 `character-import` → 받는 머신의 `ProposalStore`에
//   새 캐릭터 제안(`kind: "new"`, `sourceMachine` 표시)으로 등록.
// - 클라이언트 → 호스트(·다른 클라이언트 중계): `Up::Live` 종류 `character-send`
//   `{rid, toMachine, bundle, sourceAgentId?, fromAgentName?, note?}` → 호스트가 보낸 기기의
//   머신 id·이름을 강제 덮어쓴 뒤 대상 머신(호스트 자신 또는 다른 클라이언트)으로 전달하고,
//   결과를 `Down::Command` 종류 `character-send-res` `{rid, data | error}`로 회신.
// - CLI ↔ 앱 브리지: `<app_data>/character-requests/<id>.json` → 앱이 처리 후 `<id>.result.json`.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::{LinkMode, LinkState};
use crate::character_proposal::bundle::{receive_bundle, CharacterBundle, ReceiveBundle};
use crate::character_proposal::REQUESTS_DIR;
use crate::types::now_ms;

pub const LIVE_SEND: &str = "character-send";
pub const CMD_SEND_RES: &str = "character-send-res";
pub const REQ_IMPORT: &str = "character-import";
pub const SEND_TIMEOUT: Duration = Duration::from_secs(30);

type Pending = HashMap<u64, tokio::sync::oneshot::Sender<Result<Value, String>>>;

fn pending() -> &'static Mutex<Pending> {
    static P: OnceLock<Mutex<Pending>> = OnceLock::new();
    P.get_or_init(Default::default)
}

static NEXT_RID: AtomicU64 = AtomicU64::new(1);

/// 연동된 머신 한 대의 요약(`office-character machines` 및 대상 이름 풀기용).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MachineEntry {
    pub machine_id: String,
    pub machine_name: String,
    pub local: bool,
    pub online: bool,
}

/// 이 머신에서 보이는 연동 머신 목록(`files.targets()` 재사용, 없으면 `link`에서 직접 조립).
pub fn list_machines(link: &LinkState) -> Vec<MachineEntry> {
    if let Some(files) = super::files::current() {
        let mut out: Vec<MachineEntry> = files
            .targets()
            .into_iter()
            .filter(|t| t.agent_id.is_none())
            .map(|t| MachineEntry {
                machine_id: t.machine_id,
                machine_name: t.machine_name,
                local: t.local,
                online: t.online,
            })
            .collect();
        if !out.is_empty() {
            // 중복 machine_id 제거(순서 유지).
            let mut seen = std::collections::HashSet::new();
            out.retain(|m| seen.insert(m.machine_id.clone()));
            return out;
        }
    }
    let mut out = vec![MachineEntry {
        machine_id: link.machine_id().to_string(),
        machine_name: crate::webdash::computer_name(),
        local: true,
        online: true,
    }];
    match link.config().mode {
        LinkMode::Off => {}
        LinkMode::Host => {
            for d in link.host.status().devices {
                out.push(MachineEntry {
                    machine_id: d.machine_id,
                    machine_name: d.name,
                    local: false,
                    online: d.connected,
                });
            }
        }
        LinkMode::Client => {
            let st = link.client.status();
            if let Some(name) = st.host_name.filter(|s| !s.is_empty()) {
                out.push(MachineEntry {
                    machine_id: name.clone(),
                    machine_name: name,
                    local: false,
                    online: link.client.connection().is_some(),
                });
            }
        }
    }
    out
}

/// 대상 머신 글(이름 또는 id)을 목록에서 찾는다. 자기 자신·오프라인은 명확한 오류를 돌려준다.
pub fn resolve_machine<'a>(machines: &'a [MachineEntry], spec: &str) -> Result<&'a MachineEntry, String> {
    let spec = spec.trim();
    if spec.is_empty() {
        return Err("character-machine-empty: target machine is required".into());
    }
    let eq = |a: &str, b: &str| a.trim().eq_ignore_ascii_case(b.trim());
    let found: Vec<&MachineEntry> = machines
        .iter()
        .filter(|m| eq(&m.machine_name, spec) || eq(&m.machine_id, spec))
        .collect();
    match found.as_slice() {
        [] => Err(format!("character-machine-unknown: {spec}")),
        [one] => {
            if one.local {
                return Err(format!(
                    "character-send-self: {} is this machine (pick a linked remote machine)",
                    one.machine_name
                ));
            }
            if !one.online {
                return Err(format!("character-machine-offline: {}", one.machine_name));
            }
            Ok(one)
        }
        many => Err(format!(
            "character-machine-ambiguous: {spec} ({})",
            many.iter().map(|m| m.machine_name.as_str()).collect::<Vec<_>>().join(", ")
        )),
    }
}

/// 클라이언트: 호스트에 캐릭터 보내기 요청을 올리고 답을 기다린다.
pub async fn client_rpc(link: &LinkState, mut body: Value) -> Result<Value, String> {
    let rid = NEXT_RID.fetch_add(1, Ordering::SeqCst);
    let (tx, rx) = tokio::sync::oneshot::channel();
    pending().lock().unwrap().insert(rid, tx);
    body["rid"] = json!(rid);
    if link.client.connection().is_none() || !link.client.send_live(LIVE_SEND, body) {
        pending().lock().unwrap().remove(&rid);
        let host = link.client.status().host_name.unwrap_or_default();
        return Err(format!("character-machine-offline: {host}"));
    }
    match tokio::time::timeout(SEND_TIMEOUT + Duration::from_secs(5), rx).await {
        Ok(Ok(answer)) => answer,
        Ok(Err(_)) => Err("character-send-timeout".into()),
        Err(_) => {
            pending().lock().unwrap().remove(&rid);
            Err("character-send-timeout".into())
        }
    }
}

/// 클라이언트: 호스트가 내려 준 응답(`character-send-res`).
pub fn client_command(kind: &str, data: &Value) {
    if kind != CMD_SEND_RES {
        return;
    }
    let Some(rid) = data.get("rid").and_then(Value::as_u64) else { return };
    let Some(tx) = pending().lock().unwrap().remove(&rid) else { return };
    let answer = match data.get("error").and_then(Value::as_str) {
        Some(e) => Err(e.to_string()),
        None => Ok(data.get("data").cloned().unwrap_or(Value::Null)),
    };
    let _ = tx.send(answer);
}

/// 이 머신에서 `character-import` 페이로드를 받아 새 캐릭터 제안으로 등록한다.
pub fn apply_local_import(app_data: &Path, data: &Value) -> Result<Value, String> {
    let bundle: CharacterBundle = serde_json::from_value(
        data.get("bundle").cloned().unwrap_or(Value::Null),
    )
    .map_err(|e| format!("character-bad-bundle: {e}"))?;
    let from_machine_id = data
        .get("fromMachineId")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let from_machine_name = data
        .get("fromMachineName")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let source_agent_id = data
        .get("sourceAgentId")
        .and_then(Value::as_str)
        .map(str::to_string);
    let from_agent_name = data
        .get("fromAgentName")
        .and_then(Value::as_str)
        .map(str::to_string);
    let note = data
        .get("note")
        .and_then(Value::as_str)
        .map(str::to_string);

    let res = receive_bundle(
        app_data,
        ReceiveBundle {
            bundle,
            from_machine_id,
            from_machine_name,
            source_agent_id,
            from_agent_name,
            note,
        },
        now_ms(),
    )?;
    Ok(json!({
        "proposalId": res.proposal.id,
        "name": res.proposal.fields.name.unwrap_or_default(),
        "imageCount": res.proposal.images.len(),
        "superseded": res.superseded_ids,
    }))
}

/// 클라이언트: 호스트의 물음(`character-import`)에 답한다. 이 종류가 아니면 None.
pub async fn answer(app_data: &Path, kind: &str, data: &Value) -> Option<Result<Value, String>> {
    if kind != REQ_IMPORT {
        return None;
    }
    let dir = app_data.to_path_buf();
    let payload = data.clone();
    let res = tokio::task::spawn_blocking(move || apply_local_import(&dir, &payload))
        .await
        .map_err(|e| format!("io: {e}"))
        .and_then(|r| r);
    Some(res)
}

/// 호스트: 붙은 기기가 올린 `character-send`를 호스트 자신 또는 다른 클라이언트로 전달한다.
pub fn host_event(
    link: &Arc<LinkState>,
    app_data: Option<&Path>,
    device: &str,
    kind: &str,
    data: &Value,
) {
    if kind != LIVE_SEND {
        return;
    }
    let Some(rid) = data.get("rid").and_then(Value::as_u64) else { return };
    let Some(d) = link.host.status().devices.into_iter().find(|d| d.id == device) else { return };
    let to_machine = data
        .get("toMachine")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let mut payload = json!({
        "bundle": data.get("bundle").cloned().unwrap_or(Value::Null),
        // 사칭 방지: 보낸 머신 id·이름은 호스트가 알고 있는 기기 정보로 덮어쓴다.
        "fromMachineId": d.machine_id,
        "fromMachineName": d.name,
    });
    if let Some(v) = data.get("sourceAgentId").and_then(Value::as_str) {
        payload["sourceAgentId"] = json!(v);
    }
    if let Some(v) = data.get("fromAgentName").and_then(Value::as_str) {
        payload["fromAgentName"] = json!(v);
    }
    if let Some(v) = data.get("note").and_then(Value::as_str) {
        payload["note"] = json!(v);
    }

    let link = link.clone();
    let app_data = app_data.map(Path::to_path_buf);
    let device = device.to_string();
    let sender_machine = d.machine_id;
    tauri::async_runtime::spawn(async move {
        let result = if to_machine.is_empty() || to_machine == sender_machine {
            Err("character-send-self: cannot send a character to the same machine".to_string())
        } else if to_machine == link.machine_id() {
            match app_data {
                Some(dir) => tokio::task::spawn_blocking(move || apply_local_import(&dir, &payload))
                    .await
                    .map_err(|e| format!("io: {e}"))
                    .and_then(|r| r),
                None => Err("character-not-ready".to_string()),
            }
        } else {
            let target_dev = link
                .host
                .status()
                .devices
                .into_iter()
                .find(|dev| dev.machine_id == to_machine);
            match target_dev {
                None => Err(format!("character-machine-unknown: {to_machine}")),
                Some(dev) if !dev.connected => Err(format!("character-machine-offline: {}", dev.name)),
                Some(dev) => link
                    .remote
                    .request_with(&dev.id, REQ_IMPORT, payload, SEND_TIMEOUT)
                    .await
                    .map_err(|e| {
                        if e == "link-device-offline" {
                            format!("character-machine-offline: {}", dev.name)
                        } else {
                            e
                        }
                    }),
            }
        };
        let res = match result {
            Ok(v) => json!({ "rid": rid, "data": v }),
            Err(e) => json!({ "rid": rid, "error": e }),
        };
        let _ = link.host.send(&device, CMD_SEND_RES, res);
    });
}

/// 이 머신에서 대상 머신(`to_machine_id`)으로 캐릭터 번들을 보낸다.
pub async fn send_bundle_to_machine(
    link: &LinkState,
    to_machine_id: &str,
    bundle: &CharacterBundle,
    source_agent_id: Option<&str>,
    from_agent_name: Option<&str>,
    note: Option<&str>,
) -> Result<Value, String> {
    if to_machine_id == link.machine_id() {
        return Err("character-send-self: cannot send a character to this same machine".into());
    }
    let bundle_val = serde_json::to_value(bundle).map_err(|e| e.to_string())?;
    match link.config().mode {
        LinkMode::Off => Err("character-link-off: machine link is turned off in Settings".into()),
        LinkMode::Host => {
            let dev = link
                .host
                .status()
                .devices
                .into_iter()
                .find(|d| d.machine_id == to_machine_id)
                .ok_or_else(|| format!("character-machine-unknown: {to_machine_id}"))?;
            if !dev.connected {
                return Err(format!("character-machine-offline: {}", dev.name));
            }
            let mut payload = json!({
                "bundle": bundle_val,
                "fromMachineId": link.machine_id(),
                "fromMachineName": crate::webdash::computer_name(),
            });
            if let Some(id) = source_agent_id {
                payload["sourceAgentId"] = json!(id);
            }
            if let Some(name) = from_agent_name {
                payload["fromAgentName"] = json!(name);
            }
            if let Some(n) = note {
                payload["note"] = json!(n);
            }
            link.remote
                .request_with(&dev.id, REQ_IMPORT, payload, SEND_TIMEOUT)
                .await
                .map_err(|e| {
                    if e == "link-device-offline" {
                        format!("character-machine-offline: {}", dev.name)
                    } else {
                        e
                    }
                })
        }
        LinkMode::Client => {
            let mut payload = json!({
                "toMachine": to_machine_id,
                "bundle": bundle_val,
            });
            if let Some(id) = source_agent_id {
                payload["sourceAgentId"] = json!(id);
            }
            if let Some(name) = from_agent_name {
                payload["fromAgentName"] = json!(name);
            }
            if let Some(n) = note {
                payload["note"] = json!(n);
            }
            client_rpc(link, payload).await
        }
    }
}

/// `office-character` CLI 요청 한 건을 처리한다.
pub async fn handle_cli_request(link: &LinkState, body: &Value) -> Value {
    match cli_op(link, body).await {
        Ok(v) => v,
        Err(e) => json!({ "error": e }),
    }
}

async fn cli_op(link: &LinkState, body: &Value) -> Result<Value, String> {
    let op = body.get("op").and_then(Value::as_str).unwrap_or("");
    match op {
        "machines" => {
            let machines = list_machines(link);
            Ok(json!({
                "linked": link.config().mode != LinkMode::Off,
                "machines": machines,
            }))
        }
        "send" => {
            if link.config().mode == LinkMode::Off {
                return Err("character-link-off: machine link is turned off in Settings".into());
            }
            let target_spec = body
                .get("target")
                .and_then(Value::as_str)
                .unwrap_or("");
            let machines = list_machines(link);
            let target = resolve_machine(&machines, target_spec)?;
            let bundle: CharacterBundle = serde_json::from_value(
                body.get("bundle").cloned().unwrap_or(Value::Null),
            )
            .map_err(|e| format!("character-bad-bundle: {e}"))?;
            let source_agent_id = body.get("sourceAgentId").and_then(Value::as_str);
            let from_agent_name = body.get("fromAgentName").and_then(Value::as_str);
            let note = body.get("note").and_then(Value::as_str);
            let mut answer = send_bundle_to_machine(
                link,
                &target.machine_id,
                &bundle,
                source_agent_id,
                from_agent_name,
                note,
            )
            .await?;
            answer["toMachine"] = json!(target.machine_name);
            answer["toMachineId"] = json!(target.machine_id);
            Ok(answer)
        }
        _ => Err("bad-request".into()),
    }
}

/// 앱: `<app_data>/character-requests/`를 0.3초마다 감시해 `office-character`의 링크 요청을 처리한다.
pub fn spawn_request_watcher(app_data: PathBuf, link: Arc<LinkState>) {
    let dir = app_data.join(REQUESTS_DIR);
    tauri::async_runtime::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_millis(300));
        loop {
            tick.tick().await;
            let Ok(entries) = std::fs::read_dir(&dir) else { continue };
            for e in entries.filter_map(Result::ok) {
                let path = e.path();
                let name = e.file_name().to_string_lossy().into_owned();
                if name.ends_with(".result.json") {
                    let old = e
                        .metadata()
                        .ok()
                        .and_then(|m| m.modified().ok())
                        .and_then(|t| t.elapsed().ok())
                        .is_some_and(|d| d > Duration::from_secs(600));
                    if old {
                        let _ = std::fs::remove_file(&path);
                    }
                    continue;
                }
                let Some(stem) = name
                    .strip_suffix(".json")
                    .filter(|s| !s.contains(".tmp"))
                    .map(str::to_string)
                else {
                    continue;
                };
                let Ok(bytes) = std::fs::read(&path) else { continue };
                let _ = std::fs::remove_file(&path);
                let (link, dir) = (link.clone(), dir.clone());
                tauri::async_runtime::spawn(async move {
                    let answer = match serde_json::from_slice::<Value>(&bytes) {
                        Ok(body) => handle_cli_request(&link, &body).await,
                        Err(_) => json!({ "error": "bad-request" }),
                    };
                    let _ = crate::persistence::durable::write_atomic(
                        &dir.join(format!("{stem}.result.json")),
                        answer.to_string().as_bytes(),
                    );
                });
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn machine(id: &str, name: &str, local: bool, online: bool) -> MachineEntry {
        MachineEntry {
            machine_id: id.into(),
            machine_name: name.into(),
            local,
            online,
        }
    }

    #[test]
    fn resolve_machine_matches_name_and_id_and_guards_local_and_offline() {
        let list = vec![
            machine("m-mac", "mac", true, true),
            machine("m-pc", "studio-pc", false, true),
            machine("m-lap", "laptop", false, false),
        ];
        assert_eq!(resolve_machine(&list, "STUDIO-PC").unwrap().machine_id, "m-pc");
        assert_eq!(resolve_machine(&list, "m-pc").unwrap().machine_name, "studio-pc");
        assert!(resolve_machine(&list, "mac").unwrap_err().starts_with("character-send-self"));
        assert!(resolve_machine(&list, "laptop").unwrap_err().starts_with("character-machine-offline"));
        assert!(resolve_machine(&list, "ghost").unwrap_err().starts_with("character-machine-unknown"));
    }

    #[tokio::test]
    async fn client_command_resolves_pending_rpc() {
        let (tx, rx) = tokio::sync::oneshot::channel();
        pending().lock().unwrap().insert(8_000_001, tx);
        client_command(CMD_SEND_RES, &json!({ "rid": 8_000_001, "data": { "proposalId": "cp-1" } }));
        assert_eq!(rx.await.unwrap(), Ok(json!({ "proposalId": "cp-1" })));

        let (tx, rx) = tokio::sync::oneshot::channel();
        pending().lock().unwrap().insert(8_000_002, tx);
        client_command(CMD_SEND_RES, &json!({ "rid": 8_000_002, "error": "character-proposal-off" }));
        assert_eq!(rx.await.unwrap(), Err("character-proposal-off".into()));
    }
}
