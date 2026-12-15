// src-tauri/src/webdash/snapshot.rs
//
// 이 앱의 캐릭터들 지금 모습(웹 상태판 `/api/state`의 `characters`·`officeAgent`·`outputAt`). 웹 라우트와
// 머신 연동 클라이언트(`link::share`, 호스트로 올림)가 같은 것을 쓴다.
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use super::WebDashState;
use crate::control::ControlContext;
use crate::httpapi::session_state_str;
use crate::types::OFFICE_AGENT_ID;

/// 터미널 포그라운드 조회(ps·pgrep)를 다시 하기 전 간격. 여러 기기가 몇 초마다 물어도
/// 캐릭터마다 이 간격에 한 번만 프로세스를 띄운다. 상태판 주기(2.5초, `dash.html`의
/// `setInterval(tick, …)`)보다 길어야 브라우저 하나만 열어도 캐시가 맞는다. 웹에서 명령을
/// 보내면(`activity`) 캐시를 비워 바로 다시 본다.
const PROBE_TTL: Duration = Duration::from_secs(3);

/// 터미널에서 지금 무엇이 도는가.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) struct ShellProbe {
    /// 포그라운드에서 도는 에이전트 CLI(`claude`·`codex`).
    pub cli: Option<&'static str>,
    /// 셸 프롬프트인가. 모르면 None.
    pub at_prompt: Option<bool>,
}

/// 캐릭터별 마지막 조회(`PROBE_TTL` 동안 다시 쓴다).
#[derive(Default)]
pub(crate) struct ProbeCache(Mutex<HashMap<String, (Instant, ShellProbe)>>);

impl ProbeCache {
    pub fn clear(&self) {
        self.0.lock().unwrap().clear();
    }
}

/// 캐릭터들의 터미널 포그라운드를 본다(블로킹 — ps·pgrep을 띄운다).
pub(crate) fn probe_shells(ctl: &ControlContext, cache: &ProbeCache, agents: &[String]) -> HashMap<String, ShellProbe> {
    let mut out = HashMap::new();
    for agent in agents {
        let cached = cache.0.lock().unwrap().get(agent).filter(|(at, _)| at.elapsed() < PROBE_TTL).map(|(_, p)| *p);
        let probe = cached.unwrap_or_else(|| {
            let command = ctl.manager.foreground_command(agent);
            let probe = ShellProbe {
                cli: super::foreground_cli(&ctl.manager, agent, command.as_deref()),
                at_prompt: if command.is_some() { Some(false) } else { ctl.manager.is_shell_prompt(agent) },
            };
            cache.0.lock().unwrap().insert(agent.clone(), (Instant::now(), probe));
            probe
        });
        out.insert(agent.clone(), probe);
    }
    out
}

/// 작업 폴더의 저장소 조회(git)를 다시 하기 전 간격. 저장소·원격은 거의 바뀌지 않아 길게 둔다 — 2.5초 주기
/// 폴링마다 git을 띄우지 않는다.
const REPO_TTL: Duration = Duration::from_secs(60);

/// 폴더가 든 저장소: 최상위와 원격 정규형(원격이 없으면 None).
type FoundRepo = (String, Option<String>);

/// 작업 폴더별 마지막 저장소 조회(`REPO_TTL` 동안 다시 쓴다). 저장소가 아니면 None.
#[derive(Default)]
pub(crate) struct RepoCache(Mutex<HashMap<String, (Instant, Option<FoundRepo>)>>);

impl RepoCache {
    /// 폴더가 든 저장소(블로킹 — 캐시가 없거나 낡으면 git을 부른다).
    fn get(&self, cwd: &str) -> Option<FoundRepo> {
        if let Some((_, found)) = self.0.lock().unwrap().get(cwd).filter(|(at, _)| at.elapsed() < REPO_TTL) {
            return found.clone();
        }
        let found = crate::link::repos::repo_of(std::path::Path::new(cwd)).map(|(root, remote)| (root.to_string_lossy().into_owned(), remote));
        let mut map = self.0.lock().unwrap();
        // 지운 폴더가 쌓이지 않게 낡은 것은 버린다.
        map.retain(|_, (at, _)| at.elapsed() < REPO_TTL);
        map.insert(cwd.to_string(), (Instant::now(), found.clone()));
        found
    }
}

/// 캐릭터의 저장소(웹 상태판 저장소별 묶기): `{ key, name, kind }`.
/// - `remote`: 원격 정규형이 key, 이름은 호스트를 뗀 경로(`acme/app`).
/// - `local`: 원격 없는 git 저장소. key는 `local:<machineId>:<최상위>`, 이름은 `폴더 이름 · 머신`.
/// - `none`: git 저장소가 아니다(key·name 빈 문자열).
pub(crate) fn repo_json(found: Option<&FoundRepo>, machine_id: &str, machine_name: &str) -> Value {
    let id = crate::link::repos::RepoId::from_found(found.map(|(r, u)| (r.as_str(), u.as_deref())), machine_id, machine_name);
    json!({ "key": id.key, "name": id.name, "kind": id.kind })
}

/// 세션 저장소(`SessionManager::repo_key_of`)가 등록부에 있으면 그 항목의 이름으로, 아니면 git으로 찾은 것으로.
fn session_repo_json(entry: Option<&crate::repo_registry::RepoEntry>, found: Option<&FoundRepo>, machine_id: &str, machine_name: &str) -> Value {
    match entry {
        // 등록부 항목이면 그 id(웹 저장소 탭 `#repo-<id>` 링크·캐릭터 화면 업무의 저장소).
        Some(e) => e.with_note(json!({ "id": e.id, "key": e.key, "name": e.name, "kind": super::board::entry_kind(e) })),
        None => repo_json(found, machine_id, machine_name),
    }
}

/// 저장소를 볼 폴더: 지금 세션의 시작 폴더와 그 저장소 key. 세션이 없거나 홈에서 뜬 캐릭터는 빠진다(저장소 없음).
fn repo_dirs(ctl: &ControlContext, agents: &[crate::types::AgentProfile]) -> Vec<(String, String)> {
    agents
        .iter()
        .filter_map(|a| {
            let cwd = ctl.gate.sink().cwd_of(&a.id).filter(|c| !c.trim().is_empty() && !crate::session::manager::is_no_repo_dir(c))?;
            Some((a.id.clone(), cwd))
        })
        .collect()
}

/// 캐릭터들(이 머신 + 붙은 머신)이 쓰는 저장소: `(캐릭터 이름, 저장소)`. 저장소 메모 목록이 메모 없는 저장소도
/// 보이게 쓴다. 이 머신 것은 `RepoCache`(60초)로 git을 아낀다.
pub(crate) async fn character_repos(ctl: &Arc<ControlContext>, dash: &Arc<WebDashState>) -> Vec<(String, crate::repo_memo::screen::RepoRef)> {
    let agents = ctl.store.load().agents;
    let cwds = repo_dirs(ctl, &agents);
    let names: HashMap<String, String> = agents.iter().map(|a| (a.id.clone(), a.name.clone())).collect();
    let dash2 = dash.clone();
    let mut out: Vec<(String, crate::repo_memo::screen::RepoRef)> = tokio::task::spawn_blocking(move || {
        let machine_id = crate::link::files::current().map(|f| f.machine_id.clone()).unwrap_or_default();
        let machine_name = super::computer_name();
        cwds.into_iter()
            .filter_map(|(agent, cwd)| {
                // 메모는 git 저장소만 있다(등록부의 folder 항목은 빼고 git으로 본다).
                let found = dash2.repos.get(&cwd);
                let id = crate::link::repos::RepoId::from_found(found.as_ref().map(|(r, u)| (r.as_str(), u.as_deref())), &machine_id, &machine_name);
                (id.kind != "none").then(|| (names.get(&agent).cloned().unwrap_or(agent), id.into()))
            })
            .collect()
    })
    .await
    .unwrap_or_default();
    if let Some(remote) = dash.link_remote() {
        for c in remote.web_view().characters {
            if let Ok(repo) = serde_json::from_value::<crate::repo_memo::screen::RepoRef>(c["repo"].clone()) {
                out.push((c["name"].as_str().unwrap_or("").to_string(), repo));
            }
        }
    }
    out
}

pub(crate) struct LocalView {
    pub characters: Vec<Value>,
    pub office_agent: Value,
    /// 캐릭터별 마지막 PTY 출력 시각(epoch ms).
    pub output_at: serde_json::Map<String, Value>,
}

/// 이 앱 캐릭터들의 지금 모습.
pub(crate) async fn local_view(ctl: &Arc<ControlContext>, dash: &Arc<WebDashState>) -> LocalView {
    let profiles = ctl.store.load();
    let mut live = HashMap::new();
    for (sid, agent, st) in ctl.registry.snapshot() {
        live.insert(agent, (sid, st));
    }
    let running: Vec<String> = live
        .iter()
        .filter(|(_, (_, st))| session_state_str(*st) == "running")
        .map(|(agent, _)| agent.clone())
        .collect();
    let cwds = repo_dirs(ctl, &profiles.agents);
    let (probes, repos) = {
        let (ctl, dash) = (ctl.clone(), dash.clone());
        tokio::task::spawn_blocking(move || {
            let probes = probe_shells(&ctl, &dash.probes, &running);
            let machine_id = crate::link::files::current().map(|f| f.machine_id.clone()).unwrap_or_default();
            let machine_name = super::computer_name();
            let registry = crate::repo_registry::RepoStore::new(&ctl.app_data_dir).list().unwrap_or_default();
            let repos: HashMap<String, Value> = cwds
                .into_iter()
                .map(|(agent, cwd)| {
                    // 등록부에 있으면 git을 부르지 않는다.
                    let entry = crate::repo_registry::entry_for_dir(&registry, std::path::Path::new(&cwd));
                    let found = if entry.is_some() { None } else { dash.repos.get(&cwd) };
                    (agent, session_repo_json(entry, found.as_ref(), &machine_id, &machine_name))
                })
                .collect();
            (probes, repos)
        })
        .await
        .unwrap_or_default()
    };
    let work_items = ctl.work_panels.load_work_items().unwrap_or_default();
    // 저장소마다 켜 둔 저장소 스크립트 수(웹 캐릭터 화면이 스크립트 칸을 보일지 정한다).
    let script_counts = crate::repo_scripts::enabled_counts(&ctl.app_data_dir);
    // 캐릭터마다 마지막 저장소 스크립트가 실패·시간 초과로 끝났으면 그 실행(웹 목록 경고).
    let script_alerts = crate::repo_scripts::runtime().alerts();
    // 대기 중인 캐릭터 설정 제안 수(캐릭터별·일반 에이전트).
    let pending_proposals = crate::character_proposal::store::ProposalStore::in_app_data(&ctl.app_data_dir)
        .list()
        .unwrap_or_default()
        .into_iter()
        .filter(|p| p.status == crate::types::CharacterProposalStatus::Pending)
        .collect::<Vec<_>>();
    let mut proposal_counts: HashMap<String, usize> = HashMap::new();
    let mut office_proposal_count: usize = 0;
    for p in &pending_proposals {
        if let Some(aid) = p.proposer_agent_id.as_deref() {
            *proposal_counts.entry(aid.to_string()).or_default() += 1;
        } else {
            office_proposal_count += 1;
        }
    }
    let characters: Vec<Value> = profiles
        .agents
        .iter()
        .map(|a| {
            let session = live.get(&a.id);
            let turn = session.and_then(|(sid, _)| ctl.turns.get(sid));
            let probe = probes.get(&a.id).copied().unwrap_or_default();
            let asks = session.map(|(sid, _)| ctl.observer.permissions().list(sid)).unwrap_or_default();
            let queue = ctl.chat_queue.view(ctl, &a.id, session.map(|(sid, _)| sid.as_str()));
            json!({
                "agentId": a.id,
                "name": a.name,
                "role": a.role,
                // 이번 세션의 시작 폴더(세션이 없으면 null). 캐릭터 프로필에는 작업 폴더가 없다.
                "cwd": session.and_then(|_| ctl.gate.sink().cwd_of(&a.id)),
                "hasStartupCommand": a.startup_command.as_ref().is_some_and(|c| !c.trim().is_empty()),
                "portrait": a.portrait_updated_at,
                "defaultCli": a.default_agent.as_ref().map(|w| w.cli.clone()),
                "defaultAgent": a.default_agent,
                "session": session.map(|(sid, st)| json!({ "sessionId": sid, "state": session_state_str(*st) })),
                "turn": turn,
                "asks": asks,
                "queue": queue,
                "work": super::work_progress::agent_work(&work_items, &a.id),
                "label": dash.label(&a.id),
                "cli": probe.cli,
                // 지금 터미널에서 에이전트 CLI가 도는가(`session::agent_cli`). 책상·휴게실을 가른다.
                "liveCli": ctl.agent_cli.current(&a.id),
                "atPrompt": probe.at_prompt,
                // 외형(웹 타워가 앱과 같은 생성 코드로 그린다). 올린 시트·미니미는 판만 싣고 그림은 `/api/agents/:id/sprite`·`minimi`.
                "appearance": {
                    "archetype": a.archetype,
                    "seed": a.seed,
                    "colors": a.colors,
                    "spriteUpdatedAt": a.sprite_updated_at,
                    "minimiUpdatedAt": a.minimi_updated_at,
                },
                "repo": repos.get(&a.id).cloned().unwrap_or_else(|| repo_json(None, "", "")),
                "scripts": repos.get(&a.id).and_then(|r| r["key"].as_str()).and_then(|k| script_counts.get(k)).copied().unwrap_or(0),
                "scriptAlert": script_alerts.get(&a.id).map(|r| json!({ "id": r.id, "label": r.label, "status": r.status, "endedAt": r.ended_at })),
                "proposals": proposal_counts.get(&a.id).copied().unwrap_or(0),
            })
        })
        .collect();
    let office_agent = {
        let session = live.get(OFFICE_AGENT_ID);
        let probe = probes.get(OFFICE_AGENT_ID).copied().unwrap_or_default();
        json!({
            "session": session.map(|(sid, st)| json!({ "sessionId": sid, "state": session_state_str(*st) })),
            "turn": session.and_then(|(sid, _)| ctl.turns.get(sid)),
            "asks": session.map(|(sid, _)| ctl.observer.permissions().list(sid)).unwrap_or_default(),
            "queue": ctl.chat_queue.view(ctl, OFFICE_AGENT_ID, session.map(|(sid, _)| sid.as_str())),
            "cli": probe.cli,
            "atPrompt": probe.at_prompt,
            "cwd": session.and_then(|_| ctl.gate.sink().cwd_of(OFFICE_AGENT_ID)),
            "label": dash.label(OFFICE_AGENT_ID),
            "opening": crate::office_agent::is_opening(),
            "error": crate::office_agent::last_error(),
            "proposals": office_proposal_count,
        })
    };
    let output_at = live
        .keys()
        .filter_map(|agent| ctl.manager.last_output_ms(agent).map(|ms| (agent.clone(), json!(ms))))
        .collect();
    LocalView { characters, office_agent, output_at }
}

/// 전사를 찾을 작업 폴더: 지금(없으면 마지막) 세션의 시작 폴더, 그것도 없으면 홈. 모르는 캐릭터면 None.
pub(crate) fn agent_cwd(ctl: &ControlContext, agent: &str) -> Option<String> {
    if !crate::types::is_office_agent_id(agent) && !ctl.store.load().agents.iter().any(|a| a.id == agent) {
        return None;
    }
    // Codex 전사는 작업 폴더로 찾는다.
    Some(ctl.manager.last_cwd_of(agent).unwrap_or_else(crate::session::manager::home_dir))
}

/// 대화 로그를 붙일 곳: 작업 폴더(`agent_cwd`)와 지금 터미널 세션. 세션이 바뀌면 로그 수집기가
/// 새로 붙어 앞 세션 대화를 지금 것처럼 보이지 않는다(`log::LogCache::read`).
pub(crate) fn agent_log_target(ctl: &ControlContext, agent: &str) -> Option<super::log::LogTarget> {
    let cwd = agent_cwd(ctl, agent)?;
    Some(log_target(cwd, ctl.gate.sink().session_mark(agent), ctl.agent_cli.current(agent)))
}

/// `cli`: 지금 터미널에서 도는 에이전트 CLI(`session::agent_cli`) — 그 CLI 전사만 붙인다.
pub(crate) fn log_target(cwd: String, mark: Option<(String, Option<u64>)>, cli: Option<&str>) -> super::log::LogTarget {
    let (session, started_ms) = mark.map_or((None, None), |(sid, at)| (Some(sid), at));
    super::log::LogTarget { cwd, session, started_ms, cli: cli.map(str::to_string) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repo_json_shapes() {
        let remote = ("/w/app".to_string(), Some("github.com/acme/app".to_string()));
        assert_eq!(repo_json(Some(&remote), "m1", "mac"), json!({ "key": "github.com/acme/app", "name": "acme/app", "kind": "remote" }));
        let local = ("/w/notes".to_string(), None);
        assert_eq!(repo_json(Some(&local), "m1", "mac"), json!({ "key": "local:m1:/w/notes", "name": "notes · mac", "kind": "local" }));
        assert_eq!(repo_json(None, "m1", "mac")["kind"], "none");
    }
}
