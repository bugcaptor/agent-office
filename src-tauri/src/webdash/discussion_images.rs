// src-tauri/src/webdash/discussion_images.rs
//
// 토의 발언에 적힌 작업 폴더 미디어(그림·영상·오디오·PDF 미리보기). 웹 상태판 토의 화면과 앱 속기록 탭이 함께 쓴다.
// 대화 로그의 파일 링크 규칙(`files::links`)을 그대로 따른다: 미디어 표기·링크·코드 조각·본문 낱말에 나온
// 경로 가운데 토의 폴더 안에 실제로 있는 파일만. 토의 폴더가 없으면 참가자가 여는 책상 뿌리(`~/AgentOffice`).
use std::fs::File;
use std::path::PathBuf;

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

/// 미디어 경로를 푸는 허용 폴더들(토의 폴더 + git 루트). 홈처럼 공유할 작업 폴더가 아니면 빈 목록.
pub(crate) fn roots(d: &Discussion) -> Vec<PathBuf> {
    let desk = crate::session::manager::desk_root();
    let mut out = Vec::new();
    if let Some(root) = files::working_root(d.cwd.as_deref().unwrap_or(&desk)) {
        files::push_unique_root(&mut out, root.clone());
        if let Some(git) = files::git_root(&root) {
            files::push_unique_root(&mut out, git);
        }
    }
    out
}

pub(crate) fn list(roots: &[PathBuf], text: &str) -> Vec<DiscussionImage> {
    files::links(roots, &[], text, true, 0, 0)
        .into_iter()
        .enumerate()
        .filter_map(|(n, link)| {
            let meta = link.preview_meta()?;
            let media_type = meta.media_type.clone();
            let source = meta.source.clone().unwrap_or(link.name);
            Some(DiscussionImage { n, source, media_type })
        })
        .collect()
}

/// `list`가 준 순번의 미디어(형식, 바이트). 바이트가 형식과 맞지 않으면 None.
pub(crate) fn read(roots: &[PathBuf], text: &str, n: usize) -> Option<(String, Vec<u8>)> {
    let link = files::links(roots, &[], text, true, 0, 0).into_iter().nth(n)?;
    let bytes = link.read_image(roots)?;
    Some((link.preview_meta()?.media_type.clone(), bytes))
}

/// `list`가 준 순번의 미디어를 스트리밍·Range 응답용으로 연다.
pub(crate) fn open_media(roots: &[PathBuf], text: &str, n: usize) -> Option<(String, File, u64)> {
    let link = files::links(roots, &[], text, true, 0, 0).into_iter().nth(n)?;
    link.open_media(roots)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR";
    const MP4: &[u8] = b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00";

    #[test]
    fn lists_and_reads_images_inside_the_discussion_folder() {
        let dir = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(dir.path()).unwrap();
        fs::create_dir(root.join("shots")).unwrap();
        fs::write(root.join("shots/a.png"), PNG).unwrap();
        fs::write(root.join("shots/demo.mp4"), MP4).unwrap();
        fs::write(root.join("notes.md"), "x").unwrap();
        fs::write(root.join("fake.png"), "not a png").unwrap();
        let text = "[메모](notes.md) 시안은 ![첫 화면](shots/a.png) 와 `fake.png`, shots/demo.mp4를 참고, 없는 gone.png, ../escape.png";

        let roots = vec![root];
        let images = list(&roots, text);
        assert_eq!(images.len(), 3, "{images:?}");
        assert_eq!(images[0], DiscussionImage { n: 1, source: "shots/a.png".into(), media_type: "image/png".into() });
        assert_eq!(images[1].source, "fake.png");
        assert_eq!(images[2], DiscussionImage { n: 3, source: "shots/demo.mp4".into(), media_type: "video/mp4".into() });

        let (media, bytes) = read(&roots, text, 1).unwrap();
        assert_eq!((media.as_str(), bytes.as_slice()), ("image/png", PNG));
        let (vid_media, _, vid_len) = open_media(&roots, text, 3).unwrap();
        assert_eq!((vid_media.as_str(), vid_len), ("video/mp4", MP4.len() as u64));
        // 그림이 아닌 링크·형식이 어긋난 파일·없는 순번은 내주지 않는다.
        assert!(read(&roots, text, 0).is_none());
        assert!(read(&roots, text, 2).is_none());
        assert!(read(&roots, text, 9).is_none());
    }
}
