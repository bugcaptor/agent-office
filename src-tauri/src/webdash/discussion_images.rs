// src-tauri/src/webdash/discussion_images.rs
//
// 토의 발언에 적힌 작업 폴더 그림(미리보기). 웹 상태판 토의 화면과 앱 속기록 탭이 함께 쓴다.
// 대화 로그의 파일 링크 규칙(`files::links`)을 그대로 따른다: 그림 표기·링크·코드 조각·본문 낱말에 나온
// 그림 경로 가운데 토의 폴더 안에 실제로 있는 파일만. 토의 폴더가 없으면 참가자가 여는 책상 뿌리(`~/AgentOffice`).
use std::path::{Path, PathBuf};

use serde::Serialize;

use super::files;
use crate::types::Discussion;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DiscussionImage {
    /// 발언 안 링크 순번(`read`에 그대로 넘긴다).
    pub n: usize,
    /// 글에 적힌 경로.
    pub source: String,
    pub media_type: String,
}

/// 그림 경로를 푸는 폴더. 홈처럼 공유할 작업 폴더가 아니면 None.
pub(crate) fn root(d: &Discussion) -> Option<PathBuf> {
    let desk = crate::session::manager::desk_root();
    files::working_root(d.cwd.as_deref().unwrap_or(&desk))
}

pub(crate) fn list(root: &Path, text: &str) -> Vec<DiscussionImage> {
    files::links(root, text, true, 0, 0)
        .into_iter()
        .enumerate()
        .filter_map(|(n, link)| {
            let image = link.image?;
            Some(DiscussionImage { n, source: image.source.unwrap_or(link.name), media_type: image.media_type })
        })
        .collect()
}

/// `list`가 준 순번의 그림(형식, 바이트). 바이트가 형식과 맞지 않으면 None.
pub(crate) fn read(root: &Path, text: &str, n: usize) -> Option<(String, Vec<u8>)> {
    let link = files::links(root, text, true, 0, 0).into_iter().nth(n)?;
    let bytes = link.read_image(root)?;
    Some((link.image?.media_type, bytes))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR";

    #[test]
    fn lists_and_reads_images_inside_the_discussion_folder() {
        let dir = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(dir.path()).unwrap();
        fs::create_dir(root.join("shots")).unwrap();
        fs::write(root.join("shots/a.png"), PNG).unwrap();
        fs::write(root.join("notes.md"), "x").unwrap();
        fs::write(root.join("fake.png"), "not a png").unwrap();
        let text = "[메모](notes.md) 시안은 ![첫 화면](shots/a.png) 와 `fake.png`, 없는 gone.png, ../escape.png";

        let images = list(&root, text);
        assert_eq!(images.len(), 2, "{images:?}");
        assert_eq!(images[0], DiscussionImage { n: 1, source: "shots/a.png".into(), media_type: "image/png".into() });
        assert_eq!(images[1].source, "fake.png");

        let (media, bytes) = read(&root, text, 1).unwrap();
        assert_eq!((media.as_str(), bytes.as_slice()), ("image/png", PNG));
        // 그림이 아닌 링크·형식이 어긋난 파일·없는 순번은 내주지 않는다.
        assert!(read(&root, text, 0).is_none());
        assert!(read(&root, text, 2).is_none());
        assert!(read(&root, text, 9).is_none());
    }
}
