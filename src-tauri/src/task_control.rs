// src-tauri/src/task_control.rs
//
// `office-task start`·`office-task repos`가 실행 중인 앱에 묻는 길. 수신함(앱이 3초마다 가져가 반영만 하고 결과를
// 돌려주지 않는다)과 달리 결과(시작함·거절 이유)를 기다려야 해서 `office-peer`처럼 요청 폴더를 쓴다:
// CLI가 `<app_data>/task-requests/<id>.json`을 쓰고 앱이 0.3초마다 가져가 `<id>.result.json`으로 답한다.
// 업무 시작은 렌더러가 주인이라(`workSendStore.startWork`) 웹 상태판과 같은 다리(`web-dash-control`의 `work-start`)로
// 넘긴다. 승인·CLI 제어 설정이 필요 없다(에이전트도 승인 없이 시작한다). 저장소에서 일하는 캐릭터 목록은 네이티브가 답한다.
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use crate::control::autorun::AutoRunBridge;
use crate::control::ControlContext;

pub const REQUESTS_DIR: &str = "task-requests";
const POLL: Duration = Duration::from_millis(250);
/// 렌더러가 업무를 시작하는 데 줄 시간(세션을 열고 CLI가 뜨기까지 기다린다).
pub const START_TIMEOUT: Duration = Duration::from_secs(150);

/// 요청을 쓰고 앱의 답을 기다린다. `pickup` 안에 앱이 가져가지 않으면 앱이 꺼진 것으로 본다.
/// 답의 `error`는 Err로 돌려준다.
pub fn request(data: &Path, body: Value, pickup: Duration, answer: Duration) -> Result<Value, String> {
    let dir = data.join(REQUESTS_DIR);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let id = format!("r-{}", &uuid::Uuid::new_v4().simple().to_string()[..12]);
    let req = dir.join(format!("{id}.json"));
    let result = dir.join(format!("{id}.result.json"));
    crate::persistence::durable::write_atomic(&req, body.to_string().as_bytes()).map_err(|e| e.to_string())?;
    let take = |result: &Path| -> Option<Value> {
        let bytes = std::fs::read(result).ok()?;
        let _ = std::fs::remove_file(result);
        Some(serde_json::from_slice::<Value>(&bytes).unwrap_or_else(|e| json!({ "error": e.to_string() })))
    };
    let start = Instant::now();
    let mut picked = false;
    let answered = loop {
        if let Some(v) = take(&result) {
            break Some(v);
        }
        picked |= !req.exists();
        let limit = if picked { pickup + answer } else { pickup };
        if start.elapsed() >= limit {
            break None;
        }
        std::thread::sleep(POLL);
    };
    let answered = answered.or_else(|| {
        let _ = std::fs::remove_file(&req);
        // 지우는 사이에 앱이 답했을 수 있다.
        take(&result)
    });
    match answered {
        Some(v) => match v.get("error").and_then(Value::as_str) {
            Some(e) => Err(e.to_string()),
            None => Ok(v),
        },
        None if picked => Err("app-no-answer".into()),
        None => Err("app-not-running".into()),
    }
}

// ── 앱 쪽 ────────────────────────────────────────────────────────────

/// 요청 하나에 답한다.
async fn handle(body: &Value, ctl: &ControlContext, bridge: &AutoRunBridge) -> Value {
    match body.get("op").and_then(Value::as_str) {
        Some("start") => {
            let item_id = body.get("itemId").and_then(Value::as_str).unwrap_or("");
            let to = body.get("to").and_then(Value::as_str).unwrap_or("");
            if item_id.is_empty() || to.trim().is_empty() {
                return json!({ "error": "bad-request" });
            }
            let payload = json!({
                "op": "work-start",
                "itemId": item_id,
                "to": to.trim(),
                "restartConfirmed": body.get("restart").and_then(Value::as_bool).unwrap_or(false),
                "fromAgent": body.get("fromAgent").cloned().unwrap_or(Value::Null),
            });
            match bridge.send_with_timeout(payload, START_TIMEOUT).await {
                Ok(v) if v.is_object() => v,
                Ok(_) => json!({}),
                Err(e) => json!({ "error": e }),
            }
        }
        Some("repo-workers") => json!({ "workers": repo_workers(ctl) }),
        _ => json!({ "error": "bad-request" }),
    }
}

/// 세션을 띄운 캐릭터와 그 세션 저장소(`repos show`·`repos list`의 '일하는 캐릭터'). 머신 연동 호스트면 붙은 머신에서
/// 세션이 도는 캐릭터도 싣는다(`이름 · 머신`, 저장소 key는 그 머신 등록부 key — 원격 저장소면 이 머신 key와 같다).
fn repo_workers(ctl: &ControlContext) -> Vec<Value> {
    let mut out = local_workers(ctl);
    if let Some(remote) = crate::link::remote::current() {
        out.extend(remote_workers(&remote.office_view()));
    }
    out
}

fn remote_workers(office: &crate::link::RemoteOffice) -> Vec<Value> {
    office
        .machines
        .iter()
        .filter(|m| m.online)
        .flat_map(|m| {
            m.characters.iter().filter(|c| matches!(c.session_state.as_deref(), Some("running" | "starting"))).map(move |c| {
                json!({
                    "agentId": c.id,
                    "name": format!("{} · {}", c.name, m.name),
                    "repoKey": c.repo_key,
                    "cli": c.live_cli.clone().flatten(),
                    "phase": if c.needs_human { Some("waiting") } else { None },
                    "machine": m.name,
                })
            })
        })
        .collect()
}

fn local_workers(ctl: &ControlContext) -> Vec<Value> {
    let profiles = ctl.store.load();
    profiles
        .agents
        .iter()
        .filter_map(|a| {
            let sid = ctl.manager.session_id_for(&a.id)?;
            if !ctl.manager.is_running(&a.id) {
                return None;
            }
            let phase = ctl.turns.get(&sid).map(|t| crate::control::enum_str(&t.phase));
            Some(json!({
                "agentId": a.id,
                "name": a.name,
                "repoKey": ctl.manager.repo_key_of(&a.id),
                "cwd": ctl.manager.cwd_of(&a.id),
                "cli": ctl.agent_cli.current(&a.id),
                "phase": phase,
            }))
        })
        .collect()
}

/// `task-requests/`를 0.3초마다 본다(앱 수명 동안 한 번). 요청마다 따로 돌린다(시작은 오래 걸린다).
pub fn spawn_watcher(app_data: PathBuf, ctl: Arc<ControlContext>, bridge: Arc<AutoRunBridge>) {
    let dir = app_data.join(REQUESTS_DIR);
    let _ = std::fs::create_dir_all(&dir);
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_millis(300)).await;
            let Ok(entries) = std::fs::read_dir(&dir) else { continue };
            for e in entries.filter_map(Result::ok) {
                let path = e.path();
                let name = e.file_name().to_string_lossy().into_owned();
                if name.ends_with(".result.json") {
                    let old = e.metadata().ok().and_then(|m| m.modified().ok()).and_then(|t| t.elapsed().ok()).is_some_and(|d| d > Duration::from_secs(600));
                    if old {
                        let _ = std::fs::remove_file(&path);
                    }
                    continue;
                }
                let Some(stem) = name.strip_suffix(".json").filter(|s| !s.contains(".tmp") && !s.starts_with('.')).map(str::to_string) else { continue };
                let Ok(bytes) = std::fs::read(&path) else { continue };
                let _ = std::fs::remove_file(&path);
                let (ctl, bridge, dir) = (ctl.clone(), bridge.clone(), dir.clone());
                tauri::async_runtime::spawn(async move {
                    let answer = match serde_json::from_slice::<Value>(&bytes) {
                        Ok(body) => handle(&body, &ctl, &bridge).await,
                        Err(_) => json!({ "error": "bad-request" }),
                    };
                    let _ = crate::persistence::durable::write_atomic(&dir.join(format!("{stem}.result.json")), answer.to_string().as_bytes());
                });
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn request_reports_an_app_that_is_not_running_and_cleans_up() {
        let dir = tempfile::tempdir().unwrap();
        let err = request(dir.path(), json!({ "op": "start" }), Duration::ZERO, Duration::ZERO).unwrap_err();
        assert_eq!(err, "app-not-running");
        assert_eq!(std::fs::read_dir(dir.path().join(REQUESTS_DIR)).unwrap().count(), 0);
    }

    #[test]
    fn request_reads_the_answer_and_its_error() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().to_path_buf();
        for (answer, expected) in [(json!({ "agentName": "Ada" }), Ok(json!({ "agentName": "Ada" }))), (json!({ "error": "work-send-busy" }), Err("work-send-busy".to_string()))] {
            let watcher = {
                let data = data.clone();
                std::thread::spawn(move || loop {
                    let dir = data.join(REQUESTS_DIR);
                    let found = std::fs::read_dir(&dir).ok().and_then(|mut it| it.find_map(|e| {
                        let name = e.ok()?.file_name().to_string_lossy().into_owned();
                        (name.ends_with(".json") && !name.ends_with(".result.json") && !name.starts_with('.')).then_some(name)
                    }));
                    if let Some(name) = found {
                        let stem = name.trim_end_matches(".json").to_string();
                        std::fs::remove_file(dir.join(&name)).unwrap();
                        crate::persistence::durable::write_atomic(&dir.join(format!("{stem}.result.json")), answer.to_string().as_bytes()).unwrap();
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(20));
                })
            };
            let got = request(&data, json!({ "op": "start" }), Duration::from_secs(5), Duration::from_secs(5));
            watcher.join().unwrap();
            assert_eq!(got, expected);
        }
    }
}
