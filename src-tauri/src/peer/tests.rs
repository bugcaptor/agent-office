use super::*;

fn party(m: &str, a: &str) -> Party {
    Party { machine_id: m.into(), machine_name: format!("{m}-name"), agent_id: Some(a.into()), agent_name: Some(a.into()) }
}

fn thread(id: &str, from: Party, to: Party, at: u64, outgoing: bool, incoming: bool) -> Thread {
    Thread { id: id.into(), from, to, text: "q".into(), reply: None, created_at: at, replied_at: None, depth: 1, outgoing, incoming, repo: None }
}

fn state() -> Arc<PeerState> {
    PeerState::new(None, "m1".into())
}

#[test]
fn asking_back_someone_who_waits_for_you_is_refused() {
    let p = state();
    let now = now_ms();
    // m2의 b가 m1의 a에게 물었다(a는 아직 답하지 않음).
    p.upsert(thread("p-in", party("m2", "b"), party("m1", "a"), now, false, true));
    assert_eq!(p.check_limits("a", &party("m2", "b"), now), Err("peer-reply-first: p-in".into()));
    // 다른 상대에게는 물을 수 있고, 깊이는 하나 늘어난다.
    assert_eq!(p.check_limits("a", &party("m3", "c"), now), Ok(2));
    // 답하면 풀린다.
    p.update("p-in", |t| t.reply = Some("ok".into()));
    assert_eq!(p.check_limits("a", &party("m2", "b"), now), Ok(1));
}

#[test]
fn depth_and_rate_limits() {
    let p = state();
    let now = now_ms();
    let mut deep = thread("p-deep", party("m2", "b"), party("m1", "a"), now, false, true);
    deep.depth = MAX_DEPTH;
    p.upsert(deep);
    assert_eq!(p.check_limits("a", &party("m3", "c"), now), Err(format!("peer-depth-limit: {MAX_DEPTH}")));
    // 오래된 받은 대화는 깊이에 넣지 않는다.
    assert_eq!(p.check_limits("a", &party("m3", "c"), now + DEPTH_WINDOW_MS + 1), Ok(1));

    let p = state();
    for i in 0..MAX_PAIR_PER_HOUR {
        p.upsert(thread(&format!("p-{i}"), party("m1", "a"), party("m2", "b"), now, true, false));
    }
    assert!(p.check_limits("a", &party("m2", "b"), now).unwrap_err().starts_with("peer-pair-limit"));
    assert_eq!(p.check_limits("a", &party("m2", "c"), now), Ok(1));
    // 한 시간이 지나면 다시 보낸다.
    assert_eq!(p.check_limits("a", &party("m2", "b"), now + HOUR_MS), Ok(1));
    for i in MAX_PAIR_PER_HOUR..MAX_SENDS_PER_HOUR {
        p.upsert(thread(&format!("p-{i}"), party("m1", "a"), party("m2", &format!("x{i}")), now, true, false));
    }
    assert!(p.check_limits("a", &party("m9", "z"), now).unwrap_err().starts_with("peer-rate-limit"));
    // 다른 에이전트는 따로 센다.
    assert_eq!(p.check_limits("other", &party("m9", "z"), now), Ok(1));
}

#[test]
fn same_machine_threads_merge_roles() {
    let p = state();
    let now = now_ms();
    p.upsert(thread("p-1", party("m1", "a"), party("m1", "b"), now, true, false));
    p.upsert(thread("p-1", party("m1", "a"), party("m1", "b"), now, false, true));
    let list = p.threads();
    assert_eq!(list.len(), 1);
    assert!(list[0].outgoing && list[0].incoming);
    // 받는 쪽만 지워도 보낸 쪽 기록은 남는다.
    p.remove_role("p-1", true);
    assert_eq!(p.threads().len(), 1);
    p.remove_role("p-1", false);
    assert!(p.threads().is_empty());
}

#[test]
fn replies_are_checked_against_the_thread() {
    let p = state();
    let now = now_ms();
    p.upsert(thread("p-1", party("m1", "a"), party("m2", "b"), now, true, false));
    let reply = |from: Party| json!({ "id": "p-1", "text": "done", "from": from });
    assert_eq!(p.receive_reply(&reply(party("m3", "b"))), Err("peer-thread-not-yours".into()));
    assert_eq!(p.receive_reply(&reply(party("m2", "c"))), Err("peer-thread-not-yours".into()));
    assert_eq!(p.receive_reply(&json!({ "id": "p-9", "text": "x", "from": party("m2", "b") })), Err("peer-thread-unknown".into()));
    assert_eq!(p.receive_reply(&reply(party("m2", "b"))), Ok(json!({})));
    assert_eq!(p.threads()[0].reply.as_deref(), Some("done"));
    assert_eq!(p.receive_reply(&reply(party("m2", "b"))), Err("peer-already-replied".into()));
}

#[test]
fn messages_provide_only_the_output_command_without_agent_or_reply_framing() {
    let t = thread("p-1", party("m1", "hana"), party("m2", "dori"), 0, true, false);
    let text = arrival_message(&t, std::path::Path::new("/tmp/bin/office-output"));
    assert!(text.starts_with("q\n\n"), "{text}");
    assert!(text.contains("Write your final result once with `/tmp/bin/office-output p-1"), "{text}");
    let lower = text.to_ascii_lowercase();
    for forbidden in ["agent office", "hana", "m1-name", "from ", "office-peer", "another agent", "not from the user", "reply", "sender"] {
        assert!(!lower.contains(forbidden), "should not contain {forbidden:?}: {text}");
    }
    let launch = launch_message();
    assert!(!launch.contains("Agent Office"), "{launch}");
    assert!(!launch.contains(" by "), "{launch}");
    assert!(!launch.to_ascii_lowercase().contains("another agent"), "{launch}");
    assert!(late_reply_message(&t, "ok").contains("from dori@m2-name]\nok"));
}

/// Windows의 `.cmd`는 인자를 첫 줄에서 자른다 — 여러 줄 결과가 첫 줄만 도착했다. 표준 입력으로 받게 안내한다.
#[test]
fn on_windows_the_output_goes_through_stdin() {
    let t = thread("p-1", party("m1", "hana"), party("m2", "dori"), 0, true, false);
    let shim = std::path::Path::new("C:\\tmp\\office-output.cmd");
    let win = super::arrival_message_for(&t, shim, true);
    assert!(win.contains("office-output.cmd p-1 -` passing the result on stdin"), "{win}");
    assert!(!win.contains("\"<result>\""), "{win}");
    assert!(!win.to_ascii_lowercase().contains("reply"), "{win}");
    assert!(!win.contains("hana"), "{win}");
    assert!(super::arrival_message_for(&t, shim, false).contains("office-output.cmd p-1 \"<result>\""));
}

#[test]
fn summary_keeps_what_agents_need() {
    let c = json!({
        "agentId": "a", "name": "hana", "role": "dev", "cwd": "/w",
        "session": { "sessionId": "s", "state": "running" },
        "turn": { "phase": "working", "since": 5, "message": "Bash: rm" },
        "cli": "claude", "atPrompt": false, "asks": [{}],
        "queue": { "items": [{ "id": "q1", "text": "first\nsecond" }] },
        "work": {}
    });
    let s = summary(&c, false);
    assert_eq!(s["phase"], "working");
    assert_eq!(s["session"], "running");
    assert_eq!(s["asks"], 1);
    assert_eq!(s["queued"], 1);
    assert!(s.get("queue").is_none());
    let d = summary(&c, true);
    assert_eq!(d["queue"][0], json!({ "id": "q1", "text": "first" }));
    assert_eq!(d["waitingFor"], "Bash: rm");
}

#[tokio::test]
async fn queue_reports_do_not_need_peer_talk_but_check_the_request() {
    // 에이전트끼리 대화가 꺼진 머신도 큐 실패 보고는 받는다(꺼짐 오류가 아니라 세션 넣기 단계까지 간다).
    let p = state();
    assert!(!p.config().enabled);
    let data = json!({ "agentId": "a", "text": "[Agent Office · work queue] failed" });
    assert_eq!(p.exec_local(QUEUE_REPORT_OP, data).await, Err("peer-not-ready".into()));
    assert_eq!(p.exec_local(QUEUE_REPORT_OP, json!({ "text": "x" })).await, Err("bad-request".into()));
    assert_eq!(p.exec_local(QUEUE_REPORT_OP, json!({ "agentId": "a" })).await, Err("bad-request".into()));
    // 빈 글은 넣지 않는다.
    assert!(p.deliver_queue_report("a", "  ").await.is_err());
}

#[test]
fn received_repo_opens_in_this_machines_checkout() {
    use crate::repo_registry::{RepoEntry, RepoKind};
    let tmp = tempfile::tempdir().unwrap();
    let (main, alt) = (tmp.path().join("app"), tmp.path().join("app-2"));
    std::fs::create_dir_all(&main).unwrap();
    std::fs::create_dir_all(&alt).unwrap();
    let entry = |id: &str, path: &std::path::Path, alternate: bool| RepoEntry {
        id: id.into(),
        key: "github.com/acme/app".into(),
        name: id.into(),
        path: path.to_string_lossy().into_owned(),
        remote_url: None,
        kind: RepoKind::Remote,
        order: 0.0,
        last_used_at: None,
        worktree: None,
        note: None,
        alternate,
    };
    let repos = vec![entry("r-main", &main, false), entry("r-alt", &alt, true)];
    let dir = |repo: Value| repo_dir(&repos, Some(&repo));
    let path = |p: &std::path::Path| Ok(Some(p.to_string_lossy().into_owned()));
    // 지정 없음·none은 책상 폴더.
    assert_eq!(repo_dir(&repos, None), Ok(None));
    assert_eq!(dir(json!({ "none": true })), Ok(None));
    // 같은 머신이 고른 체크아웃은 그대로, 다른 머신의 id·key만이면 기본 체크아웃.
    assert_eq!(dir(json!({ "key": "github.com/acme/app", "repoId": "r-alt" })), path(&alt));
    assert_eq!(dir(json!({ "key": "github.com/acme/app", "repoId": "r-elsewhere" })), path(&main));
    assert_eq!(dir(json!({ "key": "github.com/acme/app" })), path(&main));
    assert_eq!(dir(json!({ "key": "github.com/acme/other" })), Err("peer-repo-unknown: github.com/acme/other".into()));
    std::fs::remove_dir_all(&main).unwrap();
    assert_eq!(dir(json!({ "key": "github.com/acme/app" })), Err("peer-repo-missing: r-main".into()));
}
