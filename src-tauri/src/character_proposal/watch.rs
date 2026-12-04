// src-tauri/src/character_proposal/watch.rs
//
// `<app_data>/character-proposals/proposals.json` 변경 감시자.
// `office-character` CLI는 오프라인 서브커맨드라 디스크 파일을 직접 갱신한다.
// 앱이 떠 있는 동안 1초마다 파일 바이트 변화를 감지해 최신 제안 목록을
// `character-proposals-changed` 이벤트로 렌더러에 밀어 준다.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

use crate::types::CharacterProposal;

use super::store::ProposalStore;

/// 파일 내용의 변화 여부를 추적하는 소형 감시 상태.
/// 파일이 없으면 `None`, 있으면 원시 바이트 스냅샷을 보관한다(제안 파일은 수 KB라
/// 초당 1회 읽기와 바이트 비교로 mtime 해상도 한계 없이 모든 갱신을 잡는다).
pub struct ProposalWatcher {
    store: ProposalStore,
    last_bytes: Option<Vec<u8>>,
    initialized: bool,
}

impl ProposalWatcher {
    pub fn new(app_data: &Path) -> Self {
        Self {
            store: ProposalStore::in_app_data(app_data),
            last_bytes: None,
            initialized: false,
        }
    }

    /// 현재 디스크 상태를 직전 스냅샷과 비교해 바뀌었으면 정렬된 제안 목록을 돌려준다.
    /// 최초 1회는 기준선만 잡는다(초기 목록은 렌더러가 `character_proposals_list`로 읽는다).
    pub fn poll(&mut self) -> Option<Vec<CharacterProposal>> {
        let current = match fs::read(self.store.file_path()) {
            Ok(bytes) => Some(bytes),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
            Err(_) => return None,
        };
        if !self.initialized {
            self.last_bytes = current;
            self.initialized = true;
            return None;
        }
        if current == self.last_bytes {
            return None;
        }
        self.last_bytes = current;
        self.store.list().ok()
    }
}

/// 백그라운드 스레드에서 `proposals.json` 변화를 감시하고 바뀔 때마다 `on_change`를 부른다.
pub fn spawn_watcher<F>(app_data: PathBuf, interval: Duration, mut on_change: F)
where
    F: FnMut(Vec<CharacterProposal>) + Send + 'static,
{
    let _ = std::thread::Builder::new()
        .name("character-proposal-watch".into())
        .spawn(move || {
            let mut watcher = ProposalWatcher::new(&app_data);
            // 기준선 기록.
            let _ = watcher.poll();
            loop {
                std::thread::sleep(interval);
                if let Some(list) = watcher.poll() {
                    on_change(list);
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::character_proposal::store::SubmitProposal;
    use crate::types::{CharacterProposalFields, CharacterProposalKind};

    #[test]
    fn watcher_detects_submit_and_withdraw() {
        let tmp = tempfile::tempdir().unwrap();
        let store = ProposalStore::in_app_data(tmp.path());
        let mut watcher = ProposalWatcher::new(tmp.path());

        // 첫 호출은 기준선만 잡는다.
        assert!(watcher.poll().is_none());
        assert!(watcher.poll().is_none());

        // 제출 → 변화 감지.
        store
            .submit(
                SubmitProposal {
                    proposer_agent_id: Some("a1".into()),
                    proposer_name: Some("Ada".into()),
                    source_machine: None,
                    kind: CharacterProposalKind::SelfEdit,
                    fields: CharacterProposalFields { name: Some("Ada 2".into()), ..Default::default() },
                    note: None,
                },
                1000,
            )
            .unwrap();
        let after_submit = watcher.poll().expect("submit should trigger change");
        assert_eq!(after_submit.len(), 1);
        assert_eq!(after_submit[0].fields.name.as_deref(), Some("Ada 2"));
        assert!(watcher.poll().is_none(), "no change on second poll");

        // 철회 → 변화 감지.
        store.withdraw(Some("a1"), CharacterProposalKind::SelfEdit).unwrap();
        let after_withdraw = watcher.poll().expect("withdraw should trigger change");
        assert!(after_withdraw.is_empty());
    }
}
