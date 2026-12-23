// src-tauri/src/webdash/routes.rs
//
// 웹 상태판의 HTTP 라우트. 읽기는 백엔드가 가진 것(프로필·세션·턴 상태·알림·
// 전사·사용량·업무·토의 저장 파일)에서 바로 답하고, 렌더러가 주인인 쓰기는
// `bridge`로 넘긴다. 응답 봉투는 `ctl`과 같은 `{ok,data}`/`{ok:false,error}`다.
use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::Arc;

use axum::body::Body;
use axum::extract::{ConnectInfo, Extension, FromRequest, Json, Path, Query, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::Router;
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::oneshot;

use crate::chat_queue::check_limits;
use crate::control::ControlContext;
use crate::httpapi::{fail, ok};
use crate::types::{is_office_agent_id, AgentProfile, WorkAgent, WorkCli, OFFICE_AGENT_ID};

use super::access::{AuthFail, Level, PairPoll, WebDevice};
use super::WebDashState;

const PAGE: &str = include_str!("../../web/dash.html");
const THEME_JS: &str = include_str!("../../web/theme.js");
const BOOT_JS: &str = include_str!("../../web/boot.js");
const STYLE: &str = include_str!("../../web/dash.css");
const APP_JS: &str = include_str!("../../web/dash.js");
const TASKS_JS: &str = include_str!("../../web/tasks.js");
const SHELL_JS: &str = include_str!("../../web/shell.js");
const SCRIPTS_JS: &str = include_str!("../../web/scripts.js");
const START_JS: &str = include_str!("../../web/start.js");
const REPOS_JS: &str = include_str!("../../web/repos.js");
const FILES_JS: &str = include_str!("../../web/files.js");
const MEMO_JS: &str = include_str!("../../web/memo.js");
const PROPOSALS_JS: &str = include_str!("../../web/proposals.js");
/// 저장소 탭의 타워(앱과 같은 `office/tower` 모듈 + Pixi, Vite `web-tower` 엔트리). `build.rs`가 OUT_DIR로 옮기고,
/// 프런트를 빌드하지 않았으면 대체 파일(`{missing:true}`)이다. 저장소 탭을 열 때만 불러온다.
const TOWER_JS: &str = include_str!(concat!(env!("OUT_DIR"), "/web-tower.js"));
/// 타워 간판·팻말 글꼴(앱과 같은 파일).
const TOWER_FONT: &[u8] = include_bytes!("../../../src/renderer/styles/fonts/DungGeunMo.woff2");
/// 토의 발언을 웹으로 보낼 때의 글자 상한.
const BODY_CHARS: usize = 4000;
/// 토의 속기록은 최근 발언만 보인다.
const TRANSCRIPT_ITEMS: usize = 200;

/// TLS 리스너로 들어온 요청 표시(`tls.rs`가 붙인다). 쿠키에 `Secure`를 붙일지 정한다.
#[derive(Clone, Copy)]
pub(crate) struct Https;

/// 쓰기 요청이 반드시 실어야 하는 헤더. 다른 사이트의 폼·스크립트는 CORS 사전 요청 없이 이 헤더를 못 단다.
pub(crate) const CSRF_HEADER: &str = "x-agent-office";

pub(super) struct Dash {
    pub ctl: Arc<ControlContext>,
    pub dash: Arc<WebDashState>,
}

type Ctx = State<Arc<Dash>>;

pub(super) async fn serve(ip: Ipv4Addr, port: u16, app: Router) -> std::io::Result<oneshot::Sender<()>> {
    let listener = tokio::net::TcpListener::bind((ip, port)).await?;
    let (tx, rx) = oneshot::channel::<()>();
    tokio::spawn(async move {
        let _ = axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>())
            .with_graceful_shutdown(async move {
                let _ = rx.await;
            })
            .await;
    });
    Ok(tx)
}

/// 상태판 앱(라우터). 평문 리스너(`serve`)와 TLS 리스너(`tls::serve`)가 함께 쓴다.
pub(super) fn app(ctl: Arc<ControlContext>, dash: Arc<WebDashState>) -> Router {
    // 컴퓨터 이름은 처음 한 번 프로세스를 띄워 읽는다. 첫 요청이 기다리지 않게 미리 읽어 둔다.
    tokio::task::spawn_blocking(super::computer_name);
    router(Arc::new(Dash { ctl, dash }))
}

fn router(ctx: Arc<Dash>) -> Router {
    let api = Router::new()
        .route("/state", get(state))
        .route("/log/:agent", get(log))
        .route("/portrait/:agent", get(portrait))
        .route("/agents/:agent/sprite", get(sprite_png))
        .route("/agents/:agent/minimi", get(minimi_png))
        .route("/agents/:agent/screen", get(agent_screen))
        .route("/office-agent/screen", get(office_agent_screen))
        .route("/image/:agent/:id", get(image))
        .route("/file/:agent/:epoch/:seq/:index", get(download_file))
        .route("/asks/:id", post(answer_ask))
        .route("/usage", get(usage))
        .route("/models/:cli", get(models))
        .route("/discussions", get(discussions))
        .route("/discussions/:id", get(discussion))
        .route("/discussions/:id/image/:index/:n", get(discussion_image))
        .route("/discussions/:id/start", post(start_discussion))
        .route("/discussions/:id/answer", post(answer_discussion))
        .route("/discussions/:id/speak", post(speak_discussion))
        .route("/discussions/:id/pass", post(pass_discussion))
        .route("/agents/:agent/:op", post(agent_command))
        .route("/office-agent", post(office_agent_send))
        .route("/office-agent/:op", post(office_agent_command))
        .merge(super::files_routes::routes())
        .merge(super::memo_routes::routes())
        .merge(super::proposal_routes::routes())
        .merge(super::script_routes::routes())
        .merge(super::shell_routes::routes())
        .merge(super::board::routes())
        .merge(super::repo_routes::routes())
        .layer(axum::middleware::from_fn_with_state(ctx.clone(), auth));
    let link = ctx.dash.link_host().map(|host| {
        let dash = Arc::downgrade(&ctx.dash);
        crate::link::host::router(host, Arc::new(move || dash.upgrade().and_then(|d| d.lan_fingerprint())))
    });
    let router = Router::new()
        .route("/", get(page))
        .route("/dash.css", get(style_asset))
        .route("/dash.js", get(app_js_asset))
        .route("/tasks.js", get(tasks_js_asset))
        .route("/shell.js", get(shell_js_asset))
        .route("/scripts.js", get(scripts_js_asset))
        .route("/start.js", get(|| async { static_asset(START_JS, "text/javascript; charset=utf-8") }))
        .route("/repos.js", get(|| async { static_asset(REPOS_JS, "text/javascript; charset=utf-8") }))
        .route("/files.js", get(files_js_asset))
        .route("/memo.js", get(memo_js_asset))
        .route("/proposals.js", get(proposals_js_asset))
        .route("/theme.js", get(theme_js_asset))
        .route("/boot.js", get(boot_js_asset))
        .route("/tower.js", get(|| async { static_asset(TOWER_JS, "text/javascript; charset=utf-8") }))
        .route("/fonts/DungGeunMo.woff2", get(|| async { font_asset(TOWER_FONT) }))
        .route("/ca.crt", get(lan_ca))
        .route("/auth/pair", get(pair_poll).post(pair_request))
        .nest("/api", api)
        .with_state(ctx);
    match link {
        Some(link) => router.merge(link),
        None => router,
    }
}

// ── 인증 ─────────────────────────────────────────────────────────────
//
// 순서: 막힌 주소 → Host(DNS 리바인딩) → tailnet 사용자 → 쓰기 요청의 Origin·전용 헤더(CSRF)
// → 기기 쿠키 → 등급·기능. 기기 토큰은 HttpOnly 쿠키로만 오가고 주소·헤더·페이지 스크립트에 실리지 않는다.

fn device_cookie_name(port: u16) -> String {
    format!("ao_dev_{port}")
}

fn pair_cookie_name(port: u16) -> String {
    format!("ao_pair_{port}")
}

fn cookie(headers: &HeaderMap, name: &str) -> Option<String> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .filter_map(|kv| kv.trim().split_once('='))
        .find(|(k, _)| *k == name)
        .map(|(_, v)| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

/// `Set-Cookie` 값. `max_age` 0이면 지운다.
fn set_cookie(name: &str, value: &str, path: &str, max_age: u64, https: bool) -> HeaderValue {
    let secure = if https { "; Secure" } else { "" };
    HeaderValue::from_str(&format!("{name}={value}; Path={path}; Max-Age={max_age}; HttpOnly; SameSite=Strict{secure}"))
        .unwrap_or_else(|_| HeaderValue::from_static(""))
}

/// 기기 쿠키는 서버가 30일 유휴 만료를 따로 매기므로 브라우저에는 길게 둔다.
const DEVICE_COOKIE_AGE: u64 = 400 * 24 * 3600;

fn refuse(status: StatusCode, code: &str) -> Response {
    (status, fail(code)).into_response()
}

fn peer_ip(req: &Request) -> Option<IpAddr> {
    req.extensions().get::<ConnectInfo<SocketAddr>>().map(|ConnectInfo(a)| a.ip())
}

fn request_host(req: &Request) -> Option<String> {
    req.headers()
        .get(header::HOST)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string)
        .or_else(|| req.uri().authority().map(|a| a.to_string()))
}

fn mutating(method: &Method) -> bool {
    !(method == Method::GET || method == Method::HEAD)
}

/// 앞단 검사에 쓰는 요청 정보(요청을 붙든 채 기다리지 않게 미리 뽑는다).
struct GateInput {
    ip: Option<IpAddr>,
    host: String,
    mutating: bool,
    csrf: bool,
    origin: Option<String>,
}

impl GateInput {
    fn of(req: &Request) -> Self {
        let header_text = |name| req.headers().get(name).and_then(|v: &HeaderValue| v.to_str().ok()).map(str::to_string);
        Self {
            ip: peer_ip(req),
            host: request_host(req).unwrap_or_default(),
            mutating: mutating(req.method()),
            csrf: header_text(CSRF_HEADER).as_deref() == Some("1"),
            origin: header_text(header::ORIGIN.as_str()),
        }
    }
}

/// 모든 `/api`·`/auth` 요청의 앞단 검사. 통과하면 (상대 주소, tailnet이면 그 사용자 로그인).
async fn gate(ctx: &Dash, input: GateInput) -> Result<(IpAddr, Option<String>), Response> {
    let Some(ip) = input.ip else { return Err(refuse(StatusCode::FORBIDDEN, "no-peer")) };
    if ctx.dash.failures.blocked(ip) {
        return Err(refuse(StatusCode::TOO_MANY_REQUESTS, "too-many-failures"));
    }
    let host = input.host;
    if !ctx.dash.host_allowed(&host) {
        return Err(refuse(StatusCode::MISDIRECTED_REQUEST, "bad-host"));
    }
    let mut tailnet_user = None;
    if let IpAddr::V4(v4) = ip {
        if super::net::is_tailnet(v4) && ctx.dash.config().tailnet_owner_only {
            match ctx.dash.tailnet.check(ip).await {
                Ok(peer) => tailnet_user = Some(if peer.node.is_empty() { peer.login } else { format!("{} · {}", peer.node, peer.login) }),
                Err(code) => {
                    let kind = if code == "tailnet-forbidden" { "tailnet-forbidden" } else { "tailnet-unknown" };
                    ctx.dash.security_event(kind, None, Some(ip), None, true);
                    return Err(refuse(StatusCode::FORBIDDEN, &code));
                }
            }
        }
    }
    if input.mutating {
        if !input.csrf {
            return Err(refuse(StatusCode::FORBIDDEN, "bad-origin"));
        }
        if let Some(origin) = input.origin.as_deref() {
            let origin_host = origin.split_once("://").map(|(_, h)| h).unwrap_or(origin);
            if !origin_host.eq_ignore_ascii_case(&host) {
                return Err(refuse(StatusCode::FORBIDDEN, "bad-origin"));
            }
        }
    }
    Ok((ip, tailnet_user))
}

/// 잘못된 초대·기기 토큰 하나를 센다. 이번에 막혔으면 기록하고 앱에 알린다.
fn count_failure(ctx: &Dash, ip: IpAddr, kind: &'static str) {
    ctx.dash.audit.record(kind, None, Some(ip), None);
    if ctx.dash.failures.fail(ip) {
        ctx.dash.security_event("blocked", None, Some(ip), None, true);
    }
}

async fn auth(State(ctx): Ctx, mut req: Request, next: Next) -> Response {
    let (ip, _) = match gate(&ctx, GateInput::of(&req)).await {
        Ok(v) => v,
        Err(res) => return res,
    };
    let port = ctx.dash.config().port;
    let https = req.extensions().get::<Https>().is_some();
    let Some(token) = cookie(req.headers(), &device_cookie_name(port)) else {
        return refuse(StatusCode::UNAUTHORIZED, "unpaired");
    };
    let seen = match ctx.dash.access.authenticate(&token, ip) {
        Ok(seen) => seen,
        Err(e) => {
            let code = match e {
                AuthFail::Expired => "device-expired",
                AuthFail::Unknown => {
                    count_failure(&ctx, ip, "auth-fail");
                    "device-unknown"
                }
            };
            let mut res = refuse(StatusCode::UNAUTHORIZED, code);
            res.headers_mut().insert(header::SET_COOKIE, set_cookie(&device_cookie_name(port), "", "/", 0, https));
            return res;
        }
    };
    let device = seen.device;
    if seen.changed {
        ctx.dash.publish_status();
    }
    if let Some(old) = seen.moved_from {
        ctx.dash.security_event("new-ip", Some(&device.name), Some(ip), Some(&old), true);
    }
    let method = req.method().clone();
    let path = req.uri().path().to_string();
    let need = super::access::need(&method, &path);
    let label = format!("{method} /api{path}");
    if let Some(feature) = need.feature.filter(|f| !ctx.dash.config().features.allows(*f)) {
        ctx.dash.audit.record("refused", Some(&device.name), Some(ip), Some(&format!("{label} feature-off {}", feature_name(feature))));
        return refuse(StatusCode::FORBIDDEN, "web-dash-feature-off");
    }
    if device.level < need.level {
        ctx.dash.audit.record("refused", Some(&device.name), Some(ip), Some(&format!("{label} needs {}", need.level.as_str())));
        return refuse(StatusCode::FORBIDDEN, "web-dash-level");
    }
    ctx.dash.note_client(ip);
    let name = device.name.clone();
    req.extensions_mut().insert(device);
    let mut res = next.run(req).await;
    if mutating(&method) {
        ctx.dash.audit.record("op", Some(&name), Some(ip), Some(&format!("{label} {}", res.status().as_u16())));
    }
    let h = res.headers_mut();
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    h.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    // API 응답을 주소창으로 직접 열어도 스크립트가 돌지 않게 한다(`<img>`로 그리는 데는 영향 없다).
    h.entry(header::CONTENT_SECURITY_POLICY).or_insert(HeaderValue::from_static("default-src 'none'; sandbox"));
    res
}

fn feature_name(f: super::access::Feature) -> &'static str {
    match f {
        super::access::Feature::Shell => "shell",
        super::access::Feature::Files => "files",
        super::access::Feature::Asks => "asks",
    }
}

#[derive(Deserialize)]
struct PairBody {
    invite: String,
    #[serde(default)]
    name: String,
}

/// 기기 등록 요청. 초대 토큰이 맞으면 앱에 확인 코드와 함께 띄우고, 브라우저에는 물을 때 쓸 비밀을 쿠키로 준다.
async fn pair_request(State(ctx): Ctx, req: Request) -> Response {
    let (ip, tailnet_user) = match gate(&ctx, GateInput::of(&req)).await {
        Ok(v) => v,
        Err(res) => return res,
    };
    let https = req.extensions().get::<Https>().is_some();
    let Ok(Json(body)) = Json::<PairBody>::from_request(req, &()).await else {
        return refuse(StatusCode::BAD_REQUEST, "bad-request");
    };
    if !ctx.dash.invite_matches(body.invite.trim()) {
        count_failure(&ctx, ip, "pair-bad-invite");
        return refuse(StatusCode::UNAUTHORIZED, "invite-invalid");
    }
    let (pending, secret) = match ctx.dash.access.request_pair(&body.name, ip, tailnet_user) {
        Ok(v) => v,
        Err(code) => return refuse(StatusCode::TOO_MANY_REQUESTS, code),
    };
    ctx.dash.security_event("pair-request", Some(&pending.name), Some(ip), pending.tailnet_user.as_deref(), true);
    ctx.dash.publish_status();
    let port = ctx.dash.config().port;
    let mut res = ok(json!({ "state": "waiting", "code": pending.code })).into_response();
    res.headers_mut().insert(
        header::SET_COOKIE,
        set_cookie(&pair_cookie_name(port), &secret, "/auth", super::access::PAIR_TTL.as_secs(), https),
    );
    res
}

/// 브라우저가 등록 요청이 어떻게 됐는지 묻는다. 허용됐으면 기기 쿠키를 심는다.
async fn pair_poll(State(ctx): Ctx, req: Request) -> Response {
    if let Err(res) = gate(&ctx, GateInput::of(&req)).await {
        return res;
    }
    let https = req.extensions().get::<Https>().is_some();
    let port = ctx.dash.config().port;
    let Some(secret) = cookie(req.headers(), &pair_cookie_name(port)) else {
        return ok(json!({ "state": "gone" })).into_response();
    };
    let clear_pair = set_cookie(&pair_cookie_name(port), "", "/auth", 0, https);
    let (body, cookies) = match ctx.dash.access.poll_pair(&secret) {
        PairPoll::Waiting { code } => (json!({ "state": "waiting", "code": code }), vec![]),
        PairPoll::Approved { token, level } => (
            json!({ "state": "approved", "level": level }),
            vec![clear_pair, set_cookie(&device_cookie_name(port), &token, "/", DEVICE_COOKIE_AGE, https)],
        ),
        PairPoll::Denied => (json!({ "state": "denied" }), vec![clear_pair]),
        PairPoll::Gone => (json!({ "state": "gone" }), vec![clear_pair]),
    };
    let mut res = ok(body).into_response();
    for c in cookies {
        res.headers_mut().append(header::SET_COOKIE, c);
    }
    res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    res
}

/// LAN 자체 서명 HTTPS의 CA 인증서. 기기에 설치하면 경고 없이 열린다(공개 정보라 토큰을 묻지 않는다).
async fn lan_ca(State(ctx): Ctx) -> Response {
    let Some(pem) = ctx.dash.lan_ca_pem() else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let mut res = Response::new(Body::from(pem));
    let h = res.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/x-x509-ca-cert"));
    h.insert(header::CONTENT_DISPOSITION, HeaderValue::from_static("attachment; filename=\"agent-office-lan-ca.crt\""));
    res
}

/// 상태판 HTML. 탭 제목과 머리에 처음부터 컴퓨터 이름을 넣어, 상태를 받기 전에도 어느 기기인지 보이게 한다.
async fn page() -> Response {
    let host = tokio::task::spawn_blocking(super::computer_name).await.unwrap_or_default();
    let mut res = Response::new(Body::from(render_page(&host)));
    let h = res.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static("text/html; charset=utf-8"));
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    h.insert(header::REFERRER_POLICY, HeaderValue::from_static("no-referrer"));
    h.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob: data:; frame-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"),
    );
    res
}

fn render_page(host: &str) -> String {
    let host = host.trim();
    if host.is_empty() {
        return PAGE.to_string();
    }
    let host = crate::doc_view::escape_html(host);
    PAGE.replacen("<title>Agent Office</title>", &format!("<title>{host} · Agent Office</title>"), 1)
        .replacen(r#"<h1 id="title">Agent Office</h1>"#, &format!(r#"<h1 id="title">{host}</h1>"#), 1)
}

fn static_asset(body: &'static str, content_type: &'static str) -> Response {
    let mut res = Response::new(Body::from(body));
    let h = res.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static(content_type));
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    h.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    res
}

/// 글꼴은 바뀌지 않는다 — 하루 동안 다시 받지 않는다.
fn font_asset(body: &'static [u8]) -> Response {
    let mut res = Response::new(Body::from(body));
    let h = res.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static("font/woff2"));
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("max-age=86400"));
    h.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    res
}

async fn style_asset() -> Response {
    static_asset(STYLE, "text/css; charset=utf-8")
}

async fn app_js_asset() -> Response {
    static_asset(APP_JS, "text/javascript; charset=utf-8")
}

async fn tasks_js_asset() -> Response {
    static_asset(TASKS_JS, "text/javascript; charset=utf-8")
}

async fn shell_js_asset() -> Response {
    static_asset(SHELL_JS, "text/javascript; charset=utf-8")
}

async fn scripts_js_asset() -> Response {
    static_asset(SCRIPTS_JS, "text/javascript; charset=utf-8")
}

async fn files_js_asset() -> Response {
    static_asset(FILES_JS, "text/javascript; charset=utf-8")
}

async fn memo_js_asset() -> Response {
    static_asset(MEMO_JS, "text/javascript; charset=utf-8")
}

async fn proposals_js_asset() -> Response {
    static_asset(PROPOSALS_JS, "text/javascript; charset=utf-8")
}

async fn theme_js_asset() -> Response {
    static_asset(THEME_JS, "text/javascript; charset=utf-8")
}

async fn boot_js_asset() -> Response {
    static_asset(BOOT_JS, "text/javascript; charset=utf-8")
}

// ── 읽기 ─────────────────────────────────────────────────────────────

pub(super) fn profile(ctx: &Dash, agent_id: &str) -> Option<AgentProfile> {
    ctx.ctl.store.load().agents.into_iter().find(|a| a.id == agent_id)
}

/// 일반 에이전트가 고를 수 있는 작업 폴더: 홈, 그다음 등록부 저장소 폴더(층 순서, 겹치면 한 번).
fn folders(ctx: &Dash) -> Vec<String> {
    let mut out = vec![crate::session::manager::home_dir()];
    for repo in crate::repo_registry::RepoStore::new(&ctx.ctl.app_data_dir).list().unwrap_or_default() {
        if !repo.path.trim().is_empty() && !out.contains(&repo.path) {
            out.push(repo.path);
        }
    }
    out
}

/// 캐릭터 id → 이름.
pub(super) fn agent_names(ctx: &Dash) -> HashMap<String, String> {
    let mut names: HashMap<String, String> = ctx.ctl.store.load().agents.into_iter().map(|a| (a.id, a.name)).collect();
    // 머신 연동 호스트: 다른 머신 캐릭터(토의 참가자·업무 담당)는 `이름 · 머신`.
    if let Some(remote) = ctx.dash.link_remote() {
        for m in remote.office_view().machines {
            for c in m.characters {
                names.entry(c.id.clone()).or_insert_with(|| format!("{} · {}", c.name, m.name));
            }
        }
    }
    names
}

fn clip(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.to_string();
    }
    let mut s: String = text.chars().take(max).collect();
    s.push('…');
    s
}

pub(crate) use crate::session::agent_cli::cli_of_command;

/// 터미널 포그라운드의 에이전트 CLI(블로킹). 그룹 리더가 CLI가 아니면 리더의 직계 자식을 본다 —
/// 업무 보내기는 CLI를 서브셸 `( … )`에서 띄워 리더가 셸 사본(`/bin/zsh -l -i`)이다.
pub(crate) fn foreground_cli(
    manager: &crate::session::manager::SessionManager,
    agent_id: &str,
    leader: Option<&str>,
) -> Option<&'static str> {
    cli_of_command(leader?)
        .or_else(|| manager.foreground_child_commands(agent_id).iter().find_map(|c| cli_of_command(c)))
}

async fn state(State(ctx): Ctx, device: Option<Extension<WebDevice>>) -> Json<Value> {
    let view = super::snapshot::local_view(&ctx.ctl, &ctx.dash).await;
    let mut characters = view.characters;
    let mut output = view.output_at;
    let mut machines = Vec::new();
    let mut loads = serde_json::Map::new();
    if let Some(remote) = ctx.dash.link_remote() {
        let merged = remote.web_view();
        characters.extend(merged.characters);
        output.extend(merged.output_at);
        machines = merged.machines;
        loads = merged.loads;
    }
    // 머신별 CPU·메모리(기기 id → 값, 이 머신은 빈 키). 못 쟀거나 보내지 않는 머신은 키가 없다.
    if let Some(load) = crate::machine_load::current() {
        loads.insert(String::new(), json!(load));
    }
    let body = json!({
        "app": env!("CARGO_PKG_VERSION"),
        "host": super::computer_name(),
        // 이 머신 풍경(웹 타워가 이 풍경으로 그린다). 옆 건물 풍경은 `machines[].scene`.
        "scene": ctx.dash.scene(),
        "characters": characters,
        "officeAgent": view.office_agent,
        "machines": machines,
        "folders": folders(&ctx),
        "home": crate::session::manager::home_dir(),
        "access": access_view(&ctx, device.map(|Extension(d)| d)),
        "talks": crate::control::discussion::waiting_rows(&ctx.ctl),
    });
    // 마지막 출력 시각·서버 시각·CPU·메모리는 몇 초마다 바뀐다. 지문(`rev`)에 넣지 않아 머리 카드를 괜히 다시 그리지 않는다.
    let mut body = with_rev(body);
    body["outputAt"] = Value::Object(output);
    body["loads"] = Value::Object(loads);
    body["now"] = json!(crate::types::now_ms());
    ok(body)
}

/// 이 기기가 할 수 있는 것(웹이 쓸 수 없는 단추를 숨긴다). 실제 거절은 `auth`가 한다.
fn access_view(ctx: &Dash, device: Option<WebDevice>) -> Value {
    let features = ctx.dash.config().features;
    let level = device.as_ref().map(|d| d.level).unwrap_or(Level::View);
    json!({ "device": device.map(|d| d.name), "level": level, "features": features })
}

/// 내용이 같으면 같은 지문. 브라우저가 바뀐 것만 다시 그린다.
pub(super) fn with_rev(mut v: Value) -> Value {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    v.to_string().hash(&mut h);
    v["rev"] = json!(format!("{:016x}", h.finish()));
    v
}

#[derive(Deserialize)]
struct LogQuery {
    after: Option<u64>,
    epoch: Option<u64>,
    /// 마지막 이만큼만 돌려준다(목록 미리보기). 없으면 전부.
    tail: Option<usize>,
}

async fn log(State(ctx): Ctx, Path(agent): Path<String>, Query(q): Query<LogQuery>) -> Json<Value> {
    // 지난 업무의 대화 로그(`task~<업무 id>`). 이미지·파일 받기는 같은 이름으로 수집기에서 찾는다.
    if super::task_log::task_id_of(&agent).is_some() {
        let (ctl, dash) = (ctx.ctl.clone(), ctx.dash.clone());
        let read = move || super::task_log::read(&ctl, &dash.logs, &agent, q.after, q.epoch);
        return match tokio::task::spawn_blocking(read).await {
            Ok(Ok(page)) => ok(page),
            Ok(Err(e)) => fail(e),
            Err(e) => fail(e.to_string()),
        };
    }
    if let Some((remote, device, id)) = remote_of(&ctx, &agent) {
        let ask = json!({ "agentId": id, "after": q.after, "epoch": q.epoch, "tail": q.tail });
        return match remote.request(&device, "log", ask).await {
            Ok(page) => ok(page),
            Err(e) => fail(e),
        };
    }
    let Some(target) = super::snapshot::agent_log_target(&ctx.ctl, &agent) else {
        return fail("unknown-agent");
    };
    let dash = ctx.dash.clone();
    match tokio::task::spawn_blocking(move || dash.logs.read(&agent, &target, q.after, q.epoch)).await {
        Ok(page) => ok(match q.tail {
            Some(n) => page.keep_last(n),
            None => page,
        }),
        Err(e) => fail(e.to_string()),
    }
}

/// 이 머신의 캐릭터(또는 일반 에이전트) 현재 터미널 화면 스냅샷을 렌더러에서 받아 온다.
/// 웹 상태판 재시작 경고 미리보기와 머신 연동 원격 미리보기가 함께 쓴다.
pub(crate) async fn terminal_screen_local(
    ctl: &Arc<ControlContext>,
    dash: &Arc<WebDashState>,
    agent: &str,
) -> Result<Value, String> {
    if !is_office_agent_id(agent) && !ctl.store.load().agents.iter().any(|p| p.id == agent) {
        return Err("unknown-agent".into());
    }
    dash.bridge.send(json!({ "op": "terminal-screen", "agentId": agent })).await
}

async fn agent_screen(State(ctx): Ctx, Path(agent): Path<String>) -> Json<Value> {
    if let Some((remote, device, id)) = remote_of(&ctx, &agent) {
        return match remote.request(&device, "terminal-screen", json!({ "agentId": id })).await {
            Ok(v) => ok(v),
            Err(e) => fail(e),
        };
    }
    match terminal_screen_local(&ctx.ctl, &ctx.dash, &agent).await {
        Ok(v) => ok(v),
        Err(e) => fail(e),
    }
}

async fn office_agent_screen(State(ctx): Ctx) -> Json<Value> {
    match terminal_screen_local(&ctx.ctl, &ctx.dash, OFFICE_AGENT_ID).await {
        Ok(v) => ok(v),
        Err(e) => fail(e),
    }
}

/// 다른 머신 캐릭터 id(`기기id:캐릭터id`)면 (원격 보기, 기기, 그 머신의 캐릭터 id).
pub(super) fn remote_of(ctx: &Dash, agent: &str) -> Option<(Arc<crate::link::RemoteView>, String, String)> {
    let remote = ctx.dash.link_remote()?;
    let (device, id) = remote.resolve(agent)?;
    Some((remote, device, id))
}

fn png_response(bytes: Vec<u8>, cacheable: bool) -> Response {
    let mut res = Response::new(Body::from(bytes));
    res.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("image/png"));
    if cacheable {
        // 주소에 초상 판(`v=`)이 실려 판이 바뀌면 주소도 바뀐다. 머신을 건너 다시 받지 않게 한다.
        res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("private, max-age=3600"));
    }
    res
}

async fn portrait(State(ctx): Ctx, Path(agent): Path<String>) -> Response {
    if let Some((remote, device, id)) = remote_of(&ctx, &agent) {
        return match remote.portrait(&device, &id).await {
            Some(png) => png_response(png.as_ref().clone(), true),
            None => StatusCode::NOT_FOUND.into_response(),
        };
    }
    let Ok(Some(encoded)) = ctx.ctl.portrait_store.load(&agent) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(encoded) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    png_response(bytes, false)
}

/// 올린 캐릭터 그림(PNG, 보기 등급): `sprite`(4N×N 커스텀 시트)·`minimi`(서브에이전트 미니미). 웹 타워가 앱과 같은 외형으로
/// 그리려고 받는다(시드 생성 캐릭터는 브라우저가 같은 생성 코드로 그린다). 다른 머신 캐릭터(`기기:캐릭터`)는 그 머신에 묻는다.
async fn sprite_png(State(ctx): Ctx, Path(agent): Path<String>) -> Response {
    character_png(&ctx, &agent, "sprite").await
}

async fn minimi_png(State(ctx): Ctx, Path(agent): Path<String>) -> Response {
    character_png(&ctx, &agent, "minimi").await
}

async fn character_png(ctx: &Dash, agent: &str, kind: &'static str) -> Response {
    if let Some((remote, device, id)) = remote_of(ctx, agent) {
        return match remote.image(&device, &id, kind).await {
            Ok(Some(png)) => png_response(png.as_ref().clone(), true),
            _ => StatusCode::NOT_FOUND.into_response(),
        };
    }
    let found = match kind {
        "sprite" => ctx.ctl.sprite_store.load(agent),
        _ => crate::persistence::png_store::PngStore::new(ctx.ctl.app_data_dir.join("minimis"), crate::persistence::png_store::MAX_MINIMI_BYTES)
            .load(agent),
    };
    let Ok(Some(encoded)) = found else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(encoded) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    // 주소에 그림 판(`v=`)이 실린다.
    png_response(bytes, true)
}

/// 대화 로그에 실린 이미지·영상·오디오·PDF. `<img>`/`<video>`/`<audio>`/`<iframe>`도 기기 쿠키로 인증된다.
async fn image(State(ctx): Ctx, headers: HeaderMap, Path((agent, id)): Path<(String, String)>) -> Response {
    let source = if let Some((remote, device, agent)) = remote_of(&ctx, &agent) {
        remote_image(&remote, &device, &agent, &id, "web")
            .await
            .map(|(media_type, bytes)| super::log::MediaSource::Memory { media_type, bytes: Arc::new(bytes) })
    } else {
        // 로그 수집기 잠금은 파일을 읽는 동안 잡혀 있을 수 있다 — 블로킹 스레드에서 기다린다.
        let dash = ctx.dash.clone();
        tokio::task::spawn_blocking(move || dash.logs.open_media(&agent, &id)).await.ok().flatten()
    };
    let Some(source) = source else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let range_hdr = headers.get(header::RANGE).and_then(|v| v.to_str().ok()).map(str::to_string);
    tokio::task::spawn_blocking(move || media_source_response(source, range_hdr.as_deref()))
        .await
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

fn media_csp(media_type: &str) -> HeaderValue {
    if media_type == "application/pdf" {
        // 내장 PDF 뷰어(iframe)가 동작하되 스크립트·외부 출처는 차단한다.
        HeaderValue::from_static("default-src 'none'; object-src 'self'; frame-ancestors 'self'")
    } else {
        HeaderValue::from_static("default-src 'none'; sandbox")
    }
}

fn apply_media_headers(res: &mut Response, media_type: &str) -> bool {
    let Ok(content_type) = HeaderValue::from_str(media_type) else {
        return false;
    };
    let h = res.headers_mut();
    h.insert(header::CONTENT_TYPE, content_type);
    h.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    h.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    h.insert(header::CONTENT_SECURITY_POLICY, media_csp(media_type));
    if media_type == "application/pdf" {
        h.insert(header::CONTENT_DISPOSITION, HeaderValue::from_static("inline"));
    }
    true
}

fn media_source_response(source: super::log::MediaSource, range_hdr: Option<&str>) -> Response {
    use super::files::{parse_http_range, read_file_slice, HttpRange};
    use std::io::Read as _;

    match source {
        super::log::MediaSource::Memory { media_type, bytes } => {
            let total = bytes.len() as u64;
            if let Some(range) = range_hdr.and_then(|h| parse_http_range(h, total)) {
                match range {
                    HttpRange::Unsatisfiable => {
                        let mut res = StatusCode::RANGE_NOT_SATISFIABLE.into_response();
                        if let Ok(v) = HeaderValue::from_str(&format!("bytes */{total}")) {
                            res.headers_mut().insert(header::CONTENT_RANGE, v);
                        }
                        return res;
                    }
                    HttpRange::Range(start, end) => {
                        let slice = bytes[start as usize..=end as usize].to_vec();
                        let len = slice.len();
                        let mut res = Response::new(Body::from(slice));
                        *res.status_mut() = StatusCode::PARTIAL_CONTENT;
                        if !apply_media_headers(&mut res, &media_type) {
                            return StatusCode::NOT_FOUND.into_response();
                        }
                        if let Ok(v) = HeaderValue::from_str(&format!("bytes {start}-{end}/{total}")) {
                            res.headers_mut().insert(header::CONTENT_RANGE, v);
                        }
                        if let Ok(v) = HeaderValue::from_str(&len.to_string()) {
                            res.headers_mut().insert(header::CONTENT_LENGTH, v);
                        }
                        return res;
                    }
                }
            }
            let mut res = Response::new(Body::from(bytes.as_ref().clone()));
            if !apply_media_headers(&mut res, &media_type) {
                return StatusCode::NOT_FOUND.into_response();
            }
            if let Ok(v) = HeaderValue::from_str(&total.to_string()) {
                res.headers_mut().insert(header::CONTENT_LENGTH, v);
            }
            res
        }
        super::log::MediaSource::File { media_type, mut file, size } => {
            if let Some(range) = range_hdr.and_then(|h| parse_http_range(h, size)) {
                match range {
                    HttpRange::Unsatisfiable => {
                        let mut res = StatusCode::RANGE_NOT_SATISFIABLE.into_response();
                        if let Ok(v) = HeaderValue::from_str(&format!("bytes */{size}")) {
                            res.headers_mut().insert(header::CONTENT_RANGE, v);
                        }
                        return res;
                    }
                    HttpRange::Range(start, end) => {
                        let Ok(slice) = read_file_slice(&mut file, start, end) else {
                            return StatusCode::INTERNAL_SERVER_ERROR.into_response();
                        };
                        let len = slice.len();
                        let actual_end = start + len.saturating_sub(1) as u64;
                        let mut res = Response::new(Body::from(slice));
                        *res.status_mut() = StatusCode::PARTIAL_CONTENT;
                        if !apply_media_headers(&mut res, &media_type) {
                            return StatusCode::NOT_FOUND.into_response();
                        }
                        if let Ok(v) = HeaderValue::from_str(&format!("bytes {start}-{actual_end}/{size}")) {
                            res.headers_mut().insert(header::CONTENT_RANGE, v);
                        }
                        if let Ok(v) = HeaderValue::from_str(&len.to_string()) {
                            res.headers_mut().insert(header::CONTENT_LENGTH, v);
                        }
                        return res;
                    }
                }
            }
            // Range 없이 전체 요청: 작은 파일은 바로 응답, 큰 파일은 64 KiB 청크 스트림.
            let body = if size <= super::files::MEDIA_RANGE_CHUNK {
                let mut buf = Vec::with_capacity(size as usize);
                if file.read_to_end(&mut buf).is_err() {
                    return StatusCode::INTERNAL_SERVER_ERROR.into_response();
                }
                Body::from(buf)
            } else {
                let stream = futures_util::stream::unfold(Some(file), |state| async move {
                    let mut f = state?;
                    let mut buf = vec![0u8; 64 * 1024];
                    match tokio::task::spawn_blocking(move || {
                        let n = f.read(&mut buf)?;
                        buf.truncate(n);
                        Ok::<_, std::io::Error>((f, buf))
                    })
                    .await
                    {
                        Ok(Ok((f, buf))) if !buf.is_empty() => Some((Ok::<_, std::io::Error>(buf), Some(f))),
                        Ok(Ok(_)) => None,
                        Ok(Err(e)) => Some((Err(e), None)),
                        Err(_) => None,
                    }
                });
                Body::from_stream(stream)
            };
            let mut res = Response::new(body);
            if !apply_media_headers(&mut res, &media_type) {
                return StatusCode::NOT_FOUND.into_response();
            }
            if let Ok(v) = HeaderValue::from_str(&size.to_string()) {
                res.headers_mut().insert(header::CONTENT_LENGTH, v);
            }
            res
        }
    }
}

async fn download_file(
    State(ctx): Ctx,
    Path((agent, epoch, seq, index)): Path<(String, u64, u64, usize)>,
) -> Response {
    let found = if let Some((remote, device, agent)) = remote_of(&ctx, &agent) {
        let ask = json!({ "agentId": agent, "epoch": epoch, "seq": seq, "index": index });
        remote.request(&device, "file", ask).await.ok().and_then(|a| {
            let name = a.get("name").and_then(Value::as_str).unwrap_or("").to_string();
            crate::link::remote::decode_blob(&a).map(|b| (name, b))
        })
    } else {
        let dash = ctx.dash.clone();
        tokio::task::spawn_blocking(move || dash.logs.file(&agent, epoch, seq, index)).await.ok().flatten()
    };
    let Some((_, bytes)) = found else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let mut res = Response::new(Body::from(bytes));
    let h = res.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/octet-stream"));
    h.insert(header::CONTENT_DISPOSITION, HeaderValue::from_static("attachment"));
    h.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    res
}

/// 다른 머신 대화 로그의 이미지(미디어 종류, 바이트).
pub(crate) async fn remote_image(
    remote: &crate::link::RemoteView,
    device: &str,
    agent: &str,
    id: &str,
    view: &str,
) -> Option<(String, Vec<u8>)> {
    let answer = remote.request(device, "image", json!({ "agentId": agent, "id": id, "view": view })).await.ok()?;
    let media_type = answer.get("mediaType").and_then(Value::as_str)?.to_string();
    let bytes = crate::link::remote::decode_blob(&answer)?;
    Some((media_type, bytes))
}

async fn usage(State(ctx): Ctx) -> Json<Value> {
    let openrouter = ctx.ctl.key_store.openrouter_key();
    let opencode = ctx.ctl.key_store.opencode_key();
    let keys = crate::usage::ApiKeyRequest {
        openrouter: openrouter.as_deref(),
        opencode: opencode.as_deref(),
        force: false,
    };
    let snapshot = crate::ipc::commands::load_usage_snapshot_body(
        &ctx.ctl.live_usage,
        keys,
        chrono::Utc::now().timestamp_millis(),
    )
    .await;
    ok(snapshot)
}

async fn models(Path(cli): Path<String>) -> Json<Value> {
    if parse_work_cli(&cli).is_none() {
        return fail("unknown-cli");
    }
    ok(crate::summarizer::list_cli_models(&cli).await)
}

async fn discussions(State(ctx): Ctx) -> Json<Value> {
    match crate::control::discussion::list_rows(&ctx.ctl) {
        Ok(rows) => ok(rows),
        Err(e) => fail(e),
    }
}

async fn discussion(State(ctx): Ctx, Path(id): Path<String>) -> Json<Value> {
    let mut status = match crate::control::discussion::current_status(&ctx.ctl, &id) {
        Ok(s) => s,
        Err(e) => return fail(e),
    };
    // 역할 이름(역할 목록은 앱이 `roles.json`에 둔다). 지워진 역할이면 이름 없이 둔다.
    let roles: HashMap<String, String> = crate::persistence::role_store::RoleStore::new(ctx.ctl.app_data_dir.clone())
        .load()
        .ok()
        .flatten()
        .map(|f| f.roles.into_iter().map(|r| (r.id, r.name)).collect())
        .unwrap_or_default();
    if let Some(list) = status.get_mut("participants").and_then(Value::as_array_mut) {
        for p in list {
            if let Some(name) = p.get("roleId").and_then(Value::as_str).and_then(|r| roles.get(r)).filter(|n| !n.trim().is_empty()) {
                p["roleName"] = json!(name.trim());
            }
        }
    }
    let mut names = agent_names(&ctx);
    let found = crate::control::discussion::find(&ctx.ctl, &id);
    if let Some(h) = found.as_ref().and_then(|d| d.human.as_ref()) {
        names.insert(crate::types::HUMAN_PARTICIPANT_ID.to_string(), h.name.clone());
    }
    let roots = found.as_ref().map(super::discussion_images::roots).unwrap_or_default();
    let transcript = found.map(|d| d.transcript).unwrap_or_default();
    let skip = transcript.len().saturating_sub(TRANSCRIPT_ITEMS);
    let rows: Vec<Value> = transcript
        .into_iter()
        .enumerate()
        .skip(skip)
        .map(|(index, u)| {
            let text = clip(&u.text, BODY_CHARS);
            let images = if roots.is_empty() {
                Vec::new()
            } else {
                super::discussion_images::list(&roots, &u.text)
            };
            json!({
                "index": index,
                "at": u.at,
                "round": u.round,
                "kind": u.kind,
                "agentId": u.agent_id,
                "name": u.agent_id.as_ref().and_then(|id| names.get(id)),
                "html": super::markdown::render(&text),
                "clipped": text.len() != u.text.len(),
                "images": images,
                "text": text,
            })
        })
        .collect();
    ok(json!({ "status": status, "transcript": rows }))
}

/// 토의 발언에 적힌 작업 폴더 미디어(`/discussions/:id/image/:index/:n`, 순번은 위 `images[].n`).
async fn discussion_image(State(ctx): Ctx, headers: HeaderMap, Path((id, index, n)): Path<(String, usize, usize)>) -> Response {
    let range_hdr = headers.get(header::RANGE).and_then(|v| v.to_str().ok()).map(str::to_string);
    let found = tokio::task::spawn_blocking(move || {
        let d = crate::control::discussion::find(&ctx.ctl, &id)?;
        let roots = super::discussion_images::roots(&d);
        let (media_type, file, size) = super::discussion_images::open_media(&roots, &d.transcript.get(index)?.text, n)?;
        Some(media_source_response(super::log::MediaSource::File { media_type, file, size }, range_hdr.as_deref()))
    })
    .await
    .ok()
    .flatten();
    found.unwrap_or_else(|| StatusCode::NOT_FOUND.into_response())
}

// ── 쓰기(간접 명령) ───────────────────────────────────────────────────

pub(super) fn activity(ctx: &Dash, op: &str, agent: Option<&str>, detail: Option<&str>) {
    // 명령이 터미널 상태(CLI 실행·종료)를 바꿨을 수 있다 — 다음 `/state`가 다시 보게 한다.
    ctx.dash.probes.clear();
    let name = agent.and_then(|id| profile(ctx, id)).map(|p| p.name);
    ctx.dash.activity(json!({ "op": op, "agentId": agent, "name": name, "detail": detail }));
}

/// 렌더러에 넘기고 답을 기다린다.
pub(super) async fn bridged(ctx: &Dash, payload: Value) -> Result<Value, String> {
    ctx.dash.bridge.send(payload).await
}

#[derive(Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AgentCommandBody {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cli: Option<String>,
    /// `message`: 보낼 글.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    /// `queue-cancel`: 뺄 대기열 메시지.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    /// `message`: 대기열을 건너뛰고 지금 넣는다 — 작업 중이면 도는 턴을 끊고 바로 보낸다.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub now: bool,
    /// 앱 화면에 웹 조작 알림을 띄우지 않는다(에이전트끼리 대화 `crate::peer` — 세션 안에만 남긴다).
    #[serde(skip)]
    pub quiet: bool,
    /// `message`: 터미널이 없는 캐릭터면 먼저 연다(에이전트끼리 대화가 세션 없는 상대에게 일을 맡길 때).
    #[serde(skip)]
    pub open: bool,
    /// `open`으로 열 때의 시작 폴더(대화가 지정한 저장소). 셸 프롬프트만 있는 터미널이 다른 폴더면 이 폴더로 바꿔 연다.
    #[serde(skip)]
    pub cwd: Option<String>,
    /// `open`과 함께: 터미널이 에이전트 CLI가 아닌 다른 일(돌고 있는 프로그램)을 하고 있으면 그것을 끝내고 새 터미널에서
    /// 띄운다. 사람이 확인한 뒤에만 켠다 — 없으면 `restart-required`로 거절한다.
    #[serde(skip)]
    pub restart: bool,
}

/// 원격 조작이 오래 걸릴 수 있는 것(CLI를 띄워 첫 프롬프트를 넣는 데 수십 초가 걸린다)까지 기다릴 시간.
pub(crate) const REMOTE_OP_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(90);

async fn agent_command(
    State(ctx): Ctx,
    Path((agent, op)): Path<(String, String)>,
    body: Option<Json<AgentCommandBody>>,
) -> Json<Value> {
    let body = body.map(|Json(b)| b).unwrap_or_default();
    // 다른 머신 캐릭터는 그 머신에 넘긴다(그 머신의 웹 상태판 조작과 같은 일을 한다).
    if let Some((remote, device, id)) = remote_of(&ctx, &agent) {
        let mut ask = serde_json::to_value(&body).unwrap_or_else(|_| json!({}));
        ask["agentId"] = json!(id);
        ask["op"] = json!(op);
        return match remote.request_with(&device, "op", ask, REMOTE_OP_TIMEOUT).await {
            Ok(v) => ok(v),
            Err(e) => fail(e),
        };
    }
    match run_agent_op(&ctx, &agent, &op, body).await {
        Ok(v) => ok(v),
        Err(e) => fail(e),
    }
}

/// 이 머신 캐릭터 하나에 웹 상태판 조작을 한다(`/api/agents/:agent/:op`, 호스트가 넘긴 원격 조작도 여기로 온다).
pub(crate) async fn agent_op(
    ctl: Arc<ControlContext>,
    dash: Arc<WebDashState>,
    agent: &str,
    op: &str,
    body: AgentCommandBody,
) -> Result<Value, String> {
    run_agent_op(&Dash { ctl, dash }, agent, op, body).await
}

async fn run_agent_op(ctx: &Dash, agent: &str, op: &str, body: AgentCommandBody) -> Result<Value, String> {
    let profile = profile(ctx, agent).ok_or("unknown-agent")?;
    let quiet = body.quiet;
    let activity = |ctx: &Dash, op: &str, agent: Option<&str>, detail: Option<&str>| {
        if !quiet {
            activity(ctx, op, agent, detail);
        }
    };
    match op {
        "message" => {
            let text = body.text.as_deref().unwrap_or("");
            if !body.open {
                if let Some(result) = launch_with_prompt(ctx, &profile, body.cli.as_deref(), text).await {
                    result?;
                    activity(ctx, "message", Some(agent), Some(&first_line(text)));
                    return Ok(json!({ "outcome": "launched" }));
                }
                return message(ctx, agent, text, body.now, quiet).await;
            }
            let launched = deliver_opening(ctx, &profile, &body, text, quiet).await?;
            if launched.get("outcome").and_then(Value::as_str) == Some("launched") {
                activity(ctx, "message", Some(agent), Some(&first_line(text)));
            }
            return Ok(launched);
        }
        // 세션을 띄우고 첫 프롬프트로 안내를 넣는다. 턴이 한 번 돌아야 훅이 상태(대기·작업 중)를 알린다.
        "start" => {
            ensure_open(ctx, &profile, None).await?;
            let text = body.text.as_deref().unwrap_or("");
            let target = ctx.ctl.work_send.inspect(&ctx.ctl.gate, &profile.id)?;
            if target.restart_required {
                return Ok(json!({ "outcome": "already-running" }));
            }
            let result = launch_with_prompt(ctx, &profile, body.cli.as_deref(), text).await.ok_or("not-running")?;
            result?;
            activity(ctx, "launch", Some(agent), body.cli.as_deref());
            return Ok(json!({ "outcome": "launched" }));
        }
        "queue-cancel" => return queue_cancel(ctx, agent, body.id.as_deref().unwrap_or("")).map(|()| Value::Null),
        _ => {}
    }
    match op {
        "interrupt" | "ctrl-c" => interrupt(ctx, agent, op)?,
        "launch" => launch(ctx, &profile, body.cli.as_deref()).await?,
        "restart" | "terminate" | "resume" => {
            bridged(ctx, json!({ "op": op, "agentId": agent })).await?;
        }
        _ => return Err("unknown-op".into()),
    }
    activity(ctx, op, Some(agent), body.cli.as_deref());
    Ok(Value::Null)
}

/// 터미널이 없는 캐릭터면 렌더러에 열게 하고(업무 보내기와 같은 세션 만들기) 셸이 뜰 때까지 기다린다.
/// 시작 명령이 CLI를 띄우는 캐릭터는 셸 프롬프트가 오지 않으므로 잠깐 기다린 뒤 그대로 넘긴다.
/// `cwd`(대화가 지정한 저장소)가 있으면 그 폴더에서 열고, 셸 프롬프트만 있는 터미널이 다른 폴더면 그 폴더로 바꿔 연다.
/// CLI가 돌고 있거나 사람이 입력 중인 터미널은 그대로 둔다(글은 도는 CLI에 들어간다).
/// 새 터미널을 열었으면 true(셸이 아직 프롬프트에 오지 않았을 수 있다).
async fn ensure_open(ctx: &Dash, profile: &AgentProfile, cwd: Option<&str>) -> Result<bool, String> {
    let target = ctx.ctl.work_send.inspect(&ctx.ctl.gate, &profile.id)?;
    let mut request = json!({ "op": "open-session", "agentId": profile.id });
    if let Some(cwd) = cwd {
        request["cwd"] = json!(cwd);
    }
    let replaced = target.session_id.clone();
    if let Some(session_id) = &replaced {
        let Some(want) = cwd else { return Ok(false) };
        let here = ctx.ctl.gate.sink().cwd_of(&profile.id);
        if target.restart_required || target.has_uncommitted || here.is_some_and(|h| std::path::Path::new(&h) == std::path::Path::new(want)) {
            return Ok(false);
        }
        request["replaceSessionId"] = json!(session_id);
    }
    bridged(ctx, request).await?;
    wait_new_session(ctx, profile, replaced).await.map(|()| true)
}

/// 에이전트끼리 대화가 맡긴 글을 넣는다(`message` + `open`). 터미널이 없으면 열고, 셸 프롬프트면 CLI를 띄워 첫 프롬프트로,
/// 에이전트 CLI가 돌고 있으면 그 CLI에(작업 중이면 대기열에) 넣는다. 막 연 터미널은 셸이나 시작 명령의 CLI가 뜰 때까지
/// 기다린다. 터미널이 다른 일(에이전트 CLI가 아닌 프로그램)을 하고 있으면 `restart`(사람이 확인함)일 때만 그것을 끝내고
/// 새 터미널에서 띄운다 — 아니면 `restart-required`. 사람이 쓰다 만 입력이 있으면 언제나 거절한다.
async fn deliver_opening(ctx: &Dash, profile: &AgentProfile, body: &AgentCommandBody, text: &str, quiet: bool) -> Result<Value, String> {
    use std::time::{Duration, Instant};
    // 원격 조작 제한(`REMOTE_OP_TIMEOUT` 90초) 안에 열기·재시작·띄우기가 다 들도록 나눈다.
    const SETTLE: Duration = Duration::from_secs(20);
    let start = Instant::now();
    let mut settle_until = ensure_open(ctx, profile, body.cwd.as_deref()).await?.then(|| start + Duration::from_secs(30));
    let mut restarted = false;
    loop {
        if let Some(result) = launch_with_prompt(ctx, profile, body.cli.as_deref(), text).await {
            result?;
            return Ok(json!({ "outcome": "launched" }));
        }
        match message(ctx, &profile.id, text, body.now, quiet).await {
            Err(e) if e == "chat-view-no-cli" || e == "not-running" => {}
            other => return other,
        }
        if settle_until.is_some_and(|t| Instant::now() < t) {
            tokio::time::sleep(Duration::from_millis(500)).await;
            continue;
        }
        let target = ctx.ctl.work_send.inspect(&ctx.ctl.gate, &profile.id)?;
        if target.has_uncommitted {
            return Err("human-input-pending".into());
        }
        if !body.restart || restarted {
            return Err("restart-required".into());
        }
        replace_session(ctx, profile, body.cwd.as_deref(), target.session_id).await?;
        restarted = true;
        settle_until = Some(Instant::now() + SETTLE);
    }
}

/// 다른 일을 하고 있는 터미널을 같은(또는 대화가 지정한) 폴더의 새 터미널로 바꾼다. 사람이 확인한 재시작에만 쓴다.
async fn replace_session(ctx: &Dash, profile: &AgentProfile, cwd: Option<&str>, old: Option<String>) -> Result<(), String> {
    let Some(old) = old else {
        return ensure_open(ctx, profile, cwd).await.map(|_| ());
    };
    let want = cwd.map(str::to_string).or_else(|| ctx.ctl.gate.sink().cwd_of(&profile.id)).ok_or("restart-required")?;
    bridged(ctx, json!({ "op": "open-session", "agentId": profile.id, "cwd": want, "replaceSessionId": old })).await?;
    wait_new_session(ctx, profile, Some(old)).await
}

/// 연 터미널이 뜰 때까지 기다린다(`replaced`가 아닌 세션이 생기고 셸 프롬프트에 오면, 늦어도 8초 뒤엔 넘긴다).
async fn wait_new_session(ctx: &Dash, profile: &AgentProfile, replaced: Option<String>) -> Result<(), String> {
    use std::time::{Duration, Instant};
    let start = Instant::now();
    loop {
        tokio::time::sleep(Duration::from_millis(300)).await;
        if let Ok(target) = ctx.ctl.work_send.inspect(&ctx.ctl.gate, &profile.id) {
            if target.session_id.is_some()
                && target.session_id != replaced
                && (!target.restart_required || start.elapsed() > Duration::from_secs(8))
            {
                return Ok(());
            }
        }
        if start.elapsed() > Duration::from_secs(25) {
            return Err("session-open-timeout".into());
        }
    }
}

/// 터미널의 CLI에 직접 쓴 글을 넣는다(업무 보내기와 달리 업무 보드에 남지 않는다). 입력 대기면 바로,
/// 작업 중이면 대기열에 쌓아 턴이 끝날 때 넣는다 — 앱의 대화 보기와 같은 대기열이다.
async fn message(ctx: &Dash, agent: &str, text: &str, now: bool, quiet: bool) -> Result<Value, String> {
    let office = is_office_agent_id(agent);
    let outcome = if now {
        ctx.ctl.chat_queue.send_now(&ctx.ctl, agent, text).await?
    } else {
        ctx.ctl.chat_queue.send(&ctx.ctl, agent, text).await?
    };
    let queued = outcome == crate::chat_queue::SendOutcome::Queued;
    let op = match (office, queued) {
        (true, true) => "office-agent-queued",
        (true, false) => "office-agent-follow-up",
        (false, true) => "message-queued",
        (false, false) => "message",
    };
    if !quiet {
        activity(ctx, op, (!office).then_some(agent), Some(&first_line(text)));
    }
    Ok(json!({ "outcome": outcome }))
}

fn queue_cancel(ctx: &Dash, agent: &str, id: &str) -> Result<(), String> {
    if ctx.ctl.chat_queue.cancel(agent, id) {
        Ok(())
    } else {
        Err("queue-gone".into())
    }
}

/// 진행 중인 작업 끊기. Esc는 Claude·Codex의 중단 키라 사람 입력 표시를 남기지
/// 않고 그대로 보낸다. Ctrl-C는 사람 입력 경로로 보내 미제출 입력 표시도 지운다.
pub(super) fn interrupt(ctx: &Dash, agent: &str, op: &str) -> Result<(), String> {
    if !ctx.ctl.manager.is_running(agent) {
        return Err("not-running".into());
    }
    if op == "interrupt" {
        ctx.ctl.gate.sink().write(agent, "\x1b");
        ctx.ctl.chat_queue.note_interrupt(agent);
    } else {
        ctx.ctl.gate.note_human(agent, "\x03");
    }
    Ok(())
}

/// 웹에서 띄울 CLI. 업무 보내기가 아는 CLI(`WorkCli`)는 그 실행 명령을 그대로 쓰고,
/// OpenCode는 앱 훅이 없어 맨 명령만 친다(작업 상태는 관찰하지 않는다).
enum LaunchCli {
    Work(WorkCli),
    Opencode,
}

fn launch_cli(name: &str) -> Option<LaunchCli> {
    Some(match name {
        "claude" => LaunchCli::Work(WorkCli::Claude),
        "codex" => LaunchCli::Work(WorkCli::Codex),
        "pi" => LaunchCli::Work(WorkCli::Pi),
        "kilo" => LaunchCli::Work(WorkCli::Kilo),
        "agy" => LaunchCli::Work(WorkCli::Agy),
        "opencode" => LaunchCli::Opencode,
        _ => return None,
    })
}

/// 셸 프롬프트에 있는 터미널에서 CLI를 띄운다. 프로필 기본 CLI가 같은
/// 종류면 그 모델·노력 설정을 따른다. CLI가 이미 돌고 있거나 쓰다 만 입력이 있으면 거절한다.
async fn launch(ctx: &Dash, profile: &AgentProfile, cli: Option<&str>) -> Result<(), String> {
    let cli = launch_cli(cli.unwrap_or("claude")).ok_or("unknown-cli")?;
    let target = ctx.ctl.work_send.inspect(&ctx.ctl.gate, &profile.id)?;
    let Some(session_id) = target.session_id else {
        return Err("not-running".into());
    };
    if target.has_uncommitted {
        return Err("human-input-pending".into());
    }
    if target.restart_required {
        return Err("not-at-shell-prompt".into());
    }
    let shell = ctx.ctl.gate.sink().shell_path_for(&profile.id).unwrap_or_default();
    let syntax = crate::work_send::cli_transition::LaunchShell::for_shell_path(&shell)
        .ok_or("shell-unsupported")?
        .syntax();
    let command = match cli {
        LaunchCli::Work(cli) => {
            let agent = profile
                .default_agent
                .clone()
                .filter(|a| a.cli == cli)
                .unwrap_or(WorkAgent { cli, model: None, effort: None });
            crate::work_send::validated_command(&agent, syntax)?
        }
        LaunchCli::Opencode => "opencode".to_string(),
    };
    use crate::session::inject::{InjectSource, SubmitOutcome};
    match ctx.ctl.gate.submit(&profile.id, &session_id, &command, InjectSource::WorkSend).await {
        SubmitOutcome::Submitted => Ok(()),
        SubmitOutcome::Deferred(_) => Err("busy".into()),
        SubmitOutcome::SessionChanged => Err("session-changed".into()),
        SubmitOutcome::NotRunning => Err("not-running".into()),
    }
}

/// 터미널이 셸 프롬프트에 있으면(CLI가 없음) 업무 보내기와 같은 길로 CLI를 띄우고 글을 첫 프롬프트로 넣는다.
/// 업무 보드에는 남기지 않는다. 셸 프롬프트가 아니면 None — 호출자가 돌고 있는 CLI에 넣는다.
async fn launch_with_prompt(ctx: &Dash, profile: &AgentProfile, cli: Option<&str>, text: &str) -> Option<Result<(), String>> {
    let target = ctx.ctl.work_send.inspect(&ctx.ctl.gate, &profile.id).ok()?;
    let session_id = target.session_id.filter(|_| !target.restart_required)?;
    if let Err(e) = crate::chat_queue::check_text(text) {
        return Some(Err(e));
    }
    let picked = cli.and_then(launch_cli).and_then(|c| match c {
        LaunchCli::Work(c) => Some(c),
        LaunchCli::Opencode => None,
    });
    let default = profile.default_agent.clone();
    let agent = match picked {
        Some(cli) => default.filter(|a| a.cli == cli).unwrap_or(WorkAgent { cli, model: None, effort: None }),
        None => default.unwrap_or(WorkAgent { cli: WorkCli::Claude, model: None, effort: None }),
    };
    let request = crate::types::WorkSendRequest {
        agent_id: profile.id.clone(),
        session_id,
        human_input_revision: target.human_input_revision,
        fresh_session: false,
        agent,
        title: String::new(),
        body: text.to_string(),
    };
    Some(ctx.ctl.work_send.send(&ctx.ctl.gate, ctx.ctl.app_data_dir.clone(), request).await.map(|_| ()))
}

// ── 일반 에이전트 ─────────────────────────────────────────────────────
// 캐릭터 없는 사무실 세션 한 칸. 세션이 없으면(또는 CLI가 끝나 셸만 남았으면) 렌더러에 넘겨 곁 탭으로
// 새로 열고, CLI가 턴을 마치고 입력을 기다리면 같은 세션에 지시를 잇는다. 작업 중·사람 대기면 거절한다.
// `restart`는 웹에서 "지금 세션이 끊긴다" 경고를 확인한 새 세션 요청이다.

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OfficeAgentSend {
    text: String,
    #[serde(default)]
    cwd: Option<String>,
    #[serde(default)]
    cli: Option<String>,
    #[serde(default)]
    restart: bool,
}

async fn office_agent_send(State(ctx): Ctx, Json(b): Json<OfficeAgentSend>) -> Json<Value> {
    if let Err(e) = crate::office_agent::check_prompt(&b.text) {
        return fail(e);
    }
    let cli = b.cli.as_deref().unwrap_or("claude");
    if cli != "claude" && cli != "codex" {
        return fail("unknown-cli");
    }
    if crate::office_agent::is_opening() {
        return fail("office-agent-busy");
    }
    let running = ctx.ctl.manager.is_running(OFFICE_AGENT_ID);
    if running && !b.restart {
        let probe = {
            let ctx = ctx.clone();
            tokio::task::spawn_blocking(move || super::snapshot::probe_shells(&ctx.ctl, &ctx.dash.probes, &[OFFICE_AGENT_ID.to_string()]))
                .await
                .unwrap_or_default()
                .remove(OFFICE_AGENT_ID)
                .unwrap_or_default()
        };
        if probe.cli.is_some() {
            // 입력 대기면 이어 넣고, 작업 중이면 대기열에 쌓는다.
            return match message(&ctx, OFFICE_AGENT_ID, &b.text, false, false).await {
                Ok(v) => ok(v),
                Err(e) => fail(e),
            };
        }
        if probe.at_prompt != Some(true) {
            return fail("office-agent-shell-busy");
        }
        // CLI가 끝나 셸만 남았다. 끊길 대화가 없으니 새 세션으로 연다.
    }
    let cwd = match b.cwd.as_deref().filter(|c| !c.is_empty()) {
        Some(c) if folders(&ctx).iter().any(|f| f == c) => Some(c.to_string()),
        Some(_) => return fail("office-agent-invalid-cwd"),
        None => None,
    };
    crate::office_agent::clear_last_error();
    let payload = json!({
        "op": "office-agent-open",
        "prompt": b.text,
        "cwd": cwd,
        "cli": cli,
        "restartConfirmed": running,
    });
    match bridged(&ctx, payload).await {
        Ok(v) => {
            activity(&ctx, "office-agent-send", None, Some(&first_line(&b.text)));
            ok(v)
        }
        Err(e) => fail(e),
    }
}

async fn office_agent_command(
    State(ctx): Ctx,
    Path(op): Path<String>,
    body: Option<Json<AgentCommandBody>>,
) -> Json<Value> {
    if op == "queue-cancel" {
        let id = body.and_then(|Json(b)| b.id).unwrap_or_default();
        return match queue_cancel(&ctx, OFFICE_AGENT_ID, &id) {
            Ok(()) => ok(Value::Null),
            Err(e) => fail(e),
        };
    }
    let result = match op.as_str() {
        "interrupt" | "ctrl-c" => interrupt(&ctx, OFFICE_AGENT_ID, &op),
        "terminate" if !ctx.ctl.manager.is_running(OFFICE_AGENT_ID) => Err("not-running".into()),
        "terminate" => bridged(&ctx, json!({ "op": "office-agent-close" })).await.map(|_| ()),
        _ => Err("unknown-op".into()),
    };
    match result {
        Ok(()) => {
            activity(&ctx, &format!("office-agent-{op}"), None, None);
            ok(Value::Null)
        }
        Err(e) => fail(e),
    }
}

pub(super) fn first_line(text: &str) -> String {
    clip(text.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or(""), 80)
}

pub(super) fn parse_work_cli(name: &str) -> Option<WorkCli> {
    Some(match name {
        "claude" => WorkCli::Claude,
        "codex" => WorkCli::Codex,
        "pi" => WorkCli::Pi,
        "kilo" => WorkCli::Kilo,
        "agy" => WorkCli::Agy,
        _ => return None,
    })
}

async fn start_discussion(State(ctx): Ctx, Path(id): Path<String>) -> Json<Value> {
    match bridged(&ctx, json!({ "op": "discuss-start", "discussionId": id })).await {
        Ok(v) => {
            activity(&ctx, "discuss-start", None, None);
            ok(v)
        }
        Err(e) => fail(e),
    }
}

#[derive(Deserialize)]
struct Answer {
    text: String,
}

async fn answer_discussion(State(ctx): Ctx, Path(id): Path<String>, Json(a): Json<Answer>) -> Json<Value> {
    if a.text.trim().is_empty() {
        return fail("empty");
    }
    if let Err(e) = check_limits(&a.text) {
        return fail(e);
    }
    match bridged(&ctx, json!({ "op": "discuss-answer", "discussionId": id, "text": a.text })).await {
        Ok(v) => {
            activity(&ctx, "discuss-answer", None, None);
            ok(v)
        }
        Err(e) => fail(e),
    }
}

/// 사람 토론자의 발언(그 사람 차례일 때만 받는다 — 판정은 앱 실행기가 한다).
async fn speak_discussion(State(ctx): Ctx, Path(id): Path<String>, Json(a): Json<Answer>) -> Json<Value> {
    if a.text.trim().is_empty() {
        return fail("empty");
    }
    if let Err(e) = check_limits(&a.text) {
        return fail(e);
    }
    match bridged(&ctx, json!({ "op": "discuss-speak", "discussionId": id, "text": a.text })).await {
        Ok(v) => {
            activity(&ctx, "discuss-speak", None, None);
            ok(v)
        }
        Err(e) => fail(e),
    }
}

/// 사람 토론자가 이번 차례를 넘긴다.
async fn pass_discussion(State(ctx): Ctx, Path(id): Path<String>) -> Json<Value> {
    match bridged(&ctx, json!({ "op": "discuss-pass", "discussionId": id })).await {
        Ok(v) => {
            activity(&ctx, "discuss-pass", None, None);
            ok(v)
        }
        Err(e) => fail(e),
    }
}

// ── 권한 요청·선택지 ─────────────────────────────────────────────────
// Claude `PermissionRequest` 훅이 붙들고 있는 요청에 답한다(`observer/permission.rs`).
// 터미널 대화상자도 함께 떠 있어 먼저 답한 쪽이 이긴다 — 이미 답한 요청이면 `ask-gone`.

#[derive(Deserialize, Serialize)]
pub(crate) struct AskAnswer {
    /// allow | always | deny | dismiss
    pub action: String,
    /// AskUserQuestion: 질문 → 답.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub answers: Option<HashMap<String, String>>,
    /// 거부 사유(에이전트에게 전한다).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    /// 누구의 요청인가(다른 머신 캐릭터면 그 머신에 넘긴다). 없으면 요청 id로 찾는다.
    #[serde(rename = "agentId", default, skip_serializing_if = "Option::is_none")]
    pub agent_id: Option<String>,
}

async fn answer_ask(State(ctx): Ctx, Path(id): Path<String>, Json(a): Json<AskAnswer>) -> Json<Value> {
    // 다른 머신의 요청이면 그 머신 훅 중계로 답한다. 캐릭터 id가 없으면 받아 둔 모습에서 요청 id로 찾는다.
    let remote = match a.agent_id.as_deref().and_then(|agent| remote_of(&ctx, agent)) {
        Some((remote, device, _)) => Some((remote, device)),
        None => ctx.dash.link_remote().and_then(|r| r.device_of_ask(&id).map(|d| (r, d))),
    };
    if let Some((remote, device)) = remote {
        let mut ask = serde_json::to_value(&a).unwrap_or_else(|_| json!({}));
        ask["askId"] = json!(id);
        if let Some(obj) = ask.as_object_mut() {
            obj.remove("agentId");
        }
        return match remote.request(&device, "ask", ask).await {
            Ok(_) => ok(json!({})),
            Err(e) => fail(e),
        };
    }
    match answer_ask_here(&ctx, &id, a) {
        Ok(()) => ok(json!({})),
        Err(e) => fail(e),
    }
}

/// 이 머신 훅 중계에 걸린 요청에 답한다(호스트가 넘긴 원격 답도 여기로 온다).
pub(crate) fn answer_ask_local(ctl: Arc<ControlContext>, dash: Arc<WebDashState>, id: &str, a: AskAnswer) -> Result<(), String> {
    answer_ask_here(&Dash { ctl, dash }, id, a)
}

fn answer_ask_here(ctx: &Dash, id: &str, a: AskAnswer) -> Result<(), String> {
    use crate::observer::permission::AskDecision;
    for text in a.answers.iter().flat_map(|m| m.values()).chain(a.message.iter()) {
        check_limits(text)?;
    }
    let relay = ctx.ctl.observer.permissions().clone();
    // 누구의 요청인가(앱 알림에 이름을 싣는다).
    let mut owner = None;
    for (sid, agent, _) in ctx.ctl.registry.snapshot() {
        if let Some(ask) = relay.list(&sid).into_iter().find(|x| x.id == id) {
            owner = Some((agent, ask.tool_name));
            break;
        }
    }
    let question = owner.as_ref().is_some_and(|(_, tool)| tool == "AskUserQuestion");
    let op = match a.action.as_str() {
        "allow" if question => "ask-answer",
        "allow" | "always" => "ask-allow",
        "deny" => "ask-deny",
        _ => "",
    };
    let decision = AskDecision::from_action(&a.action, a.answers, a.message)?;
    relay.answer(id, decision)?;
    if !op.is_empty() {
        let (agent, tool) = owner.map(|(a, t)| (Some(a), Some(t))).unwrap_or((None, None));
        let agent = agent.filter(|a| !is_office_agent_id(a));
        activity(ctx, op, agent.as_deref(), tool.as_deref());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::cli_of_command;

    #[test]
    fn tower_bundle_and_font_are_embedded() {
        // 빌드한 번들이든 `build.rs` 대체 파일이든 `window.AgentOfficeTower`를 정의한다(웹은 `missing`이면 목록 보기로 남는다).
        assert!(super::TOWER_JS.contains("AgentOfficeTower"));
        assert_eq!(&super::TOWER_FONT[..4], b"wOF2");
    }

    #[test]
    fn launch_cli_accepts_every_launchable_cli() {
        use super::{launch_cli, LaunchCli};
        use crate::types::WorkCli;
        for (name, cli) in [("claude", WorkCli::Claude), ("codex", WorkCli::Codex), ("pi", WorkCli::Pi), ("kilo", WorkCli::Kilo), ("agy", WorkCli::Agy)] {
            assert!(matches!(launch_cli(name), Some(LaunchCli::Work(c)) if c == cli), "{name}");
        }
        assert!(matches!(launch_cli("opencode"), Some(LaunchCli::Opencode)));
        assert!(launch_cli("bash").is_none());
        assert!(launch_cli("Claude").is_none());
    }

    #[test]
    fn page_carries_the_computer_name_from_the_start() {
        let html = super::render_page("Mac <&> Studio");
        assert!(html.contains("<title>Mac &lt;&amp;&gt; Studio · Agent Office</title>"), "{html}");
        assert!(html.contains(r#"<h1 id="title">Mac &lt;&amp;&gt; Studio</h1>"#), "{html}");
        assert_eq!(super::render_page("  "), super::PAGE);
    }

    #[test]
    fn agent_cli_is_recognized_from_the_foreground_command_line() {
        assert_eq!(cli_of_command("claude --model opus"), Some("claude"));
        assert_eq!(cli_of_command("/Users/me/.local/bin/claude"), Some("claude"));
        assert_eq!(cli_of_command("node /opt/homebrew/bin/codex -m gpt-5"), Some("codex"));
        assert_eq!(cli_of_command("/Users/me/.local/bin/agy --dangerously-skip-permissions"), Some("agy"));
        assert_eq!(cli_of_command("agyx"), None);
        assert_eq!(cli_of_command("pi      "), Some("pi"));
        assert_eq!(cli_of_command("pip install x"), None);
        assert_eq!(cli_of_command("/opt/codex/codex-aarch64-apple-darwin"), Some("codex"));
        assert_eq!(cli_of_command("C:\\tools\\Codex.exe"), Some("codex"));
        assert_eq!(cli_of_command("npm test"), None);
        assert_eq!(cli_of_command("vim claude.md"), None);
        assert_eq!(cli_of_command("node build.js claude"), None);
    }
}
