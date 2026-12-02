//! 업무 스냅샷과 월별 세션 요약. 데이터는 설정 토글과 무관하게 보존한다.
use crate::types::{SessionSummary, WorkItem};
use chrono::{DateTime, Datelike, Utc};
use std::{
    collections::{HashMap, HashSet},
    fs::{self, OpenOptions},
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};

pub const RETENTION_MS: u64 = 300 * 86_400_000;
pub struct WorkPanelsStore {
    root: PathBuf,
    lock: Mutex<()>,
}
impl WorkPanelsStore {
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            lock: Mutex::new(()),
        }
    }
    pub fn load_work_items(&self) -> Result<Vec<WorkItem>, String> {
        let _guard = self.lock.lock().map_err(|e| e.to_string())?;
        self.read_work_items()
    }
    // Caller holds the store lock; raw external writers do not participate in it.
    fn read_work_items(&self) -> Result<Vec<WorkItem>, String> {
        match fs::read(self.root.join("work-items.json")) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| e.to_string()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(vec![]),
            Err(e) => Err(e.to_string()),
        }
    }
    pub fn save_work_items(&self, items: &[WorkItem]) -> Result<(), String> {
        self.save_work_items_if_unchanged(items, None)
    }
    pub fn save_work_items_if_unchanged(&self, items: &[WorkItem], expected: Option<&[WorkItem]>) -> Result<(), String> {
        let mut ids = HashSet::new();
        if items.iter().any(|i| {
            i.id.is_empty()
                || (i.title.trim().is_empty() && i.body.trim().is_empty())
                || !i.order.is_finite()
                || !ids.insert(&i.id)
        }) {
            return Err("invalid-work-items".into());
        }
        let bytes = serde_json::to_vec(items).map_err(|e| e.to_string())?;
        let _guard = self.lock.lock().map_err(|e| e.to_string())?;
        if let Some(expected) = expected {
            if self.read_work_items()?.as_slice() != expected {
                return Err("work-items-changed".into());
            }
        }
        fs::create_dir_all(&self.root).map_err(|e| e.to_string())?;
        // tmp 이름은 저장마다 고유하게 — 락은 프로세스 안 Mutex뿐이라, 고정 이름이면
        // 같은 app_data를 쓰는 다른 프로세스와 tmp를 서로 덮어쓴다.
        let tmp = self
            .root
            .join(format!("work-items.json.tmp-{}", uuid::Uuid::new_v4()));
        let result = Self::write_and_replace(&tmp, &bytes, &self.root.join("work-items.json"));
        if result.is_err() {
            let _ = fs::remove_file(&tmp);
        }
        result.map_err(|e| e.to_string())
    }
    fn write_and_replace(tmp: &Path, bytes: &[u8], dest: &Path) -> std::io::Result<()> {
        let mut file = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(tmp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        // Windows rename은 기존 목적지를 교체하지 못한다. 기존 스토어와 같은 규약.
        #[cfg(windows)]
        if dest.exists() {
            fs::remove_file(dest)?;
        }
        fs::rename(tmp, dest)
    }
    fn summaries_dir(&self) -> PathBuf {
        self.root.join("session-summaries/v1")
    }
    pub fn append_summaries(&self, items: &[SessionSummary]) -> Result<(), String> {
        // 먼저 전량 검증해 잘못된 배치가 부분 기록되지 않게 한다.
        let mut batches: HashMap<String, Vec<u8>> = HashMap::new();
        for item in items {
            let at = i64::try_from(item.started_at).map_err(|_| "invalid-summary-date")?;
            let date = DateTime::<Utc>::from_timestamp_millis(at).ok_or("invalid-summary-date")?;
            if !(1970..=9999).contains(&date.year())
                || item.session_id.is_empty()
                || item.agent_id.is_empty()
                || item.prompts.len() > 50
                || item.prompts.iter().any(|p| p.text.chars().count() > 300)
            {
                return Err("invalid-session-summary".into());
            }
            let buf = batches.entry(date.format("%Y-%m").to_string()).or_default();
            serde_json::to_writer(&mut *buf, item).map_err(|e| e.to_string())?;
            buf.push(b'\n');
        }
        let _guard = self.lock.lock().map_err(|e| e.to_string())?;
        if batches.is_empty() {
            return Ok(());
        }
        fs::create_dir_all(self.summaries_dir()).map_err(|e| e.to_string())?;
        for (month, bytes) in batches {
            let mut file = OpenOptions::new()
                .create(true)
                .append(true)
                .open(self.summaries_dir().join(format!("{month}.jsonl")))
                .map_err(|e| e.to_string())?;
            file.write_all(&bytes)
                .and_then(|_| file.sync_data())
                .map_err(|e| e.to_string())?;
        }
        Ok(())
    }
    pub fn load_summaries(&self, now: u64) -> Result<Vec<SessionSummary>, String> {
        let _guard = self.lock.lock().map_err(|e| e.to_string())?;
        let cutoff = now.saturating_sub(RETENTION_MS);
        let cutoff_month = DateTime::<Utc>::from_timestamp_millis(cutoff as i64)
            .ok_or("invalid-summary-date")?
            .format("%Y-%m")
            .to_string();
        let entries = match fs::read_dir(self.summaries_dir()) {
            Ok(e) => e,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
            Err(e) => return Err(e.to_string()),
        };
        let mut latest = HashMap::new();
        for entry in entries {
            let path = entry.map_err(|e| e.to_string())?.path();
            let Some(name) = path.file_stem().and_then(|n| n.to_str()) else {
                continue;
            };
            if path.extension().and_then(|e| e.to_str()) != Some("jsonl")
                || chrono::NaiveDate::parse_from_str(&format!("{name}-01"), "%Y-%m-%d").is_err()
            {
                continue;
            }
            if name < cutoff_month.as_str() {
                fs::remove_file(&path).map_err(|e| e.to_string())?;
                continue;
            }
            let file = fs::File::open(&path).map_err(|e| e.to_string())?;
            for line in BufReader::new(file).lines() {
                let line = line.map_err(|e| e.to_string())?;
                // 찢긴 마지막 줄/손상 줄은 건너뛴다. 같은 세션의 마지막 정상 줄이 이긴다.
                if let Ok(item) = serde_json::from_str::<SessionSummary>(&line) {
                    if item.started_at >= cutoff {
                        latest.insert(item.session_id.clone(), item);
                    }
                }
            }
        }
        let mut items: Vec<SessionSummary> = latest.into_values().collect();
        items.sort_by_key(|i| std::cmp::Reverse(i.started_at));
        Ok(items)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn store() -> WorkPanelsStore {
        WorkPanelsStore::new(
            std::env::temp_dir().join(format!("office-work-panels-{}", uuid::Uuid::new_v4())),
        )
    }
    fn summary(at: u64) -> SessionSummary {
        serde_json::from_value(serde_json::json!({"sessionId":"s1","agentId":"a1","agentName":"Alice","startedAt":at,"prompts":[]})).unwrap()
    }
    #[test]
    fn snapshots_roundtrip_and_invalid_writes_preserve_existing() {
        let store = store();
        assert!(store.load_work_items().unwrap().is_empty());
        let item: WorkItem = serde_json::from_value(serde_json::json!({"id":"w1","title":"Review","body":"Details","status":"in_progress","order":0,"sessionIds":["s1"],"createdAt":1,"updatedAt":2,"agent":{"cli":"pi","model":"m"},"dependsOn":["w0"],"maxFollowUps":0,"permissionWaitMinutes":45})).unwrap();
        assert_eq!(item.depends_on, vec!["w0".to_string()]);
        assert_eq!((item.max_follow_ups, item.permission_wait_minutes), (Some(0), Some(45)));
        store.save_work_items(&[item.clone()]).unwrap();
        let mut invalid = item.clone();
        invalid.id = "".into();
        assert!(store.save_work_items(&[invalid]).is_err());
        assert_eq!(store.load_work_items().unwrap(), vec![item]);
        store.save_work_items(&[]).unwrap();
        assert!(store.load_work_items().unwrap().is_empty());
        // 저장이 끝나면 tmp가 남지 않는다.
        let names: Vec<_> = fs::read_dir(&store.root)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        assert_eq!(names, vec!["work-items.json".to_string()]);
        fs::remove_dir_all(store.root).unwrap();
    }
    #[test]
    fn untitled_work_roundtrips_but_empty_work_preserves_existing() {
        let store = store();
        let item: WorkItem = serde_json::from_value(serde_json::json!({"id":"w1","title":"","body":"Body only\nDetails","status":"todo","order":0,"sessionIds":[],"createdAt":1,"updatedAt":2})).unwrap();
        store.save_work_items(&[item.clone()]).unwrap();
        assert_eq!(store.load_work_items().unwrap(), vec![item.clone()]);
        let mut invalid = item.clone();
        invalid.body = " ".into();
        assert!(store.save_work_items(&[invalid]).is_err());
        assert_eq!(store.load_work_items().unwrap(), vec![item]);
        fs::remove_dir_all(store.root).unwrap();
    }
    fn work(id: &str) -> WorkItem {
        serde_json::from_value(serde_json::json!({"id":id,"title":id,"body":"","status":"todo","order":0,"sessionIds":[],"createdAt":1,"updatedAt":2})).unwrap()
    }
    #[test]
    fn work_queue_fields_round_trip_and_old_items_still_load() {
        let store = store();
        // 큐 필드가 없는 옛 업무는 그대로 읽힌다.
        let old = work("old");
        assert_eq!((old.queue.clone(), old.queue_root.clone(), old.attempt), (None, None, None));
        let mut root = work("q-root");
        root.queue = Some(serde_json::json!({ "enabled": true, "rejections": [{ "at": 1, "title": "x", "attempt": 4, "requester": { "kind": "human" } }] }));
        let mut child = work("t-1");
        child.queue_root = Some("q-root".into());
        child.requester = Some(serde_json::json!({ "kind": "agent", "agentId": "dev:a1", "sessionId": "s-1", "label": "Ada@PC" }));
        child.attempt = Some(2);
        child.retry_of = Some("t-0".into());
        store.save_work_items(&[old.clone(), root.clone(), child.clone()]).unwrap();
        assert_eq!(store.load_work_items().unwrap(), vec![old, root, child]);
        let saved: serde_json::Value = serde_json::from_slice(&fs::read(store.root.join("work-items.json")).unwrap()).unwrap();
        assert_eq!((saved[2]["queueRoot"].as_str(), saved[2]["retryOf"].as_str(), saved[0].get("queue")), (Some("q-root"), Some("t-0"), None));
        fs::remove_dir_all(store.root).unwrap();
    }
    #[test]
    fn guarded_save_preserves_external_additions_and_edits() {
        let store = store();
        let baseline = vec![work("root")];
        store.save_work_items(&baseline).unwrap();
        let mut local = baseline.clone();
        local[0].title = "Local edit".into();
        let mut external = vec![work("root"), work("step")];
        external[0].depends_on = vec!["step".into()];
        fs::write(store.root.join("work-items.json"), serde_json::to_vec(&external).unwrap()).unwrap();
        assert_eq!(store.save_work_items_if_unchanged(&local, Some(&baseline)), Err("work-items-changed".into()));
        assert_eq!(store.load_work_items().unwrap(), external);
        // A same-length snapshot with changed content must also be protected.
        external = baseline.clone();
        external[0].body = "External edit".into();
        fs::write(store.root.join("work-items.json"), serde_json::to_vec(&external).unwrap()).unwrap();
        assert_eq!(store.save_work_items_if_unchanged(&local, Some(&baseline)), Err("work-items-changed".into()));
        assert_eq!(store.load_work_items().unwrap(), external);
        store.save_work_items_if_unchanged(&local, Some(&external)).unwrap();
        assert_eq!(store.load_work_items().unwrap(), local);
        fs::remove_dir_all(store.root).unwrap();
    }
    #[test]
    fn guarded_save_rejects_malformed_snapshot_without_overwriting() {
        let store = store();
        fs::create_dir_all(&store.root).unwrap();
        let path = store.root.join("work-items.json");
        let malformed = b"[{broken";
        fs::write(&path, malformed).unwrap();
        let error = store.save_work_items_if_unchanged(&[work("root")], Some(&[])).unwrap_err();
        assert_ne!(error, "work-items-changed");
        assert_eq!(fs::read(&path).unwrap(), malformed);
        // The optional guard does not change legacy unconditional-save semantics.
        store.save_work_items(&[]).unwrap();
        assert!(store.load_work_items().unwrap().is_empty());
        fs::remove_dir_all(store.root).unwrap();
    }
    #[test]
    fn guarded_save_accepts_missing_or_empty_snapshot_with_empty_baseline() {
        let store = store();
        store.save_work_items_if_unchanged(&[], Some(&[])).unwrap();
        let items = vec![work("root")];
        store.save_work_items_if_unchanged(&items, Some(&[])).unwrap();
        assert_eq!(store.load_work_items().unwrap(), items);
        fs::remove_file(store.root.join("work-items.json")).unwrap();
        assert_eq!(store.save_work_items_if_unchanged(&items, Some(&items)), Err("work-items-changed".into()));
        assert!(!store.root.join("work-items.json").exists());
        fs::remove_dir_all(store.root).unwrap();
    }
    #[test]
    fn summaries_last_line_wins_and_expired_months_are_pruned() {
        let store = store();
        let now = 1_800_000_000_000;
        let old = summary(now - RETENTION_MS - 40 * 86_400_000);
        store.append_summaries(&[old]).unwrap();
        let first = summary(now);
        let mut updated = first.clone();
        updated.goal = Some("Finished".into());
        store.append_summaries(&[first, updated.clone()]).unwrap();
        let month = DateTime::<Utc>::from_timestamp_millis(now as i64)
            .unwrap()
            .format("%Y-%m");
        writeln!(
            OpenOptions::new()
                .append(true)
                .open(store.summaries_dir().join(format!("{month}.jsonl")))
                .unwrap(),
            "broken"
        )
        .unwrap();
        assert_eq!(store.load_summaries(now).unwrap(), vec![updated]);
        assert_eq!(fs::read_dir(store.summaries_dir()).unwrap().count(), 1);
        fs::remove_dir_all(store.root).unwrap();
    }
    #[test]
    fn invalid_batch_writes_nothing() {
        let store = store();
        let valid = summary(1_800_000_000_000);
        let mut invalid = valid.clone();
        invalid.prompts = vec![crate::types::SessionSummaryPrompt {
            at: valid.started_at,
            text: "🙂".repeat(301),
            origin: None,
        }];
        assert!(store.append_summaries(&[valid, invalid]).is_err());
        assert!(!store.summaries_dir().exists());
    }
}
