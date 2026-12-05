fn main() {
    web_tower();
    tauri_build::build()
}

/// 웹 상태판 저장소 탭의 타워 번들(`npm run build:web-tower` → `web/gen/web-tower.js`)을 OUT_DIR로 옮긴다.
/// 프런트를 아직 빌드하지 않았으면(새 클론의 `cargo test`·CI) 대신 짧은 대체 파일을 쓴다 — 웹은 그때 목록 보기로 남는다.
/// 빌드 순서: `npm run build`(tsc → vite → web-tower) 뒤에 cargo. `tauri build`·`tauri dev`는 앞 명령이 이 순서를 지킨다.
fn web_tower() {
    let src = std::path::Path::new("web/gen/web-tower.js");
    println!("cargo:rerun-if-changed={}", src.display());
    let out = std::path::PathBuf::from(std::env::var("OUT_DIR").expect("OUT_DIR")).join("web-tower.js");
    let body = std::fs::read_to_string(src).unwrap_or_else(|_| {
        "\"use strict\";window.AgentOfficeTower={missing:true};\n".to_string()
    });
    std::fs::write(&out, body).expect("write web-tower.js");
}
