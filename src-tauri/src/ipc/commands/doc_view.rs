// src-tauri/src/ipc/commands/doc_view.rs
//
// Markdown 미리보기의 "브라우저로 열기" 버튼.
// 디스크의 파일을 `agent-office md`와 같은 변환기로 캐시에 쓰고 바로 opener로
// 연다 — 앱 안이므로 요청 폴더(`doc-view/open/`)를 거치지 않는다. 편집 중 버퍼는
// 받지 않는다(결과가 파일과 어긋나지 않게).

use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

use crate::doc_view;

/// `root` 아래 `rel_path`(작업 폴더 경계 검증)를 변환해 캐시 HTML 경로를 돌려준다.
fn render_for_preview(data_dir: &Path, root: &str, rel_path: &str) -> Result<PathBuf, String> {
    let (_canon_root, source) = crate::markdown::resolve_within_root(root, rel_path)?;
    if !source.is_file() || !doc_view::has_markdown_extension(&source) {
        return Err(format!("not-a-markdown-file: {rel_path}"));
    }
    doc_view::render_to_cache(data_dir, &source)
}

#[tauri::command(rename_all = "camelCase")]
pub async fn doc_view_open(app: AppHandle, root: String, rel_path: String) -> Result<(), String> {
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let html = render_for_preview(&data_dir, &root, &rel_path)?;
    app.opener()
        .open_path(html.to_string_lossy().into_owned(), None::<&str>)
        .map_err(|e| format!("open-failed: {rel_path} ({e})"))
}

/// 토의 결정 메모를 같은 변환기로 바꿔 브라우저로 연다. 경로는 토의 id로만 정한다.
fn render_discussion_memo(data_dir: &Path, store: &crate::persistence::discussion_store::DiscussionStore, id: &str) -> Result<PathBuf, String> {
    doc_view::render_to_cache(data_dir, &store.existing_memo_path(id)?)
}

#[tauri::command(rename_all = "camelCase")]
pub async fn open_discussion_memo(app: AppHandle, app_state: tauri::State<'_, crate::state::AppState>, id: String) -> Result<(), String> {
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let html = render_discussion_memo(&data_dir, &app_state.discussion_store, &id)?;
    app.opener()
        .open_path(html.to_string_lossy().into_owned(), None::<&str>)
        .map_err(|e| format!("open-failed: {id} ({e})"))
}

/// 토의 속기록 내보내기. 렌더러가 엮은 Markdown을 같은 변환기로 바꿔 `doc-view/discussion-transcript-<id>.html`에
/// 쓴다. 원본 .md는 남기지 않는 임시 HTML이라 다른 문서 캐시처럼 7일 뒤 부팅 청소가 지운다. 다시 내보내면 덮어쓴다.
fn render_discussion_transcript(data_dir: &Path, id: &str, markdown: &str) -> Result<PathBuf, String> {
    if !crate::persistence::work_inbox::valid_task_id(id) {
        return Err("discussion-transcript-invalid-id".into());
    }
    // 원본 파일이 없으므로 HTML 자신을 원본 자리에 둔다(머리 링크·상대 경로 기준).
    let html_path = doc_view::cache_dir(data_dir).join(format!("discussion-transcript-{id}.html"));
    crate::persistence::durable::write_atomic(&html_path, doc_view::render_document(&html_path, markdown).as_bytes())
        .map_err(|e| format!("failed to write {}: {e}", html_path.display()))?;
    Ok(html_path)
}

#[tauri::command(rename_all = "camelCase")]
pub async fn open_discussion_transcript(app: AppHandle, id: String, markdown: String) -> Result<(), String> {
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let html = render_discussion_transcript(&data_dir, &id, &markdown)?;
    app.opener()
        .open_path(html.to_string_lossy().into_owned(), None::<&str>)
        .map_err(|e| format!("open-failed: {id} ({e})"))
}

/// 속기록 발언에 딸린 그림 목록. 그림이 있는 발언만 `{ index, images: [{ n, source, mediaType }] }`로.
/// 이 머신에 없는 토의(다른 머신 토의 탭)나 폴더를 쓸 수 없으면 빈 목록이다.
fn discussion_image_list(store: &crate::persistence::discussion_store::DiscussionStore, id: &str) -> Vec<serde_json::Value> {
    use crate::webdash::discussion_images;
    let Some(d) = store.load().ok().and_then(|all| all.into_iter().find(|d| d.id == id)) else { return Vec::new() };
    let roots = discussion_images::roots(&d);
    if roots.is_empty() {
        return Vec::new();
    }
    d.transcript
        .iter()
        .enumerate()
        .filter_map(|(index, u)| {
            let images = discussion_images::list(&roots, &u.text);
            (!images.is_empty()).then(|| serde_json::json!({ "index": index, "images": images }))
        })
        .collect()
}

#[tauri::command(rename_all = "camelCase")]
pub async fn discussion_images(app_state: tauri::State<'_, crate::state::AppState>, id: String) -> Result<Vec<serde_json::Value>, String> {
    let dir = app_state.app_data_dir.clone();
    tokio::task::spawn_blocking(move || discussion_image_list(&crate::persistence::discussion_store::DiscussionStore::new(dir), &id))
        .await
        .map_err(|e| e.to_string())
}

/// 속기록 그림 하나(`data:` URL). 지워졌거나 형식이 어긋나면 None.
#[tauri::command(rename_all = "camelCase")]
pub async fn discussion_image(app_state: tauri::State<'_, crate::state::AppState>, id: String, index: usize, n: usize) -> Result<Option<String>, String> {
    use base64::Engine;
    let dir = app_state.app_data_dir.clone();
    let found = tokio::task::spawn_blocking(move || {
        let store = crate::persistence::discussion_store::DiscussionStore::new(dir);
        let d = store.load().ok()?.into_iter().find(|d| d.id == id)?;
        let roots = crate::webdash::discussion_images::roots(&d);
        crate::webdash::discussion_images::read(&roots, &d.transcript.get(index)?.text, n)
    })
    .await
    .map_err(|e| e.to_string())?;
    Ok(found.map(|(media, bytes)| format!("data:{media};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes))))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn renders_the_saved_file_into_the_cache() {
        let work = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();
        fs::create_dir(work.path().join("docs")).unwrap();
        fs::write(work.path().join("docs/plan.md"), "# Plan\n\nbody\n").unwrap();
        let root = work.path().to_string_lossy().into_owned();

        let html = render_for_preview(data.path(), &root, "docs/plan.md").unwrap();

        let source = fs::canonicalize(work.path().join("docs/plan.md")).unwrap();
        assert_eq!(html, doc_view::cache_path(data.path(), &source));
        let body = fs::read_to_string(&html).unwrap();
        assert!(body.contains("<title>Plan</title>"), "{body}");
    }

    #[test]
    fn renders_a_discussion_transcript_into_a_temporary_cache_file() {
        let data = tempfile::tempdir().unwrap();
        assert_eq!(render_discussion_transcript(data.path(), "../x", "# T").unwrap_err(), "discussion-transcript-invalid-id");

        let html = render_discussion_transcript(data.path(), "d1", "# 속기록: 주제\n\n<script>alert(1)</script>본문\n").unwrap();
        assert_eq!(html.parent().unwrap(), doc_view::cache_dir(data.path()));
        let body = fs::read_to_string(&html).unwrap();
        assert!(body.contains("<title>속기록: 주제</title>"), "{body}");
        assert!(!body.contains("alert(1)"), "{body}");
        // 다시 내보내면 같은 파일을 덮어쓴다.
        assert_eq!(render_discussion_transcript(data.path(), "d1", "# v2\n").unwrap(), html);
        assert!(fs::read_to_string(&html).unwrap().contains("<title>v2</title>"));
        // 원본 .md는 남기지 않는다.
        assert!(fs::read_dir(doc_view::cache_dir(data.path())).unwrap().all(|e| e.unwrap().path().extension().is_some_and(|x| x == "html")));
    }

    #[test]
    fn renders_a_discussion_memo_by_id() {
        use crate::persistence::discussion_store::DiscussionStore;
        let data = tempfile::tempdir().unwrap();
        let store = DiscussionStore::new(data.path().to_path_buf());
        let missing = render_discussion_memo(data.path(), &store, "d1").unwrap_err();
        assert_eq!(missing, "discussion-memo-not-found");
        assert_eq!(render_discussion_memo(data.path(), &store, "../d1").unwrap_err(), "discussion-memo-invalid-id");
        let memo = crate::persistence::discussion_store::memo_path(data.path(), "d1").unwrap();
        fs::create_dir_all(memo.parent().unwrap()).unwrap();
        fs::write(&memo, "# 결정 메모: 저장 형식\n\n## 결론\n\n하나로\n").unwrap();

        let html = render_discussion_memo(data.path(), &store, "d1").unwrap();

        assert_eq!(html, doc_view::cache_path(data.path(), &memo));
        let body = fs::read_to_string(&html).unwrap();
        assert!(body.contains("<title>결정 메모: 저장 형식</title>"), "{body}");
    }

    #[test]
    fn rejects_paths_outside_root_and_non_markdown_files() {
        let outer = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();
        let work = outer.path().join("work");
        fs::create_dir(&work).unwrap();
        fs::write(outer.path().join("secret.md"), "# secret").unwrap();
        fs::write(work.join("notes.txt"), "plain").unwrap();
        let root = work.to_string_lossy().into_owned();

        let outside = render_for_preview(data.path(), &root, "../secret.md").unwrap_err();
        assert!(outside.starts_with("path-outside-root"), "{outside}");
        let plain = render_for_preview(data.path(), &root, "notes.txt").unwrap_err();
        assert!(plain.starts_with("not-a-markdown-file"), "{plain}");
        let missing = render_for_preview(data.path(), &root, "gone.md").unwrap_err();
        assert!(missing.starts_with("file-not-found"), "{missing}");
        assert!(!doc_view::cache_dir(data.path()).exists());
    }
}
