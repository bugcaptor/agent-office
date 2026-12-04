// src-tauri/src/session/agent_cli.rs
//
// 캐릭터 터미널에서 지금 에이전트 CLI(claude·codex·agy·pi·kilo…)가 실제로 도는가.
//
// 캐릭터는 두 상태뿐이다 — CLI가 도는 동안은 책상, 아니면 휴게실. 이 모듈은 그
// 판정을 살아 있는 캐릭터 세션마다 들고 있다가 바뀔 때 `agent-cli` 이벤트로 알린다.
//
// 판정 순서:
//   1. unix 포그라운드 샘플이 있으면: 포그라운드 그룹 == 셸 그룹이면 프롬프트(None).
//      아니면 그룹 리더와 직계 자식 명령줄로 CLI를 가린다(`cli_of_command`).
//      ps·pgrep을 띄우므로 그룹이 바뀔 때, 또는 CLI로 가렸으면 5초·못 가렸으면 2초마다만
//      다시 본다(서브셸의 CLI 자식은 그룹이 바뀐 뒤 조금 늦게 뜬다). 프롬프트에선 띄우지 않는다.
//   2. 그 밖(Windows ConPTY·샘플 없는 브로커 세션·가리지 못한 포그라운드, 예: kilo):
//      옵저버가 기록한 마지막 훅 CLI를 쓴다. 다만 이 세션이 마지막으로 프롬프트에 있던
//      시각보다 뒤에 받은 훅만 친다(CLI가 끝나고 프롬프트로 돌아왔으면 옛 훅은 버린다).
//      Windows 프롬프트 판정(`is_shell_prompt`)은 2초마다만 부른다.
//   3. 세션이 끝나거나 폐기되면 None.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;

use crate::observer::ObserverRuntime;
use crate::session::manager::SessionManager;
use crate::state::AppEvents;
use crate::types::{now_ms, AgentId, SessionId};

/// 감시 스레드 주기.
pub const TICK_MS: u64 = 1_000;
/// CLI로 가린 포그라운드를 다시 확인하는 간격.
pub const RECLASSIFY_KNOWN_MS: u64 = 5_000;
/// 아직 CLI로 못 가린 포그라운드를 다시 확인하는 간격(서브셸 자식이 늦게 뜬다).
pub const RECLASSIFY_UNKNOWN_MS: u64 = 2_000;
/// 포그라운드 샘플이 없는 세션(Windows 등)의 프롬프트 확인 간격.
pub const PROMPT_POLL_MS: u64 = 2_000;

/// 렌더러로 가는 `agent-cli` 이벤트·`get_agent_clis` 항목.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentCliEvent {
    pub agent_id: AgentId,
    pub cli: Option<String>,
}

/// 명령줄 → 에이전트 CLI 이름. `claude …`, `node /…/bin/codex …`,
/// `codex-aarch64-apple-darwin`, `/…/.local/bin/agy …`처럼 앞 두 토큰의 실행 파일 이름으로 본다.
pub(crate) fn cli_of_command(command: &str) -> Option<&'static str> {
    for token in command.split_whitespace().take(2) {
        let base = token.rsplit(['/', '\\']).next().unwrap_or(token);
        let base = base.strip_suffix(".exe").unwrap_or(base).to_ascii_lowercase();
        // pi는 node가 process.title을 `pi`로 바꿔 명령줄이 `pi`로 보인다.
        for cli in ["claude", "codex", "agy", "pi"] {
            if base == cli || base.starts_with(&format!("{cli}-")) {
                return Some(cli);
            }
        }
    }
    None
}

/// 포그라운드 그룹 하나를 가린다(블로킹 — ps·pgrep). 리더가 CLI가 아니면 직계 자식을 본다.
#[cfg(unix)]
fn classify_pgid(pgid: i32) -> Option<&'static str> {
    use crate::session::shell_activity::{foreground_child_commands, foreground_command};
    foreground_command(pgid)
        .as_deref()
        .and_then(cli_of_command)
        .or_else(|| foreground_child_commands(pgid).iter().find_map(|c| cli_of_command(c)))
}

#[cfg(not(unix))]
fn classify_pgid(_pgid: i32) -> Option<&'static str> {
    None
}

/// 한 틱의 포그라운드 관찰.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Foreground {
    /// 포그라운드 그룹 == 셸 그룹(프롬프트 대기).
    Prompt,
    /// 셸이 아닌 포그라운드 그룹.
    Job(i32),
    /// 샘플을 볼 수 없다(Windows·브로커 세션 등).
    Unsupported,
}

/// 세션 하나의 판정 상태 — 시계도 프로세스도 모른다(호출자가 관찰과 조회 함수를 준다).
#[derive(Debug, Default, Clone)]
pub struct CliState {
    /// 마지막으로 가린 포그라운드 그룹과 그 결과·시각.
    fg_pgid: Option<i32>,
    fg_cli: Option<&'static str>,
    classified_at: u64,
    /// 이 세션이 마지막으로 프롬프트에 있던 시각. 이보다 오래된 훅 기록은 버린다.
    last_prompt_at: u64,
    /// 샘플 없는 세션의 마지막 프롬프트 확인 시각.
    prompt_polled_at: u64,
}

impl CliState {
    /// 한 틱을 반영해 지금 도는 CLI를 돌려준다.
    /// - `classify`: 포그라운드 그룹 → CLI(ps·pgrep). 다시 볼 때만 부른다.
    /// - `prompt_check`: 샘플 없는 세션의 프롬프트 여부. `PROMPT_POLL_MS`마다만 부른다.
    /// - `hook`: 옵저버의 마지막 훅 기록(CLI, 받은 시각).
    pub fn step(
        &mut self,
        fg: Foreground,
        now: u64,
        classify: impl FnOnce(i32) -> Option<&'static str>,
        prompt_check: impl FnOnce() -> Option<bool>,
        hook: Option<(&'static str, u64)>,
    ) -> Option<&'static str> {
        match fg {
            Foreground::Prompt => {
                self.last_prompt_at = now;
                self.fg_pgid = None;
                self.fg_cli = None;
                return None;
            }
            Foreground::Job(pgid) => {
                let interval = if self.fg_cli.is_some() { RECLASSIFY_KNOWN_MS } else { RECLASSIFY_UNKNOWN_MS };
                if self.fg_pgid != Some(pgid) || now.saturating_sub(self.classified_at) >= interval {
                    self.fg_pgid = Some(pgid);
                    self.fg_cli = classify(pgid);
                    self.classified_at = now;
                }
                if let Some(cli) = self.fg_cli {
                    return Some(cli);
                }
            }
            Foreground::Unsupported => {
                self.fg_pgid = None;
                self.fg_cli = None;
                if self.prompt_polled_at == 0 || now.saturating_sub(self.prompt_polled_at) >= PROMPT_POLL_MS {
                    self.prompt_polled_at = now;
                    if prompt_check() == Some(true) {
                        self.last_prompt_at = now;
                    }
                }
            }
        }
        hook.filter(|&(_, at)| at > self.last_prompt_at).map(|(cli, _)| cli)
    }
}

struct Entry {
    session_id: SessionId,
    state: CliState,
    cli: Option<&'static str>,
}

/// 캐릭터별 지금 도는 CLI. 감시 스레드가 갱신하고 IPC·웹 상태판이 읽는다.
#[derive(Default)]
pub struct AgentCliTracker {
    /// 판정 상태(감시 스레드 전용). 틱 동안 ps·pgrep을 띄우며 쥐고 있다.
    entries: Mutex<HashMap<AgentId, Entry>>,
    /// 읽는 쪽이 보는 결과(CLI가 도는 캐릭터만). 틱 끝에 바뀐 것만 고쳐 읽기가 프로세스 조회를 기다리지 않는다.
    published: Mutex<HashMap<AgentId, &'static str>>,
}

/// 한 틱에 볼 세션 하나의 관찰 거리.
pub struct LiveSession<'a> {
    pub agent_id: &'a str,
    pub session_id: &'a str,
    pub fg: Foreground,
}

impl AgentCliTracker {
    pub fn new() -> Self {
        Self::default()
    }

    /// 캐릭터의 지금 CLI. 세션이 없거나 CLI가 안 돌면 None.
    pub fn current(&self, agent_id: &str) -> Option<&'static str> {
        self.published.lock().unwrap().get(agent_id).copied()
    }

    /// CLI가 도는 캐릭터 전부.
    pub fn snapshot(&self) -> Vec<AgentCliEvent> {
        let mut out: Vec<AgentCliEvent> = self
            .published
            .lock()
            .unwrap()
            .iter()
            .map(|(agent, cli)| AgentCliEvent { agent_id: agent.clone(), cli: Some(cli.to_string()) })
            .collect();
        out.sort_by(|a, b| a.agent_id.cmp(&b.agent_id));
        out
    }

    /// 한 틱: 살아 있는 세션들을 반영하고 바뀐 것만 돌려준다. 목록에 없는 캐릭터(세션 종료·폐기)는
    /// 지우고, CLI가 돌던 중이었으면 None으로 알린다. 세션 id가 바뀌면 새로 시작한다.
    pub fn tick(
        &self,
        live: &[LiveSession<'_>],
        now: u64,
        classify: &dyn Fn(i32) -> Option<&'static str>,
        prompt_check: &dyn Fn(&str) -> Option<bool>,
        hook: &dyn Fn(&str) -> Option<(&'static str, u64)>,
    ) -> Vec<AgentCliEvent> {
        let mut changes: Vec<(AgentId, Option<&'static str>)> = Vec::new();
        let mut entries = self.entries.lock().unwrap();
        entries.retain(|agent, e| {
            let alive = live.iter().any(|s| s.agent_id == agent && s.session_id == e.session_id);
            if !alive && e.cli.is_some() {
                changes.push((agent.clone(), None));
            }
            alive
        });
        for s in live {
            let entry = entries.entry(s.agent_id.to_string()).or_insert_with(|| Entry {
                session_id: s.session_id.to_string(),
                state: CliState::default(),
                cli: None,
            });
            let cli = entry.state.step(s.fg, now, classify, || prompt_check(s.agent_id), hook(s.session_id));
            if cli != entry.cli {
                entry.cli = cli;
                // 같은 틱 안에서 옛 세션의 None과 새 세션 값이 겹치면 마지막 값만 남긴다.
                changes.retain(|(agent, _)| agent != s.agent_id);
                changes.push((s.agent_id.to_string(), cli));
            }
        }
        drop(entries);
        let mut published = self.published.lock().unwrap();
        for (agent, cli) in &changes {
            match *cli {
                Some(cli) => published.insert(agent.clone(), cli),
                None => published.remove(agent),
            };
        }
        drop(published);
        changes
            .into_iter()
            .map(|(agent_id, cli)| AgentCliEvent { agent_id, cli: cli.map(str::to_string) })
            .collect()
    }
}

/// 감시 스레드를 띄운다(앱 수명 동안 돈다).
pub fn spawn_poller(
    tracker: Arc<AgentCliTracker>,
    manager: Arc<SessionManager>,
    observer: Arc<ObserverRuntime>,
    events: Arc<dyn AppEvents>,
) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(TICK_MS));
        let sessions: Vec<(AgentId, SessionId, Foreground)> = manager
            .live_agent_sessions()
            .into_iter()
            .filter(|(agent, _)| !crate::types::is_side_session_id(agent))
            .map(|(agent, sid)| {
                let fg = match manager.foreground_pgids(&agent) {
                    Some((shell, fg)) if shell == fg => Foreground::Prompt,
                    Some((_, fg)) => Foreground::Job(fg),
                    None => Foreground::Unsupported,
                };
                (agent, sid, fg)
            })
            .collect();
        let live: Vec<LiveSession<'_>> = sessions
            .iter()
            .map(|(agent, sid, fg)| LiveSession { agent_id: agent, session_id: sid, fg: *fg })
            .collect();
        let changes = tracker.tick(
            &live,
            now_ms(),
            &classify_pgid,
            &|agent| manager.is_shell_prompt(agent),
            &|sid| observer.session_cli_record(sid),
        );
        for ev in &changes {
            events.agent_cli(ev);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    fn never_classify(_: i32) -> Option<&'static str> {
        panic!("classify should not be called")
    }
    fn never_prompt() -> Option<bool> {
        panic!("prompt_check should not be called")
    }

    #[test]
    fn cli_of_command_reads_first_two_tokens() {
        assert_eq!(cli_of_command("claude --model opus"), Some("claude"));
        assert_eq!(cli_of_command("node /opt/homebrew/bin/codex -m gpt-5"), Some("codex"));
        assert_eq!(cli_of_command("npm test"), None);
    }

    #[test]
    fn prompt_clears_and_never_spawns() {
        let mut st = CliState::default();
        assert_eq!(st.step(Foreground::Job(7), 1_000, |_| Some("claude"), never_prompt, None), Some("claude"));
        // 프롬프트로 돌아오면 훅이 남아 있어도 None, 조회 함수는 부르지 않는다.
        assert_eq!(st.step(Foreground::Prompt, 2_000, never_classify, never_prompt, Some(("claude", 1_500))), None);
    }

    #[test]
    fn foreground_classification_wins_over_hook() {
        let mut st = CliState::default();
        let got = st.step(Foreground::Job(7), 1_000, |_| Some("codex"), never_prompt, Some(("claude", 900)));
        assert_eq!(got, Some("codex"));
    }

    #[test]
    fn reclassifies_only_on_pgid_change_or_interval() {
        let mut st = CliState::default();
        let calls = Cell::new(0);
        let classify = |_: i32| {
            calls.set(calls.get() + 1);
            Some("claude")
        };
        st.step(Foreground::Job(7), 1_000, classify, never_prompt, None);
        st.step(Foreground::Job(7), 2_000, classify, never_prompt, None);
        st.step(Foreground::Job(7), 5_999, classify, never_prompt, None);
        assert_eq!(calls.get(), 1);
        st.step(Foreground::Job(7), 6_000, classify, never_prompt, None);
        assert_eq!(calls.get(), 2);
        st.step(Foreground::Job(8), 6_500, classify, never_prompt, None);
        assert_eq!(calls.get(), 3);
    }

    #[test]
    fn unknown_foreground_rechecks_sooner_and_picks_up_late_child() {
        let mut st = CliState::default();
        assert_eq!(st.step(Foreground::Job(7), 1_000, |_| None, never_prompt, None), None);
        assert_eq!(st.step(Foreground::Job(7), 2_000, never_classify, never_prompt, None), None);
        assert_eq!(st.step(Foreground::Job(7), 3_000, |_| Some("claude"), never_prompt, None), Some("claude"));
    }

    #[test]
    fn unclassified_foreground_falls_back_to_fresh_hook() {
        let mut st = CliState::default();
        st.step(Foreground::Prompt, 1_000, never_classify, never_prompt, None);
        // kilo처럼 명령줄로 못 가리는 CLI: 프롬프트 이후 받은 훅이면 친다.
        assert_eq!(st.step(Foreground::Job(9), 2_000, |_| None, never_prompt, Some(("kilo", 1_500))), Some("kilo"));
        // 프롬프트 전에 받은 훅은 버린다.
        let mut st = CliState::default();
        st.step(Foreground::Prompt, 1_000, never_classify, never_prompt, None);
        assert_eq!(st.step(Foreground::Job(9), 2_000, |_| None, never_prompt, Some(("kilo", 900))), None);
    }

    #[test]
    fn unsupported_uses_hook_until_prompt_seen() {
        let mut st = CliState::default();
        // 샘플이 없으면 훅을 쓴다(프롬프트 확인은 첫 틱에 한 번).
        assert_eq!(st.step(Foreground::Unsupported, 1_000, never_classify, || Some(false), Some(("codex", 900))), Some("codex"));
        // 2초가 안 지났으면 다시 확인하지 않는다.
        assert_eq!(st.step(Foreground::Unsupported, 2_000, never_classify, never_prompt, Some(("codex", 900))), Some("codex"));
        // 프롬프트로 확인되면 그 전의 훅은 버린다.
        assert_eq!(st.step(Foreground::Unsupported, 3_000, never_classify, || Some(true), Some(("codex", 900))), None);
        // 그 뒤 새 훅이 오면 다시 친다.
        assert_eq!(st.step(Foreground::Unsupported, 4_000, never_classify, never_prompt, Some(("claude", 3_500))), Some("claude"));
        // 판정 불가(None)는 프롬프트로 치지 않는다.
        assert_eq!(st.step(Foreground::Unsupported, 5_000, never_classify, || None, Some(("claude", 3_500))), Some("claude"));
    }

    #[test]
    fn unsupported_without_hook_is_none() {
        let mut st = CliState::default();
        assert_eq!(st.step(Foreground::Unsupported, 1_000, never_classify, || None, None), None);
    }

    fn live<'a>(agent: &'a str, sid: &'a str, fg: Foreground) -> LiveSession<'a> {
        LiveSession { agent_id: agent, session_id: sid, fg }
    }

    #[test]
    fn tracker_emits_changes_only_and_exit_clears() {
        let t = AgentCliTracker::new();
        let classify = |_: i32| Some("claude");
        let prompt = |_: &str| None;
        let no_hook = |_: &str| None;
        let ch = t.tick(&[live("a", "s1", Foreground::Job(5))], 1_000, &classify, &prompt, &no_hook);
        assert_eq!(ch, vec![AgentCliEvent { agent_id: "a".into(), cli: Some("claude".into()) }]);
        assert_eq!(t.current("a"), Some("claude"));
        assert_eq!(t.snapshot().len(), 1);
        // 같은 값이면 알리지 않는다.
        let ch = t.tick(&[live("a", "s1", Foreground::Job(5))], 2_000, &classify, &prompt, &no_hook);
        assert!(ch.is_empty());
        // 세션이 사라지면 None.
        let ch = t.tick(&[], 3_000, &classify, &prompt, &no_hook);
        assert_eq!(ch, vec![AgentCliEvent { agent_id: "a".into(), cli: None }]);
        assert_eq!(t.current("a"), None);
        assert!(t.snapshot().is_empty());
    }

    #[test]
    fn tracker_resets_on_new_session_id() {
        let t = AgentCliTracker::new();
        let prompt = |_: &str| Some(false);
        let hook = |sid: &str| (sid == "s1").then_some(("codex", 10));
        let none = |_: i32| None;
        let ch = t.tick(&[live("a", "s1", Foreground::Unsupported)], 1_000, &none, &prompt, &hook);
        assert_eq!(ch[0].cli.as_deref(), Some("codex"));
        // 새 세션(훅 기록 없음)으로 바뀌면 옛 세션의 CLI는 사라진다 — 마지막 값 하나만 알린다.
        let ch = t.tick(&[live("a", "s2", Foreground::Unsupported)], 2_000, &none, &prompt, &hook);
        assert_eq!(ch, vec![AgentCliEvent { agent_id: "a".into(), cli: None }]);
    }

    #[test]
    fn event_serializes_camel_case_with_null() {
        let ev = AgentCliEvent { agent_id: "a".into(), cli: None };
        assert_eq!(serde_json::to_string(&ev).unwrap(), r#"{"agentId":"a","cli":null}"#);
    }
}
