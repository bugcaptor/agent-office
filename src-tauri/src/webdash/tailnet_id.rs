// src-tauri/src/webdash/tailnet_id.rs
//
// tailnet 주소에서 온 요청이 누구의 기기인지 `tailscale whois`로 확인한다. 설정 "내 tailnet 계정 기기만"
// (`tailnetOwnerOnly`, 기본 켜짐)이면 이 앱을 돌리는 Tailscale 사용자와 같은 사용자의 노드만 들인다.
// 공유받은 노드·다른 사용자·태그 노드는 토큰이나 기기 쿠키가 맞아도 거절한다. 확인하지 못하면 막는다.
// CLI 호출은 느리므로 주소별 답을 잠깐 기억한다.
use std::collections::HashMap;
use std::net::IpAddr;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde_json::Value;

/// whois 답을 기억하는 시간.
const CACHE_FOR: Duration = Duration::from_secs(5 * 60);
/// 확인에 실패한 답은 짧게만 기억한다(Tailscale이 막 켜진 때 등).
const FAIL_CACHE_FOR: Duration = Duration::from_secs(20);
const CLI_TIMEOUT: Duration = Duration::from_secs(5);

/// whois로 본 상대.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TailnetPeer {
    pub user_id: String,
    /// 로그인 이름(예: 메일 주소).
    pub login: String,
    /// 노드 이름(MagicDNS 짧은 이름).
    pub node: String,
}

/// 확인 결과. `Err`는 거절 이유 코드다.
pub type Verdict = Result<TailnetPeer, String>;

#[derive(Default)]
pub struct TailnetIdentity {
    peers: Mutex<HashMap<IpAddr, (Verdict, Instant)>>,
}

impl TailnetIdentity {
    /// 이 주소가 이 앱 사용자와 같은 Tailscale 사용자의 노드인가. 블로킹(CLI) — 블로킹 스레드에서 부른다.
    pub fn check_blocking(&self, ip: IpAddr) -> Verdict {
        if let Some((v, at)) = self.peers.lock().unwrap().get(&ip) {
            let ttl = if v.is_ok() { CACHE_FOR } else { FAIL_CACHE_FOR };
            if at.elapsed() < ttl {
                return v.clone();
            }
        }
        let verdict = lookup(ip);
        self.peers.lock().unwrap().insert(ip, (verdict.clone(), Instant::now()));
        verdict
    }

    pub async fn check(self: &std::sync::Arc<Self>, ip: IpAddr) -> Verdict {
        let me = self.clone();
        tokio::task::spawn_blocking(move || me.check_blocking(ip))
            .await
            .unwrap_or_else(|_| Err("tailnet-identity-unknown".into()))
    }
}

fn lookup(ip: IpAddr) -> Verdict {
    let unknown = || "tailnet-identity-unknown".to_string();
    let cli = super::tls::tailscale_cli().ok_or_else(unknown)?;
    let status = super::tls::run_cli_within(&cli, &["status", "--json", "--peers=false"], CLI_TIMEOUT).map_err(|_| unknown())?;
    let own = own_user_id(&status).ok_or_else(unknown)?;
    let ip_text = ip.to_string();
    let whois = super::tls::run_cli_within(&cli, &["whois", "--json", &ip_text], CLI_TIMEOUT).map_err(|_| unknown())?;
    let peer = parse_whois(&whois).ok_or_else(unknown)?;
    judge(&own, peer)
}

fn judge(own_user_id: &str, peer: TailnetPeer) -> Verdict {
    if peer.user_id == own_user_id {
        Ok(peer)
    } else {
        Err("tailnet-forbidden".into())
    }
}

fn id_text(v: &Value) -> Option<String> {
    match v {
        Value::Number(n) => Some(n.to_string()),
        Value::String(s) if !s.is_empty() => Some(s.clone()),
        _ => None,
    }
}

/// `tailscale status --json`의 `Self.UserID`.
fn own_user_id(status: &[u8]) -> Option<String> {
    let v: Value = serde_json::from_slice(status).ok()?;
    id_text(v.get("Self")?.get("UserID")?)
}

/// `tailscale whois --json <ip>` → 상대.
fn parse_whois(bytes: &[u8]) -> Option<TailnetPeer> {
    let v: Value = serde_json::from_slice(bytes).ok()?;
    let profile = v.get("UserProfile")?;
    let user_id = id_text(profile.get("ID")?)?;
    let login = profile.get("LoginName").and_then(Value::as_str).unwrap_or("").to_string();
    let node = v
        .get("Node")
        .and_then(|n| n.get("Name"))
        .and_then(Value::as_str)
        .map(|n| n.trim_end_matches('.').split('.').next().unwrap_or("").to_string())
        .unwrap_or_default();
    Some(TailnetPeer { user_id, login, node })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_own_user_and_peer_and_judges() {
        assert_eq!(own_user_id(br#"{"Self":{"UserID":4940901805842234}}"#).as_deref(), Some("4940901805842234"));
        assert_eq!(own_user_id(br#"{"Self":{}}"#), None);
        assert_eq!(own_user_id(b"nope"), None);
        let peer = parse_whois(
            br#"{"Node":{"Name":"phone.tail1.ts.net.","User":4940901805842234},"UserProfile":{"ID":4940901805842234,"LoginName":"me@example.com"}}"#,
        )
        .unwrap();
        assert_eq!(peer, TailnetPeer { user_id: "4940901805842234".into(), login: "me@example.com".into(), node: "phone".into() });
        assert!(judge("4940901805842234", peer.clone()).is_ok());
        assert_eq!(judge("1", peer).unwrap_err(), "tailnet-forbidden");
        assert!(parse_whois(br#"{"Node":{}}"#).is_none());
    }
}
