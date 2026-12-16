// src-tauri/src/webdash/repo_routes.rs
//
// 웹 상태판 저장소 탭(`web/repos.js`)과 시작 창(`web/start.js`). 저장소는 이 머신 등록부(`crate::repo_registry`)
// 항목이고, 층 순서(`order`)는 사람이 정한다. 다른 머신 저장소는 머신 연동 단계에서 붙는다(지금은 `?machine=`을 거절).
// - `GET /api/repos?rev=`: 목록 요약 — 상태(답 대기·작업 중·안 읽음·쉼), 일하는 캐릭터, 업무 수, 브랜치. `home`은
//   저장소 없음 묶음. `rev`가 같으면 `{same:true}`만.
// - `GET /api/repos/events`: 이벤트 스트림. 목록 요약이 바뀔 때마다 `repo-summary` 이벤트(몸은 `GET /api/repos`와 같다).
// - `GET /api/repos/:id?machine=`: 상세 — 일하는 중 세션, 업무 행(보드와 같은 모양), 메모 목차, 스크립트·트리거,
//   최근 세션, git 상태·최근 커밋. `:id`가 `home`이면 저장소 없음 묶음(업무·일하는 캐릭터만).
// - `POST /api/repos/:id/note {note}`: 폴더 메모를 고친다(비면 지움). 글을 넣으므로 전체 등급.
// - `POST /api/repos/:id/start {agentId?, text?, keepAsTask?, worktree?, restart?}`: 저장소로 시작(앱 `startRepoSession`). agentId가
//   없으면 앱 추천 규칙. 첫 지시가 있으면 워크트리 기본값을 따른다. 다른 폴더에 CLI가 떠 있으면 `restart-required`(웹이 확인 후 restart로 다시), 사람 입력이 남았으면 거절.
// - `GET /api/start-options?item=|repo=`: 시작 창 후보·추천·같은 저장소 동시 작업·재시작 여부(앱 시작 창과 같은 규칙).
// - `GET /api/repos/:id/scripts?rev=`, `POST /api/repos/:id/scripts/{run|stop|explain}`: 저장소 스크립트(캐릭터 화면에서 옮겨 옴).
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use axum::extract::{Json, Path, Query, State};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::routing::{get, post};
use axum::Router;
use serde::Deserialize;
use serde_json::{json, Value};

use super::board::{check_start, entry_kind, repo_cwd, starter};
use super::routes::{activity, bridged, profile, remote_of, with_rev, Dash};
use crate::control::turns::TurnPhase;
use crate::httpapi::{fail, ok, session_state_str};
use crate::repo_registry::{entry_for_dir, entry_of_repo, inherited_repo, repo_value_key, RepoEntry, RepoStore};
use crate::types::{WorkItem, WorkStatus};

type Ctx = State<Arc<Dash>>;

/// 저장소 없음 묶음의 id.
pub(crate) const HOME_ID: &str = "home";
/// 이벤트 스트림이 요약을 다시 보는 간격.
const EVENT_INTERVAL: Duration = Duration::from_secs(2);
/// 목록 요약의 git 브랜치 조회를 다시 하기 전 간격(2초 폴링마다 git을 띄우지 않는다).
const BRANCH_TTL: Duration = Duration::from_secs(15);
/// 상세에서 센 바뀐 파일 수를 목록이 빌려 쓰는 기간(목록은 `git status`를 부르지 않는다).
const DIRTY_TTL: Duration = Duration::from_secs(300);
/// 상세의 변경 파일·최근 커밋·최근 세션 개수.
const DETAIL_CHANGES: usize = 200;
const DETAIL_COMMITS: usize = 10;
const DETAIL_SESSIONS: usize = 10;
/// 시작 첫 지시 상한(업무 본문과 같다).
const START_TEXT_MAX: usize = super::board::TASK_BODY_MAX_BYTES;

pub(super) fn routes() -> Router<Arc<Dash>> {
    Router::new()
        .route("/repos", get(list))
        .route("/repos/events", get(events))
        .route("/repos/order", post(order))
        .route("/repos/:id", get(detail))
        .route("/repos/:id/start", post(start))
        .route("/repos/:id/note", post(note))
        .route("/repos/:id/scripts", get(scripts_view))
        .route("/repos/:id/scripts/:op", post(scripts_op))
        .route("/start-options", get(start_options))
}

// ── 요약(순수) ───────────────────────────────────────────────────────

/// 지금 세션을 띄운 캐릭터 하나.
#[derive(Debug, Clone)]
pub(crate) struct Live {
    pub agent_id: String,
    pub name: String,
    /// 세션 저장소 key(등록부·git). 홈에서 뜬 세션은 None.
    pub repo_key: Option<String>,
    pub repo_id: Option<String>,
    /// `human`(답 대기) | `working` | `idle`.
    pub phase: &'static str,
}

/// 업무의 체크아웃 id(자기 것 → 큐 루트 → 플랜 루트). 모르는 저장소는 주소로 구분한다.
fn item_checkout(repos: &[RepoEntry], items: &[WorkItem], item: &WorkItem) -> Option<String> {
    let repo = inherited_repo(items, item)?;
    entry_of_repo(repos, repo).map(|e| e.id.clone())
        .or_else(|| repo_value_key(repo))
}

#[derive(Default)]
struct Counts {
    todo: usize,
    in_progress: usize,
    review: usize,
    queue: usize,
    last: Option<(String, u64)>,
}

/// 상태 점 순위: 답 대기 → 작업 중 → 안 읽음(검토할 업무) → 쉼. 웹 목록·타워 불빛이 같은 순서를 쓴다.
fn state_of(workers: &[&Live], c: &Counts) -> &'static str {
    if workers.iter().any(|w| w.phase == "human") {
        "human"
    } else if workers.iter().any(|w| w.phase == "working") {
        "working"
    } else if c.review > 0 {
        "unread"
    } else {
        "idle"
    }
}

/// 저장소 key → 업무 수·마지막 담당.
fn count_items(repos: &[RepoEntry], items: &[WorkItem]) -> HashMap<Option<String>, Counts> {
    let mut out: HashMap<Option<String>, Counts> = HashMap::new();
    for item in items {
        let key = item_checkout(repos, items, item);
        let c = out.entry(key).or_default();
        if let Some(agent) = item.assignee_agent_id.as_ref().or(item.last_assignee_agent_id.as_ref()).filter(|_| !item.session_ids.is_empty()) {
            if c.last.as_ref().map_or(true, |(_, at)| item.updated_at > *at) {
                c.last = Some((agent.clone(), item.updated_at));
            }
        }
        if item.status == WorkStatus::Done || item.plan || item.queue.is_some() || item.schedule.is_some() {
            continue;
        }
        if item.queue_root.is_some() {
            c.queue += 1;
            continue;
        }
        match item.status {
            WorkStatus::Todo => c.todo += 1,
            WorkStatus::InProgress => c.in_progress += 1,
            WorkStatus::Review => c.review += 1,
            WorkStatus::Done => {}
        }
    }
    out
}

fn worker_json(w: &Live) -> Value {
    json!({ "agentId": w.agent_id, "name": w.name, "phase": w.phase })
}

fn counts_json(c: &Counts) -> Value {
    json!({ "todo": c.todo, "inProgress": c.in_progress, "review": c.review, "queue": c.queue, "open": c.todo + c.in_progress + c.review + c.queue })
}

fn last_json(c: &Counts, names: &HashMap<String, String>) -> Value {
    match &c.last {
        Some((id, at)) => json!({ "agentId": id, "name": names.get(id).cloned().unwrap_or_default(), "at": at }),
        None => Value::Null,
    }
}

/// 목록 요약. `repos`는 등록부 순서(아래층부터) 그대로 — 웹은 위층부터 보인다.
pub(crate) fn summarize(
    repos: &[RepoEntry],
    items: &[WorkItem],
    live: &[Live],
    names: &HashMap<String, String>,
    git: &dyn Fn(&RepoEntry) -> Value,
) -> Value {
    let counts = count_items(repos, items);
    let empty = Counts::default();
    let rows: Vec<Value> = repos
        .iter()
        .map(|e| {
            let workers: Vec<&Live> = live.iter().filter(|l| l.repo_id.as_deref() == Some(e.id.as_str())).collect();
            let c = counts.get(&Some(e.id.clone())).unwrap_or(&empty);
            json!({
                "id": e.id,
                "key": e.key,
                "name": e.name,
                "kind": entry_kind(e),
                "folder": e.kind == crate::repo_registry::RepoKind::Folder,
                "path": e.path,
                // 등록한 폴더가 이 머신에 없다 — 시작 단추를 막는다(보드 행 `repoRef.missing`은 등록부에 없다는 뜻).
                "folderMissing": e.folder_missing(),
                "remoteUrl": e.remote_url,
                "alternate": e.alternate,
                // 이 폴더에만 붙는 짧은 메모(없으면 null).
                "note": e.note,
                // 저장소별 워크트리 기본값(없으면 null — 요약의 `worktreeDefault`를 따른다).
                "worktree": e.worktree,
                "order": e.order,
                "lastUsedAt": e.last_used_at,
                "state": state_of(&workers, c),
                "workers": workers.iter().map(|w| worker_json(w)).collect::<Vec<_>>(),
                "tasks": counts_json(c),
                "last": last_json(c, names),
                "git": git(e),
            })
        })
        .collect();
    let home_workers: Vec<&Live> = live.iter().filter(|l| l.repo_key.is_none() && l.repo_id.is_none()).collect();
    let home = counts.get(&None).unwrap_or(&empty);
    json!({
        "repos": rows,
        "home": {
            "id": HOME_ID,
            "key": "",
            "name": "",
            "kind": "none",
            "state": state_of(&home_workers, home),
            "workers": home_workers.iter().map(|w| worker_json(w)).collect::<Vec<_>>(),
            "tasks": counts_json(home),
            "last": last_json(home, names),
        },
    })
}

// ── 모으기(블로킹) ───────────────────────────────────────────────────

/// 이 머신 캐릭터들의 살아 있는 세션(일반 에이전트·머신 셸 제외).
fn live_sessions(ctx: &Dash, repos: &[RepoEntry]) -> Vec<Live> {
    let profiles = ctx.ctl.store.load().agents;
    let mut out = Vec::new();
    for (sid, agent, st) in ctx.ctl.registry.snapshot() {
        let Some(p) = profiles.iter().find(|a| a.id == agent) else { continue };
        if !matches!(session_state_str(st), "running" | "starting") {
            continue;
        }
        let turn = ctx.ctl.turns.get(&sid).map(|t| t.phase);
        let asks = !ctx.ctl.observer.permissions().list(&sid).is_empty();
        let phase = match turn {
            _ if asks => "human",
            Some(TurnPhase::NeedsHuman) => "human",
            Some(TurnPhase::Working) => "working",
            _ => "idle",
        };
        let cwd = ctx.ctl.gate.sink().cwd_of(&agent).filter(|c| !crate::session::manager::is_no_repo_dir(c));
        let repo_key = cwd.as_ref().and_then(|_| ctx.ctl.manager.repo_key_of(&agent));
        let repo_id = cwd.as_deref().and_then(|c| entry_for_dir(repos, std::path::Path::new(c))).map(|e| e.id.clone());
        out.push(Live { agent_id: agent, name: p.name.clone(), repo_key, repo_id, phase });
    }
    out.sort_by(|a, b| profiles.iter().position(|p| p.id == a.agent_id).cmp(&profiles.iter().position(|p| p.id == b.agent_id)));
    out
}

type GitCache = Mutex<HashMap<String, (Instant, Value)>>;

fn branch_cache() -> &'static GitCache {
    static C: OnceLock<GitCache> = OnceLock::new();
    C.get_or_init(Default::default)
}

/// 상세에서 센 바뀐 파일 수(경로 → (시각, 수)).
fn dirty_cache() -> &'static Mutex<HashMap<String, (Instant, usize)>> {
    static C: OnceLock<Mutex<HashMap<String, (Instant, usize)>>> = OnceLock::new();
    C.get_or_init(Default::default)
}

/// 목록의 git 칸: 브랜치·앞섬·뒤처짐(15초 캐시), 상세에서 최근에 센 바뀐 파일 수. git이 아닌 폴더면 null.
fn branch_of(e: &RepoEntry) -> Value {
    if e.kind == crate::repo_registry::RepoKind::Folder || e.path.is_empty() {
        return Value::Null;
    }
    let cached = branch_cache().lock().unwrap().get(&e.path).filter(|(at, _)| at.elapsed() < BRANCH_TTL).map(|(_, v)| v.clone());
    let mut v = cached.unwrap_or_else(|| {
        let b = crate::workdir::collect_git_branch(&e.path, true);
        let v = if b.is_repo {
            let up = b.upstream.flatten();
            json!({ "branch": b.branch, "ahead": up.as_ref().map(|u| u.ahead), "behind": up.as_ref().map(|u| u.behind) })
        } else {
            Value::Null
        };
        let mut c = branch_cache().lock().unwrap();
        c.retain(|_, (at, _)| at.elapsed() < BRANCH_TTL * 4);
        c.insert(e.path.clone(), (Instant::now(), v.clone()));
        v
    });
    if let Some(n) = dirty_cache().lock().unwrap().get(&e.path).filter(|(at, _)| at.elapsed() < DIRTY_TTL).map(|(_, n)| *n) {
        if v.is_object() {
            v["dirty"] = json!(n);
        }
    }
    v
}

fn registry(ctx: &Dash) -> Vec<RepoEntry> {
    RepoStore::new(&ctx.ctl.app_data_dir).list().unwrap_or_default()
}

fn names_of(ctx: &Dash) -> HashMap<String, String> {
    super::routes::agent_names(ctx)
}

/// 목록 요약(블로킹 — git을 부른다).
fn summary_blocking(ctx: &Dash) -> Value {
    let repos = registry(ctx);
    let items = ctx.ctl.work_panels.load_work_items().unwrap_or_default();
    let live = live_sessions(ctx, &repos);
    let mut v = summarize(&repos, &items, &live, &names_of(ctx), &branch_of);
    // 저장소 기본값이 없을 때 따르는 이 머신 옵션(업무 편집기의 '기본값 따름' 표시용).
    v["worktreeDefault"] = json!(ctx.ctl.settings.read().unwrap().work_worktree_default);
    with_rev(v)
}

async fn summary(ctx: &Arc<Dash>) -> Value {
    let ctx = ctx.clone();
    tokio::task::spawn_blocking(move || summary_blocking(&ctx)).await.unwrap_or_else(|_| json!({ "repos": [], "home": null }))
}

// ── 라우트 ───────────────────────────────────────────────────────────

#[derive(Deserialize, Default)]
struct RevQuery {
    rev: Option<String>,
    #[serde(default)]
    machine: Option<String>,
}

impl RevQuery {
    fn other_machine(&self) -> bool {
        self.machine.as_deref().map(str::trim).is_some_and(|m| !m.is_empty())
    }
}

async fn list(State(ctx): Ctx, Query(q): Query<RevQuery>) -> Json<Value> {
    if q.other_machine() {
        return fail("repo-machine-unsupported");
    }
    let v = summary(&ctx).await;
    if q.rev.is_some() && q.rev.as_deref() == v["rev"].as_str() {
        return ok(json!({ "same": true, "rev": v["rev"] }));
    }
    ok(v)
}

/// 목록 요약이 바뀔 때마다 `repo-summary`를 보낸다. 처음 한 번은 바로 보낸다.
async fn events(State(ctx): Ctx) -> Sse<impl futures_util::Stream<Item = Result<Event, std::convert::Infallible>>> {
    let stream = futures_util::stream::unfold((ctx, String::new(), true), |(ctx, last, first)| async move {
        if !first {
            tokio::time::sleep(EVENT_INTERVAL).await;
        }
        let mut last = last;
        loop {
            let v = summary(&ctx).await;
            let rev = v["rev"].as_str().unwrap_or("").to_string();
            if rev != last {
                last = rev;
                let event = Event::default().event("repo-summary").data(v.to_string());
                return Some((Ok(event), (ctx, last, false)));
            }
            tokio::time::sleep(EVENT_INTERVAL).await;
        }
    });
    Sse::new(stream).keep_alive(KeepAlive::default())
}

async fn detail(State(ctx): Ctx, Path(id): Path<String>, Query(q): Query<RevQuery>) -> Json<Value> {
    if q.other_machine() {
        return fail("repo-machine-unsupported");
    }
    let ctx2 = ctx.clone();
    let result = tokio::task::spawn_blocking(move || detail_blocking(&ctx2, &id)).await.map_err(|e| e.to_string()).and_then(|r| r);
    match result {
        Ok(v) => {
            if q.rev.is_some() && q.rev.as_deref() == v["rev"].as_str() {
                return ok(json!({ "same": true, "rev": v["rev"] }));
            }
            ok(v)
        }
        Err(e) => fail(e),
    }
}

/// 보드 행 가운데 이 체크아웃(id, 홈이면 "") 업무.
fn rows_for(board: &Value, id: &str) -> Value {
    let pick = |k: &str| -> Vec<Value> {
        board[k].as_array().map(|rows| rows.iter().filter(|r| {
            let repo = &r["repoRef"];
            if id.is_empty() { repo["kind"] == "none" } else { repo["id"] == id && repo["missing"] != true }
        }).cloned().collect()).unwrap_or_default()
    };
    json!({ "open": pick("open"), "done": pick("done") })
}

fn detail_blocking(ctx: &Dash, id: &str) -> Result<Value, String> {
    let repos = registry(ctx);
    let items = ctx.ctl.work_panels.load_work_items().unwrap_or_default();
    let live = live_sessions(ctx, &repos);
    let names = names_of(ctx);
    let all = summarize(&repos, &items, &live, &names, &branch_of);
    let board = super::board::with_body_html(super::board::list_here(ctx, false, false)?);
    if id == HOME_ID {
        return Ok(with_rev(json!({ "repo": all["home"], "tasks": rows_for(&board, "") })));
    }
    let entry = repos.iter().find(|e| e.id == id).ok_or("repo-not-found")?;
    let summary = all["repos"].as_array().and_then(|rows| rows.iter().find(|r| r["id"] == id)).cloned().unwrap_or(Value::Null);
    let git = git_detail(entry);
    Ok(with_rev(json!({
        "repo": summary,
        "tasks": rows_for(&board, &entry.id),
        "memo": memo_index(ctx, entry),
        "scripts": scripts_summary(ctx, entry),
        "triggers": triggers_for(ctx, &repos, &items, entry),
        "sessions": recent_sessions(ctx, entry, &names),
        "git": git,
    })))
}

/// 메모 목차(본문 없이). 메모는 git 저장소만 있다.
fn memo_index(ctx: &Dash, e: &RepoEntry) -> Value {
    memo_index_at(&ctx.ctl.app_data_dir, e)
}

fn memo_index_at(app_data: &std::path::Path, e: &RepoEntry) -> Value {
    let enabled = crate::repo_memo::enabled(app_data);
    if e.kind == crate::repo_registry::RepoKind::Folder {
        return json!({ "enabled": enabled, "available": false, "entries": [] });
    }
    let id = crate::link::repos::RepoId { key: e.key.clone(), name: e.name.clone(), kind: entry_kind(e) };
    let memo = crate::repo_memo::read(app_data, &id);
    let entries: Vec<Value> = memo
        .as_ref()
        .map(|m| m.entries.iter().map(|x| json!({ "id": x.id, "title": x.title, "summary": x.summary, "updatedAt": x.updated_at, "updatedBy": x.updated_by })).collect())
        .unwrap_or_default();
    let context = memo.as_ref().and_then(|m| m.context.as_ref()).map(|c| json!({ "updatedAt": c.updated_at, "updatedBy": c.updated_by }));
    json!({ "enabled": enabled, "available": true, "repo": { "key": id.key, "name": id.name, "kind": id.kind }, "entries": entries, "context": context })
}

fn scripts_summary(ctx: &Dash, e: &RepoEntry) -> Value {
    scripts_summary_at(&ctx.ctl.app_data_dir, e)
}

fn scripts_summary_at(app_data: &std::path::Path, e: &RepoEntry) -> Value {
    let list = crate::repo_scripts::list(app_data, &e.key).unwrap_or_default();
    json!({
        "enabled": list.iter().filter(|s| s.enabled).count(),
        "total": list.len(),
    })
}

/// 이 저장소 큐 루트의 트리거 요약.
fn triggers_for(ctx: &Dash, repos: &[RepoEntry], items: &[WorkItem], e: &RepoEntry) -> Value {
    let views = crate::queue_trigger::list(&ctx.ctl.app_data_dir).unwrap_or_default();
    let rows: Vec<Value> = views
        .iter()
        .filter(|v| items.iter().find(|i| i.id == v.trigger.root).and_then(|root| item_checkout(repos, items, root)).as_deref() == Some(e.id.as_str()))
        .map(|v| {
            let mut s = super::board::trigger_summary(v);
            s["root"] = json!(v.trigger.root);
            s["queueName"] = json!(v.queue_name);
            s
        })
        .collect();
    json!(rows)
}

/// 이 저장소 폴더에서 연 최근 세션(세션 로그 머리의 시작 폴더 기준, 캐릭터마다 최근 것만 본다).
fn recent_sessions(ctx: &Dash, e: &RepoEntry, names: &HashMap<String, String>) -> Value {
    recent_sessions_at(&ctx.ctl.app_data_dir, &ctx.ctl.store.load().agents, e, names)
}

fn recent_sessions_at(app_data: &std::path::Path, agents: &[crate::types::AgentProfile], e: &RepoEntry, names: &HashMap<String, String>) -> Value {
    if e.path.is_empty() {
        return json!([]);
    }
    let root = crate::session_log::store::root_for(app_data);
    let base = std::path::Path::new(&e.path);
    let mut rows: Vec<(u64, Value)> = Vec::new();
    for agent in agents {
        let (_, logs) = crate::session_log::store::list_logs(&root, &agent.id, 0, 30);
        for l in logs.into_iter().filter(|l| !l.cwd.is_empty() && std::path::Path::new(&l.cwd).starts_with(base)) {
            rows.push((
                l.modified_at,
                json!({
                    "agentId": agent.id,
                    "name": names.get(&agent.id).cloned().unwrap_or_else(|| agent.name.clone()),
                    "sessionId": l.session_id,
                    "startedAt": l.started_at,
                    "modifiedAt": l.modified_at,
                    "cwd": l.cwd,
                }),
            ));
        }
    }
    rows.sort_by(|a, b| b.0.cmp(&a.0));
    json!(rows.into_iter().take(DETAIL_SESSIONS).map(|(_, v)| v).collect::<Vec<_>>())
}

/// 상세의 git 칸: 브랜치·앞섬·뒤처짐·바뀐 파일(최대 200)·최근 커밋 10개. git이 아니면 null.
fn git_detail(e: &RepoEntry) -> Value {
    if e.kind == crate::repo_registry::RepoKind::Folder || e.path.is_empty() {
        return Value::Null;
    }
    let Ok(status) = crate::workdir::collect_git_status(&e.path, None) else { return Value::Null };
    if !status.is_repo {
        return Value::Null;
    }
    dirty_cache().lock().unwrap().insert(e.path.clone(), (Instant::now(), status.entries.len()));
    let log = crate::workdir::git_repo_log(&e.path, DETAIL_COMMITS, 0, false, "", None).map(|l| l.commits).unwrap_or_default();
    json!({
        "branch": status.branch,
        "ahead": status.ahead,
        "behind": status.behind,
        "timedOut": status.timed_out,
        "changes": status.entries.iter().take(DETAIL_CHANGES).map(|f| json!({ "path": f.path, "status": f.status, "xy": f.xy })).collect::<Vec<_>>(),
        "changeCount": status.entries.len(),
        "truncated": status.truncated || status.entries.len() > DETAIL_CHANGES,
        "commits": log.iter().map(|c| json!({ "hash": c.short_hash, "subject": c.subject, "author": c.author, "date": c.date })).collect::<Vec<_>>(),
    })
}

/// 앱 타워 오른쪽 패널의 저장소 상세 중 렌더러 스토어에 없는 칸(메모 목차·스크립트 수·최근 세션·git). 웹 상세와 같은 모양이다.
pub(crate) fn detail_extra(app_data: &std::path::Path, agents: &[crate::types::AgentProfile], id: &str) -> Result<Value, String> {
    let repos = RepoStore::new(app_data).list()?;
    let entry = repos.iter().find(|e| e.id == id).ok_or("repo-not-found")?;
    let names: HashMap<String, String> = agents.iter().map(|a| (a.id.clone(), a.name.clone())).collect();
    Ok(json!({
        "memo": memo_index_at(app_data, entry),
        "scripts": scripts_summary_at(app_data, entry),
        "sessions": recent_sessions_at(app_data, agents, entry, &names),
        "git": git_detail(entry),
    }))
}

// ── 시작 ─────────────────────────────────────────────────────────────

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct StartBody {
    #[serde(default)]
    agent_id: Option<String>,
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    branch: Option<String>,
    #[serde(default)]
    keep_as_task: bool,
    /// 시작 창에서 고른 시작 방식(이번 시작에만). 없으면 저장소 기본값 → 머신 기본값.
    #[serde(default)]
    worktree: Option<bool>,
    #[serde(default)]
    restart: bool,
}

async fn start(State(ctx): Ctx, Path(id): Path<String>, body: Option<Json<StartBody>>) -> Json<Value> {
    let b = body.map(|Json(b)| b).unwrap_or_default();
    match start_repo(&ctx, &id, b).await {
        Ok(v) => ok(v),
        Err(e) => fail(e),
    }
}

async fn start_repo(ctx: &Dash, id: &str, b: StartBody) -> Result<Value, String> {
    let entry = registry(ctx).into_iter().find(|e| e.id == id).ok_or("repo-not-found")?;
    if entry.folder_missing() {
        return Err("work-repo-folder-missing".into());
    }
    let text = b.text.as_deref().map(str::trim).filter(|t| !t.is_empty()).map(str::to_string);
    if let Some(t) = text.as_deref() {
        super::board::check_task_text(t, START_TEXT_MAX)?;
    }
    let branch = b.branch.as_deref().map(str::trim).filter(|s| !s.is_empty());
    if let Some(branch) = branch {
        super::board::check_task_text(branch, 1024)?;
    }
    let agent = starter(ctx, b.agent_id, json!({ "repoId": id })).await?;
    // 저장소로 시작은 이 머신 캐릭터만(앱 시작 창과 같다).
    if remote_of(ctx, &agent).is_some() {
        return Err("repo-start-remote".into());
    }
    let p = profile(ctx, &agent).ok_or("unknown-agent")?;
    if p.startup_command.as_ref().is_some_and(|c| !c.trim().is_empty()) {
        return Err("work-send-startup-command".into());
    }
    // 첫 지시가 있으면 시작 창에서 고른 값, 없으면 앱처럼 워크트리 기본값(저장소 기본값 → 머신 기본값)을 따른다: 업무로 남기면 그 업무 id, 아니면 새
    // 이름(`r-…`)의 워크트리. 점검도 그 자리로 한다(지시 없는 열기는 저장소 폴더 그대로).
    let worktree = text.is_some() && b.worktree.or(entry.worktree).unwrap_or_else(|| ctx.ctl.settings.read().unwrap().work_worktree_default);
    let worktree_id = if worktree { format!("r-{}", &uuid::Uuid::new_v4().simple().to_string()[..10]) } else { String::new() };
    let want = repo_cwd(ctx, Some(&entry.work_ref()), &worktree_id);
    let target = ctx.ctl.work_send.inspect_at(&ctx.ctl.gate, &agent, want.as_deref())?;
    // 첫 지시 없이 같은 폴더 세션이면 그대로 둔다(앱도 터미널만 연다). 다른 폴더면 재시작 확인이 필요하다.
    let keep_running = text.is_none() && branch.is_none() && target.session_id.is_some() && !target.cwd_mismatch;
    if !keep_running { check_start(&target, b.restart)?; }
    let v = ctx.dash.bridge.send_with_timeout(
        json!({ "op": "repo-start", "repoId": id, "agentId": agent, "text": text, "branch": branch, "keepAsTask": b.keep_as_task && text.is_some(), "restartConfirmed": b.restart,
               "worktree": text.is_some().then_some(worktree), "worktreeId": (!worktree_id.is_empty()).then_some(&worktree_id) }),
        crate::task_control::START_TIMEOUT,
    )
    .await?;
    activity(ctx, "repo-start", Some(&agent), Some(&entry.name));
    let mut out = if v.is_object() { v } else { json!({}) };
    out["agentId"] = json!(agent);
    Ok(out)
}

#[derive(Deserialize)]
struct OrderBody {
    /// 아래층부터 모든 저장소 id.
    ids: Vec<String>,
}

/// 웹 타워 간판 끌기: 층 순서를 바꾼다(조작 등급). 등록부 주인은 렌더러 스토어라 다리로 넘긴다(앱 타워·설정이 바로 따라온다).
async fn order(State(ctx): Ctx, Json(b): Json<OrderBody>) -> Json<Value> {
    let known = registry(&ctx);
    let mut seen = std::collections::HashSet::new();
    if b.ids.len() != known.len() || !b.ids.iter().all(|id| seen.insert(id.as_str()) && known.iter().any(|e| &e.id == id)) {
        return fail("repo-reorder-mismatch");
    }
    match bridged(&ctx, json!({ "op": "repo-reorder", "ids": b.ids })).await {
        Ok(_) => {
            activity(&ctx, "repo-reorder", None, None);
            ok(Value::Null)
        }
        Err(e) => fail(e),
    }
}

#[derive(Deserialize)]
struct NoteBody {
    note: String,
}

/// 폴더 메모를 고친다. 층 순서처럼 렌더러 스토어를 거쳐 앱 화면이 바로 따라온다.
async fn note(State(ctx): Ctx, Path(id): Path<String>, Json(b): Json<NoteBody>) -> Json<Value> {
    let Some(entry) = registry(&ctx).into_iter().find(|e| e.id == id) else { return fail("repo-not-found") };
    if b.note.trim().chars().count() > crate::repo_registry::MAX_NOTE_CHARS {
        return fail("repo-bad-note");
    }
    match bridged(&ctx, json!({ "op": "repo-note", "repoId": id, "text": b.note })).await {
        Ok(_) => {
            activity(&ctx, "repo-note", None, Some(&entry.name));
            ok(Value::Null)
        }
        Err(e) => fail(e),
    }
}

#[derive(Deserialize, Default)]
struct OptionsQuery {
    #[serde(default)]
    item: Option<String>,
    #[serde(default)]
    repo: Option<String>,
}

/// 시작 창: 렌더러가 후보·추천·동시 작업을 고르고(앱과 같은 규칙), 여기서 캐릭터마다 재시작 필요·사람 입력 남음을 붙인다.
async fn start_options(State(ctx): Ctx, Query(q): Query<OptionsQuery>) -> Json<Value> {
    let item = q.item.filter(|s| !s.is_empty());
    let repo = q.repo.filter(|s| !s.is_empty());
    let mut v = match bridged(&ctx, json!({ "op": "start-options", "itemId": item, "repoId": repo })).await {
        Ok(v) => v,
        Err(e) => return fail(e),
    };
    let items = ctx.ctl.work_panels.load_work_items().unwrap_or_default();
    let want = match (&item, &repo) {
        (Some(id), _) => match items.iter().find(|i| &i.id == id) {
            Some(it) => repo_cwd(&ctx, crate::repo_registry::inherited_repo(&items, it), crate::repo_registry::worktree_owner(&items, it)),
            None => return fail("task-not-found"),
        },
        (None, Some(rid)) => match registry(&ctx).into_iter().find(|e| &e.id == rid) {
            Some(e) => repo_cwd(&ctx, Some(&e.work_ref()), ""),
            None => return fail("repo-not-found"),
        },
        _ => None,
    };
    let names = names_of(&ctx);
    if let Some(list) = v.get_mut("candidates").and_then(Value::as_array_mut) {
        for c in list.iter_mut() {
            let Some(id) = c["agentId"].as_str().map(str::to_string) else { continue };
            c["name"] = json!(names.get(&id).cloned().unwrap_or_else(|| id.clone()));
            if remote_of(&ctx, &id).is_some() {
                c["remote"] = json!(true);
                continue;
            }
            if let Ok(t) = ctx.ctl.work_send.inspect_at(&ctx.ctl.gate, &id, want.as_deref()) {
                c["restartRequired"] = json!(t.restart_required);
                c["cwdMismatch"] = json!(t.cwd_mismatch);
                c["humanInputPending"] = json!(t.has_uncommitted);
                c["session"] = json!(t.session_id.is_some());
            }
        }
    }
    ok(v)
}

// ── 저장소 스크립트 ───────────────────────────────────────────────────

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct ScriptBody {
    #[serde(default)]
    script_id: String,
    #[serde(default)]
    force: bool,
    #[serde(default)]
    run_id: String,
    #[serde(default)]
    provider: Option<String>,
}

async fn scripts_view(State(ctx): Ctx, Path(id): Path<String>, Query(q): Query<RevQuery>) -> Json<Value> {
    let ctl = ctx.ctl.clone();
    let result = tokio::task::spawn_blocking(move || -> Result<Value, String> {
        let t = crate::repo_scripts::repo_target(&ctl, &id)?;
        let mut v = with_rev(json!(crate::repo_scripts::view_at(&ctl, t)?));
        v["repoId"] = json!(id);
        if q.rev.is_some() && q.rev.as_deref() == v["rev"].as_str() {
            return Ok(json!({ "same": true, "rev": v["rev"] }));
        }
        Ok(v)
    })
    .await
    .map_err(|e| e.to_string())
    .and_then(|r| r);
    match result {
        Ok(v) => ok(v),
        Err(e) => fail(e),
    }
}

async fn scripts_op(State(ctx): Ctx, Path((id, op)): Path<(String, String)>, Json(b): Json<ScriptBody>) -> Json<Value> {
    let ctl = ctx.ctl.clone();
    let op2 = op.clone();
    let result = tokio::task::spawn_blocking(move || -> Result<Value, String> {
        let t = crate::repo_scripts::repo_target(&ctl, &id)?;
        match op2.as_str() {
            "run" => Ok(json!(crate::repo_scripts::start_at(&ctl, t, &b.script_id, b.force, "web")?)),
            "stop" => crate::repo_scripts::stop_at(t, &b.run_id).map(|()| Value::Null),
            "explain" => Ok(json!(crate::repo_scripts::explain_at(ctl, &t, &b.run_id, b.provider.as_deref())?)),
            _ => Err("bad-request".into()),
        }
    })
    .await
    .map_err(|e| e.to_string())
    .and_then(|r| r);
    match result {
        Ok(v) => {
            if let Some(label) = v.get("run").and_then(|r| r["label"].as_str()) {
                activity(&ctx, "script-run", None, Some(label));
            }
            ok(v)
        }
        Err(e) => fail(e),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(id: &str, key: &str, order: f64) -> RepoEntry {
        RepoEntry {
            id: id.into(),
            key: key.into(),
            name: id.to_uppercase(),
            path: format!("/w/{id}"),
            remote_url: None,
            kind: crate::repo_registry::RepoKind::Remote,
            order,
            last_used_at: None,
            worktree: None,
            note: None,
            alternate: false,
        }
    }

    fn items(v: Value) -> Vec<WorkItem> {
        serde_json::from_value(v).unwrap()
    }

    #[test]
    fn summary_counts_tasks_per_repo_and_ranks_state() {
        let mut repos = vec![entry("r-a", "github.com/x/a", 0.0), entry("r-b", "github.com/x/b", 1.0), entry("r-c", "github.com/x/c", 2.0)];
        repos[0].note = Some("🕷️ 크롤링 전용".into());
        let here = tempfile::tempdir().unwrap();
        repos[0].path = here.path().to_string_lossy().into_owned();
        let list = items(json!([
            { "id": "t1", "title": "1", "body": "", "status": "todo", "order": 0, "sessionIds": [], "createdAt": 1, "updatedAt": 1, "repo": { "key": "github.com/x/a" } },
            { "id": "t2", "title": "2", "body": "", "status": "review", "order": 1, "sessionIds": ["s"], "createdAt": 1, "updatedAt": 9,
              "repo": { "key": "github.com/x/b" }, "lastAssigneeAgentId": "a2" },
            { "id": "t3", "title": "3", "body": "", "status": "todo", "order": 2, "sessionIds": [], "createdAt": 1, "updatedAt": 1, "repo": { "none": true } },
            { "id": "t4", "title": "4", "body": "", "status": "todo", "order": 3, "sessionIds": [], "createdAt": 1, "updatedAt": 1 },
            { "id": "p", "title": "plan", "body": "", "status": "todo", "order": 4, "sessionIds": [], "createdAt": 1, "updatedAt": 1, "plan": true, "repo": { "key": "github.com/x/c" } },
            { "id": "p1", "title": "step", "body": "", "status": "in_progress", "order": 5, "sessionIds": [], "createdAt": 1, "updatedAt": 1, "plan": false },
            { "id": "d", "title": "done", "body": "", "status": "done", "order": 6, "sessionIds": [], "createdAt": 1, "updatedAt": 1, "repo": { "key": "github.com/x/a" } },
        ]));
        let live = vec![
            Live { agent_id: "a1".into(), name: "Ada".into(), repo_key: Some("github.com/x/a".into()), repo_id: Some("r-a".into()), phase: "human" },
            Live { agent_id: "a3".into(), name: "Cy".into(), repo_key: Some("github.com/x/c".into()), repo_id: Some("r-c".into()), phase: "working" },
            Live { agent_id: "a4".into(), name: "Di".into(), repo_key: None, repo_id: None, phase: "idle" },
        ];
        let names = HashMap::from([("a2".to_string(), "Bo".to_string())]);
        let v = summarize(&repos, &list, &live, &names, &|_| json!({ "branch": "main" }));
        let row = |id: &str| v["repos"].as_array().unwrap().iter().find(|r| r["id"] == id).unwrap().clone();
        assert_eq!(v["repos"].as_array().unwrap().len(), 3, "등록부 순서 그대로");
        assert_eq!(row("r-a")["note"], "🕷️ 크롤링 전용");
        assert_eq!(row("r-b")["note"], Value::Null);
        assert_eq!(row("r-a")["folderMissing"], false);
        assert_eq!(row("r-b")["folderMissing"], true, "디스크에 없는 폴더");
        assert_eq!(row("r-a")["state"], "human");
        assert_eq!(row("r-a")["tasks"]["todo"], 1, "끝난 업무는 세지 않는다");
        assert_eq!(row("r-a")["workers"][0]["name"], "Ada");
        assert_eq!(row("r-b")["state"], "unread", "검토할 업무가 있으면 안 읽음");
        assert_eq!(row("r-b")["last"]["name"], "Bo");
        assert_eq!(row("r-c")["state"], "working");
        assert_eq!(row("r-c")["tasks"]["open"], 0, "플랜 루트는 세지 않는다");
        assert_eq!(row("r-a")["git"]["branch"], "main");
        assert_eq!(v["home"]["tasks"]["todo"], 2, "저장소 없음과 정하지 않은 옛 업무는 홈");
        assert_eq!(v["home"]["tasks"]["inProgress"], 1);
        assert_eq!(v["home"]["workers"][0]["agentId"], "a4");
        assert_eq!(v["home"]["state"], "idle");
    }

    #[test]
    fn rows_for_picks_rows_by_checkout_id() {
        let board = json!({ "open": [{ "id": "a", "repoRef": { "id": "r-1", "key": "k" } }, { "id": "b", "repoRef": { "kind": "none" } }, { "id": "d", "repoRef": { "id": "r-2", "key": "k" } }], "done": [{ "id": "c", "repoRef": { "id": "r-1", "key": "k" } }] });
        let k = rows_for(&board, "r-1");
        assert_eq!(k["open"].as_array().unwrap().len(), 1);
        assert_eq!(k["done"][0]["id"], "c");
        assert_eq!(rows_for(&board, "")["open"][0]["id"], "b");
    }
}
