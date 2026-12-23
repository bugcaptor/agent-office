// src-tauri/src/webdash/mod.rs
//
// 웹 상태판. 앱이 도는 동안 tailnet·LAN에 작은 HTTP 서버를 띄워, 폰이나 다른
// PC 브라우저에서 캐릭터들의 상태와 에이전트 대화 로그를 본다.
//
// 터미널을 그대로 비추지 않는다(예전에 해 보니 폰에서 쓰기 나빴다). 대화는
// CLI 전사(JSONL)를 **읽기만** 하고, 손을 대는 일은 간접 명령으로만 한다:
// 터미널 재시작·종료·이어하기, 작업 중단, Claude/Codex 실행, 업무 만들기·보내기·
// 자동 진행, 토의 시작·답하기. CLI 안 입력 가운데 Claude의 권한 요청·선택지(AskUserQuestion)는
// 키 입력이 아니라 `PermissionRequest` 훅으로 답한다(`observer/permission.rs`, 앱이 도는 동안
// 늘 켜져 있다). 전사에 실린 이미지는 대화 로그에 보인다(설정 `images`로 끈다).
// 예외 하나: 일반 에이전트(캐릭터 없는 `office-agent` 곁 세션, `crate::office_agent`)에는 지시를 쓰고,
// CLI가 턴을 마치고 입력을 기다릴 때만 같은 세션에 다음 지시를 잇는다. 머리에는 컴퓨터 이름을 보인다.
//
// 보안: 설정에서 켜야 뜬다(기본 꺼짐). 고른 네트워크(tailnet/LAN)의 주소와
// 루프백에만 귀를 열고, tailnet 주소는 Tailscale 인증서로(`tls.rs`, 못 받으면 HTTP), LAN 주소는
// 앱이 만든 CA의 자체 서명 인증서로(`lan_tls.rs`) HTTPS를 쓴다. 루프백만 HTTP다.
// 접속 주소에 실린 토큰(`web-dash-token`, 0600)은 기기 등록 **초대**일 뿐이고, API는 앱에서 허용한 기기의
// HttpOnly 쿠키만 받는다(`access.rs`: 기기별 등급·기능별 허용·실패 차단). 요청마다 Host(DNS 리바인딩),
// 쓰기 요청의 Origin·전용 헤더(CSRF), tailnet 주소면 Tailscale 사용자(`tailnet_id.rs`)를 확인하고,
// 등록·거절·쓰기 요청은 접속 기록(`audit.rs`)에 남긴다. 초대를 새로 만들어도 등록된 기기는 그대로다.
//
// 명령 가운데 렌더러가 주인인 일(재시작·업무·토의)은 `web-dash-control`
// 이벤트로 렌더러에 넘기고 답을 기다린다(`ctl` 자동 진행 다리와 같은 방식).
// 앱 화면에는 명령마다 `web-dash-activity`로 짧은 알림을 띄운다.

pub mod access;
pub mod audit;
mod board;
pub(crate) mod discussion_images;
pub(crate) mod files;
pub(crate) mod lan_tls;
pub mod log;
mod markdown;
pub mod net;
mod routes;
mod files_routes;
mod memo_routes;
mod proposal_routes;
pub(crate) mod repo_routes;
mod script_routes;
mod shell_routes;
pub(crate) mod snapshot;
pub(crate) mod task_log;
mod work_progress;
mod wrapped;
mod tailnet_id;
pub(crate) mod tls;
pub(crate) use script_routes::answer as scripts_answer;
pub(crate) use shell_routes::answer as shell_answer;
pub(crate) use board::{list as board_list, run as board_run, BoardOp, BOARD_OPS};
pub(crate) use routes::{agent_op, answer_ask_local, foreground_cli, remote_image, terminal_screen_local, AgentCommandBody, AskAnswer, REMOTE_OP_TIMEOUT};

use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tokio::sync::oneshot;

use crate::control::autorun::AutoRunBridge;
use crate::control::ControlContext;
use crate::httpapi::set_owner_only;

pub use access::{Level as WebDashLevel, WebDashDevice, WebDashFeatures, WebDashPairRequest};
pub use audit::AuditEntry as WebDashAuditEntry;
pub use net::WebDashBind;

pub const CONFIG_FILE: &str = "web-dash.json";
pub const TOKEN_FILE: &str = "web-dash-token";
pub const DEFAULT_PORT: u16 = 7788;
/// 이만큼 요청이 없던 브라우저는 접속 수에서 뺀다(페이지는 몇 초마다 묻는다).
const CLIENT_TTL: Duration = Duration::from_secs(30);
/// 인터페이스 주소가 바뀌었는지(Tailscale 켜짐·DHCP) 다시 보는 간격.
const WATCH_INTERVAL: Duration = Duration::from_secs(15);
/// tailnet 인증서를 다시 받는 간격. Tailscale은 만료가 가까울 때만 새로 발급한다.
const TLS_REFRESH: Duration = Duration::from_secs(12 * 3600);
/// 인증서를 못 받았을 때 다시 해 보기 전 간격.
const TLS_RETRY: Duration = Duration::from_secs(600);
/// 방금 닫은 리스너가 포트를 놓기를 기다리며 다시 열어 보는 횟수.
const BIND_ATTEMPTS: u32 = 10;

fn default_port() -> u16 {
    DEFAULT_PORT
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebDashConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub bind: WebDashBind,
    #[serde(default = "default_port")]
    pub port: u16,
    /// 대화 로그에 전사 속 이미지를 보이는가(기본 켜짐).
    #[serde(default = "default_true")]
    pub images: bool,
    /// 웹에서 쓸 수 있게 둘 기능(셸·파일·권한 답). 이 칸이 없던 설정은 모두 켜진 것으로 읽는다.
    #[serde(default)]
    pub features: WebDashFeatures,
    /// tailnet 주소로는 이 앱 사용자와 같은 Tailscale 계정의 기기만 들인다(기본 켜짐).
    #[serde(default = "default_true")]
    pub tailnet_owner_only: bool,
}

fn default_true() -> bool {
    true
}

impl Default for WebDashConfig {
    /// 새로 설치한 앱의 설정.
    fn default() -> Self {
        Self {
            enabled: false,
            bind: WebDashBind::default(),
            port: DEFAULT_PORT,
            images: true,
            features: WebDashFeatures::fresh(),
            tailnet_owner_only: true,
        }
    }
}

/// 설정 화면이 보는 상태.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebDashStatus {
    pub config: WebDashConfig,
    pub running: bool,
    /// 기기 등록 초대 주소(초대 토큰 포함). 루프백 주소는 맨 뒤에 둔다.
    pub urls: Vec<String>,
    /// 골라 둔 네트워크의 주소를 못 찾았거나 포트를 못 열었을 때의 이유 코드.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    /// 최근 30초 안에 요청한 브라우저 주소 수.
    pub clients: usize,
    /// tailnet 주소를 HTTPS로 열지 못하고 HTTP로 연 이유 코드.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub https_error: Option<String>,
    /// LAN 주소를 자체 서명 HTTPS로 열었다면 그 CA 인증서의 SHA-256 지문.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lan_fingerprint: Option<String>,
    /// 등록된 기기(최근 접속 순).
    pub devices: Vec<WebDashDevice>,
    /// 앱의 허용을 기다리는 등록 요청.
    pub pending: Vec<WebDashPairRequest>,
}

/// 렌더러에 알리는 일. 테스트는 기록만 한다.
pub trait WebDashEvents: Send + Sync {
    /// 상태(접속 수·주소)가 바뀌었다.
    fn status(&self, status: &WebDashStatus);
    /// 웹에서 명령이 들어왔다(앱 화면 알림용).
    fn activity(&self, activity: &serde_json::Value);
}

/// 렌더러 창(`main`)으로 보내는 실제 구현.
pub struct TauriDashEvents(pub tauri::AppHandle);

impl WebDashEvents for TauriDashEvents {
    fn status(&self, status: &WebDashStatus) {
        use tauri::Emitter;
        let _ = self.0.emit_to("main", "web-dash-status", status);
    }
    fn activity(&self, activity: &serde_json::Value) {
        use tauri::Emitter;
        let _ = self.0.emit_to("main", "web-dash-activity", activity);
    }
}

struct Installed {
    addrs: Vec<Ipv4Addr>,
    port: u16,
    /// tailnet 주소를 HTTPS로 열었다면 그 인증서 이름.
    tls_domain: Option<String>,
    /// LAN 주소를 자체 서명 HTTPS로 열었는가.
    lan_tls: bool,
    shutdowns: Vec<oneshot::Sender<()>>,
}

/// 쓰고 있는 LAN 자체 서명 인증서.
struct LanLive {
    cert: Arc<tls::SwapCert>,
    ips: Vec<Ipv4Addr>,
    ca_pem: String,
    fingerprint: String,
    checked: Instant,
}

/// 쓰고 있는 tailnet 인증서.
struct TlsLive {
    domain: String,
    cert: Arc<tls::SwapCert>,
    checked: Instant,
}

pub struct WebDashState {
    data_dir: PathBuf,
    config: Mutex<WebDashConfig>,
    token: RwLock<Option<String>>,
    installed: Mutex<Option<Installed>>,
    error: Mutex<Option<String>>,
    tls: Mutex<Option<TlsLive>>,
    /// 마지막으로 인증서를 못 받은 이유와 그때.
    tls_error: Mutex<Option<(String, Instant)>>,
    lan: Mutex<Option<LanLive>>,
    start_gate: tokio::sync::Mutex<()>,
    clients: Mutex<HashMap<IpAddr, Instant>>,
    last_status: Mutex<Option<WebDashStatus>>,
    /// 렌더러가 밀어 준 캐릭터별 라벨(작업 라벨은 렌더러에만 있다).
    labels: RwLock<HashMap<String, serde_json::Value>>,
    /// 렌더러가 밀어 준 이 머신 풍경(🎨, 렌더러 localStorage가 정본). `/api/state`의 `scene`과 연동 호스트에 올리는 저장소
    /// 보고(`link::work::repo_report`)에 싣는다. 렌더러가 올리기 전이면 None(받는 쪽은 사무실로 그린다).
    scene: RwLock<Option<String>>,
    pub logs: log::LogCache,
    /// 앱 터미널 탭의 "대화 보기"가 쓰는 같은 수집기. 웹의 이미지 끄기와 무관하게 늘 이미지를 싣는다.
    pub app_logs: log::LogCache,
    pub bridge: Arc<AutoRunBridge>,
    events: Arc<dyn WebDashEvents>,
    /// 머신 연동 호스트(`crate::link`). 걸려 있으면 `/link/pair`·`/link/ws`를 같은 서버에서 받는다.
    link: std::sync::OnceLock<Arc<crate::link::LinkHost>>,
    /// 호스트가 받은 다른 머신들의 캐릭터(`link::remote`). `/api/state`에 함께 싣는다.
    remote: std::sync::OnceLock<Arc<crate::link::RemoteView>>,
    /// 터미널 포그라운드 조회 캐시(웹 라우트와 연동 클라이언트가 함께 쓴다).
    pub(crate) probes: snapshot::ProbeCache,
    /// 작업 폴더별 저장소 조회 캐시(캐릭터 `repo`, 저장소별 묶기).
    pub(crate) repos: snapshot::RepoCache,
    /// 등록된 기기·등록 요청.
    pub(crate) access: access::Access,
    /// 잘못된 초대·기기 토큰을 거듭 내민 주소.
    pub(crate) failures: access::Failures,
    pub(crate) audit: audit::Audit,
    pub(crate) tailnet: Arc<tailnet_id::TailnetIdentity>,
    /// 같은 경고(차단·tailnet 거절)를 주소마다 너무 자주 알리지 않게 마지막으로 알린 때.
    alerted: Mutex<HashMap<(IpAddr, &'static str), Instant>>,
}

/// 풍경 id 모양(`@shared/scenes` — 소문자·숫자·`-`, 32자 안). 어떤 풍경이 있는지는 렌더러가 정한다: 모르는 id(새 버전 머신의 새
/// 풍경)도 그대로 넘기고, 그리는 쪽이 사무실로 바꾼다.
pub fn valid_scene(scene: &str) -> bool {
    !scene.is_empty() && scene.len() <= 32 && scene.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// 같은 주소의 같은 경고를 다시 알리기 전 간격.
const ALERT_EVERY: Duration = Duration::from_secs(10 * 60);

impl WebDashState {
    pub fn new(
        data_dir: PathBuf,
        sources: log::SourceFactory,
        bridge: Arc<AutoRunBridge>,
        events: Arc<dyn WebDashEvents>,
    ) -> Self {
        let config = std::fs::read(data_dir.join(CONFIG_FILE))
            .ok()
            .and_then(|b| serde_json::from_slice::<WebDashConfig>(&b).ok())
            .unwrap_or_default();
        let token = std::fs::read_to_string(data_dir.join(TOKEN_FILE))
            .ok()
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty());
        let logs = log::LogCache::new(sources.clone(), true);
        logs.set_show_images(config.images);
        let app_logs = log::LogCache::new(sources, false);
        let access = access::Access::load(&data_dir);
        let audit = audit::Audit::new(&data_dir);
        Self {
            data_dir,
            config: Mutex::new(config),
            token: RwLock::new(token),
            installed: Mutex::new(None),
            error: Mutex::new(None),
            tls: Mutex::new(None),
            tls_error: Mutex::new(None),
            lan: Mutex::new(None),
            start_gate: tokio::sync::Mutex::new(()),
            clients: Mutex::new(HashMap::new()),
            last_status: Mutex::new(None),
            labels: RwLock::new(HashMap::new()),
            scene: RwLock::new(None),
            logs,
            app_logs,
            bridge,
            events,
            link: std::sync::OnceLock::new(),
            remote: std::sync::OnceLock::new(),
            probes: snapshot::ProbeCache::default(),
            repos: snapshot::RepoCache::default(),
            access,
            failures: access::Failures::default(),
            audit,
            tailnet: Arc::new(tailnet_id::TailnetIdentity::default()),
            alerted: Mutex::new(HashMap::new()),
        }
    }

    /// 머신 연동 호스트를 건다(앱 시작 때 한 번, 서버를 띄우기 전에).
    pub fn set_link_host(&self, host: Arc<crate::link::LinkHost>) {
        let _ = self.link.set(host);
    }

    pub fn link_host(&self) -> Option<Arc<crate::link::LinkHost>> {
        self.link.get().cloned()
    }

    /// 다른 머신 캐릭터 보기를 건다(앱 시작 때 한 번).
    pub fn set_link_remote(&self, remote: Arc<crate::link::RemoteView>) {
        let _ = self.remote.set(remote);
    }

    pub fn link_remote(&self) -> Option<Arc<crate::link::RemoteView>> {
        self.remote.get().cloned()
    }

    /// LAN 자체 서명 HTTPS의 CA 지문(열지 않았으면 None). 연동 페어링이 클라이언트가 본 지문과 맞춰 본다.
    pub fn lan_fingerprint(&self) -> Option<String> {
        self.lan.lock().unwrap().as_ref().map(|l| l.fingerprint.clone())
    }

    pub fn config(&self) -> WebDashConfig {
        self.config.lock().unwrap().clone()
    }

    pub fn token(&self) -> Option<String> {
        self.token.read().unwrap().clone()
    }

    /// 토큰이 없으면 만든다(켤 때 부른다).
    fn ensure_token(&self) -> Result<String, String> {
        if let Some(t) = self.token() {
            return Ok(t);
        }
        self.rotate_token()
    }

    /// 새 초대 토큰을 발급한다. 옛 초대 주소와 그것으로 들어온 등록 요청은 쓸 수 없게 되고, 등록된 기기는 그대로다.
    pub fn rotate_token(&self) -> Result<String, String> {
        std::fs::create_dir_all(&self.data_dir).map_err(|e| e.to_string())?;
        let token = format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple());
        let path = self.data_dir.join(TOKEN_FILE);
        std::fs::write(&path, &token).map_err(|e| e.to_string())?;
        set_owner_only(&path);
        *self.token.write().unwrap() = Some(token.clone());
        self.access.clear_pending();
        self.audit.record("invite-rotate", None, None, None);
        self.publish_status();
        Ok(token)
    }

    /// 내민 초대 토큰이 지금 초대인가.
    pub fn invite_matches(&self, presented: &str) -> bool {
        match self.token() {
            Some(t) => crate::httpapi::ct_eq(presented.as_bytes(), t.as_bytes()),
            None => false,
        }
    }

    /// 요청의 Host가 이 서버가 귀를 연 이름인가(DNS 리바인딩 막기). 포트까지 맞아야 한다.
    pub fn host_allowed(&self, host: &str) -> bool {
        let installed = self.installed.lock().unwrap();
        let Some(i) = installed.as_ref() else { return false };
        // IPv4·이름만 연다(IPv6 주소에는 귀를 열지 않는다).
        let (name, port) = match host.rsplit_once(':') {
            Some((n, p)) => (n, p.parse::<u16>().ok()),
            None => (host, None),
        };
        if port != Some(i.port) {
            return false;
        }
        let name = name.trim_end_matches('.').to_ascii_lowercase();
        name == "localhost"
            || i.addrs.iter().any(|ip| ip.to_string() == name)
            || i.tls_domain.as_deref().is_some_and(|d| d.eq_ignore_ascii_case(&name))
    }

    /// 보안 일을 기록하고, `alert`면 앱 화면에도 알린다. 같은 주소의 같은 경고는 `ALERT_EVERY`에 한 번만 알린다.
    pub(crate) fn security_event(&self, kind: &'static str, device: Option<&str>, ip: Option<IpAddr>, detail: Option<&str>, alert: bool) {
        if let Some(ip) = ip.filter(|_| matches!(kind, "blocked" | "tailnet-forbidden" | "tailnet-unknown")) {
            let mut alerted = self.alerted.lock().unwrap();
            alerted.retain(|_, at| at.elapsed() < ALERT_EVERY);
            if alerted.insert((ip, kind), Instant::now()).is_some() {
                return;
            }
        }
        self.audit.record(kind, device, ip, detail);
        if alert {
            let ip_text = ip.map(|i| i.to_string());
            self.activity(serde_json::json!({ "op": format!("web-{kind}"), "name": device, "detail": ip_text }));
        }
    }

    /// 등록 요청을 허용한다.
    pub fn approve_pair(&self, request_id: &str, level: access::Level) -> Result<WebDashDevice, String> {
        let device = self.access.approve(request_id, level).map_err(str::to_string)?;
        self.audit.record("pair-approve", Some(&device.name), device.last_ip.as_deref().and_then(|i| i.parse().ok()), Some(level.as_str()));
        self.publish_status();
        Ok(device)
    }

    pub fn deny_pair(&self, request_id: &str) -> Result<(), String> {
        let req = self.access.deny(request_id).ok_or("pair-gone")?;
        self.audit.record("pair-deny", Some(&req.name), req.ip.parse().ok(), None);
        self.publish_status();
        Ok(())
    }

    pub fn set_device_level(&self, device_id: &str, level: access::Level) -> Result<(), String> {
        if !self.access.set_level(device_id, level) {
            return Err("device-gone".into());
        }
        let name = self.access.devices().into_iter().find(|d| d.id == device_id).map(|d| d.name);
        self.audit.record("level", name.as_deref(), None, Some(level.as_str()));
        self.publish_status();
        Ok(())
    }

    pub fn rename_device(&self, device_id: &str, name: &str) -> Result<(), String> {
        if !self.access.rename(device_id, name) {
            return Err("device-gone".into());
        }
        self.publish_status();
        Ok(())
    }

    pub fn revoke_device(&self, device_id: &str) -> Result<(), String> {
        let name = self.access.revoke(device_id).ok_or("device-gone")?;
        self.audit.record("revoke", Some(&name), None, None);
        self.clients.lock().unwrap().clear();
        self.publish_status();
        Ok(())
    }

    /// 모든 기기를 해제한다(비상). 초대도 새로 만들어 옛 초대 주소를 못 쓰게 한다.
    pub fn revoke_all_devices(&self) -> Result<usize, String> {
        let n = self.access.revoke_all();
        self.audit.record("revoke-all", None, None, Some(&n.to_string()));
        self.clients.lock().unwrap().clear();
        self.rotate_token()?;
        Ok(n)
    }

    pub fn note_client(&self, ip: IpAddr) {
        let fresh = self.clients.lock().unwrap().insert(ip, Instant::now()).is_none();
        if fresh {
            self.publish_status();
        }
    }

    fn client_count(&self) -> usize {
        let mut clients = self.clients.lock().unwrap();
        clients.retain(|_, seen| seen.elapsed() < CLIENT_TTL);
        clients.len()
    }

    pub fn set_labels(&self, labels: HashMap<String, serde_json::Value>) {
        *self.labels.write().unwrap() = labels;
    }

    /// 이 머신 풍경을 바꾼다(모양이 이상한 값은 버린다).
    pub fn set_scene(&self, scene: &str) {
        if valid_scene(scene) {
            *self.scene.write().unwrap() = Some(scene.to_string());
        }
    }

    /// 이 머신 풍경(렌더러가 올리기 전이면 None).
    pub fn scene(&self) -> Option<String> {
        self.scene.read().unwrap().clone()
    }

    pub fn label(&self, agent_id: &str) -> Option<serde_json::Value> {
        self.labels.read().unwrap().get(agent_id).cloned()
    }

    pub fn status(&self) -> WebDashStatus {
        let config = self.config();
        let (running, mut addrs, port, tls_domain, lan_tls) = match self.installed.lock().unwrap().as_ref() {
            Some(i) => (true, i.addrs.clone(), i.port, i.tls_domain.clone(), i.lan_tls),
            None => (false, Vec::new(), config.port, None, false),
        };
        // tailnet, LAN, 루프백 차례(루프백은 이 머신에서만 쓰므로 맨 뒤).
        addrs.sort_by_key(|ip| (!net::is_tailnet(*ip), ip.is_loopback()));
        let token = self.token().unwrap_or_default();
        let urls = addrs
            .iter()
            .map(|ip| match tls_domain.as_deref().filter(|_| net::is_tailnet(*ip)) {
                Some(domain) => format!("https://{domain}:{port}/#t={token}"),
                None if lan_tls && net::is_lan(*ip) => format!("https://{ip}:{port}/#t={token}"),
                None => format!("http://{ip}:{port}/#t={token}"),
            })
            .collect();
        let lan_fingerprint = lan_tls.then(|| self.lan.lock().unwrap().as_ref().map(|l| l.fingerprint.clone())).flatten();
        let plain_tailnet = tls_domain.is_none() && addrs.iter().any(|ip| net::is_tailnet(*ip));
        let https_error = plain_tailnet
            .then(|| self.tls_error.lock().unwrap().as_ref().map(|(e, _)| e.clone()))
            .flatten();
        WebDashStatus {
            config,
            running,
            urls,
            error: self.error.lock().unwrap().clone(),
            clients: self.client_count(),
            https_error,
            lan_fingerprint,
            devices: self.access.devices(),
            pending: self.access.pending(),
        }
    }

    /// 바뀐 경우에만 렌더러에 알린다.
    fn publish_status(&self) {
        let status = self.status();
        let mut last = self.last_status.lock().unwrap();
        if last.as_ref() != Some(&status) {
            *last = Some(status.clone());
            drop(last);
            self.events.status(&status);
        }
    }

    pub fn activity(&self, activity: serde_json::Value) {
        self.events.activity(&activity);
    }

    /// 설정을 저장하고 서버를 그에 맞춘다.
    pub async fn configure(&self, config: WebDashConfig, ctx: Arc<ControlContext>, me: Arc<WebDashState>) -> Result<WebDashStatus, String> {
        if config.port < 1024 {
            return Err("web-dash-port-invalid".into());
        }
        std::fs::create_dir_all(&self.data_dir).map_err(|e| e.to_string())?;
        let bytes = serde_json::to_vec_pretty(&config).map_err(|e| e.to_string())?;
        std::fs::write(self.data_dir.join(CONFIG_FILE), bytes).map_err(|e| e.to_string())?;
        self.logs.set_show_images(config.images);
        *self.config.lock().unwrap() = config;
        self.reconcile(ctx, me).await;
        Ok(self.status())
    }

    /// 설정·인터페이스 주소에 맞게 서버를 띄우거나 내리거나 다시 붙인다(멱등).
    pub async fn reconcile(&self, ctx: Arc<ControlContext>, me: Arc<WebDashState>) {
        let _gate = self.start_gate.lock().await;
        let config = self.config();
        if !config.enabled {
            self.stop();
            *self.error.lock().unwrap() = None;
            self.publish_status();
            return;
        }
        if let Err(e) = self.ensure_token() {
            *self.error.lock().unwrap() = Some(format!("web-dash-token-failed: {e}"));
            self.publish_status();
            return;
        }
        let wanted = net::bind_addrs(config.bind, &net::local_ip_addrs());
        let tls = if wanted.iter().any(|ip| net::is_tailnet(*ip)) { self.ensure_tls().await } else { None };
        let tls_domain = tls.as_ref().map(|(d, _)| d.clone());
        let lan_ips: Vec<Ipv4Addr> = wanted.iter().copied().filter(|ip| net::is_lan(*ip)).collect();
        let lan = if lan_ips.is_empty() { None } else { self.ensure_lan_tls(lan_ips).await };
        let same = self.installed.lock().unwrap().as_ref().is_some_and(|i| {
            i.port == config.port && i.addrs == wanted && i.tls_domain == tls_domain && i.lan_tls == lan.is_some()
        });
        if same {
            self.publish_status();
            return;
        }
        self.stop();
        let mut bound = Vec::new();
        let mut shutdowns = Vec::new();
        let mut failed = None;
        let app = routes::app(ctx.clone(), me.clone());
        for ip in &wanted {
            let tls = if net::is_tailnet(*ip) {
                tls.clone()
            } else if net::is_lan(*ip) {
                lan.clone().map(|cert| (ip.to_string(), cert))
            } else {
                None
            };
            match bind_with_retry(*ip, config.port, app.clone(), tls).await {
                Ok(shutdown) => {
                    bound.push(*ip);
                    shutdowns.push(shutdown);
                }
                Err(e) => {
                    eprintln!("web-dash: bind {ip}:{} failed: {e}", config.port);
                    failed.get_or_insert_with(|| format!("web-dash-bind-failed: {ip}:{} {e}", config.port));
                }
            }
        }
        let network_missing = bound.iter().all(|ip| ip.is_loopback());
        *self.error.lock().unwrap() = failed.or_else(|| network_missing.then(|| "web-dash-no-network".to_string()));
        if !bound.is_empty() {
            // 실제로 HTTPS로 연 tailnet 주소가 있을 때만 이름을 적는다.
            let tls_domain = tls_domain.filter(|_| bound.iter().any(|ip| net::is_tailnet(*ip)));
            let lan_tls = lan.is_some() && bound.iter().any(|ip| net::is_lan(*ip));
            *self.installed.lock().unwrap() = Some(Installed { addrs: bound, port: config.port, tls_domain, lan_tls, shutdowns });
        }
        self.publish_status();
    }

    /// LAN 자체 서명 인증서를 준비한다. IP가 바뀌었거나 오래됐으면 다시 준비해 바꿔 끼운다(리스너는 그대로).
    /// 못 만들면 LAN은 HTTP로 연다.
    async fn ensure_lan_tls(&self, ips: Vec<Ipv4Addr>) -> Option<Arc<tls::SwapCert>> {
        {
            let live = self.lan.lock().unwrap();
            if let Some(l) = live.as_ref().filter(|l| l.ips == ips && l.checked.elapsed() < TLS_REFRESH) {
                return Some(l.cert.clone());
            }
        }
        let (dir, wanted) = (self.data_dir.clone(), ips.clone());
        let prepared = tokio::task::spawn_blocking(move || lan_tls::prepare(&dir, &wanted))
            .await
            .unwrap_or_else(|e| Err(e.to_string()));
        let mut live = self.lan.lock().unwrap();
        match prepared {
            Ok(p) => match live.as_mut() {
                Some(l) => {
                    l.cert.set(p.key);
                    (l.ips, l.ca_pem, l.fingerprint, l.checked) = (ips, p.ca_pem, p.fingerprint, Instant::now());
                }
                None => {
                    *live = Some(LanLive {
                        cert: Arc::new(tls::SwapCert::new(p.key)),
                        ips,
                        ca_pem: p.ca_pem,
                        fingerprint: p.fingerprint,
                        checked: Instant::now(),
                    });
                }
            },
            Err(e) => {
                eprintln!("web-dash: LAN cert failed: {e}");
                *live = None;
            }
        }
        live.as_ref().map(|l| l.cert.clone())
    }

    /// LAN CA 인증서(PEM). 기기에 설치하면 경고 없이 열린다. 공개 정보라 토큰 없이 내준다.
    pub fn lan_ca_pem(&self) -> Option<String> {
        self.lan.lock().unwrap().as_ref().map(|l| l.ca_pem.clone())
    }

    /// tailnet 인증서를 준비한다. 받아 둔 것이 오래됐으면 다시 받아 바꿔 끼운다(리스너는 그대로).
    /// 못 받으면 `TLS_RETRY`가 지나기 전에는 다시 해 보지 않는다.
    async fn ensure_tls(&self) -> Option<(String, Arc<tls::SwapCert>)> {
        let current = |live: &Option<TlsLive>| live.as_ref().map(|l| (l.domain.clone(), l.cert.clone()));
        {
            let live = self.tls.lock().unwrap();
            let fresh = live.as_ref().is_some_and(|l| l.checked.elapsed() < TLS_REFRESH);
            let failed_recently = self.tls_error.lock().unwrap().as_ref().is_some_and(|(_, at)| at.elapsed() < TLS_RETRY);
            if fresh || failed_recently {
                return current(&live);
            }
        }
        let dir = self.data_dir.clone();
        let fetched = tokio::task::spawn_blocking(move || tls::fetch(&dir))
            .await
            .unwrap_or_else(|e| Err(e.to_string()));
        let mut live = self.tls.lock().unwrap();
        match fetched {
            Ok(f) => {
                *self.tls_error.lock().unwrap() = None;
                match live.as_mut() {
                    Some(l) if l.domain == f.domain => {
                        l.cert.set(f.key);
                        l.checked = Instant::now();
                    }
                    _ => {
                        *live = Some(TlsLive { domain: f.domain, cert: Arc::new(tls::SwapCert::new(f.key)), checked: Instant::now() });
                    }
                }
            }
            Err(e) => {
                // 갖고 있던 인증서는 계속 쓴다(만료까지 몇 주 남아 있다).
                eprintln!("web-dash: tailnet cert failed: {e}");
                let code = match e.as_str() {
                    "tailscale-missing" | "https-not-enabled" => format!("web-dash-{e}"),
                    _ => format!("web-dash-https-failed: {e}"),
                };
                *self.tls_error.lock().unwrap() = Some((code, Instant::now()));
            }
        }
        current(&live)
    }

    pub fn stop(&self) {
        // 내린 리스너가 포트를 놓기 전에 다시 열 수 있으므로 여는 쪽(`bind_with_retry`)이 잠깐 기다려 준다.
        if let Some(installed) = self.installed.lock().unwrap().take() {
            for s in installed.shutdowns {
                let _ = s.send(());
            }
            // 업그레이드된 연동 WebSocket은 리스너와 따로 돈다.
            if let Some(link) = self.link_host() {
                link.disconnect_all();
            }
        }
    }

    /// 주소 변화와 접속 수를 주기적으로 본다. 앱 수명 동안 한 번 띄운다.
    pub fn spawn_watch(me: Arc<WebDashState>, ctx: Arc<ControlContext>) {
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::time::sleep(WATCH_INTERVAL).await;
                if me.config().enabled {
                    me.reconcile(ctx.clone(), me.clone()).await;
                } else {
                    me.publish_status();
                }
            }
        });
    }
}

/// 리스너를 연다. 방금 내린 같은 주소의 리스너가 포트를 놓을 때까지 잠깐 다시 해 본다.
async fn bind_with_retry(
    ip: Ipv4Addr,
    port: u16,
    app: axum::Router,
    tls: Option<(String, Arc<tls::SwapCert>)>,
) -> std::io::Result<oneshot::Sender<()>> {
    let mut attempt = 0;
    loop {
        let result = match tls.clone() {
            Some((domain, cert)) => tls::serve(ip, port, app.clone(), domain, cert).await,
            None => routes::serve(ip, port, app.clone()).await,
        };
        match result {
            Err(e) if e.kind() == std::io::ErrorKind::AddrInUse && attempt + 1 < BIND_ATTEMPTS => {
                attempt += 1;
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
            other => return other,
        }
    }
}

/// 이 컴퓨터의 이름. 웹 머리에 보여 어느 기기의 앱인지 가린다. macOS는 공유 설정의 컴퓨터 이름,
/// Windows는 `COMPUTERNAME`, 그 밖은 호스트 이름이다. 처음 한 번만 읽는다(블로킹).
pub fn computer_name() -> String {
    static NAME: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    NAME.get_or_init(|| read_computer_name().unwrap_or_default()).clone()
}

fn read_computer_name() -> Option<String> {
    let run = |program: &str, args: &[&str]| -> Option<String> {
        let out = std::process::Command::new(program).args(args).output().ok()?;
        out.status.success().then(|| String::from_utf8_lossy(&out.stdout).trim().to_string()).filter(|s| !s.is_empty())
    };
    #[cfg(target_os = "macos")]
    if let Some(name) = run("/usr/sbin/scutil", &["--get", "ComputerName"]) {
        return Some(name);
    }
    #[cfg(windows)]
    if let Some(name) = std::env::var("COMPUTERNAME").ok().filter(|s| !s.trim().is_empty()) {
        return Some(name.trim().to_string());
    }
    #[cfg(target_os = "linux")]
    if let Some(name) = std::fs::read_to_string("/etc/hostname").ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        return Some(name);
    }
    run("hostname", &[])
}

#[cfg(test)]
pub(crate) mod fake {
    use super::*;

    #[derive(Default)]
    pub struct RecordingDashEvents {
        pub statuses: Mutex<Vec<WebDashStatus>>,
        pub activities: Mutex<Vec<serde_json::Value>>,
    }

    impl WebDashEvents for RecordingDashEvents {
        fn status(&self, status: &WebDashStatus) {
            self.statuses.lock().unwrap().push(status.clone());
        }
        fn activity(&self, activity: &serde_json::Value) {
            self.activities.lock().unwrap().push(activity.clone());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn state(dir: &std::path::Path) -> WebDashState {
        WebDashState::new(
            dir.to_path_buf(),
            Arc::new(Vec::new),
            Arc::new(AutoRunBridge::new(|_| Ok(()))),
            Arc::new(fake::RecordingDashEvents::default()),
        )
    }

    #[test]
    fn invite_rotation_invalidates_previous_invite_and_pending_but_keeps_devices() {
        let dir = std::env::temp_dir().join(format!("webdash-{}", uuid::Uuid::new_v4()));
        let s = state(&dir);
        assert!(!s.invite_matches("x"));
        let first = s.rotate_token().unwrap();
        assert!(s.invite_matches(&first));
        let ip: IpAddr = "192.168.1.5".parse().unwrap();
        let (req, _) = s.access.request_pair("kept", ip, None).unwrap();
        s.approve_pair(&req.id, access::Level::View).unwrap();
        s.access.request_pair("waiting", ip, None).unwrap();
        let second = s.rotate_token().unwrap();
        assert!(!s.invite_matches(&first));
        assert!(s.invite_matches(&second));
        assert!(s.status().pending.is_empty());
        assert_eq!(s.status().devices.len(), 1);
        // 다시 띄워도 같은 초대와 기기를 읽는다.
        let again = state(&dir);
        assert!(again.invite_matches(&second));
        assert_eq!(again.status().devices[0].name, "kept");
        // 모두 해제하면 기기도 초대도 바뀐다.
        assert_eq!(again.revoke_all_devices().unwrap(), 1);
        assert!(again.status().devices.is_empty());
        assert!(!again.invite_matches(&second));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn config_defaults_when_missing_or_partial() {
        let c: WebDashConfig = serde_json::from_str(r#"{"enabled":true}"#).unwrap();
        // 업데이트 전 설정 파일: 기능은 하던 대로 모두 켜 둔다. 새 설치는 셸·파일이 꺼져 있다.
        assert_eq!(
            c,
            WebDashConfig {
                enabled: true,
                bind: WebDashBind::Tailnet,
                port: DEFAULT_PORT,
                images: true,
                features: WebDashFeatures { shell: true, files: true, asks: true },
                tailnet_owner_only: true,
            }
        );
        assert_eq!(WebDashConfig::default().features, WebDashFeatures::fresh());
        let c: WebDashConfig = serde_json::from_str(r#"{"bind":"both","port":9000}"#).unwrap();
        assert_eq!(c.bind, WebDashBind::Both);
        assert!(!c.enabled);
        let c: WebDashConfig = serde_json::from_str(r#"{"images":false}"#).unwrap();
        assert!(!c.images);
    }
}
