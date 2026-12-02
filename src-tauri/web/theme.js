// 화면 테마(자동·밝게·어둡게)는 이 브라우저에 저장한다. 첫 그림 전에 붙여 깜빡이지 않게 한다.
// CSP가 인라인 스크립트를 막으므로 따로 둔 파일이다(`<head>`에서 동기로 읽는다).
try { const t = localStorage.getItem("agent-office-web-dash-theme"); if (t === "light" || t === "dark") document.documentElement.dataset.theme = t; } catch (_) {}
