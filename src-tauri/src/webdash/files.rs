//! 대화 로그에서 어시스턴트가 링크한 작업 폴더의 파일을 내려받는다.
use std::fs::{self, OpenOptions};
use std::io::Read;
use std::path::{Path, PathBuf};

use percent_encoding::percent_decode_str;
use pulldown_cmark::{Event, Parser, Tag, TagEnd};
use serde::Serialize;

use super::log::ImageMeta;
use crate::session::manager::{expand_tilde, home_dir};
use crate::session_log::agent_transcript::matches_image_type;

const MAX_FILE_BYTES: u64 = 24 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
pub(super) struct FileLink {
    pub(super) name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) image: Option<ImageMeta>,
    #[serde(skip)]
    path: PathBuf,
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

fn regular_file(root: &Path, path: &Path) -> Option<(PathBuf, u64)> {
    let path = fs::canonicalize(root.join(path)).ok()?;
    if !path.starts_with(root) {
        return None;
    }
    let info = fs::metadata(&path).ok()?;
    (info.is_file() && info.len() <= MAX_FILE_BYTES).then_some((path, info.len()))
}

pub(super) fn links(root: &Path, text: &str, show_images: bool, epoch: u64, seq: u64) -> Vec<FileLink> {
    let mut files: Vec<FileLink> = Vec::new();
    let mut add = |link: &str, image_only: bool| {
        let path = Path::new(link);
        if link.starts_with(r"\\") || link.starts_with("//") || (!path.is_absolute() && link.contains(':')) {
            return;
        }
        let media = image_type(path);
        if image_only && media.is_none() {
            return;
        }
        let Some(name) = path.file_name().and_then(|name| name.to_str()) else {
            return;
        };
        let Some((resolved, size)) = regular_file(root, path) else { return };
        if files.iter().all(|file| file.path != resolved) {
            let image = media.filter(|_| show_images).map(|media_type| ImageMeta {
                id: format!("file-{epoch}-{seq}-{}", files.len()),
                media_type: media_type.into(),
                bytes: size as usize,
                source: Some(link.to_string()),
            });
            files.push(FileLink { name: name.to_string(), path: resolved, image });
        }
    };

    // 링크의 표시 이름이나 코드 블록 속 예시 경로는 첨부로 해석하지 않는다.
    let mut nested = 0;
    for event in Parser::new(text) {
        match &event {
            Event::Start(Tag::Link { dest_url, .. } | Tag::Image { dest_url, .. }) => {
                let url = dest_url.split(['#', '?']).next().unwrap_or_default();
                if let Ok(path) = percent_decode_str(url.strip_prefix("sandbox:").unwrap_or(url)).decode_utf8() {
                    add(&path, matches!(event, Event::Start(Tag::Image { .. })));
                }
                nested += 1;
            }
            Event::Start(Tag::CodeBlock(_)) => nested += 1,
            Event::End(TagEnd::Link | TagEnd::Image | TagEnd::CodeBlock) => nested -= 1,
            Event::Code(path) if nested == 0 => add(path, true),
            Event::Text(prose) if nested == 0 => {
                for word in prose.split_whitespace() {
                    let path = word.trim_start_matches(['(', '"', '\'']).trim_end_matches([')', ',', '.', ';', '!', '"', '\'']);
                    add(path, true);
                }
            }
            _ => {}
        }
    }
    files
}

fn image_type(path: &Path) -> Option<&'static str> {
    match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        _ => None,
    }
}

impl FileLink {
    pub(super) fn read_image(&self, root: &Path) -> Option<Vec<u8>> {
        let media_type = &self.image.as_ref()?.media_type;
        let bytes = read(root, self)?;
        matches_image_type(media_type, &bytes).then_some(bytes)
    }
}

pub(super) fn read(root: &Path, link: &FileLink) -> Option<Vec<u8>> {
    let (path, _) = regular_file(root, &link.path)?;
    let mut open = OpenOptions::new();
    open.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        open.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let file = open.open(path).ok()?;
    if !file.metadata().ok()?.is_file() {
        return None;
    }
    let mut bytes = Vec::new();
    file.take(MAX_FILE_BYTES + 1).read_to_end(&mut bytes).ok()?;
    (bytes.len() as u64 <= MAX_FILE_BYTES).then_some(bytes)
}
