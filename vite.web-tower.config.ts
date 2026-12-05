// vite.web-tower.config.ts
//
// 웹 상태판 타워 번들(`web-tower` 엔트리). 앱과 같은 타워 모듈(`src/renderer/office/tower/`)과 Pixi를 스크립트 하나(IIFE)로
// 묶어 `src-tauri/web/gen/web-tower.js`에 둔다(git 추적 제외). webdash가 `include_str!`로 넣어 `/tower.js`로 서빙한다 —
// `src-tauri/build.rs`가 이 파일을 OUT_DIR로 옮기고, 아직 없으면 대체 파일을 쓴다(빌드 전 `cargo test`).
// 빌드 순서: `npm run build`(tsc → 앱 vite → 이 번들) 다음에 cargo. `npm run dev`도 먼저 이 번들을 만든다(predev).
// 그림 에셋(타워 아틀라스)은 생성 모듈에 data URL로 들어 있어 따로 서빙하지 않는다. 글꼴은 webdash가 `/fonts/`로 준다.
import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  resolve: {
    alias: {
      "@renderer": fileURLToPath(new URL("./src/renderer", import.meta.url)),
      "@shared": fileURLToPath(new URL("./src/shared", import.meta.url)),
    },
  },
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
  },
  publicDir: false,
  build: {
    outDir: fileURLToPath(new URL("./src-tauri/web/gen", import.meta.url)),
    emptyOutDir: true,
    target: "es2020",
    minify: true,
    sourcemap: false,
    // 상태판 CSP(`script-src 'self'`)에서 도는 고전 스크립트 하나. Pixi의 동적 import도 한 파일에 넣는다.
    lib: {
      entry: fileURLToPath(new URL("./src/renderer/webtower/main.ts", import.meta.url)),
      name: "AgentOfficeTowerBundle",
      formats: ["iife"],
      fileName: () => "web-tower.js",
    },
    rollupOptions: {
      output: { inlineDynamicImports: true },
    },
    chunkSizeWarningLimit: 2000,
  },
});
