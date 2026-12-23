//! 대화 로그·토의 발언에서 링크·경로로 언급된 작업 폴더의 파일과 미디어를 찾고 읽는다.
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use percent_encoding::percent_decode_str;
use pulldown_cmark::{Event, Parser, Tag, TagEnd};
use reqwest::Url;
use serde::Serialize;

use super::log::ImageMeta;
use crate::session::manager::{expand_tilde, home_dir};
use crate::session_log::agent_transcript::matches_image_type;

pub(crate) const MAX_FILE_BYTES: u64 = 24 * 1024 * 1024;
pub(crate) const MAX_VIDEO_BYTES: u64 = 200 * 1024 * 1024;
/// Range 열린 끝(`bytes=N-`) 요청에 한 번에 내줄 최대 청크(4 MiB). 큰 영상도 메모리 급증 없이 시킹된다.
pub(crate) const MEDIA_RANGE_CHUNK: u64 = 4 * 1024 * 1024;
const MAX_SVG_BYTES: u64 = 2 * 1024 * 1024;
const HEADER_PROBE_BYTES: usize = 4096;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum HttpRange {
    /// 유효한 단일 범위(포함: `start..=end`).
    Range(u64, u64),
    /// `start >= total`처럼 만족할 수 없는 범위(416).
    Unsatisfiable,
}

/// 단일 `Range: bytes=...` 헤더를 파싱한다. 형식이 없거나 다중 범위면 `None`(전체 응답).
pub(crate) fn parse_http_range(header: &str, total: u64) -> Option<HttpRange> {
    if total == 0 {
        return Some(HttpRange::Unsatisfiable);
    }
    let spec = header.trim().strip_prefix("bytes=")?;
    if spec.contains(',') {
        return None;
    }
    let (start_s, end_s) = spec.split_once('-')?;
    let (start_s, end_s) = (start_s.trim(), end_s.trim());
    if start_s.is_empty() {
        let suffix: u64 = end_s.parse().ok()?;
        if suffix == 0 {
            return Some(HttpRange::Unsatisfiable);
        }
        let start = total.saturating_sub(suffix);
        return Some(HttpRange::Range(start, total - 1));
    }
    let start: u64 = start_s.parse().ok()?;
    if start >= total {
        return Some(HttpRange::Unsatisfiable);
    }
    let end = if end_s.is_empty() {
        (start.saturating_add(MEDIA_RANGE_CHUNK - 1)).min(total - 1)
    } else {
        let parsed: u64 = end_s.parse().ok()?;
        if parsed < start {
            return Some(HttpRange::Unsatisfiable);
        }
        parsed.min(total - 1)
    };
    Some(HttpRange::Range(start, end))
}

/// 열린 파일에서 `start..=end` 구간만 읽는다.
pub(crate) fn read_file_slice(file: &mut File, start: u64, end: u64) -> std::io::Result<Vec<u8>> {
    let len = end.saturating_sub(start).saturating_add(1);
    file.seek(SeekFrom::Start(start))?;
    let mut buf = Vec::with_capacity(len.min(MEDIA_RANGE_CHUNK) as usize);
    file.take(len).read_to_end(&mut buf)?;
    Ok(buf)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum MediaKind {
    Image,
    Video,
    Audio,
    Pdf,
}

#[derive(Debug, Clone, Serialize)]
pub(super) struct FileLink {
    pub(super) name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) image: Option<ImageMeta>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) media: Option<ImageMeta>,
    #[serde(skip)]
    path: PathBuf,
}

impl FileLink {
    pub(super) fn preview_meta(&self) -> Option<&ImageMeta> {
        self.image.as_ref().or(self.media.as_ref())
    }

    pub(super) fn path(&self) -> &Path {
        &self.path
    }

    pub(super) fn read_image(&self, roots: &[PathBuf]) -> Option<Vec<u8>> {
        let meta = self.preview_meta()?;
        let max = max_bytes_for_media(&meta.media_type).min(MAX_FILE_BYTES);
        let bytes = read_bounded(roots, &self.path, max)?;
        matches_media_header(&meta.media_type, &bytes).then_some(bytes)
    }

    pub(super) fn open_media(&self, roots: &[PathBuf]) -> Option<(String, File, u64)> {
        let meta = self.preview_meta()?;
        let max = max_bytes_for_media(&meta.media_type);
        let (file, size) = open_verified_media(roots, &self.path, &meta.media_type, max)?;
        Some((meta.media_type.clone(), file, size))
    }
}

pub(super) fn working_root(cwd: &str) -> Option<PathBuf> {
    let cwd = expand_tilde(cwd.to_string());
    if !Path::new(&cwd).is_absolute() {
        return None;
    }
    let root = fs::canonicalize(cwd).ok()?;
    let home = fs::canonicalize(home_dir()).ok();
    // 홈으로 시작한 세션에는 파일을 공유할 별도 작업 폴더가 없다.
    (root.is_dir() && root.parent().is_some() && !home.is_some_and(|home| home.starts_with(&root)))
        .then_some(root)
}

/// `start`가 속한 git 저장소의 최상위 폴더(홈·루트 자체는 제외).
pub(super) fn git_root(start: &Path) -> Option<PathBuf> {
    let mut cur = start;
    loop {
        if cur.join(".git").exists() {
            return working_root(&cur.to_string_lossy());
        }
        cur = cur.parent()?;
    }
}

/// 허용 루트 목록에 중복 없이 추가한다.
pub(super) fn push_unique_root(roots: &mut Vec<PathBuf>, root: PathBuf) {
    if !roots.iter().any(|existing| existing == &root) {
        roots.push(root);
    }
}

/// 미디어 종류(확장자 기준).
pub(crate) fn media_type_for_path(path: &Path) -> Option<(&'static str, MediaKind)> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    media_type_for_ext(&ext)
}

fn media_type_for_ext(ext: &str) -> Option<(&'static str, MediaKind)> {
    match ext {
        "png" => Some(("image/png", MediaKind::Image)),
        "jpg" | "jpeg" => Some(("image/jpeg", MediaKind::Image)),
        "gif" => Some(("image/gif", MediaKind::Image)),
        "webp" => Some(("image/webp", MediaKind::Image)),
        "bmp" => Some(("image/bmp", MediaKind::Image)),
        "ico" => Some(("image/x-icon", MediaKind::Image)),
        "avif" => Some(("image/avif", MediaKind::Image)),
        "svg" => Some(("image/svg+xml", MediaKind::Image)),
        "mp4" | "m4v" => Some(("video/mp4", MediaKind::Video)),
        "webm" => Some(("video/webm", MediaKind::Video)),
        "mov" => Some(("video/quicktime", MediaKind::Video)),
        "ogv" => Some(("video/ogg", MediaKind::Video)),
        "mp3" => Some(("audio/mpeg", MediaKind::Audio)),
        "wav" => Some(("audio/wav", MediaKind::Audio)),
        "ogg" | "opus" => Some(("audio/ogg", MediaKind::Audio)),
        "m4a" => Some(("audio/mp4", MediaKind::Audio)),
        "aac" => Some(("audio/aac", MediaKind::Audio)),
        "flac" => Some(("audio/flac", MediaKind::Audio)),
        "pdf" => Some(("application/pdf", MediaKind::Pdf)),
        _ => None,
    }
}

pub(crate) fn extension_for_media_type(media: &str) -> &'static str {
    match media {
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        "image/bmp" => "bmp",
        "image/x-icon" => "ico",
        "image/avif" => "avif",
        "image/svg+xml" => "svg",
        "video/mp4" => "mp4",
        "video/webm" => "webm",
        "video/quicktime" => "mov",
        "video/ogg" => "ogv",
        "audio/mpeg" => "mp3",
        "audio/wav" => "wav",
        "audio/ogg" => "ogg",
        "audio/mp4" => "m4a",
        "audio/aac" => "aac",
        "audio/flac" => "flac",
        "application/pdf" => "pdf",
        _ => "bin",
    }
}

fn max_bytes_for_media(media_type: &str) -> u64 {
    if media_type.starts_with("video/") {
        MAX_VIDEO_BYTES
    } else if media_type == "image/svg+xml" {
        MAX_SVG_BYTES
    } else {
        MAX_FILE_BYTES
    }
}

pub(crate) fn matches_media_header(media_type: &str, head: &[u8]) -> bool {
    if matches_image_type(media_type, head) {
        return true;
    }
    match media_type {
        "image/bmp" => head.starts_with(b"BM"),
        "image/x-icon" => head.starts_with(b"\x00\x00\x01\x00") || head.starts_with(b"\x00\x00\x02\x00"),
        "image/avif" => {
            head.len() >= 12
                && &head[4..8] == b"ftyp"
                && head[8..head.len().min(64)]
                    .windows(4)
                    .any(|w| matches!(w, b"avif" | b"avis" | b"mif1"))
        }
        "image/svg+xml" => {
            let slice = head.strip_prefix(b"\xef\xbb\xbf").unwrap_or(head);
            std::str::from_utf8(slice)
                .ok()
                .map(|s| s.to_ascii_lowercase())
                .is_some_and(|s| s.contains("<svg"))
        }
        "video/mp4" | "audio/mp4" => head.len() >= 8 && &head[4..8] == b"ftyp",
        "video/quicktime" => {
            head.len() >= 8 && matches!(&head[4..8], b"ftyp" | b"moov" | b"mdat" | b"wide" | b"free")
        }
        "video/webm" => head.starts_with(b"\x1a\x45\xdf\xa3"),
        "video/ogg" | "audio/ogg" => head.starts_with(b"OggS"),
        "audio/mpeg" => head.starts_with(b"ID3") || (head.len() >= 2 && head[0] == 0xff && (head[1] & 0xe0) == 0xe0),
        "audio/wav" => head.len() >= 12 && &head[0..4] == b"RIFF" && &head[8..12] == b"WAVE",
        "audio/aac" => head.starts_with(b"ADIF") || (head.len() >= 2 && head[0] == 0xff && (head[1] & 0xf6) == 0xf0),
        "audio/flac" => head.starts_with(b"fLaC"),
        "application/pdf" => head.starts_with(b"%PDF-"),
        _ => false,
    }
}

fn within_roots(roots: &[PathBuf], path: &Path) -> bool {
    roots.iter().any(|root| path.starts_with(root))
}

fn open_nofollow(path: &Path) -> Option<File> {
    let mut open = OpenOptions::new();
    open.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        open.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    open.open(path).ok()
}

fn open_verified_media(roots: &[PathBuf], raw_path: &Path, media_type: &str, max_bytes: u64) -> Option<(File, u64)> {
    let canon = fs::canonicalize(raw_path).ok()?;
    if !within_roots(roots, &canon) {
        return None;
    }
    let mut file = open_nofollow(&canon)?;
    let meta = file.metadata().ok()?;
    if !meta.is_file() || meta.len() == 0 || meta.len() > max_bytes {
        return None;
    }
    let mut head = Vec::new();
    (&mut file).take(HEADER_PROBE_BYTES as u64).read_to_end(&mut head).ok()?;
    if !matches_media_header(media_type, &head) {
        return None;
    }
    file.seek(SeekFrom::Start(0)).ok()?;
    Some((file, meta.len()))
}

fn check_regular_file(roots: &[PathBuf], candidate: &Path, max_bytes: u64) -> Option<(PathBuf, u64)> {
    let path = fs::canonicalize(candidate).ok()?;
    if !within_roots(roots, &path) {
        return None;
    }
    let info = fs::metadata(&path).ok()?;
    (info.is_file() && info.len() <= max_bytes).then_some((path, info.len()))
}

fn resolve_file(roots: &[PathBuf], recent_dirs: &[PathBuf], candidate: &Path, max_bytes: u64) -> Option<(PathBuf, u64)> {
    if candidate.is_absolute() {
        return check_regular_file(roots, candidate, max_bytes);
    }
    for root in roots {
        if let Some(found) = check_regular_file(roots, &root.join(candidate), max_bytes) {
            return Some(found);
        }
        if let Some(root_name) = root.file_name() {
            if let Ok(stripped) = candidate.strip_prefix(root_name) {
                if !stripped.as_os_str().is_empty() {
                    if let Some(found) = check_regular_file(roots, &root.join(stripped), max_bytes) {
                        return Some(found);
                    }
                }
            }
        }
    }
    for dir in recent_dirs {
        if !within_roots(roots, dir) {
            continue;
        }
        if let Some(found) = check_regular_file(roots, &dir.join(candidate), max_bytes) {
            return Some(found);
        }
    }
    None
}

fn starts_with_ignore_ascii_case(s: &str, prefix: &str) -> bool {
    s.as_bytes()
        .get(..prefix.len())
        .is_some_and(|head| head.eq_ignore_ascii_case(prefix.as_bytes()))
}

/// 링크/경로 문자열에서 로컬 파일 경로 후보들을 뽑는다(퍼센트 디코딩·`file://`·`sandbox:`·`~/`·줄번호 제거).
fn candidate_paths(raw: &str) -> Vec<PathBuf> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    let stripped = trimmed.strip_prefix("sandbox:").unwrap_or(trimmed);
    if starts_with_ignore_ascii_case(stripped, "file://") {
        let no_frag = stripped.split(['#', '?']).next().unwrap_or(stripped);
        let parsed = Url::parse(no_frag).ok().and_then(|url| {
            let local_host = !url.has_host() || url.host_str().is_some_and(|h| h.eq_ignore_ascii_case("localhost"));
            (url.scheme() == "file" && local_host).then(|| url.to_file_path().ok()).flatten()
        });
        if let Some(p) = parsed {
            return vec![p];
        }
        // 공백 등이 퍼센트 인코딩되지 않은 `file:///a b/c.png` fallback.
        let rest = &no_frag[7..];
        let rest = rest.strip_prefix("localhost").unwrap_or(rest);
        if rest.starts_with('/') {
            let decoded = percent_decode_str(rest).decode_utf8().ok();
            let mut out = Vec::new();
            if let Some(d) = decoded {
                out.push(PathBuf::from(d.as_ref()));
            }
            if out.first().map(|p| p.to_string_lossy() != rest).unwrap_or(true) {
                out.push(PathBuf::from(rest));
            }
            return out;
        }
        return Vec::new();
    }
    if stripped.starts_with(r"\\") || stripped.starts_with("//") {
        return Vec::new();
    }
    let no_frag = stripped.split(['#', '?']).next().unwrap_or_default();
    if no_frag.is_empty() {
        return Vec::new();
    }
    let no_line = strip_line_suffix(no_frag);
    let mut out = Vec::new();
    let mut push_norm = |s: &str| {
        let expanded = if s.starts_with("~/") || s.starts_with(r"~\") {
            expand_tilde(s.to_string())
        } else {
            s.to_string()
        };
        let p = Path::new(&expanded);
        // 상대 경로에 스킴 콜론(`https:`, `mailto:`, `data:` 등)이 있으면 로컬 경로가 아니다.
        if !p.is_absolute() && !is_windows_drive_path(&expanded) && expanded.contains(':') {
            return;
        }
        let pb = PathBuf::from(expanded);
        if !out.contains(&pb) {
            out.push(pb);
        }
    };
    if let Ok(decoded) = percent_decode_str(no_line).decode_utf8() {
        push_norm(&decoded);
    }
    push_norm(no_line);
    out
}

fn is_windows_drive_path(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b[2] == b'/' || b[2] == b'\\')
}

/// `shots/a.png:12`나 `shots/a.png:12:4`처럼 뒤에 붙은 줄·열 번호만 뗀다.
fn strip_line_suffix(s: &str) -> &str {
    let mut cur = s;
    for _ in 0..2 {
        let Some((head, tail)) = cur.rsplit_once(':') else {
            break;
        };
        if !tail.is_empty() && tail.bytes().all(|b| b.is_ascii_digit()) && !head.is_empty() {
            cur = head;
        } else {
            break;
        }
    }
    cur
}

/// 텍스트 목록(예: `wrapped::Part` 조각들)에서 작업 폴더의 파일·미디어 링크를 모은다.
pub(super) fn links_many(
    roots: &[PathBuf],
    recent_dirs: &[PathBuf],
    texts: &[(&str, bool)],
    show_media: bool,
    epoch: u64,
    seq: u64,
) -> Vec<FileLink> {
    if roots.is_empty() {
        return Vec::new();
    }
    let mut files: Vec<FileLink> = Vec::new();
    for &(text, allow_non_media_links) in texts {
        if !text.contains('.') && !text.contains(']') {
            continue;
        }
        collect_links(roots, recent_dirs, text, allow_non_media_links, show_media, epoch, seq, &mut files);
    }
    files
}

/// 단일 텍스트에서 작업 폴더의 파일·미디어 링크를 모은다.
pub(super) fn links(roots: &[PathBuf], recent_dirs: &[PathBuf], text: &str, show_media: bool, epoch: u64, seq: u64) -> Vec<FileLink> {
    links_many(roots, recent_dirs, &[(text, true)], show_media, epoch, seq)
}

#[allow(clippy::too_many_arguments)]
fn collect_links(
    roots: &[PathBuf],
    recent_dirs: &[PathBuf],
    text: &str,
    allow_non_media_links: bool,
    show_media: bool,
    epoch: u64,
    seq: u64,
    files: &mut Vec<FileLink>,
) {
    let mut add = |raw: &str, media_only: bool| -> bool {
        let media_only = media_only || !allow_non_media_links;
        for path in candidate_paths(raw) {
            let detected = media_type_for_path(&path);
            if media_only && detected.is_none() {
                continue;
            }
            let Some(name) = path.file_name().and_then(|name| name.to_str()) else {
                continue;
            };
            let max_bytes = detected
                .map(|(mime, _)| max_bytes_for_media(mime))
                .unwrap_or(MAX_FILE_BYTES);
            let Some((resolved, size)) = resolve_file(roots, recent_dirs, &path, max_bytes) else {
                continue;
            };
            if files.iter().any(|file| file.path == resolved) {
                return true;
            }
            let (image, media) = match detected.filter(|_| show_media) {
                Some((media_type, MediaKind::Image)) => (
                    Some(ImageMeta {
                        id: format!("file-{epoch}-{seq}-{}", files.len()),
                        media_type: media_type.into(),
                        bytes: size as usize,
                        source: Some(display_source(raw, &path)),
                    }),
                    None,
                ),
                Some((media_type, MediaKind::Video | MediaKind::Audio | MediaKind::Pdf)) => {
                    // 영상·오디오·PDF는 실제 헤더가 맞을 때만 미리보기 메타를 붙인다(가짜 확장자 파일은 일반 다운로드로 둔다).
                    if open_verified_media(roots, &resolved, media_type, max_bytes).is_some() {
                        (
                            None,
                            Some(ImageMeta {
                                id: format!("file-{epoch}-{seq}-{}", files.len()),
                                media_type: media_type.into(),
                                bytes: size as usize,
                                source: Some(display_source(raw, &path)),
                            }),
                        )
                    } else if media_only {
                        continue;
                    } else {
                        (None, None)
                    }
                }
                None => (None, None),
            };
            files.push(FileLink { name: name.to_string(), path: resolved, image, media });
            return true;
        }
        false
    };

    // 링크의 표시 이름이나 코드 블록 속 예시 경로는 첨부로 해석하지 않는다.
    // pulldown-cmark는 `[`/`]`/`(` 따위에서 `Event::Text`를 여러 조각으로 나누므로, 연속된 평문은 이어 붙여서 본다.
    let mut nested = 0;
    let mut prose_buf = String::new();
    let flush_prose = |buf: &mut String, add: &mut dyn FnMut(&str, bool) -> bool| {
        if !buf.is_empty() {
            scan_prose(buf, add);
            buf.clear();
        }
    };
    for event in Parser::new(text) {
        if !matches!(event, Event::Text(_)) {
            flush_prose(&mut prose_buf, &mut add);
        }
        match &event {
            Event::Start(Tag::Link { dest_url, .. } | Tag::Image { dest_url, .. }) => {
                let image_tag = matches!(event, Event::Start(Tag::Image { .. }));
                add(dest_url, image_tag);
                nested += 1;
            }
            Event::Start(Tag::CodeBlock(_)) => nested += 1,
            Event::End(TagEnd::Link | TagEnd::Image | TagEnd::CodeBlock) => nested -= 1,
            Event::Html(raw) | Event::InlineHtml(raw) if nested == 0 => {
                for src in html_media_srcs(raw) {
                    add(&src, true);
                }
            }
            Event::Code(code) if nested == 0 => {
                let trimmed = trim_delimiters(code);
                if !add(trimmed, true) {
                    scan_prose(code, &mut add);
                }
            }
            Event::Text(prose) if nested == 0 => {
                prose_buf.push_str(prose);
            }
            _ => {}
        }
    }
    flush_prose(&mut prose_buf, &mut add);
}

fn display_source(raw: &str, normalized: &Path) -> String {
    let trimmed = raw.trim();
    if starts_with_ignore_ascii_case(trimmed, "file://") {
        return normalized.to_string_lossy().into_owned();
    }
    if let Some(rest) = trimmed.strip_prefix("sandbox:") {
        return percent_decode_str(rest.split(['#', '?']).next().unwrap_or(rest))
            .decode_utf8()
            .map(|s| s.into_owned())
            .unwrap_or_else(|_| normalized.to_string_lossy().into_owned());
    }
    percent_decode_str(trimmed.split(['#', '?']).next().unwrap_or(trimmed))
        .decode_utf8()
        .map(|s| s.into_owned())
        .unwrap_or_else(|_| trimmed.to_string())
}

const LEAD_DELIMS: &[char] = &['(', '[', '{', '<', '"', '\'', '「', '『', '【', '《', '*', '_', '~', '`'];
const TRAIL_DELIMS: &[char] = &[')', ']', '}', '>', ',', '.', ';', ':', '!', '?', '"', '\'', '」', '』', '】', '》', '*', '_', '~', '`'];

fn trim_delimiters(s: &str) -> &str {
    s.trim().trim_start_matches(LEAD_DELIMS).trim_end_matches(TRAIL_DELIMS)
}

/// `<img src="...">`, `<video src="...">`, `<audio src="...">`, `<source src="...">`에서 `src` 값을 뽑는다.
fn html_media_srcs(raw: &str) -> Vec<String> {
    let mut out = Vec::new();
    let lower = raw.to_ascii_lowercase();
    let mut at = 0;
    while let Some(rel) = lower[at..].find('<') {
        let start = at + rel;
        let Some(end_rel) = lower[start..].find('>') else { break };
        let end = start + end_rel;
        let tag_lower = &lower[start + 1..end];
        let tag_raw = &raw[start + 1..end];
        let name = tag_lower.split_whitespace().next().unwrap_or("");
        if matches!(name, "img" | "video" | "audio" | "source") {
            if let Some(src) = attr_value(tag_raw, tag_lower, "src") {
                out.push(src.to_string());
            }
        }
        at = end + 1;
    }
    out
}

fn attr_value<'a>(raw: &'a str, lower: &str, name: &str) -> Option<&'a str> {
    let needle = format!("{name}=");
    let pos = lower.find(&needle)?;
    let rest = raw[pos + needle.len()..].trim_start();
    if let Some(q) = rest.chars().next().filter(|&c| c == '"' || c == '\'') {
        let end = rest[1..].find(q)?;
        Some(&rest[1..1 + end])
    } else {
        Some(rest.split_whitespace().next().unwrap_or(""))
    }
}

/// 평문에서 공백 포함 마크다운 링크·따옴표 경로·한글 조사/기호가 붙은 미디어 경로 후보를 뽑는다.
fn scan_prose(prose: &str, add: &mut dyn FnMut(&str, bool) -> bool) {
    // 1) `<>` 없이 공백이 있어 pulldown-cmark가 링크로 못 묶은 `[...](path with spaces.png)` / `![...](...)`.
    let mut at = 0;
    while let Some(rel) = prose[at..].find("](") {
        let open = at + rel + 2;
        if let Some(close_rel) = prose[open..].find(')') {
            let inner = prose[open..open + close_rel].trim();
            if !inner.is_empty() && !inner.contains('\n') {
                add(inner, true);
            }
            at = open + close_rel + 1;
        } else {
            break;
        }
    }

    // 2) 따옴표(`"..."`, `'...'`)로 감싼 경로(공백 포함 가능).
    for quote in ['"', '\''] {
        let mut rest = prose;
        while let Some((_, after)) = rest.split_once(quote) {
            let Some((inside, tail)) = after.split_once(quote) else { break };
            if !inside.is_empty() && !inside.contains('\n') && inside.contains('.') {
                add(inside, true);
            }
            rest = tail;
        }
    }

    // 3) 공백 단위 낱말(앞뒤 구두점·`라벨:경로`·한글 조사/괄호 접미사 분리).
    for word in prose.split_whitespace() {
        let cleaned = trim_delimiters(word);
        if cleaned.is_empty() || !cleaned.contains('.') {
            continue;
        }
        if add(cleaned, true) {
            continue;
        }
        // `경로:shots/a.png`, `file=shots/a.png`, `->shots/a.png`처럼 앞에 라벨이 붙은 경우.
        let mut bases = vec![cleaned];
        if !starts_with_ignore_ascii_case(cleaned, "file://")
            && !starts_with_ignore_ascii_case(cleaned, "http://")
            && !starts_with_ignore_ascii_case(cleaned, "https://")
            && !is_windows_drive_path(cleaned)
        {
            for sep in [':', '=', '>'] {
                if let Some((_, rhs)) = cleaned.split_once(sep) {
                    let rhs = trim_delimiters(rhs);
                    if !rhs.is_empty() && rhs.contains('.') {
                        bases.push(rhs);
                    }
                }
            }
        }
        for base in bases {
            if add(base, true) {
                break;
            }
            if let Some(prefix) = trim_after_media_ext(base) {
                if add(prefix, true) {
                    break;
                }
            }
        }
    }
}

/// `shots/demo.png를`, `shots/demo.mp4(10초)`, `a.jpg에서`처럼 지원 미디어 확장자 뒤에
/// 조사·괄호·기호가 붙어 있으면 확장자 끝까지 잘라 돌려준다.
fn trim_after_media_ext(token: &str) -> Option<&str> {
    let lower = token.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'.' {
            let ext_start = i + 1;
            let mut ext_end = ext_start;
            while ext_end < bytes.len() && bytes[ext_end].is_ascii_alphanumeric() {
                ext_end += 1;
            }
            let ext = &lower[ext_start..ext_end];
            if ext_end > ext_start && media_type_for_ext(ext).is_some() {
                // 확장자 뒤가 비어 있거나 경로 문자(`/`·`\`·`.`·`-`·`_`·ASCII 영숫자)가 아니면 여기서 끝난다.
                let next = token[ext_end..].chars().next();
                if next.is_some_and(|c| !c.is_ascii_alphanumeric() && !matches!(c, '/' | '\\' | '.' | '-' | '_')) {
                    return Some(&token[..ext_end]);
                }
            }
            i = ext_end;
        } else {
            i += 1;
        }
    }
    None
}

/// 텍스트(도구 인자·이미지 출처 등)에서 허용 루트 안의 디렉터리 힌트를 뽑는다.
pub(super) fn hint_dir(roots: &[PathBuf], raw: &str) -> Option<PathBuf> {
    if roots.is_empty() {
        return None;
    }
    for path in candidate_paths(raw) {
        let candidates: Vec<PathBuf> = if path.is_absolute() {
            vec![path]
        } else {
            roots.iter().map(|r| r.join(&path)).collect()
        };
        for cand in candidates {
            let Ok(canon) = fs::canonicalize(&cand) else { continue };
            if !within_roots(roots, &canon) {
                continue;
            }
            if canon.is_dir() {
                return Some(canon);
            }
            if let Some(parent) = canon.parent() {
                if within_roots(roots, parent) {
                    return Some(parent.to_path_buf());
                }
            }
        }
    }
    None
}

fn read_bounded(roots: &[PathBuf], raw_path: &Path, max_bytes: u64) -> Option<Vec<u8>> {
    let (path, _) = check_regular_file(roots, raw_path, max_bytes)?;
    let file = open_nofollow(&path)?;
    if !file.metadata().ok()?.is_file() {
        return None;
    }
    let mut bytes = Vec::new();
    file.take(max_bytes + 1).read_to_end(&mut bytes).ok()?;
    (bytes.len() as u64 <= max_bytes).then_some(bytes)
}

pub(super) fn read(roots: &[PathBuf], link: &FileLink) -> Option<Vec<u8>> {
    let max = link
        .preview_meta()
        .map(|m| max_bytes_for_media(&m.media_type))
        .unwrap_or(MAX_FILE_BYTES);
    read_bounded(roots, &link.path, max)
}

/// 전사 JSONL 파일 앞·뒤에서 실제 CLI 작업 폴더(`cwd`)를 가볍게 읽어 온다.
pub(super) fn transcript_cwd(path: &Path) -> Option<String> {
    let mut file = File::open(path).ok()?;
    let len = file.metadata().ok()?.len();
    let probe = |buf: &[u8]| -> Option<String> {
        let text = String::from_utf8_lossy(buf);
        let mut found = None;
        for line in text.lines() {
            let line = line.trim();
            if !line.starts_with('{') || !line.contains("\"cwd\"") {
                continue;
            }
            let Ok(v) = serde_json::from_str::<serde_json::Value>(line) else { continue };
            let cwd = v
                .get("cwd")
                .and_then(serde_json::Value::as_str)
                .or_else(|| v.pointer("/payload/cwd").and_then(serde_json::Value::as_str));
            if let Some(c) = cwd.map(str::trim).filter(|c| !c.is_empty()) {
                found = Some(c.to_string());
            }
        }
        found
    };
    const CHUNK: u64 = 16 * 1024;
    if len > CHUNK {
        let mut tail = Vec::new();
        if file.seek(SeekFrom::Start(len - CHUNK)).is_ok() && file.read_to_end(&mut tail).is_ok() {
            if let Some(cwd) = probe(&tail) {
                return Some(cwd);
            }
        }
    }
    let mut head = Vec::new();
    file.seek(SeekFrom::Start(0)).ok()?;
    file.take(CHUNK).read_to_end(&mut head).ok()?;
    probe(&head)
}

#[cfg(test)]
mod tests {
    use super::*;

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR";
    const MP4: &[u8] = b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00";
    const WEBM: &[u8] = b"\x1a\x45\xdf\xa3\x9f\x42\x86\x81\x01";
    const MP3: &[u8] = b"ID3\x03\x00\x00\x00\x00\x00\x00";
    const PDF: &[u8] = b"%PDF-1.7\n1 0 obj\n<<>>\nendobj\n";
    const SVG: &[u8] = b"<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"10\" height=\"10\"></svg>";

    #[test]
    fn extracts_file_urls_korean_particles_spaces_and_multimedia() {
        let dir = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(dir.path()).unwrap();
        fs::create_dir_all(root.join("shots")).unwrap();
        let img = root.join("shots/my shot.png");
        let vid = root.join("shots/demo.mp4");
        let webm = root.join("shots/clip.webm");
        let aud = root.join("shots/voice.mp3");
        let pdf = root.join("shots/report.pdf");
        let svg = root.join("shots/diagram.svg");
        fs::write(&img, PNG).unwrap();
        fs::write(&vid, MP4).unwrap();
        fs::write(&webm, WEBM).unwrap();
        fs::write(&aud, MP3).unwrap();
        fs::write(&pdf, PDF).unwrap();
        fs::write(&svg, SVG).unwrap();

        let file_url = Url::from_file_path(&img).unwrap().to_string();
        let text = format!(
            "[캡처]({file_url}#L1) · shots/demo.mp4를 확인해줘 · 경로:shots/clip.webm(3초) · `shots/voice.mp3` · [보고서](shots/report.pdf) · <img src=\"shots/diagram.svg\">"
        );
        let found = links(&[root.clone()], &[], &text, true, 1, 2);
        let names: Vec<&str> = found.iter().map(|f| f.name.as_str()).collect();
        assert_eq!(names, ["my shot.png", "demo.mp4", "clip.webm", "voice.mp3", "report.pdf", "diagram.svg"]);
        assert_eq!(found[0].image.as_ref().unwrap().media_type, "image/png");
        assert_eq!(found[1].media.as_ref().unwrap().media_type, "video/mp4");
        assert_eq!(found[2].media.as_ref().unwrap().media_type, "video/webm");
        assert_eq!(found[3].media.as_ref().unwrap().media_type, "audio/mpeg");
        assert_eq!(found[4].media.as_ref().unwrap().media_type, "application/pdf");
        assert_eq!(found[5].image.as_ref().unwrap().media_type, "image/svg+xml");
        assert!(found[1].open_media(&[root.clone()]).is_some());
    }

    #[test]
    fn resolves_relative_paths_with_spaces_quotes_and_recent_dirs() {
        let dir = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(dir.path()).unwrap();
        let sub = root.join("out/renders");
        fs::create_dir_all(&sub).unwrap();
        fs::write(sub.join("final frame.png"), PNG).unwrap();
        fs::write(sub.join("preview.mp4"), MP4).unwrap();

        let text = "완성본 ![프레임](out/renders/final frame.png) 와 \"preview.mp4\" 확인!";
        let found = links(&[root], &[sub], text, true, 1, 1);
        let names: Vec<&str> = found.iter().map(|f| f.name.as_str()).collect();
        assert_eq!(names, ["final frame.png", "preview.mp4"]);
    }

    #[test]
    fn parses_http_byte_ranges() {
        assert_eq!(parse_http_range("bytes=0-1", 100), Some(HttpRange::Range(0, 1)));
        assert_eq!(parse_http_range("bytes=10-", 100), Some(HttpRange::Range(10, 99)));
        assert_eq!(parse_http_range("bytes=0-", MEDIA_RANGE_CHUNK * 3), Some(HttpRange::Range(0, MEDIA_RANGE_CHUNK - 1)));
        assert_eq!(parse_http_range("bytes=-10", 100), Some(HttpRange::Range(90, 99)));
        assert_eq!(parse_http_range("bytes=100-", 100), Some(HttpRange::Unsatisfiable));
        assert_eq!(parse_http_range("bytes=5-2", 100), Some(HttpRange::Unsatisfiable));
        assert_eq!(parse_http_range("bytes=0-1, 2-3", 100), None);
    }
}
