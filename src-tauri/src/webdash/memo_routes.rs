// src-tauri/src/webdash/memo_routes.rs
//
// 웹 상태판의 저장소 공유 메모(`crate::repo_memo::screen`). 호스트(연동이 없으면 이 머신)는 정본을 고치고,
// 연동 클라이언트의 웹은 호스트 사본을 읽고 쓰기를 올릴 쓰기(outbox)로 쌓는다 — 그 갈래는 `repo_memo`가 정한다.
// - `GET /api/memos`: 상태(`enabled`·`client`·`online`)와 저장소 목록(메모가 있는 것 + 캐릭터들이 쓰는 것).
// - `GET /api/memo?key=&name=&kind=&rev=`: 저장소 하나. `rev`가 지금과 같으면 `{same:true}`만. 항목 본문과
//   컨텍스트는 서버에서 정화한 HTML(`html`)을 함께 보낸다(페이지는 외부 스크립트를 싣지 않는다).
// - `POST /api/memo`: 쓰기 하나(`ScreenWrite`: `{key,name,kind,op,…,base?,force?}`). 쓴 사람은 `human@머신`.
use std::sync::Arc;

use axum::extract::{Json, Query, State};
use axum::routing::get;
use axum::Router;
use serde::Deserialize;
use serde_json::{json, Value};

use super::routes::Dash;
use crate::httpapi::{fail, ok};
use crate::repo_memo::screen::{self, RepoRef, ScreenWrite};

type Ctx = State<Arc<Dash>>;

pub(super) fn routes() -> Router<Arc<Dash>> {
    Router::new().route("/memos", get(overview)).route("/memo", get(read).post(write))
}

async fn overview(State(ctx): Ctx) -> Json<Value> {
    let chars = super::snapshot::character_repos(&ctx.ctl, &ctx.dash).await;
    let app_data = ctx.ctl.app_data_dir.clone();
    match tokio::task::spawn_blocking(move || screen::overview(&app_data, &chars)).await {
        Ok(o) => ok(json!(o)),
        Err(e) => fail(e.to_string()),
    }
}

#[derive(Deserialize)]
struct ReadQuery {
    key: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    kind: String,
    rev: Option<String>,
}

/// 화면 메모에 정화한 HTML을 붙인다.
fn with_html(memo: &screen::ScreenMemo) -> Value {
    let mut v = json!(memo);
    if let Some(c) = &memo.context {
        v["context"]["html"] = json!(super::markdown::render(&c.context.text));
    }
    if let Some(list) = v["entries"].as_array_mut() {
        for (item, e) in list.iter_mut().zip(&memo.entries) {
            item["html"] = json!(super::markdown::render(&e.entry.body));
        }
    }
    v
}

async fn read(State(ctx): Ctx, Query(q): Query<ReadQuery>) -> Json<Value> {
    let repo = RepoRef { key: q.key, name: q.name, kind: q.kind }.id();
    if repo.kind == "none" || repo.key.is_empty() {
        return fail(crate::repo_memo::NO_REPO);
    }
    let app_data = ctx.ctl.app_data_dir.clone();
    let rev = q.rev;
    let result = tokio::task::spawn_blocking(move || {
        let memo = screen::read(&app_data, &repo);
        if rev.as_deref() == Some(memo.rev.as_str()) {
            return json!({ "same": true, "rev": memo.rev });
        }
        with_html(&memo)
    })
    .await;
    match result {
        Ok(v) => ok(v),
        Err(e) => fail(e.to_string()),
    }
}

async fn write(State(ctx): Ctx, Json(req): Json<ScreenWrite>) -> Json<Value> {
    let app_data = ctx.ctl.app_data_dir.clone();
    match tokio::task::spawn_blocking(move || screen::write(&app_data, req, screen::human())).await {
        Ok(Ok(w)) => ok(json!(w)),
        Ok(Err(code)) => fail(code),
        Err(e) => fail(e.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn html_is_sanitized_per_entry_and_context() {
        let repo = crate::link::repos::RepoId { key: "k".into(), name: "n".into(), kind: "remote" };
        let entry = crate::repo_memo::Entry { id: "m-1".into(), title: "t".into(), summary: String::new(), updated_at: String::new(), updated_by: String::new(), body: "**b** <script>x</script>".into() };
        let memo = crate::repo_memo::RepoMemo {
            meta: crate::repo_memo::RepoMeta { key: "k".into(), name: "n".into(), kind: "remote".into() },
            context: Some(crate::repo_memo::Context { text: "# now".into(), updated_at: String::new(), updated_by: String::new() }),
            entries: vec![entry],
        };
        let status = screen::Status { enabled: true, client: false, online: true };
        let v = with_html(&screen::screen_memo(&repo, Some(memo), status));
        assert!(v["entries"][0]["html"].as_str().unwrap().contains("<strong>b</strong>"));
        assert!(!v["entries"][0]["html"].as_str().unwrap().contains("<script"));
        assert_eq!(v["context"]["html"], "<h1>now</h1>\n");
        assert_eq!(v["entries"][0]["id"], "m-1");
        assert!(v["entries"][0]["rev"].as_str().is_some_and(|r| r.len() == 16));
    }
}
