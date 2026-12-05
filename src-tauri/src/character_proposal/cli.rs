// src-tauri/src/character_proposal/cli.rs
//
// `agent-office character` 오프라인 서브커맨드(`office-character` shim).
// 캐릭터가 자기 세션에서 자기 프로필 변경이나 새 캐릭터(채용)를 제안하고,
// 이미지 첨부(파일 복사 또는 앱 Codex 생성)·상태 조회·철회를 수행한다.
// 대상은 `AGENT_OFFICE_AGENT_ID` 자기 자신과 새 캐릭터 제안(`--new`)뿐이다.
// 종료 코드: 0 성공, 1 실패(기능 꺼짐·대상 없음·생성 실패 등), 2 사용법 오류.

use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use base64::Engine as _;
use serde_json::{json, Value};

use super::bundle::export_bundle;
use super::store::{normalize_hex_color, ProposalStore, SubmitProposal};
use super::REQUESTS_DIR;
use crate::persistence::profile_store::ProfileStore;
use crate::types::{
    now_ms, AgentProfile, CharacterFieldDecision, CharacterImageKind, CharacterImageSource,
    CharacterImageState, CharacterProposal, CharacterProposalFields, CharacterProposalKind,
    CharacterProposalStatus, WorkAgent, WorkCli,
};

const USAGE: &str = "usage: office-character show [--json]
       office-character propose [--new] [field options...] [--note <text>] [--stdin|-] [--json]
       office-character image --file <path> <portrait|sprite|minimi> [--new] [--json]
       office-character image --generate <portrait|sprite|minimi> [--prompt <text>] [--new] [--json]
       office-character status [--self|--new] [--all] [--json]
       office-character withdraw [--new] [--json]
       office-character send <machine> [--self | <character>] [--note <text>] [--json]
       office-character machines [--json]

Proposes changes to your own character profile (`AGENT_OFFICE_AGENT_ID`) or hiring a new character (`--new`).
You cannot inspect or edit other characters. A session without a character id can only propose `--new`.
Nothing is applied immediately: a person previews the diff and images in the app or web dashboard,
picks which fields to apply (and may edit values), and you check the outcome with `office-character status`.
Only one pending proposal is kept per proposer and kind (`self` or `new`); a new `propose` supersedes the previous one.

Cross-machine transfer:
  `machines` lists linked machines. `send <machine> [--self | <character>]` exports the character's
  portable profile (omitting local shell/startupCommand) plus custom images to that linked machine,
  where it arrives as a new-character proposal for a person to review and create.
  If neither `--self` nor `<character>` is given, your own character (`AGENT_OFFICE_AGENT_ID`) is sent.

Field options for `propose`:
  Identity:     --name <text>  --role <text>  --personality <text>
  Appearance:   --archetype <id|text>  --skin <#rrggbb>  --hair <#rrggbb>  --shirt <#rrggbb>
                --seed <text>  --keyboard-sound <id>
  Image prompts:--portrait-request <text>  --sprite-request <text>  --minimi-request <text>
  Work settings:--startup-command <cmd>  --shell <id>
                --default-cli <claude|codex|agy|kilo|pi>  --default-model <id>  --default-effort <level>
                --default-role <roleId>  --shell-assist <true|false>
  Clear field:  --clear <field> (repeatable; e.g. startupCommand, colors, defaultAgent)
  (A character has no working folder: the session folder is the repository chosen when work starts.)
  Reason memo:  --note <text>
  JSON stdin:   `-` or `--stdin` reads a JSON object (`{fields:{...}, note}` or flat field keys).

Built-in archetypes: human, elf, orc, beastfolk, robot, android, slime, ghost, auto (or custom text).
Built-in keyboard sounds: cherry-kc1000, topre-hhkb, mech-clicky, membrane.
Known shells (Windows): powershell, pwsh, git-bash, wsl.
Images: run `propose` first, then `image --file <path> <kind>` (copied into app storage) or
`image --generate <kind>` (runs Codex image generation). For self-edits, `image` alone also creates a proposal.
";

const EXIT_FAIL: i32 = 1;
const EXIT_USAGE: i32 = 2;
const MAX_STDIN_JSON_BYTES: u64 = 128 * 1024;
const REQ_PICKUP: Duration = Duration::from_secs(6);
const REQ_ANSWER: Duration = Duration::from_secs(40);
const REQ_POLL: Duration = Duration::from_millis(200);

pub fn shim_path() -> PathBuf {
    crate::work_inbox_cli::office_shim_path("office-character")
}

pub struct Env {
    pub app_data: Option<PathBuf>,
    pub agent_id: Option<String>,
    pub cwd: PathBuf,
}

impl Env {
    pub(crate) fn from_process() -> Self {
        let peer = crate::peer::cli::PeerEnv::from_process();
        Self {
            app_data: peer.app_data,
            agent_id: peer.agent_id,
            cwd: std::env::current_dir().unwrap_or_default(),
        }
    }
}

pub type ImageGenerator<'a> = dyn Fn(&str) -> Result<Vec<u8>, String> + 'a;

pub fn run(args: Vec<String>) -> i32 {
    run_with(
        &args,
        &Env::from_process(),
        &mut std::io::stdin(),
        &mut std::io::stdout(),
        &mut std::io::stderr(),
        &run_codex_imagegen,
        now_ms(),
    )
}

fn run_codex_imagegen(prompt: &str) -> Result<Vec<u8>, String> {
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|e| format!("io: failed to start runtime: {e}"))?;
    let generated = rt
        .block_on(crate::codex_imagegen::generate_image(prompt))
        .map_err(|e| e.to_ipc_string())?;
    base64::engine::general_purpose::STANDARD
        .decode(generated.png_base64.as_bytes())
        .map_err(|e| format!("io: invalid base64 from codex imagegen: {e}"))
}

fn usage(err: &mut dyn Write, why: &str) -> i32 {
    let _ = writeln!(err, "office-character: {why}\n{USAGE}");
    EXIT_USAGE
}

fn fail(err: &mut dyn Write, why: &str) -> i32 {
    let _ = writeln!(err, "office-character: {why}");
    EXIT_FAIL
}

pub fn run_with(
    args: &[String],
    env: &Env,
    stdin: &mut dyn Read,
    out: &mut dyn Write,
    err: &mut dyn Write,
    generator: &ImageGenerator<'_>,
    now: u64,
) -> i32 {
    let Some(cmd) = args.first().map(String::as_str) else {
        let _ = write!(err, "{USAGE}");
        return EXIT_USAGE;
    };
    if matches!(cmd, "-h" | "--help" | "help") || args.iter().any(|a| a == "-h" || a == "--help") {
        let _ = write!(out, "{USAGE}");
        return 0;
    }
    if !matches!(cmd, "show" | "propose" | "image" | "status" | "withdraw" | "send" | "machines") {
        return usage(err, &format!("unknown command {cmd:?}"));
    }
    let Some(data) = env.app_data.as_deref() else {
        return fail(err, "Agent Office data folder not found (AGENT_OFFICE_APP_DATA is not set)");
    };
    if !super::enabled(data) {
        return fail(
            err,
            &format!("{}: character proposals are turned off in Settings", super::OFF_CODE),
        );
    }
    let rest = &args[1..];
    match cmd {
        "show" => cmd_show(rest, data, env.agent_id.as_deref(), out, err),
        "propose" => cmd_propose(rest, data, env.agent_id.as_deref(), stdin, out, err, now),
        "image" => cmd_image(rest, data, env, out, err, generator, now),
        "status" => cmd_status(rest, data, env.agent_id.as_deref(), out, err),
        "withdraw" => cmd_withdraw(rest, data, env.agent_id.as_deref(), out, err),
        "send" => cmd_send(rest, data, env.agent_id.as_deref(), out, err),
        "machines" => cmd_machines(rest, data, out, err),
        _ => EXIT_USAGE,
    }
}

fn load_self_profile(data: &Path, agent_id: Option<&str>) -> Result<AgentProfile, String> {
    let Some(id) = agent_id.map(str::trim).filter(|s| !s.is_empty()) else {
        return Err(
            "character-no-self: this session has no character id (AGENT_OFFICE_AGENT_ID is not set); only `--new` proposals are available".into(),
        );
    };
    let store = ProfileStore::new(data.join("profiles.json"));
    let state = store.try_load().map_err(|e| format!("character-profile-load: {e}"))?;
    state
        .agents
        .into_iter()
        .find(|a| a.id == id)
        .ok_or_else(|| format!("character-not-found: character {id:?} not found in profiles.json"))
}

fn lookup_proposer_name(data: &Path, agent_id: Option<&str>) -> Option<String> {
    let id = agent_id.map(str::trim).filter(|s| !s.is_empty())?;
    let state = ProfileStore::new(data.join("profiles.json")).try_load().ok()?;
    state.agents.into_iter().find(|a| a.id == id).map(|a| a.name)
}

fn cmd_show(
    args: &[String],
    data: &Path,
    agent_id: Option<&str>,
    out: &mut dyn Write,
    err: &mut dyn Write,
) -> i32 {
    let mut json_mode = false;
    for a in args {
        match a.as_str() {
            "--json" => json_mode = true,
            other => return usage(err, &format!("unexpected argument {other:?} for show")),
        }
    }
    let profile = match load_self_profile(data, agent_id) {
        Ok(p) => p,
        Err(e) => return fail(err, &e),
    };
    let has_portrait = profile.portrait_updated_at.is_some()
        || data.join("portraits").join(format!("{}.png", profile.id)).exists();
    let has_sprite = profile.sprite_updated_at.is_some()
        || data.join("sprites").join(format!("{}.png", profile.id)).exists();
    let has_minimi = profile.minimi_updated_at.is_some()
        || data.join("minimis").join(format!("{}.png", profile.id)).exists();

    if json_mode {
        let _ = writeln!(
            out,
            "{}",
            json!({
                "id": profile.id,
                "name": profile.name,
                "role": profile.role,
                "personalityPrompt": profile.personality_prompt,
                "archetype": profile.archetype,
                "colors": profile.colors,
                "seed": profile.seed,
                "keyboardSound": profile.keyboard_sound,
                "portraitRequest": profile.portrait_request,
                "spriteRequest": profile.sprite_request,
                "minimiRequest": profile.minimi_request,
                "startupCommand": profile.startup_command,
                "shell": profile.shell,
                "defaultAgent": profile.default_agent,
                "defaultRoleId": profile.default_role_id,
                "shellAssist": profile.shell_assist.unwrap_or(false),
                "images": {
                    "portrait": has_portrait,
                    "sprite": has_sprite,
                    "minimi": has_minimi,
                }
            })
        );
        return 0;
    }

    fn opt(v: Option<&str>) -> &str {
        v.filter(|s| !s.is_empty()).unwrap_or("(none)")
    }
    let _ = writeln!(out, "Character: {} ({})", profile.name, profile.id);
    let _ = writeln!(out, "  role: {}", if profile.role.is_empty() { "(none)" } else { &profile.role });
    let _ = writeln!(out, "  personalityPrompt: {}", opt(profile.personality_prompt.as_deref()));
    let _ = writeln!(out, "  archetype: {}", opt(profile.archetype.as_deref()));
    let _ = writeln!(out, "  seed: {}", profile.seed);
    if let Some(c) = &profile.colors {
        let mut slots = Vec::new();
        if let Some(v) = &c.skin { slots.push(format!("skin={v}")); }
        if let Some(v) = &c.hair { slots.push(format!("hair={v}")); }
        if let Some(v) = &c.shirt { slots.push(format!("shirt={v}")); }
        let _ = writeln!(out, "  colors: {}", if slots.is_empty() { "(default)".into() } else { slots.join(", ") });
    } else {
        let _ = writeln!(out, "  colors: (default)");
    }
    let _ = writeln!(out, "  keyboardSound: {}", opt(profile.keyboard_sound.as_deref()));
    let _ = writeln!(out, "  portraitRequest: {}", opt(profile.portrait_request.as_deref()));
    let _ = writeln!(out, "  spriteRequest: {}", opt(profile.sprite_request.as_deref()));
    let _ = writeln!(out, "  minimiRequest: {}", opt(profile.minimi_request.as_deref()));
    let _ = writeln!(
        out,
        "  images: portrait={}, sprite={}, minimi={}",
        if has_portrait { "custom" } else { "none" },
        if has_sprite { "custom" } else { "procedural" },
        if has_minimi { "custom" } else { "default" },
    );
    let _ = writeln!(out, "  startupCommand: {}", opt(profile.startup_command.as_deref()));
    let _ = writeln!(out, "  shell: {}", opt(profile.shell.as_deref()));
    match &profile.default_agent {
        Some(a) => {
            let cli = serde_json::to_value(&a.cli).ok().and_then(|v| v.as_str().map(str::to_string)).unwrap_or_default();
            let mut desc = cli;
            if let Some(m) = &a.model { desc.push_str(&format!(" model={m}")); }
            if let Some(e) = &a.effort { desc.push_str(&format!(" effort={e}")); }
            let _ = writeln!(out, "  defaultAgent: {desc}");
        }
        None => { let _ = writeln!(out, "  defaultAgent: (default)"); }
    }
    let _ = writeln!(out, "  defaultRoleId: {}", opt(profile.default_role_id.as_deref()));
    let _ = writeln!(out, "  shellAssist: {}", profile.shell_assist.unwrap_or(false));
    0
}

#[derive(Default)]
struct ProposeOpts {
    is_new: bool,
    json: bool,
    read_stdin: bool,
    note: Option<String>,
    fields: CharacterProposalFields,
    skin: Option<String>,
    hair: Option<String>,
    shirt: Option<String>,
    default_cli: Option<WorkCli>,
    default_model: Option<String>,
    default_effort: Option<String>,
    clears: Vec<String>,
}

fn parse_cli_enum(raw: &str) -> Result<WorkCli, String> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "claude" => Ok(WorkCli::Claude),
        "codex" => Ok(WorkCli::Codex),
        "agy" => Ok(WorkCli::Agy),
        "kilo" => Ok(WorkCli::Kilo),
        "pi" => Ok(WorkCli::Pi),
        _ => Err(format!("unknown CLI {raw:?}; use claude, codex, agy, kilo, or pi")),
    }
}

fn parse_bool_flag(name: &str, raw: &str) -> Result<bool, String> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "true" | "1" | "yes" | "on" => Ok(true),
        "false" | "0" | "no" | "off" => Ok(false),
        _ => Err(format!("{name} takes true or false, not {raw:?}")),
    }
}

fn parse_propose(args: &[String]) -> Result<ProposeOpts, String> {
    let mut o = ProposeOpts::default();
    let mut it = args.iter();
    while let Some(a) = it.next() {
        let mut value = |name: &str| it.next().cloned().ok_or_else(|| format!("{name} needs a value"));
        match a.as_str() {
            "--new" => o.is_new = true,
            "--json" => o.json = true,
            "--stdin" | "-" => o.read_stdin = true,
            "--note" => o.note = Some(value("--note")?),
            "--name" => o.fields.name = Some(value("--name")?),
            "--role" => o.fields.role = Some(value("--role")?),
            "--personality" | "--personality-prompt" => {
                o.fields.personality_prompt = Some(Some(value(a)?));
            }
            "--archetype" => o.fields.archetype = Some(Some(value("--archetype")?)),
            "--skin" => o.skin = Some(value("--skin")?),
            "--hair" => o.hair = Some(value("--hair")?),
            "--shirt" => o.shirt = Some(value("--shirt")?),
            "--seed" => o.fields.seed = Some(value("--seed")?),
            "--keyboard-sound" => o.fields.keyboard_sound = Some(Some(value("--keyboard-sound")?)),
            "--portrait-request" => o.fields.portrait_request = Some(Some(value("--portrait-request")?)),
            "--sprite-request" => o.fields.sprite_request = Some(Some(value("--sprite-request")?)),
            "--minimi-request" => o.fields.minimi_request = Some(Some(value("--minimi-request")?)),
            "--cwd" => return Err("--cwd is gone: characters have no working folder (the repository is chosen when work starts)".into()),
            "--startup-command" => o.fields.startup_command = Some(Some(value("--startup-command")?)),
            "--shell" => o.fields.shell = Some(Some(value("--shell")?)),
            "--default-cli" => o.default_cli = Some(parse_cli_enum(&value("--default-cli")?)?),
            "--default-model" => o.default_model = Some(value("--default-model")?),
            "--default-effort" => o.default_effort = Some(value("--default-effort")?),
            "--default-role" | "--default-role-id" => {
                o.fields.default_role_id = Some(Some(value(a)?));
            }
            "--shell-assist" => {
                o.fields.shell_assist = Some(parse_bool_flag("--shell-assist", &value("--shell-assist")?)?);
            }
            "--clear" => o.clears.push(value("--clear")?),
            f if f.starts_with("--") => return Err(format!("unknown option {f}")),
            other => return Err(format!("unexpected argument {other:?} (use flags or `-` for JSON stdin)")),
        }
    }
    Ok(o)
}

fn apply_clear(fields: &mut CharacterProposalFields, key: &str) -> Result<(), String> {
    match key.trim() {
        "personalityPrompt" | "personality-prompt" | "personality" => fields.personality_prompt = Some(None),
        "archetype" => fields.archetype = Some(None),
        "colors" => fields.colors = Some(None),
        "keyboardSound" | "keyboard-sound" => fields.keyboard_sound = Some(None),
        "portraitRequest" | "portrait-request" => fields.portrait_request = Some(None),
        "spriteRequest" | "sprite-request" => fields.sprite_request = Some(None),
        "minimiRequest" | "minimi-request" => fields.minimi_request = Some(None),
        "startupCommand" | "startup-command" => fields.startup_command = Some(None),
        "shell" => fields.shell = Some(None),
        "defaultAgent" | "default-agent" => fields.default_agent = Some(None),
        "defaultRoleId" | "default-role-id" | "default-role" => fields.default_role_id = Some(None),
        other => return Err(format!("cannot clear field {other:?}; only optional fields can be cleared")),
    }
    Ok(())
}

/// JSON stdin 파싱. `{ "fields": {...}, "note": "..." }`와 평탄한 `{ "name": "...", "note": "..." }` 둘 다 받는다.
fn parse_stdin_proposal(stdin: &mut dyn Read) -> Result<(CharacterProposalFields, Option<String>), String> {
    let mut bytes = Vec::new();
    stdin
        .take(MAX_STDIN_JSON_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("failed to read stdin: {e}"))?;
    if bytes.len() as u64 > MAX_STDIN_JSON_BYTES {
        return Err(format!("stdin JSON exceeds {MAX_STDIN_JSON_BYTES} bytes"));
    }
    let raw: Value = serde_json::from_slice(&bytes).map_err(|e| format!("invalid JSON on stdin: {e}"))?;
    let Some(mut obj) = raw.as_object().cloned() else {
        return Err("stdin JSON must be an object".into());
    };
    let note = match obj.remove("note") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) => Some(s),
        Some(_) => return Err("`note` in stdin JSON must be a string".into()),
    };
    let fields_val = if let Some(inner) = obj.remove("fields") {
        if !obj.is_empty() {
            let extra: Vec<&String> = obj.keys().collect();
            return Err(format!("unexpected keys alongside `fields`: {extra:?}"));
        }
        inner
    } else {
        Value::Object(obj)
    };
    let fields: CharacterProposalFields = serde_json::from_value(fields_val)
        .map_err(|e| format!("invalid proposal fields in stdin JSON: {e}"))?;
    Ok((fields, note))
}

fn overlay_fields(base: &mut CharacterProposalFields, patch: CharacterProposalFields) {
    if patch.name.is_some() { base.name = patch.name; }
    if patch.role.is_some() { base.role = patch.role; }
    if patch.personality_prompt.is_some() { base.personality_prompt = patch.personality_prompt; }
    if patch.archetype.is_some() { base.archetype = patch.archetype; }
    if patch.colors.is_some() { base.colors = patch.colors; }
    if patch.seed.is_some() { base.seed = patch.seed; }
    if patch.keyboard_sound.is_some() { base.keyboard_sound = patch.keyboard_sound; }
    if patch.portrait_request.is_some() { base.portrait_request = patch.portrait_request; }
    if patch.sprite_request.is_some() { base.sprite_request = patch.sprite_request; }
    if patch.minimi_request.is_some() { base.minimi_request = patch.minimi_request; }
    if patch.cwd.is_some() { base.cwd = patch.cwd; }
    if patch.startup_command.is_some() { base.startup_command = patch.startup_command; }
    if patch.shell.is_some() { base.shell = patch.shell; }
    if patch.default_agent.is_some() { base.default_agent = patch.default_agent; }
    if patch.default_role_id.is_some() { base.default_role_id = patch.default_role_id; }
    if patch.shell_assist.is_some() { base.shell_assist = patch.shell_assist; }
}

fn cmd_propose(
    args: &[String],
    data: &Path,
    agent_id: Option<&str>,
    stdin: &mut dyn Read,
    out: &mut dyn Write,
    err: &mut dyn Write,
    now: u64,
) -> i32 {
    let opts = match parse_propose(args) {
        Ok(o) => o,
        Err(e) => return usage(err, &e),
    };
    let kind = if opts.is_new {
        CharacterProposalKind::New
    } else {
        CharacterProposalKind::SelfEdit
    };
    let current = match kind {
        CharacterProposalKind::SelfEdit => match load_self_profile(data, agent_id) {
            Ok(p) => Some(p),
            Err(e) => return fail(err, &e),
        },
        CharacterProposalKind::New => None,
    };

    let (mut fields, mut note) = if opts.read_stdin {
        match parse_stdin_proposal(stdin) {
            Ok(pair) => pair,
            Err(e) => return fail(err, &e),
        }
    } else {
        (CharacterProposalFields::default(), None)
    };
    overlay_fields(&mut fields, opts.fields);
    if opts.note.is_some() {
        note = opts.note;
    }

    // 색 슬롯 플래그: 자기 수정이면 기존 색 위에 얹어 다른 슬롯을 지우지 않는다.
    if opts.skin.is_some() || opts.hair.is_some() || opts.shirt.is_some() {
        let mut c = match &fields.colors {
            Some(Some(existing)) => existing.clone(),
            _ => current.as_ref().and_then(|p| p.colors.clone()).unwrap_or_default(),
        };
        if let Some(s) = opts.skin {
            c.skin = match normalize_hex_color("skin", &s) {
                Ok(v) => Some(v),
                Err(e) => return fail(err, &e),
            };
        }
        if let Some(h) = opts.hair {
            c.hair = match normalize_hex_color("hair", &h) {
                Ok(v) => Some(v),
                Err(e) => return fail(err, &e),
            };
        }
        if let Some(sh) = opts.shirt {
            c.shirt = match normalize_hex_color("shirt", &sh) {
                Ok(v) => Some(v),
                Err(e) => return fail(err, &e),
            };
        }
        fields.colors = Some(Some(c));
    }

    // 기본 에이전트 플래그: cli가 없으면 기존 defaultAgent.cli를 이어받는다.
    if opts.default_cli.is_some() || opts.default_model.is_some() || opts.default_effort.is_some() {
        let base_agent = match &fields.default_agent {
            Some(Some(a)) => Some(a.clone()),
            _ => current.as_ref().and_then(|p| p.default_agent.clone()),
        };
        let Some(cli) = opts.default_cli.or_else(|| base_agent.as_ref().map(|a| a.cli.clone())) else {
            return usage(err, "--default-model / --default-effort needs --default-cli");
        };
        let model = opts.default_model.or_else(|| base_agent.as_ref().and_then(|a| a.model.clone()));
        let effort = opts.default_effort.or_else(|| base_agent.as_ref().and_then(|a| a.effort.clone()));
        fields.default_agent = Some(Some(WorkAgent { cli, model, effort }));
    }

    for key in &opts.clears {
        if let Err(e) = apply_clear(&mut fields, key) {
            return usage(err, &e);
        }
    }

    let proposer_name = current
        .as_ref()
        .map(|p| p.name.clone())
        .or_else(|| lookup_proposer_name(data, agent_id));
    let store = ProposalStore::in_app_data(data);
    let result = match store.submit(
        SubmitProposal {
            proposer_agent_id: agent_id.map(str::to_string),
            proposer_name,
            source_machine: None,
            kind,
            fields,
            note,
        },
        now,
    ) {
        Ok(r) => r,
        Err(e) => return fail(err, &e),
    };

    if opts.json {
        let _ = writeln!(
            out,
            "{}",
            json!({
                "proposal": result.proposal,
                "supersededIds": result.superseded_ids,
            })
        );
        return 0;
    }
    let kind_label = match result.proposal.kind {
        CharacterProposalKind::SelfEdit => "self",
        CharacterProposalKind::New => "new character",
    };
    let _ = writeln!(
        out,
        "proposed {} ({}): waiting for a person to review and apply it. Check `office-character status` for the outcome.",
        result.proposal.id, kind_label
    );
    if !result.superseded_ids.is_empty() {
        let _ = writeln!(out, "superseded previous pending proposal: {}", result.superseded_ids.join(", "));
    }
    0
}

#[derive(Default)]
struct ImageOpts {
    is_new: bool,
    json: bool,
    generate: bool,
    file: Option<String>,
    prompt: Option<String>,
    kind: Option<CharacterImageKind>,
}

fn parse_image(args: &[String]) -> Result<ImageOpts, String> {
    let mut o = ImageOpts::default();
    let mut it = args.iter();
    while let Some(a) = it.next() {
        match a.as_str() {
            "--new" => o.is_new = true,
            "--json" => o.json = true,
            "--generate" => {
                o.generate = true;
                // `--generate portrait` 형태도 허용: 다음 인자가 종류 이름이면 바로 소비.
                if o.kind.is_none() {
                    if let Some(next) = it.clone().next() {
                        if let Some(k) = CharacterImageKind::parse(next) {
                            o.kind = Some(k);
                            it.next();
                        }
                    }
                }
            }
            "--file" => {
                let path = it.next().cloned().ok_or_else(|| "--file needs a path".to_string())?;
                o.file = Some(path);
            }
            "--prompt" => {
                let text = it.next().cloned().ok_or_else(|| "--prompt needs text".to_string())?;
                o.prompt = Some(text);
            }
            f if f.starts_with("--") => return Err(format!("unknown option {f}")),
            other => {
                let Some(k) = CharacterImageKind::parse(other) else {
                    return Err(format!("unknown image kind {other:?}; use portrait, sprite, or minimi"));
                };
                if o.kind.replace(k).is_some() {
                    return Err("image kind given more than once".into());
                }
            }
        }
    }
    if o.generate && o.file.is_some() {
        return Err("use either --generate or --file, not both".into());
    }
    if !o.generate && o.file.is_none() {
        return Err("image needs --file <path> or --generate".into());
    }
    if o.kind.is_none() {
        return Err("image needs a kind: portrait, sprite, or minimi".into());
    }
    Ok(o)
}

fn cmd_image(
    args: &[String],
    data: &Path,
    env: &Env,
    out: &mut dyn Write,
    err: &mut dyn Write,
    generator: &ImageGenerator<'_>,
    now: u64,
) -> i32 {
    let opts = match parse_image(args) {
        Ok(o) => o,
        Err(e) => return usage(err, &e),
    };
    let image_kind = opts.kind.unwrap();
    let proposal_kind = if opts.is_new {
        CharacterProposalKind::New
    } else {
        CharacterProposalKind::SelfEdit
    };
    let current = match proposal_kind {
        CharacterProposalKind::SelfEdit => match load_self_profile(data, env.agent_id.as_deref()) {
            Ok(p) => Some(p),
            Err(e) => return fail(err, &e),
        },
        CharacterProposalKind::New => None,
    };
    let proposer_name = current
        .as_ref()
        .map(|p| p.name.clone())
        .or_else(|| lookup_proposer_name(data, env.agent_id.as_deref()));
    let store = ProposalStore::in_app_data(data);

    if let Some(raw_path) = opts.file {
        let path = Path::new(&raw_path);
        let full_path = if path.is_absolute() { path.to_path_buf() } else { env.cwd.join(path) };
        let bytes = match std::fs::read(&full_path) {
            Ok(b) => b,
            Err(e) => return fail(err, &format!("character-image-read: {}: {e}", full_path.display())),
        };
        let source_name = full_path.file_name().map(|n| n.to_string_lossy().into_owned());
        let proposal = match store.attach_image_bytes(
            env.agent_id.as_deref(),
            proposer_name,
            proposal_kind,
            image_kind,
            CharacterImageSource::File,
            source_name,
            None,
            &bytes,
            now,
        ) {
            Ok(p) => p,
            Err(e) => return fail(err, &e),
        };
        if opts.json {
            let _ = writeln!(out, "{}", json!({ "proposal": proposal }));
        } else {
            let _ = writeln!(
                out,
                "attached {} image to proposal {} (copied into app storage)",
                image_kind.as_str(),
                proposal.id
            );
        }
        return 0;
    }

    // `--generate <kind>`: 기존 프로필 + 대기 제안 필드로 프롬프트를 조립해 Codex 이미지 생성 실행.
    let pending = match store.pending_for(env.agent_id.as_deref(), proposal_kind) {
        Ok(p) => p,
        Err(e) => return fail(err, &e),
    };
    let proposed_fields = pending.as_ref().map(|p| p.fields.clone()).unwrap_or_default();
    let prompt = super::compose_codex_prompt(
        image_kind,
        current.as_ref(),
        &proposed_fields,
        opts.prompt.as_deref(),
    );
    let started = match store.begin_image_generation(
        env.agent_id.as_deref(),
        proposer_name.clone(),
        proposal_kind,
        image_kind,
        prompt.clone(),
        now,
    ) {
        Ok(p) => p,
        Err(e) => return fail(err, &e),
    };
    match generator(&prompt) {
        Ok(bytes) => {
            let done_at = now.max(now_ms());
            match store.attach_image_bytes(
                env.agent_id.as_deref(),
                proposer_name,
                proposal_kind,
                image_kind,
                CharacterImageSource::Codex,
                None,
                Some(prompt),
                &bytes,
                done_at,
            ) {
                Ok(proposal) => {
                    if opts.json {
                        let _ = writeln!(out, "{}", json!({ "proposal": proposal }));
                    } else {
                        let _ = writeln!(
                            out,
                            "generated {} image via Codex and attached to proposal {}",
                            image_kind.as_str(),
                            proposal.id
                        );
                    }
                    0
                }
                Err(e) => {
                    let _ = store.fail_image_generation(
                        &started.id,
                        image_kind,
                        super::compose_codex_prompt(
                            image_kind,
                            current.as_ref(),
                            &proposed_fields,
                            opts.prompt.as_deref(),
                        ),
                        e.clone(),
                        now.max(now_ms()),
                    );
                    fail(err, &e)
                }
            }
        }
        Err(gen_err) => {
            let _ = store.fail_image_generation(
                &started.id,
                image_kind,
                prompt,
                gen_err.clone(),
                now.max(now_ms()),
            );
            fail(err, &format!("character-image-generate: {gen_err}"))
        }
    }
}

fn cmd_status(
    args: &[String],
    data: &Path,
    agent_id: Option<&str>,
    out: &mut dyn Write,
    err: &mut dyn Write,
) -> i32 {
    let mut json_mode = false;
    let mut all = false;
    let mut filter_kind: Option<CharacterProposalKind> = None;
    for a in args {
        match a.as_str() {
            "--json" => json_mode = true,
            "--all" => all = true,
            "--self" => {
                if filter_kind.replace(CharacterProposalKind::SelfEdit).is_some() {
                    return usage(err, "use either --self or --new, not both");
                }
            }
            "--new" => {
                if filter_kind.replace(CharacterProposalKind::New).is_some() {
                    return usage(err, "use either --self or --new, not both");
                }
            }
            other => return usage(err, &format!("unexpected argument {other:?} for status")),
        }
    }
    let store = ProposalStore::in_app_data(data);
    let mut proposals = match store.list_for_proposer(agent_id, filter_kind) {
        Ok(list) => list,
        Err(e) => return fail(err, &e),
    };
    if !all {
        // 기본은 대기 중인 것 전부 + 종류별 가장 최근 완료 1건씩만 추린다.
        let mut kept = Vec::new();
        let mut seen_self_resolved = false;
        let mut seen_new_resolved = false;
        for p in proposals {
            if p.status == CharacterProposalStatus::Pending {
                kept.push(p);
            } else {
                let slot = match p.kind {
                    CharacterProposalKind::SelfEdit => &mut seen_self_resolved,
                    CharacterProposalKind::New => &mut seen_new_resolved,
                };
                if !*slot {
                    *slot = true;
                    kept.push(p);
                }
            }
        }
        proposals = kept;
    }

    if json_mode {
        let _ = writeln!(out, "{}", json!({ "proposals": proposals }));
        return 0;
    }
    if proposals.is_empty() {
        let _ = writeln!(out, "No character proposals yet.");
        return 0;
    }
    for (idx, p) in proposals.iter().enumerate() {
        if idx > 0 {
            let _ = writeln!(out);
        }
        write_proposal_summary(out, p);
    }
    0
}

fn write_proposal_summary(out: &mut dyn Write, p: &CharacterProposal) {
    let kind = match p.kind {
        CharacterProposalKind::SelfEdit => "self",
        CharacterProposalKind::New => "new",
    };
    let status = match p.status {
        CharacterProposalStatus::Pending => "pending",
        CharacterProposalStatus::Applied => "applied",
        CharacterProposalStatus::Rejected => "rejected",
        CharacterProposalStatus::Superseded => "superseded",
    };
    let _ = writeln!(out, "{} [{} · {}]", p.id, kind, status);
    if let Some(created) = &p.created_agent_id {
        let _ = writeln!(out, "  createdAgentId: {created}");
    }
    if let Some(note) = &p.note {
        let _ = writeln!(out, "  note: {note}");
    }
    let fields_json = serde_json::to_value(&p.fields).unwrap_or(Value::Null);
    if let Some(map) = fields_json.as_object() {
        if !map.is_empty() {
            let keys: Vec<&str> = map.keys().map(String::as_str).collect();
            let _ = writeln!(out, "  fields: {}", keys.join(", "));
        }
    }
    if !p.images.is_empty() {
        let parts: Vec<String> = p
            .images
            .iter()
            .map(|img| {
                let src = match img.source {
                    CharacterImageSource::File => "file",
                    CharacterImageSource::Codex => "codex",
                    CharacterImageSource::Bundle => "bundle",
                };
                let st = match img.state {
                    CharacterImageState::Ready => "ready",
                    CharacterImageState::Generating => "generating",
                    CharacterImageState::Failed => "failed",
                };
                if let Some(e) = &img.error {
                    format!("{}({src}/{st}: {e})", img.kind.as_str())
                } else {
                    format!("{}({src}/{st})", img.kind.as_str())
                }
            })
            .collect();
        let _ = writeln!(out, "  images: {}", parts.join(", "));
    }
    if let Some(results) = &p.field_results {
        let _ = writeln!(out, "  results:");
        for (field, r) in results {
            match r.decision {
                CharacterFieldDecision::Applied => {
                    let _ = writeln!(out, "    - {field}: applied");
                }
                CharacterFieldDecision::Rejected => {
                    let _ = writeln!(out, "    - {field}: rejected");
                }
                CharacterFieldDecision::Edited => {
                    let val = r
                        .applied_value
                        .as_ref()
                        .map(|v| v.to_string())
                        .unwrap_or_else(|| "null".into());
                    let _ = writeln!(out, "    - {field}: edited -> {val}");
                }
            }
        }
    }
}

fn cmd_withdraw(
    args: &[String],
    data: &Path,
    agent_id: Option<&str>,
    out: &mut dyn Write,
    err: &mut dyn Write,
) -> i32 {
    let mut is_new = false;
    let mut json_mode = false;
    for a in args {
        match a.as_str() {
            "--new" => is_new = true,
            "--json" => json_mode = true,
            other => return usage(err, &format!("unexpected argument {other:?} for withdraw")),
        }
    }
    let kind = if is_new {
        CharacterProposalKind::New
    } else {
        if agent_id.map(str::trim).filter(|s| !s.is_empty()).is_none() {
            return fail(
                err,
                "character-no-self: this session has no character id; pass `--new` to withdraw a new-character proposal",
            );
        }
        CharacterProposalKind::SelfEdit
    };
    let store = ProposalStore::in_app_data(data);
    match store.withdraw(agent_id, kind) {
        Ok(Some(removed)) => {
            if json_mode {
                let _ = writeln!(out, "{}", json!({ "withdrawn": removed.id }));
            } else {
                let _ = writeln!(out, "withdrew proposal {}", removed.id);
            }
            0
        }
        Ok(None) => fail(err, "character-no-pending: no pending proposal to withdraw"),
        Err(e) => fail(err, &e),
    }
}

fn load_character_by_spec(data: &Path, spec: &str) -> Result<AgentProfile, String> {
    let needle = spec.trim();
    if needle.is_empty() {
        return Err("character-not-found: character name or id is empty".into());
    }
    let store = ProfileStore::new(data.join("profiles.json"));
    let state = store.try_load().map_err(|e| format!("character-profile-load: {e}"))?;
    // id 정확 일치 우선.
    if let Some(exact) = state.agents.iter().find(|a| a.id == needle) {
        return Ok(exact.clone());
    }
    let matches: Vec<AgentProfile> = state
        .agents
        .into_iter()
        .filter(|a| a.name.trim().eq_ignore_ascii_case(needle) || a.id.eq_ignore_ascii_case(needle))
        .collect();
    match matches.as_slice() {
        [one] => Ok(one.clone()),
        [] => Err(format!("character-not-found: no local character matching {needle:?}")),
        many => Err(format!(
            "character-ambiguous: multiple characters match {needle:?} ({})",
            many.iter().map(|a| format!("{} ({})", a.name, a.id)).collect::<Vec<_>>().join(", ")
        )),
    }
}

/// 앱의 `character-requests/`에 요청을 쓰고 `<id>.result.json` 응답을 기다린다.
fn call_app(data: &Path, body: Value, pickup: Duration, answer: Duration) -> Result<Value, String> {
    let dir = data.join(REQUESTS_DIR);
    std::fs::create_dir_all(&dir).map_err(|e| format!("io: {e}"))?;
    let id = format!("cr-{}", uuid::Uuid::new_v4().simple());
    let req = dir.join(format!("{id}.json"));
    let result = dir.join(format!("{id}.result.json"));
    crate::persistence::durable::write_atomic(&req, body.to_string().as_bytes())
        .map_err(|e| format!("io: {e}"))?;

    let take = |path: &Path| -> Option<Result<Value, String>> {
        let bytes = std::fs::read(path).ok()?;
        let _ = std::fs::remove_file(path);
        Some(match serde_json::from_slice::<Value>(&bytes) {
            Ok(v) => match v.get("error").and_then(Value::as_str) {
                Some(e) => Err(e.to_string()),
                None => Ok(v),
            },
            Err(e) => Err(e.to_string()),
        })
    };

    let start = Instant::now();
    let mut picked = false;
    loop {
        if let Some(r) = take(&result) {
            return r;
        }
        picked |= !req.exists();
        let limit = if picked { pickup + answer } else { pickup };
        if start.elapsed() >= limit {
            break;
        }
        std::thread::sleep(REQ_POLL);
    }
    let _ = std::fs::remove_file(&req);
    if let Some(r) = take(&result) {
        return r;
    }
    if picked {
        Err("character-send-timeout: Agent Office did not answer in time".into())
    } else {
        Err("character-app-offline: Agent Office did not pick up the request (is the app running?)".into())
    }
}

fn cmd_machines(args: &[String], data: &Path, out: &mut dyn Write, err: &mut dyn Write) -> i32 {
    let mut json_mode = false;
    for a in args {
        match a.as_str() {
            "--json" => json_mode = true,
            other => return usage(err, &format!("unexpected argument {other:?} for machines")),
        }
    }
    let v = match call_app(data, json!({ "op": "machines" }), REQ_PICKUP, REQ_ANSWER) {
        Ok(v) => v,
        Err(e) => return fail(err, &e),
    };
    if json_mode {
        let _ = writeln!(out, "{}", serde_json::to_string_pretty(&v).unwrap_or_default());
        return 0;
    }
    let linked = v["linked"].as_bool().unwrap_or(false);
    let machines = v["machines"].as_array().cloned().unwrap_or_default();
    if !linked {
        let _ = writeln!(out, "Machine link is turned off in Settings.");
        return 0;
    }
    for m in machines {
        let name = m["machineName"].as_str().unwrap_or("");
        let local = m["local"].as_bool().unwrap_or(false);
        let online = m["online"].as_bool().unwrap_or(false);
        if local {
            let _ = writeln!(out, "{name} (this machine)");
        } else if online {
            let _ = writeln!(out, "{name}\tonline");
        } else {
            let _ = writeln!(out, "{name}\toffline");
        }
    }
    0
}

fn cmd_send(
    args: &[String],
    data: &Path,
    agent_id: Option<&str>,
    out: &mut dyn Write,
    err: &mut dyn Write,
) -> i32 {
    let mut json_mode = false;
    let mut send_self = false;
    let mut note: Option<String> = None;
    let mut positional: Vec<String> = Vec::new();
    let mut it = args.iter();
    while let Some(a) = it.next() {
        match a.as_str() {
            "--json" => json_mode = true,
            "--self" => send_self = true,
            "--note" => {
                let Some(v) = it.next() else {
                    return usage(err, "--note needs a value");
                };
                note = Some(v.clone());
            }
            f if f.starts_with("--") => return usage(err, &format!("unknown option {f} for send")),
            other => positional.push(other.to_string()),
        }
    }
    if positional.is_empty() || positional.len() > 2 {
        return usage(err, "send takes <machine> and optional [--self | <character>]");
    }
    let machine = &positional[0];
    let char_spec = positional.get(1);
    if send_self && char_spec.is_some() {
        return usage(err, "use either --self or <character>, not both");
    }

    let profile = if let Some(spec) = char_spec {
        match load_character_by_spec(data, spec) {
            Ok(p) => p,
            Err(e) => return fail(err, &e),
        }
    } else if send_self || agent_id.map(str::trim).is_some_and(|s| !s.is_empty()) {
        match load_self_profile(data, agent_id) {
            Ok(p) => p,
            Err(e) => return fail(err, &e),
        }
    } else {
        return fail(
            err,
            "character-no-self: pass <character> name/id or run inside a character session",
        );
    };

    let bundle = match export_bundle(data, &profile) {
        Ok(b) => b,
        Err(e) => return fail(err, &e),
    };
    let from_agent_name = lookup_proposer_name(data, agent_id).or_else(|| Some(profile.name.clone()));
    let mut req = json!({
        "op": "send",
        "target": machine,
        "bundle": bundle,
        "sourceAgentId": profile.id,
        "fromAgentName": from_agent_name,
    });
    if let Some(n) = note.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        req["note"] = json!(n);
    }

    let res = match call_app(data, req, REQ_PICKUP, REQ_ANSWER) {
        Ok(v) => v,
        Err(e) => return fail(err, &e),
    };

    if json_mode {
        let _ = writeln!(out, "{}", serde_json::to_string_pretty(&res).unwrap_or_default());
        return 0;
    }
    let proposal_id = res["proposalId"].as_str().unwrap_or("");
    let to_machine = res["toMachine"].as_str().unwrap_or(machine);
    let name = res["name"].as_str().unwrap_or(&profile.name);
    let img_count = res["imageCount"].as_u64().unwrap_or(0);
    let img_note = if img_count == 0 {
        String::new()
    } else if img_count == 1 {
        ", 1 image".to_string()
    } else {
        format!(", {img_count} images")
    };
    let _ = writeln!(
        out,
        "sent {name} to {to_machine} as proposal {proposal_id} (new-character proposal{img_note}; review on {to_machine} to create it)"
    );
    0
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::{CharacterProposalFieldResult, ColorOverrides, PersistedState};
    use std::collections::BTreeMap;

    fn tiny_png(tag: &[u8]) -> Vec<u8> {
        let mut bytes = vec![0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
        bytes.extend_from_slice(tag);
        bytes
    }

    fn seed_profiles(data: &Path) {
        let store = ProfileStore::new(data.join("profiles.json"));
        store
            .save(&PersistedState {
                version: 1,
                vacation_mode: None,
                agents: vec![
                    AgentProfile {
                        id: "agent-ada".into(),
                        name: "Ada".into(),
                        role: "backend".into(),
                        legacy_note: None,
                        seed: "ada-seed".into(),
                        created_at: 1000,
                        desk_index: 0,
                        cwd: Some("/work/app".into()),
                        legacy_appearance: None,
                        portrait_request: Some("glasses".into()),
                        portrait_updated_at: Some(1500),
                        sprite_request: None,
                        sprite_updated_at: None,
                        minimi_request: None,
                        minimi_updated_at: None,
                        archetype: Some("human".into()),
                        colors: Some(ColorOverrides {
                            skin: Some("#f5d0b5".into()),
                            hair: Some("#222222".into()),
                            shirt: None,
                        }),
                        shell: None,
                        startup_command: Some("echo hi".into()),
                        default_agent: Some(WorkAgent {
                            cli: WorkCli::Claude,
                            model: None,
                            effort: None,
                        }),
                        personality_prompt: Some("calm".into()),
                        keyboard_sound: Some("cherry-kc1000".into()),
                        default_role_id: None,
                        shell_assist: None,
                    },
                    AgentProfile {
                        id: "agent-bo".into(),
                        name: "Bo".into(),
                        role: "frontend".into(),
                        legacy_note: None,
                        seed: "bo-seed".into(),
                        created_at: 1001,
                        desk_index: 1,
                        cwd: None,
                        legacy_appearance: None,
                        portrait_request: None,
                        portrait_updated_at: None,
                        sprite_request: None,
                        sprite_updated_at: None,
                        minimi_request: None,
                        minimi_updated_at: None,
                        archetype: None,
                        colors: None,
                        shell: None,
                        startup_command: None,
                        default_agent: None,
                        personality_prompt: None,
                        keyboard_sound: None,
                        default_role_id: None,
                        shell_assist: None,
                    },
                ],
            })
            .unwrap();
    }

    fn call(
        args: &[&str],
        env: &Env,
        stdin: &str,
        gen: &ImageGenerator<'_>,
        now: u64,
    ) -> (i32, String, String) {
        let args: Vec<String> = args.iter().map(|s| s.to_string()).collect();
        let (mut out, mut err) = (Vec::new(), Vec::new());
        let code = run_with(&args, env, &mut stdin.as_bytes(), &mut out, &mut err, gen, now);
        (code, String::from_utf8(out).unwrap(), String::from_utf8(err).unwrap())
    }

    fn ok_gen(_prompt: &str) -> Result<Vec<u8>, String> {
        Ok(tiny_png(b"generated"))
    }

    #[test]
    fn help_works_without_app_data_and_setting_off_rejects_commands() {
        let env = Env { app_data: None, agent_id: None, cwd: PathBuf::from("/") };
        let (code, out, _) = call(&["--help"], &env, "", &ok_gen, 1000);
        assert_eq!(code, 0);
        assert!(out.contains("office-character propose"));

        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("settings.json"), r#"{"characterProposalEnabled":false}"#).unwrap();
        let env_off = Env { app_data: Some(tmp.path().to_path_buf()), agent_id: Some("agent-ada".into()), cwd: tmp.path().to_path_buf() };
        let (code, _, err) = call(&["status"], &env_off, "", &ok_gen, 1000);
        assert_eq!(code, EXIT_FAIL);
        assert!(err.contains(super::super::OFF_CODE), "{err}");
    }

    #[test]
    fn show_displays_only_self_profile_and_rejects_other_targets() {
        let tmp = tempfile::tempdir().unwrap();
        seed_profiles(tmp.path());
        let env = Env { app_data: Some(tmp.path().to_path_buf()), agent_id: Some("agent-ada".into()), cwd: tmp.path().to_path_buf() };

        let (code, out, err) = call(&["show", "--json"], &env, "", &ok_gen, 1000);
        assert_eq!(code, 0, "{err}");
        let v: Value = serde_json::from_str(out.trim()).unwrap();
        assert_eq!(v["id"], "agent-ada");
        assert_eq!(v["name"], "Ada");
        assert_eq!(v["images"]["portrait"], true);
        assert_eq!(v["images"]["sprite"], false);

        // Passing another character name/id is rejected as usage error.
        let (code, _, _) = call(&["show", "agent-bo"], &env, "", &ok_gen, 1000);
        assert_eq!(code, EXIT_USAGE);

        // Session without AGENT_OFFICE_AGENT_ID cannot run `show`.
        let anon = Env { app_data: Some(tmp.path().to_path_buf()), agent_id: None, cwd: tmp.path().to_path_buf() };
        let (code, _, err) = call(&["show"], &anon, "", &ok_gen, 1000);
        assert_eq!(code, EXIT_FAIL);
        assert!(err.contains("character-no-self"), "{err}");
    }

    #[test]
    fn propose_via_flags_and_json_stdin_supersedes_and_reports_status() {
        let tmp = tempfile::tempdir().unwrap();
        seed_profiles(tmp.path());
        let env = Env { app_data: Some(tmp.path().to_path_buf()), agent_id: Some("agent-ada".into()), cwd: tmp.path().to_path_buf() };

        // 1) Propose with flags (color merge + clear + default-model inheriting cli).
        let (code, out, err) = call(
            &[
                "propose",
                "--name", "Ada v2",
                "--hair", "#3366AA",
                "--clear", "startupCommand",
                "--default-model", "claude-opus-5",
                "--note", "update profile",
                "--json",
            ],
            &env,
            "",
            &ok_gen,
            1000,
        );
        assert_eq!(code, 0, "{err}");
        let first: Value = serde_json::from_str(out.trim()).unwrap();
        let first_id = first["proposal"]["id"].as_str().unwrap().to_string();
        assert_eq!(first["proposal"]["fields"]["name"], "Ada v2");
        assert_eq!(first["proposal"]["fields"]["colors"]["skin"], "#f5d0b5", "existing skin preserved");
        assert_eq!(first["proposal"]["fields"]["colors"]["hair"], "#3366aa", "hair lowercased");
        assert!(first["proposal"]["fields"]["startupCommand"].is_null());
        assert_eq!(first["proposal"]["fields"]["defaultAgent"]["cli"], "claude");
        assert_eq!(first["proposal"]["fields"]["defaultAgent"]["model"], "claude-opus-5");

        // 2) Second propose via JSON stdin supersedes the first.
        // 캐릭터에는 작업 폴더가 없다: `cwd` 제안은 거절된다.
        let (code, _, err) = call(&["propose", "-"], &env, r#"{"fields":{"cwd":"/work/v2"}}"#, &ok_gen, 1900);
        assert_ne!(code, 0);
        assert!(err.contains("no longer a character field"), "{err}");
        let (code, _, err) = call(&["propose", "--cwd", "/work/v2"], &env, "", &ok_gen, 1900);
        assert_ne!(code, 0);
        assert!(err.contains("--cwd is gone"), "{err}");

        let stdin_json = r#"{"fields":{"role":"Rust architect","shell":"/bin/zsh"},"note":"from json"}"#;
        let (code, out, err) = call(&["propose", "-", "--json"], &env, stdin_json, &ok_gen, 2000);
        assert_eq!(code, 0, "{err}");
        let second: Value = serde_json::from_str(out.trim()).unwrap();
        let second_id = second["proposal"]["id"].as_str().unwrap().to_string();
        assert_eq!(second["supersededIds"], json!([first_id]));

        // 3) Simulate human applying second proposal with an edited value and a rejected field.
        let store = ProposalStore::in_app_data(tmp.path());
        let mut results = BTreeMap::new();
        results.insert(
            "role".into(),
            CharacterProposalFieldResult {
                decision: CharacterFieldDecision::Edited,
                applied_value: Some(json!("Systems Lead")),
            },
        );
        results.insert(
            "shell".into(),
            CharacterProposalFieldResult { decision: CharacterFieldDecision::Rejected, applied_value: None },
        );
        store
            .resolve(&second_id, CharacterProposalStatus::Applied, results, None, 3000)
            .unwrap();

        // 4) `status` shows the applied outcome and human-edited value.
        let (code, out, err) = call(&["status"], &env, "", &ok_gen, 3100);
        assert_eq!(code, 0, "{err}");
        assert!(out.contains(&second_id), "{out}");
        assert!(out.contains("applied"), "{out}");
        assert!(out.contains("role: edited -> \"Systems Lead\""), "{out}");
        assert!(out.contains("shell: rejected"), "{out}");

        // 5) Another character (`agent-bo`) does NOT see Ada's proposals.
        let bo_env = Env { app_data: Some(tmp.path().to_path_buf()), agent_id: Some("agent-bo".into()), cwd: tmp.path().to_path_buf() };
        let (code, out, _) = call(&["status"], &bo_env, "", &ok_gen, 3200);
        assert_eq!(code, 0);
        assert!(out.contains("No character proposals yet."), "{out}");
    }

    #[test]
    fn image_file_copies_independently_and_generate_runs_codex_hook() {
        let tmp = tempfile::tempdir().unwrap();
        seed_profiles(tmp.path());
        let env = Env { app_data: Some(tmp.path().to_path_buf()), agent_id: Some("agent-ada".into()), cwd: tmp.path().to_path_buf() };

        // Attach via --file, then delete the original file to prove independence.
        let src_png = tmp.path().join("drawn.png");
        let payload = tiny_png(b"hand-drawn");
        std::fs::write(&src_png, &payload).unwrap();
        let (code, out, err) = call(&["image", "--file", "drawn.png", "portrait", "--json"], &env, "", &ok_gen, 1000);
        assert_eq!(code, 0, "{err}");
        let v: Value = serde_json::from_str(out.trim()).unwrap();
        let fname = v["proposal"]["images"][0]["fileName"].as_str().unwrap().to_string();
        std::fs::remove_file(&src_png).unwrap();
        let stored_path = ProposalStore::in_app_data(tmp.path()).image_path(&fname).unwrap();
        assert_eq!(std::fs::read(&stored_path).unwrap(), payload);

        // Attach via --generate on the same pending proposal.
        let seen_prompt = std::cell::RefCell::new(String::new());
        let gen_ok = |prompt: &str| {
            *seen_prompt.borrow_mut() = prompt.to_string();
            Ok(tiny_png(b"codex-sprite"))
        };
        let (code, out, err) = call(
            &["image", "--generate", "sprite", "--prompt", "blue scarf", "--json"],
            &env,
            "",
            &gen_ok,
            2000,
        );
        assert_eq!(code, 0, "{err}");
        assert!(seen_prompt.borrow().contains("Character: Ada, a backend."));
        assert!(seen_prompt.borrow().contains("Details: blue scarf."));
        let v: Value = serde_json::from_str(out.trim()).unwrap();
        assert_eq!(v["proposal"]["images"].as_array().unwrap().len(), 2);
        assert_eq!(v["proposal"]["images"][1]["source"], "codex");
        assert_eq!(v["proposal"]["images"][1]["state"], "ready");

        // Generation failure records `failed` state on the proposal and exits 1.
        let gen_fail = |_prompt: &str| Err("codex-not-found: codex CLI not found".to_string());
        let (code, _, err) = call(&["image", "--generate", "minimi"], &env, "", &gen_fail, 3000);
        assert_eq!(code, EXIT_FAIL);
        assert!(err.contains("codex-not-found"), "{err}");
        let (_, status_out, _) = call(&["status"], &env, "", &ok_gen, 3100);
        assert!(status_out.contains("minimi(codex/failed: codex-not-found"), "{status_out}");

        // Withdraw removes the pending proposal and cleans up stored images.
        let (code, _, err) = call(&["withdraw"], &env, "", &ok_gen, 4000);
        assert_eq!(code, 0, "{err}");
        assert!(!stored_path.exists());
    }

    #[test]
    fn anonymous_session_can_only_propose_new_character() {
        let tmp = tempfile::tempdir().unwrap();
        let anon = Env { app_data: Some(tmp.path().to_path_buf()), agent_id: None, cwd: tmp.path().to_path_buf() };

        // Self propose rejected without AGENT_OFFICE_AGENT_ID.
        let (code, _, err) = call(&["propose", "--name", "Ghost"], &anon, "", &ok_gen, 1000);
        assert_eq!(code, EXIT_FAIL);
        assert!(err.contains("character-no-self"), "{err}");

        // `--new` works without AGENT_OFFICE_AGENT_ID.
        let (code, out, err) = call(
            &["propose", "--new", "--name", "루나", "--role", "리뷰어", "--shell-assist", "true", "--json"],
            &anon,
            "",
            &ok_gen,
            1100,
        );
        assert_eq!(code, 0, "{err}");
        let v: Value = serde_json::from_str(out.trim()).unwrap();
        assert_eq!(v["proposal"]["kind"], "new");
        assert!(v["proposal"].get("proposerAgentId").is_none());
        assert_eq!(v["proposal"]["fields"]["shellAssist"], true);

        let (code, status_out, _) = call(&["status", "--new"], &anon, "", &ok_gen, 1200);
        assert_eq!(code, 0);
        assert!(status_out.contains("[new · pending]"), "{status_out}");

        let (code, _, err) = call(&["withdraw", "--new"], &anon, "", &ok_gen, 1300);
        assert_eq!(code, 0, "{err}");
    }

    #[test]
    fn send_and_machines_roundtrip_via_request_dir() {
        let tmp = tempfile::tempdir().unwrap();
        let data = tmp.path().to_path_buf();
        seed_profiles(&data);
        std::fs::create_dir_all(data.join("portraits")).unwrap();
        std::fs::write(data.join("portraits/agent-ada.png"), tiny_png(b"ada")).unwrap();

        let env = Env { app_data: Some(data.clone()), agent_id: Some("agent-ada".into()), cwd: data.clone() };
        let anon = Env { app_data: Some(data.clone()), agent_id: None, cwd: data.clone() };

        // Usage & local validation errors (no app call needed).
        assert_eq!(call(&["send"], &env, "", &ok_gen, 1000).0, EXIT_USAGE);
        assert_eq!(call(&["send", "pc", "--self", "Ada"], &env, "", &ok_gen, 1000).0, EXIT_USAGE);
        let (code, _, err) = call(&["send", "pc"], &anon, "", &ok_gen, 1000);
        assert_eq!(code, EXIT_FAIL);
        assert!(err.contains("character-no-self"), "{err}");
        let (code, _, err) = call(&["send", "pc", "NoSuchChar"], &anon, "", &ok_gen, 1000);
        assert_eq!(code, EXIT_FAIL);
        assert!(err.contains("character-not-found"), "{err}");

        // App-offline timeout cleans up the request file.
        let offline_err = call_app(
            &data,
            json!({ "op": "machines" }),
            Duration::from_millis(120),
            Duration::from_millis(120),
        )
        .unwrap_err();
        assert!(offline_err.contains("character-app-offline"), "{offline_err}");
        assert_eq!(std::fs::read_dir(data.join(REQUESTS_DIR)).unwrap().count(), 0);

        // Fake app thread answering 2 requests: `machines`, then `send`.
        let app = {
            let data = data.clone();
            std::thread::spawn(move || {
                let dir = data.join(REQUESTS_DIR);
                let mut handled = 0;
                for _ in 0..200 {
                    std::thread::sleep(Duration::from_millis(15));
                    let Ok(entries) = std::fs::read_dir(&dir) else { continue };
                    for e in entries.filter_map(Result::ok) {
                        let name = e.file_name().to_string_lossy().into_owned();
                        let Some(stem) = name.strip_suffix(".json").filter(|s| !s.ends_with(".result")) else {
                            continue;
                        };
                        let body: Value = serde_json::from_slice(&std::fs::read(e.path()).unwrap()).unwrap();
                        std::fs::remove_file(e.path()).unwrap();
                        let answer = match body["op"].as_str() {
                            Some("machines") => json!({
                                "linked": true,
                                "machines": [
                                    { "machineId": "m-here", "machineName": "mac", "local": true, "online": true },
                                    { "machineId": "m-pc", "machineName": "studio-pc", "local": false, "online": true },
                                ]
                            }),
                            Some("send") => {
                                assert_eq!(body["target"], "studio-pc");
                                assert_eq!(body["sourceAgentId"], "agent-ada");
                                assert_eq!(body["bundle"]["profile"]["name"], "Ada");
                                assert!(body["bundle"]["portraitPngBase64"].is_string());
                                // Local env fields must not leak in the bundle.
                                assert!(body["bundle"]["profile"].get("cwd").is_none());
                                json!({
                                    "proposalId": "cp-remote1",
                                    "name": "Ada",
                                    "imageCount": 1,
                                    "toMachine": "studio-pc",
                                    "toMachineId": "m-pc",
                                })
                            }
                            other => json!({ "error": format!("unexpected op {other:?}") }),
                        };
                        std::fs::write(dir.join(format!("{stem}.result.json")), answer.to_string()).unwrap();
                        handled += 1;
                        if handled >= 2 {
                            return;
                        }
                    }
                }
            })
        };

        let (code, out, err) = call(&["machines"], &env, "", &ok_gen, 2000);
        assert_eq!(code, 0, "{err}");
        assert!(out.contains("mac (this machine)") && out.contains("studio-pc\tonline"), "{out}");

        let (code, out, err) = call(&["send", "studio-pc", "--self", "--note", "hi"], &env, "", &ok_gen, 2100);
        app.join().unwrap();
        assert_eq!(code, 0, "{err}");
        assert!(out.contains("sent Ada to studio-pc as proposal cp-remote1") && out.contains("1 image"), "{out}");
    }
}
