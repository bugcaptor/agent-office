// src-tauri/src/repo_memo/sync.rs
//
// 저장소 메모 머신 연동. 호스트 보드 사본(`link/work.rs`)과 같은 모양이다.
//
// 클라이언트
// - `office-memo`·화면이 `link-host-board/repo-memo-ops/`에 남긴 쓰기를 `Up::Event` 종류 `repo-memo`로 올리고
//   지운다(끊겨 있어도 outbox에 쌓였다가 다시 붙으면 간다).
// - 붙을 때마다 사본에 있는 저장소 키를 `Up::Live` 종류 `repo-memo-keys`로 알린다(호스트가 다시 떠도 계속 받게).
// - 호스트가 보낸 사본(`Down::Command` 종류 `repo-memos`)으로 `link-host-board/repo-memos/`를 통째로 바꾼다.
// - 붙어 있는지를 `link-host-board/repo-memo-link.json`에 적는다(CLI가 "쌓였다/보냈다"를 알린다).
//
// 호스트
// - 받은 쓰기를 정본(`<app_data>/repo-memos/`)에 반영한다. 로컬 저장소 키(`local:<machineId>:…`)는 그 머신이
//   보낸 것만 받는다.
// - 붙은 머신마다 그 머신 저장소들(올린 클론 목록 `repos` + 쓰거나 보내 달라고 한 키 + 그 머신의 로컬 저장소)의
//   메모를 바뀔 때·다시 붙을 때 보낸다.
use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use super::store::{Change, Op, RepoMemo, Store};
use crate::link::LinkState;

/// 클라이언트가 올리는 쓰기 하나(`Up::Event`, 몸은 `Change`).
pub const KIND_OP: &str = "repo-memo";
/// 클라이언트 사본에 있는 저장소 키들(`Up::Live`, `{keys}`).
pub const KIND_KEYS: &str = "repo-memo-keys";
/// 호스트가 보내는 사본(`Down::Command`, `{memos: [RepoMemo]}`).
pub const CMD_MEMOS: &str = "repo-memos";

const TICK: Duration = Duration::from_secs(2);
/// 붙어 있다는 표식을 바뀌지 않아도 다시 쓰는 간격(CLI는 30초 지나면 끊긴 것으로 본다).
const STATE_REFRESH: Duration = Duration::from_secs(10);
/// 머신 하나가 받을 저장소 키 상한.
const MAX_KEYS: usize = 200;
/// 사본 한 번의 크기 상한(넘는 저장소는 다음 사본으로 미루지 않고 뺀다 — 64MB 메시지 상한 안).
const MAX_SNAPSHOT_BYTES: usize = 16 * 1024 * 1024;
/// 한 주기에 올리는 쓰기 수.
const MAX_OPS_PER_TICK: usize = 200;

// ── 호스트 ────────────────────────────────────────────────────────────

/// 머신별로 보낼 저장소 키(올린 클론 목록 밖의 것: 쓰거나 보내 달라고 한 것).
#[derive(Default)]
pub struct Wanted(Mutex<HashMap<String, BTreeSet<String>>>);

impl Wanted {
    fn add(&self, device: &str, keys: impl IntoIterator<Item = String>) {
        let mut map = self.0.lock().unwrap();
        let set = map.entry(device.to_string()).or_default();
        for key in keys {
            if set.len() >= MAX_KEYS {
                break;
            }
            if !key.is_empty() && key.len() <= super::store::MAX_KEY {
                set.insert(key);
            }
        }
    }

    fn of(&self, device: &str) -> BTreeSet<String> {
        self.0.lock().unwrap().get(device).cloned().unwrap_or_default()
    }
}

fn wanted() -> &'static Wanted {
    static W: OnceLock<Wanted> = OnceLock::new();
    W.get_or_init(Wanted::default)
}

/// 붙은 머신이 올린 메모 이벤트(`LinkState`의 이벤트 처리기가 부른다).
pub fn host_event(link: &LinkState, app_data: Option<&Path>, device: &str, kind: &str, data: &Value) {
    if kind != KIND_OP && kind != KIND_KEYS {
        return;
    }
    let machine = link.host.status().devices.into_iter().find(|d| d.id == device).map(|d| d.machine_id).unwrap_or_default();
    apply_event(app_data, wanted(), device, &machine, kind, data);
}

/// `host_event`의 몸(시험이 상태를 주입한다). 반영했으면 바뀐 항목 id.
pub fn apply_event(app_data: Option<&Path>, wanted: &Wanted, device: &str, machine: &str, kind: &str, data: &Value) -> Option<String> {
    // 로컬 저장소 키는 그 머신 것만(다른 머신의 로컬 메모를 고치거나 받아 가지 못하게).
    let own = |key: &str| crate::link::repos::split_local_key(key).is_none_or(|(mid, _)| !machine.is_empty() && mid == machine);
    match kind {
        KIND_KEYS => {
            let keys = data.get("keys").and_then(Value::as_array).cloned().unwrap_or_default();
            wanted.add(device, keys.iter().filter_map(Value::as_str).filter(|k| own(k)).map(str::to_string));
            None
        }
        KIND_OP => {
            let change: Change = serde_json::from_value(data.clone()).ok()?;
            if !own(&change.key) {
                return None;
            }
            wanted.add(device, [change.key.clone()]);
            if change.op == Op::Want {
                return None;
            }
            let store = Store::new(super::host_root(app_data?));
            store.apply(&change).map_err(|e| eprintln!("agent-office: repo memo from {device}: {e}")).ok()
        }
        _ => None,
    }
}

/// 머신 하나에 보낼 저장소 키: 올린 클론 목록 + 원한 키 + 그 머신의 로컬 저장소(정본에 있는 것).
pub fn device_keys(stored: &[String], repos: &[String], wanted: &BTreeSet<String>, machine: &str) -> BTreeSet<String> {
    let prefix = format!("local:{machine}:");
    let mut keys: BTreeSet<String> = repos.iter().chain(wanted.iter()).cloned().collect();
    if !machine.is_empty() {
        keys.extend(stored.iter().filter(|k| k.starts_with(&prefix)).cloned());
    }
    keys.into_iter().take(MAX_KEYS).collect()
}

/// 보낼 사본(크기 상한 안).
pub fn snapshot(store: &Store, keys: &BTreeSet<String>) -> Value {
    let mut memos: Vec<RepoMemo> = Vec::new();
    let mut size = 0;
    for memo in store.export(keys) {
        let bytes = serde_json::to_vec(&memo).map(|b| b.len()).unwrap_or(usize::MAX);
        if size + bytes > MAX_SNAPSHOT_BYTES {
            continue;
        }
        size += bytes;
        memos.push(memo);
    }
    json!({ "memos": memos })
}

fn fingerprint(v: &Value) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    v.to_string().hash(&mut h);
    h.finish()
}

/// 호스트 쪽을 건다: 붙은 머신마다 메모 사본을 바뀔 때·다시 붙을 때 보낸다.
pub fn install_host(link: &Arc<LinkState>, app_data: PathBuf) {
    let link = Arc::downgrade(link);
    tauri::async_runtime::spawn(async move {
        // 기기 id → (붙은 시각, 보낸 사본 지문).
        let mut sent: HashMap<String, (Option<u64>, u64)> = HashMap::new();
        loop {
            tokio::time::sleep(TICK).await;
            let Some(link) = link.upgrade() else { break };
            if !link.host.enabled() {
                sent.clear();
                continue;
            }
            let devices: Vec<_> = link.host.status().devices.into_iter().filter(|d| d.connected).collect();
            sent.retain(|id, _| devices.iter().any(|d| &d.id == id));
            if devices.is_empty() {
                continue;
            }
            let jobs: Vec<(String, String, Option<u64>, Vec<String>, BTreeSet<String>)> = devices
                .into_iter()
                .map(|d| {
                    let repos = link.remote.repos_of(&d.id);
                    let want = wanted().of(&d.id);
                    (d.id, d.machine_id, d.connected_at, repos, want)
                })
                .collect();
            let root = super::host_root(&app_data);
            // 파일 읽기는 블로킹 스레드에서.
            let Ok(snapshots) = tokio::task::spawn_blocking(move || {
                let store = Store::new(root);
                let stored = store.keys();
                jobs.into_iter()
                    .map(|(id, machine, at, repos, want)| {
                        let data = snapshot(&store, &device_keys(&stored, &repos, &want, &machine));
                        (id, at, fingerprint(&data), data)
                    })
                    .collect::<Vec<_>>()
            })
            .await
            else {
                continue;
            };
            for (id, at, fp, data) in snapshots {
                if sent.get(&id).is_some_and(|(a, f)| *a == at && *f == fp) {
                    continue;
                }
                if link.host.send(&id, CMD_MEMOS, data).is_ok() {
                    sent.insert(id, (at, fp));
                }
            }
        }
    });
}

// ── 클라이언트 ─────────────────────────────────────────────────────────

/// 호스트가 보낸 사본을 쓴다(클라이언트 명령 처리기가 부른다).
pub fn client_command(app_data: &Path, kind: &str, data: &Value) {
    if kind != CMD_MEMOS {
        return;
    }
    let Some(list) = data.get("memos").and_then(Value::as_array) else { return };
    let memos: Vec<RepoMemo> = list.iter().filter_map(|m| serde_json::from_value(m.clone()).ok()).collect();
    Store::new(super::copy_root(app_data)).replace_all(&memos);
}

/// 쌓인 쓰기 파일을 올리고 지운다. 올린 수.
pub fn forward_ops(app_data: &Path, link: &LinkState) -> usize {
    let dir = super::ops_dir(app_data);
    let mut files: Vec<PathBuf> = std::fs::read_dir(&dir)
        .map(|rd| rd.flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e == "json")).collect())
        .unwrap_or_default();
    // 시각 순 이름이라 먼저 쓴 것이 먼저 간다. 쓰는 중인 임시 파일(`.tmp-…`)은 확장자가 달라 건너뛴다.
    files.sort();
    let mut sent = 0;
    for path in files.into_iter().take(MAX_OPS_PER_TICK) {
        let change = std::fs::read(&path).ok().and_then(|b| serde_json::from_slice::<Change>(&b).ok());
        if let Some(change) = change {
            if let Ok(data) = serde_json::to_value(&change) {
                link.client.enqueue(KIND_OP, data, None);
                sent += 1;
            }
        }
        // 읽을 수 없는 파일도 지운다(끝없이 다시 보지 않게).
        let _ = std::fs::remove_file(&path);
    }
    sent
}

/// 클라이언트 주기 하나의 상태.
#[derive(Default)]
pub struct ClientTick {
    /// 마지막으로 키를 알린 연결.
    keys_conn: Option<u64>,
    /// 마지막으로 적은 붙음 표식과 시각.
    state: Option<(bool, Instant)>,
}

/// 클라이언트 주기: 붙음 표식 쓰기, 쓰기 올리기, 다시 붙으면 사본 키 알리기(블로킹 — 파일을 읽는다).
pub fn client_tick(app_data: &Path, link: &LinkState, tick: &mut ClientTick) {
    let conn = link.client.connection();
    let connected = conn.is_some();
    if tick.state.as_ref().is_none_or(|(c, at)| *c != connected || at.elapsed() >= STATE_REFRESH) {
        let path = crate::link::work::host_board_dir(app_data).join(super::LINK_STATE_FILE);
        let body = json!({ "connected": connected, "at": crate::types::now_ms() });
        if crate::persistence::durable::write_atomic(&path, body.to_string().as_bytes()).is_ok() {
            tick.state = Some((connected, Instant::now()));
        }
    }
    forward_ops(app_data, link);
    match conn {
        Some(c) if tick.keys_conn != Some(c) => {
            let keys = Store::new(super::copy_root(app_data)).keys();
            if link.client.send_live(KIND_KEYS, json!({ "keys": keys })) {
                tick.keys_conn = Some(c);
            }
        }
        None => tick.keys_conn = None,
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn change(key: &str, op: Op) -> Value {
        serde_json::to_value(Change { key: key.into(), name: "app".into(), kind: "remote".into(), by: "Ada@laptop".into(), at: String::new(), op }).unwrap()
    }

    #[test]
    fn host_applies_client_ops_and_keeps_local_keys_to_their_machine() {
        let tmp = tempfile::tempdir().unwrap();
        let w = Wanted::default();
        let add = Op::Add { id: "m-1".into(), title: "t".into(), summary: "s".into(), body: String::new() };
        assert_eq!(apply_event(Some(tmp.path()), &w, "d-1", "mach-1", KIND_OP, &change("github.com/acme/app", add.clone())).as_deref(), Some("m-1"));
        assert_eq!(apply_event(Some(tmp.path()), &w, "d-1", "mach-1", KIND_OP, &change("local:mach-1:/w/x", add.clone())).as_deref(), Some("m-1"));
        assert_eq!(apply_event(Some(tmp.path()), &w, "d-1", "mach-1", KIND_OP, &change("local:mach-2:/w/y", add.clone())), None, "다른 머신의 로컬 저장소");
        assert_eq!(apply_event(Some(tmp.path()), &w, "d-1", "mach-1", KIND_OP, &json!({ "bogus": 1 })), None);
        apply_event(Some(tmp.path()), &w, "d-1", "mach-1", KIND_OP, &change("github.com/acme/wanted", Op::Want));
        apply_event(Some(tmp.path()), &w, "d-1", "mach-1", KIND_KEYS, &json!({ "keys": ["github.com/acme/kept", "local:mach-2:/z"] }));
        let store = Store::new(super::super::host_root(tmp.path()));
        assert_eq!(store.keys().len(), 2);
        assert!(store.read("github.com/acme/wanted").is_none(), "보내 달라는 것은 쓰지 않는다");
        let want = w.of("d-1");
        assert_eq!(
            want.iter().map(String::as_str).collect::<Vec<_>>(),
            vec!["github.com/acme/app", "github.com/acme/kept", "github.com/acme/wanted", "local:mach-1:/w/x"]
        );
        assert!(w.of("d-2").is_empty());
    }

    #[test]
    fn device_keys_cover_clones_wanted_and_own_local_repos() {
        let stored = vec!["github.com/a/b".to_string(), "local:m1:/x".into(), "local:m2:/y".into(), "github.com/z/z".into()];
        let keys = device_keys(&stored, &["github.com/a/b".into(), "github.com/c/d".into()], &["github.com/e/f".to_string()].into(), "m1");
        assert_eq!(keys.into_iter().collect::<Vec<_>>(), vec!["github.com/a/b", "github.com/c/d", "github.com/e/f", "local:m1:/x"]);
        assert!(device_keys(&stored, &[], &BTreeSet::new(), "").is_empty());
    }

    #[test]
    fn snapshot_round_trips_into_the_client_copy() {
        let tmp = tempfile::tempdir().unwrap();
        let w = Wanted::default();
        let add = Op::Add { id: "m-1".into(), title: "t".into(), summary: "s".into(), body: "body".into() };
        apply_event(Some(tmp.path()), &w, "d-1", "m1", KIND_OP, &change("github.com/acme/app", add));
        apply_event(Some(tmp.path()), &w, "d-1", "m1", KIND_OP, &change("github.com/acme/app", Op::ContextSet { text: "ctx".into() }));
        let host = Store::new(super::super::host_root(tmp.path()));
        let data = snapshot(&host, &w.of("d-1"));
        let client = tempfile::tempdir().unwrap();
        client_command(client.path(), CMD_MEMOS, &data);
        client_command(client.path(), "board", &json!({}));
        let copy = Store::new(super::super::copy_root(client.path()));
        assert_eq!(copy.read("github.com/acme/app"), host.read("github.com/acme/app"));
        client_command(client.path(), CMD_MEMOS, &json!({ "memos": [] }));
        assert!(copy.keys().is_empty(), "빈 사본이면 비운다");
    }

    #[test]
    fn client_forwards_queued_ops_and_marks_connection() {
        let tmp = tempfile::tempdir().unwrap();
        let link = LinkState::new(None, Arc::new(|| "c".into()), Arc::new(crate::link::fake::NoLinkEvents));
        let ops = super::super::ops_dir(tmp.path());
        std::fs::create_dir_all(&ops).unwrap();
        std::fs::write(ops.join("20261130T000000001Z-b.json"), change("k", Op::ContextSet { text: "2".into() }).to_string()).unwrap();
        std::fs::write(ops.join("20261130T000000000Z-a.json"), change("k", Op::ContextSet { text: "1".into() }).to_string()).unwrap();
        std::fs::write(ops.join("20261130T000000002Z-c.json.tmp-x"), "writing").unwrap();
        std::fs::write(ops.join("20261130T000000003Z-d.json"), "not json").unwrap();
        let mut tick = ClientTick::default();
        client_tick(tmp.path(), &link, &mut tick);
        assert_eq!(link.client.status().pending, 2);
        assert!(ops.join("20261130T000000002Z-c.json.tmp-x").exists(), "쓰는 중인 파일은 둔다");
        assert_eq!(std::fs::read_dir(&ops).unwrap().count(), 1);
        let state: Value = serde_json::from_slice(&std::fs::read(crate::link::work::host_board_dir(tmp.path()).join(super::super::LINK_STATE_FILE)).unwrap()).unwrap();
        assert_eq!(state["connected"], json!(false));
    }
}
