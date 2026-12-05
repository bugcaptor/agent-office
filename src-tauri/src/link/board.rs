// src-tauri/src/link/board.rs
//
// 다른 머신 업무 보드. 클라이언트는 자기 보드(호스트에서 받은 업무는 뺀다)를 바뀔 때·다시 붙을 때 사본으로
// 올리고(`Up::Live` 종류 `client-board`, 웹 `/api/tasks`와 같은 모양), 호스트가 시키는 조작(`board-op`)을 이
// 머신 웹 상태판 조작과 같은 함수(`webdash::board_run`)로 한다 — 보내기·자동 진행은 이 머신 렌더러가 돈다.
//
// 호스트는 기기별 마지막 사본과 받은 시각을 들고 있고 파일(`link-boards/<기기id>.json`)에도 남긴다(열린 업무 +
// 끝난 것 20개라 작다 — 앱을 다시 켜도 끊긴 머신 보드를 볼 수 있게). 끊긴 머신은 그 사본을 읽기 전용으로
// 보이고 조작은 `link-board-offline`으로 거절한다. 사본을 올리지 않는 옛 앱은 `board-list`·`board-op`에
// `link-unsupported`로 답하므로 `link-board-unsupported`("그 머신 업데이트 필요")로 바꿔 알린다.
// 프로토콜 버전은 그대로다: 옛 호스트는 모르는 Live 종류를 버리고, 옛 클라이언트는 모르는 물음에 위처럼 답한다.
//
// 호스트 쪽 화면 API: 웹 `/api/tasks?machine=<기기id>`·`/api/tasks/:id/…?machine=`(`webdash/board.rs`),
// 앱 IPC `link_board_list`·`link_board_op`. 담당자 후보(`agents`)는 호스트가 아는 그 머신 캐릭터(원격 보기)다.
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};

use super::remote::RemoteView;
use super::{LinkMode, LinkState};
use crate::control::ControlContext;
use crate::webdash::WebDashState;

/// 클라이언트 보드 사본(`Up::Live`).
pub const KIND_CLIENT_BOARD: &str = "client-board";
/// 호스트 → 클라이언트 보드 조작(`Down::Request`, 몸은 `webdash::BoardOp` 모양, 답은 `{result, board}`).
pub const REQ_BOARD_OP: &str = "board-op";
/// 호스트 → 클라이언트 보드 읽기(`{allDone}`, 답은 보드). 사본이 아직 없을 때와 끝난 업무 전부를 볼 때.
pub const REQ_BOARD_LIST: &str = "board-list";
/// 끊긴 머신 보드에 조작을 시켰다(사본은 읽기 전용).
pub const ERR_OFFLINE: &str = "link-board-offline";
/// 그 머신 앱이 원격 보드를 모른다(업데이트 필요).
pub const ERR_UNSUPPORTED: &str = "link-board-unsupported";
/// 페어링된 기기가 아니다(또는 이 머신이 호스트가 아니다).
pub const ERR_UNKNOWN_DEVICE: &str = "link-unknown-device";
/// 호스트의 사본 폴더(앱 데이터 아래).
pub const DIR: &str = "link-boards";
/// 받는 사본 상한(직렬화 바이트). 넘으면 버린다.
const MAX_COPY_BYTES: usize = 8 * 1024 * 1024;
/// 클라이언트가 보드가 바뀌었는지 보는 간격.
const TICK: Duration = Duration::from_secs(2);

// ── 호스트: 사본 ──────────────────────────────────────────────────────

struct Copy {
    board: Value,
    synced_at: u64,
}

/// 기기별 마지막 보드 사본. 파일은 처음 쓸 때 읽는다.
pub struct BoardCopies {
    dir: Option<PathBuf>,
    copies: Mutex<Option<HashMap<String, Copy>>>,
}

fn valid_device(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
}

/// 보드 모양인가(`open`·`done` 배열).
fn valid_board(v: &Value) -> bool {
    v.get("open").is_some_and(Value::is_array) && v.get("done").is_some_and(Value::is_array)
}

impl BoardCopies {
    pub fn new(dir: Option<PathBuf>) -> Self {
        Self { dir, copies: Mutex::new(None) }
    }

    fn with<T>(&self, f: impl FnOnce(&mut HashMap<String, Copy>) -> T) -> T {
        let mut guard = self.copies.lock().unwrap();
        let copies = guard.get_or_insert_with(|| self.load());
        f(copies)
    }

    fn load(&self) -> HashMap<String, Copy> {
        let Some(dir) = &self.dir else { return HashMap::new() };
        let mut out = HashMap::new();
        for entry in std::fs::read_dir(dir).map(|e| e.flatten().collect::<Vec<_>>()).unwrap_or_default() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let Some(device) = name.strip_suffix(".json").filter(|d| valid_device(d)) else { continue };
            let Some(file) = std::fs::read(entry.path()).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()) else { continue };
            let board = file.get("board").cloned().unwrap_or(Value::Null);
            if !valid_board(&board) {
                continue;
            }
            let synced_at = file.get("syncedAt").and_then(Value::as_u64).unwrap_or(0);
            out.insert(device.to_string(), Copy { board, synced_at });
        }
        out
    }

    fn save(&self, device: &str, copy: &Copy) {
        let Some(dir) = &self.dir else { return };
        let file = json!({ "syncedAt": copy.synced_at, "board": copy.board });
        let Ok(bytes) = serde_json::to_vec(&file) else { return };
        if std::fs::create_dir_all(dir).is_err() {
            return;
        }
        let path = dir.join(format!("{device}.json"));
        let tmp = dir.join(format!(".{device}.json.tmp"));
        if std::fs::write(&tmp, bytes).is_ok() && std::fs::rename(&tmp, &path).is_err() {
            let _ = std::fs::remove_file(&tmp);
        }
    }

    /// 붙은 머신이 올린 사본을 받는다. 받았으면 true.
    pub fn ingest(&self, device: &str, board: &Value) -> bool {
        if !valid_device(device) || !valid_board(board) {
            return false;
        }
        if serde_json::to_vec(board).map(|b| b.len()).unwrap_or(usize::MAX) > MAX_COPY_BYTES {
            return false;
        }
        let copy = Copy { board: board.clone(), synced_at: super::now_ms() };
        self.save(device, &copy);
        self.with(|copies| copies.insert(device.to_string(), copy));
        true
    }

    /// (사본, 받은 시각).
    pub fn get(&self, device: &str) -> Option<(Value, u64)> {
        self.with(|copies| copies.get(device).map(|c| (c.board.clone(), c.synced_at)))
    }

    /// `keep`이 아닌 기기(해제됨)의 사본을 버린다.
    pub fn retain(&self, keep: impl Fn(&str) -> bool) {
        let gone: Vec<String> = self.with(|copies| {
            let gone: Vec<String> = copies.keys().filter(|d| !keep(d)).cloned().collect();
            for d in &gone {
                copies.remove(d);
            }
            gone
        });
        if let Some(dir) = &self.dir {
            for d in gone {
                let _ = std::fs::remove_file(dir.join(format!("{d}.json")));
            }
        }
    }
}

// ── 호스트: 화면 API ──────────────────────────────────────────────────

fn rev(mut v: Value) -> Value {
    use std::hash::{Hash, Hasher};
    if let Some(obj) = v.as_object_mut() {
        obj.remove("rev");
    }
    let mut h = std::collections::hash_map::DefaultHasher::new();
    v.to_string().hash(&mut h);
    v["rev"] = json!(format!("{:016x}", h.finish()));
    v
}

fn unsupported(e: String) -> String {
    if e == "link-unsupported" {
        ERR_UNSUPPORTED.into()
    } else {
        e
    }
}

/// 다른 머신 보드: 사본(붙어 있는데 사본이 없거나 `all_done`이면 그 머신에 묻는다) +
/// `machine{id,name}`·`online`·`readOnly`·`syncedAt`(받은 시각, 받은 적 없으면 null)·`agents[{id, remoteId, name}]`.
pub async fn list(remote: &RemoteView, device: &str, all_done: bool) -> Result<Value, String> {
    let machine = remote.office_view().machines.into_iter().find(|m| m.device_id == device).ok_or(ERR_UNKNOWN_DEVICE)?;
    let online = remote.is_connected(device);
    let mut found = remote.boards.get(device);
    if online && (found.is_none() || all_done) {
        match remote.request(device, REQ_BOARD_LIST, json!({ "allDone": all_done })).await {
            Ok(board) if valid_board(&board) => {
                if !all_done {
                    remote.boards.ingest(device, &board);
                }
                found = Some((board, super::now_ms()));
            }
            Ok(_) => {}
            Err(e) if e == "link-unsupported" => return Err(ERR_UNSUPPORTED.into()),
            Err(e) if found.is_none() => return Err(e),
            Err(_) => {}
        }
    }
    let (mut board, synced_at) = match found {
        Some((b, at)) => (b, Some(at)),
        None => (json!({ "open": [], "done": [], "doneTotal": 0, "allDone": false }), None),
    };
    let agents: Vec<Value> = machine
        .characters
        .iter()
        .map(|c| json!({ "id": c.agent_id, "remoteId": c.id, "name": c.name }))
        .collect();
    board["machine"] = json!({ "id": machine.device_id, "name": machine.name });
    board["online"] = json!(online);
    board["readOnly"] = json!(!online);
    board["syncedAt"] = json!(synced_at);
    board["agents"] = json!(agents);
    Ok(rev(board))
}

/// 원격 캐릭터 id(`기기id:캐릭터id`)로 온 담당자·시작 캐릭터·진행자를 그 머신 캐릭터 id로.
fn local_assignee(v: &mut Value, device: &str) {
    let prefix = format!("{device}:");
    for key in ["assigneeAgentId", "agentId", "runner"] {
        if let Some(id) = v.get(key).and_then(Value::as_str).and_then(|s| s.strip_prefix(&prefix)).map(str::to_string) {
            v[key] = json!(id);
        }
    }
}

/// 나중에 생긴 보드 조작: 사본의 `ops`에 없으면(옛 앱) 그 머신에 보내지 않는다.
const NEWER_OPS: &[&str] = &["start"];

/// 사본으로 본 그 머신 앱이 이 조작을 받는가. 사본이 없으면 모른다(None).
fn supports(board: Option<&Value>, op: &str) -> Option<bool> {
    if !NEWER_OPS.contains(&op) {
        return Some(true);
    }
    let board = board?;
    Some(board.get("ops").and_then(Value::as_array).is_some_and(|ops| ops.iter().any(|o| o.as_str() == Some(op))))
}

/// 다른 머신 보드 조작 하나(`webdash::BoardOp` 모양 — `{op, …}`). 붙어 있을 때만 그 머신에서 한다.
/// 답은 그 머신 렌더러의 답(`result`)이고, 같이 온 새 사본으로 들고 있던 사본을 바꾼다.
pub async fn op(remote: &RemoteView, device: &str, mut op: Value) -> Result<Value, String> {
    let machine = remote.office_view().machines.into_iter().find(|m| m.device_id == device).ok_or(ERR_UNKNOWN_DEVICE)?;
    let name = op.get("op").and_then(Value::as_str).unwrap_or("");
    if !op.is_object() || !crate::webdash::BOARD_OPS.contains(&name) {
        return Err("bad-request".into());
    }
    if !remote.is_connected(&machine.device_id) {
        return Err(ERR_OFFLINE.into());
    }
    let supported = supports(remote.boards.get(device).as_ref().map(|(b, _)| b), name);
    if supported == Some(false) {
        return Err(ERR_UNSUPPORTED.into());
    }
    let newer = NEWER_OPS.contains(&name);
    local_assignee(&mut op, device);
    if let Some(patch) = op.get_mut("patch").filter(|p| p.is_object()) {
        local_assignee(patch, device);
    }
    let answer = remote
        .request_with(device, REQ_BOARD_OP, op, crate::webdash::REMOTE_OP_TIMEOUT)
        .await
        // 사본이 없어 몰랐는데 그 머신이 조작을 못 읽었으면 옛 앱이다.
        .map_err(|e| if newer && supported.is_none() && e == "bad-request" { ERR_UNSUPPORTED.to_string() } else { unsupported(e) })?;
    if let Some(board) = answer.get("board") {
        remote.boards.ingest(device, board);
    }
    Ok(answer.get("result").cloned().unwrap_or(Value::Null))
}

// ── 클라이언트 ────────────────────────────────────────────────────────

/// 호스트의 보드 물음에 답한다. 이 모듈이 맡지 않는 종류면 None.
pub async fn answer(ctl: &Arc<ControlContext>, dash: &Arc<WebDashState>, kind: &str, data: &Value) -> Option<Result<Value, String>> {
    Some(match kind {
        REQ_BOARD_OP => run_op(ctl, dash, data).await,
        REQ_BOARD_LIST => {
            let all_done = data.get("allDone").and_then(Value::as_bool).unwrap_or(false);
            crate::webdash::board_list(ctl.clone(), dash.clone(), all_done, true)
        }
        _ => return None,
    })
}

async fn run_op(ctl: &Arc<ControlContext>, dash: &Arc<WebDashState>, data: &Value) -> Result<Value, String> {
    let op: crate::webdash::BoardOp = serde_json::from_value(data.clone()).map_err(|_| "bad-request".to_string())?;
    let result = crate::webdash::board_run(ctl.clone(), dash.clone(), op).await?;
    let board = crate::webdash::board_list(ctl.clone(), dash.clone(), false, true).ok();
    Ok(json!({ "result": result, "board": board }))
}

fn fingerprint(v: &Value) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    v.to_string().hash(&mut h);
    h.finish()
}

/// 클라이언트 쪽을 건다: 붙어 있는 동안 보드가 바뀌면(또는 다시 붙으면) 사본을 올린다.
pub fn install_client(link: &Arc<LinkState>, ctl: Arc<ControlContext>, dash: Arc<WebDashState>) {
    let link = Arc::downgrade(link);
    tauri::async_runtime::spawn(async move {
        let mut last: Option<(u64, u64)> = None;
        loop {
            tokio::time::sleep(TICK).await;
            let Some(link) = link.upgrade() else { break };
            let Some(conn) = link.client.connection().filter(|_| link.config().mode == LinkMode::Client) else {
                last = None;
                continue;
            };
            let Ok(board) = crate::webdash::board_list(ctl.clone(), dash.clone(), false, true) else { continue };
            let fp = fingerprint(&board);
            if last == Some((conn, fp)) {
                continue;
            }
            if link.client.send_live(KIND_CLIENT_BOARD, board) {
                last = Some((conn, fp));
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn copies_persist_validate_and_forget_revoked_devices() {
        let dir = std::env::temp_dir().join(format!("link-boards-{}", uuid::Uuid::new_v4()));
        let copies = BoardCopies::new(Some(dir.clone()));
        let board = json!({ "open": [{ "id": "t-1" }], "done": [], "doneTotal": 0 });
        assert!(copies.ingest("d-1", &board));
        assert!(!copies.ingest("../x", &board), "기기 id는 파일 이름이 된다");
        assert!(!copies.ingest("d-2", &json!({ "open": "nope" })));
        let (got, at) = copies.get("d-1").unwrap();
        assert_eq!(got, board);
        assert!(at > 0);
        // 앱을 다시 켜면 파일에서 읽는다.
        let again = BoardCopies::new(Some(dir.clone()));
        assert_eq!(again.get("d-1").unwrap().0, board);
        assert_eq!(again.get("d-1").unwrap().1, at);
        again.retain(|d| d != "d-1");
        assert!(again.get("d-1").is_none());
        assert!(!dir.join("d-1.json").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn assignees_given_as_remote_ids_become_that_machines_ids() {
        let mut v = json!({ "assigneeAgentId": "d-1:a1" });
        local_assignee(&mut v, "d-1");
        assert_eq!(v["assigneeAgentId"], json!("a1"));
        let mut v = json!({ "assigneeAgentId": "d-2:a1" });
        local_assignee(&mut v, "d-1");
        assert_eq!(v["assigneeAgentId"], json!("d-2:a1"), "다른 기기 접두는 두고 그 머신이 거절하게 한다");
        let mut v = json!({ "op": "start", "id": "t-1", "agentId": "d-1:a2" });
        local_assignee(&mut v, "d-1");
        assert_eq!(v["agentId"], json!("a2"), "시작 캐릭터도 그 머신 id로");
        assert_eq!(unsupported("link-unsupported".into()), ERR_UNSUPPORTED);
    }

    #[test]
    fn newer_ops_need_the_copy_to_list_them() {
        let old = json!({ "open": [], "done": [] });
        let new = json!({ "open": [], "done": [], "ops": ["send", "start"] });
        assert_eq!(supports(Some(&old), "start"), Some(false), "ops가 없는 사본 = 옛 앱");
        assert_eq!(supports(Some(&new), "start"), Some(true));
        assert_eq!(supports(None, "start"), None, "사본이 없으면 모른다");
        assert_eq!(supports(Some(&old), "send"), Some(true), "예전 조작은 늘 된다");
        assert_eq!(unsupported("task-not-found".into()), "task-not-found");
    }
}
