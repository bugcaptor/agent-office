// src-tauri/src/repo_registry/worktree_name.rs
//
// 새 업무 워크트리의 사람 읽기용 이름(슬러그). 워크트리는 `.worktrees/<슬러그>-<id>`, 브랜치 `office/<슬러그>-<id>`로
// 만든다(`link::repos::prepare_named`). 슬러그 출처는 주인 업무 제목(업무 없이 시작이면 첫 지시).
//
// - 요약기가 켜져 있으면(설정 `summarizerEnabled`, 그 provider·모델) 영문 kebab-case 이름을 한 번 묻는다. 짧게 기다리고
//   (`LLM_TIMEOUT`), 형식이 틀리면 버린다.
// - 아니면(꺼짐·실패·형식 오류) 로마자 변환: 한글 음절은 국어의 로마자 표기법 자모표(발음 동화 규칙 없음), 영문은 소문자,
//   숫자는 그대로, 나머지는 구분자.
// 어느 쪽이든 최대 `MAX_SLUG`자, 넘치면 단어 경계에서 자른다. 워크트리를 새로 만들 때만 부른다(이어 쓰면 이름이 이미 있다).
use std::time::Duration;

use crate::persistence::settings_store::{AppSettings, SummaryModels, SummaryProvider};

/// 슬러그 최대 글자 수(뒤에 `-<id>`가 붙는다).
pub const MAX_SLUG: usize = 24;
/// 요약기를 기다리는 시간. 업무 시작이 이만큼 늦어질 수 있다.
const LLM_TIMEOUT: Duration = Duration::from_secs(8);

const INSTRUCTION: &str = "Name this task for a git branch and folder. Reply with only the name: 2 to 4 short English words, \
lowercase, joined by hyphens, ASCII letters and digits only, at most 24 characters. Example: fix-login-timeout";

const INITIALS: [&str; 19] = ["g", "kk", "n", "d", "tt", "r", "m", "b", "pp", "s", "ss", "", "j", "jj", "ch", "k", "t", "p", "h"];
const MEDIALS: [&str; 21] = [
    "a", "ae", "ya", "yae", "eo", "e", "yeo", "ye", "o", "wa", "wae", "oe", "yo", "u", "wo", "we", "wi", "yu", "eu", "ui", "i",
];
const FINALS: [&str; 28] = [
    "", "k", "k", "k", "n", "n", "n", "t", "l", "k", "m", "l", "l", "l", "p", "l", "m", "p", "p", "t", "t", "ng", "t", "t", "k", "t", "p", "t",
];

/// 한글 음절 하나의 로마자(음절이 아니면 None).
fn romanize_syllable(c: char) -> Option<String> {
    let code = (c as u32).checked_sub(0xAC00).filter(|n| *n < 11172)?;
    let (i, m, f) = ((code / 588) as usize, ((code % 588) / 28) as usize, (code % 28) as usize);
    Some(format!("{}{}{}", INITIALS[i], MEDIALS[m], FINALS[f]))
}

/// 단어들을 `-`로 이어 `max`자 안에서 단어 경계로 자른다. 첫 단어가 넘치면 그 단어를 자른다. 비면 None.
fn join_words(words: &[String], max: usize) -> Option<String> {
    let mut out = String::new();
    for w in words.iter().filter(|w| !w.is_empty()) {
        let next = if out.is_empty() { w.clone() } else { format!("{out}-{w}") };
        if next.len() > max {
            if out.is_empty() {
                out = w.chars().take(max).collect();
            }
            break;
        }
        out = next;
    }
    (!out.is_empty()).then_some(out)
}

/// 로마자 변환 슬러그. 한글·영문·숫자가 하나도 없으면 None.
pub fn romanized_slug(label: &str) -> Option<String> {
    let mut words: Vec<String> = Vec::new();
    let mut cur = String::new();
    for c in label.chars() {
        if c.is_ascii_alphanumeric() {
            cur.push(c.to_ascii_lowercase());
        } else if let Some(r) = romanize_syllable(c) {
            cur.push_str(&r);
        } else if !cur.is_empty() {
            words.push(std::mem::take(&mut cur));
        }
    }
    if !cur.is_empty() {
        words.push(cur);
    }
    join_words(&words, MAX_SLUG)
}

/// 요약기 답을 슬러그로 다듬는다: 첫 줄, 따옴표·백틱 제거, 소문자, 공백·`_`는 `-`. 영문 소문자·숫자 단어를 `-`로 이은
/// 꼴이 아니면 None(설명이 섞인 답, 한글 답 등).
pub fn sanitize_llm_slug(reply: &str) -> Option<String> {
    let line = reply.lines().map(str::trim).find(|l| !l.is_empty())?;
    let line = line.trim_matches(|c: char| c == '"' || c == '\'' || c == '`' || c == '.').trim().to_ascii_lowercase();
    let line = line.replace([' ', '_'], "-");
    if line.is_empty() || !line.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-') {
        return None;
    }
    let words: Vec<String> = line.split('-').filter(|w| !w.is_empty()).map(str::to_string).collect();
    if words.is_empty() || words.len() > 6 {
        return None;
    }
    join_words(&words, MAX_SLUG)
}

/// 요약기 호출에 필요한 설정 값(설정 잠금 밖으로 들고 나온다).
struct Llm {
    provider: SummaryProvider,
    models: SummaryModels,
    openrouter_key: Option<String>,
    lang: crate::i18n::Lang,
}

/// 새 워크트리 이름 짓기. `slug()`는 블로킹(요약기를 기다릴 수 있다) — 블로킹 스레드에서 부른다.
pub struct WorktreeNamer {
    label: String,
    llm: Option<Llm>,
}

impl WorktreeNamer {
    /// 요약기 없이 로마자만.
    pub fn plain(label: &str) -> Self {
        Self { label: label.to_string(), llm: None }
    }

    /// 설정의 요약기가 켜져 있으면 그것으로 영문 이름을 묻는다.
    pub fn new(label: &str, settings: &AppSettings, key_store: &crate::key_store::ApiKeyStore) -> Self {
        let llm = settings.summarizer_enabled.then(|| Llm {
            provider: settings.summary_provider,
            models: settings.summary_models.clone(),
            openrouter_key: (settings.summary_provider == SummaryProvider::Openrouter).then(|| key_store.openrouter_key()).flatten(),
            lang: crate::i18n::ui_lang(settings),
        });
        Self { label: label.to_string(), llm }
    }

    pub fn slug(&self) -> Option<String> {
        let label = self.label.trim();
        if label.is_empty() {
            return None;
        }
        if let Some(llm) = &self.llm {
            let ask = crate::summarizer::summarize(
                llm.provider,
                crate::summarizer::SummaryPurpose::Label,
                INSTRUCTION,
                label,
                &llm.models,
                llm.openrouter_key.as_deref(),
                llm.lang,
            );
            match tauri::async_runtime::block_on(async { tokio::time::timeout(LLM_TIMEOUT, ask).await }) {
                Ok(Ok(reply)) => match sanitize_llm_slug(&reply) {
                    Some(slug) => return Some(slug),
                    None => eprintln!("agent-office: [worktree-name] summarizer reply rejected, romanizing"),
                },
                Ok(Err(e)) => eprintln!("agent-office: [worktree-name] summarizer failed ({e}), romanizing"),
                Err(_) => eprintln!("agent-office: [worktree-name] summarizer timed out, romanizing"),
            }
        }
        romanized_slug(label)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn romanizes_hangul_and_keeps_ascii() {
        assert_eq!(romanized_slug("탭 저장소 표시 개선").as_deref(), Some("taep-jeojangso-pyosi"));
        assert_eq!(romanized_slug("Fix 로그인 v2!").as_deref(), Some("fix-rogeuin-v2"));
        assert_eq!(romanized_slug("값 읽기").as_deref(), Some("gap-ikgi"));
        assert_eq!(romanized_slug("🎉 !!"), None);
        assert_eq!(romanized_slug(""), None);
    }

    #[test]
    fn cuts_at_word_boundary() {
        assert_eq!(romanized_slug("alpha beta gamma delta epsilon").as_deref(), Some("alpha-beta-gamma-delta"));
        assert_eq!(romanized_slug("supercalifragilisticexpialidocious").as_deref(), Some("supercalifragilisticexpi"));
    }

    #[test]
    fn sanitizes_llm_reply() {
        assert_eq!(sanitize_llm_slug("tab-repo-label\n").as_deref(), Some("tab-repo-label"));
        assert_eq!(sanitize_llm_slug("`Tab Repo_Label`").as_deref(), Some("tab-repo-label"));
        assert_eq!(sanitize_llm_slug("\"fix-login\".").as_deref(), Some("fix-login"));
        assert_eq!(sanitize_llm_slug("Here is a name: fix-login"), None);
        assert_eq!(sanitize_llm_slug("탭-표시"), None);
        assert_eq!(sanitize_llm_slug(""), None);
    }

    #[test]
    fn plain_namer_romanizes() {
        assert_eq!(WorktreeNamer::plain("탭 저장소 표시 개선").slug().as_deref(), Some("taep-jeojangso-pyosi"));
        assert_eq!(WorktreeNamer::plain("  ").slug(), None);
    }
}
