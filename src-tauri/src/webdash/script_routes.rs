// src-tauri/src/webdash/script_routes.rs
//
// 웹 상태판의 저장소 스크립트(`crate::repo_scripts`). 캐릭터 단위로 그 캐릭터 저장소의 **활성** 스크립트를
// 돌리고 출력을 본다. 만들기·고치기·켜기는 웹에 없다(앱에서만).
// - `GET /api/scripts/:agent?rev=`: 스크립트·이 클론의 실행들. `rev`가 같으면 `{same:true}`만.
// - `POST /api/scripts/:agent/run` `{scriptId, force?}`: 같은 클론에서 작업 중인 캐릭터가 있고 `force`가 아니면
//   시작하지 않고 `{busy:[이름…]}`를 돌려준다(웹이 한 번 더 묻는다).
// - `POST /api/scripts/:agent/stop` `{runId}`.
// 다른 머신 캐릭터는 링크 물음 `scripts`로 그 머신에 넘긴다(`link::share`가 `request`로 받는다).
use std::sync::Arc;

use axum::extract::{Json, Path, Query, State};
use axum::routing::{get, post};
use axum::Router;
use serde::Deserialize;
use serde_json::{json, Value};

use super::routes::{remote_of, Dash};
use super::WebDashState;
use crate::control::ControlContext;
use crate::httpapi::{fail, ok};

type Ctx = State<Arc<Dash>>;

pub(super) fn routes() -> Router<Arc<Dash>> {
    Router::new()
        .route("/scripts/:agent", get(view))
        .route("/scripts/:agent/run", post(run))
        .route("/scripts/:agent/stop", post(stop))
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct Body {
    #[serde(default)]
    script_id: String,
    #[serde(default)]
    force: bool,
    #[serde(default)]
    run_id: String,
    rev: Option<String>,
}

#[derive(Deserialize)]
struct ViewQuery {
    rev: Option<String>,
}

async fn relay_or_local(ctx: &Dash, agent: &str, op: &str, body: Body) -> Json<Value> {
    let result = if let Some((remote, device, id)) = remote_of(ctx, agent) {
        let ask = json!({ "agentId": id, "op": op, "scriptId": body.script_id, "force": body.force, "runId": body.run_id, "rev": body.rev });
        remote.request(&device, "scripts", ask).await
    } else {
        local(ctx, agent, op, body).await
    };
    match result {
        Ok(v) => ok(v),
        Err(e) => fail(e),
    }
}

async fn view(State(ctx): Ctx, Path(agent): Path<String>, Query(q): Query<ViewQuery>) -> Json<Value> {
    relay_or_local(&ctx, &agent, "view", Body { rev: q.rev, ..Body::default() }).await
}

async fn run(State(ctx): Ctx, Path(agent): Path<String>, Json(b): Json<Body>) -> Json<Value> {
    relay_or_local(&ctx, &agent, "run", b).await
}

async fn stop(State(ctx): Ctx, Path(agent): Path<String>, Json(b): Json<Body>) -> Json<Value> {
    relay_or_local(&ctx, &agent, "stop", b).await
}

async fn local(ctx: &Dash, agent: &str, op: &str, body: Body) -> Result<Value, String> {
    let (ctl, agent_id, op_name) = (ctx.ctl.clone(), agent.to_string(), op.to_string());
    let result = tokio::task::spawn_blocking(move || -> Result<Value, String> {
        match op_name.as_str() {
            "view" => {
                let v = super::routes::with_rev(json!(crate::repo_scripts::view(&ctl, &agent_id)?));
                if body.rev.is_some() && body.rev.as_deref() == v["rev"].as_str() {
                    return Ok(json!({ "same": true, "rev": v["rev"] }));
                }
                Ok(v)
            }
            "run" => Ok(json!(crate::repo_scripts::start(&ctl, &agent_id, &body.script_id, body.force, "web")?)),
            "stop" => crate::repo_scripts::stop(&ctl, &agent_id, &body.run_id).map(|()| Value::Null),
            _ => Err("bad-request".into()),
        }
    })
    .await
    .map_err(|e| e.to_string())??;
    if let Some(label) = result.get("run").and_then(|r| r["label"].as_str()) {
        super::routes::activity(ctx, "script-run", Some(agent), Some(label));
    }
    Ok(result)
}

/// 호스트가 넘긴 물음(`scripts`)에 이 머신 캐릭터로 답한다.
pub(crate) async fn answer(ctl: Arc<ControlContext>, dash: Arc<WebDashState>, data: Value) -> Result<Value, String> {
    let agent = data.get("agentId").and_then(Value::as_str).filter(|s| !s.is_empty()).ok_or("bad-request")?.to_string();
    let op = data.get("op").and_then(Value::as_str).ok_or("bad-request")?.to_string();
    let body: Body = serde_json::from_value(data).map_err(|_| "bad-request".to_string())?;
    local(&Dash { ctl, dash }, &agent, &op, body).await
}
