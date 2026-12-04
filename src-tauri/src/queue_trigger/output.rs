// src-tauri/src/queue_trigger/output.rs
//
// 트리거 출력 읽기(순수). stdout 한 줄에 `{"key","title","body"?}` 하나. `{`로 시작하지 않는 줄은 실행 로그일 뿐이고,
// `{`로 시작하지만 그 모양이 아닌 줄은 건너뛰고 센다. 본 key(이 큐가 이미 요청을 만든 key)와 같은 실행 안에서 거듭
// 나온 key는 건너뛴다. 새 것은 나온 순서대로 상한(`MAX_PER_RUN`)까지만 만들고, 넘친 것은 본 것으로 치지 않아
// 다음 실행에 다시 들어온다.
use std::collections::HashSet;

use serde::Serialize;

use crate::persistence::work_inbox::forbidden_control;

pub const MAX_KEY_CHARS: usize = 200;
pub const MAX_TITLE_CHARS: usize = 300;
pub const MAX_BODY_BYTES: usize = 32 * 1024;
/// 잘못된 줄은 이만큼만 내용을 남긴다(건수는 모두 센다).
pub const KEEP_INVALID: usize = 10;
const INVALID_TEXT_CHARS: usize = 200;

/// 만들 요청 하나.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    pub key: String,
    pub title: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub body: String,
}

/// 건너뛴 잘못된 줄. `line`은 stdout 줄 번호(1부터).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InvalidLine {
    pub line: u32,
    pub reason: String,
    pub text: String,
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct Plan {
    /// 이번에 만들 것(상한까지, 나온 순서).
    pub create: Vec<Candidate>,
    /// 이미 본 key(또는 이번 실행에서 거듭 나온 key)라 건너뛴 것.
    pub seen: Vec<String>,
    /// 상한을 넘겨 다음 실행으로 미룬 것.
    pub carried: Vec<Candidate>,
    /// 잘못된 줄(앞 `KEEP_INVALID`개만)과 그 전체 수.
    pub invalid: Vec<InvalidLine>,
    pub invalid_count: u32,
}

fn clip(text: &str, max: usize) -> String {
    let mut out: String = text.chars().take(max).collect();
    if text.chars().count() > max {
        out.push('…');
    }
    out
}

/// JSON 한 줄 → 요청 후보. 틀리면 이유(영어, 로그·CLI에 그대로 보인다).
pub fn candidate(line: &str) -> Result<Candidate, String> {
    let value: serde_json::Value = serde_json::from_str(line).map_err(|e| format!("not valid JSON: {e}"))?;
    let obj = value.as_object().ok_or("not a JSON object")?;
    let text = |name: &str| -> Result<Option<&str>, String> {
        match obj.get(name) {
            None | Some(serde_json::Value::Null) => Ok(None),
            Some(serde_json::Value::String(s)) => Ok(Some(s)),
            Some(_) => Err(format!("{name} must be a string")),
        }
    };
    let key = text("key")?.map(str::trim).filter(|k| !k.is_empty()).ok_or("missing key")?;
    if key.chars().count() > MAX_KEY_CHARS {
        return Err(format!("key is longer than {MAX_KEY_CHARS} characters"));
    }
    if key.chars().any(char::is_control) {
        return Err("key contains a control character".into());
    }
    let title = text("title")?.map(|t| t.split_whitespace().collect::<Vec<_>>().join(" ")).filter(|t| !t.is_empty()).ok_or("missing title")?;
    if title.chars().count() > MAX_TITLE_CHARS {
        return Err(format!("title is longer than {MAX_TITLE_CHARS} characters"));
    }
    let body = text("body")?.unwrap_or("").replace("\r\n", "\n").trim_matches('\n').to_string();
    if body.len() > MAX_BODY_BYTES {
        return Err(format!("body is larger than {} KiB", MAX_BODY_BYTES / 1024));
    }
    if let Some(c) = forbidden_control(&title).or_else(|| forbidden_control(&body)) {
        return Err(format!("title or body contains control character U+{:04X}", c as u32));
    }
    Ok(Candidate { key: key.to_string(), title, body })
}

/// 요청으로 읽는 줄인가(앞 공백을 빼고 `{`로 시작).
pub fn is_request_line(line: &str) -> bool {
    line.trim_start().starts_with('{')
}

/// stdout 전체 → 만들 것·건너뛸 것·미룰 것·잘못된 줄.
pub fn plan(stdout: &str, seen: &HashSet<String>, cap: usize) -> Plan {
    let mut out = Plan::default();
    let mut this_run: HashSet<String> = HashSet::new();
    for (n, line) in stdout.lines().enumerate() {
        if !is_request_line(line) {
            continue;
        }
        match candidate(line.trim()) {
            Err(reason) => {
                out.invalid_count += 1;
                if out.invalid.len() < KEEP_INVALID {
                    out.invalid.push(InvalidLine { line: n as u32 + 1, reason, text: clip(line.trim(), INVALID_TEXT_CHARS) });
                }
            }
            Ok(c) if seen.contains(&c.key) || !this_run.insert(c.key.clone()) => out.seen.push(c.key),
            Ok(c) if out.create.len() < cap => out.create.push(c),
            Ok(c) => out.carried.push(c),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seen(keys: &[&str]) -> HashSet<String> {
        keys.iter().map(|k| k.to_string()).collect()
    }

    #[test]
    fn reads_requests_skips_logs_and_counts_bad_lines() {
        let stdout = [
            "== listing pages",
            r#"{"key":"p1","title":"Update  page\tone","body":"https://x/1\r\n"}"#,
            r#"  {"key":"p2","title":"Two"}"#,
            r#"{"title":"no key"}"#,
            r#"{"key":"p3"}"#,
            r#"{"key":"","title":"empty key"}"#,
            r#"{"key":1,"title":"number key"}"#,
            r#"{not json"#,
            r#"["key","title"]"#,
            r#"{"key":"p4","title":"bad \u001b escape"}"#,
            "done",
        ]
        .join("\n");
        let p = plan(&stdout, &seen(&[]), 20);
        assert_eq!(
            p.create,
            vec![
                Candidate { key: "p1".into(), title: "Update page one".into(), body: "https://x/1".into() },
                Candidate { key: "p2".into(), title: "Two".into(), body: String::new() },
            ]
        );
        assert_eq!(p.invalid_count, 6);
        let reasons: Vec<(u32, &str)> = p.invalid.iter().map(|i| (i.line, i.reason.as_str())).collect();
        assert_eq!(reasons[0], (4, "missing key"));
        assert_eq!(reasons[1], (5, "missing title"));
        assert_eq!(reasons[2], (6, "missing key"));
        assert_eq!(reasons[3], (7, "key must be a string"));
        assert!(reasons[4].1.starts_with("not valid JSON"), "{reasons:?}");
        // `[`로 시작하는 9번째 줄은 요청 줄이 아니라 로그다.
        assert_eq!(reasons[5].0, 10);
        assert!(reasons[5].1.contains("U+001B"), "{reasons:?}");
    }

    #[test]
    fn skips_seen_and_repeated_keys_and_carries_what_is_over_the_cap() {
        let stdout = (1..=5).map(|i| format!(r#"{{"key":"k{i}","title":"T{i}"}}"#)).chain([r#"{"key":"k2","title":"again"}"#.to_string()]).collect::<Vec<_>>().join("\n");
        let p = plan(&stdout, &seen(&["k1"]), 2);
        let keys = |v: &[Candidate]| v.iter().map(|c| c.key.clone()).collect::<Vec<_>>();
        assert_eq!(keys(&p.create), ["k2", "k3"]);
        assert_eq!(keys(&p.carried), ["k4", "k5"]);
        assert_eq!(p.seen, ["k1", "k2"]);
        assert_eq!(p.invalid_count, 0);
    }

    #[test]
    fn keeps_only_the_first_invalid_lines_but_counts_all() {
        let stdout = (0..15).map(|_| "{oops").collect::<Vec<_>>().join("\n");
        let p = plan(&stdout, &seen(&[]), 20);
        assert_eq!((p.invalid.len(), p.invalid_count), (KEEP_INVALID, 15));
    }
}
