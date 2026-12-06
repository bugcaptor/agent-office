// src-tauri/src/webdash/shell_routes.rs
//
// 웹 상태판 셸 탭: 캐릭터와 무관한 머신 셸(`MACHINE_SHELL_ID`, `crate::shell_assist`).
// - `GET /api/shell?rev=&machine=`: 명령 블록·지금 단계·세션이 살아 있는가. `rev`가 같으면 `{same:true}`만.
// - `POST /api/shell/open`: 셸 세션을 연다(앱이 셸 탭을 만든다). 이미 열려 있으면 그대로.
// - `POST /api/shell/suggest` `{text}`: 말 → 명령 제안(실행하지 않는다).
// - `POST /api/shell/run` `{command}`: 사람이 고른 명령을 셸에 넣고 Enter.
// - `POST /api/shell/ctrl-c`: 도는 명령을 끊는다.
// - `POST /api/shell/close`: 셸 세션을 닫는다(앱 셸 탭도 닫힌다).
// `machine`(연동 머신 id)이 있으면 링크 물음 `shell`로 그 머신에 넘긴다(`link::share`가 `answer`로 받는다).
// 그 머신도 자기 웹 상태판 설정에서 셸 기능을 켜 두어야 한다.
use std::sync::Arc;

use axum::extract::{Json, Path, Query, State};
use axum::routing::{get, post};
use axum::Router;
use serde::Deserialize;
use serde_json::{json, Value};

use super::routes::{activity, bridged, first_line, interrupt, Dash};
use super::WebDashState;
use crate::control::ControlContext;
use crate::httpapi::{fail, ok};
use crate::types::MACHINE_SHELL_ID;

type Ctx = State<Arc<Dash>>;

pub(super) fn routes() -> Router<Arc<Dash>> {
    Router::new().route("/shell", get(view)).route("/shell/:op", post(command))
}

#[derive(Deserialize, Default)]
struct MachineQuery {
    rev: Option<u64>,
    machine: Option<String>,
}

#[derive(Deserialize, Default)]
struct Body {
    #[serde(default)]
    text: String,
    #[serde(default)]
    command: String,
}

/// 연동 머신 id면 그 머신에 물음을 넘긴다. 이 머신이면 None.
async fn relay(ctx: &Dash, machine: Option<&str>, ask: Value) -> Option<Result<Value, String>> {
    let device = machine.filter(|m| !m.is_empty())?;
    let Some(remote) = ctx.dash.link_remote() else { return Some(Err("unknown-machine".into())) };
    Some(remote.request_with(device, "shell", ask, super::REMOTE_OP_TIMEOUT).await)
}

async fn view(State(ctx): Ctx, Query(q): Query<MachineQuery>) -> Json<Value> {
    if let Some(answer) = relay(&ctx, q.machine.as_deref(), json!({ "op": "state", "rev": q.rev })).await {
        return match answer {
            Ok(v) => ok(v),
            Err(e) => fail(e),
        };
    }
    ok(crate::shell_assist::snapshot(q.rev))
}

async fn command(State(ctx): Ctx, Path(op): Path<String>, Query(q): Query<MachineQuery>, body: Option<Json<Body>>) -> Json<Value> {
    let body = body.map(|Json(b)| b).unwrap_or_default();
    let ask = json!({ "op": op, "text": body.text, "command": body.command });
    let result = match relay(&ctx, q.machine.as_deref(), ask).await {
        Some(answer) => answer,
        None => local(&ctx, &op, body).await,
    };
    match result {
        Ok(v) => ok(v),
        Err(e) => fail(e),
    }
}

/// 이 머신 셸에 조작 하나. 기록(활동)은 이 머신 웹 상태판에 남긴다.
async fn local(ctx: &Dash, op: &str, body: Body) -> Result<Value, String> {
    match op {
        "state" => Ok(crate::shell_assist::snapshot(None)),
        "open" => {
            if ctx.ctl.manager.is_running(MACHINE_SHELL_ID) {
                return Ok(Value::Null);
            }
            bridged(ctx, json!({ "op": "machine-shell-open" })).await?;
            activity(ctx, "shell-open", None, None);
            Ok(Value::Null)
        }
        "close" => {
            if !ctx.ctl.manager.is_running(MACHINE_SHELL_ID) {
                return Err("not-running".into());
            }
            bridged(ctx, json!({ "op": "machine-shell-close" })).await?;
            activity(ctx, "shell-close", None, None);
            Ok(Value::Null)
        }
        "suggest" => crate::shell_assist::suggest(&body.text).await.map(|s| json!(s)),
        "run" => {
            crate::shell_assist::run(&body.command)?;
            activity(ctx, "shell-run", None, Some(&first_line(&body.command)));
            Ok(Value::Null)
        }
        "ctrl-c" => {
            interrupt(ctx, MACHINE_SHELL_ID, "ctrl-c")?;
            activity(ctx, "shell-ctrl-c", None, None);
            Ok(Value::Null)
        }
        _ => Err("unknown-op".into()),
    }
}

/// 호스트가 넘긴 물음(`shell`)에 이 머신 셸로 답한다. 이 머신 웹 상태판에서 셸 기능을 꺼 두었으면 거절한다.
pub(crate) async fn answer(ctl: Arc<ControlContext>, dash: Arc<WebDashState>, data: Value) -> Result<Value, String> {
    let op = data.get("op").and_then(Value::as_str).ok_or("bad-request")?.to_string();
    if op == "state" {
        return Ok(crate::shell_assist::snapshot(data.get("rev").and_then(Value::as_u64)));
    }
    if !dash.config().features.shell {
        return Err("web-dash-feature-off".into());
    }
    let body = Body {
        text: data.get("text").and_then(Value::as_str).unwrap_or_default().to_string(),
        command: data.get("command").and_then(Value::as_str).unwrap_or_default().to_string(),
    };
    local(&Dash { ctl, dash }, &op, body).await
}
