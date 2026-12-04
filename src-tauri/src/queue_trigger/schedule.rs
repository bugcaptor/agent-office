// src-tauri/src/queue_trigger/schedule.rs
//
// 트리거 주기. 업무 예약과 같은 규칙(`30m`·`2h`·`daily@HH:MM`·`mon,wed@HH:MM`, 최소 5분)을 같은 정규형
// (`every 30m`·`daily 09:00`·`weekly mon,wed 09:00`, `persistence::work_inbox::normalize_schedule`)으로 저장한다.
// 한 번 예약(`at`)은 받지 않는다. 다음 시각 계산은 렌더러 `workSchedule.ts` `nextOccurrence`를 옮긴 것이다
// (반복 간격은 직전 예정 시각에서 이어 가 늦게 돌아도 밀리지 않는다). 로컬 시간 기준.
use chrono::{Datelike, Duration, Local, NaiveTime, TimeZone};

use crate::persistence::work_inbox::{normalize_schedule, schedule_every};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Rule {
    Interval { minutes: u32 },
    Daily { time: NaiveTime },
    /// 요일은 일요일 0부터.
    Weekly { days: Vec<u32>, time: NaiveTime },
}

const WEEKDAYS: [&str; 7] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/// 사람·에이전트가 쓴 주기(`30m`, `daily@09:00`, `mon,wed@09:00` 또는 정규형)를 정규형으로.
pub fn normalize(input: &str) -> Result<String, String> {
    let input = input.trim();
    if input.is_empty() {
        return Err("the schedule is empty; use e.g. 30m, 2h, daily@09:00 or mon,wed@09:00".into());
    }
    let first = input.split_whitespace().next().unwrap_or("").to_ascii_lowercase();
    let spec = if matches!(first.as_str(), "every" | "daily" | "weekly" | "at" | "none") && input.contains(char::is_whitespace) {
        normalize_schedule(input)?
    } else {
        schedule_every(input)?
    };
    if parse(&spec).is_none() {
        return Err(format!("a trigger repeats; {input:?} is not a repeating schedule (use e.g. 30m, daily@09:00 or mon,wed@09:00)"));
    }
    Ok(spec)
}

/// 정규형 → 규칙. 읽을 수 없거나 한 번 예약이면 None.
pub fn parse(spec: &str) -> Option<Rule> {
    let parts: Vec<&str> = spec.split_whitespace().collect();
    let time = |t: &str| NaiveTime::parse_from_str(t, "%H:%M").ok();
    match parts.as_slice() {
        ["every", n] => {
            let minutes: u32 = n.strip_suffix('m')?.parse().ok()?;
            (crate::persistence::work_inbox::SCHEDULE_MIN_MINUTES..=crate::persistence::work_inbox::SCHEDULE_MAX_MINUTES)
                .contains(&minutes)
                .then_some(Rule::Interval { minutes })
        }
        ["daily", t] => Some(Rule::Daily { time: time(t)? }),
        ["weekly", days, t] => {
            let mut out: Vec<u32> = days
                .split(',')
                .map(|d| WEEKDAYS.iter().position(|w| w == &d).map(|i| i as u32))
                .collect::<Option<_>>()?;
            out.sort_unstable();
            out.dedup();
            (!out.is_empty()).then_some(Rule::Weekly { days: out, time: time(t)? })
        }
        _ => None,
    }
}

/// `after`(epoch ms)보다 뒤인 첫 실행 시각. 반복 간격은 `previous`(직전 예정 시각)에서 간격 단위로 잇는다.
pub fn next_after(rule: &Rule, after: u64, previous: Option<u64>) -> Option<u64> {
    match rule {
        Rule::Interval { minutes } => {
            let step = u64::from(*minutes) * 60_000;
            match previous {
                None => Some(after + step),
                Some(p) if p > after => Some(p),
                Some(p) => Some(p + ((after - p) / step + 1) * step),
            }
        }
        Rule::Daily { time } => next_at_time(after, *time, |_| true),
        Rule::Weekly { days, time } => next_at_time(after, *time, |wd| days.contains(&wd)),
    }
}

fn next_at_time(after: u64, time: NaiveTime, day_ok: impl Fn(u32) -> bool) -> Option<u64> {
    let base = Local.timestamp_millis_opt(i64::try_from(after).ok()?).single()?.date_naive();
    for offset in 0..=8 {
        let date = base + Duration::days(offset);
        // 서머타임으로 없는 시각은 건너뛰고, 두 번 있는 시각은 앞의 것을 쓴다.
        let Some(at) = Local.from_local_datetime(&date.and_time(time)).earliest() else { continue };
        let ms = u64::try_from(at.timestamp_millis()).ok()?;
        if ms > after && day_ok(date.weekday().num_days_from_sunday()) {
            return Some(ms);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn local(y: i32, mo: u32, d: u32, h: u32, mi: u32) -> u64 {
        Local.with_ymd_and_hms(y, mo, d, h, mi, 0).single().unwrap().timestamp_millis() as u64
    }

    #[test]
    fn normalizes_repeating_rules_and_refuses_one_time_or_short_ones() {
        assert_eq!(normalize("30m").unwrap(), "every 30m");
        assert_eq!(normalize("2h").unwrap(), "every 120m");
        assert_eq!(normalize("daily@9:05").unwrap(), "daily 09:05");
        assert_eq!(normalize("mon,wed@09:00").unwrap(), "weekly mon,wed 09:00");
        assert_eq!(normalize("weekly mon 09:00").unwrap(), "weekly mon 09:00");
        assert_eq!(normalize("every 15m").unwrap(), "every 15m");
        assert!(normalize("4m").is_err());
        assert!(normalize("at 2026-12-31 09:00").is_err());
        assert!(normalize("none").is_err());
        assert!(normalize("").is_err());
    }

    #[test]
    fn interval_follows_the_previous_slot_and_daily_weekly_pick_the_next_matching_day() {
        let rule = parse("every 30m").unwrap();
        assert_eq!(next_after(&rule, 1_000, None), Some(1_000 + 1_800_000));
        // 늦게 깨어나도 원래 박자를 지킨다.
        assert_eq!(next_after(&rule, 1_000 + 4_000_000, Some(1_000)), Some(1_000 + 3 * 1_800_000));
        let daily = parse("daily 09:00").unwrap();
        assert_eq!(next_after(&daily, local(2026, 12, 4, 8, 0), None), Some(local(2026, 12, 4, 9, 0)));
        assert_eq!(next_after(&daily, local(2026, 12, 4, 9, 0), None), Some(local(2026, 12, 5, 9, 0)));
        // 2026-12-04는 금요일 → 다음 월요일은 12-07.
        let weekly = parse("weekly mon,wed 09:00").unwrap();
        assert_eq!(next_after(&weekly, local(2026, 12, 4, 10, 0), None), Some(local(2026, 12, 7, 9, 0)));
        assert_eq!(next_after(&weekly, local(2026, 12, 7, 9, 30), None), Some(local(2026, 12, 9, 9, 0)));
    }
}
