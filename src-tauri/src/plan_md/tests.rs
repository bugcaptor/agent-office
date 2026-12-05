use super::*;

fn item(id: &str, title: &str, deps: &[&str], status: WorkStatus) -> WorkItem {
    WorkItem {
        id: id.into(), title: title.into(), body: format!("{title} body"), assignee_agent_id: None, last_assignee_agent_id: None, agent: None, status,
        order: 0.0, session_ids: vec![], last_error: None, depends_on: deps.iter().map(|d| d.to_string()).collect(),
        plan: false, max_follow_ups: None, permission_wait_minutes: None, auto_run: None, schedule: None,
        scheduled_from: None, repo: None, received: None, queue: None, queue_root: None, requester: None, attempt: None, retry_of: None, created_at: 0, updated_at: 0,
    }
}

fn board() -> Vec<WorkItem> {
    let mut a = item("t-a", "A", &[], WorkStatus::Done);
    a.order = 1.0;
    a.session_ids = vec!["s1".into()];
    let mut b = item("t-b", "B", &["t-a"], WorkStatus::Todo);
    b.order = 2.0;
    let mut c = item("t-c", "C", &["t-b"], WorkStatus::Todo);
    c.order = 3.0;
    let mut root = item("t-root", "Plan", &["t-c"], WorkStatus::Todo);
    root.plan = true;
    root.order = 4.0;
    root.body = "Plan memo".into();
    vec![a, b, c, root, item("t-other", "Other", &[], WorkStatus::Todo)]
}

fn members() -> Vec<(String, String)> {
    vec![("a1".into(), "Builder".into()), ("a2".into(), "Twin".into()), ("a3".into(), "Twin".into())]
}

fn run(text: &str, items: &[WorkItem], force: bool) -> Result<PlanChange, Vec<Issue>> {
    let doc = parse(text)?;
    let m = members();
    let empty = HashSet::new();
    resolve(&doc, items, &ResolveOpts { members: &m, accept_remote_ids: false, force, new_ids: &empty, pending: &empty })
}

fn codes(issues: &[Issue]) -> Vec<&str> {
    issues.iter().map(|i| i.code.as_str()).collect()
}

#[test]
fn template_parses_and_creates_a_plan() {
    for lang in ["ko", "en", "ja", "fr", "zh-Hans", "zh-Hant"] {
        let change = run(&template(lang), &[], false).unwrap_or_else(|e| panic!("{lang}: {e:?}"));
        assert!(change.created_plan);
        assert_eq!(change.creates.len(), 4);
        let ids: Vec<&str> = change.creates.iter().map(|c| c.id.as_str()).collect();
        // 둘째 단계는 첫 단계, 셋째(갈래)도 첫 단계를 기다리고 루트는 끝 단계 둘을 기다린다.
        assert_eq!(change.creates[1].depends_on, vec![ids[0]]);
        assert_eq!(change.creates[2].depends_on, vec![ids[0]]);
        let root = change.creates.last().unwrap();
        assert!(root.plan);
        assert_eq!(root.depends_on, vec![ids[1], ids[2]]);
    }
}

#[test]
fn rejects_missing_required_parts_with_lines() {
    let issues = parse("intro\n# \n\n## Step\n").unwrap_err();
    assert_eq!(codes(&issues), vec!["text-before-title", "empty-title", "empty-plan-memo"]);
    assert_eq!(issues[0].line, Some(1));
    let issues = parse("# Plan\n\nmemo\n").unwrap_err();
    assert_eq!(codes(&issues), vec!["no-steps"]);
    let issues = parse("no title at all").unwrap_err();
    assert!(codes(&issues).contains(&"missing-title"));
    let issues = parse("# A\n\nm\n\n# B\n\n## s\n").unwrap_err();
    assert_eq!(codes(&issues), vec!["multiple-titles"]);
}

#[test]
fn rejects_bad_metadata() {
    let text = "# P\n\n```plan\ncolor: red\nto: x\nto: y\n```\n\nmemo\n\n## S\n\n```step\ncli: vim\nmax-follow-ups: 500\nafter: bad id!\nkey: ok\n```\n\n## T\n\n```step\nmodel: opus\n```\n";
    let issues = parse(text).unwrap_err();
    assert_eq!(codes(&issues), vec!["unknown-key", "duplicate-key", "bad-cli", "bad-limit", "bad-id", "needs-cli"]);
    assert_eq!(issues[0].line, Some(4));
    let issues = parse("# P\n\n```step\nid: x\n```\n\nm\n\n## S\n").unwrap_err();
    assert_eq!(codes(&issues), vec!["wrong-meta-block"]);
    let issues = parse("# P\n\nm\n\n## S\n\n```step\nkey: k\n```\n\n## T\n\n```step\nkey: k\n```\n").unwrap_err();
    assert_eq!(codes(&issues), vec!["duplicate-step-key"]);
    let issues = parse("# P\n\nm\n\n## S\n\n```\nopen\n").unwrap_err();
    assert_eq!(codes(&issues), vec!["unclosed-fence"]);
}

#[test]
fn headings_in_fences_and_escaped_lines_stay_in_body() {
    let text = "# P\n\nmemo\n\\## not a step\n\n```\n## inside fence\n```\n\n<!-- dropped -->\n### sub\n\n## S\n\nbody\n";
    let doc = parse(text).unwrap();
    assert_eq!(doc.steps.len(), 1);
    assert_eq!(doc.root.body, "memo\n## not a step\n\n```\n## inside fence\n```\n\n### sub");
    // 다시 쓰면 같은 정의로 돌아온다.
    let again = parse(&render(&doc)).unwrap();
    assert_eq!(again.root.body, doc.root.body);
    assert_eq!(again.steps[0].body, "body");
}

#[test]
fn after_refs_keys_ids_and_board_tasks() {
    let text = "# P\n\nm\n\n## A\n\n```step\nkey: a\nafter: none\n```\n\n## B\n\n```step\nafter: t-other\n```\n\n## C\n\n```step\nafter: a, B\n```\n";
    // `B`는 키도 id도 아니다.
    let issues = run(text, &board(), false).unwrap_err();
    assert_eq!(codes(&issues), vec!["unknown-after"]);
    let text = text.replace("after: a, B", "after: a");
    let change = run(&text, &board(), false).unwrap();
    let a = &change.creates[0].id;
    assert_eq!(change.creates[1].depends_on, vec!["t-other"]);
    assert_eq!(&change.creates[2].depends_on, &vec![a.clone()]);
    let root = change.creates.last().unwrap();
    assert_eq!(root.depends_on.len(), 2);
}

#[test]
fn rejects_cycles_and_self_waits() {
    let text = "# P\n\nm\n\n## A\n\n```step\nkey: a\nafter: b\n```\n\n## B\n\n```step\nkey: b\nafter: a\n```\n";
    assert_eq!(codes(&run(text, &[], false).unwrap_err()), vec!["cycle"]);
    let text = "# P\n\nm\n\n## A\n\n```step\nkey: a\nafter: a\n```\n";
    assert_eq!(codes(&run(text, &[], false).unwrap_err()), vec!["self-after"]);
}

#[test]
fn assignees_resolve_by_name_or_id() {
    let text = "# P\n\n```plan\nto: Builder\n```\n\nm\n\n## A\n\n```step\nto: Twin\n```\n\n## B\n\n```step\nto: Nobody\n```\n";
    let issues = run(text, &[], false).unwrap_err();
    assert_eq!(codes(&issues), vec!["ambiguous-assignee", "unknown-assignee"]);
    let text = text.replace("to: Twin", "to: a2").replace("to: Nobody", "to:");
    let change = run(&text, &[], false).unwrap();
    assert_eq!(change.creates[0].assignee_agent_id.as_deref(), Some("a2"));
    assert_eq!(change.creates[1].assignee_agent_id, None);
    assert_eq!(change.creates[2].assignee_agent_id.as_deref(), Some("a1"));
}

#[test]
fn export_round_trips_without_changes() {
    let mut items = board();
    items[2].assignee_agent_id = Some("a1".into());
    items[2].agent = Some(WorkAgent { cli: WorkCli::Codex, model: Some("gpt".into()), effort: None });
    items[1].body = "## heading in body\n<!-- kept -->\nline".into();
    let text = export("t-root", &items, &members()).unwrap();
    assert!(text.contains("to: Builder"));
    assert!(text.contains("status: done"));
    assert!(text.contains("\\## heading in body"));
    let change = run(&text, &items, false).unwrap();
    assert!(change.is_noop(), "{change:?}");
    assert_eq!(change.unchanged, 4);
    assert_eq!(export("t-other", &items, &members()).unwrap_err().code, "not-a-plan");
}

#[test]
fn update_edits_adds_and_deletes_todo_steps() {
    let items = board();
    let text = export("t-root", &items, &members()).unwrap();
    // C를 빼고 B 본문을 고치고 새 단계를 붙인다.
    let cut = text.find("## C").unwrap();
    let mut edited = text[..cut].replace("B body", "B changed");
    edited.push_str("## D\n\nnew step\n");
    let change = run(&edited, &items, false).unwrap();
    assert!(!change.created_plan);
    assert_eq!(change.deletes.iter().map(|d| d.id.as_str()).collect::<Vec<_>>(), vec!["t-c"]);
    let d = &change.creates[0];
    assert_eq!(d.depends_on, vec!["t-b"]);
    let root = change.updates.iter().find(|u| u.id == "t-root").unwrap();
    assert_eq!(root.patch["dependsOn"], json!([d.id]));
    let b = change.updates.iter().find(|u| u.id == "t-b").unwrap();
    assert_eq!(b.fields, vec!["body"]);
}

#[test]
fn history_steps_need_force_and_running_step_is_locked() {
    let mut items = board();
    let text = export("t-root", &items, &members()).unwrap();
    let edited = text.replace("A body", "A changed");
    assert_eq!(codes(&run(&edited, &items, false).unwrap_err()), vec!["history-step"]);
    assert!(run(&edited, &items, true).is_ok());
    // 빼는 것도 같다.
    let start = text.find("## A").unwrap();
    let end = text.find("## B").unwrap();
    let removed = format!("{}{}", &text[..start], &text[end..]);
    assert_eq!(codes(&run(&removed, &items, false).unwrap_err()), vec!["history-step"]);
    // 진행 중 단계는 force로도 못 바꾼다. 대기 단계·루트는 바꿀 수 있다.
    items[3].auto_run = Some(json!({ "state": "running", "currentId": "t-b", "log": [] }));
    let edited = text.replace("B body", "B changed");
    let issues = run(&edited, &items, true).unwrap_err();
    assert_eq!(codes(&issues), vec!["current-step"]);
    assert!(issues[0].message.contains("office-task edit t-b"));
    let edited = text.replace("C body", "C changed").replace("Plan memo", "New memo");
    assert!(run(&edited, &items, false).is_ok());
}

#[test]
fn ids_must_belong_to_the_plan() {
    let items = board();
    let text = "# P\n\n```plan\nid: t-root\n```\n\nm\n\n## A\n\n```step\nid: t-other\n```\n\n## B\n\n```step\nid: t-zzz\n```\n";
    assert_eq!(codes(&run(text, &items, false).unwrap_err()), vec!["not-in-plan", "unknown-id"]);
    let text = "# P\n\n```plan\nid: t-other\n```\n\nm\n\n## A\n";
    assert_eq!(codes(&run(text, &items, false).unwrap_err()), vec!["not-plan-root"]);
}

#[test]
fn inbox_request_keeps_cli_ids_and_replays_as_noop() {
    let doc = parse(&template("en")).unwrap();
    let change = run(&template("en"), &[], false).unwrap();
    let request = inbox_request(&doc, &change, false);
    let (head, body) = request.split_once("---\n# ").map(|(h, b)| (h, format!("# {b}"))).unwrap();
    assert!(head.contains(&format!("plan-import: {}", change.root_id)));
    let new: HashSet<String> = change.creates.iter().map(|c| c.id.clone()).collect();
    let m = members();
    let empty = HashSet::new();
    let opts = ResolveOpts { members: &m, accept_remote_ids: false, force: false, new_ids: &new, pending: &empty };
    let again = resolve(&parse(&body).unwrap(), &[], &opts).unwrap();
    let ids = |c: &PlanChange| c.creates.iter().map(|c| c.id.clone()).collect::<Vec<_>>();
    assert_eq!(ids(&again), ids(&change));
}
