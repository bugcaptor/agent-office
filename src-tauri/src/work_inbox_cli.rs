//! `agent-office task` 오프라인 서브커맨드.
//! GUI·tokio 없이 수신함에 파일 하나를 원자적으로 쓰거나(`--list`) 저장된 업무 목록을
//! 읽는다. control 서버와 토큰이 필요 없어 CLI 제어가 꺼져 있어도 동작한다.

use crate::persistence::work_inbox::{forbidden_control, parse_after, parse_handoff_minutes, parse_time_limit, parse_usage_limit, QueueTimeLimit, QueueUsageLimits, QUEUE_TIME_LIMIT_MAX, QUEUE_TIME_LIMIT_MIN, USAGE_LIMIT_DEFAULT, USAGE_LIMIT_MAX, USAGE_LIMIT_MIN, schedule_at, schedule_every, valid_task_id, QueueRequest, RunLimitsPatch, MAX_BYTES, MAX_QUEUE_ATTEMPTS, QUEUE_REJECT_RETRY_LIMIT, QUEUE_REQUESTER_TRIGGER, STATUSES};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

const USAGE: &str = "usage: office-task [--host | --local] <command> [args]
       office-task add [--repo <repo>] [--after <id>]... [--plan] [--at <when> | --every <rule>] <title> [body | -]
       office-task add [--repo <repo>] --start --to <name> [--restart] <title> [body | -]
       office-task add --queue <queue root id> [--retry-of <id>] <title> [body | -]
       office-task add --make-queue [--repo <repo>] [--usage-guard on|off]
                   [--usage-limit-5h <50-100|default>] [--usage-limit-week <50-100|default>]
                   [--time-limit <5-1440 minutes>] [--handoff-before <minutes>] <title> [body | -]
       office-task start <id> --to <name | machine:name> [--restart]
       office-task repos list | repos show <repo> | repos add <folder> | repos remove <repo>
       office-task list [--all]
       office-task show <id> [--json]
       office-task edit <id> [--title <title>] [--body <body | ->] [--repo <repo>]
                   [--status todo|in_progress|review|done] [--plan | --no-plan]
                   [--after <id>... | --no-after | --add-after <id>... --remove-after <id>...]
                   [--at <when> | --every <rule> | --no-schedule]
                   [--make-queue | --remove-queue] [--queue-off] [--usage-guard on|off]
                   [--usage-limit-5h <50-100|default>] [--usage-limit-week <50-100|default>]
                   [--time-limit <5-1440 minutes|off>] [--handoff-before <minutes>]
       office-task done <id>...
       office-task delete <id>...
       office-task report <id> [text | -]
       office-task import [--force] [--dry-run] <file.md | ->
       office-task export <id> [--out <file.md>]
       office-task template
       office-task discuss --moderator <name|id> --with <name|id>... [options] <topic> [context | -]
       office-task roles | role-add <name> --stance <stance> [options] | role-edit <role> [options] | role-delete <role>...
       office-task trigger <queue root id> set|show|off|test [options]
Only add creates a task; any other first word that is not a command is an error, so a mistyped command
never creates one. add prints the new task id. Pass it to --after to make a later task wait for this one.
A task belongs to a repository and has no assignee: who works on it is chosen when it starts.
--repo <repo> accepts a registered checkout's name, ID or path, a remote URL (uses its default checkout),
. (the checkout of the folder you run this in) or none (no repository: it starts in the character's desk folder ~/AgentOffice/<name>). Without --repo, add uses the repository
of the folder you run it in, or none with a warning when that folder is not registered (repos list shows them;
repos add <folder> registers one). Steps and queue requests inherit their plan's or queue's repository.
start <id> --to <name> starts a task now: the app opens that character's session in the task's repository
and sends the task. A plan root starts its auto-run with that character as the runner (when the app allows
auto-run from the CLI). If the character's CLI is already running, start refuses unless you add --restart,
which ends that session and starts a fresh one; it always refuses while a person's unsent input is in the
terminal. It warns when another character works in the same repository. add --start --to does both at once.
start needs the app running and is fine on your own judgment when the user or the task asks for the work.
repos list shows the registered repositories, with the short note a person left on that folder (what the clone is
for); repos show <repo> shows who works there, its open tasks and memo.
repos add <folder> registers the git repository holding that folder as the top floor; repos remove <repo> takes
one out of the registry (its folder and tasks stay). Change the registry only when the user asks.
edit --after replaces all prerequisites; --add-after/--remove-after change them one by one.
--plan makes the task a plan root: it holds only the plan memo, and auto-run runs the tasks it
waits on, never the root itself. It needs --after. A root without --plan is run as the last step.
Each plan step runs in a fresh session that gets only the plan memo and the previous step's handoff.
Group work that shares files and findings into one step (warm context, prompt cache); split where the
goal or code area changes, where one session would fill up, or where a result needs checking first.
On add or edit, --max-follow-ups <0..99|inherit> and --permission-wait-minutes <1..1440|inherit>
set the auto-run limits. A task inherits unspecified limits from the running plan.
--at \"YYYY-MM-DD HH:MM\" schedules one run of the task at that local time. --every <rule> makes the
task a recurring template that is copied and run each time: 30m, 2h or 1d (interval), daily@HH:MM, or
mon,wed@HH:MM (also weekdays@HH:MM). A plan root template runs its whole plan with auto-run.
Schedules made here start turned off; a person turns them on in the app and picks who runs them. Changing one
turns it off.
--make-queue makes a work queue root: its body is the standing instruction for the requests. On add it makes a
new one; on edit it turns an existing task into one (not a done, plan, scheduled or received task). A queue you
make starts turned off; only a person turns it on in the app and picks the character that runs its requests.
You can make, configure and turn off queues: edit the body, --repo and --usage-guard (wait for
the subscription limit window, on by default), --queue-off, and --remove-queue (turned off, no requests).
--usage-limit-5h and --usage-limit-week set where the usage guard stops: when the window's usage plus the
next request would cross that percentage, the queue waits for the reset (default 95; 5h also covers
per-model 5-hour windows, week also per-model weekly and monthly ones).
--time-limit sets how long one request may run, counted from when it is sent (off by default). --handoff-before
minutes before the deadline (default 10, at most half the limit) the worker's terminal is told to stop at a safe
point and report failed with a handoff; past the deadline the session is stopped and the request fails with the
handoff attached. A --retry-of request starts with the previous try's report. Neither turns a queue off.
--queue <id> adds a request to a work queue: its character runs the requests one by one in arrival order,
each in a fresh session, and records you as the requester. The result always comes back to your session: the worker's report when it is done, the reason
when it fails (show <id> shows a failure too); fix a failed one and add it again with --retry-of <failed id>. A request is tried at most 3 times; a fourth is refused and a person is told.
--queue takes no --repo, --after, --plan, --start, schedule or limits. Changing a turned-on queue root's body or
repository here turns it off; tell the user it waits for them to turn it on again.
trigger attaches a script to a work queue that the app runs on a schedule; its output becomes requests
(office-task trigger --help).
report leaves the auto-run report for a task; writing it again replaces it.
import, export and template work with a whole plan as one Markdown document (office-task import --help).
show --json prints the stored task as JSON, including its auto-run state.
discuss creates a ready team discussion that a person starts in the app (office-task discuss --help).
roles lists the discussion roles; role-add, role-edit and role-delete change them (office-task roles --help).
--host first uses the board of the Agent Office host this machine is linked to (as a client); --local
first uses this machine's board. In a session running a task received from the host, the host's board is
the default; otherwise use --host only when the user asks. start and repos always use this machine's app.
Leave a task when the user asks you to note something for later, or for follow-up outside the current scope.
done and delete only on the user's instruction. When an auto-run prompt asks for a report, write it with
report before your turn ends.
Outside an Agent Office session the default app data folder is used.
";

/// 플랜 마크다운(`import`·`export`·`template`)의 도움말. 세션 안내문에는 이 도움말을 읽으라는 한 줄만 둔다.
const PLAN_HELP: &str = "usage: office-task import [--force] [--dry-run] <file.md | ->
       office-task export <plan root id> [--out <file.md>]
       office-task template
A plan is one Markdown document. Start from `office-task template`, or `office-task export <id>` to change one.
  # <title>      the plan root. Its text is the plan memo: every step gets it, so write the goal, context and
                 when it is done. It holds no work and cannot be empty.
  ## <title>     a step (at least one). Each step waits on the step before it, in document order.
  ```plan / ```step right under a title: key: value lines (only repo on the root is required).
    id                    present: update that task (export writes it); leave it out for new tasks
    repo                  (root: required) the plan's repository: a registered repository's name, key or git
                          remote URL, . (the folder you import from) or none; (steps) only to work elsewhere
    cli, model, effort    claude, codex, agy, kilo or pi; model and effort need cli
    max-follow-ups        0..99, or inherit
    permission-wait-minutes  1..1440, or inherit
    key                   (steps) a name other steps use in after
    after                 (steps) keys or ids of steps in this document, or ids of board tasks, comma separated;
                          none waits on nothing. Use it only for branches; order already chains the steps.
  ### and deeper headings, lists and code blocks stay in a step's text. Put \\ before a line that starts with
  # or ##. HTML comments outside code blocks are dropped. status, auto-run and ```handoff are read-only notes.
Size steps by context: each step starts a fresh session with only the plan memo and the previous step's handoff.
Keep work that reads the same files or builds on the same findings in one step (warm context, prompt cache);
split where the goal or code area changes, where one session would fill up, or where a result should be checked
before going on. Each step should end in a state its handoff can describe in a few lines.
import checks everything first: every problem is listed with its line and nothing is written. --dry-run only
checks and prints what would change. A document with ids updates that plan: steps it leaves out are deleted,
steps that already ran (sent before) need --force to change or remove, and the step auto-run is running now is
never changed (use office-task edit or report, or pause the plan). A plan has no assignee: one runner, picked
when it starts (office-task start <root id> --to <name>, or the app), runs every step; a to key is ignored with
a warning. Schedule is not in the document; set it with office-task edit, and an update keeps it. import waits
up to 15 s for the app to apply it and says whether it was applied or rejected.
";

/// 실행 환경. 테스트가 프로세스 env를 건드리지 않도록 값으로 받는다.
#[derive(Default)]
pub struct TaskEnv {
    pub work_inbox: Option<PathBuf>,
    pub app_data: Option<PathBuf>,
    pub agent_id: Option<String>,
    /// 이 세션 id(`AGENT_OFFICE_SESSION`). 호스트에서 받은 업무를 실행하는 세션이면 호스트 보드를 쓴다.
    pub session_id: Option<String>,
    /// `import`가 앱이 반영할 때까지 기다리는 시간(ms). 0이면 쓰고 바로 끝난다(테스트).
    pub apply_wait_ms: u64,
    /// 이 머신의 앱 데이터 폴더와 캐릭터 id. 호스트 보드를 써도 큐 요청자 표시(`캐릭터@머신`)는 여기서 만든다.
    pub home: Option<(PathBuf, String)>,
    /// 이 머신 이름. None이면 필요할 때 읽는다(테스트는 값을 준다).
    pub machine_name: Option<String>,
    /// 큐 트리거가 요청을 넣을 때 그 큐 이름(요청자 `트리거 · <이름>`). 앱 안에서만 채운다(`add_trigger_request`).
    pub trigger_label: Option<String>,
    /// 명령을 부른 폴더(`--repo` 생략·`.`의 기준).
    pub cwd: Option<PathBuf>,
    /// 이 머신의 앱 데이터 폴더(저장소 등록부·`start` 요청). 호스트 보드를 써도 이 머신 것이다. None이면 `data_dir`.
    pub local_data: Option<PathBuf>,
}
impl TaskEnv {
    fn from_process() -> Self {
        let var = |name| std::env::var_os(name).filter(|v| !v.is_empty());
        Self {
            work_inbox: var("AGENT_OFFICE_WORK_INBOX").map(PathBuf::from),
            // 앱 밖(외부 에이전트·스크립트)에서는 앱의 기본 데이터 폴더를 쓴다.
            app_data: var("AGENT_OFFICE_APP_DATA").map(PathBuf::from)
                .or_else(|| var("AGENT_OFFICE_WORK_INBOX").is_none().then(crate::control::client::default_app_data).flatten()),
            agent_id: var("AGENT_OFFICE_AGENT_ID").map(|v| v.to_string_lossy().into_owned()),
            session_id: var("AGENT_OFFICE_SESSION").map(|v| v.to_string_lossy().into_owned()),
            apply_wait_ms: 15_000,
            home: None,
            machine_name: None,
            trigger_label: None,
            cwd: std::env::current_dir().ok(),
            local_data: None,
        }.with_home()
    }
    fn with_home(mut self) -> Self {
        self.home = self.data_dir().zip(self.agent_id.clone());
        self.local_data = self.data_dir();
        self
    }
    /// 이 머신의 앱 데이터 폴더(등록부·앱 요청).
    fn local_dir(&self) -> Option<PathBuf> {
        self.local_data.clone().or_else(|| self.data_dir())
    }
    /// 이 머신의 저장소 등록부(층 순서). 앱 데이터를 모르거나 읽지 못하면 Err.
    fn repos(&self) -> Result<Vec<crate::repo_registry::RepoEntry>, String> {
        let dir = self.local_dir().ok_or("AGENT_OFFICE_APP_DATA is not set")?;
        crate::repo_registry::RepoStore::new(&dir).list()
    }
    /// 큐 요청자 표시 `캐릭터@머신`. 이름을 모르면 None.
    fn requester_label(&self) -> Option<String> {
        let (dir, agent) = self.home.as_ref()?;
        let name = load_profiles(dir)?.into_iter().find(|(id, _)| id == agent)?.1;
        let machine = self.machine_name.clone().unwrap_or_else(crate::webdash::computer_name);
        let label = if machine.trim().is_empty() { name } else { format!("{name}@{}", machine.trim()) };
        Some(label.chars().filter(|c| !c.is_control()).collect())
    }
    /// 머신 연동 클라이언트의 호스트 보드(사본과 그 수신함). 호스트 보드를 받은 적이 없으면 None.
    /// 담당 기본값(이 캐릭터)은 호스트가 아는 원격 id(`기기id:캐릭터id`)로 바꾼다.
    fn host_board(&self) -> Option<TaskEnv> {
        let app_data = self.app_data.clone().or_else(|| self.work_inbox.as_ref().and_then(|i| i.parent().map(Path::to_path_buf)))?;
        let board = crate::link::work::host_board_dir(&app_data);
        let info: serde_json::Value = serde_json::from_slice(&std::fs::read(board.join(crate::link::work::HOST_INFO_FILE)).ok()?).ok()?;
        let device = info.get("deviceId").and_then(|v| v.as_str()).filter(|d| !d.is_empty())?;
        Some(TaskEnv {
            work_inbox: Some(crate::link::work::host_board_inbox(&app_data)),
            agent_id: self.agent_id.as_ref().map(|a| format!("{device}:{a}")),
            app_data: Some(board),
            session_id: self.session_id.clone(),
            apply_wait_ms: self.apply_wait_ms,
            home: self.home.clone(),
            machine_name: self.machine_name.clone(),
            trigger_label: None,
            cwd: self.cwd.clone(),
            local_data: self.local_dir(),
        })
    }
    /// 이 세션이 호스트에서 받은 업무를 실행하는가(`link-received.json`).
    fn runs_received_task(&self) -> bool {
        let (Some(session), Some(app_data)) = (self.session_id.as_deref(), self.app_data.clone().or_else(|| self.work_inbox.as_ref().and_then(|i| i.parent().map(Path::to_path_buf)))) else { return false };
        std::fs::read(app_data.join(crate::link::work::RECEIVED_FILE)).ok()
            .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
            .is_some_and(|v| v.pointer(&format!("/sessions/{}", session.replace('~', "~0").replace('/', "~1"))).is_some())
    }
    fn inbox(&self) -> Option<PathBuf> {
        self.work_inbox.clone().or_else(|| self.app_data.as_ref().map(|dir| dir.join("work-inbox")))
    }
    /// 업무 목록(`work-items.json`)이 있는 앱 데이터 폴더. 수신함은 그 바로 아래다.
    fn data_dir(&self) -> Option<PathBuf> {
        self.app_data.clone().or_else(|| self.work_inbox.as_ref().and_then(|inbox| inbox.parent().map(Path::to_path_buf)))
    }
}


pub fn run(args: Vec<String>) -> i32 {
    let now = chrono::Utc::now();
    run_with(&args, &TaskEnv::from_process(), &mut std::io::stdin(), &mut std::io::stdout(), &mut std::io::stderr(), now)
}

pub fn run_with(
    args: &[String],
    env: &TaskEnv,
    stdin: &mut dyn Read,
    out: &mut dyn Write,
    err: &mut dyn Write,
    now: chrono::DateTime<chrono::Utc>,
) -> i32 {
    // 보드 고르기: `--host`는 호스트 보드, `--local`은 이 머신 보드. 명령 앞이나 바로 뒤에 둔다. 둘 다 없으면
    // 호스트에서 받은 업무를 실행하는 세션만 호스트 보드를 쓴다. 토의·역할은 늘 이 머신 것이다.
    let mut choice = None;
    let mut args = args;
    let mut take_board = |args: &mut &[String]| match args.first().map(String::as_str) {
        Some("--host") => { choice = Some(true); *args = &args[1..]; }
        Some("--local") => { choice = Some(false); *args = &args[1..]; }
        _ => {}
    };
    take_board(&mut args);
    let Some((first, rest)) = args.split_first() else { return usage_error(err, "missing command") };
    let Some(command) = command_name(first) else {
        if ADD_FLAGS.contains(&first.as_str()) {
            return usage_error(err, &format!("{first} belongs to add; to create a task run: office-task add {first} ..."));
        }
        return usage_error(err, &format!("unknown command {first:?}; to create a task run: office-task add <title> [body | -]"));
    };
    let mut args = rest;
    take_board(&mut args);
    if command == "help" { let _ = out.write_all(USAGE.as_bytes()); return 0; }
    // 트리거는 이 머신에만 저장하고 이 머신 보드의 큐에만 붙는다. 시작·저장소는 이 머신 앱에 묻는다.
    let board_command = !matches!(command, "discuss" | "roles" | "role-add" | "role-edit" | "role-delete" | "trigger" | "start" | "repos");
    if choice == Some(true) && matches!(command, "start" | "repos") {
        return usage_error(err, &format!("{command} uses this machine's app and its repositories; drop --host"));
    }
    let host = match choice {
        Some(true) => match env.host_board() {
            Some(host) => Some(host),
            None => return fail(err, "--host: this machine has no host board; link it to an Agent Office host as a client (Settings › Machine link) first"),
        },
        Some(false) => None,
        None if board_command && env.runs_received_task() => env.host_board(),
        None => None,
    };
    let env = match &host {
        Some(host) if board_command => host,
        _ => env,
    };
    let wants_help = args.first().is_some_and(|a| matches!(a.as_str(), "-h" | "--help"));
    if wants_help && matches!(command, "import" | "export" | "template") { let _ = out.write_all(PLAN_HELP.as_bytes()); return 0; }
    if wants_help && board_command { let _ = out.write_all(USAGE.as_bytes()); return 0; }
    if command == "trigger" {
        let trigger = crate::queue_trigger::cli::Env { app_data: env.data_dir(), agent_id: env.agent_id.clone(), cwd: std::env::current_dir().ok() };
        return crate::queue_trigger::cli::run(args, &trigger, stdin, out, err);
    }
    match command {
        "add" => add(args, env, stdin, out, err, now),
        "start" => start(args, env, out, err),
        "repos" => repos(args, env, out, err),
        "list" => match args {
            [] => list(env, false, out, err),
            [all] if all == "--all" => list(env, true, out, err),
            _ => usage_error(err, "list takes only --all"),
        },
        "show" => match args {
            [id] => show(id, false, env, out, err),
            [id, flag] | [flag, id] if flag == "--json" => show(id, true, env, out, err),
            _ => usage_error(err, "show takes one task id (and optionally --json)"),
        },
        "done" => done(args, env, out, err, now),
        "delete" => delete(args, env, out, err, now),
        "edit" => edit(args, env, stdin, out, err, now),
        "report" => report(args, env, stdin, err),
        "import" => import(args, env, host.is_some(), stdin, out, err, now),
        "export" => export(args, env, out, err),
        "template" => match args {
            [] => template(env, out),
            _ => usage_error(err, "template takes no arguments"),
        },
        "discuss" => {
            let create = crate::discussion_cli::CreateEnv {
                inbox: env.inbox(),
                data_dir: env.data_dir(),
                agent_id: env.agent_id.clone(),
                cwd: std::env::current_dir().ok(),
            };
            crate::discussion_cli::create(args, &create, stdin, out, err, now)
        }
        _ => {
            let roles = crate::role_cli::RoleEnv { inbox: env.inbox(), data_dir: env.data_dir(), agent_id: env.agent_id.clone() };
            crate::role_cli::run(command, args, &roles, stdin, out, err, now)
        }
    }
}

/// 명령 이름. 예전 `--list` 같은 대시 형태도 받는다(이미 그 안내를 읽은 세션용). 만들기는 대시 없는 `add`뿐이다.
fn command_name(arg: &str) -> Option<&'static str> {
    if matches!(arg, "-h" | "--help") { return Some("help"); }
    let (name, legacy) = match arg.strip_prefix("--") { Some(name) => (name, true), None => (arg, false) };
    COMMANDS.iter().copied().find(|c| *c == name).filter(|c| !legacy || *c != "add")
}

const COMMANDS: [&str; 19] = ["add", "start", "repos", "list", "show", "edit", "done", "delete", "report", "import", "export", "template", "discuss", "roles", "role-add", "role-edit", "role-delete", "trigger", "help"];
/// 예전 만들기 옵션. 명령 없이 쓰면 `add`를 앞에 두라고 알린다.
const ADD_FLAGS: [&str; 13] = ["--to", "--unassigned", "--repo", "--start", "--after", "--plan", "--at", "--every", "--max-follow-ups", "--permission-wait-minutes", "--queue", "--retry-of", "--"];

/// 업무에 담당 칸이 없다는 안내(`--to`·`--unassigned`를 거절할 때).
const NO_ASSIGNEE: &str = "a task has no assignee: who works on it is chosen when it starts. Start it with office-task start <id> --to <name>, or add and start at once with office-task add --start --to <name> <title> [body | -]";

/// `add`: 새 업무 파일 하나를 수신함에 쓰고 id를 출력한다. `--start`면 앱이 가져간 뒤 바로 시작한다.
fn add(args: &[String], env: &TaskEnv, stdin: &mut dyn Read, out: &mut dyn Write, err: &mut dyn Write, now: chrono::DateTime<chrono::Utc>) -> i32 {
    let mut to: Option<String> = None;
    let (mut start, mut restart) = (false, false);
    let mut repo_spec: Option<String> = None;
    let mut after: Vec<String> = vec![];
    let mut plan = false;
    let mut limits = RunLimitsPatch::default();
    let mut schedule: Option<String> = None;
    let (mut queue, mut retry_of): (Option<String>, Option<String>) = (None, None);
    let (mut make_queue, mut usage_guard): (bool, Option<bool>) = (false, None);
    let mut usage_limits: Option<QueueUsageLimits> = None;
    let mut time_limit: Option<QueueTimeLimit> = None;
    let mut positional = vec![];
    let mut iter = args.iter();
    while let Some(arg) = iter.next() {
        match arg.as_str() {
            "--make-queue" if positional.is_empty() => make_queue = true,
            "--usage-guard" if positional.is_empty() => match parse_on_off(iter.next(), err) { Ok(on) => usage_guard = Some(on), Err(code) => return code },
            "--usage-limit-5h" | "--usage-limit-week" if positional.is_empty() => if let Err(code) = set_usage_limit(&mut usage_limits, arg, iter.next(), err) { return code; },
            "--time-limit" | "--handoff-before" if positional.is_empty() => if let Err(code) = set_time_limit(&mut time_limit, arg, iter.next(), err) { return code; },
            "--queue" | "--retry-of" if positional.is_empty() => {
                let slot = if arg == "--queue" { &mut queue } else { &mut retry_of };
                match iter.next() {
                    Some(value) if valid_task_id(value.trim()) => *slot = Some(value.trim().to_string()),
                    Some(value) => return usage_error(err, &format!("invalid task id for {arg}: {value:?}")),
                    None => return usage_error(err, &format!("{arg} requires a task id")),
                }
            }
            "--to" if positional.is_empty() => match iter.next() {
                Some(value) if value.contains(['\n', '\r']) => return usage_error(err, "--to must be a single line"),
                Some(value) if !value.trim().is_empty() => to = Some(value.trim().to_string()),
                _ => return usage_error(err, "--to requires a character name"),
            },
            "--unassigned" if positional.is_empty() => return usage_error(err, &format!("--unassigned: {NO_ASSIGNEE}")),
            "--repo" if positional.is_empty() => match iter.next() {
                Some(value) if !value.trim().is_empty() && !value.contains(['\n', '\r']) => repo_spec = Some(value.trim().to_string()),
                _ => return usage_error(err, "--repo requires a checkout name, ID, path, remote URL, . or none"),
            },
            "--start" if positional.is_empty() => start = true,
            "--restart" if positional.is_empty() => restart = true,
            "--after" if positional.is_empty() => if let Err(code) = push_ids(&mut after, iter.next(), "--after", err) { return code; },
            "--max-follow-ups" | "--permission-wait-minutes" if positional.is_empty() => {
                if let Err(code) = set_limit(&mut limits, arg, iter.next(), err) { return code; }
            }
            "--plan" if positional.is_empty() => plan = true,
            "--at" | "--every" if positional.is_empty() => match set_schedule(&mut schedule, arg, iter.next(), err) {
                Ok(()) => {}
                Err(code) => return code,
            },
            "--" if positional.is_empty() => positional.extend(iter.by_ref().cloned()),
            _ => positional.push(arg.clone()),
        }
    }
    if positional.is_empty() || positional.len() > 2 { return usage_error(err, "expected <title> [body | -]"); }
    if to.is_some() && !start { return usage_error(err, &format!("--to is only for --start: {NO_ASSIGNEE}")); }
    if start && to.is_none() { return usage_error(err, "--start needs --to <name>: the character that works on it"); }
    if restart && !start { return usage_error(err, "--restart is only for --start (or office-task start <id> --to <name> --restart)"); }
    // 플랜 루트는 단계를 먼저 만들고 그 단계를 기다리게 만든다. 기다릴 것이 없으면 플랜이 아니다.
    if plan && after.is_empty() { return usage_error(err, "--plan needs --after: create the step tasks first, then the plan root that waits on them"); }
    if retry_of.is_some() && queue.is_none() { return usage_error(err, "--retry-of needs --queue: retries are counted only for work queue requests"); }
    if usage_guard.is_some() && !make_queue { return usage_error(err, "--usage-guard on add needs --make-queue (use office-task edit <queue id> --usage-guard for a queue that exists)"); }
    if usage_limits.is_some() && !make_queue { return usage_error(err, "--usage-limit-5h/--usage-limit-week on add need --make-queue (use office-task edit <queue id> for a queue that exists)"); }
    if time_limit.is_some() && !make_queue { return usage_error(err, "--time-limit/--handoff-before on add need --make-queue (use office-task edit <queue id> for a queue that exists)"); }
    if let Some(limit) = time_limit {
        if limit.minutes.is_none_or(|m| m == 0) && limit.handoff_minutes.is_some() { return usage_error(err, "--handoff-before needs --time-limit"); }
        if let Err(message) = check_time_limit_pair(limit) { return usage_error(err, &message); }
    }
    if make_queue && (queue.is_some() || !after.is_empty() || plan || schedule.is_some()) {
        return usage_error(err, "--make-queue takes no --queue, --after, --plan, --at or --every: a queue root is a standing instruction that its requests run under");
    }
    if start && (make_queue || schedule.is_some()) {
        return usage_error(err, "--start cannot be combined with --make-queue, --at or --every: a person turns queues and schedules on in the app");
    }
    if queue.is_some() && (start || repo_spec.is_some() || !after.is_empty() || plan || schedule.is_some() || limits != RunLimitsPatch::default()) {
        return usage_error(err, "--queue takes no --repo, --start, --after, --plan, --at, --every or auto-run limits: requests work in the queue's repository and its character runs them in arrival order");
    }
    let title = positional[0].split_whitespace().collect::<Vec<_>>().join(" ");
    let body = match positional.get(1) {
        Some(value) => match read_body(value, stdin, err) { Ok(body) => body, Err(code) => return code },
        None => String::new(),
    };
    if title.is_empty() && body.trim().is_empty() { return fail(err, "title and body are both empty"); }
    // 앱 수신함이 거절할 파일을 쓰지 않는다.
    if let Some(c) = forbidden_control(&title).or_else(|| forbidden_control(&body)) {
        return fail(err, &format!("title or body contains control character U+{:04X}; only tab and newline are allowed", c as u32));
    }
    if let Some(root) = &queue {
        return add_queued(root, retry_of.as_deref(), &title, body.trim_matches('\n'), env, out, err, now);
    }
    let repo = match task_repo(env, repo_spec.as_deref(), err) { Ok(repo) => repo, Err(code) => return code };
    warn_unknown_references(env, &after, err);
    let random = uuid::Uuid::new_v4().simple().to_string();
    let id = format!("t-{}", &random[..8]);
    let mut content = render(&id, &title, body.trim_matches('\n'), Some(&repo), &after, plan, &limits, schedule.as_deref(), None);
    if make_queue {
        let mut head = String::from("queue-root: true\n");
        if let Some(on) = usage_guard { head.push_str(&format!("queue-usage-guard: {on}\n")); }
        write_usage_limits(&mut head, usage_limits);
        write_time_limit(&mut head, time_limit.filter(|l| l.minutes != Some(0)));
        content.insert_str(content.find('\n').map_or(0, |n| n + 1), &head);
    }
    if content.len() > MAX_BYTES { return fail(err, &format!("task exceeds {MAX_BYTES} bytes")); }
    let Some(inbox) = env.inbox() else { return fail(err, "AGENT_OFFICE_WORK_INBOX and AGENT_OFFICE_APP_DATA are not set"); };
    let name = format!("{}-{}.md", now.format("%Y%m%dT%H%M%S%3fZ"), &random[8..16]);
    if let Err(e) = write(&inbox, &name, content.as_bytes()) { return fail(err, &format!("failed to write {}: {e}", inbox.display())); }
    if schedule.is_some() { let _ = writeln!(err, "office-task: the schedule starts turned off; a person must turn it on in the app"); }
    if make_queue {
        let _ = writeln!(err, "office-task: the queue starts turned off; a person turns it on in the app and picks its character (add a trigger with office-task trigger {id} set)");
    }
    // 다음 명령의 `--after "$(…)"`에 그대로 쓰도록 id만 출력한다. 시작 결과는 stderr로 알린다.
    let _ = writeln!(out, "{id}");
    let Some(to) = to.filter(|_| start) else { return 0 };
    if !wait_picked_up(&inbox, &name, env.apply_wait_ms) {
        return fail(err, &format!("{id} was written, but the app has not taken it onto the board yet, so it was not started; start it later with office-task start {id} --to {to}"));
    }
    let _ = out.flush();
    // 시작 결과는 stderr로(stdout은 id 한 줄).
    let mut started = vec![];
    let code = start_task(&id, &to, restart, env, &mut started, err);
    let _ = err.write_all(&started);
    code
}

/// 앱이 수신함 파일을 가져가길 기다린다(가져갔거나 거부했으면 true, 시간 안에 안 가져가면 false).
fn wait_picked_up(inbox: &Path, name: &str, wait_ms: u64) -> bool {
    let started = std::time::Instant::now();
    loop {
        if !inbox.join(name).exists() { return true; }
        if started.elapsed().as_millis() >= wait_ms as u128 { return false; }
        std::thread::sleep(std::time::Duration::from_millis(250));
    }
}

/// `--repo` 값(없으면 부른 폴더의 저장소)을 수신함 `repo:` 값(등록부 체크아웃 참조 또는 `none`)으로. 지정한 저장소를 찾지 못하면 1.
fn task_repo(env: &TaskEnv, spec: Option<&str>, err: &mut dyn Write) -> Result<String, i32> {
    use crate::repo_registry::{entry_for_dir, resolve_spec};
    let repos = env.repos();
    let Some(spec) = spec else {
        let found = repos.as_ref().ok().zip(env.cwd.as_deref()).and_then(|(repos, cwd)| entry_for_dir(repos, cwd));
        if let Some(entry) = found { return Ok(entry.inbox_ref()); }
        // 부른 폴더를 모르면(앱 안) 조용히 저장소 없음이다.
        if let Some(place) = env.cwd.as_deref() {
            let _ = writeln!(err, "office-task: warning: {} is not in a registered repository, so the task has no repository and starts in the character's desk folder ~/AgentOffice/<name>; set one with --repo <name> (office-task repos list)", place.display());
        }
        return Ok("none".into());
    };
    let repos = repos.map_err(|e| fail(err, &format!("--repo: cannot read the repository registry: {e}")))?;
    resolve_spec(&repos, spec, env.cwd.as_deref()).map(|r| r.wire()).map_err(|code| fail(err, &repo_spec_error(code, spec, env.cwd.as_deref())))
}

/// `resolve_spec` 오류 코드의 안내 문구.
fn repo_spec_error(code: &str, spec: &str, cwd: Option<&Path>) -> String {
    match code {
        "repo-ambiguous" => format!("--repo {spec:?}: several registered checkouts match; use a checkout ID or path (office-task repos list)"),
        "repo-cwd-unknown" => format!("--repo .: {} is not in a registered repository (office-task repos list); use --repo <name> or --repo none", cwd.map(|d| d.display().to_string()).unwrap_or_else(|| "this folder".into())),
        _ => format!("--repo {spec:?}: no registered checkout matches this name, ID, path or remote URL (office-task repos list shows them; office-task repos add <folder> registers one), or use --repo none"),
    }
}

/// `add --queue`: 작업 큐 요청 하나를 수신함에 쓴다. 큐 루트가 아니거나 재시도 한도를 넘기면 쓰지 않고 1로 끝나며,
/// 한도를 넘긴 때만 거절 기록을 남겨 앱이 사람에게 알리게 한다. 보낸 캐릭터(없으면 사람)와 세션을 적는다.
#[allow(clippy::too_many_arguments)]
fn add_queued(root: &str, retry_of: Option<&str>, title: &str, body: &str, env: &TaskEnv, out: &mut dyn Write, err: &mut dyn Write, now: chrono::DateTime<chrono::Utc>) -> i32 {
    let board = match Board::load(env, err) { Ok(board) => board, Err(code) => return code };
    let Some(root_item) = board.item(root) else { return fail(err, &format!("no such task: {root} (see office-task list)")) };
    let Some(queue) = root_item.get("queue").filter(|q| q.is_object()) else {
        return fail(err, &format!("{root} is not a work queue (see office-task show {root}); make one with office-task edit {root} --make-queue or office-task add --make-queue"));
    };
    let mut attempt = 1;
    if let Some(prev) = retry_of {
        let Some(item) = board.item(prev) else {
            if board.pending.iter().any(|p| p == prev) { return fail(err, &format!("{prev} is not on the board yet; try again in a few seconds")); }
            return fail(err, &format!("no such task: {prev} (see office-task list)"));
        };
        let prev_root = item.get("queueRoot").and_then(|v| v.as_str());
        let prev_attempt = item.get("attempt").and_then(|v| v.as_u64());
        if prev_root.is_none() && prev_attempt.is_none() { return fail(err, &format!("{prev} is not a work queue request; --retry-of takes the id of a failed request")); }
        if let Some(other) = prev_root.filter(|r| *r != root) { return fail(err, &format!("{prev} was a request to the queue {other}, not {root}")); }
        attempt = u32::try_from(prev_attempt.unwrap_or(1)).unwrap_or(u32::MAX).saturating_add(1);
    }
    let trigger = env.trigger_label.as_deref().map(|label| label.chars().filter(|c| !c.is_control()).collect::<String>());
    let requester = env.agent_id.as_deref().map(|id| id.split_whitespace().collect::<String>()).filter(|id| !id.is_empty() && trigger.is_none());
    let mut request = QueueRequest {
        root: root.to_string(), retry_of: retry_of.map(String::from), attempt,
        requester_session: requester.as_ref().and(env.session_id.clone()).filter(|s| valid_task_id(s)),
        requester_label: trigger.clone().or_else(|| requester.as_ref().and_then(|_| env.requester_label())),
        requester_kind: trigger.as_ref().map(|_| QUEUE_REQUESTER_TRIGGER.to_string()),
        requester, rejected: None,
    };
    let random = uuid::Uuid::new_v4().simple().to_string();
    let id = format!("t-{}", &random[..8]);
    if attempt > MAX_QUEUE_ATTEMPTS {
        // 큐는 받지 않는다. 앱이 이 기록을 루트에 남겨 사람에게 알린다.
        request.rejected = Some(QUEUE_REJECT_RETRY_LIMIT.into());
        let content = render(&id, title, body, None, &[], false, &RunLimitsPatch::default(), None, Some(&request));
        if let Err(code) = write_request(&board, &content, now, err) { return code; }
        return fail(err, &format!(
            "not queued: this would be attempt {attempt} of {}, over the limit of {MAX_QUEUE_ATTEMPTS} tries; a person has been told. Do not add it again: fix the cause yourself or wait for a person",
            retry_of.unwrap_or(root),
        ));
    }
    if request.requester.is_none() && request.requester_kind.is_none() { let _ = writeln!(err, "office-task: AGENT_OFFICE_AGENT_ID is not set; the request is recorded as a person's"); }
    let content = render(&id, title, body, None, &[], false, &RunLimitsPatch::default(), None, Some(&request));
    if content.len() > MAX_BYTES { return fail(err, &format!("task exceeds {MAX_BYTES} bytes")); }
    if let Err(code) = write_request(&board, &content, now, err) { return code; }
    if queue.get("enabled").and_then(|v| v.as_bool()) != Some(true) {
        let _ = writeln!(err, "office-task: the queue {root} is turned off; the request waits until a person turns it on in the app");
    }
    if attempt > 1 { let _ = writeln!(err, "office-task: attempt {attempt} of {MAX_QUEUE_ATTEMPTS}"); }
    let _ = writeln!(out, "{id}");
    0
}

/// 큐 트리거(`queue_trigger::run`)가 만든 요청 하나를 `add --queue`와 같은 길(루트 확인·크기·제어 문자 검사·수신함 쓰기)로
/// 넣는다. 요청자는 `트리거 · <label>`. 성공하면 새 업무 id, 아니면 CLI가 찍었을 오류 문구.
pub(crate) fn add_trigger_request(app_data: &Path, root: &str, title: &str, body: &str, label: &str, now: chrono::DateTime<chrono::Utc>) -> Result<String, String> {
    let title = title.split_whitespace().collect::<Vec<_>>().join(" ");
    let body = body.replace("\r\n", "\n");
    if title.is_empty() { return Err("title is empty".into()); }
    if let Some(c) = forbidden_control(&title).or_else(|| forbidden_control(&body)) {
        return Err(format!("title or body contains control character U+{:04X}", c as u32));
    }
    let env = TaskEnv { app_data: Some(app_data.to_path_buf()), trigger_label: Some(label.to_string()), ..TaskEnv::default() };
    let (mut out, mut err) = (Vec::new(), Vec::new());
    let code = add_queued(root, None, &title, body.trim_matches('\n'), &env, &mut out, &mut err, now);
    let text = |b: Vec<u8>| String::from_utf8_lossy(&b).trim().to_string();
    if code == 0 { Ok(text(out)) } else { Err(text(err).trim_start_matches("office-task: ").to_string()) }
}

/// `--after` 같은 id 목록 인자 하나를 `ids`에 더한다(쉼표·공백 구분, 중복 합침).
/// 형식이 틀린 id를 조용히 버리면 의존성이 빠진 채 들어가므로 거절한다.
fn push_ids(ids: &mut Vec<String>, value: Option<&String>, flag: &str, err: &mut dyn Write) -> Result<(), i32> {
    let Some(value) = value else { return Err(usage_error(err, &format!("{flag} requires a task id"))) };
    let parsed = parse_after(value);
    if parsed.is_empty() || value.split(|c: char| c == ',' || c.is_whitespace()).any(|id| !id.is_empty() && !valid_task_id(id)) {
        return Err(usage_error(err, &format!("invalid task id for {flag}: {value:?}")));
    }
    for id in parsed { if !ids.contains(&id) { ids.push(id); } }
    Ok(())
}

/// 본문 인자. `-`이면 stdin을 읽는다. CRLF는 LF로 바꾼다.
fn read_body(value: &str, stdin: &mut dyn Read, err: &mut dyn Write) -> Result<String, i32> {
    let body = if value == "-" {
        let mut bytes = vec![];
        if let Err(e) = stdin.take((MAX_BYTES + 1) as u64).read_to_end(&mut bytes) { return Err(fail(err, &format!("failed to read stdin: {e}"))); }
        String::from_utf8(bytes).map_err(|_| fail(err, "stdin is not UTF-8"))?
    } else { value.to_string() };
    Ok(body.replace("\r\n", "\n"))
}

/// `--at`·`--every`를 예약 정규형으로. 둘은 한 번만, 함께 쓸 수 없다.
fn set_schedule(schedule: &mut Option<String>, flag: &str, value: Option<&String>, err: &mut dyn Write) -> Result<(), i32> {
    if schedule.is_some() { return Err(usage_error(err, "use only one of --at, --every and --no-schedule")); }
    let value = value.ok_or_else(|| usage_error(err, &format!("{flag} requires a value")))?;
    let spec = if flag == "--at" { schedule_at(value) } else { schedule_every(value) };
    *schedule = Some(spec.map_err(|reason| usage_error(err, &format!("{flag}: {reason}")))?);
    Ok(())
}

fn set_limit(limits: &mut RunLimitsPatch, flag: &str, value: Option<&String>, err: &mut dyn Write) -> Result<(), i32> {
    let value = value.ok_or_else(|| usage_error(err, &format!("{flag} requires a value")))?;
    limits.set(flag.trim_start_matches("--"), value).map_err(|reason| usage_error(err, &reason))
}

fn write_limit_fields(text: &mut String, limits: &RunLimitsPatch) {
    for (key, field) in [("max-follow-ups", limits.max_follow_ups), ("permission-wait-minutes", limits.permission_wait_minutes)] {
        if let Some(value) = field {
            let value = value.map_or_else(|| "inherit".to_string(), |n| n.to_string());
            text.push_str(&format!("{key}: {value}\n"));
        }
    }
}

/// 제목 줄은 항상 `# `로 시작해 본문이나 빈 제목이 frontmatter·제목으로 잘못 읽히지 않는다.
#[allow(clippy::too_many_arguments)]
fn render(id: &str, title: &str, body: &str, repo: Option<&str>, after: &[String], plan: bool, limits: &RunLimitsPatch, schedule: Option<&str>, queue: Option<&QueueRequest>) -> String {
    let mut text = format!("---\nid: {id}\n");
    if let Some(q) = queue {
        text.push_str(&format!("queue: {}\nattempt: {}\n", q.root, q.attempt));
        let fields = [("retry-of", &q.retry_of), ("requester", &q.requester), ("requester-session", &q.requester_session), ("requester-label", &q.requester_label), ("requester-kind", &q.requester_kind), ("queue-rejected", &q.rejected)];
        for (key, value) in fields { if let Some(value) = value { text.push_str(&format!("{key}: {value}\n")); } }
    }
    if let Some(repo) = repo { text.push_str(&format!("repo: {repo}\n")); }
    if !after.is_empty() { text.push_str(&format!("after: {}\n", after.join(", "))); }
    write_limit_fields(&mut text, limits);
    if plan { text.push_str("plan: true\n"); }
    if let Some(schedule) = schedule { text.push_str(&format!("schedule: {schedule}\n")); }
    text.push_str(&format!("---\n# {title}\n"));
    if !body.is_empty() { text.push_str(body); text.push('\n'); }
    text
}

/// 팀원 id 또는 (하나뿐인) 이름 → id. 앱의 담당 해석(`resolveAssignee`)과 같은 규칙이다.
/// 찾지 못하면 그 이름을 가진 팀원 수(0 또는 2 이상).
pub(crate) fn member_id<'a, I>(query: &str, members: I) -> Result<&'a str, usize>
where
    I: IntoIterator<Item = (&'a str, &'a str)>,
    I::IntoIter: Clone,
{
    let query = query.trim();
    let members = members.into_iter();
    if let Some((id, _)) = members.clone().find(|(id, _)| *id == query) { return Ok(id); }
    let mut named = members.filter(|(_, name)| name.trim() == query).map(|(id, _)| id);
    match (named.next(), named.next()) {
        (Some(id), None) => Ok(id),
        (None, _) => Err(0),
        _ => Err(2),
    }
}

/// `profiles.json`의 (id, 이름). 없거나 읽을 수 없으면 None.
fn load_profiles(dir: &Path) -> Option<Vec<(String, String)>> {
    let state: serde_json::Value = serde_json::from_slice(&std::fs::read(dir.join("profiles.json")).ok()?).ok()?;
    Some(state.get("agents")?.as_array()?.iter()
        .filter_map(|agent| Some((agent.get("id")?.as_str()?.to_string(), agent.get("name")?.as_str()?.to_string())))
        .collect())
}

/// 앱이 아직 가져가지 않은 수신함 파일의 업무 id.
fn pending_ids(inbox: &Path) -> Vec<String> {
    std::fs::read_dir(inbox).map(|entries| entries.flatten()
        .filter(|entry| entry.file_name().to_str().is_some_and(|name| !name.starts_with('.') && name.ends_with(".md")))
        .filter_map(|entry| crate::persistence::work_inbox::parse("", &std::fs::read(entry.path()).ok()?).ok()?.id)
        .collect()).unwrap_or_default()
}

/// 앱은 없는 선행을 빼고 받는다. 에이전트가 바로 고칠 수 있게 쓰기 전에 stderr로 알린다.
/// 업무는 그대로 쓴다(rc 0). 앱 데이터를 읽지 못하면 확인하지 않는다.
fn warn_unknown_references(env: &TaskEnv, after: &[String], err: &mut dyn Write) {
    let Some(dir) = env.data_dir() else { return };
    if after.is_empty() { return; }
    let Ok(items) = load_items(&dir) else { return };
    let pending = env.inbox().map(|inbox| pending_ids(&inbox)).unwrap_or_default();
    let unknown: Vec<&str> = after.iter().map(String::as_str)
        .filter(|id| !items.iter().any(|item| item.get("id").and_then(|v| v.as_str()) == Some(id)) && !pending.iter().any(|p| p == id))
        .collect();
    if !unknown.is_empty() {
        let _ = writeln!(err, "office-task: warning: --after {}: no such task (see office-task list); the app will drop it", unknown.join(", "));
    }
}

fn load_items(dir: &Path) -> Result<Vec<serde_json::Value>, String> {
    match std::fs::read(dir.join("work-items.json")) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| format!("failed to read work-items.json: {e}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(vec![]),
        Err(e) => Err(format!("failed to read work-items.json: {e}")),
    }
}

/// 저장된 업무 목록과 앱이 아직 가져가지 않은 수신함 업무 id. 대상 id를 확인할 때 쓴다.
struct Board { inbox: PathBuf, items: Vec<serde_json::Value>, pending: Vec<String> }
impl Board {
    fn load(env: &TaskEnv, err: &mut dyn Write) -> Result<Self, i32> {
        let (Some(dir), Some(inbox)) = (env.data_dir(), env.inbox()) else { return Err(fail(err, "AGENT_OFFICE_WORK_INBOX and AGENT_OFFICE_APP_DATA are not set")); };
        let items = load_items(&dir).map_err(|e| fail(err, &e))?;
        let pending = pending_ids(&inbox);
        Ok(Self { inbox, items, pending })
    }
    fn item(&self, id: &str) -> Option<&serde_json::Value> {
        self.items.iter().find(|item| item.get("id").and_then(|v| v.as_str()) == Some(id))
    }
    fn status(&self, id: &str) -> Option<String> {
        self.item(id).map(|item| item.get("status").and_then(|v| v.as_str()).unwrap_or("").to_string())
    }
    /// 보드에도 수신함에도 없는 id. 방금 남겨 아직 앱이 가져가지 않은 업무도 대상으로 삼을 수 있다.
    /// 앱은 같은 주기에서 추가를 먼저 반영한다.
    fn unknown<'a>(&self, ids: &'a [String]) -> Vec<&'a str> {
        ids.iter().map(String::as_str).filter(|id| self.item(id).is_none() && !self.pending.iter().any(|p| p == id)).collect()
    }
    /// 이 업무를 선행으로 기다리는 보드의 업무 id.
    fn dependents(&self, id: &str) -> Vec<String> {
        self.items.iter()
            .filter(|item| item.get("dependsOn").and_then(|v| v.as_array()).is_some_and(|ids| ids.iter().any(|d| d.as_str() == Some(id))))
            .filter_map(|item| item.get("id").and_then(|v| v.as_str()).map(String::from))
            .collect()
    }
}

/// 요청 파일 하나를 수신함에 쓴다. 이름은 시각 순이라 앞서 쓴 요청이 먼저 적용된다.
fn write_request(board: &Board, content: &str, now: chrono::DateTime<chrono::Utc>, err: &mut dyn Write) -> Result<(), i32> {
    if content.len() > MAX_BYTES { return Err(fail(err, &format!("request exceeds {MAX_BYTES} bytes"))); }
    let random = uuid::Uuid::new_v4().simple().to_string();
    let name = format!("{}-{}.md", now.format("%Y%m%dT%H%M%S%3fZ"), &random[..8]);
    write(&board.inbox, &name, content.as_bytes()).map(|_| ()).map_err(|e| fail(err, &format!("failed to write {}: {e}", board.inbox.display())))
}

// ── 시작 ─────────────────────────────────────────────────────────────

/// `start <id> --to <이름> [--restart]`: 실행 중인 앱에 시작을 부탁하고 결과를 기다린다.
fn start(args: &[String], env: &TaskEnv, out: &mut dyn Write, err: &mut dyn Write) -> i32 {
    let (mut id, mut to, mut restart) = (None::<String>, None::<String>, false);
    let mut iter = args.iter();
    while let Some(arg) = iter.next() {
        match arg.as_str() {
            "--to" => match iter.next() {
                Some(value) if !value.trim().is_empty() && !value.contains(['\n', '\r']) => to = Some(value.trim().to_string()),
                _ => return usage_error(err, "--to requires a character name"),
            },
            "--restart" => restart = true,
            other if id.is_none() && valid_task_id(other) => id = Some(other.to_string()),
            other => return usage_error(err, &format!("unknown argument for start: {other:?}")),
        }
    }
    let Some(id) = id else { return usage_error(err, "start requires a task id") };
    let Some(to) = to else { return usage_error(err, "start needs --to <name>: the character that works on the task (office-peer agents lists them)") };
    // 방금 남긴 업무는 앱이 보드에 올릴 때까지 기다린다.
    let deadline = std::time::Instant::now() + std::time::Duration::from_millis(env.apply_wait_ms);
    loop {
        let board = match Board::load(env, err) { Ok(board) => board, Err(code) => return code };
        if board.item(&id).is_some() { break; }
        if !board.pending.iter().any(|p| *p == id) { return fail(err, &format!("no such task: {id} (see office-task list)")); }
        if std::time::Instant::now() >= deadline { return fail(err, &format!("{id} is in the inbox and not on the board yet; try again in a few seconds")); }
        std::thread::sleep(std::time::Duration::from_millis(250));
    }
    start_task(&id, &to, restart, env, out, err)
}

/// 앱에 시작 요청을 보내고 결과를 알린다. 시작했으면 0, 거절·실패면 1.
fn start_task(id: &str, to: &str, restart: bool, env: &TaskEnv, out: &mut dyn Write, err: &mut dyn Write) -> i32 {
    let Some(data) = env.local_dir() else { return fail(err, "AGENT_OFFICE_APP_DATA is not set") };
    let body = serde_json::json!({ "op": "start", "itemId": id, "to": to, "restart": restart, "fromAgent": env.agent_id });
    let pickup = std::time::Duration::from_millis(env.apply_wait_ms.min(6_000));
    let result = crate::task_control::request(&data, body, pickup, crate::task_control::START_TIMEOUT);
    let text = |v: &serde_json::Value, key: &str| v.get(key).and_then(|x| x.as_str()).map(escape_controls);
    match result {
        Ok(v) => {
            let name = text(&v, "agentName").unwrap_or_else(|| to.to_string());
            let place = text(&v, "cwd").or_else(|| text(&v, "repo")).unwrap_or_else(|| "~".into());
            if v.get("plan").and_then(|p| p.as_bool()) == Some(true) {
                let _ = writeln!(out, "auto-run started · runner {name} · {place}");
            } else {
                let _ = writeln!(out, "started · {name} · {place}");
            }
            let others: Vec<String> = v.get("concurrent").and_then(|c| c.as_array()).map(|a| a.iter().filter_map(|n| n.as_str().map(escape_controls)).collect()).unwrap_or_default();
            if !others.is_empty() {
                let _ = writeln!(err, "office-task: warning: {} also work(s) in this repository right now, in the same folder", others.join(", "));
            }
            0
        }
        Err(code) => fail(err, &start_error(&code, id, to)),
    }
}

/// 시작 거절 코드의 안내.
fn start_error(code: &str, id: &str, to: &str) -> String {
    let (code, detail) = code.split_once(": ").unwrap_or((code, ""));
    let hint = match code {
        "app-not-running" => "Agent Office did not pick up the request; start needs the app running".into(),
        "app-no-answer" | "renderer-unavailable" => "the app did not answer in time; check its window (the task may still be starting)".into(),
        "work-send-restart-required" => format!("{to}'s CLI is already running{}; add --restart to end that session and start {id} in a fresh one", if detail.is_empty() { String::new() } else { format!(" in {detail}") }),
        "work-send-human-input" => format!("{to}'s terminal holds a person's unsent input, so {id} was not started; ask the user or try later"),
        "work-send-busy" => format!("{to} is being started for another task right now; try again in a moment"),
        "start-unknown-agent" => format!("--to {to:?}: no character has this name or id (office-peer agents lists them)"),
        "start-ambiguous-agent" => format!("--to {to:?}: several characters share this name; use the id or machine:name"),
        "task-not-found" | "work-send-item-missing" => format!("no such task: {id} (see office-task list)"),
        "work-send-queue-root" => format!("{id} is a work queue root; add requests with office-task add --queue {id} (a person turns the queue on)"),
        "work-send-queue-request" => format!("{id} is a work queue request; its queue runs it"),
        "work-send-schedule-template" => format!("{id} is a recurring schedule; a person turns its schedule on in the app"),
        "work-send-blocked" => format!("{id} waits on unfinished prerequisites (office-task show {id})"),
        "work-repo-missing" => format!("{id}'s repository is not registered on this machine (office-task repos list); change it with office-task edit {id} --repo <name>"),
        "work-repo-folder-missing" => format!("{id}'s repository is registered, but its folder is not on this machine (office-task repos list shows the path); restore the folder, or change the task with office-task edit {id} --repo <name>"),
        "cli-auto-run-disabled" => format!("{id} is a plan root, and starting auto-run from the CLI is turned off; ask the user to start it in the app (or to allow it in Settings)"),
        "auto-run-already-running" => format!("{id}'s auto-run is already running"),
        "auto-run-no-steps" | "auto-run-no-plan" => format!("{id} has no step to run"),
        "work-send-shell-agent" | "work-send-startup-command" | "work-send-agent-missing" => format!("{to} cannot take tasks ({code})"),
        "cancelled" | "work-send-cancelled" => "the start was cancelled".into(),
        "start-done" => format!("{id} is already done; reopen it first (office-task edit {id} --status todo)"),
        _ => format!("not started ({code}{})", if detail.is_empty() { String::new() } else { format!(": {detail}") }),
    };
    escape_controls(&hint)
}

// ── 저장소 ───────────────────────────────────────────────────────────

/// 앱에 물은 '지금 세션을 띄운 캐릭터'. 앱이 꺼져 있으면 None.
fn live_workers(env: &TaskEnv) -> Option<Vec<serde_json::Value>> {
    let data = env.local_dir()?;
    let pickup = std::time::Duration::from_millis(env.apply_wait_ms.min(2_000));
    let v = crate::task_control::request(&data, serde_json::json!({ "op": "repo-workers" }), pickup, std::time::Duration::from_secs(5)).ok()?;
    Some(v.get("workers")?.as_array()?.clone())
}

/// 그 체크아웃에서 세션을 연 캐릭터. 다른 머신의 같은 원격 주소는 기본 체크아웃 줄에 표시한다.
fn workers_in(workers: &[serde_json::Value], registry: &[crate::repo_registry::RepoEntry], entry: &crate::repo_registry::RepoEntry) -> Vec<String> {
    let is_here = |worker: &&serde_json::Value| {
        if let Some(cwd) = worker["cwd"].as_str() {
            return crate::repo_registry::entry_for_dir(registry, Path::new(cwd)).is_some_and(|r| r.id == entry.id);
        }
        worker["repoKey"].as_str().and_then(|key| crate::repo_registry::default_entry(registry, key)).is_some_and(|r| r.id == entry.id)
    };
    workers.iter().filter(is_here).map(|w| {
        let name = w.get("name").and_then(|n| n.as_str()).unwrap_or("?");
        let state = match (w.get("phase").and_then(|p| p.as_str()), w.get("cli").and_then(|c| c.as_str())) {
            (Some("working"), _) => "working",
            (Some("waiting"), _) => "waiting for a person",
            (_, Some(_)) => "idle",
            _ => "terminal open",
        };
        format!("{} ({state})", escape_controls(name))
    }).collect()
}

/// 업무가 일할 저장소 값(자기 것 → 큐 루트 → 그 업무를 품은 플랜 루트). `repo_registry::inherited_repo`와 같은 규칙을
/// 저장된 JSON 그대로 따른다(모르는 필드가 빠져 있어도 읽는다).
fn json_repo<'a>(items: &'a [serde_json::Value], item: &'a serde_json::Value) -> Option<&'a serde_json::Value> {
    let get = |v: &'a serde_json::Value, key: &str| v.get(key).filter(|x| !x.is_null());
    let id_of = |v: &'a serde_json::Value| v.get("id").and_then(|x| x.as_str()).unwrap_or("");
    if let Some(repo) = get(item, "repo") { return Some(repo); }
    if let Some(root) = item.get("queueRoot").and_then(|v| v.as_str()) {
        return items.iter().find(|i| id_of(i) == root).and_then(|r| get(r, "repo"));
    }
    let me = id_of(item);
    let deps = |v: &'a serde_json::Value| v.get("dependsOn").and_then(|d| d.as_array()).map(|a| a.iter().filter_map(|x| x.as_str()).collect::<Vec<_>>()).unwrap_or_default();
    items.iter().filter(|r| r.get("plan").and_then(|p| p.as_bool()) == Some(true) && id_of(r) != me && get(r, "repo").is_some()).find(|root| {
        let mut seen = std::collections::HashSet::new();
        let mut stack = deps(root);
        while let Some(id) = stack.pop() {
            if id == me { return true; }
            if id == id_of(root) || !seen.insert(id) { continue; }
            if let Some(dep) = items.iter().find(|i| id_of(i) == id) { stack.extend(deps(dep)); }
        }
        false
    }).and_then(|root| get(root, "repo"))
}

/// 업무가 지정한 체크아웃.
fn item_checkout<'a>(registry: &'a [crate::repo_registry::RepoEntry], items: &[serde_json::Value], item: &serde_json::Value) -> Option<&'a crate::repo_registry::RepoEntry> {
    json_repo(items, item).and_then(|repo| crate::repo_registry::entry_of_repo(registry, repo))
}

/// `repos list` / `repos show <repo>` / `repos add <folder>` / `repos remove <repo>`.
fn repos(args: &[String], env: &TaskEnv, out: &mut dyn Write, err: &mut dyn Write) -> i32 {
    match args.iter().map(String::as_str).collect::<Vec<_>>().as_slice() {
        ["add", dir] => return repos_add(dir, env, out, err),
        ["remove", spec] => return repos_remove(spec, env, out, err),
        _ => {}
    }
    let list = match env.repos() { Ok(list) => list, Err(e) => return fail(err, &format!("cannot read the repository registry: {e}")) };
    let board = Board::load(env, err).ok();
    let items = board.map(|b| b.items).unwrap_or_default();
    let open: Vec<&serde_json::Value> = items.iter()
        .filter(|i| i.get("status").and_then(|v| v.as_str()) != Some("done") && i.get("plan").and_then(|v| v.as_bool()) != Some(true)).collect();
    match args.iter().map(String::as_str).collect::<Vec<_>>().as_slice() {
        [] | ["list"] => {
            if list.is_empty() {
                let _ = writeln!(out, "(no repositories registered; add one with office-task repos add <folder>, or in the app)");
                return 0;
            }
            let workers = live_workers(env);
            // 타워처럼 맨 위층부터.
            for entry in list.iter().rev() {
                let tasks = open.iter().filter(|i| item_checkout(&list, &items, i).is_some_and(|e| e.id == entry.id)).count();
                let mut line = format!("{}  {}  {}  tasks: {tasks}", entry.name, entry.id, entry.path);
                if let Some(note) = &entry.note { line.push_str(&format!("  note: {note}")); }
                if list.iter().any(|r| r.id != entry.id && r.key == entry.key) && !entry.alternate { line.push_str("  default checkout"); }
                if let Some(workers) = &workers {
                    let here = workers_in(workers, &list, entry);
                    if !here.is_empty() { line.push_str(&format!("  working: {}", here.join(", "))); }
                }
                let _ = writeln!(out, "{}", escape_controls(&line));
            }
            let homeless = open.iter().filter(|i| json_repo(&items, i).and_then(crate::repo_registry::repo_value_key).is_none()).count();
            if homeless > 0 { let _ = writeln!(out, "(no repository: {homeless} open task(s), started in the character's desk folder)"); }
            if workers.is_none() { let _ = writeln!(out, "(the app is not running, so who works where is unknown)"); }
            0
        }
        ["show", spec] => {
            let entry = match crate::repo_registry::resolve_spec(&list, spec, env.cwd.as_deref()) {
                Ok(crate::repo_registry::RepoSpec::Entry(entry)) => entry,
                Ok(crate::repo_registry::RepoSpec::None) => return fail(err, "none is not a repository; office-task list shows the tasks without one"),
                Err(code) => return fail(err, &repo_spec_error(code, spec, env.cwd.as_deref()).replacen("--repo ", "", 1)),
            };
            let kind = match entry.kind { crate::repo_registry::RepoKind::Remote => "remote", crate::repo_registry::RepoKind::Local => "local", crate::repo_registry::RepoKind::Folder => "folder" };
            let mut lines = vec![format!("name: {}", entry.name), format!("id: {}", entry.id), format!("key: {}", entry.key), format!("kind: {kind}"), format!("path: {}", entry.path)];
            if let Some(url) = &entry.remote_url { lines.push(format!("remote: {url}")); }
            if let Some(note) = &entry.note { lines.push(format!("note: {note}")); }
            if let Some(at) = entry.last_used_at.and_then(|ms| chrono::DateTime::from_timestamp_millis(ms as i64)) {
                lines.push(format!("last used: {}", at.with_timezone(&chrono::Local).format("%Y-%m-%d %H:%M")));
            }
            lines.push(match live_workers(env) {
                Some(workers) => match workers_in(&workers, &list, entry) {
                    here if here.is_empty() => "working: nobody".into(),
                    here => format!("working: {}", here.join(", ")),
                },
                None => "working: unknown (the app is not running)".into(),
            });
            let names: std::collections::HashMap<String, String> = env.data_dir().and_then(|d| load_profiles(&d)).unwrap_or_default().into_iter().collect();
            let here: Vec<&&serde_json::Value> = open.iter().filter(|i| item_checkout(&list, &items, i).is_some_and(|e| e.id == entry.id)).collect();
            lines.push(format!("open tasks: {}", here.len()));
            let text = |v: &serde_json::Value, key: &str| v.get(key).and_then(|x| x.as_str()).unwrap_or("").to_string();
            for item in here {
                let who = assignee_note(Some(&text(item, "assigneeAgentId")), Some(&text(item, "lastAssigneeAgentId")), &names);
                lines.push(format!("  {}  [{}]{}  {}", text(item, "id"), text(item, "status"), who, list_title(item)));
            }
            for line in lines { let _ = writeln!(out, "{}", escape_controls(&line)); }
            if entry.kind != crate::repo_registry::RepoKind::Folder {
                let id = crate::link::repos::RepoId { key: entry.key.clone(), name: entry.name.clone(), kind };
                if let Some(block) = env.local_dir().and_then(|d| crate::repo_memo::index_block_for(&d, &id)) {
                    let _ = writeln!(out, "\n{block}");
                }
            }
            0
        }
        _ => usage_error(err, "repos takes list, show <repo>, add <folder> or remove <repo>"),
    }
}

/// `repos add <folder>`: 폴더가 든 git 저장소(최상위)를 등록부 맨 위층으로 더한다. 앱이 떠 있으면 등록부 감시로 곧 타워에 선다.
fn repos_add(dir: &str, env: &TaskEnv, out: &mut dyn Write, err: &mut dyn Write) -> i32 {
    let Some(data) = env.local_dir() else { return fail(err, "AGENT_OFFICE_APP_DATA is not set") };
    let dir = crate::session::manager::expand_tilde(dir.trim().to_string());
    // 상대 경로는 부른 폴더 기준.
    let path = match env.cwd.as_ref() {
        Some(cwd) if Path::new(&dir).is_relative() => cwd.join(&dir),
        _ => PathBuf::from(&dir),
    };
    let machine = crate::link::load_machine_id(Some(&data));
    match crate::repo_registry::add(&data, &path.to_string_lossy(), &machine) {
        Ok(entry) => {
            let _ = writeln!(out, "{}", escape_controls(&format!("added {}  {}  (top floor)", entry.name, entry.path)));
            0
        }
        Err(code) => fail(err, &match code.as_str() {
            "repo-exists" => "that repository is already registered (office-task repos list shows them)".to_string(),
            "repo-not-git" => format!("{} is not inside a git repository", path.display()),
            "repo-not-dir" => format!("{} is not a folder", path.display()),
            _ => format!("cannot add the repository: {code}"),
        }),
    }
}

/// `repos remove <repo>`: 등록부에서만 뺀다(폴더·업무는 그대로). 끝나지 않은 업무가 그 저장소를 쓰면 알린다.
fn repos_remove(spec: &str, env: &TaskEnv, out: &mut dyn Write, err: &mut dyn Write) -> i32 {
    let Some(data) = env.local_dir() else { return fail(err, "AGENT_OFFICE_APP_DATA is not set") };
    let list = match env.repos() { Ok(list) => list, Err(e) => return fail(err, &format!("cannot read the repository registry: {e}")) };
    let entry = match crate::repo_registry::resolve_spec(&list, spec, env.cwd.as_deref()) {
        Ok(crate::repo_registry::RepoSpec::Entry(entry)) => entry,
        Ok(crate::repo_registry::RepoSpec::None) => return fail(err, "none is not a repository"),
        Err(code) => return fail(err, &repo_spec_error(code, spec, env.cwd.as_deref()).replacen("--repo ", "", 1)),
    };
    if let Err(code) = crate::repo_registry::remove(&data, &entry.id) {
        return fail(err, &format!("cannot remove the repository: {code}"));
    }
    let _ = writeln!(out, "{}", escape_controls(&format!("removed {} from the registry; the folder {} is untouched", entry.name, entry.path)));
    let items = Board::load(env, &mut std::io::sink()).map(|b| b.items).unwrap_or_default();
    let open = items.iter()
        .filter(|i| i.get("status").and_then(|v| v.as_str()) != Some("done") && item_checkout(&list, &items, i).is_some_and(|e| e.id == entry.id))
        .count();
    if open > 0 {
        let _ = writeln!(err, "office-task: {open} open task(s) still use {}; choose a registered checkout for any task that still points to it", escape_controls(&entry.name));
    }
    0
}

/// 목록·저장소 보기의 담당 표시: `  @이름`(지금), `  last @이름`(지난), 없으면 빈 문자열.
fn assignee_note(current: Option<&str>, last: Option<&str>, names: &std::collections::HashMap<String, String>) -> String {
    let name = |id: &str| names.get(id).cloned().unwrap_or_else(|| id.to_string());
    match (current.filter(|c| !c.is_empty()), last.filter(|l| !l.is_empty())) {
        (Some(id), _) => format!("  @{}", name(id)),
        (None, Some(id)) => format!("  last @{}", name(id)),
        _ => String::new(),
    }
}

/// 자동 진행 보고. 수신함 요청이 아니라 `reports/<id>.md`
/// 하나를 덮어쓴다. 판단자가 그 턴에 쓰인 것만 읽는다.
fn report(args: &[String], env: &TaskEnv, stdin: &mut dyn Read, err: &mut dyn Write) -> i32 {
    let (id, text) = match args {
        [id] => (id, "-"),
        [id, text] => (id, text.as_str()),
        _ => return usage_error(err, "report takes a task id and [text | -]"),
    };
    if !valid_task_id(id) { return usage_error(err, &format!("invalid task id for report: {id:?}")); }
    let body = match read_body(text, stdin, err) { Ok(body) => body, Err(code) => return code };
    let body = body.trim_matches('\n');
    if body.trim().is_empty() { return fail(err, "the report is empty"); }
    if body.len() > MAX_BYTES { return fail(err, &format!("report exceeds {MAX_BYTES} bytes")); }
    if let Some(c) = forbidden_control(body) {
        return fail(err, &format!("report contains control character U+{:04X}; only tab and newline are allowed", c as u32));
    }
    let Some(inbox) = env.inbox() else { return fail(err, "AGENT_OFFICE_WORK_INBOX and AGENT_OFFICE_APP_DATA are not set"); };
    let dir = crate::auto_run::reports_dir(&inbox);
    match write(&dir, &format!("{id}.md"), format!("{body}\n").as_bytes()) {
        Ok(_) => 0,
        Err(e) => fail(err, &format!("failed to write {}: {e}", dir.display())),
    }
}

fn target_ids(args: &[String], flag: &str, err: &mut dyn Write) -> Result<Vec<String>, i32> {
    if args.is_empty() { return Err(usage_error(err, &format!("{flag} requires a task id"))); }
    let mut ids = vec![];
    for value in args { push_ids(&mut ids, Some(value), flag, err)?; }
    Ok(ids)
}

/// 완료 요청 파일을 쓴다. 보드나 수신함에 없는 id면 아무것도 쓰지 않고 1로 끝나
/// 에이전트가 잘못된 id를 바로 알 수 있게 한다. 이미 완료된 업무는 건너뛴다.
fn done(args: &[String], env: &TaskEnv, out: &mut dyn Write, err: &mut dyn Write, now: chrono::DateTime<chrono::Utc>) -> i32 {
    let requested = match target_ids(args, "done", err) { Ok(ids) => ids, Err(code) => return code };
    let board = match Board::load(env, err) { Ok(board) => board, Err(code) => return code };
    let unknown = board.unknown(&requested);
    if !unknown.is_empty() { return fail(err, &format!("no such task: {} (see office-task list)", unknown.join(", "))); }
    let (already, targets): (Vec<String>, Vec<String>) = requested.into_iter().partition(|id| board.status(id).as_deref() == Some("done"));
    for id in &already { let _ = writeln!(err, "office-task: {id} is already done"); }
    if targets.is_empty() { return 0; }
    match write_request(&board, &format!("---\ndone: {}\n---\n", targets.join(", ")), now, err) {
        Ok(()) => { for id in &targets { let _ = writeln!(out, "{id}"); } 0 }
        Err(code) => code,
    }
}

/// 삭제 요청 파일을 쓴다. 없는 id가 하나라도 있으면 아무것도 쓰지 않고 1이다.
/// 지운 업무를 기다리던 후속 업무는 그 선행만 풀리므로 stderr로 알린다.
fn delete(args: &[String], env: &TaskEnv, out: &mut dyn Write, err: &mut dyn Write, now: chrono::DateTime<chrono::Utc>) -> i32 {
    let targets = match target_ids(args, "delete", err) { Ok(ids) => ids, Err(code) => return code };
    let board = match Board::load(env, err) { Ok(board) => board, Err(code) => return code };
    let unknown = board.unknown(&targets);
    if !unknown.is_empty() { return fail(err, &format!("no such task: {} (see office-task list)", unknown.join(", "))); }
    if let Err(code) = write_request(&board, &format!("---\ndelete: {}\n---\n", targets.join(", ")), now, err) { return code; }
    for id in &targets {
        let waiting: Vec<String> = board.dependents(id).into_iter().filter(|d| !targets.contains(d)).collect();
        if !waiting.is_empty() { let _ = writeln!(err, "office-task: {} no longer wait(s) on {id}", waiting.join(", ")); }
        let _ = writeln!(out, "{id}");
    }
    0
}

/// 수정 요청 파일을 쓴다. 준 필드만 바꾼다. 대상이 없으면 1, 인자 오류는 2다.
fn edit(args: &[String], env: &TaskEnv, stdin: &mut dyn Read, out: &mut dyn Write, err: &mut dyn Write, now: chrono::DateTime<chrono::Utc>) -> i32 {
    let Some((id, args)) = args.split_first() else { return usage_error(err, "edit requires a task id") };
    if !valid_task_id(id) { return usage_error(err, &format!("invalid task id for edit: {id:?}")); }
    let mut title: Option<String> = None;
    let mut body: Option<String> = None;
    let mut repo_spec: Option<String> = None;
    let mut status: Option<String> = None;
    let mut plan: Option<bool> = None;
    let mut limits = RunLimitsPatch::default();
    let mut schedule: Option<String> = None;
    let (mut after, mut no_after) = (vec![], false);
    let (mut add, mut remove) = (vec![], vec![]);
    let (mut queue_root, mut queue_off, mut usage_guard): (Option<bool>, bool, Option<bool>) = (None, false, None);
    let mut usage_limits: Option<QueueUsageLimits> = None;
    let mut time_limit: Option<QueueTimeLimit> = None;
    let mut iter = args.iter();
    while let Some(arg) = iter.next() {
        let result = match arg.as_str() {
            "--make-queue" | "--remove-queue" if queue_root.is_some_and(|q| q != (arg == "--make-queue")) => Err(usage_error(err, "--make-queue cannot be combined with --remove-queue")),
            "--make-queue" => { queue_root = Some(true); Ok(()) }
            "--remove-queue" => { queue_root = Some(false); Ok(()) }
            "--queue-off" => { queue_off = true; Ok(()) }
            "--usage-guard" => parse_on_off(iter.next(), err).map(|on| usage_guard = Some(on)),
            "--usage-limit-5h" | "--usage-limit-week" => set_usage_limit(&mut usage_limits, arg, iter.next(), err),
            "--time-limit" | "--handoff-before" => set_time_limit(&mut time_limit, arg, iter.next(), err),
            "--title" => match iter.next() {
                Some(value) => { title = Some(value.split_whitespace().collect::<Vec<_>>().join(" ")); Ok(()) }
                None => Err(usage_error(err, "--title requires a value")),
            },
            "--body" => match iter.next() {
                Some(value) => read_body(value, stdin, err).map(|text| body = Some(text.trim_matches('\n').to_string())),
                None => Err(usage_error(err, "--body requires a value or -")),
            },
            "--to" | "--unassigned" => Err(usage_error(err, &format!("{arg}: {NO_ASSIGNEE}"))),
            "--repo" => match iter.next() {
                Some(value) if !value.trim().is_empty() && !value.contains(['\n', '\r']) => { repo_spec = Some(value.trim().to_string()); Ok(()) }
                _ => Err(usage_error(err, "--repo requires a checkout name, ID, path, remote URL, . or none")),
            },
            "--status" => match iter.next() {
                Some(value) if STATUSES.contains(&value.as_str()) => { status = Some(value.clone()); Ok(()) }
                Some(value) => Err(usage_error(err, &format!("invalid --status {value:?}; use one of {}", STATUSES.join(", ")))),
                None => Err(usage_error(err, "--status requires a value")),
            },
            "--after" => push_ids(&mut after, iter.next(), "--after", err),
            "--no-after" => { no_after = true; Ok(()) }
            "--max-follow-ups" | "--permission-wait-minutes" => set_limit(&mut limits, arg, iter.next(), err),
            "--plan" | "--no-plan" if plan.is_some_and(|p| p != (arg == "--plan")) => Err(usage_error(err, "--plan cannot be combined with --no-plan")),
            "--plan" => { plan = Some(true); Ok(()) }
            "--no-plan" => { plan = Some(false); Ok(()) }
            "--at" | "--every" => set_schedule(&mut schedule, arg, iter.next(), err),
            "--no-schedule" if schedule.is_some() => Err(usage_error(err, "use only one of --at, --every and --no-schedule")),
            "--no-schedule" => { schedule = Some("none".into()); Ok(()) }
            "--add-after" => push_ids(&mut add, iter.next(), "--add-after", err),
            "--remove-after" => push_ids(&mut remove, iter.next(), "--remove-after", err),
            "--enable-queue" | "--queue-on" | "--queue-enabled" =>
                Err(usage_error(err, &format!("{arg}: only a person turns a work queue on, in the app; make and configure it here, then tell the user it waits for them"))),
            "--queue" | "--retry-of" | "--queue-root" =>
                Err(usage_error(err, &format!("{arg}: a task cannot be moved into or out of a queue's requests; add a new request with office-task add --queue, or make the task a queue root with --make-queue"))),
            other => Err(usage_error(err, &format!("unknown argument for edit: {other:?}"))),
        };
        if let Err(code) = result { return code; }
    }
    if no_after && !after.is_empty() { return usage_error(err, "--no-after cannot be combined with --after"); }
    // 선행 전체 교체(`after`)와 하나씩 더하고 빼기는 섞지 않는다.
    let after = (no_after || !after.is_empty()).then_some(after);
    if after.is_some() && !(add.is_empty() && remove.is_empty()) {
        return usage_error(err, "--after/--no-after replace all prerequisites; do not combine them with --add-after/--remove-after");
    }
    if title.is_none() && body.is_none() && repo_spec.is_none() && status.is_none() && plan.is_none() && limits == RunLimitsPatch::default() && schedule.is_none() && after.is_none() && add.is_empty() && remove.is_empty()
        && queue_root.is_none() && !queue_off && usage_guard.is_none() && usage_limits.is_none() && time_limit.is_none() {
        return usage_error(err, "edit needs at least one change");
    }
    if queue_root == Some(true) && (queue_off || plan == Some(true) || schedule.as_deref().is_some_and(|s| s != "none") || after.as_ref().is_some_and(|a| !a.is_empty()) || !add.is_empty()) {
        return usage_error(err, "--make-queue takes no --queue-off, --plan, --at, --every, --after or --add-after: a new queue starts turned off and a queue root has no prerequisites");
    }
    if queue_root == Some(false) && (usage_guard.is_some() || usage_limits.is_some() || time_limit.is_some()) {
        return usage_error(err, "--usage-guard, --usage-limit-5h/--usage-limit-week and --time-limit/--handoff-before cannot be combined with --remove-queue");
    }
    if let Some(limit) = time_limit {
        if let Err(message) = check_time_limit_pair(limit) { return usage_error(err, &message); }
    }
    if let Some(c) = title.as_deref().and_then(forbidden_control).or_else(|| body.as_deref().and_then(forbidden_control)) {
        return fail(err, &format!("title or body contains control character U+{:04X}; only tab and newline are allowed", c as u32));
    }
    let board = match Board::load(env, err) { Ok(board) => board, Err(code) => return code };
    if !board.unknown(std::slice::from_ref(id)).is_empty() { return fail(err, &format!("no such task: {id} (see office-task list)")); }
    let repo = match repo_spec.as_deref() {
        Some(spec) => match task_repo(env, Some(spec), err) { Ok(repo) => Some(repo), Err(code) => return code },
        None => None,
    };
    if let Some(item) = board.item(id) {
        if repo.is_some() && item.get("queueRoot").and_then(|v| v.as_str()).is_some() {
            return fail(err, &format!("{id} is a work queue request; it works in its queue's repository (change the queue root's --repo)"));
        }
        if let Err(message) = check_queue_edit(&board, id, item, queue_root, queue_off, usage_guard.is_some() || usage_limits.is_some() || time_limit.is_some()) { return fail(err, &message); }
        // 제한이 없는 큐에 인계 시점만 바꾸면 앱이 무시한다. 미리 알린다.
        if let Some(QueueTimeLimit { minutes: None, handoff_minutes: Some(handoff) }) = time_limit {
            match item.pointer("/queue/timeLimit/minutes").and_then(|v| v.as_u64()) {
                None => return fail(err, &format!("{id} has no time limit; add --time-limit <minutes>")),
                Some(minutes) if u64::from(handoff) >= minutes => return fail(err, &format!("--handoff-before must be shorter than the {minutes}-minute time limit")),
                Some(_) => {}
            }
        }
        let field = |key: &str| item.get(key).and_then(|v| v.as_str()).unwrap_or("").to_string();
        let next_title = title.clone().unwrap_or_else(|| field("title"));
        let next_body = body.clone().unwrap_or_else(|| field("body"));
        if next_title.trim().is_empty() && next_body.trim().is_empty() { return fail(err, "the task would have no title and no body"); }
    }
    // 켜진 예약의 실행 내용을 바꾸면 앱이 예약을 끈다. 사람이 다시 켜야 하므로 미리 알린다.
    let changes_run = title.is_some() || body.is_some() || repo.is_some() || plan.is_some() || limits != RunLimitsPatch::default()
        || schedule.as_deref().is_some_and(|s| s != "none") || after.is_some() || !add.is_empty() || !remove.is_empty();
    let queue_on = board.item(id).is_some_and(|item| item.pointer("/queue/enabled").and_then(|v| v.as_bool()) == Some(true));
    if queue_off && queue_on {
        let _ = writeln!(err, "office-task: the queue will be turned off; a request it is running now is still judged, and a person turns it on again in the app");
    } else if queue_on && (body.is_some() || repo.is_some()) {
        let _ = writeln!(err, "office-task: changing a turned-on queue's body or repository turns it off; a person must turn it on again in the app");
    }
    if queue_root == Some(true) { let _ = writeln!(err, "office-task: the queue starts turned off; a person must turn it on in the app"); }
    if changes_run && board.item(id).is_some_and(|item| item.pointer("/schedule/enabled").and_then(|v| v.as_bool()) == Some(true)) {
        let _ = writeln!(err, "office-task: this task's schedule will be turned off; a person must turn it on again in the app");
    } else if schedule.as_deref().is_some_and(|s| s != "none") {
        let _ = writeln!(err, "office-task: the schedule starts turned off; a person must turn it on in the app");
    }
    let linked: Vec<String> = after.iter().flatten().chain(&add).cloned().collect();
    if linked.contains(id) { return usage_error(err, &format!("{id} cannot wait on itself")); }
    warn_unknown_references(env, &linked, err);
    let mut text = format!("---\nedit: {id}\n");
    if let Some(title) = &title { text.push_str(&format!("title: {title}\n")); }
    if let Some(repo) = &repo { text.push_str(&format!("repo: {repo}\n")); }
    if let Some(status) = &status { text.push_str(&format!("status: {status}\n")); }
    write_limit_fields(&mut text, &limits);
    if let Some(plan) = plan { text.push_str(&format!("plan: {plan}\n")); }
    if let Some(schedule) = &schedule { text.push_str(&format!("schedule: {schedule}\n")); }
    if let Some(after) = &after { text.push_str(&format!("after: {}\n", after.join(", "))); }
    if !add.is_empty() { text.push_str(&format!("add-after: {}\n", add.join(", "))); }
    if !remove.is_empty() { text.push_str(&format!("remove-after: {}\n", remove.join(", "))); }
    if let Some(on) = queue_root { text.push_str(&format!("queue-root: {on}\n")); }
    if queue_off { text.push_str("queue-enabled: false\n"); }
    if let Some(on) = usage_guard { text.push_str(&format!("queue-usage-guard: {on}\n")); }
    write_usage_limits(&mut text, usage_limits);
    write_time_limit(&mut text, time_limit);
    if body.is_some() { text.push_str("body: replace\n"); }
    text.push_str("---\n");
    if let Some(body) = body.as_deref().filter(|b| !b.is_empty()) { text.push_str(body); text.push('\n'); }
    match write_request(&board, &text, now, err) {
        Ok(()) => { let _ = writeln!(out, "{id}"); 0 }
        Err(code) => code,
    }
}

/// `--usage-limit-5h|--usage-limit-week <50-100|default>` 하나를 모은다.
fn set_usage_limit(limits: &mut Option<QueueUsageLimits>, arg: &str, value: Option<&String>, err: &mut dyn Write) -> Result<(), i32> {
    let Some(limit) = value.and_then(|v| parse_usage_limit(v)) else {
        return Err(usage_error(err, &format!("{arg} takes a whole percentage from {USAGE_LIMIT_MIN} to {USAGE_LIMIT_MAX}, or default ({USAGE_LIMIT_DEFAULT})")));
    };
    let limits = limits.get_or_insert_with(Default::default);
    if arg == "--usage-limit-5h" { limits.session = Some(limit); } else { limits.weekly = Some(limit); }
    Ok(())
}
/// 한계선을 수신함 머리 줄로.
fn write_usage_limits(text: &mut String, limits: Option<QueueUsageLimits>) {
    let Some(limits) = limits else { return };
    if let Some(v) = limits.session { text.push_str(&format!("queue-usage-limit-5h: {v}\n")); }
    if let Some(v) = limits.weekly { text.push_str(&format!("queue-usage-limit-week: {v}\n")); }
}

/// `--time-limit <분|off>`·`--handoff-before <분>` 하나를 모은다.
fn set_time_limit(limit: &mut Option<QueueTimeLimit>, arg: &str, value: Option<&String>, err: &mut dyn Write) -> Result<(), i32> {
    let entry = limit.get_or_insert_with(Default::default);
    if arg == "--time-limit" {
        let Some(minutes) = value.and_then(|v| parse_time_limit(v)) else {
            return Err(usage_error(err, &format!("--time-limit takes whole minutes from {QUEUE_TIME_LIMIT_MIN} to {QUEUE_TIME_LIMIT_MAX}, or off")));
        };
        entry.minutes = Some(minutes);
    } else {
        let Some(minutes) = value.and_then(|v| parse_handoff_minutes(v)) else {
            return Err(usage_error(err, "--handoff-before takes whole minutes before the deadline (1 or more)"));
        };
        entry.handoff_minutes = Some(minutes);
    }
    Ok(())
}
/// 같이 준 제한과 인계 시점이 맞는지.
fn check_time_limit_pair(limit: QueueTimeLimit) -> Result<(), String> {
    match (limit.minutes, limit.handoff_minutes) {
        (Some(0), Some(_)) => Err("--handoff-before cannot be combined with --time-limit off".into()),
        (Some(m), Some(h)) if h >= m => Err(format!("--handoff-before must be shorter than --time-limit ({m} minutes)")),
        _ => Ok(()),
    }
}
/// 처리 시간 제한을 수신함 머리 줄로.
fn write_time_limit(text: &mut String, limit: Option<QueueTimeLimit>) {
    let Some(limit) = limit else { return };
    match limit.minutes {
        Some(0) => text.push_str("queue-time-limit: off\n"),
        Some(m) => text.push_str(&format!("queue-time-limit: {m}\n")),
        None => {}
    }
    if let Some(h) = limit.handoff_minutes { text.push_str(&format!("queue-handoff-before: {h}\n")); }
}

/// `--usage-guard on|off` 값.
fn parse_on_off(value: Option<&String>, err: &mut dyn Write) -> Result<bool, i32> {
    match value.map(|v| v.trim().to_ascii_lowercase()).as_deref() {
        Some("on" | "true" | "yes") => Ok(true),
        Some("off" | "false" | "no") => Ok(false),
        _ => Err(usage_error(err, "--usage-guard takes on or off")),
    }
}

/// 큐 만들기·해제·끄기·설정을 보드의 업무에 할 수 있는지. 앱(`queueCreateBlocked`·`canRemoveQueue`)과 같은 규칙이다.
/// 앱도 반영할 때 다시 검사한다. 끄기(`queue_off`)·사용량 대기는 큐가 있어야 한다(만들기와 함께면 된다).
fn check_queue_edit(board: &Board, id: &str, item: &serde_json::Value, queue_root: Option<bool>, queue_off: bool, usage_guard: bool) -> Result<(), String> {
    let is_queue = item.get("queue").is_some_and(|q| q.is_object());
    let has = |key: &str| item.get(key).is_some_and(|v| !v.is_null() && v != &serde_json::Value::Bool(false));
    match queue_root {
        Some(true) if is_queue => return Err(format!("{id} is already a work queue")),
        Some(true) => {
            let why = if item.get("status").and_then(|v| v.as_str()) == Some("done") { Some("it is done") }
                else if has("queueRoot") { Some("it is a request in a queue") }
                else if has("received") { Some("it was received from another machine") }
                else if has("schedule") || has("scheduledFrom") { Some("it has a schedule") }
                else if has("plan") || item.get("dependsOn").and_then(|v| v.as_array()).is_some_and(|a| !a.is_empty()) || !board.dependents(id).is_empty() { Some("it is part of a plan") }
                else if item.get("autoRun").is_some_and(|r| r.is_object() && r.get("state").and_then(|s| s.as_str()) != Some("finished")) { Some("it has an unfinished auto-run") }
                else { None };
            if let Some(why) = why { return Err(format!("{id} cannot become a work queue: {why}")); }
        }
        Some(false) if !is_queue => return Err(format!("{id} is not a work queue")),
        Some(false) => {
            if !queue_off && item.pointer("/queue/enabled").and_then(|v| v.as_bool()) == Some(true) { return Err(format!("{id} is turned on; add --queue-off to turn it off and remove it")); }
            if item.pointer("/queue/current").is_some_and(|c| !c.is_null()) { return Err(format!("{id} is still running a request; wait until it is judged")); }
            let members = board.items.iter().filter(|i| i.get("queueRoot").and_then(|v| v.as_str()) == Some(id) && i.get("status").and_then(|v| v.as_str()) != Some("done")).count();
            if members > 0 { return Err(format!("{id} still has {members} request(s); finish or delete them first")); }
        }
        None if (queue_off || usage_guard) && !is_queue => return Err(format!("{id} is not a work queue; make it one with --make-queue")),
        None => {}
    }
    Ok(())
}

/// 보드 업무를 타입으로. 읽지 못하는 항목은 건너뛴다(앱이 쓴 파일이라 보통 없다).
fn typed_items(board: &Board) -> Vec<crate::types::WorkItem> {
    board.items.iter().filter_map(|v| serde_json::from_value(v.clone()).ok()).collect()
}

fn read_doc(value: &str, stdin: &mut dyn Read, err: &mut dyn Write) -> Result<String, i32> {
    let limit = (crate::plan_md::MAX_DOC_BYTES + 1) as u64;
    let mut bytes = vec![];
    let result = if value == "-" {
        stdin.take(limit).read_to_end(&mut bytes)
    } else {
        std::fs::File::open(value).and_then(|f| f.take(limit).read_to_end(&mut bytes))
    };
    if let Err(e) = result { return Err(fail(err, &format!("failed to read {value}: {e}"))); }
    String::from_utf8(bytes).map_err(|_| fail(err, &format!("{value} is not UTF-8")))
}

/// `import`: 플랜 마크다운 하나를 검사하고 수신함 요청으로 쓴다. 문제가 있으면 줄 번호와 함께 모두 알리고 1.
#[allow(clippy::too_many_arguments)]
fn import(args: &[String], env: &TaskEnv, via_host: bool, stdin: &mut dyn Read, out: &mut dyn Write, err: &mut dyn Write, now: chrono::DateTime<chrono::Utc>) -> i32 {
    let (mut force, mut dry_run, mut source) = (false, false, None);
    for arg in args {
        match arg.as_str() {
            "--force" => force = true,
            "--dry-run" => dry_run = true,
            other if source.is_none() && (other == "-" || !other.starts_with("--")) => source = Some(other.to_string()),
            other => return usage_error(err, &format!("unknown argument for import: {other:?}")),
        }
    }
    let Some(source) = source else { return usage_error(err, "import needs a Markdown file or - for stdin (start from: office-task template)") };
    let text = match read_doc(&source, stdin, err) { Ok(t) => t, Err(code) => return code };
    let report = |issues: &[crate::plan_md::Issue], err: &mut dyn Write| {
        let _ = writeln!(err, "office-task: the plan was not imported ({} problem(s)):", issues.len());
        for i in issues { let _ = writeln!(err, "  {}", escape_controls(&crate::plan_md::issue_line(i))); }
        1
    };
    let mut doc = match crate::plan_md::parse(&text) { Ok(doc) => doc, Err(issues) => return report(&issues, err) };
    let board = match Board::load(env, err) { Ok(board) => board, Err(code) => return code };
    let items = typed_items(&board);
    let repos = env.repos().unwrap_or_default();
    // `repo: .`은 부른 폴더의 저장소다. 앱은 다시 맞출 때 폴더를 모르므로 id로 바꿔 쓴다.
    let here = env.cwd.as_deref().and_then(|cwd| crate::repo_registry::entry_for_dir(&repos, cwd)).map(|e| e.id.clone());
    crate::plan_md::fill_dot_repo(&mut doc, here.as_deref());
    let pending: std::collections::HashSet<String> = board.pending.iter().cloned().collect();
    let new_ids = std::collections::HashSet::new();
    let opts = crate::plan_md::ResolveOpts { repos: &repos, force, new_ids: &new_ids, pending: &pending };
    let change = match crate::plan_md::resolve(&doc, &items, &opts) { Ok(c) => c, Err(issues) => return report(&issues, err) };
    let lines = crate::plan_md::summary_lines(&change);
    if change.is_noop() {
        let _ = writeln!(out, "{}", escape_controls(&lines[0]));
        let _ = writeln!(out, "nothing to change");
        return 0;
    }
    if dry_run {
        for line in &lines { let _ = writeln!(out, "{}", escape_controls(line)); }
        let _ = writeln!(out, "(dry run: nothing was written)");
        return 0;
    }
    let content = crate::plan_md::inbox_request(&doc, &change, force);
    if content.len() > crate::persistence::work_inbox::MAX_PLAN_BYTES { return fail(err, "the plan is too large"); }
    let random = uuid::Uuid::new_v4().simple().to_string();
    let name = format!("{}-{}.md", now.format("%Y%m%dT%H%M%S%3fZ"), &random[..8]);
    if let Err(e) = write(&board.inbox, &name, content.as_bytes()) { return fail(err, &format!("failed to write {}: {e}", board.inbox.display())); }
    for line in &lines { let _ = writeln!(out, "{}", escape_controls(line)); }
    wait_applied(&board.inbox, &name, env.apply_wait_ms, via_host, err)
}

/// 앱이 요청 파일을 가져갈 때까지 기다린다. 그사이 보드가 바뀌어 맞지 않으면 앱이 `rejected/`로 옮긴다.
fn wait_applied(inbox: &Path, name: &str, wait_ms: u64, via_host: bool, err: &mut dyn Write) -> i32 {
    if wait_ms == 0 { return 0; }
    let start = std::time::Instant::now();
    let error = inbox.join("rejected").join(format!("{name}.error"));
    while start.elapsed().as_millis() < wait_ms as u128 {
        if let Ok(text) = std::fs::read_to_string(&error) {
            let mut lines = text.lines();
            let code = lines.next().unwrap_or("");
            let detail = lines.next().unwrap_or("");
            let _ = writeln!(err, "office-task: the app rejected the import ({code}): {}", escape_controls(detail));
            return 1;
        }
        if !inbox.join(name).exists() {
            let _ = writeln!(err, "office-task: {}", if via_host { "sent to the host board" } else { "applied to the board" });
            return 0;
        }
        std::thread::sleep(std::time::Duration::from_millis(250));
    }
    let _ = writeln!(err, "office-task: written to the inbox; the app applies it when it runs (rejections go to {}/rejected)", inbox.display());
    0
}

/// `export`: 플랜 하나를 마크다운으로.
fn export(args: &[String], env: &TaskEnv, out: &mut dyn Write, err: &mut dyn Write) -> i32 {
    let (mut id, mut target) = (None, None);
    let mut iter = args.iter();
    while let Some(arg) = iter.next() {
        match arg.as_str() {
            "--out" => match iter.next() {
                Some(path) => target = Some(path.clone()),
                None => return usage_error(err, "--out requires a file path"),
            },
            other if id.is_none() && valid_task_id(other) => id = Some(other.to_string()),
            other => return usage_error(err, &format!("unknown argument for export: {other:?}")),
        }
    }
    let Some(id) = id else { return usage_error(err, "export requires the plan root id") };
    let board = match Board::load(env, err) { Ok(board) => board, Err(code) => return code };
    let items = typed_items(&board);
    let repos = env.repos().unwrap_or_default();
    let text = match crate::plan_md::export(&id, &items, &repos) {
        Ok(text) => text,
        Err(issue) => return fail(err, &issue.message),
    };
    match target {
        Some(path) => match std::fs::write(&path, text) {
            Ok(()) => { let _ = writeln!(out, "{path}"); 0 }
            Err(e) => fail(err, &format!("failed to write {path}: {e}")),
        },
        None => { let _ = out.write_all(text.as_bytes()); 0 }
    }
}

/// `template`: 채워 쓸 플랜 마크다운(설명은 앱 언어).
fn template(env: &TaskEnv, out: &mut dyn Write) -> i32 {
    let setting = env.data_dir()
        .and_then(|d| std::fs::read(d.join("settings.json")).ok())
        .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
        .and_then(|v| v.get("language").and_then(|l| l.as_str()).map(String::from))
        .unwrap_or_else(|| "system".into());
    let _ = out.write_all(crate::plan_md::template(crate::plan_md::template_lang_for_setting(&setting)).as_bytes());
    0
}

/// `show`의 저장소 줄: 이름(key), 물려받았으면 어디서 왔는지, 저장소 없음이면 홈.
fn repo_line(env: &TaskEnv, board: &Board, item: &serde_json::Value) -> String {
    let Some(repo) = json_repo(&board.items, item) else { return "none (starts in the character's desk folder ~/AgentOffice/<name>)".into() };
    let Some(key) = crate::repo_registry::repo_value_key(repo) else { return "none (starts in the character's desk folder ~/AgentOffice/<name>)".into() };
    let registry = env.repos().unwrap_or_default();
    let name = crate::repo_registry::repo_label(&registry, Some(repo)).unwrap_or_else(|| key.clone());
    let mut line = if name == key { key.clone() } else { format!("{name} ({key})") };
    if item.get("repo").is_none_or(|r| r.is_null()) { line.push_str(if item.get("queueRoot").and_then(|v| v.as_str()).is_some() { ", from its queue" } else { ", from its plan" }); }
    let entry = crate::repo_registry::entry_of_repo(&registry, repo);
    if let Some(e) = entry {
        line.push_str(&format!(" — {}", e.path));
        if let Some(note) = &e.note { line.push_str(&format!(" (note: {note})")); }
    } else { line.push_str(" — not registered on this machine"); }
    if let Some(sub) = repo.get("subpath").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) { line.push_str(&format!(", folder {sub}")); }
    if let Some(branch) = repo.get("branch").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) { line.push_str(&format!(", branch {branch}")); }
    let global = env.app_data.as_deref().is_none_or(crate::repo_registry::worktree_default);
    let repo_default = entry.and_then(|r| r.worktree);
    let default_worktree = repo_default.unwrap_or(global);
    let whose = if repo_default.is_some() { "repository default" } else { "default" };
    match repo.get("worktree").and_then(|v| v.as_bool()) {
        Some(true) => line.push_str(", own worktree"),
        Some(false) => line.push_str(", works in the clone directly"),
        None if default_worktree => line.push_str(&format!(", own worktree ({whose})")),
        None => line.push_str(&format!(", works in the clone directly ({whose})")),
    }
    line
}

/// 업무 하나를 본문까지 모두 보여 준다. 수신함에만 있는 업무는 앱이 가져간 뒤에 볼 수 있다.
fn show(id: &str, json: bool, env: &TaskEnv, out: &mut dyn Write, err: &mut dyn Write) -> i32 {
    let board = match Board::load(env, err) { Ok(board) => board, Err(code) => return code };
    let Some(item) = board.item(id) else {
        if board.pending.iter().any(|p| p == id) { return fail(err, &format!("{id} is in the inbox and not on the board yet; try again in a few seconds")); }
        return fail(err, &format!("no such task: {id} (see office-task list)"));
    };
    if json {
        let mut value = item.clone();
        value["waitedOnBy"] = serde_json::json!(board.dependents(id));
        if let Some(failure) = queue_failure_of(&board, item) { value["queueFailure"] = failure.clone(); }
        let _ = writeln!(out, "{}", serde_json::to_string_pretty(&value).unwrap_or_default());
        return 0;
    }
    let dir = env.data_dir().unwrap_or_default();
    let names: std::collections::HashMap<String, String> = load_profiles(&dir).unwrap_or_default().into_iter().collect();
    let field = |key: &str| item.get(key).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let who = |id: String| match names.get(&id) { Some(name) => format!("{name} ({id})"), None => format!("{id} (not a character on this machine)") };
    let mut lines = vec![format!("id: {id}"), format!("status: {}", field("status")), format!("repository: {}", repo_line(env, &board, item)), format!("title: {}", field("title"))];
    match (field("assigneeAgentId"), field("lastAssigneeAgentId")) {
        (current, _) if !current.is_empty() => lines.insert(3, format!("assignee: {}", who(current))),
        (_, last) if !last.is_empty() => lines.insert(3, format!("last assignee: {} (chosen again when it starts)", who(last))),
        _ => lines.insert(3, "assignee: none yet (chosen when it starts: office-task start <id> --to <name>)".replace("<id>", id)),
    }
    let after: Vec<String> = item.get("dependsOn").and_then(|v| v.as_array()).map(|ids| ids.iter().filter_map(|id| id.as_str())
        .map(|d| format!("{d} [{}]", board.status(d).unwrap_or_else(|| "deleted".into()))).collect()).unwrap_or_default();
    if !after.is_empty() { lines.push(format!("after: {}", after.join(", "))); }
    if item.get("plan").and_then(|v| v.as_bool()) == Some(true) {
        lines.push("plan root: yes (holds the plan memo; auto-run runs only the tasks it waits on)".into());
    }
    for (key, label) in [("maxFollowUps", "max-follow-ups"), ("permissionWaitMinutes", "permission-wait-minutes")] {
        if let Some(n) = item.get(key).and_then(|value| value.as_u64()) { lines.push(format!("{label}: {n}")); }
    }
    if let Some(schedule) = describe_schedule(item) { lines.push(format!("schedule: {schedule}")); }
    if let Some(from) = item.get("scheduledFrom").and_then(|v| v.as_str()) { lines.push(format!("scheduled run of: {from}")); }
    lines.extend(describe_queue(item));
    lines.extend(describe_queue_failure(id, item, queue_failure_of(&board, item)));
    let dependents = board.dependents(id);
    if !dependents.is_empty() { lines.push(format!("waited on by: {}", dependents.join(", "))); }
    for line in lines { let _ = writeln!(out, "{}", escape_controls(&line)); }
    let body = field("body");
    if !body.is_empty() {
        // 본문의 줄바꿈·탭은 그대로 두고 나머지 제어문자만 이스케이프한다.
        let body: String = body.split('\n').map(|line| line.split('\t').map(escape_controls).collect::<Vec<_>>().join("\t")).collect::<Vec<_>>().join("\n");
        let _ = writeln!(out, "\n{body}");
    }
    0
}

const LIST_STATUS_ORDER: [&str; 4] = ["review", "in_progress", "todo", "done"];

/// 목록 한 줄의 제목(비었으면 본문 앞 40자).
fn list_title(item: &serde_json::Value) -> String {
    let field = |key: &str| item.get(key).and_then(|v| v.as_str()).unwrap_or("").to_string();
    match field("title").trim() {
        "" => field("body").split_whitespace().collect::<Vec<_>>().join(" ").chars().take(40).collect(),
        title => title.to_string(),
    }
}

/// 저장된 업무 목록을 한 줄씩 보여준다. 앱이 아직 가져가지 않은 수신함 파일은 개수만 알린다.
fn list(env: &TaskEnv, all: bool, out: &mut dyn Write, err: &mut dyn Write) -> i32 {
    let Some(dir) = env.data_dir() else { return fail(err, "AGENT_OFFICE_WORK_INBOX and AGENT_OFFICE_APP_DATA are not set"); };
    let items = match load_items(&dir) { Ok(items) => items, Err(e) => return fail(err, &e) };
    let names: std::collections::HashMap<String, String> = load_profiles(&dir).unwrap_or_default().into_iter().collect();
    let field = |item: &serde_json::Value, key: &str| item.get(key).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let registry = env.repos().unwrap_or_default();
    let repo_of = |item: &serde_json::Value| -> String {
        crate::repo_registry::repo_label(&registry, json_repo(&items, item)).unwrap_or_else(|| "no repo".into())
    };
    let status_of: std::collections::HashMap<String, String> = items.iter().map(|item| (field(item, "id"), field(item, "status"))).collect();
    let mut shown: Vec<&serde_json::Value> = items.iter().filter(|item| all || field(item, "status") != "done").collect();
    let rank = |item: &serde_json::Value| LIST_STATUS_ORDER.iter().position(|s| *s == field(item, "status")).unwrap_or(LIST_STATUS_ORDER.len());
    shown.sort_by(|a, b| {
        rank(a)
            .cmp(&rank(b))
            .then(b.get("order").and_then(|v| v.as_f64()).unwrap_or(0.0).total_cmp(&a.get("order").and_then(|v| v.as_f64()).unwrap_or(0.0)))
            .then(b.get("createdAt").and_then(|v| v.as_i64()).unwrap_or(0).cmp(&a.get("createdAt").and_then(|v| v.as_i64()).unwrap_or(0)))
    });
    for item in &shown {
        let title = list_title(item);
        let who = assignee_note(Some(field(item, "assigneeAgentId").as_str()), Some(field(item, "lastAssigneeAgentId").as_str()), &names);
        let mut line = format!("{}  [{}]  [{}]{}  {}", field(item, "id"), field(item, "status"), repo_of(item), who, title);
        if item.get("plan").and_then(|v| v.as_bool()) == Some(true) { line.push_str("  (plan root)"); }
        if let Some(schedule) = describe_schedule(item) { line.push_str(&format!("  (schedule: {schedule})")); }
        match (item.get("queue").and_then(|q| q.get("enabled")).and_then(|v| v.as_bool()), item.get("queueRoot").and_then(|v| v.as_str())) {
            (Some(on), _) => line.push_str(if on { "  (work queue: on)" } else { "  (work queue: off)" }),
            (None, Some(root)) => line.push_str(&format!("  (queued in {root})")),
            _ => {}
        }
        let after: Vec<String> = item.get("dependsOn").and_then(|v| v.as_array()).map(|ids| ids.iter().filter_map(|id| id.as_str().map(String::from)).collect()).unwrap_or_default();
        if !after.is_empty() {
            let waiting = after.iter().any(|id| status_of.get(id).is_some_and(|status| status != "done"));
            line.push_str(&format!("  after: {}{}", after.join(", "), if waiting { " (blocked)" } else { "" }));
        }
        let _ = writeln!(out, "{}", escape_controls(&line));
    }
    if shown.is_empty() { let _ = writeln!(out, "(no tasks)"); }
    let pending = env.inbox().and_then(|inbox| std::fs::read_dir(inbox).ok()).map_or(0, |entries| entries.flatten()
        .filter(|entry| entry.file_name().to_str().is_some_and(|name| !name.starts_with('.') && name.ends_with(".md"))).count());
    if pending > 0 { let _ = writeln!(out, "({pending} inbox request(s) are not applied to the board yet)"); }
    0
}

/// 렌더러가 저장한 예약(`schedule`)을 수신함 명세와 같은 모양으로. 켜짐·다음 실행 시각을 붙인다.
/// `show`의 작업 큐 줄: 큐 루트의 켜짐, 또는 큐 요청의 루트·시도·요청자.
fn describe_queue(item: &serde_json::Value) -> Vec<String> {
    let mut lines = vec![];
    if let Some(queue) = item.get("queue").filter(|q| q.is_object()) {
        let on = queue.get("enabled").and_then(|v| v.as_bool()) == Some(true);
        lines.push(format!("work queue: {} (office-task add --queue {} adds a request)", if on { "on" } else { "off; a person turns it on in the app" }, item.get("id").and_then(|v| v.as_str()).unwrap_or("")));
    }
    if let Some(root) = item.get("queueRoot").and_then(|v| v.as_str()) { lines.push(format!("queued in: {root}")); }
    if let Some(n) = item.get("attempt").and_then(|v| v.as_u64()) {
        let retry = item.get("retryOf").and_then(|v| v.as_str()).map(|id| format!(", retry of {id}")).unwrap_or_default();
        lines.push(format!("attempt: {n} of {MAX_QUEUE_ATTEMPTS}{retry}"));
    }
    if let Some(requester) = item.get("requester") {
        let text = match requester.get("kind").and_then(|v| v.as_str()) {
            Some("agent") => {
                let id = requester.get("agentId").and_then(|v| v.as_str()).unwrap_or("");
                match requester.get("label").and_then(|v| v.as_str()) { Some(label) => format!("{label} ({id})"), None => id.to_string() }
            }
            _ => "a person".to_string(),
        };
        lines.push(format!("requested by: {text}"));
    }
    lines
}

/// 큐 요청의 가장 최근 실패 보고(루트 `queue.failures`, 렌더러 `queueFailureOf`와 같다).
fn queue_failure_of<'a>(board: &'a Board, item: &serde_json::Value) -> Option<&'a serde_json::Value> {
    let id = item.get("id").and_then(|v| v.as_str())?;
    let root = board.item(item.get("queueRoot").and_then(|v| v.as_str())?)?;
    root.get("queue")?.get("failures")?.as_array()?.iter().rev().find(|f| f.get("taskId").and_then(|v| v.as_str()) == Some(id))
}

/// `show`의 실패 줄: 판정 이유·작업자가 쓴 이유와 다시 넣는 법. 완료됐거나 다시 할 일로 돌렸으면 보이지 않는다.
fn describe_queue_failure(id: &str, item: &serde_json::Value, failure: Option<&serde_json::Value>) -> Vec<String> {
    let Some(failure) = failure.filter(|_| item.get("status").and_then(|v| v.as_str()) == Some("review")) else { return vec![] };
    let reason = match failure.get("reason").and_then(|v| v.as_str()).unwrap_or("") {
        "reported-failed" => "the worker reported failed",
        "no-report" => "the worker left no report",
        "permission-timeout" => "a permission prompt waited too long, so the session was stopped",
        "session-ended" => "the session ended before a report",
        "send-failed" => "the request could not be sent to the worker",
        "app-restarted" => "the app restarted twice while it ran",
        "time-limit" => "it ran past the queue's time limit, so the session was stopped (the report holds any handoff)",
        other => other,
    };
    let mut lines = vec![format!("failed: {reason}")];
    if let Some(detail) = failure.get("detail").and_then(|v| v.as_str()).map(str::trim).filter(|d| !d.is_empty()) {
        lines.push(format!("failure reason: {}", detail.replace(['\r', '\n'], " ")));
    }
    let attempt = item.get("attempt").and_then(|v| v.as_u64()).unwrap_or(1);
    let root = item.get("queueRoot").and_then(|v| v.as_str()).unwrap_or("");
    lines.push(if attempt < MAX_QUEUE_ATTEMPTS as u64 {
        format!("retry: fix the cause, then office-task add --queue {root} --retry-of {id} <title> [body|-]")
    } else {
        format!("retry: none left ({attempt} of {MAX_QUEUE_ATTEMPTS} tries used); fix the cause yourself or ask a person")
    });
    lines
}

fn describe_schedule(item: &serde_json::Value) -> Option<String> {
    let schedule = item.get("schedule")?;
    let rule = schedule.get("rule")?;
    let local = |ms: i64| chrono::DateTime::from_timestamp_millis(ms).map(|at| at.with_timezone(&chrono::Local).format("%Y-%m-%d %H:%M").to_string());
    let time = || rule.get("time").and_then(|v| v.as_str()).unwrap_or("?").to_string();
    let spec = match rule.get("kind")?.as_str()? {
        "once" => format!("at {}", local(rule.get("at")?.as_i64()?)?),
        "interval" => format!("every {}m", rule.get("minutes")?.as_u64()?),
        "daily" => format!("daily {}", time()),
        "weekly" => {
            const DAYS: [&str; 7] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
            let days: Vec<&str> = rule.get("days")?.as_array()?.iter().filter_map(|d| DAYS.get(d.as_u64()? as usize).copied()).collect();
            format!("weekly {} {}", days.join(","), time())
        }
        _ => return None,
    };
    let state = if schedule.get("enabled").and_then(|v| v.as_bool()) == Some(true) {
        match schedule.get("nextAt").and_then(|v| v.as_i64()).and_then(local) { Some(next) => format!("on, next {next}"), None => "on".into() }
    } else { "off; a person turns it on in the app".into() };
    Some(format!("{spec} ({state})"))
}

/// 저장된 값의 제어문자가 터미널에 해석되지 않게(ESC 시퀀스, OSC 52 등) `\x1b`처럼 적는다.
fn escape_controls(text: &str) -> String {
    let mut escaped = String::with_capacity(text.len());
    for c in text.chars() {
        if c.is_control() { escaped.push_str(&format!("\\x{:02x}", c as u32)); } else { escaped.push(c); }
    }
    escaped
}

/// 쓰기 규약: 같은 폴더의 `.<최종 이름>.tmp`에 끝까지 쓰고 rename한다.
fn write(inbox: &Path, name: &str, bytes: &[u8]) -> std::io::Result<PathBuf> {
    std::fs::create_dir_all(inbox)?;
    let tmp = inbox.join(format!(".{name}.tmp"));
    let target = inbox.join(name);
    let result = (|| {
        let mut file = std::fs::File::create(&tmp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        std::fs::rename(&tmp, &target)
    })();
    if result.is_err() { let _ = std::fs::remove_file(&tmp); }
    result.map(|()| target)
}

fn usage_error(err: &mut dyn Write, message: &str) -> i32 {
    let _ = write!(err, "office-task: {message}\n{USAGE}");
    2
}
fn fail(err: &mut dyn Write, message: &str) -> i32 {
    let _ = writeln!(err, "office-task: {message}");
    1
}

/// 사무실 shim 폴더. 공백 없는 OS temp에 둔다(권한 규칙·안내문에 경로가 박힌다).
pub fn shim_dir() -> PathBuf {
    std::env::temp_dir().join("agent-office").join("bin")
}

/// `shim_dir()` 아래 `name` shim 경로(Windows는 `.cmd`를 붙인다).
pub fn office_shim_path(name: &str) -> PathBuf {
    let name = if cfg!(windows) { format!("{name}.cmd") } else { name.to_string() };
    shim_dir().join(name)
}

/// `office-task` shim 경로.
pub fn shim_path() -> PathBuf {
    office_shim_path("office-task")
}

fn shim_body(exe: &Path, subcommand: &str) -> String {
    let exe = exe.display();
    if cfg!(windows) {
        format!("@echo off\r\n\"{exe}\" {subcommand} %*\r\n")
    } else {
        format!("#!/bin/sh\n# agent-office가 생성. 편집 금지.\nexec \"{exe}\" {subcommand} \"$@\"\n")
    }
}

/// `exe <subcommand> …`를 실행하는 shim을 `path`에 (재)작성한다. OS temp는 청소될 수 있어 세션 준비마다 부른다.
pub fn ensure_shim(path: &Path, exe: &Path, subcommand: &str) -> std::io::Result<()> {
    if let Some(parent) = path.parent() { std::fs::create_dir_all(parent)?; }
    crate::office_instructions::write_atomic(path, shim_body(exe, subcommand).as_bytes())?;
    crate::office_instructions::set_executable(path);
    Ok(())
}

/// shim이 없거나 내용이 다를 때만 다시 쓴다. 다시 썼으면 true.
/// 이미 떠 있는 세션은 env·안내문에 박힌 경로를 계속 쓰므로, 앱이 주기적으로 불러 OS temp 청소에서 되살린다.
pub fn refresh_shim(path: &Path, exe: &Path, subcommand: &str) -> std::io::Result<bool> {
    if std::fs::read(path).is_ok_and(|bytes| bytes == shim_body(exe, subcommand).as_bytes()) { return Ok(false); }
    ensure_shim(path, exe, subcommand).map(|()| true)
}

/// `interval`마다 `shims`(경로, 서브커맨드) 각각에 [`refresh_shim`]을 부르는 백그라운드 스레드를 띄운다(앱 수명 동안).
pub fn spawn_shim_keeper(shims: Vec<(PathBuf, &'static str)>, exe: PathBuf, interval: std::time::Duration) {
    let _ = std::thread::Builder::new().name("office-shims".into()).spawn(move || loop {
        for (path, subcommand) in &shims {
            if let Err(error) = refresh_shim(path, &exe, subcommand) {
                eprintln!("agent-office: failed to refresh {} shim: {error}", path.display());
            }
        }
        std::thread::sleep(interval);
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::persistence::work_inbox::{parse, scan, valid_task_id, Parsed};

    fn now() -> chrono::DateTime<chrono::Utc> { "2026-10-12T09:15:00.123Z".parse().unwrap() }
    fn call(args: &[&str], env: &TaskEnv, stdin: &str) -> (i32, String, String) {
        let args: Vec<String> = args.iter().map(|s| s.to_string()).collect();
        let (mut out, mut err) = (vec![], vec![]);
        let code = run_with(&args, env, &mut stdin.as_bytes(), &mut out, &mut err, now());
        (code, String::from_utf8(out).unwrap(), String::from_utf8(err).unwrap())
    }
    fn env(dir: &Path, agent: Option<&str>) -> TaskEnv {
        TaskEnv { work_inbox: Some(dir.to_path_buf()), app_data: None, agent_id: agent.map(Into::into), session_id: None, apply_wait_ms: 0, home: None, machine_name: None, trigger_label: None, cwd: None, local_data: None }
    }
    fn written(dir: &Path) -> Vec<(String, Parsed)> {
        let mut files: Vec<_> = std::fs::read_dir(dir).unwrap().map(|e| e.unwrap()).filter(|e| e.path().is_file()).map(|e| e.file_name().into_string().unwrap()).collect();
        files.sort();
        files.into_iter().map(|name| { let bytes = std::fs::read(dir.join(&name)).unwrap(); let parsed = parse(&name, &bytes).unwrap(); (name, parsed) }).collect()
    }

    #[test]
    fn only_add_creates_and_a_mistyped_command_writes_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let env = env(dir.path(), Some("a"));
        // 예전엔 제목으로 읽혀 `show` 업무가 생겼다.
        for args in [vec!["show"], vec!["shwo", "t-1"], vec!["My task"], vec!["--to", "a", "x"], vec!["--plan", "x"], vec!["--add", "x"], vec!["--", "x"]] {
            let (code, out, err) = call(&args, &env, "");
            assert!(code == 2 && out.is_empty() && err.contains("office-task add"), "{args:?}: {err}");
        }
        assert_eq!(call(&["show"], &env, "").0, 2);
        assert!(written(dir.path()).is_empty());
        // 예전 대시 형태는 같은 명령으로 받는다. 만들기만 `add`가 필요하다.
        assert!(call(&["--list"], &env, "").1.contains("(no tasks)"));
        assert_eq!(call(&["--show", "t-nope0000"], &env, "").0, 1);
        // `--host`·`--local`은 명령 앞이나 바로 뒤에, 명령마다 --help가 된다.
        assert_eq!(call(&["add", "--local", "x"], &env, "").0, 0);
        for args in [vec!["help"], vec!["-h"], vec!["show", "--help"], vec!["add", "--help"]] {
            let (code, out, _) = call(&args, &env, "");
            assert!(code == 0 && out.starts_with("usage: office-task"), "{args:?}");
        }
        assert_eq!(written(dir.path()).len(), 1);
    }

    #[test]
    fn report_overwrites_one_file_per_task_outside_the_request_queue() {
        let dir = tempfile::tempdir().unwrap();
        let env = env(dir.path(), Some("a"));
        assert_eq!(call(&["report", "t-1", "-"], &env, "status: done\r\nchanged: x\n\n"), (0, String::new(), String::new()));
        assert_eq!(call(&["report", "t-1", "status: blocked"], &env, "").0, 0);
        let report = crate::auto_run::reports_dir(dir.path()).join("t-1.md");
        assert_eq!(std::fs::read_to_string(&report).unwrap(), "status: blocked\n");
        // 수신함 scan은 하위 폴더를 건너뛰므로 보고가 요청으로 읽히지 않는다.
        assert!(scan(dir.path(), std::time::SystemTime::now()).unwrap().is_empty());
        assert_eq!(call(&["report", "t-1"], &env, "  \n").0, 1);
        assert_eq!(call(&["report", "../x", "hi"], &env, "").0, 2);
        assert_eq!(call(&["report"], &env, "").0, 2);
        assert_eq!(call(&["report", "t-1", "bad\u{7}"], &env, "").0, 1);
    }

    #[test]
    fn host_flag_and_received_sessions_use_the_host_board_copy() {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path();
        let env = TaskEnv { work_inbox: None, app_data: Some(app.into()), agent_id: Some("a1".into()), session_id: Some("s-recv".into()), apply_wait_ms: 0, home: None, machine_name: None, trigger_label: None, cwd: None, local_data: None };
        // 호스트 보드를 받기 전에는 --host가 실패하고 아무것도 쓰지 않는다.
        let (code, _, err) = call(&["--host", "add", "Up"], &env, "");
        assert_eq!(code, 1);
        assert!(err.contains("host board"), "{err}");
        crate::link::work::ClientWork::new(app.into()).write_board(&serde_json::json!({
            "deviceId": "d-7", "hostName": "Studio",
            "items": [{ "id": "t-host", "title": "On host", "body": "", "status": "todo", "order": 0, "sessionIds": [], "createdAt": 0, "updatedAt": 0 }],
            "agents": [{ "id": "boss", "name": "Boss" }, { "id": "d-7:a1", "name": "Ada" }],
        }));
        let host_inbox = crate::link::work::host_board_inbox(app);
        let local_inbox = app.join("work-inbox");
        // --host: 호스트 보드 수신함에, 담당 기본값은 이 캐릭터의 원격 id.
        let (code, out, err) = call(&["--host", "add", "Up"], &env, "");
        assert_eq!((code, err.as_str()), (0, ""));
        let (_, parsed) = written(&host_inbox).into_iter().find(|(_, p)| p.id.as_deref() == Some(out.trim())).unwrap();
        assert_eq!((parsed.assignee, parsed.repo.as_deref()), (None, Some("none")));
        assert!(!local_inbox.exists());
        // 호스트 보드 사본으로 목록·대상 확인을 한다.
        assert!(call(&["--host", "list"], &env, "").1.contains("On host"));
        assert_eq!(call(&["--host", "done", "t-host"], &env, "").0, 0);
        assert_eq!(call(&["done", "t-host"], &env, "").0, 1, "이 머신 보드에는 없다");
        // 받은 업무 세션이면 기본이 호스트 보드다. --local이면 이 머신 보드.
        crate::link::work::ClientWork::new(app.into()).remember_session("s-recv", "t-host");
        assert_eq!(call(&["report", "t-host", "status: done"], &env, "").0, 0);
        assert!(crate::auto_run::reports_dir(&host_inbox).join("t-host.md").exists());
        assert!(!crate::auto_run::reports_dir(&local_inbox).join("t-host.md").exists());
        let (code, out, _) = call(&["--local", "add", "Here"], &env, "");
        assert_eq!(code, 0);
        assert!(written(&local_inbox).into_iter().any(|(_, p)| p.id.as_deref() == Some(out.trim())));
        // 시작·저장소는 이 머신 앱에 묻는다.
        assert_eq!(call(&["--host", "start", "t-host", "--to", "Ada"], &env, "").0, 2);
        // 다른 세션은 이 머신 보드.
        let other = TaskEnv { session_id: Some("s-other".into()), ..TaskEnv { work_inbox: None, app_data: Some(app.into()), agent_id: Some("a1".into()), session_id: None, apply_wait_ms: 0, home: None, machine_name: None, trigger_label: None, cwd: None, local_data: None } };
        assert_eq!(call(&["report", "t-x", "status: done"], &other, "").0, 0);
        assert!(crate::auto_run::reports_dir(&local_inbox).join("t-x.md").exists());
    }

    #[test]
    fn tasks_have_no_assignee_and_point_to_start() {
        let dir = tempfile::tempdir().unwrap();
        let env = env(dir.path(), Some("agent-1"));
        let (code, out, err) = call(&["add", "Mine"], &env, "");
        assert_eq!((code, err.as_str()), (0, ""));
        let (_, parsed) = written(dir.path()).remove(0);
        assert_eq!((parsed.id.as_deref(), parsed.assignee, parsed.repo.as_deref()), (Some(out.trim()), None, Some("none")));
        for (args, needle) in [
            (vec!["add", "--to", "하나", "Theirs"], "--to is only for --start"),
            (vec!["add", "--unassigned", "Nobody"], "office-task start <id> --to <name>"),
            (vec!["add", "--start", "Who"], "--start needs --to"),
            (vec!["add", "--restart", "x"], "--restart is only for --start"),
            (vec!["add", "--start", "--to", "a", "--every", "1d", "x"], "--start cannot be combined"),
            (vec!["add", "--repo", "", "x"], "--repo requires"),
        ] {
            let (code, _, err) = call(&args, &env, "");
            assert!(code == 2 && err.contains(needle), "{args:?}: {err}");
        }
        assert_eq!(written(dir.path()).len(), 1);
    }

    /// 등록부(`app`·`docs` 둘)와 보드가 있는 앱 데이터. `cwd`는 부른 폴더.
    fn repo_board(items: &str, cwd: Option<&str>) -> (tempfile::TempDir, TaskEnv) {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_path_buf();
        std::fs::write(root.join("profiles.json"), r#"{"agents":[{"id":"a1","name":"하나"},{"id":"a2","name":"둘"}]}"#).unwrap();
        std::fs::write(root.join("work-items.json"), items).unwrap();
        std::fs::write(root.join("repos.json"), serde_json::json!({ "version": 1, "repos": [
            { "id": "r-app", "key": "github.com/acme/app", "name": "app", "path": root.join("w/app"), "remoteUrl": "github.com/acme/app", "kind": "remote", "order": 0 },
            { "id": "r-docs", "key": "local:m1:/w/docs", "name": "docs", "path": root.join("w/docs"), "kind": "local", "order": 1 },
        ] }).to_string()).unwrap();
        let env = TaskEnv { work_inbox: None, app_data: Some(root.clone()), agent_id: Some("a1".into()), session_id: None, apply_wait_ms: 0, home: None, machine_name: None, trigger_label: None, cwd: cwd.map(|c| root.join(c)), local_data: None };
        (dir, env)
    }

    #[test]
    fn repo_comes_from_the_flag_or_the_calling_folder() {
        let (dir, env) = repo_board("[]", Some("w/app/src"));
        let inbox = dir.path().join("work-inbox");
        let repo_of = |out: &str| written(&inbox).into_iter().find(|(_, p)| p.id.as_deref() == Some(out.trim())).unwrap().1.repo;
        // 생략하면 부른 폴더의 저장소, 이름·원격 주소·.·none도 받는다.
        for (args, want) in [
            (vec!["add", "Here"], "checkout:r-app:github.com/acme/app"), (vec!["add", "--repo", "docs", "D"], "checkout:r-docs:local:m1:/w/docs"),
            (vec!["add", "--repo", "git@github.com:acme/app.git", "U"], "checkout:r-app:github.com/acme/app"), (vec!["add", "--repo", ".", "Dot"], "checkout:r-app:github.com/acme/app"),
            (vec!["add", "--repo", "none", "Home"], "none"),
        ] {
            let (code, out, err) = call(&args, &env, "");
            assert_eq!((code, err.as_str()), (0, ""), "{args:?}");
            assert_eq!(repo_of(&out).as_deref(), Some(want), "{args:?}");
        }
        let (code, _, err) = call(&["add", "--repo", "nope", "x"], &env, "");
        assert!(code == 1 && err.contains("office-task repos list"), "{err}");
        // 등록되지 않은 폴더에서 부르면 저장소 없음으로 쓰고 알린다.
        let outside = TaskEnv { cwd: Some(dir.path().join("elsewhere")), ..repo_board("[]", None).1 };
        let outside = TaskEnv { app_data: Some(dir.path().into()), ..outside };
        let (code, out, err) = call(&["add", "Loose"], &outside, "");
        assert!(code == 0 && err.contains("is not in a registered repository") && err.contains("--repo"), "{err}");
        assert_eq!(repo_of(&out).as_deref(), Some("none"));
        let (code, _, err) = call(&["add", "--repo", ".", "x"], &outside, "");
        assert!(code == 1 && err.contains("--repo ."), "{err}");
        // 고치기: 저장소를 바꾸고, 큐 요청은 거절한다.
        std::fs::write(dir.path().join("work-items.json"), r#"[
            {"id":"w1","title":"A","body":"","status":"todo","order":0},
            {"id":"q1","title":"Q","body":"","status":"todo","order":1,"queue":{"enabled":true},"repo":{"key":"github.com/acme/app"}},
            {"id":"r1","title":"R","body":"","status":"todo","order":2,"queueRoot":"q1","attempt":1}
        ]"#).unwrap();
        std::fs::remove_dir_all(&inbox).unwrap();
        assert_eq!(call(&["edit", "w1", "--repo", "docs"], &env, "").0, 0);
        assert_eq!(written(&inbox).remove(0).1.edit.unwrap().repo.as_deref(), Some("checkout:r-docs:local:m1:/w/docs"));
        let (code, _, err) = call(&["edit", "q1", "--repo", "none"], &env, "");
        assert!(code == 0 && err.contains("turns it off"), "{err}");
        let (code, _, err) = call(&["edit", "r1", "--repo", "docs"], &env, "");
        assert!(code == 1 && err.contains("queue request"), "{err}");
    }

    /// 앱 대신 `task-requests/`에 답한다. `answer`는 요청 본문을 받아 답을 만든다.
    fn fake_app(data: PathBuf, answer: impl Fn(&serde_json::Value) -> serde_json::Value + Send + 'static) -> std::thread::JoinHandle<serde_json::Value> {
        std::thread::spawn(move || loop {
            let dir = data.join(crate::task_control::REQUESTS_DIR);
            let found = std::fs::read_dir(&dir).ok().and_then(|mut it| it.find_map(|e| {
                let name = e.ok()?.file_name().to_string_lossy().into_owned();
                (name.ends_with(".json") && !name.ends_with(".result.json") && !name.starts_with('.')).then_some(name)
            }));
            if let Some(name) = found {
                let body: serde_json::Value = serde_json::from_slice(&std::fs::read(dir.join(&name)).unwrap()).unwrap();
                std::fs::remove_file(dir.join(&name)).unwrap();
                crate::persistence::durable::write_atomic(&dir.join(format!("{}.result.json", name.trim_end_matches(".json"))), answer(&body).to_string().as_bytes()).unwrap();
                return body;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        })
    }

    #[test]
    fn start_asks_the_app_and_explains_refusals() {
        let (dir, env) = repo_board(r#"[{"id":"w1","title":"A","body":"","status":"todo","order":0,"repo":{"key":"github.com/acme/app"}}]"#, None);
        // 앱이 꺼져 있으면 실패로 알린다. 인자 오류는 2.
        let (code, _, err) = call(&["start", "w1", "--to", "하나"], &env, "");
        assert!(code == 1 && err.contains("start needs the app running"), "{err}");
        assert_eq!(call(&["start", "w1"], &env, "").0, 2);
        assert_eq!(call(&["start", "--to", "하나"], &env, "").0, 2);
        assert_eq!(call(&["start", "nope", "--to", "하나"], &env, "").0, 1);
        let env = TaskEnv { apply_wait_ms: 3_000, ..env };
        let app = fake_app(dir.path().into(), |_| serde_json::json!({ "agentName": "하나", "cwd": "/w/app", "concurrent": ["둘"] }));
        let (code, out, err) = call(&["start", "w1", "--to", "하나", "--restart"], &env, "");
        let asked = app.join().unwrap();
        assert_eq!((code, out.as_str()), (0, "started · 하나 · /w/app\n"), "{err}");
        assert!(err.contains("둘 also work(s) in this repository"), "{err}");
        assert_eq!(asked, serde_json::json!({ "op": "start", "itemId": "w1", "to": "하나", "restart": true, "fromAgent": "a1" }));
        let app = fake_app(dir.path().into(), |_| serde_json::json!({ "error": "work-send-restart-required: /w/other" }));
        let (code, _, err) = call(&["start", "w1", "--to", "하나"], &env, "");
        app.join().unwrap();
        assert!(code == 1 && err.contains("already running in /w/other") && err.contains("--restart"), "{err}");
        let app = fake_app(dir.path().into(), |_| serde_json::json!({ "plan": true, "agentName": "둘", "repo": "app" }));
        let (code, out, _) = call(&["start", "w1", "--to", "둘"], &env, "");
        app.join().unwrap();
        assert_eq!((code, out.as_str()), (0, "auto-run started · runner 둘 · app\n"));
        // add --start: 앱이 수신함 파일을 가져가면 시작한다. id는 stdout, 결과는 stderr.
        let inbox = dir.path().join("work-inbox");
        let picker = {
            let inbox = inbox.clone();
            std::thread::spawn(move || loop {
                if let Some(e) = std::fs::read_dir(&inbox).ok().and_then(|mut it| it.find_map(|e| e.ok().filter(|e| e.file_name().to_string_lossy().ends_with(".md")))) {
                    std::fs::remove_file(e.path()).unwrap();
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(20));
            })
        };
        let app = fake_app(dir.path().into(), |body| serde_json::json!({ "agentName": body["to"], "cwd": "/w/app" }));
        let (code, out, err) = call(&["add", "--repo", "app", "--start", "--to", "하나", "Now"], &env, "");
        picker.join().unwrap();
        let asked = app.join().unwrap();
        assert!(code == 0 && out.starts_with("t-") && out.lines().count() == 1 && err.contains("started · 하나"), "{out}{err}");
        assert_eq!(asked["itemId"], out.trim());
    }

    #[test]
    fn repos_list_and_show_registered_repositories() {
        let (dir, env) = repo_board(r#"[
            {"id":"w1","title":"Fix","body":"","status":"todo","order":0,"repo":{"key":"github.com/acme/app"},"lastAssigneeAgentId":"a2"},
            {"id":"w2","title":"Old","body":"","status":"done","order":1,"repo":{"key":"github.com/acme/app"}},
            {"id":"s1","title":"Step","body":"","status":"in_progress","order":2,"assigneeAgentId":"a1"},
            {"id":"p1","title":"Plan","body":"memo","status":"todo","order":3,"plan":true,"dependsOn":["s1"],"repo":{"key":"github.com/acme/app"}},
            {"id":"h1","title":"Home","body":"","status":"todo","order":4,"repo":{"none":true}}
        ]"#, Some("w/app"));
        let (code, out, _) = call(&["repos", "list"], &env, "");
        assert_eq!(code, 0);
        let docs = dir.path().join("w/docs").display().to_string();
        let app = dir.path().join("w/app").display().to_string();
        assert_eq!(out, format!("docs  r-docs  {docs}  tasks: 0\napp  r-app  {app}  tasks: 2\n(no repository: 1 open task(s), started in the character's desk folder)\n(the app is not running, so who works where is unknown)\n"));
        let (code, out, _) = call(&["repos", "show", "."], &env, "");
        assert_eq!(code, 0);
        assert!(out.contains("name: app\nid: r-app\nkey: github.com/acme/app\nkind: remote\n"), "{out}");
        assert!(out.contains("working: unknown (the app is not running)\nopen tasks: 2\n  w1  [todo]  last @둘  Fix\n  s1  [in_progress]  @하나  Step\n"), "{out}");
        assert!(out.contains("## Repository memo: app"), "{out}");
        // 앱이 켜져 있으면 그 저장소에서 일하는 캐릭터를 보인다.
        let env = TaskEnv { apply_wait_ms: 3_000, ..env };
        let fake = fake_app(dir.path().into(), |_| serde_json::json!({ "workers": [{ "agentId": "a1", "name": "하나", "repoKey": "github.com/acme/app", "phase": "working" }] }));
        let (_, out, _) = call(&["repos", "show", "app"], &env, "");
        fake.join().unwrap();
        assert!(out.contains("working: 하나 (working)"), "{out}");
        // 폴더 메모는 목록·상세·업무의 저장소 줄에 붙는다.
        let env = TaskEnv { apply_wait_ms: 0, ..env };
        crate::repo_registry::set_note(dir.path(), "r-app", "🕷️ 크롤링 전용").unwrap();
        let (_, out, _) = call(&["repos", "list"], &env, "");
        assert!(out.contains(&format!("app  r-app  {app}  tasks: 2  note: 🕷️ 크롤링 전용\n")), "{out}");
        let (_, out, _) = call(&["repos", "show", "app"], &env, "");
        assert!(out.contains("\nnote: 🕷️ 크롤링 전용\n"), "{out}");
        let (_, out, _) = call(&["show", "w1"], &env, "");
        assert!(out.contains("(note: 🕷️ 크롤링 전용)"), "{out}");
        assert_eq!(call(&["repos", "show", "nope"], &env, "").0, 1);
        assert_eq!(call(&["repos", "bogus"], &env, "").0, 2);
    }

    #[test]
    fn repos_add_and_remove_change_the_registry() {
        let (dir, env) = repo_board(r#"[{"id":"w1","title":"Fix","body":"","status":"todo","order":0,"repo":{"key":"github.com/acme/app"}}]"#, Some("w"));
        let git = |d: &Path, args: &[&str]| assert!(std::process::Command::new("git").args(args).current_dir(d).output().map(|o| o.status.success()).unwrap_or(false));
        let api = dir.path().join("w/api");
        std::fs::create_dir_all(api.join("src")).unwrap();
        git(&api, &["init", "-q"]);
        git(&api, &["remote", "add", "origin", "https://github.com/acme/api.git"]);
        // 상대 경로는 부른 폴더 기준, 하위 폴더를 줘도 최상위를 등록한다.
        let (code, out, err) = call(&["repos", "add", "api/src"], &env, "");
        assert_eq!((code, err.as_str()), (0, ""), "{out}");
        assert!(out.starts_with("added api  ") && out.contains("(top floor)"), "{out}");
        let list = env.repos().unwrap();
        assert_eq!(list.last().map(|r| r.key.as_str()), Some("github.com/acme/api"), "맨 위층");
        let (code, _, err) = call(&["repos", "add", "api"], &env, "");
        assert!(code == 1 && err.contains("already registered"), "{err}");
        let (code, _, err) = call(&["repos", "add", "nope"], &env, "");
        assert!(code == 1 && err.contains("is not a folder"), "{err}");
        // 빼기: 이름으로, 끝나지 않은 업무가 쓰면 알린다. 폴더는 그대로.
        let (code, out, err) = call(&["repos", "remove", "app"], &env, "");
        assert_eq!(code, 0, "{err}");
        assert!(out.starts_with("removed app from the registry"), "{out}");
        assert!(err.contains("1 open task(s) still use app"), "{err}");
        assert!(env.repos().unwrap().iter().all(|r| r.key != "github.com/acme/app"));
        let (code, out, err) = call(&["repos", "remove", "github.com/acme/api"], &env, "");
        assert!(code == 0 && err.is_empty() && out.starts_with("removed api"), "{out}{err}");
        assert!(api.is_dir());
        assert_eq!(call(&["repos", "remove", "app"], &env, "").0, 1);
        assert_eq!(call(&["repos", "add"], &env, "").0, 2);
    }

    #[test]
    fn inbox_falls_back_to_app_data_and_fails_without_either() {
        let dir = tempfile::tempdir().unwrap();
        let env = TaskEnv { work_inbox: None, app_data: Some(dir.path().into()), agent_id: None, session_id: None, apply_wait_ms: 0, home: None, machine_name: None, trigger_label: None, cwd: None, local_data: None };
        assert_eq!(call(&["add", "Task"], &env, "").0, 0);
        assert_eq!(written(&dir.path().join("work-inbox")).len(), 1);
        let (code, _, err) = call(&["add", "Task"], &TaskEnv::default(), "");
        assert_eq!(code, 1);
        assert!(err.contains("AGENT_OFFICE_WORK_INBOX"));
    }

    #[test]
    fn reads_body_from_stdin_and_round_trips_through_scan() {
        let dir = tempfile::tempdir().unwrap();
        let env = env(dir.path(), Some("a"));
        assert_eq!(call(&["add", "Title\nwith break", "-"], &env, "\r\n---\n  indented\r\n\n").0, 0);
        assert_eq!(call(&["add", "", "Body only"], &env, "").0, 0);
        let entries = scan(dir.path(), std::time::SystemTime::now()).unwrap();
        let mut got: Vec<_> = entries.iter().map(|e| (e.title.as_str(), e.body.as_str())).collect();
        got.sort();
        assert_eq!(got, vec![("", "Body only"), ("Title with break", "---\n  indented")]);
        // 임시 파일이 남지 않고 거부된 파일도 없다.
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 2);
    }

    #[test]
    fn rejects_empty_oversized_and_bad_arguments_without_writing() {
        let dir = tempfile::tempdir().unwrap();
        let env = env(dir.path(), Some("a"));
        assert_eq!(call(&["add", " ", "\n"], &env, "").0, 1);
        assert_eq!(call(&["add", "Big", "-"], &env, &"a".repeat(MAX_BYTES)).0, 1);
        let (code, _, err) = call(&["add", "Esc\u{1b}[8m"], &env, "");
        assert!(code == 1 && err.contains("U+001B"), "{err}");
        assert_eq!(call(&["add", "Body", "-"], &env, "line\rover").0, 1);
        assert_eq!(call(&["add", "--to", "a\nb", "Task"], &env, "").0, 2);
        assert_eq!(call(&["add", "--to"], &env, "").0, 2);
        assert_eq!(call(&[], &env, "").0, 2);
        assert_eq!(call(&["add", "a", "b", "c"], &env, "").0, 2);
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
        assert_eq!(call(&["--help"], &env, "").0, 0);
    }

    #[test]
    fn flags_after_title_are_text_and_double_dash_ends_flags() {
        let dir = tempfile::tempdir().unwrap();
        let env = env(dir.path(), Some("a"));
        assert_eq!(call(&["add", "--", "--to", "--unassigned"], &env, "").0, 0);
        let (_, parsed) = written(dir.path()).remove(0);
        assert_eq!((parsed.title.as_str(), parsed.body.as_str(), parsed.assignee.as_deref()), ("--to", "--unassigned", None));
    }

    #[test]
    fn after_links_prerequisites_by_the_printed_id() {
        let dir = tempfile::tempdir().unwrap();
        let env = env(dir.path(), Some("a"));
        let (code, first, _) = call(&["add", "Step 1"], &env, "");
        assert_eq!(code, 0);
        let first = first.trim().to_string();
        assert!(first.starts_with("t-") && valid_task_id(&first));
        let (code, second, _) = call(&["add", "--after", &first, "--after", &format!("w-x,{first}"), "Step 2"], &env, "");
        assert_eq!(code, 0);
        let entries = scan(dir.path(), std::time::SystemTime::now()).unwrap();
        let step2 = entries.iter().find(|e| e.title == "Step 2").unwrap();
        assert_eq!(step2.id.as_deref(), Some(second.trim()));
        assert_eq!(step2.after, vec![first.clone(), "w-x".to_string()]);
        assert_eq!(entries.iter().find(|e| e.title == "Step 1").unwrap().id.as_deref(), Some(first.as_str()));
        assert_eq!(call(&["add", "--after", "bad id!", "Step 3"], &env, "").0, 2);
        assert_eq!(call(&["add", "--after"], &env, "").0, 2);
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 2);
    }

    #[test]
    fn plan_marks_a_root_that_waits_on_steps() {
        let dir = tempfile::tempdir().unwrap();
        let env = env(dir.path(), Some("a"));
        let (code, err_out, err) = call(&["add", "--plan", "Goal"], &env, "");
        assert!(code == 2 && err_out.is_empty() && err.contains("--plan needs --after"), "{err}");
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
        let (_, step, _) = call(&["add", "Step"], &env, "");
        let (code, root, _) = call(&["add", "--after", step.trim(), "--plan", "Goal", "memo"], &env, "");
        assert_eq!(code, 0);
        let entries = scan(dir.path(), std::time::SystemTime::now()).unwrap();
        let goal = entries.iter().find(|e| e.id.as_deref() == Some(root.trim())).unwrap();
        assert!(goal.plan && goal.after == vec![step.trim().to_string()]);
        assert!(!entries.iter().find(|e| e.title == "Step").unwrap().plan);
        // 제목 뒤의 --plan은 본문 글자다.
        assert_eq!(call(&["add", "Title", "--plan"], &env, "").0, 0);
        let entries = scan(dir.path(), std::time::SystemTime::now()).unwrap();
        assert!(!entries.iter().find(|e| e.title == "Title").unwrap().plan);
    }

    #[test]
    fn list_shows_open_tasks_with_names_and_blocked_prerequisites() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("profiles.json"), r#"{"agents":[{"id":"a1","name":"하나"}]}"#).unwrap();
        std::fs::write(dir.path().join("repos.json"), r#"{"version":1,"repos":[{"id":"r-app","key":"github.com/acme/app","name":"app","path":"/w/app","kind":"remote","order":0}]}"#).unwrap();
        std::fs::write(dir.path().join("work-items.json"), r#"[
            {"id":"w1","title":"Design","body":"","status":"todo","order":0,"assigneeAgentId":"a1","repo":{"key":"github.com/acme/app"}},
            {"id":"w2","title":"","body":"Build   the\nthing","status":"todo","order":1,"dependsOn":["w1"],"lastAssigneeAgentId":"a1","repo":{"key":"github.com/x/other"}},
            {"id":"w0","title":"Old","body":"","status":"done","order":0},
            {"id":"w3","title":"Ship","body":"","status":"review","order":0,"dependsOn":["w0"],"plan":true}
        ]"#).unwrap();
        let env = TaskEnv { work_inbox: Some(dir.path().join("work-inbox")), app_data: None, agent_id: None, session_id: None, apply_wait_ms: 0, home: None, machine_name: None, trigger_label: None, cwd: None, local_data: None };
        assert_eq!(call(&["add", "Pending"], &env, "").0, 0);
        let (code, out, _) = call(&["list"], &env, "");
        assert_eq!(code, 0);
        assert_eq!(out, "w3  [review]  [no repo]  Ship  (plan root)  after: w0\nw2  [todo]  [x/other]  last @하나  Build the thing  after: w1 (blocked)\nw1  [todo]  [app]  @하나  Design\n(1 inbox request(s) are not applied to the board yet)\n");
        assert!(call(&["list", "--all"], &env, "").1.contains("w0  [done]"));
        assert_eq!(call(&["list", "x"], &env, "").0, 2);
        let empty = tempfile::tempdir().unwrap();
        std::fs::write(empty.path().join("work-items.json"), r#"[{"id":"w1","title":"a\u001b]52;c;aGk=\u0007b\tc\u009b","body":"","status":"todo","order":0}]"#).unwrap();
        let env = TaskEnv { work_inbox: None, app_data: Some(empty.path().into()), agent_id: None, session_id: None, apply_wait_ms: 0, home: None, machine_name: None, trigger_label: None, cwd: None, local_data: None };
        assert_eq!(call(&["list"], &env, "").1, "w1  [todo]  [no repo]  a\\x1b]52;c;aGk=\\x07b\\x09c\\x9b\n");
        std::fs::remove_file(empty.path().join("work-items.json")).unwrap();
        assert_eq!(call(&["list"], &TaskEnv { work_inbox: None, app_data: Some(empty.path().into()), agent_id: None, session_id: None, apply_wait_ms: 0, home: None, machine_name: None, trigger_label: None, cwd: None, local_data: None }, "").1, "(no tasks)\n");
    }

    #[test]
    fn warns_about_unknown_prerequisites_but_still_writes() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("work-items.json"), r#"[{"id":"w1","title":"A","body":"","status":"todo","order":0}]"#).unwrap();
        let env = TaskEnv { work_inbox: Some(dir.path().join("work-inbox")), app_data: None, agent_id: Some("p1".into()), session_id: None, apply_wait_ms: 0, home: None, machine_name: None, trigger_label: None, cwd: None, local_data: None };
        let (_, pending, _) = call(&["add", "Pending"], &env, "");
        // 보드·수신함에 있는 선행은 조용하다.
        let (code, _, err) = call(&["add", "--after", &format!("w1,{}", pending.trim()), "x"], &env, "");
        assert_eq!((code, err.as_str()), (0, ""));
        let (code, _, err) = call(&["add", "--after", "w1", "--after", "t-ghost0000", "x"], &env, "");
        assert!(code == 0 && err.contains("--after t-ghost0000: no such task") && !err.contains("w1"), "{err}");
        assert_eq!(std::fs::read_dir(dir.path().join("work-inbox")).unwrap().count(), 3);
    }

    #[test]
    fn queue_requests_record_the_requester_and_count_retries() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("profiles.json"), r#"{"agents":[{"id":"a1","name":"Ada"},{"id":"w1","name":"Writer"}]}"#).unwrap();
        let items = serde_json::json!([
            {"id":"q-root","title":"Docs","body":"Keep the docs site current","assigneeAgentId":"w1","status":"todo","order":0,"sessionIds":[],"queue":{"enabled":true},"createdAt":1,"updatedAt":1},
            {"id":"q-off","title":"Off","body":"x","status":"todo","order":1,"sessionIds":[],"queue":{"enabled":false},"createdAt":1,"updatedAt":1},
            {"id":"t-plain","title":"Plain","body":"","status":"todo","order":2,"sessionIds":[],"createdAt":1,"updatedAt":1},
            {"id":"t-fail1","title":"Update","body":"","status":"done","order":0,"sessionIds":[],"queueRoot":"q-root","attempt":1,"createdAt":1,"updatedAt":1},
            {"id":"t-fail3","title":"Update","body":"","status":"done","order":0,"sessionIds":[],"queueRoot":"q-root","attempt":3,"retryOf":"t-fail2","createdAt":1,"updatedAt":1},
            {"id":"t-other","title":"Other","body":"","status":"done","order":0,"sessionIds":[],"queueRoot":"q-off","attempt":1,"createdAt":1,"updatedAt":1},
        ]);
        std::fs::write(dir.path().join("work-items.json"), serde_json::to_vec(&items).unwrap()).unwrap();
        let env = TaskEnv { work_inbox: None, app_data: Some(dir.path().into()), agent_id: Some("a1".into()), session_id: Some("s-123".into()), apply_wait_ms: 0, home: Some((dir.path().into(), "a1".into())), machine_name: Some("ZBOOK".into()), trigger_label: None, cwd: None, local_data: None };
        let inbox = dir.path().join("work-inbox");
        let (code, out, err) = call(&["add", "--queue", "q-root", "Update the CLI page", "Add --queue."], &env, "");
        assert_eq!((code, err.as_str()), (0, ""));
        let entries = scan(&inbox, std::time::SystemTime::now()).unwrap();
        assert_eq!(entries[0].id.as_deref(), Some(out.trim()));
        assert_eq!(entries[0].assignee, None);
        assert_eq!(entries[0].queue, Some(QueueRequest {
            root: "q-root".into(), retry_of: None, attempt: 1, requester: Some("a1".into()), requester_session: Some("s-123".into()),
            requester_label: Some("Ada@ZBOOK".into()), requester_kind: None, rejected: None,
        }));
        std::fs::remove_dir_all(&inbox).unwrap();
        // 재시도는 앞 시도의 횟수를 잇는다. 꺼진 큐는 받되 알린다.
        let (code, _, err) = call(&["add", "--queue", "q-root", "--retry-of", "t-fail1", "Update"], &env, "");
        assert!(code == 0 && err.contains("attempt 2 of 3"), "{err}");
        assert_eq!(scan(&inbox, std::time::SystemTime::now()).unwrap()[0].queue.as_ref().map(|q| (q.attempt, q.retry_of.clone())), Some((2, Some("t-fail1".into()))));
        std::fs::remove_dir_all(&inbox).unwrap();
        let (code, _, err) = call(&["add", "--queue", "q-off", "Later"], &env, "");
        assert!(code == 0 && err.contains("turned off"), "{err}");
        std::fs::remove_dir_all(&inbox).unwrap();
        // 큐가 아닌 곳·없는 곳·다른 큐의 재시도·잘못된 조합은 쓰지 않는다.
        for (args, code, needle) in [
            (vec!["add", "--queue", "t-plain", "x"], 1, "is not a work queue"),
            (vec!["add", "--queue", "t-nope", "x"], 1, "no such task"),
            (vec!["add", "--queue", "q-root", "--retry-of", "t-plain", "x"], 1, "is not a work queue request"),
            (vec!["add", "--queue", "q-root", "--retry-of", "t-other", "x"], 1, "was a request to the queue q-off"),
            (vec!["add", "--queue", "q-root", "--retry-of", "t-gone", "x"], 1, "no such task"),
            (vec!["add", "--retry-of", "t-fail1", "x"], 2, "--retry-of needs --queue"),
            (vec!["add", "--queue", "q-root", "--repo", "none", "x"], 2, "--queue takes no"),
            (vec!["add", "--queue", "q-root", "--after", "t-plain", "x"], 2, "--queue takes no"),
            (vec!["add", "--queue", "bad/id", "x"], 2, "invalid task id"),
            (vec!["edit", "t-plain", "--queue", "q-root"], 2, "cannot be moved into or out of a queue's requests"),
            (vec!["edit", "q-off", "--enable-queue"], 2, "only a person turns a work queue on"),
        ] {
            let (got, _, err) = call(&args, &env, "");
            assert!(got == code && err.contains(needle), "{args:?}: {err}");
        }
        assert!(!inbox.exists() || std::fs::read_dir(&inbox).unwrap().next().is_none());
        // 세 번을 넘기면 받지 않고 거절 기록만 남긴다(앱이 사람에게 알린다).
        let (code, out, err) = call(&["add", "--queue", "q-root", "--retry-of", "t-fail3", "Update"], &env, "");
        assert!(code == 1 && out.is_empty() && err.contains("attempt 4 of t-fail3") && err.contains("a person has been told"), "{err}");
        let entries = scan(&inbox, std::time::SystemTime::now()).unwrap();
        let queue = entries[0].queue.as_ref().unwrap();
        assert_eq!((queue.attempt, queue.rejected.as_deref(), entries[0].title.as_str()), (4, Some("retry-limit"), "Update"));
        // show·list가 큐를 알린다.
        let (_, out, _) = call(&["show", "t-fail3"], &env, "");
        assert!(out.contains("queued in: q-root") && out.contains("attempt: 3 of 3, retry of t-fail2"), "{out}");
        let (_, out, _) = call(&["show", "q-root"], &env, "");
        assert!(out.contains("work queue: on"), "{out}");
        let (_, out, _) = call(&["list"], &env, "");
        assert!(out.contains("(work queue: on)") && out.contains("(work queue: off)"), "{out}");
        // 에이전트 밖에서 넣으면 사람의 요청이다.
        std::fs::remove_dir_all(&inbox).unwrap();
        let person = TaskEnv { agent_id: None, home: None, session_id: None, ..env };
        let (code, _, err) = call(&["add", "--queue", "q-root", "x"], &person, "");
        assert!(code == 0 && err.contains("a person's"), "{err}");
        let queue = scan(&inbox, std::time::SystemTime::now()).unwrap()[0].queue.clone().unwrap();
        assert_eq!((queue.requester, queue.requester_session, queue.requester_label), (None, None, None));
    }

    #[test]
    fn trigger_requests_go_through_the_queue_checks_and_record_the_trigger_as_requester() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("work-items.json"), r#"[
            {"id":"q-root","title":"Docs","body":"x","assigneeAgentId":"w1","status":"todo","order":0,"sessionIds":[],"queue":{"enabled":true},"createdAt":1,"updatedAt":1},
            {"id":"t-plain","title":"Plain","body":"","status":"todo","order":1,"sessionIds":[],"createdAt":1,"updatedAt":1}
        ]"#).unwrap();
        let at = now();
        let id = add_trigger_request(dir.path(), "q-root", "  Update   page ", "https://x/1\r\n", "Docs", at).unwrap();
        let next = add_trigger_request(dir.path(), "q-root", "Second", "", "Docs", at + chrono::Duration::milliseconds(1)).unwrap();
        let entries = scan(&dir.path().join("work-inbox"), std::time::SystemTime::now()).unwrap();
        let ids: Vec<_> = entries.iter().map(|e| e.id.clone().unwrap()).collect();
        assert_eq!(ids, [id, next], "written in output order");
        assert_eq!((entries[0].title.as_str(), entries[0].body.as_str()), ("Update page", "https://x/1"));
        let q = entries[0].queue.clone().unwrap();
        assert_eq!((q.requester, q.requester_kind.as_deref(), q.requester_label.as_deref(), q.attempt), (None, Some("trigger"), Some("Docs"), 1));
        assert!(add_trigger_request(dir.path(), "t-plain", "x", "", "Docs", at).unwrap_err().contains("is not a work queue"));
        assert!(add_trigger_request(dir.path(), "q-root", "x\u{1b}", "", "Docs", at).unwrap_err().contains("control character"));
    }
    #[test]
    fn show_explains_a_failed_queue_request_and_how_to_retry() {
        let dir = tempfile::tempdir().unwrap();
        let items = serde_json::json!([
            {"id":"q-root","title":"Docs","body":"","assigneeAgentId":"w1","status":"todo","order":0,"sessionIds":[],"createdAt":1,"updatedAt":1,
             "queue":{"enabled":true,"failures":[
                {"at":1,"taskId":"t-a","title":"A","reason":"no-report","requester":{"kind":"human"},"attempt":1},
                {"at":2,"taskId":"t-a","title":"A","reason":"reported-failed","detail":"no such page\nfix the link","requester":{"kind":"human"},"attempt":1},
                {"at":3,"taskId":"t-c","title":"C","reason":"session-ended","requester":{"kind":"human"},"attempt":3}]}},
            {"id":"t-a","title":"A","body":"","status":"review","order":0,"sessionIds":[],"queueRoot":"q-root","attempt":1,"createdAt":1,"updatedAt":1},
            {"id":"t-b","title":"B","body":"","status":"done","order":0,"sessionIds":[],"queueRoot":"q-root","attempt":1,"createdAt":1,"updatedAt":1},
            {"id":"t-c","title":"C","body":"","status":"review","order":0,"sessionIds":[],"queueRoot":"q-root","attempt":3,"createdAt":1,"updatedAt":1},
        ]);
        std::fs::write(dir.path().join("work-items.json"), serde_json::to_vec(&items).unwrap()).unwrap();
        let env = TaskEnv { work_inbox: None, app_data: Some(dir.path().into()), agent_id: None, session_id: None, apply_wait_ms: 0, home: None, machine_name: None, trigger_label: None, cwd: None, local_data: None };
        // 가장 최근 실패 보고를 보이고, 여러 줄 이유는 한 줄로 편다.
        let (_, out, _) = call(&["show", "t-a"], &env, "");
        assert!(out.contains("failed: the worker reported failed") && out.contains("failure reason: no such page fix the link"), "{out}");
        assert!(out.contains("retry: fix the cause, then office-task add --queue q-root --retry-of t-a"), "{out}");
        // 시도를 다 썼으면 다시 넣지 말라고 한다.
        let (_, out, _) = call(&["show", "t-c"], &env, "");
        assert!(out.contains("failed: the session ended") && out.contains("retry: none left (3 of 3"), "{out}");
        // 실패 보고가 없거나 완료된 요청은 실패 줄이 없다.
        let (_, out, _) = call(&["show", "t-b"], &env, "");
        assert!(!out.contains("failed:"), "{out}");
        let (_, out, _) = call(&["show", "--json", "t-a"], &env, "");
        let value: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(value["queueFailure"]["at"], 2);
    }

    #[test]
    fn import_checks_the_plan_and_writes_one_inbox_request() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("profiles.json"), r#"{"agents":[{"id":"a1","name":"Builder"}]}"#).unwrap();
        let app = dir.path().join("app");
        std::fs::write(dir.path().join("repos.json"), serde_json::json!({ "version": 1, "repos": [{ "id": "r-app", "key": "github.com/acme/app", "name": "app", "path": app, "kind": "remote", "order": 0 }] }).to_string()).unwrap();
        // 템플릿의 `repo: .`은 부른 폴더(등록된 저장소 안)다.
        let env = TaskEnv { work_inbox: None, app_data: Some(dir.path().into()), agent_id: Some("a1".into()), session_id: None, apply_wait_ms: 0, home: None, machine_name: None, trigger_label: None, cwd: Some(app.join("src")), local_data: None };
        let inbox = dir.path().join("work-inbox");
        // 필수값이 없으면 줄 번호와 함께 모두 알리고 쓰지 않는다.
        let (code, _, err) = call(&["import", "-"], &env, "# \n\n## Step\n\n```step\nto: Nobody\n```\n");
        assert_eq!(code, 1);
        assert!(err.contains("line 1: the heading has no title") && err.contains("plan memo"), "{err}");
        assert!(!inbox.exists());
        let (code, out, _) = call(&["template"], &env, "");
        assert_eq!(code, 0);
        let template = out;
        let (code, out, _) = call(&["import", "--dry-run", "-"], &env, &template);
        assert!(code == 0 && out.contains("(dry run") && out.contains("4 created"), "{out}");
        assert!(!inbox.exists());
        let (code, out, err) = call(&["import", "-"], &env, &template);
        assert_eq!(code, 0, "{err}");
        let root = out.lines().next().unwrap().split_whitespace().nth(1).unwrap().to_string();
        let entries = scan(&inbox, std::time::SystemTime::now()).unwrap();
        assert_eq!(entries.len(), 1);
        let plan = entries[0].plan_import.as_ref().unwrap();
        assert_eq!(plan.root_id, root);
        assert_eq!(plan.new_ids.len(), 4);
        assert!(plan.markdown.contains(&format!("id: {root}")));
        // 앱이 반영한 보드를 내보내면 같은 문서로 돌아온다.
        let doc = crate::plan_md::parse(&plan.markdown).unwrap();
        let empty = std::collections::HashSet::new();
        let new: std::collections::HashSet<String> = plan.new_ids.iter().cloned().collect();
        let repos = env.repos().unwrap();
        assert!(plan.markdown.contains("repo: r-app"), "`.`을 id로 바꿔 쓴다");
        let change = crate::plan_md::resolve(&doc, &[], &crate::plan_md::ResolveOpts { repos: &repos, force: false, new_ids: &new, pending: &empty }).unwrap();
        let items: Vec<serde_json::Value> = change.creates.iter().enumerate().map(|(n, c)| serde_json::json!({
            "id": c.id, "title": c.title, "body": c.body, "status": "todo", "order": n, "sessionIds": [], "dependsOn": c.depends_on,
            "plan": c.plan, "repo": c.repo, "createdAt": 0, "updatedAt": 0,
        })).collect();
        std::fs::write(dir.path().join("work-items.json"), serde_json::to_vec(&items).unwrap()).unwrap();
        std::fs::remove_dir_all(&inbox).unwrap();
        let (code, exported, err) = call(&["export", &root], &env, "");
        assert_eq!(code, 0, "{err}");
        assert!(exported.contains("repo: app\n"), "{exported}");
        // 다른 폴더(등록되지 않음)에서는 `repo: .`을 풀지 못한다.
        let elsewhere = TaskEnv { cwd: Some(dir.path().join("elsewhere")), ..TaskEnv { work_inbox: None, app_data: Some(dir.path().into()), agent_id: None, session_id: None, apply_wait_ms: 0, home: None, machine_name: None, trigger_label: None, cwd: None, local_data: None } };
        let (code, _, err) = call(&["import", "--dry-run", "-"], &elsewhere, &template);
        assert!(code == 1 && err.contains("repo: . (this folder)"), "{err}");
        let (code, out, _) = call(&["import", "-"], &env, &exported);
        assert!(code == 0 && out.contains("nothing to change"), "{out}");
        assert_eq!(call(&["export", "t-nope"], &env, "").0, 1);
        assert_eq!(call(&["import"], &env, "").0, 2);
        let (code, help, _) = call(&["import", "--help"], &env, "");
        assert!(code == 0 && help.contains("Size steps by context") && help.contains("--force"), "{help}");
    }

    #[test]
    fn done_writes_a_completion_request_only_for_known_open_tasks() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("work-items.json"), r#"[
            {"id":"w1","title":"A","body":"","status":"in_progress","order":0},
            {"id":"w0","title":"Old","body":"","status":"done","order":0}
        ]"#).unwrap();
        let env = TaskEnv { work_inbox: Some(dir.path().join("work-inbox")), app_data: None, agent_id: Some("a".into()), session_id: None, apply_wait_ms: 0, home: None, machine_name: None, trigger_label: None, cwd: None, local_data: None };
        let (code, _, err) = call(&["done", "w1", "nope"], &env, "");
        assert_eq!(code, 1);
        assert!(err.contains("no such task: nope"));
        assert!(!dir.path().join("work-inbox").exists());
        let (code, out, err) = call(&["done", "w1,w0"], &env, "");
        assert_eq!((code, out.as_str()), (0, "w1\n"));
        assert!(err.contains("w0 is already done"));
        // 수신함에만 있는 업무도 완료할 수 있다.
        let (_, pending, _) = call(&["add", "Fresh"], &env, "");
        assert_eq!(call(&["done", pending.trim()], &env, "").0, 0);
        let entries = scan(&dir.path().join("work-inbox"), std::time::SystemTime::now()).unwrap();
        // 테스트 시각이 고정이라 파일 이름순이 임의값 순서다.
        let mut requests: Vec<_> = entries.iter().filter(|e| !e.done.is_empty()).map(|e| e.done.clone()).collect();
        requests.sort();
        let mut expected = vec![vec!["w1".to_string()], vec![pending.trim().to_string()]];
        expected.sort();
        assert_eq!(requests, expected);
        assert_eq!(call(&["done", "w0"], &env, "").0, 0);
        assert_eq!(call(&["done"], &env, "").0, 2);
        assert_eq!(call(&["done", "bad id!"], &env, "").0, 2);
    }

    fn board(items: &str) -> (tempfile::TempDir, TaskEnv) {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("profiles.json"), r#"{"agents":[{"id":"a1","name":"하나"}]}"#).unwrap();
        std::fs::write(dir.path().join("work-items.json"), items).unwrap();
        let env = TaskEnv { work_inbox: Some(dir.path().join("work-inbox")), app_data: None, agent_id: Some("a1".into()), session_id: None, apply_wait_ms: 0, home: None, machine_name: None, trigger_label: None, cwd: None, local_data: None };
        (dir, env)
    }
    fn requests(dir: &Path) -> Vec<Parsed> {
        written(&dir.join("work-inbox")).into_iter().map(|(_, parsed)| parsed).collect()
    }

    #[test]
    fn agents_make_configure_turn_off_and_remove_queues_but_never_turn_them_on() {
        let (dir, env) = board(r#"[
            {"id":"w1","title":"Docs","body":"Keep docs current","status":"todo","order":0},
            {"id":"w2","title":"Done","body":"","status":"done","order":0},
            {"id":"w3","title":"Step","body":"","status":"todo","order":1,"dependsOn":["w1"]},
            {"id":"q-on","title":"Q","body":"x","status":"todo","order":2,"queue":{"enabled":true}},
            {"id":"q-off","title":"Q2","body":"x","status":"todo","order":3,"queue":{"enabled":false}},
            {"id":"q-busy","title":"Q3","body":"x","status":"todo","order":4,"queue":{"enabled":false}},
            {"id":"r1","title":"Req","body":"","status":"todo","order":5,"queueRoot":"q-busy","attempt":1}
        ]"#);
        let clear = || { let _ = std::fs::remove_dir_all(dir.path().join("work-inbox")); };
        // 새 큐: 꺼진 채로, 사용량 대기를 함께 정한다. 담당은 사람이 켤 때 고른다.
        let (code, out, err) = call(&["add", "--make-queue", "--repo", "none", "--usage-guard", "off", "Site", "Keep the site current"], &env, "");
        assert_eq!(code, 0, "{err}");
        assert!(err.contains("starts turned off") && err.contains("picks its character") && err.contains("office-task trigger"), "{err}");
        let p = requests(dir.path()).remove(0);
        assert_eq!((p.make_queue, p.queue_usage_guard, p.assignee.as_deref(), p.repo.as_deref(), p.id.as_deref()), (true, Some(false), None, Some("none"), Some(out.trim())));
        assert_eq!(call(&["add", "--make-queue", "--to", "하나", "x"], &env, "").0, 2);
        clear();
        for bad in [vec!["add", "--make-queue", "--after", "w1", "x"], vec!["add", "--make-queue", "--plan", "x"], vec!["add", "--make-queue", "--every", "1d", "x"],
                    vec!["add", "--make-queue", "--queue", "q-off", "x"], vec!["add", "--usage-guard", "on", "x"], vec!["add", "--make-queue", "--usage-guard", "maybe", "x"]] {
            assert_eq!(call(&bad, &env, "").0, 2, "{bad:?}");
        }
        // 기존 업무를 큐로: 앱과 같은 규칙으로 막는다.
        assert_eq!(call(&["edit", "w1", "--make-queue", "--usage-guard", "on"], &env, "").0, 1, "w1 is waited on by w3: part of a plan");
        assert!(call(&["edit", "w2", "--make-queue"], &env, "").2.contains("it is done"));
        assert!(call(&["edit", "w3", "--make-queue"], &env, "").2.contains("part of a plan"));
        assert!(call(&["edit", "q-off", "--make-queue"], &env, "").2.contains("already a work queue"));
        assert!(call(&["edit", "w3", "--queue-off"], &env, "").2.contains("not a work queue"));
        assert!(!dir.path().join("work-inbox").exists());
        // 설정·끄기·해제.
        let (code, _, err) = call(&["edit", "q-on", "--body", "new", "--usage-guard", "off"], &env, "");
        assert!(code == 0 && err.contains("turns it off"), "{err}");
        let e = requests(dir.path()).remove(0).edit.unwrap();
        assert_eq!((e.queue_usage_guard, e.body.as_deref()), (Some(false), Some("new")));
        clear();
        assert!(call(&["edit", "q-on", "--remove-queue"], &env, "").2.contains("--queue-off"));
        let (code, _, err) = call(&["edit", "q-on", "--queue-off", "--remove-queue"], &env, "");
        assert!(code == 0 && err.contains("turned off"), "{err}");
        let e = requests(dir.path()).remove(0).edit.unwrap();
        assert_eq!((e.queue_off, e.queue_root), (true, Some(false)));
        clear();
        assert!(call(&["edit", "q-busy", "--remove-queue"], &env, "").2.contains("1 request(s)"));
        assert_eq!(call(&["edit", "q-off", "--remove-queue"], &env, "").0, 0);
        clear();
        // 켜기는 없다.
        for on in ["--enable-queue", "--queue-on", "--queue-enabled"] {
            let (code, _, err) = call(&["edit", "q-off", on], &env, "");
            assert!(code == 2 && err.contains("only a person turns a work queue on"), "{err}");
        }
        assert_eq!(call(&["edit", "q-off", "--make-queue", "--remove-queue"], &env, "").0, 2);
        assert!(!dir.path().join("work-inbox").exists());
    }

    #[test]
    fn agents_set_queue_usage_limits_for_the_5h_and_weekly_windows() {
        let (dir, env) = board(r#"[
            {"id":"w1","title":"Plain","body":"x","status":"todo","order":0},
            {"id":"q-on","title":"Q","body":"x","status":"todo","order":1,"queue":{"enabled":true}}
        ]"#);
        let clear = || { let _ = std::fs::remove_dir_all(dir.path().join("work-inbox")); };
        assert_eq!(call(&["add", "--make-queue", "--usage-limit-5h", "80", "--usage-limit-week", "70%", "Site"], &env, "").0, 0);
        let p = requests(dir.path()).remove(0);
        assert_eq!((p.make_queue, p.queue_usage_limits), (true, Some(QueueUsageLimits { session: Some(80), weekly: Some(70) })));
        clear();
        // 한계선만 바꾸면 켜진 큐는 그대로 켜져 있다(끈다는 안내가 없다).
        let (code, _, err) = call(&["edit", "q-on", "--usage-limit-week", "default"], &env, "");
        assert!(code == 0 && !err.contains("turn"), "{err}");
        let e = requests(dir.path()).remove(0).edit.unwrap();
        assert_eq!(e.queue_usage_limits, Some(QueueUsageLimits { session: None, weekly: Some(USAGE_LIMIT_DEFAULT) }));
        clear();
        for bad in [vec!["add", "--usage-limit-5h", "80", "x"], vec!["add", "--make-queue", "--usage-limit-5h", "49", "x"], vec!["add", "--make-queue", "--usage-limit-week", "101", "x"],
                    vec!["add", "--make-queue", "--usage-limit-5h", "8.5", "x"], vec!["edit", "q-on", "--usage-limit-5h"], vec!["edit", "q-on", "--remove-queue", "--queue-off", "--usage-limit-5h", "80"]] {
            assert_eq!(call(&bad, &env, "").0, 2, "{bad:?}");
        }
        assert!(call(&["edit", "w1", "--usage-limit-5h", "80"], &env, "").2.contains("not a work queue"));
        assert!(!dir.path().join("work-inbox").exists());
    }

    #[test]
    fn agents_set_a_queue_time_limit_and_handoff_point() {
        let (dir, env) = board(r#"[
            {"id":"w1","title":"Plain","body":"x","status":"todo","order":0},
            {"id":"q-on","title":"Q","body":"x","status":"todo","order":1,"queue":{"enabled":true}},
            {"id":"q-tl","title":"Q2","body":"x","status":"todo","order":2,"queue":{"enabled":true,"timeLimit":{"minutes":30}}}
        ]"#);
        let clear = || { let _ = std::fs::remove_dir_all(dir.path().join("work-inbox")); };
        assert_eq!(call(&["add", "--make-queue", "--time-limit", "60", "--handoff-before", "15", "Site"], &env, "").0, 0);
        let p = requests(dir.path()).remove(0);
        assert_eq!(p.queue_time_limit, Some(QueueTimeLimit { minutes: Some(60), handoff_minutes: Some(15) }));
        clear();
        let (code, _, err) = call(&["edit", "q-on", "--time-limit", "90m"], &env, "");
        assert!(code == 0 && !err.contains("turn"), "{err}");
        assert_eq!(requests(dir.path()).remove(0).edit.unwrap().queue_time_limit, Some(QueueTimeLimit { minutes: Some(90), handoff_minutes: None }));
        clear();
        assert_eq!(call(&["edit", "q-tl", "--time-limit", "off"], &env, "").0, 0);
        assert_eq!(requests(dir.path()).remove(0).edit.unwrap().queue_time_limit, Some(QueueTimeLimit { minutes: Some(0), handoff_minutes: None }));
        clear();
        assert_eq!(call(&["edit", "q-tl", "--handoff-before", "5"], &env, "").0, 0);
        clear();
        // 제한 없는 큐에 인계 시점만, 제한보다 긴 인계 시점, 범위 밖 값은 받지 않는다.
        assert!(call(&["edit", "q-on", "--handoff-before", "5"], &env, "").2.contains("has no time limit"));
        assert!(call(&["edit", "q-tl", "--handoff-before", "30"], &env, "").2.contains("shorter than the 30-minute"));
        assert!(call(&["edit", "w1", "--time-limit", "30"], &env, "").2.contains("not a work queue"));
        for bad in [vec!["add", "--time-limit", "30", "x"], vec!["add", "--make-queue", "--time-limit", "4", "x"], vec!["add", "--make-queue", "--time-limit", "1441", "x"],
                    vec!["add", "--make-queue", "--handoff-before", "5", "x"], vec!["add", "--make-queue", "--time-limit", "30", "--handoff-before", "30", "x"],
                    vec!["edit", "q-tl", "--time-limit", "off", "--handoff-before", "5"], vec!["edit", "q-tl", "--handoff-before", "0"],
                    vec!["edit", "q-tl", "--remove-queue", "--queue-off", "--time-limit", "30"]] {
            assert_eq!(call(&bad, &env, "").0, 2, "{bad:?}");
        }
        assert!(!dir.path().join("work-inbox").exists());
    }

    #[test]
    fn schedules_start_off_and_show_their_state() {
        let dir = tempfile::tempdir().unwrap();
        let inbox = env(dir.path(), Some("a"));
        let (code, _, err) = call(&["add", "--every", "mon,wed@9:00", "Weekly check"], &inbox, "");
        assert_eq!(code, 0);
        assert!(err.contains("turned off"), "{err}");
        assert_eq!(written(dir.path())[0].1.schedule.as_deref(), Some("weekly mon,wed 09:00"));
        assert_eq!(call(&["add", "--at", "2026-11-20 25:00", "Bad"], &inbox, "").0, 2);
        assert_eq!(call(&["add", "--at", "2026-11-20 09:00", "--every", "30m", "Both"], &inbox, "").0, 2);
        assert_eq!(call(&["add", "--every", "1m", "Too often"], &inbox, "").0, 2);

        let (dir, env) = board(r#"[
            {"id":"w1","title":"A","body":"","status":"todo","order":0,"schedule":{"rule":{"kind":"daily","time":"09:00"},"enabled":true,"nextAt":1795000000000}},
            {"id":"w2","title":"B","body":"","status":"todo","order":1,"scheduledFrom":"w1"}
        ]"#);
        let (code, out, _) = call(&["list"], &env, "");
        assert_eq!(code, 0);
        assert!(out.contains("w1  [todo]  [no repo]  A  (schedule: daily 09:00 (on, next "), "{out}");
        let (_, out, _) = call(&["show", "w2"], &env, "");
        assert!(out.contains("scheduled run of: w1"), "{out}");
        // 켜진 예약의 실행 내용을 바꾸면 꺼진다고 알린다. 상태만 바꾸면 알리지 않는다.
        let (code, _, err) = call(&["edit", "w1", "--title", "New"], &env, "");
        assert_eq!(code, 0);
        assert!(err.contains("will be turned off"), "{err}");
        assert!(!call(&["edit", "w1", "--status", "review"], &env, "").2.contains("turned off"));
        let (code, _, _) = call(&["edit", "w1", "--no-schedule"], &env, "");
        assert_eq!(code, 0);
        assert!(requests(dir.path()).iter().any(|p| p.edit.as_ref().and_then(|e| e.schedule.as_deref()) == Some("none")));
        assert_eq!(call(&["edit", "w1", "--no-schedule", "--every", "2h"], &env, "").0, 2);
    }

    #[test]
    fn delete_writes_a_request_only_for_known_tasks_and_names_dependents() {
        let (dir, env) = board(r#"[
            {"id":"w1","title":"A","body":"","status":"todo","order":0},
            {"id":"w2","title":"B","body":"","status":"todo","order":1,"dependsOn":["w1"]}
        ]"#);
        let (code, _, err) = call(&["delete", "w1", "nope"], &env, "");
        assert!(code == 1 && err.contains("no such task: nope"), "{err}");
        assert!(!dir.path().join("work-inbox").exists());
        let (code, out, err) = call(&["delete", "w1"], &env, "");
        assert_eq!((code, out.as_str()), (0, "w1\n"));
        assert!(err.contains("w2 no longer wait(s) on w1"), "{err}");
        // 함께 지우는 후속 업무는 알리지 않는다.
        let (_, _, err) = call(&["delete", "w1,w2"], &env, "");
        assert_eq!(err, "");
        let deletes: Vec<_> = requests(dir.path()).into_iter().map(|p| p.delete).collect();
        assert!(deletes.contains(&vec!["w1".to_string()]) && deletes.contains(&vec!["w1".to_string(), "w2".to_string()]));
        assert_eq!(call(&["delete"], &env, "").0, 2);
    }

    #[test]
    fn run_limit_flags_roundtrip_through_inbox_and_distinguish_inherit_from_omitted() {
        let (dir, env) = board(r#"[{"id":"w","title":"Existing","body":"","status":"todo","order":0}]"#);
        assert_eq!(call(&["add", "--permission-wait-minutes", "0", "Bad"], &env, "").0, 2);
        assert_eq!(call(&["edit", "w", "--max-follow-ups", "100"], &env, "").0, 2);
        assert_eq!(call(&["add", "--max-follow-ups", "0", "Step"], &env, "").0, 0);
        assert_eq!(call(&["edit", "w", "--max-follow-ups", "inherit", "--permission-wait-minutes", "42"], &env, "").0, 0);
        let entries = scan(&dir.path().join("work-inbox"), std::time::SystemTime::now()).unwrap();
        assert_eq!(entries.len(), 2);
        let added = serde_json::to_value(entries.iter().find(|entry| entry.title == "Step").unwrap()).unwrap();
        assert_eq!(added["maxFollowUps"], 0);
        assert!(added.get("permissionWaitMinutes").is_none());
        let edit = serde_json::to_value(entries.iter().find_map(|entry| entry.edit.as_ref()).unwrap()).unwrap();
        assert_eq!(edit, serde_json::json!({"id":"w", "maxFollowUps":null, "permissionWaitMinutes":42}));
    }

    #[test]
    fn edit_writes_only_the_given_fields() {
        let (dir, env) = board(r#"[
            {"id":"w1","title":"A","body":"old","status":"todo","order":0,"dependsOn":["w0"]},
            {"id":"w0","title":"Z","body":"","status":"todo","order":1},
            {"id":"w3","title":"","body":"only body","status":"todo","order":2}
        ]"#);
        let (code, out, err) = call(&["edit", "w1", "--title", " New   title ", "--repo", "none", "--status", "review", "--add-after", "w3", "--remove-after", "w0", "--body", "-"], &env, "# heading\r\n  kept\n");
        assert_eq!((code, out.as_str(), err.as_str()), (0, "w1\n", ""));
        let edit = requests(dir.path()).remove(0).edit.unwrap();
        assert_eq!(edit, crate::persistence::work_inbox::Edit {
            id: "w1".into(), title: Some("New title".into()), body: Some("# heading\n  kept".into()), assignee: None,
            after: None, add_after: vec!["w3".into()], remove_after: vec!["w0".into()], status: Some("review".into()), plan: None, limits: Default::default(), schedule: None,
            queue_root: None, queue_off: false, queue_usage_guard: None, queue_usage_limits: None, queue_time_limit: None, repo: Some("none".into()),
        });
        std::fs::remove_dir_all(dir.path().join("work-inbox")).unwrap();
        assert_eq!(call(&["edit", "w1", "--no-after"], &env, "").0, 0);
        let edit = requests(dir.path()).remove(0).edit.unwrap();
        assert_eq!((edit.assignee.as_deref(), edit.after, edit.title, edit.body), (None, Some(vec![]), None, None));
        std::fs::remove_dir_all(dir.path().join("work-inbox")).unwrap();
        assert_eq!(call(&["edit", "w1", "--plan"], &env, "").0, 0);
        assert_eq!(requests(dir.path()).remove(0).edit.unwrap().plan, Some(true));
        std::fs::remove_dir_all(dir.path().join("work-inbox")).unwrap();
        assert_eq!(call(&["edit", "w1", "--no-plan"], &env, "").0, 0);
        assert_eq!(requests(dir.path()).remove(0).edit.unwrap().plan, Some(false));
        std::fs::remove_dir_all(dir.path().join("work-inbox")).unwrap();
        // 잘못된 요청은 아무것도 쓰지 않는다.
        for (args, code) in [
            (vec!["edit", "w1"], 2), (vec!["edit"], 2), (vec!["edit", "w1", "--status", "later"], 2),
            (vec!["edit", "w1", "--after", "w0", "--no-after"], 2), (vec!["edit", "w1", "--after", "w0", "--add-after", "w3"], 2),
            (vec!["edit", "w1", "--after", "w1"], 2), (vec!["edit", "w1", "--bogus"], 2), (vec!["edit", "w1", "--to", " "], 2),
            (vec!["edit", "w1", "--plan", "--no-plan"], 2), (vec!["edit", "w1", "--to", "하나"], 2), (vec!["edit", "w1", "--unassigned"], 2),
            (vec!["edit", "w1", "--repo", "nope"], 1),
            (vec!["edit", "nope", "--title", "x"], 1), (vec!["edit", "w3", "--body", ""], 1), (vec!["edit", "w1", "--title", "a\u{1b}b"], 1),
        ] {
            assert_eq!(call(&args, &env, "").0, code, "{args:?}");
        }
        assert!(!dir.path().join("work-inbox").exists());
        // 모르는 담당·선행은 알리되 쓴다. 수신함에만 있는 업무도 고칠 수 있다.
        let (_, pending, _) = call(&["add", "Fresh"], &env, "");
        let (code, _, err) = call(&["edit", pending.trim(), "--add-after", "t-ghost"], &env, "");
        assert!(code == 0 && err.contains("t-ghost"), "{err}");
    }

    #[test]
    fn show_prints_the_whole_task_with_links() {
        let (_dir, env) = board(r#"[
            {"id":"w1","title":"A","body":"line 1\n\tline 2\u001b[8m","status":"todo","order":0,"assigneeAgentId":"a1","dependsOn":["w0","gone"]},
            {"id":"w0","title":"Z","body":"","status":"done","order":0},
            {"id":"w2","title":"B","body":"","status":"todo","order":1,"dependsOn":["w1"],"plan":true}
        ]"#);
        let (code, out, _) = call(&["show", "w1"], &env, "");
        assert_eq!(code, 0);
        assert_eq!(out, "id: w1\nstatus: todo\nrepository: none (starts in the character's desk folder ~/AgentOffice/<name>)\nassignee: 하나 (a1)\ntitle: A\nafter: w0 [done], gone [deleted]\nwaited on by: w2\n\nline 1\n\tline 2\\x1b[8m\n");
        assert!(call(&["show", "w2"], &env, "").1.contains("after: w1 [todo]\nplan root: yes"));
        assert_eq!(call(&["show", "w0"], &env, "").1, "id: w0\nstatus: done\nrepository: none (starts in the character's desk folder ~/AgentOffice/<name>)\nassignee: none yet (chosen when it starts: office-task start w0 --to <name>)\ntitle: Z\nwaited on by: w1\n");
        assert_eq!(call(&["show", "nope"], &env, "").0, 1);
        let (_, pending, _) = call(&["add", "Fresh"], &env, "");
        let (code, _, err) = call(&["show", pending.trim()], &env, "");
        assert!(code == 1 && err.contains("not on the board yet"), "{err}");
        assert_eq!(call(&["show"], &env, "").0, 2);
        let (code, json, _) = call(&["show", "--json", "w0"], &env, "");
        assert_eq!(code, 0);
        let value: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!((value["id"].as_str(), value["waitedOnBy"].clone()), (Some("w0"), serde_json::json!(["w1"])));
        assert_eq!(call(&["show", "w0", "--json"], &env, "").1, json);
        assert_eq!(call(&["show", "w1", "w2"], &env, "").0, 2);
    }

    #[test]
    fn refresh_shim_recreates_missing_or_stale_shim_only() {
        let dir = tempfile::tempdir().unwrap();
        let shim = dir.path().join("bin").join("office-task");
        let exe = Path::new("/opt/agent-office");
        assert!(refresh_shim(&shim, exe, "task").unwrap());
        assert!(!refresh_shim(&shim, exe, "task").unwrap());
        std::fs::remove_dir_all(dir.path().join("bin")).unwrap();
        assert!(refresh_shim(&shim, exe, "task").unwrap());
        assert_eq!(std::fs::read_to_string(&shim).unwrap(), shim_body(exe, "task"));
        assert!(refresh_shim(&shim, Path::new("/opt/other"), "task").unwrap());
        assert!(std::fs::read_to_string(&shim).unwrap().contains("/opt/other"));
        assert!(refresh_shim(&shim, Path::new("/opt/other"), "md").unwrap());
        assert!(std::fs::read_to_string(&shim).unwrap().contains("\" md "));
    }

    #[test]
    fn shim_keeper_restores_every_deleted_shim() {
        let dir = tempfile::tempdir().unwrap();
        let task = dir.path().join("bin").join("office-task");
        let md = dir.path().join("bin").join("office-md");
        spawn_shim_keeper(vec![(task.clone(), "task"), (md.clone(), "md")], "/opt/agent-office".into(), std::time::Duration::from_millis(20));
        let wait = || {
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(2);
            while !(task.exists() && md.exists()) { assert!(std::time::Instant::now() < deadline, "shim not restored"); std::thread::sleep(std::time::Duration::from_millis(10)); }
        };
        wait();
        std::fs::remove_dir_all(dir.path().join("bin")).unwrap();
        wait();
        assert!(std::fs::read_to_string(&task).unwrap().contains("\"/opt/agent-office\" task "));
        assert!(std::fs::read_to_string(&md).unwrap().contains("\"/opt/agent-office\" md "));
    }
}
