// src-tauri/src/webdash/board.rs
//
// 업무 보드 읽기·조작. 웹 상태판 `/api/tasks*` 라우트와 머신 연동 클라이언트의 `board-op`·`board-list`
// 물음 처리기(`link/board.rs`)가 같은 함수(`list`·`run`)를 쓴다 — 검증·상한·오류 코드가 같다. 쓰기는
// 렌더러가 주인이라 `bridge`로 넘긴다(보내기·자동 진행도 그 렌더러가 돈다).
//
// 라우트는 `?machine=<기기id>`가 붙으면 그 머신(머신 연동 호스트에 붙은 클라이언트)의 보드를 다룬다
// (`crate::link::board::list`·`op`): 끊긴 머신은 마지막 사본을 읽기 전용으로 보이고 조작은 거절한다.
// - `GET /api/tasks?allDone=1&machine=`: 보드(`{open, done, doneTotal, allDone, observerEnabled,
//   sessionCostEnabled, rev}`, 다른 머신이면 `machine`·`online`·`readOnly`·`syncedAt`·`agents`가 더 붙는다).
// - `POST /api/tasks?machine=`: 만들기. `POST /api/tasks/:id/{edit|delete|reorder|send|start|autorun|done|schedule}?machine=`.
//   `start`는 담당을 받아 플랜 루트면 자동 진행, 아니면 보내기다. 보드의 `ops`는 이 앱이 받는 조작 목록이다.
use std::collections::HashMap;
use std::sync::Arc;

use axum::extract::{Json, Path, Query, State};
use axum::routing::{get, post};
use axum::Router;
use serde::Deserialize;
use serde_json::{json, Value};

use super::routes::{activity, agent_names, bridged, first_line, parse_work_cli, profile, remote_of, with_rev, Dash};
use super::WebDashState;
use crate::chat_queue::check_limits;
use crate::control::ControlContext;
use crate::httpapi::{fail, ok};
use crate::types::{WorkAgent, WorkItem, WorkStatus};

/// 업무 본문 바이트 상한(수신함 `.md` 상한 64 KiB와 맞춤).
pub(crate) const TASK_BODY_MAX_BYTES: usize = 64 * 1024;
/// 끝난 업무는 기본으로 최근 것만 보인다(`?allDone=1`이면 전체).
pub(crate) const DONE_TASKS: usize = 20;

type Ctx = State<Arc<Dash>>;

// ── 공용 함수 ─────────────────────────────────────────────────────────

/// 이 머신 보드. `own_only`면 호스트에서 받은 업무(`received`)를 뺀다(호스트에 올리는 사본).
pub(crate) fn list(ctl: Arc<ControlContext>, dash: Arc<WebDashState>, all_done: bool, own_only: bool) -> Result<Value, String> {
    list_here(&Dash { ctl, dash }, all_done, own_only)
}

/// 보드 조작 하나(웹 라우트 몸과 같은 것에 `op` 태그를 붙인 모양). 결과는 렌더러 답 그대로.
#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "kebab-case")]
pub(crate) enum BoardOp {
    Create(NewTask),
    Edit(EditOp),
    Delete(IdOp),
    Reorder(ReorderOp),
    Send(SendOp),
    Autorun(AutoRunOp),
    Done(IdOp),
    Schedule(ScheduleOp),
    PlanImport(PlanImportOp),
    PlanExport(IdOp),
    /// 시작(담당은 지금 고른다): 플랜 루트면 자동 진행(진행자 = `agentId`), 아니면 업무 보내기. 머신 연동 호스트가 다른
    /// 머신 보드에서 시작할 때 쓴다(옛 앱은 이 조작을 몰라 `link-board-unsupported`).
    Start(SendOp),
}

/// `BoardOp`의 `op` 값들.
pub(crate) const BOARD_OPS: &[&str] = &["create", "edit", "delete", "reorder", "send", "autorun", "done", "schedule", "plan-import", "plan-export", "start"];

pub(crate) async fn run(ctl: Arc<ControlContext>, dash: Arc<WebDashState>, op: BoardOp) -> Result<Value, String> {
    run_here(&Dash { ctl, dash }, op).await
}

async fn run_here(ctx: &Dash, op: BoardOp) -> Result<Value, String> {
    match op {
        BoardOp::Create(t) => create(ctx, t).await,
        BoardOp::Edit(e) => edit(ctx, &e.id, e.patch).await,
        BoardOp::Delete(o) => task_op(ctx, "work-delete", &o.id).await,
        BoardOp::Reorder(r) => bridged(ctx, json!({ "op": "work-reorder", "itemId": r.id, "targetId": r.target_id, "after": r.after })).await,
        BoardOp::Send(s) => send(ctx, &s.id, s.restart, s.agent_id).await,
        BoardOp::Autorun(a) => autorun(ctx, &a.id, a.action.as_deref(), a.usage_guard, a.runner).await,
        BoardOp::Done(o) => task_op(ctx, "work-done", &o.id).await,
        BoardOp::Schedule(s) => schedule(ctx, &s.id, &s.action, s.rule, s.agent_id).await,
        BoardOp::PlanImport(p) => plan_import(ctx, p).await,
        BoardOp::PlanExport(o) => plan_export(ctx, &o.id),
        BoardOp::Start(s) => {
            if find_item(ctx, &s.id)?.plan {
                autorun(ctx, &s.id, Some("start"), None, s.agent_id).await
            } else {
                send(ctx, &s.id, s.restart, s.agent_id).await
            }
        }
    }
}

// ── 웹 라우트 ─────────────────────────────────────────────────────────

pub(super) fn routes() -> Router<Arc<Dash>> {
    Router::new()
        .route("/tasks", get(tasks).post(create_task))
        .route("/tasks/:id/edit", post(edit_task))
        .route("/tasks/:id/delete", post(delete_task))
        .route("/tasks/:id/reorder", post(reorder_task))
        .route("/tasks/:id/send", post(send_task))
        .route("/tasks/:id/start", post(start_task))
        .route("/tasks/:id/autorun", post(autorun_task))
        .route("/tasks/:id/done", post(done_task))
        .route("/tasks/:id/schedule", post(schedule_task))
        .route("/tasks/:id/plan-md", get(plan_md_task))
        .route("/tasks/plan-import", post(plan_import_task))
        .route("/tasks/plan-template", get(plan_template))
}

#[derive(Deserialize, Default)]
struct TasksQuery {
    /// `1`·`true`면 끝난 업무 전부.
    #[serde(rename = "allDone", default)]
    all_done: Option<String>,
    /// 다른 머신(기기 id)의 보드.
    #[serde(default)]
    machine: Option<String>,
}

impl TasksQuery {
    fn machine(&self) -> Option<&str> {
        self.machine.as_deref().map(str::trim).filter(|m| !m.is_empty())
    }
}

fn truthy(v: Option<&str>) -> bool {
    matches!(v, Some("1" | "true"))
}

fn reply(result: Result<Value, String>) -> Json<Value> {
    match result {
        Ok(v) => ok(v),
        Err(e) => fail(e),
    }
}

async fn tasks(State(ctx): Ctx, Query(q): Query<TasksQuery>) -> Json<Value> {
    let all_done = truthy(q.all_done.as_deref());
    reply(
        match q.machine() {
            Some(device) => match ctx.dash.link_remote() {
                Some(remote) => crate::link::board::list(&remote, device, all_done).await,
                None => Err(crate::link::board::ERR_UNKNOWN_DEVICE.into()),
            },
            None => list_here(&ctx, all_done, false),
        }
        .map(with_body_html),
    )
}

/// 웹 업무 상세의 읽기 보기용으로 본문을 Markdown으로 그려 거른 HTML(`bodyHtml`)을 행마다 붙인다(본문이 있을 때만).
/// 머신 사이 보드 사본·앱(`board_view`)에는 넣지 않고 웹 라우트에서만 붙인다.
pub(super) fn with_body_html(mut view: Value) -> Value {
    for key in ["open", "done"] {
        let Some(rows) = view.get_mut(key).and_then(Value::as_array_mut) else { continue };
        for row in rows {
            if let Some(html) = row["body"].as_str().filter(|b| !b.trim().is_empty()).map(super::markdown::render) {
                row["bodyHtml"] = json!(html);
            }
        }
    }
    view
}

/// 이 머신이면 바로 하고, 다른 머신이면 그 머신에 넘긴다.
async fn dispatch(ctx: &Dash, q: &TasksQuery, op: Value) -> Json<Value> {
    if let Some(device) = q.machine() {
        let Some(remote) = ctx.dash.link_remote() else {
            return fail(crate::link::board::ERR_UNKNOWN_DEVICE);
        };
        return reply(crate::link::board::op(&remote, device, op).await);
    }
    match serde_json::from_value::<BoardOp>(op) {
        Ok(op) => reply(run_here(ctx, op).await),
        Err(_) => fail("bad-request"),
    }
}

/// 몸(객체면) + `op`·`id`.
fn op_body(op: &str, id: Option<&str>, body: Option<Json<Value>>) -> Value {
    let mut v = match body {
        Some(Json(Value::Object(m))) => Value::Object(m),
        _ => json!({}),
    };
    v["op"] = json!(op);
    if let Some(id) = id {
        v["id"] = json!(id);
    }
    v
}

async fn create_task(State(ctx): Ctx, Query(q): Query<TasksQuery>, body: Option<Json<Value>>) -> Json<Value> {
    dispatch(&ctx, &q, op_body("create", None, body)).await
}

async fn edit_task(State(ctx): Ctx, Query(q): Query<TasksQuery>, Path(id): Path<String>, body: Option<Json<Value>>) -> Json<Value> {
    let patch = body.map(|Json(b)| b).unwrap_or(Value::Null);
    dispatch(&ctx, &q, json!({ "op": "edit", "id": id, "patch": patch })).await
}

async fn delete_task(State(ctx): Ctx, Query(q): Query<TasksQuery>, Path(id): Path<String>) -> Json<Value> {
    dispatch(&ctx, &q, op_body("delete", Some(&id), None)).await
}

async fn reorder_task(State(ctx): Ctx, Query(q): Query<TasksQuery>, Path(id): Path<String>, body: Option<Json<Value>>) -> Json<Value> {
    dispatch(&ctx, &q, op_body("reorder", Some(&id), body)).await
}

async fn send_task(State(ctx): Ctx, Query(q): Query<TasksQuery>, Path(id): Path<String>, body: Option<Json<Value>>) -> Json<Value> {
    dispatch(&ctx, &q, op_body("send", Some(&id), body)).await
}

/// 시작(`{agentId, restart}`): 플랜 루트면 자동 진행, 아니면 보내기.
async fn start_task(State(ctx): Ctx, Query(q): Query<TasksQuery>, Path(id): Path<String>, body: Option<Json<Value>>) -> Json<Value> {
    dispatch(&ctx, &q, op_body("start", Some(&id), body)).await
}

async fn autorun_task(State(ctx): Ctx, Query(q): Query<TasksQuery>, Path(id): Path<String>, body: Option<Json<Value>>) -> Json<Value> {
    dispatch(&ctx, &q, op_body("autorun", Some(&id), body)).await
}

/// 끝난 업무를 완료로 옮기고, 담당 캐릭터에 떠 있는 알림(완료 카드·배지)도 내린다.
async fn done_task(State(ctx): Ctx, Query(q): Query<TasksQuery>, Path(id): Path<String>) -> Json<Value> {
    dispatch(&ctx, &q, op_body("done", Some(&id), None)).await
}

async fn schedule_task(State(ctx): Ctx, Query(q): Query<TasksQuery>, Path(id): Path<String>, body: Option<Json<Value>>) -> Json<Value> {
    dispatch(&ctx, &q, op_body("schedule", Some(&id), body)).await
}

/// 플랜 마크다운(`{text, title}`).
async fn plan_md_task(State(ctx): Ctx, Query(q): Query<TasksQuery>, Path(id): Path<String>) -> Json<Value> {
    dispatch(&ctx, &q, op_body("plan-export", Some(&id), None)).await
}

/// 플랜 마크다운 가져오기(`{markdown, force, dryRun}`). 답은 `{ok, change, applied}` 또는 `{ok: false, issues}`.
async fn plan_import_task(State(ctx): Ctx, Query(q): Query<TasksQuery>, body: Option<Json<Value>>) -> Json<Value> {
    dispatch(&ctx, &q, op_body("plan-import", None, body)).await
}

#[derive(Deserialize, Default)]
struct TemplateQuery {
    #[serde(default)]
    lang: Option<String>,
}

/// 채워 쓸 플랜 템플릿(`{text}`). 머신과 상관없다.
async fn plan_template(Query(q): Query<TemplateQuery>) -> Json<Value> {
    let lang = crate::plan_md::template_lang(q.lang.as_deref().unwrap_or("en"));
    ok(json!({ "text": crate::plan_md::template(lang) }))
}

// ── 읽기 ─────────────────────────────────────────────────────────────

pub(super) fn list_here(ctx: &Dash, all_done: bool, own_only: bool) -> Result<Value, String> {
    let items = ctx.ctl.work_panels.load_work_items()?;
    let (observer_enabled, session_cost_enabled) = {
        let s = ctx.ctl.settings.read().unwrap();
        (s.observer_enabled, s.session_cost_enabled)
    };
    let names = agent_names(ctx);
    // 큐 트리거는 이 머신에만 있다(연동 동기화 없음). 못 읽으면 트리거 칸 없이 보인다.
    let triggers: HashMap<String, Value> = crate::queue_trigger::list(&ctx.ctl.app_data_dir)
        .unwrap_or_default()
        .iter()
        .map(|v| (v.trigger.root.clone(), trigger_summary(v)))
        .collect();
    let repos = crate::repo_registry::RepoStore::new(&ctx.ctl.app_data_dir).list().unwrap_or_default();
    let mut view = board_view(&items, &|id| names.get(id).cloned(), &triggers, &repos, all_done, own_only);
    view["observerEnabled"] = json!(observer_enabled);
    view["sessionCostEnabled"] = json!(session_cost_enabled);
    // 이 앱이 받는 보드 조작(머신 연동 호스트가 사본을 보고 새 조작을 옛 앱에 보내지 않는다).
    view["ops"] = json!(BOARD_OPS);
    Ok(with_rev(view))
}

/// 큐 트리거 상태 요약(웹 업무 탭 보기 전용). 본문·로그·만든 요청 목록은 싣지 않는다 — 켜기·편집·시험은 앱에서만 한다.
pub(super) fn trigger_summary(v: &crate::queue_trigger::TriggerView) -> Value {
    let last = v.last_run.as_ref().map(|r| {
        json!({
            "status": r.status,
            "startedAt": r.started_at,
            "endedAt": r.ended_at,
            "exit": r.exit,
            "created": r.created.len(),
            "seenSkipped": r.seen_skipped,
            "carried": r.carried,
            "invalid": r.invalid_count,
        })
    });
    json!({
        "schedule": v.trigger.schedule,
        "enabled": v.enabled,
        "offReason": v.off_reason,
        "queueEnabled": v.queue_enabled,
        "nextAt": v.next_at,
        "failures": v.failures,
        "maxFailures": v.max_failures,
        "running": v.running.is_some(),
        "lastRun": last,
    })
}

/// 업무 목록 → 보드 모양(열린 것은 최신(큰 order) 순, 끝난 것은 최근 고친 순으로 `DONE_TASKS`개까지).
/// `triggers`: 큐 루트 id → 트리거 요약(`trigger_summary`). 있으면 루트 행에 `queueTrigger`로 싣는다.
pub(crate) fn board_view(
    items: &[WorkItem],
    name_of: &dyn Fn(&str) -> Option<String>,
    triggers: &HashMap<String, Value>,
    repos: &[crate::repo_registry::RepoEntry],
    all_done: bool,
    own_only: bool,
) -> Value {
    let shown = |i: &&WorkItem| !own_only || i.received.is_none();
    let mut open: Vec<_> = items.iter().filter(shown).filter(|i| !is_done(i)).collect();
    open.sort_by(|a, b| {
        b.order
            .partial_cmp(&a.order)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| b.created_at.cmp(&a.created_at))
    });
    let mut done: Vec<_> = items.iter().filter(shown).filter(|i| is_done(i)).collect();
    done.sort_by_key(|i| std::cmp::Reverse(i.updated_at));
    let done_total = done.len();
    if !all_done {
        done.truncate(DONE_TASKS);
    }
    let row = |i: &WorkItem| {
        let mut row = json!({
            "id": i.id,
            "title": i.title,
            "body": i.body,
            "status": i.status,
            "order": i.order,
            "assigneeAgentId": i.assignee_agent_id,
            "assigneeName": i.assignee_agent_id.as_deref().and_then(name_of),
            "agent": i.agent,
            "cli": i.agent.as_ref().map(|a| a.cli.clone()),
            "plan": i.plan,
            "dependsOn": i.depends_on,
            "maxFollowUps": i.max_follow_ups,
            "permissionWaitMinutes": i.permission_wait_minutes,
            "autoRun": i.auto_run,
            "schedule": i.schedule,
            "scheduled": i.schedule.is_some(),
            "scheduledFrom": i.scheduled_from,
            "repo": i.repo,
            "repoRef": repo_ref(crate::repo_registry::inherited_repo(items, i), repos),
            "sessionIds": i.session_ids,
            "lastError": i.last_error,
            "createdAt": i.created_at,
            "updatedAt": i.updated_at,
        });
        // 작업 큐(웹은 보기만): 루트 상태·처리 중·실패·거절, 요청의 큐·요청한 쪽·시도 횟수. 큐가 아닌 업무 행은 그대로다.
        let queue = [
            ("queue", i.queue.clone()),
            ("queueRoot", i.queue_root.clone().map(Value::String)),
            ("requester", i.requester.clone()),
            ("attempt", i.attempt.map(Value::from)),
            ("retryOf", i.retry_of.clone().map(Value::String)),
        ];
        for (key, value) in queue {
            if let Some(value) = value {
                row[key] = value;
            }
        }
        if i.queue.is_some() {
            if let Some(trigger) = triggers.get(&i.id) {
                row["queueTrigger"] = trigger.clone();
            }
        }
        row
    };
    json!({
        "open": open.into_iter().map(row).collect::<Vec<_>>(),
        "done": done.into_iter().map(row).collect::<Vec<_>>(),
        "doneTotal": done_total,
        "allDone": all_done,
    })
}

/// 업무 저장소(자기 것 → 큐 루트 → 플랜 루트)를 캐릭터 `repo`와 같은 모양(`{key, name, kind}`)으로. 웹 업무 탭·저장소 탭이
/// 이 key로 묶는다. 모든 업무에 붙는다:
/// - 이 머신 등록부 항목이면 그 이름과 등록부 `id`(웹 `#repo-<id>` 링크), 폴더 메모가 있으면 `note`.
/// - 저장소를 정하지 않은 옛 업무와 저장소 없음(`{none:true}`)은 `kind: "none"`(홈에서 연다).
/// - 등록부에 없는 저장소는 key에서 지은 이름과 `missing: true`(이 머신에서는 시작하지 못한다).
pub(crate) fn repo_ref(repo: Option<&Value>, repos: &[crate::repo_registry::RepoEntry]) -> Value {
    let none = || json!({ "name": "", "key": "", "kind": "none" });
    let Some(repo) = repo else { return none() };
    let Some(key) = crate::repo_registry::repo_value_key(repo) else { return none() };
    if let Some(e) = crate::repo_registry::entry_of_repo(repos, repo) {
        return e.with_note(json!({ "id": e.id, "name": e.name, "key": e.key, "kind": entry_kind(e) }));
    }
    let kind = if key.starts_with("local:") || key.starts_with("folder:") { "local" } else { "remote" };
    let name = crate::repo_registry::repo_label(repos, Some(repo)).unwrap_or_default();
    let mut reference = json!({ "name": name, "key": key, "kind": kind, "missing": true });
    if let Some(id) = repo.get("repoId") {
        reference["id"] = id.clone();
    }
    reference
}

/// 등록부 항목의 웹 `kind`(git이 아닌 폴더도 원격 없는 저장소처럼 local로 보인다).
pub(crate) fn entry_kind(e: &crate::repo_registry::RepoEntry) -> &'static str {
    if e.kind == crate::repo_registry::RepoKind::Remote { "remote" } else { "local" }
}

fn is_done(item: &WorkItem) -> bool {
    item.status == WorkStatus::Done
}

// ── 검증 ─────────────────────────────────────────────────────────────

pub(crate) fn check_task_text(text: &str, max_bytes: usize) -> Result<(), &'static str> {
    if text.len() > max_bytes {
        return Err("too-large");
    }
    if text.bytes().any(|b| b < 0x20 && !matches!(b, b'\n' | b'\r' | b'\t')) {
        return Err("control-char");
    }
    Ok(())
}

fn validate_work_agent(agent: &WorkAgent) -> Result<(), &'static str> {
    if let Some(m) = agent.model.as_deref() {
        check_task_text(m, 256)?;
    }
    if let Some(e) = agent.effort.as_deref() {
        check_task_text(e, 64)?;
    }
    Ok(())
}

fn validate_auto_run_limits(max_follow_ups: Option<u32>, permission_wait_minutes: Option<u32>) -> Result<(), &'static str> {
    if let Some(n) = max_follow_ups {
        if n > 99 {
            return Err("bad-request");
        }
    }
    if let Some(m) = permission_wait_minutes {
        if !(1..=1440).contains(&m) {
            return Err("bad-request");
        }
    }
    Ok(())
}

/// 업무를 보낼 폴더(`~`는 홈): 앱 `startWork`와 같은 규칙(업무 → 큐 루트 → 플랜 루트 저장소, 없으면 홈). 등록부에 없는
/// 저장소면 None(폴더를 보지 않는다 — 앱이 보낼 때 거절한다).
fn work_cwd(ctx: &Dash, item: Option<&WorkItem>) -> Option<String> {
    let items = ctx.ctl.work_panels.load_work_items().unwrap_or_default();
    let repo = item.and_then(|i| crate::repo_registry::inherited_repo(&items, i));
    repo_cwd(ctx, repo, item.map(|i| crate::repo_registry::worktree_owner(&items, i)).unwrap_or(""))
}

/// 저장소 값(`{key}`·`{url}`·`{none:true}`, 없으면 홈)으로 열 폴더. 등록부에 없는 저장소면 None. `worktree_id`는 업무의
/// 워크트리 이름(`worktree_owner`), 비면 워크트리를 쓰지 않는다(업무 없이 저장소로 시작).
pub(super) fn repo_cwd(ctx: &Dash, repo: Option<&Value>, worktree_id: &str) -> Option<String> {
    let repos = crate::repo_registry::RepoStore::new(&ctx.ctl.app_data_dir).list().unwrap_or_default();
    let default_worktree = ctx.ctl.settings.read().unwrap().work_worktree_default;
    match crate::repo_registry::planned_work_dir(&repos, repo, worktree_id, default_worktree) {
        crate::repo_registry::WorkPlace::Home => Some("~".into()),
        crate::repo_registry::WorkPlace::Dir(dir) => Some(dir.to_string_lossy().into_owned()),
        crate::repo_registry::WorkPlace::Unknown => None,
    }
}

/// 보내기 전 점검(폴더가 다르면 재시작이 필요하다).
fn inspect_for(ctx: &Dash, agent_id: &str, item: Option<&WorkItem>) -> Result<crate::types::WorkSendTarget, String> {
    let want = work_cwd(ctx, item);
    ctx.ctl.work_send.inspect_at(&ctx.ctl.gate, agent_id, want.as_deref())
}

/// 시작 전 점검(웹은 앱 확인창을 띄우지 않는다): 사람 입력이 남았으면 거절, 재시작이 필요한데 웹에서 확인하지 않았으면
/// `restart-required`(웹이 경고를 보이고 다시 보낸다).
pub(super) fn check_start(target: &crate::types::WorkSendTarget, restart: bool) -> Result<(), String> {
    if target.has_uncommitted {
        return Err("human-input-pending".into());
    }
    if target.restart_required && !restart {
        return Err("restart-required".into());
    }
    Ok(())
}

/// 시작할 캐릭터: 웹이 고른 캐릭터, 없으면 앱 추천 1순위. 추천은 렌더러(`start-options`)에 묻는다.
pub(super) async fn starter(ctx: &Dash, picked: Option<String>, ask: Value) -> Result<String, String> {
    if let Some(id) = picked.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        return Ok(id);
    }
    let options = bridged(ctx, json!({ "op": "start-options", "itemId": ask.get("itemId"), "repoId": ask.get("repoId") })).await?;
    options
        .pointer("/recommended/agentId")
        .and_then(Value::as_str)
        .map(str::to_string)
        .ok_or_else(|| "work-send-agent-missing".to_string())
}

/// 웹 업무 편집기가 넘긴 저장소 값 검사: `{key}`(이 머신 등록부에 있어야 한다)·`{none:true}`, 하위 경로·브랜치·워크트리.
fn check_repo(ctx: &Dash, v: &Value) -> Result<Value, String> {
    let bad = || "bad-request".to_string();
    let obj = v.as_object().ok_or_else(bad)?;
    if obj.get("none").and_then(Value::as_bool) == Some(true) {
        return Ok(json!({ "none": true }));
    }
    let key = obj.get("key").and_then(Value::as_str).map(str::trim).filter(|k| !k.is_empty()).ok_or_else(bad)?;
    let repos = crate::repo_registry::RepoStore::new(&ctx.ctl.app_data_dir).list().unwrap_or_default();
    let mut out = serde_json::Map::new();
    out.insert("key".into(), json!(key));
    if let Some(id) = obj.get("repoId") {
        let id = id.as_str().map(str::trim).filter(|id| !id.is_empty()).ok_or_else(bad)?;
        out.insert("repoId".into(), json!(id));
    }
    for field in ["subpath", "branch"] {
        if let Some(text) = obj.get(field).and_then(Value::as_str).map(str::trim).filter(|t| !t.is_empty()) {
            check_task_text(text, 1024)?;
            if field == "subpath" && (text.starts_with('/') || text.split('/').any(|p| p == "..")) {
                return Err(bad());
            }
            out.insert(field.into(), json!(text));
        }
    }
    // true 워크트리, false 저장소에서 바로, 없으면 이 머신 기본값을 따른다.
    if let Some(worktree) = obj.get("worktree").and_then(Value::as_bool) {
        out.insert("worktree".into(), json!(worktree));
    }
    let repo = Value::Object(out);
    crate::repo_registry::entry_of_repo(&repos, &repo).ok_or("work-repo-missing")?;
    Ok(repo)
}

fn find_item(ctx: &Dash, id: &str) -> Result<WorkItem, String> {
    ctx.ctl
        .work_panels
        .load_work_items()
        .ok()
        .and_then(|items| items.into_iter().find(|i| i.id == id))
        .ok_or_else(|| "task-not-found".into())
}

fn label_of(item: &WorkItem) -> String {
    if item.title.trim().is_empty() { first_line(&item.body) } else { item.title.clone() }
}

// ── 쓰기 ─────────────────────────────────────────────────────────────

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NewTask {
    #[serde(default)]
    title: String,
    #[serde(default)]
    body: String,
    #[serde(default)]
    assignee_agent_id: Option<String>,
    #[serde(default)]
    cli: Option<String>,
    #[serde(default)]
    agent: Option<WorkAgent>,
    #[serde(default)]
    status: Option<WorkStatus>,
    #[serde(default)]
    depends_on: Option<Vec<String>>,
    #[serde(default)]
    plan: Option<bool>,
    #[serde(default)]
    max_follow_ups: Option<u32>,
    #[serde(default)]
    permission_wait_minutes: Option<u32>,
    #[serde(default)]
    send: bool,
    /// 터미널에 CLI가 돌고 있어 재시작해야 보낼 수 있을 때, 웹에서 "이전 세션이
    /// 끊긴다"는 경고를 보고 확인했다.
    #[serde(default)]
    restart: bool,
    /// 업무 저장소(`{key, subpath?, branch?, worktree?}`·`{none:true}`).
    #[serde(default)]
    repo: Option<Value>,
    /// `send`의 담당(시작 창에서 고른 캐릭터). 없으면 앱 추천 1순위.
    #[serde(default)]
    agent_id: Option<String>,
}

#[derive(Deserialize)]
pub(crate) struct IdOp {
    id: String,
}

#[derive(Deserialize)]
pub(crate) struct EditOp {
    id: String,
    /// 바꿀 필드만(`title`·`body`·`status`·`assigneeAgentId`·`agent`·`dependsOn`·`plan`·`maxFollowUps`·`permissionWaitMinutes`).
    #[serde(default)]
    patch: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ReorderOp {
    id: String,
    target_id: String,
    #[serde(default)]
    after: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SendOp {
    id: String,
    #[serde(default)]
    restart: bool,
    /// 시작 창에서 고른 담당. 없으면 앱 추천 1순위.
    #[serde(default)]
    agent_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AutoRunOp {
    id: String,
    /// start(기본)·pause·resume·end·usage-guard.
    #[serde(default)]
    action: Option<String>,
    #[serde(default)]
    usage_guard: Option<bool>,
    /// start: 진행자(시작 창에서 고른 캐릭터). 없으면 앱 추천 1순위.
    #[serde(default)]
    runner: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PlanImportOp {
    markdown: String,
    #[serde(default)]
    force: bool,
    #[serde(default)]
    dry_run: bool,
}

#[derive(Deserialize)]
pub(crate) struct ScheduleOp {
    id: String,
    /// set·enable·disable·remove.
    action: String,
    #[serde(default)]
    rule: Option<Value>,
    /// enable·set: 켤 때 담당(시작 창에서 고른 캐릭터). 없으면 앱 추천 1순위.
    #[serde(default, rename = "agentId")]
    agent_id: Option<String>,
}

/// 쓰기는 렌더러가 주인이라 맞추기·적용을 함께 넘긴다(앱·CLI와 같은 `plan_md` 규칙).
async fn plan_import(ctx: &Dash, p: PlanImportOp) -> Result<Value, String> {
    if p.markdown.trim().is_empty() {
        return Err("empty".into());
    }
    if p.markdown.len() > crate::plan_md::MAX_DOC_BYTES {
        return Err("too-large".into());
    }
    let v = bridged(ctx, json!({ "op": "work-plan-import", "markdown": p.markdown, "force": p.force, "dryRun": p.dry_run })).await?;
    if v.get("applied").and_then(Value::as_bool) == Some(true) {
        let title = v.pointer("/change/rootTitle").and_then(Value::as_str).unwrap_or("").to_string();
        activity(ctx, "work-plan-import", None, Some(&title));
    }
    Ok(v)
}

fn plan_export(ctx: &Dash, id: &str) -> Result<Value, String> {
    let items = ctx.ctl.work_panels.load_work_items()?;
    let repos = crate::repo_registry::RepoStore::new(&ctx.ctl.app_data_dir).list().unwrap_or_default();
    let text = crate::plan_md::export(id, &items, &repos).map_err(|i| match i.code.as_str() {
        "not-found" => "task-not-found".to_string(),
        code => format!("plan-{code}"),
    })?;
    let title = items.iter().find(|i| i.id == id).map(label_of).unwrap_or_default();
    Ok(json!({ "text": text, "title": title }))
}

async fn create(ctx: &Dash, t: NewTask) -> Result<Value, String> {
    let title = t.title.trim();
    if title.is_empty() && t.body.trim().is_empty() {
        return Err("empty".into());
    }
    check_limits(title)?;
    check_task_text(&t.body, TASK_BODY_MAX_BYTES)?;
    validate_auto_run_limits(t.max_follow_ups, t.permission_wait_minutes)?;
    let assignee = t.assignee_agent_id.filter(|s| !s.trim().is_empty());
    if let Some(id) = &assignee {
        if profile(ctx, id).is_none() {
            return Err("unknown-agent".into());
        }
    }
    let agent = match (t.agent, t.cli.as_deref().filter(|c| !c.is_empty())) {
        (Some(a), _) => {
            validate_work_agent(&a)?;
            Some(a)
        }
        (None, Some(c)) => Some(WorkAgent { cli: parse_work_cli(c).ok_or("unknown-cli")?, model: None, effort: None }),
        (None, None) => None,
    };
    let repo = t.repo.as_ref().filter(|v| !v.is_null()).map(|v| check_repo(ctx, v)).transpose()?;
    // 보내기가 터미널 재시작을 부르면(CLI가 돌고 있음) 웹에서 확인을 받은 뒤에만 한다.
    // 앱 확인창은 띄우지 않는다 — 폰에서 보낸 일이 책상 앞 확인을 기다리며 멈추지 않게.
    // 담당은 시작할 때 정한다: 고른 캐릭터 → 옛 웹이 보낸 담당 → 그 저장소 기준 추천.
    let starter = if t.send {
        let picked = t.agent_id.clone().or_else(|| assignee.clone());
        let repo_id = repo.as_ref().and_then(|r| {
            let repos = crate::repo_registry::RepoStore::new(&ctx.ctl.app_data_dir).list().unwrap_or_default();
            crate::repo_registry::entry_of_repo(&repos, r).map(|e| e.id.clone())
        });
        Some(starter(ctx, picked, json!({ "repoId": repo_id })).await?)
    } else {
        None
    };
    if let Some(id) = starter.as_deref() {
        if remote_of(ctx, id).is_none() {
            if profile(ctx, id).is_none() {
                return Err("unknown-agent".into());
            }
            let want = repo_cwd(ctx, repo.as_ref(), "");
            check_start(&ctx.ctl.work_send.inspect_at(&ctx.ctl.gate, id, want.as_deref())?, t.restart)?;
        }
    }
    let send = starter.is_some();
    let payload = json!({
        "op": "work-create",
        "title": title,
        "body": t.body,
        "assigneeAgentId": assignee,
        "agent": agent,
        "status": t.status,
        "dependsOn": t.depends_on,
        "plan": t.plan,
        "maxFollowUps": t.max_follow_ups,
        "permissionWaitMinutes": t.permission_wait_minutes,
        "send": send,
        "agentId": starter,
        "repo": repo,
        "restartConfirmed": send && t.restart,
    });
    let label = if title.is_empty() { first_line(&t.body) } else { title.to_string() };
    let v = bridged(ctx, payload).await?;
    activity(ctx, if send { "work-create-send" } else { "work-create" }, starter.as_deref().or(assignee.as_deref()), Some(&label));
    Ok(v)
}

async fn edit(ctx: &Dash, id: &str, body: Value) -> Result<Value, String> {
    let Some(obj) = body.as_object() else {
        return Err("bad-request".into());
    };
    let item = find_item(ctx, id)?;
    let bad = || "bad-request".to_string();
    let mut patch = serde_json::Map::new();
    for (k, v) in obj {
        match k.as_str() {
            "title" => {
                let s = v.as_str().ok_or_else(bad)?;
                check_limits(s.trim())?;
                patch.insert(k.clone(), json!(s.trim()));
            }
            "body" => {
                let s = v.as_str().ok_or_else(bad)?;
                check_task_text(s, TASK_BODY_MAX_BYTES)?;
                patch.insert(k.clone(), json!(s));
            }
            "status" => {
                let st = serde_json::from_value::<WorkStatus>(v.clone()).map_err(|_| bad())?;
                patch.insert(k.clone(), json!(st));
            }
            "assigneeAgentId" => {
                if v.is_null() || v.as_str().is_some_and(|s| s.trim().is_empty()) {
                    patch.insert(k.clone(), Value::Null);
                } else if let Some(s) = v.as_str() {
                    if profile(ctx, s).is_none() {
                        return Err("unknown-agent".into());
                    }
                    patch.insert(k.clone(), json!(s));
                } else {
                    return Err(bad());
                }
            }
            "agent" => {
                if v.is_null() {
                    patch.insert(k.clone(), Value::Null);
                } else {
                    let a = serde_json::from_value::<WorkAgent>(v.clone()).map_err(|_| "unknown-cli".to_string())?;
                    validate_work_agent(&a)?;
                    patch.insert(k.clone(), json!(a));
                }
            }
            "dependsOn" => {
                if v.is_null() {
                    patch.insert(k.clone(), Value::Null);
                } else {
                    let deps = serde_json::from_value::<Vec<String>>(v.clone()).map_err(|_| bad())?;
                    patch.insert(k.clone(), json!(deps));
                }
            }
            "plan" => {
                patch.insert(k.clone(), json!(v.as_bool().ok_or_else(bad)?));
            }
            "repo" => {
                patch.insert(k.clone(), check_repo(ctx, v)?);
            }
            "maxFollowUps" => {
                if v.is_null() {
                    patch.insert(k.clone(), Value::Null);
                } else {
                    let n = v.as_u64().and_then(|n| u32::try_from(n).ok()).ok_or_else(bad)?;
                    validate_auto_run_limits(Some(n), None)?;
                    patch.insert(k.clone(), json!(n));
                }
            }
            "permissionWaitMinutes" => {
                if v.is_null() {
                    patch.insert(k.clone(), Value::Null);
                } else {
                    let m = v.as_u64().and_then(|m| u32::try_from(m).ok()).ok_or_else(bad)?;
                    validate_auto_run_limits(None, Some(m))?;
                    patch.insert(k.clone(), json!(m));
                }
            }
            _ => return Err(bad()),
        }
    }
    let next_title = patch.get("title").and_then(|v| v.as_str()).unwrap_or(&item.title);
    let next_body = patch.get("body").and_then(|v| v.as_str()).unwrap_or(&item.body);
    if next_title.trim().is_empty() && next_body.trim().is_empty() {
        return Err("empty".into());
    }
    let next_assignee = match patch.get("assigneeAgentId") {
        Some(Value::Null) => None,
        Some(Value::String(s)) => Some(s.as_str()),
        _ => item.assignee_agent_id.as_deref(),
    };
    let label = if next_title.trim().is_empty() { first_line(next_body) } else { next_title.to_string() };
    let v = bridged(ctx, json!({ "op": "work-edit", "itemId": id, "patch": patch })).await?;
    activity(ctx, "work-edit", next_assignee, Some(&label));
    Ok(v)
}

async fn send(ctx: &Dash, id: &str, restart: bool, agent_id: Option<String>) -> Result<Value, String> {
    let item = find_item(ctx, id)?;
    // 담당은 시작할 때 정한다: 시작 창에서 고른 캐릭터, 없으면 추천 1순위(앱 `defaultStartAgent`와 같은 규칙).
    let assignee = starter(ctx, agent_id, json!({ "itemId": id })).await?;
    let label = label_of(&item);
    // 다른 머신 캐릭터에게 맡긴 업무는 앱이 그 머신에 넘긴다(그 머신 세션은 그 머신이 연다).
    if remote_of(ctx, &assignee).is_some() {
        let v = bridged(ctx, json!({ "op": "work-send", "itemId": id, "agentId": assignee, "restartConfirmed": true })).await?;
        activity(ctx, "work-send", None, Some(&label));
        return Ok(v);
    }
    if profile(ctx, &assignee).is_none() {
        return Err("work-send-agent-missing".into());
    }
    check_start(&inspect_for(ctx, &assignee, Some(&item))?, restart)?;
    let v = bridged(ctx, json!({ "op": "work-send", "itemId": id, "agentId": assignee, "restartConfirmed": restart })).await?;
    activity(ctx, "work-send", Some(&assignee), Some(&label));
    Ok(v)
}

async fn autorun(ctx: &Dash, id: &str, action: Option<&str>, usage_guard: Option<bool>, runner: Option<String>) -> Result<Value, String> {
    let op = match action.unwrap_or("start") {
        "start" => "autorun-start",
        "pause" => "autorun-pause",
        "resume" => "autorun-resume",
        "end" => "autorun-end",
        "usage-guard" => "autorun-usage-guard",
        _ => return Err("bad-request".into()),
    };
    let item = find_item(ctx, id)?;
    let runner = runner.map(|r| r.trim().to_string()).filter(|r| !r.is_empty());
    if let Some(r) = runner.as_deref() {
        if remote_of(ctx, r).is_none() && profile(ctx, r).is_none() {
            return Err("unknown-agent".into());
        }
    }
    let mut payload = json!({ "op": op, "itemId": id, "usageGuard": usage_guard });
    if op == "autorun-start" {
        payload["runner"] = json!(runner);
    }
    let v = bridged(ctx, payload).await?;
    if op != "autorun-usage-guard" {
        let who = runner.as_deref().or(item.auto_run.as_ref().and_then(|r| r["runner"].as_str())).or(item.assignee_agent_id.as_deref());
        activity(ctx, op, who, Some(&label_of(&item)));
    }
    Ok(v)
}

async fn schedule(ctx: &Dash, id: &str, action: &str, rule: Option<Value>, agent_id: Option<String>) -> Result<Value, String> {
    if !matches!(action, "set" | "enable" | "disable" | "remove") {
        return Err("bad-request".into());
    }
    if action == "set" && rule.is_none() {
        return Err("bad-request".into());
    }
    let item = find_item(ctx, id)?;
    let agent_id = agent_id.map(|a| a.trim().to_string()).filter(|a| !a.is_empty());
    if let Some(a) = agent_id.as_deref() {
        if profile(ctx, a).is_none() {
            return Err("unknown-agent".into());
        }
    }
    let v = bridged(ctx, json!({ "op": "work-schedule", "itemId": id, "action": action, "rule": rule, "agentId": agent_id })).await?;
    activity(ctx, "work-schedule", agent_id.as_deref().or(item.assignee_agent_id.as_deref()), Some(&label_of(&item)));
    Ok(v)
}

async fn task_op(ctx: &Dash, op: &str, id: &str) -> Result<Value, String> {
    let item = find_item(ctx, id)?;
    let v = bridged(ctx, json!({ "op": op, "itemId": id })).await?;
    activity(ctx, op, item.assignee_agent_id.as_deref(), Some(&label_of(&item)));
    Ok(v)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn task_validation_guards_cli_text_and_auto_run_limits() {
        use crate::types::WorkCli;
        for cli in ["claude", "codex", "agy", "kilo", "pi"] {
            assert!(parse_work_cli(cli).is_some(), "{cli}");
        }
        assert!(parse_work_cli("opencode").is_none());
        assert!(check_task_text("정상 본문\n\t줄바꿈", TASK_BODY_MAX_BYTES).is_ok());
        assert_eq!(check_task_text("bad\x07bell", TASK_BODY_MAX_BYTES), Err("control-char"));
        assert_eq!(check_task_text(&"a".repeat(TASK_BODY_MAX_BYTES + 1), TASK_BODY_MAX_BYTES), Err("too-large"));
        assert!(validate_auto_run_limits(Some(0), Some(1)).is_ok());
        assert!(validate_auto_run_limits(Some(99), Some(1440)).is_ok());
        assert_eq!(validate_auto_run_limits(Some(100), None), Err("bad-request"));
        assert_eq!(validate_auto_run_limits(None, Some(0)), Err("bad-request"));
        assert_eq!(validate_auto_run_limits(None, Some(1441)), Err("bad-request"));
        assert!(validate_work_agent(&WorkAgent { cli: WorkCli::Claude, model: Some("opus".into()), effort: Some("high".into()) }).is_ok());
        assert_eq!(validate_work_agent(&WorkAgent { cli: WorkCli::Claude, model: Some("\x00".into()), effort: None }), Err("control-char"));
    }

    #[test]
    fn board_ops_parse_from_route_bodies() {
        let parse = |v: Value| serde_json::from_value::<BoardOp>(v);
        assert!(matches!(parse(json!({ "op": "create", "title": "t", "send": true })), Ok(BoardOp::Create(t)) if t.send && t.title == "t"));
        assert!(matches!(parse(json!({ "op": "edit", "id": "t-1", "patch": { "title": "x" } })), Ok(BoardOp::Edit(e)) if e.id == "t-1" && e.patch["title"] == "x"));
        assert!(matches!(parse(json!({ "op": "reorder", "id": "t-1", "targetId": "t-2", "after": true })), Ok(BoardOp::Reorder(r)) if r.target_id == "t-2" && r.after));
        assert!(matches!(parse(json!({ "op": "send", "id": "t-1" })), Ok(BoardOp::Send(s)) if !s.restart));
        assert!(matches!(parse(json!({ "op": "autorun", "id": "t-1", "action": "pause", "usageGuard": true })), Ok(BoardOp::Autorun(a)) if a.usage_guard == Some(true)));
        assert!(matches!(parse(json!({ "op": "schedule", "id": "t-1", "action": "set", "rule": {} })), Ok(BoardOp::Schedule(_))));
        assert!(matches!(parse(json!({ "op": "done", "id": "t-1" })), Ok(BoardOp::Done(_))));
        assert!(matches!(parse(json!({ "op": "delete", "id": "t-1" })), Ok(BoardOp::Delete(_))));
        assert!(parse(json!({ "op": "reorder", "id": "t-1" })).is_err(), "대상이 없으면 거절");
        assert!(parse(json!({ "op": "nuke", "id": "t-1" })).is_err());
        assert!(parse(json!({ "op": "delete" })).is_err());
        assert!(matches!(parse(json!({ "op": "plan-import", "markdown": "# P", "dryRun": true })), Ok(BoardOp::PlanImport(p)) if p.dry_run && !p.force));
        assert!(matches!(parse(json!({ "op": "plan-export", "id": "t-1" })), Ok(BoardOp::PlanExport(_))));
        assert!(matches!(parse(json!({ "op": "start", "id": "t-1", "agentId": "a1", "restart": true })), Ok(BoardOp::Start(s)) if s.restart && s.agent_id.as_deref() == Some("a1")));
        assert_eq!(BOARD_OPS.len(), 11);
        for op in BOARD_OPS {
            // 모든 이름이 enum에 있다(몸이 모자라 실패하는 것과 모르는 이름을 가른다).
            let err = parse(json!({ "op": op })).err().map(|e| e.to_string()).unwrap_or_default();
            assert!(!err.contains("unknown variant"), "{op}: {err}");
        }
        assert!(truthy(Some("1")) && truthy(Some("true")) && !truthy(Some("0")) && !truthy(None));
    }

    #[test]
    fn board_view_orders_rows_and_can_leave_out_received_tasks() {
        let item = |id: &str, status: &str, order: f64, updated: u64, received: bool| -> WorkItem {
            serde_json::from_value(json!({
                "id": id, "title": id, "body": "", "status": status, "order": order, "sessionIds": [],
                "createdAt": 1, "updatedAt": updated, "assigneeAgentId": "a1",
                "received": if received { json!({ "hostName": "H", "cwd": "/x", "receivedAt": 1 }) } else { Value::Null },
            }))
            .unwrap()
        };
        let mut items = vec![item("t-b", "todo", 2.0, 1, false), item("t-a", "review", 1.0, 1, false), item("t-r", "todo", 0.0, 1, true)];
        for n in 0..DONE_TASKS + 3 {
            items.push(item(&format!("t-d{n}"), "done", 0.0, n as u64, false));
        }
        let names = |id: &str| (id == "a1").then(|| "Ada".to_string());
        let all = board_view(&items, &names, &HashMap::new(), &[], false, false);
        let ids = |v: &Value, k: &str| v[k].as_array().unwrap().iter().map(|r| r["id"].as_str().unwrap().to_string()).collect::<Vec<_>>();
        assert_eq!(ids(&all, "open"), ["t-b", "t-a", "t-r"]);
        assert_eq!(all["open"][0]["assigneeName"], json!("Ada"));
        assert_eq!(all["done"].as_array().unwrap().len(), DONE_TASKS);
        assert_eq!(all["done"][0]["id"], json!(format!("t-d{}", DONE_TASKS + 2)), "최근 고친 것부터");
        assert_eq!(all["doneTotal"], json!(DONE_TASKS + 3));
        let own = board_view(&items, &names, &HashMap::new(), &[], true, true);
        assert_eq!(ids(&own, "open"), ["t-b", "t-a"], "호스트에서 받은 업무는 뺀다");
        assert_eq!(own["done"].as_array().unwrap().len(), DONE_TASKS + 3);
        assert_eq!(own["allDone"], json!(true));
        assert_eq!(all["open"][0]["repoRef"]["kind"], json!("none"), "저장소를 정하지 않은 업무도 repoRef(홈)");
    }

    #[test]
    fn board_view_carries_work_queue_fields_only_when_set() {
        let items: Vec<WorkItem> = serde_json::from_value(json!([
            { "id": "q-root", "title": "Docs", "body": "", "status": "todo", "order": 0, "sessionIds": [], "createdAt": 1, "updatedAt": 1,
              "queue": { "enabled": true, "current": { "taskId": "q-1", "agentId": "a1", "startedAt": 5, "sentAt": 5 } } },
            { "id": "q-1", "title": "Req", "body": "", "status": "review", "order": 1, "sessionIds": [], "createdAt": 2, "updatedAt": 2,
              "queueRoot": "q-root", "requester": { "kind": "agent", "agentId": "a2", "label": "Bo@pc" }, "attempt": 2, "retryOf": "q-0" },
            { "id": "t-plain", "title": "Plain", "body": "", "status": "todo", "order": 2, "sessionIds": [], "createdAt": 3, "updatedAt": 3 },
        ]))
        .unwrap();
        let triggers = HashMap::from([("q-root".to_string(), json!({ "enabled": true })), ("t-plain".to_string(), json!({ "enabled": true }))]);
        let view = board_view(&items, &|_| None, &triggers, &[], false, false);
        let row = |id: &str| view["open"].as_array().unwrap().iter().find(|r| r["id"] == id).unwrap().clone();
        assert_eq!(row("q-root")["queue"]["current"]["taskId"], json!("q-1"));
        let req = row("q-1");
        assert_eq!((req["queueRoot"].clone(), req["attempt"].clone(), req["retryOf"].clone()), (json!("q-root"), json!(2), json!("q-0")));
        assert_eq!(req["requester"]["label"], json!("Bo@pc"));
        let plain = row("t-plain");
        assert!(["queue", "queueRoot", "requester", "attempt", "retryOf", "queueTrigger"].iter().all(|k| plain.get(*k).is_none()), "큐가 아닌 행은 그대로");
        assert_eq!(row("q-root")["queueTrigger"]["enabled"], json!(true), "큐 루트에만 트리거 요약");
        assert!(row("q-1").get("queueTrigger").is_none());
    }

    /// 앱 업무 패널 원격 보드와 gui 하네스가 쓰는 `link_board_list` 응답 픽스처: 행은 `board_view`가 내는 모양
    /// 그대로이고, 머리 필드는 클라이언트 사본(`observerEnabled`·`sessionCostEnabled`·`rev`) + 호스트가 붙인 것이다.
    #[test]
    fn web_rows_get_rendered_body_html_only_when_there_is_a_body() {
        let view = with_body_html(json!({ "open": [{ "id": "a", "body": "**굵게**\n\n<script>x</script>" }, { "id": "b", "body": "  " }], "done": [] }));
        let html = view["open"][0]["bodyHtml"].as_str().unwrap();
        assert!(html.contains("<strong>굵게</strong>"), "{html}");
        assert!(!html.contains("<script>"), "{html}");
        assert!(view["open"][1].get("bodyHtml").is_none());
    }

    #[test]
    fn link_board_fixture_matches_board_view_rows() {
        let fixture: Value = serde_json::from_str(include_str!("../../../src/shared/contract-fixtures/link-board.json")).unwrap();
        let rows: Vec<Value> = ["open", "done"].iter().flat_map(|k| fixture[*k].as_array().unwrap().clone()).collect();
        let items: Vec<WorkItem> = rows.iter().map(|r| serde_json::from_value(r.clone()).unwrap()).collect();
        let names: std::collections::HashMap<String, String> = fixture["agents"]
            .as_array()
            .unwrap()
            .iter()
            .map(|a| (a["id"].as_str().unwrap().to_string(), a["name"].as_str().unwrap().to_string()))
            .collect();
        let view = board_view(&items, &|id| names.get(id).cloned(), &HashMap::new(), &[], false, true);
        for k in ["open", "done", "doneTotal", "allDone"] {
            assert_eq!(view[k], fixture[k], "{k}");
        }
        let mut keys: Vec<&str> = fixture.as_object().unwrap().keys().map(String::as_str).collect();
        keys.sort_unstable();
        assert_eq!(
            keys,
            ["agents", "allDone", "done", "doneTotal", "machine", "observerEnabled", "online", "open", "ops", "readOnly", "rev", "sessionCostEnabled", "syncedAt"]
        );
        for a in fixture["agents"].as_array().unwrap() {
            assert_eq!(a["remoteId"], json!(format!("{}:{}", fixture["machine"]["id"].as_str().unwrap(), a["id"].as_str().unwrap())));
        }
    }

    #[test]
    fn task_repo_becomes_the_same_key_as_character_repos() {
        let r = repo_ref(Some(&json!({ "url": "git@github.com:Acme/App.git", "branch": "x" })), &[]);
        let key = crate::link::repos::normalize_remote("https://github.com/Acme/App").unwrap();
        assert_eq!(r["key"], json!(key));
        assert_eq!(r["name"], json!(crate::link::repos::remote_name(&key)));
        assert_eq!(r["kind"], json!("remote"));
        assert_eq!(repo_ref(Some(&json!({ "url": "" })), &[])["kind"], json!("none"));
        assert_eq!(repo_ref(None, &[])["kind"], json!("none"));
        assert_eq!(r["missing"], json!(true), "이 머신 등록부에 없는 저장소");
        assert_eq!(repo_ref(Some(&json!({ "none": true })), &[])["kind"], json!("none"));
        assert_eq!(repo_ref(Some(&json!({ "key": "github.com/Acme/App" })), &[])["key"], json!("github.com/Acme/App"));
        let registry = vec![crate::repo_registry::RepoEntry {
            id: "r-1".into(), key: "local:m:/w/app".into(), name: "앱".into(), path: "/w/app".into(), remote_url: None,
            kind: crate::repo_registry::RepoKind::Local, order: 0.0, last_used_at: None, worktree: None, alternate: false, note: None,
        }];
        let local = repo_ref(Some(&json!({ "key": "local:m:/w/app" })), &registry);
        assert_eq!((local["name"].clone(), local["kind"].clone(), local["id"].clone()), (json!("앱"), json!("local"), json!("r-1")));
        assert!(local.get("missing").is_none());
        let gone = repo_ref(Some(&json!({ "key": "local:m:/gone" })), &registry);
        assert_eq!((gone["name"].clone(), gone["kind"].clone(), gone["missing"].clone()), (json!("gone"), json!("local"), json!(true)));
    }
}
