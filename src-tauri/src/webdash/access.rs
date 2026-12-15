// src-tauri/src/webdash/access.rs
//
// 웹 상태판 접근 제어. 공유 토큰 하나로 무엇이든 하던 것을 기기 단위로 나눈다.
//
// - 기기 등록: 접속 주소의 토큰(`web-dash-token`)은 이제 **초대**일 뿐이다. 초대를 든 브라우저가 등록을
//   요청하면 앱에 확인 코드와 함께 뜨고, 앱에서 등급을 골라 허용해야 그 기기만의 토큰이 나온다.
//   브라우저는 기기 토큰을 HttpOnly 쿠키로만 들고 있어 페이지 스크립트(XSS)가 읽어 갈 수 없다.
// - 기기 목록은 `web-dash-devices.json`(0600, 토큰은 SHA-256만). 30일 동안 안 쓴 기기는 만료된다.
// - 등급: 보기(읽기만) < 조작(멈추기·재시작·보드 정리) < 전체(지시·실행·권한 답·파일·셸).
//   에이전트에게 글을 넣는 일은 결국 명령 실행이므로 모두 전체 등급이다.
// - 기능별 웹 허용(셸·파일·권한 답)은 등급과 따로 설정에서 끈다(`WebDashFeatures`).
// - 잘못된 초대·기기 토큰을 거듭 내민 주소는 잠시 막는다(`Failures`).
use std::collections::HashMap;
use std::net::IpAddr;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use axum::http::Method;
use serde::{Deserialize, Serialize};

use crate::httpapi::{ct_eq, set_owner_only};
use crate::link::protocol::{new_token, sha256_hex};
use crate::types::now_ms;

pub const DEVICES_FILE: &str = "web-dash-devices.json";
/// 등록 요청이 앱의 답을 기다리는 시간. 허용된 뒤 브라우저가 받아 가기까지도 같은 시간을 준다.
pub const PAIR_TTL: Duration = Duration::from_secs(5 * 60);
/// 한꺼번에 기다릴 수 있는 등록 요청 수(앱 화면이 요청으로 덮이지 않게).
const MAX_PENDING: usize = 5;
/// 이만큼 안 쓴 기기는 만료된다(다시 등록해야 한다).
pub const DEVICE_IDLE_MS: u64 = 30 * 24 * 3600 * 1000;
/// 마지막 접속 시각을 저장·알리는 최소 간격.
const SEEN_SAVE_MS: u64 = 60 * 1000;
/// 이 시간 안에 이만큼 틀리면 그 주소를 `BLOCK_FOR` 동안 막는다.
const FAIL_WINDOW: Duration = Duration::from_secs(10 * 60);
const FAIL_LIMIT: u32 = 10;
pub const BLOCK_FOR: Duration = Duration::from_secs(15 * 60);
const NAME_CHARS: usize = 60;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Level {
    View,
    Control,
    Full,
}

impl Level {
    pub fn as_str(self) -> &'static str {
        match self {
            Level::View => "view",
            Level::Control => "control",
            Level::Full => "full",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Feature {
    Shell,
    Files,
    Asks,
}

/// 웹에서 쓸 수 있게 둘 기능. 등급과 따로 앱 설정에서 끈다.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebDashFeatures {
    /// 머신 셸(셸 도우미)에서 명령 제안 받기·실행.
    #[serde(default = "yes")]
    pub shell: bool,
    /// 파일 탐색·올리기·보내기·받기.
    #[serde(default = "yes")]
    pub files: bool,
    /// 권한 요청·질문에 답하기.
    #[serde(default = "yes")]
    pub asks: bool,
}

fn yes() -> bool {
    true
}

impl Default for WebDashFeatures {
    /// 설정 파일에 이 칸이 없던 앱(업데이트 전부터 쓰던 사람)은 하던 대로 모두 켜 둔다.
    /// 새로 설치한 앱의 기본값은 `WebDashFeatures::fresh`다.
    fn default() -> Self {
        Self { shell: true, files: true, asks: true }
    }
}

impl WebDashFeatures {
    /// 새로 설치한 앱의 기본값: 위험이 큰 셸·파일은 꺼 두고, 자리를 비운 사이 답하는 권한 요청은 켜 둔다.
    pub fn fresh() -> Self {
        Self { shell: false, files: false, asks: true }
    }

    pub fn allows(&self, feature: Feature) -> bool {
        match feature {
            Feature::Shell => self.shell,
            Feature::Files => self.files,
            Feature::Asks => self.asks,
        }
    }
}

/// 요청 하나에 필요한 것.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Need {
    pub level: Level,
    pub feature: Option<Feature>,
}

/// `/api` 아래 경로(앞의 `/api`는 있어도 없어도 된다)와 메서드 → 필요한 등급·기능.
/// 모르는 쓰기는 전체 등급으로 본다(새 라우트를 더할 때 빠뜨려도 넓게 열리지 않게).
pub fn need(method: &Method, path: &str) -> Need {
    let path = path.strip_prefix("/api").unwrap_or(path);
    let seg: Vec<&str> = path.trim_matches('/').split('/').collect();
    let first = seg.first().copied().unwrap_or("");
    let reading = method == Method::GET || method == Method::HEAD;
    let feature = match first {
        // 머신 셸: 보기는 아무나, 조작(열기·제안·실행·끊기·닫기)은 셸 기능을 켠 때만.
        "shell" if !reading => Some(Feature::Shell),
        "files" => Some(Feature::Files),
        "asks" => Some(Feature::Asks),
        _ => None,
    };
    let level = if reading {
        // 파일 탐색과 보낸 파일 받기는 머신의 아무 파일이나 읽을 수 있다.
        // 터미널 화면 스냅샷은 재시작 경고 판단용이므로 조작 등급 이상에만 연다.
        match seg.as_slice() {
            ["files", "browse"] | ["files", "t", ..] => Level::Full,
            ["agents", _, "screen"] | ["office-agent", "screen"] => Level::Control,
            _ => Level::View,
        }
    } else {
        match seg.as_slice() {
            ["agents", _, op] if matches!(*op, "interrupt" | "ctrl-c" | "restart" | "terminate" | "resume" | "queue-cancel") => {
                Level::Control
            }
            ["office-agent", op] if matches!(*op, "interrupt" | "ctrl-c" | "terminate" | "queue-cancel") => Level::Control,
            // 머신 셸 끊기·닫기는 글을 넣지 않는다. 열기·제안·실행은 전체 등급.
            ["shell", op] if matches!(*op, "ctrl-c" | "close") => Level::Control,
            ["tasks", _, op] if matches!(*op, "done" | "delete" | "reorder") => Level::Control,
            // 저장소 스크립트는 사람이 앱에서 켠 것만 돈다(웹에서 내용을 넣을 수 없다).
            // 실패 설명(LLM)도 같다. 캐릭터에게 맡기기(`handoff`)는 글을 넣는 일이라 전체 등급.
            ["scripts", _, op] if matches!(*op, "run" | "stop" | "explain") => Level::Control,
            // 저장소 탭의 저장소 스크립트도 같다. 저장소로 시작(`repos/:id/start`)은 글을 넣으므로 전체 등급.
            ["repos", _, "scripts", op] if matches!(*op, "run" | "stop" | "explain") => Level::Control,
            // 타워 간판 끌기로 층 순서 바꾸기(글을 넣지 않는다).
            ["repos", "order"] => Level::Control,
            // 캐릭터 설정 제안 적용·거절: 기본은 조작 등급. 작업 설정 필드(startupCommand·shell, 예전 cwd)를
            // 적용할 때만 핸들러에서 `proposal_apply_level`로 전체 등급을 추가로 요구한다.
            ["proposals", _, op] if matches!(*op, "apply" | "reject") => Level::Control,
            // 사람 토론자의 차례 넘기기(글을 넣지 않는다). 발언(`speak`)은 사회자 답처럼 전체 등급.
            ["discussions", _, "pass"] => Level::Control,
            _ => Level::Full,
        }
    };
    Need { level, feature }
}

/// 캐릭터 제안 적용 시 선택된 필드 키 목록에 따라 필요한 등급.
/// 작업 설정 필드(`startupCommand`·`shell`)가 하나라도 선택되면 전체 등급(`Full`), 나머지는 조작 등급(`Control`).
/// `cwd`는 더 캐릭터 필드가 아니지만 예전 제안에 남아 있을 수 있어 같은 등급으로 막는다.
pub fn proposal_apply_level(selected_fields: &[String]) -> Level {
    if selected_fields
        .iter()
        .any(|f| f == "cwd" || crate::character_proposal::WORK_SETTING_FIELDS.contains(&f.as_str()))
    {
        Level::Full
    } else {
        Level::Control
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DeviceRecord {
    id: String,
    name: String,
    level: Level,
    token_sha256: String,
    created_at: u64,
    last_seen_at: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    last_ip: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    tailnet_user: Option<String>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct DevicesFile {
    #[serde(default)]
    devices: Vec<DeviceRecord>,
}

/// 설정 화면이 보는 기기 하나. TS `WebDashDevice` 미러.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebDashDevice {
    pub id: String,
    pub name: String,
    pub level: Level,
    pub created_at: u64,
    pub last_seen_at: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_ip: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tailnet_user: Option<String>,
}

/// 앱의 답을 기다리는 등록 요청. TS `WebDashPairRequest` 미러.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebDashPairRequest {
    pub id: String,
    pub name: String,
    pub ip: String,
    /// 브라우저와 앱에 같이 보이는 네 자리 확인 코드.
    pub code: String,
    pub created_at: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tailnet_user: Option<String>,
}

enum PendingState {
    Waiting,
    Approved { token: String },
    Denied,
}

struct Pending {
    view: WebDashPairRequest,
    secret_sha256: String,
    since: Instant,
    state: PendingState,
}

/// 브라우저가 등록 요청을 물었을 때의 답.
#[derive(Debug, PartialEq, Eq)]
pub enum PairPoll {
    Waiting { code: String },
    /// 허용됐다. 기기 토큰은 이 한 번만 내준다.
    Approved { token: String, level: Level },
    Denied,
    Gone,
}

/// 인증된 기기(요청 확장으로 핸들러에 넘긴다).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WebDevice {
    pub id: String,
    pub name: String,
    pub level: Level,
}

#[derive(Debug, PartialEq, Eq)]
pub enum AuthFail {
    Unknown,
    Expired,
}

/// 인증 결과의 부수 정보.
#[derive(Debug, PartialEq, Eq)]
pub struct Seen {
    pub device: WebDevice,
    /// 처음 보는 주소에서 왔다면 예전 주소.
    pub moved_from: Option<String>,
    /// 목록(마지막 접속 시각 등)이 바뀌어 설정 화면에 알릴 만하다.
    pub changed: bool,
}

pub struct Access {
    path: PathBuf,
    devices: Mutex<Vec<DeviceRecord>>,
    pending: Mutex<Vec<Pending>>,
}

impl Access {
    pub fn load(data_dir: &std::path::Path) -> Self {
        let path = data_dir.join(DEVICES_FILE);
        let devices = std::fs::read(&path)
            .ok()
            .and_then(|b| serde_json::from_slice::<DevicesFile>(&b).ok())
            .map(|f| f.devices)
            .unwrap_or_default();
        Self { path, devices: Mutex::new(devices), pending: Mutex::new(Vec::new()) }
    }

    fn save(&self, devices: &[DeviceRecord]) {
        if let Some(dir) = self.path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let file = DevicesFile { devices: devices.to_vec() };
        if let Ok(bytes) = serde_json::to_vec_pretty(&file) {
            let tmp = self.path.with_extension("json.tmp");
            if std::fs::write(&tmp, bytes).is_ok() {
                set_owner_only(&tmp);
                let _ = std::fs::rename(&tmp, &self.path);
            }
        }
    }

    pub fn devices(&self) -> Vec<WebDashDevice> {
        let mut out: Vec<WebDashDevice> = self
            .devices
            .lock()
            .unwrap()
            .iter()
            .map(|d| WebDashDevice {
                id: d.id.clone(),
                name: d.name.clone(),
                level: d.level,
                created_at: d.created_at,
                last_seen_at: d.last_seen_at,
                last_ip: d.last_ip.clone(),
                tailnet_user: d.tailnet_user.clone(),
            })
            .collect();
        out.sort_by(|a, b| b.last_seen_at.cmp(&a.last_seen_at));
        out
    }

    /// 기다리는 등록 요청(오래된 것은 버린다).
    pub fn pending(&self) -> Vec<WebDashPairRequest> {
        let mut pending = self.pending.lock().unwrap();
        prune(&mut pending);
        pending.iter().filter(|p| matches!(p.state, PendingState::Waiting)).map(|p| p.view.clone()).collect()
    }

    /// 등록을 요청한다. 같은 주소가 다시 요청하면 앞의 요청을 바꾼다. (요청, 브라우저가 물을 때 쓸 비밀)
    pub fn request_pair(&self, name: &str, ip: IpAddr, tailnet_user: Option<String>) -> Result<(WebDashPairRequest, String), &'static str> {
        let mut pending = self.pending.lock().unwrap();
        prune(&mut pending);
        let ip_text = ip.to_string();
        pending.retain(|p| !(p.view.ip == ip_text && matches!(p.state, PendingState::Waiting)));
        if pending.iter().filter(|p| matches!(p.state, PendingState::Waiting)).count() >= MAX_PENDING {
            return Err("pair-busy");
        }
        let secret = new_token();
        let view = WebDashPairRequest {
            id: format!("p-{}", &uuid::Uuid::new_v4().simple().to_string()[..8]),
            name: clean_name(name),
            ip: ip_text,
            code: confirm_code(),
            created_at: now_ms(),
            tailnet_user,
        };
        pending.push(Pending { view: view.clone(), secret_sha256: sha256_hex(&secret), since: Instant::now(), state: PendingState::Waiting });
        Ok((view, secret))
    }

    /// 브라우저가 자기 요청이 어떻게 됐는지 묻는다. 허용됐으면 기기 토큰을 한 번만 내주고 요청을 지운다.
    pub fn poll_pair(&self, secret: &str) -> PairPoll {
        let mut pending = self.pending.lock().unwrap();
        prune(&mut pending);
        let hash = sha256_hex(secret);
        let Some(i) = pending.iter().position(|p| ct_eq(p.secret_sha256.as_bytes(), hash.as_bytes())) else {
            return PairPoll::Gone;
        };
        match &pending[i].state {
            PendingState::Waiting => PairPoll::Waiting { code: pending[i].view.code.clone() },
            PendingState::Denied => {
                pending.remove(i);
                PairPoll::Denied
            }
            PendingState::Approved { .. } => {
                let p = pending.remove(i);
                let PendingState::Approved { token } = p.state else { unreachable!() };
                let level = self.device_by_token(&token).map(|d| d.level).unwrap_or(Level::View);
                PairPoll::Approved { token, level }
            }
        }
    }

    /// 앱에서 허용한다. 새 기기를 만들고, 브라우저가 다음에 물을 때 토큰을 받아 간다.
    pub fn approve(&self, request_id: &str, level: Level) -> Result<WebDashDevice, &'static str> {
        let mut pending = self.pending.lock().unwrap();
        prune(&mut pending);
        let p = pending
            .iter_mut()
            .find(|p| p.view.id == request_id && matches!(p.state, PendingState::Waiting))
            .ok_or("pair-gone")?;
        let token = new_token();
        let now = now_ms();
        let record = DeviceRecord {
            id: format!("w-{}", &uuid::Uuid::new_v4().simple().to_string()[..8]),
            name: p.view.name.clone(),
            level,
            token_sha256: sha256_hex(&token),
            created_at: now,
            last_seen_at: now,
            last_ip: Some(p.view.ip.clone()),
            tailnet_user: p.view.tailnet_user.clone(),
        };
        p.state = PendingState::Approved { token };
        // 허용 뒤에도 브라우저가 받아 갈 시간을 새로 준다.
        p.since = Instant::now();
        drop(pending);
        let mut devices = self.devices.lock().unwrap();
        devices.push(record.clone());
        self.save(&devices);
        Ok(WebDashDevice {
            id: record.id,
            name: record.name,
            level: record.level,
            created_at: record.created_at,
            last_seen_at: record.last_seen_at,
            last_ip: record.last_ip,
            tailnet_user: record.tailnet_user,
        })
    }

    pub fn deny(&self, request_id: &str) -> Option<WebDashPairRequest> {
        let mut pending = self.pending.lock().unwrap();
        let p = pending.iter_mut().find(|p| p.view.id == request_id && matches!(p.state, PendingState::Waiting))?;
        p.state = PendingState::Denied;
        Some(p.view.clone())
    }

    /// 초대 토큰을 바꾸면 그 초대로 들어온 요청도 버린다.
    pub fn clear_pending(&self) {
        self.pending.lock().unwrap().clear();
    }

    fn device_by_token(&self, token: &str) -> Option<DeviceRecord> {
        let hash = sha256_hex(token);
        self.devices.lock().unwrap().iter().find(|d| ct_eq(d.token_sha256.as_bytes(), hash.as_bytes())).cloned()
    }

    /// 기기 토큰으로 인증한다. 오래 안 쓴 기기는 지우고 만료로 답한다.
    pub fn authenticate(&self, token: &str, ip: IpAddr) -> Result<Seen, AuthFail> {
        self.authenticate_at(token, ip, now_ms())
    }

    fn authenticate_at(&self, token: &str, ip: IpAddr, now: u64) -> Result<Seen, AuthFail> {
        let hash = sha256_hex(token);
        let mut devices = self.devices.lock().unwrap();
        let i = devices
            .iter()
            .position(|d| ct_eq(d.token_sha256.as_bytes(), hash.as_bytes()))
            .ok_or(AuthFail::Unknown)?;
        if now.saturating_sub(devices[i].last_seen_at) > DEVICE_IDLE_MS {
            devices.remove(i);
            self.save(&devices);
            return Err(AuthFail::Expired);
        }
        let d = &mut devices[i];
        let ip_text = ip.to_string();
        let moved_from = match &d.last_ip {
            Some(old) if *old != ip_text => Some(old.clone()),
            _ => None,
        };
        let stale = now.saturating_sub(d.last_seen_at) >= SEEN_SAVE_MS;
        let changed = moved_from.is_some() || stale;
        if changed {
            d.last_seen_at = now;
            d.last_ip = Some(ip_text);
        }
        let device = WebDevice { id: d.id.clone(), name: d.name.clone(), level: d.level };
        if changed {
            self.save(&devices);
        }
        Ok(Seen { device, moved_from, changed })
    }

    pub fn set_level(&self, device_id: &str, level: Level) -> bool {
        let mut devices = self.devices.lock().unwrap();
        let Some(d) = devices.iter_mut().find(|d| d.id == device_id) else { return false };
        d.level = level;
        self.save(&devices);
        true
    }

    pub fn rename(&self, device_id: &str, name: &str) -> bool {
        let name = clean_name(name);
        if name.is_empty() {
            return false;
        }
        let mut devices = self.devices.lock().unwrap();
        let Some(d) = devices.iter_mut().find(|d| d.id == device_id) else { return false };
        d.name = name;
        self.save(&devices);
        true
    }

    /// 기기를 해제한다. 지운 기기 이름.
    pub fn revoke(&self, device_id: &str) -> Option<String> {
        let mut devices = self.devices.lock().unwrap();
        let i = devices.iter().position(|d| d.id == device_id)?;
        let removed = devices.remove(i);
        self.save(&devices);
        Some(removed.name)
    }

    /// 모든 기기를 해제한다. 지운 수.
    pub fn revoke_all(&self) -> usize {
        let mut devices = self.devices.lock().unwrap();
        let n = devices.len();
        devices.clear();
        self.save(&devices);
        drop(devices);
        self.clear_pending();
        n
    }
}

fn prune(pending: &mut Vec<Pending>) {
    pending.retain(|p| p.since.elapsed() < PAIR_TTL);
}

/// 기기 이름: 제어 문자를 빼고 길이를 자른다.
fn clean_name(name: &str) -> String {
    let cleaned: String = name.chars().filter(|c| !c.is_control()).take(NAME_CHARS).collect();
    let cleaned = cleaned.trim().to_string();
    if cleaned.is_empty() {
        "browser".into()
    } else {
        cleaned
    }
}

fn confirm_code() -> String {
    let n = u32::from_le_bytes(uuid::Uuid::new_v4().as_bytes()[..4].try_into().unwrap());
    format!("{:04}", n % 10_000)
}

/// 주소별 실패 횟수. 잘못된 초대·기기 토큰을 거듭 내민 주소를 잠시 막는다.
#[derive(Default)]
pub struct Failures {
    by_ip: Mutex<HashMap<IpAddr, FailState>>,
}

struct FailState {
    count: u32,
    since: Instant,
    blocked_until: Option<Instant>,
}

impl Failures {
    pub fn blocked(&self, ip: IpAddr) -> bool {
        let mut map = self.by_ip.lock().unwrap();
        match map.get(&ip).and_then(|s| s.blocked_until) {
            Some(until) if Instant::now() < until => true,
            Some(_) => {
                map.remove(&ip);
                false
            }
            None => false,
        }
    }

    /// 실패를 센다. 이번에 막히게 됐으면 true.
    pub fn fail(&self, ip: IpAddr) -> bool {
        let mut map = self.by_ip.lock().unwrap();
        let now = Instant::now();
        map.retain(|_, s| s.blocked_until.is_some_and(|u| now < u) || s.since.elapsed() < FAIL_WINDOW);
        let s = map.entry(ip).or_insert(FailState { count: 0, since: now, blocked_until: None });
        if s.blocked_until.is_some() {
            return false;
        }
        if s.since.elapsed() >= FAIL_WINDOW {
            (s.count, s.since) = (0, now);
        }
        s.count += 1;
        if s.count >= FAIL_LIMIT {
            s.blocked_until = Some(now + BLOCK_FOR);
            return true;
        }
        false
    }

    pub fn clear(&self) {
        self.by_ip.lock().unwrap().clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::Ipv4Addr;

    fn dir() -> PathBuf {
        std::env::temp_dir().join(format!("webdash-access-{}", uuid::Uuid::new_v4()))
    }

    const IP: IpAddr = IpAddr::V4(Ipv4Addr::new(192, 168, 1, 20));

    #[test]
    fn pairing_needs_approval_and_hands_token_once() {
        let d = dir();
        let a = Access::load(&d);
        let (req, secret) = a.request_pair("iPhone · Safari", IP, None).unwrap();
        assert_eq!(a.pending().len(), 1);
        assert_eq!(a.poll_pair(&secret), PairPoll::Waiting { code: req.code.clone() });
        assert_eq!(a.poll_pair("wrong"), PairPoll::Gone);
        let dev = a.approve(&req.id, Level::Control).unwrap();
        assert!(a.pending().is_empty(), "허용된 요청은 기다림 목록에서 빠진다");
        let PairPoll::Approved { token, level } = a.poll_pair(&secret) else { panic!("approved") };
        assert_eq!(level, Level::Control);
        assert_eq!(a.poll_pair(&secret), PairPoll::Gone, "토큰은 한 번만 내준다");
        let seen = a.authenticate(&token, IP).unwrap();
        assert_eq!(seen.device, WebDevice { id: dev.id.clone(), name: "iPhone · Safari".into(), level: Level::Control });
        // 다시 띄워도 기기를 읽는다(토큰 원문은 저장하지 않는다).
        let raw = std::fs::read_to_string(d.join(DEVICES_FILE)).unwrap();
        assert!(!raw.contains(&token));
        assert!(Access::load(&d).authenticate(&token, IP).is_ok());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn denied_request_tells_browser_and_same_ip_replaces_request() {
        let d = dir();
        let a = Access::load(&d);
        let (first, first_secret) = a.request_pair("a", IP, None).unwrap();
        let (second, secret) = a.request_pair("a", IP, None).unwrap();
        assert_eq!(a.poll_pair(&first_secret), PairPoll::Gone);
        assert!(a.approve(&first.id, Level::Full).is_err());
        assert_eq!(a.deny(&second.id).unwrap().id, second.id);
        assert_eq!(a.poll_pair(&secret), PairPoll::Denied);
        assert_eq!(a.poll_pair(&secret), PairPoll::Gone);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn pending_requests_are_capped() {
        let d = dir();
        let a = Access::load(&d);
        for i in 0..MAX_PENDING {
            a.request_pair("x", IpAddr::V4(Ipv4Addr::new(10, 0, 0, i as u8 + 1)), None).unwrap();
        }
        assert_eq!(a.request_pair("x", IpAddr::V4(Ipv4Addr::new(10, 0, 0, 99)), None).unwrap_err(), "pair-busy");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn idle_device_expires_and_revoke_cuts_access() {
        let d = dir();
        let a = Access::load(&d);
        let (req, secret) = a.request_pair("x", IP, None).unwrap();
        a.approve(&req.id, Level::View).unwrap();
        let PairPoll::Approved { token, .. } = a.poll_pair(&secret) else { panic!() };
        let now = now_ms();
        assert!(a.authenticate_at(&token, IP, now + DEVICE_IDLE_MS - 1000).is_ok());
        // 방금 쓴 것으로 시각이 밀렸다.
        let later = now + DEVICE_IDLE_MS - 1000 + DEVICE_IDLE_MS + 1;
        assert_eq!(a.authenticate_at(&token, IP, later).unwrap_err(), AuthFail::Expired);
        assert_eq!(a.authenticate(&token, IP).unwrap_err(), AuthFail::Unknown, "만료된 기기는 지운다");

        let (req, secret) = a.request_pair("y", IP, None).unwrap();
        let dev = a.approve(&req.id, Level::Full).unwrap();
        let PairPoll::Approved { token, .. } = a.poll_pair(&secret) else { panic!() };
        assert!(a.set_level(&dev.id, Level::View));
        assert_eq!(a.authenticate(&token, IP).unwrap().device.level, Level::View);
        assert_eq!(a.revoke(&dev.id).as_deref(), Some("y"));
        assert_eq!(a.authenticate(&token, IP).unwrap_err(), AuthFail::Unknown);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn reports_new_address() {
        let d = dir();
        let a = Access::load(&d);
        let (req, secret) = a.request_pair("x", IP, None).unwrap();
        a.approve(&req.id, Level::View).unwrap();
        let PairPoll::Approved { token, .. } = a.poll_pair(&secret) else { panic!() };
        assert_eq!(a.authenticate(&token, IP).unwrap().moved_from, None);
        let other = IpAddr::V4(Ipv4Addr::new(192, 168, 1, 77));
        let seen = a.authenticate(&token, other).unwrap();
        assert_eq!(seen.moved_from.as_deref(), Some("192.168.1.20"));
        assert!(seen.changed);
        assert_eq!(a.authenticate(&token, other).unwrap().moved_from, None);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn route_policy_separates_view_control_full() {
        let get = |p| need(&Method::GET, p);
        let post = |p| need(&Method::POST, p);
        assert_eq!(get("/api/state").level, Level::View);
        assert_eq!(get("/log/a1").level, Level::View);
        assert_eq!(get("/shell"), Need { level: Level::View, feature: None });
        assert_eq!(get("/files"), Need { level: Level::View, feature: Some(Feature::Files) });
        assert_eq!(get("/files/browse"), Need { level: Level::Full, feature: Some(Feature::Files) });
        assert_eq!(get("/files/t/x/file/0").level, Level::Full);
        assert_eq!(post("/agents/a1/interrupt").level, Level::Control);
        assert_eq!(post("/agents/a1/restart").level, Level::Control);
        assert_eq!(post("/agents/a1/message").level, Level::Full);
        assert_eq!(post("/agents/a1/launch").level, Level::Full);
        assert_eq!(post("/office-agent").level, Level::Full);
        assert_eq!(post("/office-agent/terminate").level, Level::Control);
        assert_eq!(post("/tasks/t1/done").level, Level::Control);
        assert_eq!(post("/repos/order").level, Level::Control);
        assert_eq!(post("/repos/r-1/note").level, Level::Full, "폴더 메모는 글을 넣는다");
        assert_eq!(get("/agents/a1/sprite").level, Level::View);
        assert_eq!(get("/agents/a1/screen").level, Level::Control);
        assert_eq!(get("/office-agent/screen").level, Level::Control);
        assert_eq!(post("/repos/r-1/start").level, Level::Full);
        assert_eq!(post("/tasks/t1/send").level, Level::Full);
        assert_eq!(post("/tasks/t1/edit").level, Level::Full);
        assert_eq!(post("/tasks").level, Level::Full);
        assert_eq!(post("/repos/r-1/start").level, Level::Full);
        assert_eq!(post("/repos/r-1/scripts/run").level, Level::Control);
        assert_eq!(get("/repos/r-1").level, Level::View);
        assert_eq!(get("/start-options").level, Level::View);
        assert_eq!(post("/memo").level, Level::Full);
        assert_eq!(post("/asks/q1"), Need { level: Level::Full, feature: Some(Feature::Asks) });
        assert_eq!(post("/shell/run"), Need { level: Level::Full, feature: Some(Feature::Shell) });
        assert_eq!(post("/shell/open"), Need { level: Level::Full, feature: Some(Feature::Shell) });
        assert_eq!(post("/shell/ctrl-c"), Need { level: Level::Control, feature: Some(Feature::Shell) });
        assert_eq!(need(&Method::PUT, "/files/uploads/u1"), Need { level: Level::Full, feature: Some(Feature::Files) });
        assert_eq!(get("/proposals").level, Level::View);
        assert_eq!(get("/proposals/cp-1/image/portrait").level, Level::View);
        assert_eq!(get("/proposals/cp-1/current-image/sprite").level, Level::View);
        assert_eq!(post("/proposals/cp-1/apply").level, Level::Control);
        assert_eq!(post("/proposals/cp-1/reject").level, Level::Control);
        assert_eq!(post("/discussions/d1/pass").level, Level::Control);
        assert_eq!(post("/discussions/d1/speak").level, Level::Full);
        assert_eq!(post("/something/new").level, Level::Full);
    }

    #[test]
    fn proposal_apply_level_requires_full_only_for_work_setting_fields() {
        assert_eq!(proposal_apply_level(&[]), Level::Control);
        assert_eq!(
            proposal_apply_level(&["name".into(), "role".into(), "defaultAgent".into()]),
            Level::Control
        );
        for key in ["cwd", "startupCommand", "shell"] {
            assert_eq!(
                proposal_apply_level(&["role".into(), key.into()]),
                Level::Full,
                "{key} must require full level"
            );
        }
    }

    #[test]
    fn features_keep_legacy_on_and_fresh_off() {
        let legacy: WebDashFeatures = serde_json::from_str("{}").unwrap();
        assert_eq!(legacy, WebDashFeatures { shell: true, files: true, asks: true });
        assert!(!WebDashFeatures::fresh().allows(Feature::Shell));
        assert!(!WebDashFeatures::fresh().allows(Feature::Files));
        assert!(WebDashFeatures::fresh().allows(Feature::Asks));
    }

    #[test]
    fn blocks_after_repeated_failures() {
        let f = Failures::default();
        for _ in 0..FAIL_LIMIT - 1 {
            assert!(!f.fail(IP));
        }
        assert!(!f.blocked(IP));
        assert!(f.fail(IP));
        assert!(f.blocked(IP));
        assert!(!f.blocked(IpAddr::V4(Ipv4Addr::LOCALHOST)));
        f.clear();
        assert!(!f.blocked(IP));
    }
}
