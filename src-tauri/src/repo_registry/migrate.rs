// src-tauri/src/repo_registry/migrate.rs
//
// 캐릭터·저장소 분리의 첫 실행 이주. 버전 표시 파일(`repo-split.version`)로 한 번만 돈다.
//
// 1. `profiles.json`·`work-items.json`을 `*.bak-repo-split`으로 복사한다(이미 있으면 그대로 둔다).
// 2. 캐릭터 작업 폴더(`profile.cwd`)를 캐릭터 순서대로 등록부 항목으로 만든다. 같은 key는 합치고, 저장소 하위 폴더면
//    그 하위 경로를 캐릭터별로 기억하고, git이 아닌 폴더는 `folder` 항목으로 둔다. 없는 폴더·홈은 등록하지 않는다.
// 3. 끝나지 않은 업무에 repo가 없으면 담당(단계는 플랜 루트, 큐 요청은 큐 루트의 담당·저장소)의 저장소(+하위 경로)를
//    채우고, 담당이 없거나 저장소를 모르면 `{none: true}`(저장소 없음 = 홈)로 둔다.
// 4. 할 일·검토 업무의 담당은 `lastAssigneeAgentId`로 옮긴다. 진행 중 업무, 켜진 예약·작업 큐, 도는(진행·멈춤)
//    자동 진행의 루트는 담당을 그대로 둔다. 플랜 단계도 같은 규칙이라 진행 중이 아니면 담당이 지워진다.
// 5. 결과 요약을 앱 알림 한 번으로 띄우도록 남긴다(`take_notice`, 렌더러가 기동 때 가져간다).
//
// `profile.cwd`는 이 단계에서 지우지 않는다(앱은 아직 읽는다). 호스트에서 받은 업무(`received`)는 호스트 것이라 건드리지 않는다.
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::Mutex;

use serde::Serialize;
use serde_json::{json, Value};

use super::{entry_of, folder_key, folder_name, new_id, next_order, RepoEntry, RepoKind, RepoStore};
use crate::persistence::profile_store::ProfileStore;
use crate::persistence::work_panels_store::WorkPanelsStore;
use crate::types::{WorkItem, WorkStatus};

pub const MARKER_FILE: &str = "repo-split.version";
const MARKER_VERSION: &str = "1";
pub const BACKUP_SUFFIX: &str = ".bak-repo-split";

/// 캐릭터 하나의 작업 폴더(프로필 순서대로 넘긴다).
#[derive(Debug, Clone)]
pub struct AgentCwd {
    pub id: String,
    pub cwd: Option<String>,
}

/// 작업 폴더를 들여다본 결과.
#[derive(Debug, Clone, PartialEq)]
pub enum Found {
    /// git 저장소. `subpath`는 최상위에서 그 폴더까지(`/`로 이은 상대 경로, 최상위면 빈 문자열).
    Repo { root: String, remote: Option<String>, subpath: String },
    /// git이 아닌 폴더.
    Folder,
    /// 없는 폴더.
    Missing,
}

/// 이주 결과 요약(앱 알림). TS `RepoMigrationSummary` 미러.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    /// 새로 만든 등록부 항목 수.
    pub repos_added: u32,
    /// 저장소가 정해진 캐릭터 수.
    pub characters: u32,
    /// 작업 폴더가 없어 등록하지 못한 캐릭터 수.
    pub missing_folders: u32,
    /// repo를 채운 업무 수(저장소 없음 포함).
    pub items_repo_filled: u32,
    /// 담당을 `lastAssigneeAgentId`로 옮긴 업무 수.
    pub items_unassigned: u32,
    /// 진행 중·켜진 예약·큐·도는 자동 진행이라 담당을 그대로 둔 업무 수.
    pub assignees_kept: u32,
}

impl Summary {
    fn is_empty(&self) -> bool {
        self.repos_added == 0 && self.items_repo_filled == 0 && self.items_unassigned == 0
    }
}

pub struct Outcome {
    pub repos: Vec<RepoEntry>,
    pub items: Vec<WorkItem>,
    pub summary: Summary,
}

fn expand_home(cwd: &str, home: &str) -> String {
    if cwd == "~" {
        home.to_string()
    } else if let Some(rest) = cwd.strip_prefix("~/") {
        format!("{}/{rest}", home.trim_end_matches('/'))
    } else {
        cwd.to_string()
    }
}

fn same_dir(a: &str, b: &str) -> bool {
    let t = |s: &str| s.trim_end_matches(['/', '\\']).to_string();
    !a.is_empty() && t(a) == t(b)
}

fn enabled(v: &Option<Value>) -> bool {
    v.as_ref().and_then(|v| v.get("enabled")).and_then(Value::as_bool) == Some(true)
}

/// 도는 자동 진행: 진행 중이거나 멈춘(스스로 이어 갈 수 있는) 것. 끝난 것은 아니다.
fn run_active(v: &Option<Value>) -> bool {
    matches!(v.as_ref().and_then(|v| v.get("state")).and_then(Value::as_str), Some("running" | "paused"))
}

fn none_repo() -> Value {
    json!({ "none": true })
}

/// 이주 계획(순수). `repos`는 지금 등록부, `resolve`는 확장한 작업 폴더를 들여다본다.
pub fn plan(
    agents: &[AgentCwd],
    mut repos: Vec<RepoEntry>,
    mut items: Vec<WorkItem>,
    machine_id: &str,
    home: &str,
    resolve: &dyn Fn(&str) -> Found,
    make_id: &mut dyn FnMut() -> String,
) -> Outcome {
    let mut summary = Summary::default();

    // ── 캐릭터 작업 폴더 → 등록부 ──
    let mut refs: HashMap<&str, Value> = HashMap::new();
    for agent in agents {
        let Some(cwd) = agent.cwd.as_deref().map(str::trim).filter(|c| !c.is_empty()) else { continue };
        let cwd = expand_home(cwd, home);
        if same_dir(&cwd, home) {
            continue;
        }
        let (root, remote, subpath, is_folder) = match resolve(&cwd) {
            Found::Missing => {
                summary.missing_folders += 1;
                continue;
            }
            Found::Repo { root, remote, subpath } => (root, remote, subpath, false),
            Found::Folder => (cwd, None, String::new(), true),
        };
        let index = if let Some(index) = repos.iter().position(|r| same_dir(&r.path, &root)) {
            index
        } else {
            let (key, kind, remote_url) = if is_folder {
                (folder_key(machine_id, &root), RepoKind::Folder, None)
            } else {
                entry_of(&root, remote.as_deref(), machine_id)
            };
            let alternate = repos.iter().any(|r| r.key == key);
            let order = next_order(&repos);
            repos.push(RepoEntry {
                id: make_id(), key, name: folder_name(&root), path: root, remote_url,
                kind, order, last_used_at: None, worktree: None, alternate, note: None,
            });
            summary.repos_added += 1;
            repos.len() - 1
        };
        summary.characters += 1;
        let mut r = repos[index].work_ref();
        if !subpath.is_empty() {
            r["subpath"] = json!(subpath);
        }
        refs.insert(agent.id.as_str(), r);
    }

    // ── 업무 ──
    let by_id: HashMap<String, usize> = items.iter().enumerate().map(|(i, it)| (it.id.clone(), i)).collect();
    // 플랜 단계 → 그 루트(자동 진행 루트가 기다리는 업무 전부). 처음 만난 루트를 쓴다.
    let mut step_root: HashMap<String, usize> = HashMap::new();
    for (ri, root) in items.iter().enumerate() {
        if !(root.plan || root.auto_run.is_some()) {
            continue;
        }
        let mut stack = root.depends_on.clone();
        let mut seen = HashSet::new();
        while let Some(id) = stack.pop() {
            if id == root.id || !seen.insert(id.clone()) {
                continue;
            }
            let Some(&i) = by_id.get(&id) else { continue };
            step_root.entry(id).or_insert(ri);
            stack.extend(items[i].depends_on.iter().cloned());
        }
    }
    let assignee: Vec<Option<String>> = items.iter().map(|i| i.assignee_agent_id.clone()).collect();
    let repo_of_agent = |agent: Option<&str>| agent.and_then(|a| refs.get(a).cloned()).unwrap_or_else(none_repo);
    // 단계·큐 요청은 자기 담당이 없으면 루트 담당의 저장소.
    let owner_agent = |i: usize| -> Option<&str> {
        assignee[i].as_deref().or_else(|| step_root.get(&items[i].id).and_then(|&r| assignee[r].as_deref()))
    };
    let open = |it: &WorkItem| it.status != WorkStatus::Done && it.received.is_none();

    // 큐 요청이 아닌 업무를 먼저 채우고, 큐 요청은 (채운 뒤의) 큐 루트 저장소를 따른다.
    let fills: Vec<Option<Value>> = (0..items.len())
        .map(|i| {
            let it = &items[i];
            (open(it) && it.repo.is_none() && it.queue_root.is_none()).then(|| repo_of_agent(owner_agent(i)))
        })
        .collect();
    for (i, fill) in fills.into_iter().enumerate() {
        if let Some(v) = fill {
            items[i].repo = Some(v);
            summary.items_repo_filled += 1;
        }
    }
    for i in 0..items.len() {
        let it = &items[i];
        if !(open(it) && it.repo.is_none()) {
            continue;
        }
        let root = it.queue_root.as_ref().and_then(|r| by_id.get(r)).copied();
        let v = match root.and_then(|r| items[r].repo.clone()) {
            Some(v) if assignee[i].is_none() => v,
            _ => repo_of_agent(assignee[i].as_deref().or_else(|| root.and_then(|r| assignee[r].as_deref()))),
        };
        items[i].repo = Some(v);
        summary.items_repo_filled += 1;
    }

    // 담당 정리.
    let schedule_on: HashSet<String> = items.iter().filter(|i| enabled(&i.schedule)).map(|i| i.id.clone()).collect();
    for it in items.iter_mut() {
        if !open(it) || it.assignee_agent_id.is_none() {
            continue;
        }
        let keep = it.status == WorkStatus::InProgress
            || enabled(&it.queue)
            || enabled(&it.schedule)
            || it.scheduled_from.as_ref().is_some_and(|t| schedule_on.contains(t))
            || ((it.plan || it.auto_run.is_some()) && run_active(&it.auto_run));
        if keep {
            summary.assignees_kept += 1;
        } else {
            it.last_assignee_agent_id = it.assignee_agent_id.take();
            summary.items_unassigned += 1;
        }
    }

    Outcome { repos, items, summary }
}

/// 실제 폴더를 들여다본다(블로킹 — git을 부른다).
pub fn resolve_dir(cwd: &str) -> Found {
    let dir = Path::new(cwd);
    if !dir.is_dir() {
        return Found::Missing;
    }
    let Some((root, remote)) = crate::link::repos::repo_of(dir) else { return Found::Folder };
    let canon = |p: &Path| std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    let subpath = canon(dir)
        .strip_prefix(canon(&root))
        .ok()
        .map(|p| {
            p.components()
                .filter_map(|c| match c {
                    std::path::Component::Normal(n) => Some(n.to_string_lossy().into_owned()),
                    _ => None,
                })
                .collect::<Vec<_>>()
                .join("/")
        })
        .unwrap_or_default();
    Found::Repo { root: root.to_string_lossy().into_owned(), remote, subpath }
}

static NOTICE: Mutex<Option<Summary>> = Mutex::new(None);

/// 이번 기동의 이주 요약을 한 번 가져간다(렌더러 알림).
pub fn take_notice() -> Option<Summary> {
    NOTICE.lock().unwrap_or_else(|p| p.into_inner()).take()
}

fn backup(app_data: &Path, name: &str) -> Result<(), String> {
    let src = app_data.join(name);
    let dst = app_data.join(format!("{name}{BACKUP_SUFFIX}"));
    if !src.exists() || dst.exists() {
        return Ok(());
    }
    std::fs::copy(&src, &dst).map(|_| ()).map_err(|e| format!("backup {name}: {e}"))
}

/// 이주 한 번. 읽지 못한 파일이 있으면 표시를 남기지 않고 멈춘다(다음 기동에 다시 해 본다).
pub fn migrate(app_data: &Path, machine_id: &str, home: &str, resolve: &dyn Fn(&str) -> Found) -> Result<Option<Summary>, String> {
    let marker = app_data.join(MARKER_FILE);
    if std::fs::read_to_string(&marker).is_ok_and(|s| s.trim() == MARKER_VERSION) {
        return Ok(None);
    }
    let profiles = ProfileStore::new(app_data.join("profiles.json")).try_load().map_err(|e| e.to_string())?;
    let work = WorkPanelsStore::new(app_data.to_path_buf());
    let items = work.load_work_items()?;
    let store = RepoStore::new(app_data);
    let mut summary = None;
    if !profiles.agents.is_empty() || !items.is_empty() {
        backup(app_data, "profiles.json")?;
        backup(app_data, "work-items.json")?;
        let agents: Vec<AgentCwd> = profiles.agents.iter().map(|a| AgentCwd { id: a.id.clone(), cwd: a.cwd.clone() }).collect();
        let out = store.update(|repos| {
            let out = plan(&agents, std::mem::take(repos), items.clone(), machine_id, home, resolve, &mut new_id);
            *repos = out.repos.clone();
            Ok(out)
        })?;
        if out.items != items {
            work.save_work_items_if_unchanged(&out.items, Some(&items))?;
        }
        summary = (!out.summary.is_empty()).then_some(out.summary);
    }
    crate::persistence::durable::write_atomic(&marker, MARKER_VERSION.as_bytes()).map_err(|e| e.to_string())?;
    Ok(summary)
}

/// 앱 기동 때 한 번(세션·스토어가 업무를 읽기 전에). 실패는 기록만 하고 앱은 그대로 뜬다.
pub fn run_at_startup(app_data: &Path) {
    let machine_id = crate::link::load_machine_id(Some(app_data));
    let home = crate::session::manager::home_dir();
    match migrate(app_data, &machine_id, &home, &resolve_dir) {
        Ok(Some(summary)) => {
            eprintln!("agent-office: repo split migration: {summary:?}");
            *NOTICE.lock().unwrap_or_else(|p| p.into_inner()) = Some(summary);
        }
        Ok(None) => {}
        Err(e) => eprintln!("agent-office: repo split migration failed: {e}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(id: &str, status: WorkStatus, assignee: Option<&str>) -> WorkItem {
        WorkItem {
            id: id.into(),
            title: id.into(),
            body: String::new(),
            assignee_agent_id: assignee.map(Into::into),
            last_assignee_agent_id: None,
            agent: None,
            status,
            order: 0.0,
            session_ids: vec![],
            last_error: None,
            depends_on: vec![],
            plan: false,
            max_follow_ups: None,
            permission_wait_minutes: None,
            auto_run: None,
            schedule: None,
            scheduled_from: None,
            repo: None,
            received: None,
            queue: None,
            queue_root: None,
            requester: None,
            attempt: None,
            retry_of: None,
            created_at: 1,
            updated_at: 1,
        }
    }

    fn agent(id: &str, cwd: Option<&str>) -> AgentCwd {
        AgentCwd { id: id.into(), cwd: cwd.map(Into::into) }
    }

    /// 가짜 파일 시스템: /w/app(원격 acme/app)과 /w/app2(같은 원격의 다른 클론), /w/loc(원격 없음), /w/plain(git 아님).
    fn fake(cwd: &str) -> Found {
        let repo = |root: &str, remote: Option<&str>| {
            let sub = cwd.strip_prefix(root).unwrap_or("").trim_start_matches('/').to_string();
            Found::Repo { root: root.into(), remote: remote.map(Into::into), subpath: sub }
        };
        if cwd.starts_with("/w/app2") {
            repo("/w/app2", Some("github.com/acme/app"))
        } else if cwd.starts_with("/w/app") {
            repo("/w/app", Some("github.com/acme/app"))
        } else if cwd.starts_with("/w/loc") {
            repo("/w/loc", None)
        } else if cwd.starts_with("/w/plain") {
            Found::Folder
        } else {
            Found::Missing
        }
    }

    fn run(agents: &[AgentCwd], items: Vec<WorkItem>) -> Outcome {
        let mut n = 0;
        plan(agents, vec![], items, "m1", "/home/me", &fake, &mut || {
            n += 1;
            format!("r-{n}")
        })
    }

    fn find<'a>(out: &'a Outcome, id: &str) -> &'a WorkItem {
        out.items.iter().find(|i| i.id == id).unwrap()
    }

    #[test]
    fn characters_sharing_a_checkout_merge_but_distinct_clones_stay_separate() {
        let agents = [
            agent("a", Some("/w/app")),
            agent("b", Some("/w/app/web")),
            agent("c", Some("/w/app2")),
            agent("d", Some("/w/loc")),
            agent("e", Some("/w/plain")),
            agent("f", Some("~")),
            agent("g", None),
            agent("h", Some("/w/gone")),
        ];
        let items = vec![
            item("t-a", WorkStatus::Todo, Some("a")),
            item("t-b", WorkStatus::InProgress, Some("b")),
            item("t-c", WorkStatus::Review, Some("c")),
            item("t-d", WorkStatus::Todo, Some("d")),
            item("t-e", WorkStatus::Todo, Some("e")),
            item("t-f", WorkStatus::Todo, Some("f")),
            item("t-g", WorkStatus::Todo, None),
            item("t-h", WorkStatus::Todo, Some("h")),
            item("t-done", WorkStatus::Done, Some("a")),
        ];
        let out = run(&agents, items);
        let keys: Vec<(&str, &str, RepoKind, f64)> = out.repos.iter().map(|r| (r.key.as_str(), r.path.as_str(), r.kind, r.order)).collect();
        assert_eq!(
            keys,
            [
                ("github.com/acme/app", "/w/app", RepoKind::Remote, 0.0),
                ("github.com/acme/app", "/w/app2", RepoKind::Remote, 1.0),
                ("local:m1:/w/loc", "/w/loc", RepoKind::Local, 2.0),
                ("folder:m1:/w/plain", "/w/plain", RepoKind::Folder, 3.0),
            ],
            "같은 원격의 다른 클론(/w/app2)은 별도로 등록한다"
        );
        assert_eq!(out.repos[0].name, "app");
        assert_eq!(out.repos[0].remote_url.as_deref(), Some("github.com/acme/app"));
        assert_eq!(find(&out, "t-a").repo, Some(json!({ "repoId": "r-1", "key": "github.com/acme/app" })));
        assert_eq!(find(&out, "t-b").repo, Some(json!({ "repoId": "r-1", "key": "github.com/acme/app", "subpath": "web" })));
        assert_eq!(find(&out, "t-c").repo, Some(json!({ "repoId": "r-2", "key": "github.com/acme/app" })));
        assert_eq!(find(&out, "t-d").repo, Some(json!({ "repoId": "r-3", "key": "local:m1:/w/loc" })));
        assert_eq!(find(&out, "t-e").repo, Some(json!({ "repoId": "r-4", "key": "folder:m1:/w/plain" })));
        for id in ["t-f", "t-g", "t-h"] {
            assert_eq!(find(&out, id).repo, Some(json!({ "none": true })), "{id}: 홈·담당 없음·없는 폴더는 저장소 없음");
        }
        assert_eq!(find(&out, "t-done").repo, None, "끝난 업무는 건드리지 않는다");
        assert_eq!(find(&out, "t-done").assignee_agent_id.as_deref(), Some("a"));

        // 담당: 진행 중만 남고 할 일·검토는 지난 담당으로.
        assert_eq!(find(&out, "t-b").assignee_agent_id.as_deref(), Some("b"));
        assert_eq!(find(&out, "t-a").assignee_agent_id, None);
        assert_eq!(find(&out, "t-a").last_assignee_agent_id.as_deref(), Some("a"));
        assert_eq!(find(&out, "t-c").last_assignee_agent_id.as_deref(), Some("c"));
        assert_eq!(
            out.summary,
            Summary { repos_added: 4, characters: 5, missing_folders: 1, items_repo_filled: 8, items_unassigned: 6, assignees_kept: 1 }
        );
    }

    #[test]
    fn remote_assigned_items_keep_their_repo_and_move_the_assignee() {
        let mut with_url = item("t-r1", WorkStatus::Todo, Some("d-1a2b3c4d:agent-a"));
        with_url.repo = Some(json!({ "url": "github.com/acme/app", "subpath": "server", "worktree": true }));
        let without = item("t-r2", WorkStatus::Todo, Some("d-1a2b3c4d:agent-a"));
        let running = item("t-r3", WorkStatus::InProgress, Some("d-1a2b3c4d:agent-a"));
        let mut received = item("t-recv", WorkStatus::Todo, Some("a"));
        received.received = Some(json!({ "hostName": "Studio", "cwd": "/x", "receivedAt": 1 }));
        let out = run(&[agent("a", Some("/w/app"))], vec![with_url, without, running, received]);
        let r1 = find(&out, "t-r1");
        assert_eq!(r1.repo, Some(json!({ "url": "github.com/acme/app", "subpath": "server", "worktree": true })));
        assert_eq!((r1.assignee_agent_id.as_deref(), r1.last_assignee_agent_id.as_deref()), (None, Some("d-1a2b3c4d:agent-a")));
        assert_eq!(find(&out, "t-r2").repo, Some(json!({ "none": true })), "다른 머신 캐릭터의 작업 폴더는 이 머신이 모른다");
        assert_eq!(find(&out, "t-r3").assignee_agent_id.as_deref(), Some("d-1a2b3c4d:agent-a"));
        let recv = find(&out, "t-recv");
        assert_eq!((recv.repo.as_ref(), recv.assignee_agent_id.as_deref()), (None, Some("a")), "받은 업무는 호스트 것");
    }

    #[test]
    fn enabled_queue_and_schedule_keep_their_assignee_and_requests_follow_the_queue_root() {
        let mut queue_on = item("q-on", WorkStatus::Todo, Some("a"));
        queue_on.queue = Some(json!({ "enabled": true }));
        let mut queue_off = item("q-off", WorkStatus::Todo, Some("a"));
        queue_off.queue = Some(json!({ "enabled": false }));
        let mut request = item("q-req", WorkStatus::Todo, None);
        request.queue_root = Some("q-on".into());
        let mut request_own = item("q-req2", WorkStatus::Todo, Some("d"));
        request_own.queue_root = Some("q-on".into());
        let mut sched = item("s-on", WorkStatus::Todo, Some("d"));
        sched.schedule = Some(json!({ "rule": { "kind": "daily", "time": "09:00" }, "enabled": true }));
        let mut copy = item("s-copy", WorkStatus::Todo, Some("d"));
        copy.scheduled_from = Some("s-on".into());
        let mut sched_off = item("s-off", WorkStatus::Todo, Some("d"));
        sched_off.schedule = Some(json!({ "rule": { "kind": "daily", "time": "09:00" }, "enabled": false }));

        let out = run(&[agent("a", Some("/w/app/web")), agent("d", Some("/w/loc"))], vec![request, queue_on, queue_off, request_own, sched, copy, sched_off]);
        for id in ["q-on", "s-on", "s-copy"] {
            assert!(find(&out, id).assignee_agent_id.is_some(), "{id}: 켜진 큐·예약의 담당은 남는다");
        }
        for id in ["q-off", "s-off"] {
            assert!(find(&out, id).assignee_agent_id.is_none(), "{id}: 꺼진 큐·예약은 지난 담당으로");
        }
        assert_eq!(find(&out, "q-req").repo, Some(json!({ "repoId": "r-1", "key": "github.com/acme/app", "subpath": "web" })), "요청은 큐 루트 저장소");
        assert_eq!(find(&out, "q-req2").repo, Some(json!({ "repoId": "r-2", "key": "local:m1:/w/loc" })), "자기 담당이 있으면 그 저장소");
    }

    #[test]
    fn plan_steps_lose_their_assignee_and_a_running_root_keeps_its_runner() {
        let mut root = item("p-root", WorkStatus::Todo, Some("a"));
        root.plan = true;
        root.depends_on = vec!["p-2".into()];
        root.auto_run = Some(json!({ "state": "running" }));
        let mut s1 = item("p-1", WorkStatus::InProgress, None);
        s1.depends_on = vec![];
        let mut s2 = item("p-2", WorkStatus::Todo, Some("d"));
        s2.depends_on = vec!["p-1".into(), "p-3".into()];
        let s3 = item("p-3", WorkStatus::Todo, None);
        let mut done_root = item("p-old", WorkStatus::Todo, Some("a"));
        done_root.plan = true;
        done_root.auto_run = Some(json!({ "state": "finished" }));

        let out = run(&[agent("a", Some("/w/app")), agent("d", Some("/w/loc"))], vec![root, s1, s2, s3, done_root]);
        assert_eq!(find(&out, "p-root").assignee_agent_id.as_deref(), Some("a"), "도는 자동 진행의 진행자는 남는다");
        assert_eq!(find(&out, "p-old").assignee_agent_id, None, "끝난 자동 진행의 루트는 지난 담당으로");
        assert_eq!(find(&out, "p-2").assignee_agent_id, None);
        assert_eq!(find(&out, "p-2").last_assignee_agent_id.as_deref(), Some("d"));
        // 단계 저장소: 자기 담당 → 없으면 루트 담당.
        assert_eq!(find(&out, "p-2").repo, Some(json!({ "repoId": "r-2", "key": "local:m1:/w/loc" })));
        assert_eq!(find(&out, "p-1").repo, Some(json!({ "repoId": "r-1", "key": "github.com/acme/app" })));
        assert_eq!(find(&out, "p-3").repo, Some(json!({ "repoId": "r-1", "key": "github.com/acme/app" })));
    }

    #[test]
    fn migrate_backs_up_runs_once_and_leaves_profiles_alone() {
        let data = tempfile::tempdir().unwrap();
        let profiles = json!({ "version": 1, "agents": [
            { "id": "a", "name": "A", "role": "", "seed": "s", "createdAt": 1, "deskIndex": 0, "cwd": "/w/app/web" },
            { "id": "b", "name": "B", "role": "", "seed": "s", "createdAt": 1, "deskIndex": 1, "cwd": "/w/plain" },
        ]});
        let profiles_bytes = serde_json::to_vec(&profiles).unwrap();
        std::fs::write(data.path().join("profiles.json"), &profiles_bytes).unwrap();
        let work = WorkPanelsStore::new(data.path().to_path_buf());
        work.save_work_items(&[item("t-1", WorkStatus::Todo, Some("a"))]).unwrap();
        let before_items = std::fs::read(data.path().join("work-items.json")).unwrap();

        let summary = migrate(data.path(), "m1", "/home/me", &fake).unwrap().unwrap();
        assert_eq!((summary.repos_added, summary.items_repo_filled, summary.items_unassigned), (2, 1, 1));
        assert_eq!(std::fs::read(data.path().join(format!("profiles.json{BACKUP_SUFFIX}"))).unwrap(), profiles_bytes);
        assert_eq!(std::fs::read(data.path().join(format!("work-items.json{BACKUP_SUFFIX}"))).unwrap(), before_items);
        assert_eq!(std::fs::read(data.path().join("profiles.json")).unwrap(), profiles_bytes, "profile.cwd는 이 단계에서 남긴다");
        let repos = RepoStore::new(data.path()).list().unwrap();
        assert_eq!(repos.iter().map(|r| r.key.as_str()).collect::<Vec<_>>(), ["github.com/acme/app", "folder:m1:/w/plain"]);
        let items = work.load_work_items().unwrap();
        assert_eq!(items[0].repo, Some(json!({ "key": "github.com/acme/app", "repoId": repos[0].id, "subpath": "web" })));
        assert_eq!(items[0].last_assignee_agent_id.as_deref(), Some("a"));

        // 두 번째는 표시 파일을 보고 아무것도 하지 않는다.
        work.save_work_items(&[item("t-2", WorkStatus::Todo, Some("a"))]).unwrap();
        assert_eq!(migrate(data.path(), "m1", "/home/me", &fake).unwrap(), None);
        assert_eq!(work.load_work_items().unwrap()[0].assignee_agent_id.as_deref(), Some("a"));
    }

    #[test]
    fn migrate_stops_without_marking_when_profiles_are_unreadable_and_marks_a_fresh_install() {
        let data = tempfile::tempdir().unwrap();
        std::fs::write(data.path().join("profiles.json"), b"{broken").unwrap();
        assert!(migrate(data.path(), "m1", "/home/me", &fake).is_err());
        assert!(!data.path().join(MARKER_FILE).exists());

        let fresh = tempfile::tempdir().unwrap();
        assert_eq!(migrate(fresh.path(), "m1", "/home/me", &fake).unwrap(), None);
        assert!(fresh.path().join(MARKER_FILE).exists());
        assert!(!fresh.path().join(super::super::FILE_NAME).exists() || RepoStore::new(fresh.path()).list().unwrap().is_empty());
    }
}
