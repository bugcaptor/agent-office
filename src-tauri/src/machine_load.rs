// src-tauri/src/machine_load.rs
//
// 이 머신의 CPU·메모리 현황. 웹 상태판이 켜져 있거나 연동 호스트에 붙어 있는 동안 5초마다 재서 마지막 값만
// 메모리에 둔다(파일에 남기지 않는다). 붙어 있으면 잴 때마다 호스트에 올린다(`Up::Live` 종류 `load`).
// 웹 상태판은 `/api/state`의 `loads`로 받는다.
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::link::{LinkMode, LinkState};
use crate::webdash::WebDashState;

/// 클라이언트가 올리는 종류. 모르는 옛 호스트는 버린다.
pub const KIND_LOAD: &str = "load";
const INTERVAL: Duration = Duration::from_secs(5);
/// 이보다 오래된 값은 보이지 않는다(재기를 멈췄거나 연결이 조용할 때 옛 값이 지금 값처럼 남지 않게).
const STALE: Duration = Duration::from_secs(20);

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MachineLoad {
    /// 모든 코어를 합친 사용률(0–100).
    pub cpu: f32,
    /// 바이트.
    pub mem_used: u64,
    pub mem_total: u64,
}

impl MachineLoad {
    /// 다른 머신이 보낸 값을 거른다. 모양이 틀리거나 말이 안 되는 값이면 None.
    pub fn parse(v: &serde_json::Value) -> Option<Self> {
        let load: Self = serde_json::from_value(v.clone()).ok()?;
        (load.cpu.is_finite() && load.mem_total > 0).then(|| Self {
            cpu: load.cpu.clamp(0.0, 100.0),
            mem_used: load.mem_used.min(load.mem_total),
            ..load
        })
    }
}

/// 받은 때를 함께 들고, 오래되면 내놓지 않는 값.
#[derive(Debug, Clone, Copy)]
pub struct Stamped(MachineLoad, Instant);

impl Stamped {
    pub fn now(load: MachineLoad) -> Self {
        Self(load, Instant::now())
    }

    pub fn fresh(&self) -> Option<MachineLoad> {
        (self.1.elapsed() < STALE).then_some(self.0)
    }
}

static LAST: Mutex<Option<Stamped>> = Mutex::new(None);

/// 이 머신의 마지막 값. 아직 재지 않았거나 재기를 멈췄으면 None.
pub fn current() -> Option<MachineLoad> {
    LAST.lock().unwrap().as_ref().and_then(Stamped::fresh)
}

/// CPU 사용률은 지난번과의 차이라 `System`을 들고 있어야 한다.
struct Sampler {
    sys: sysinfo::System,
    last: Option<Instant>,
}

impl Sampler {
    fn new() -> Self {
        Self { sys: sysinfo::System::new(), last: None }
    }

    /// 블로킹. 처음이거나 오래 쉬었으면 기준을 새로 잡느라 잠깐(200ms쯤) 기다린다.
    fn sample(&mut self) -> Option<MachineLoad> {
        if self.last.is_none_or(|at| at.elapsed() >= STALE) {
            self.sys.refresh_cpu_usage();
            std::thread::sleep(sysinfo::MINIMUM_CPU_UPDATE_INTERVAL);
        }
        self.sys.refresh_cpu_usage();
        self.sys.refresh_memory();
        self.last = Some(Instant::now());
        let load = MachineLoad { cpu: self.sys.global_cpu_usage(), mem_used: self.sys.used_memory(), mem_total: self.sys.total_memory() };
        MachineLoad::parse(&serde_json::to_value(load).ok()?)
    }
}

/// 재기 루프(앱 시작 때 한 번).
pub fn spawn(link: &Arc<LinkState>, dash: Arc<WebDashState>) {
    let link = Arc::downgrade(link);
    tauri::async_runtime::spawn(async move {
        let mut sampler = Sampler::new();
        loop {
            {
                let Some(link) = link.upgrade() else { break };
                let linked = link.config().mode == LinkMode::Client && link.client.connection().is_some();
                if linked || dash.config().enabled {
                    let Ok((back, load)) = tokio::task::spawn_blocking(move || {
                        let load = sampler.sample();
                        (sampler, load)
                    })
                    .await
                    else {
                        break;
                    };
                    sampler = back;
                    *LAST.lock().unwrap() = load.map(Stamped::now);
                    if let Some(load) = load.filter(|_| linked) {
                        link.client.send_live(KIND_LOAD, serde_json::json!(load));
                    }
                }
            }
            tokio::time::sleep(INTERVAL).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn samples_this_machine() {
        let mut s = Sampler::new();
        let load = s.sample().expect("load");
        assert!((0.0..=100.0).contains(&load.cpu), "{load:?}");
        assert!(load.mem_used > 0 && load.mem_used <= load.mem_total, "{load:?}");
    }

    #[test]
    fn parse_clamps_and_rejects_nonsense() {
        let l = MachineLoad::parse(&json!({ "cpu": 130.0, "memUsed": 20, "memTotal": 10 })).unwrap();
        assert_eq!(l, MachineLoad { cpu: 100.0, mem_used: 10, mem_total: 10 });
        assert_eq!(MachineLoad::parse(&json!({ "cpu": 1.0, "memUsed": 0, "memTotal": 0 })), None);
        assert_eq!(MachineLoad::parse(&json!({ "cpu": "x" })), None);
        assert_eq!(MachineLoad::parse(&json!({ "cpu": 1.0, "memUsed": -5, "memTotal": 10 })), None);
    }

    #[test]
    fn old_values_are_hidden() {
        let l = MachineLoad { cpu: 1.0, mem_used: 1, mem_total: 2 };
        assert_eq!(Stamped::now(l).fresh(), Some(l));
        assert_eq!(Stamped(l, Instant::now().checked_sub(STALE).unwrap()).fresh(), None);
    }
}
