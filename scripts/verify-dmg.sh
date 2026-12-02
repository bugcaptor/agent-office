#!/usr/bin/env bash
#
# 릴리즈 DMG 안의 앱 서명을 검사한다(CI 릴리즈 워크플로와 release-mac-local.mjs가 같이 쓴다).
#   scripts/verify-dmg.sh <파일.dmg> [--require-cert]
# --require-cert: DR이 `certificate root = H"…"`(인증서 서명)가 아니면 실패.
# DMG만 구우면 tauri가 끝에 bundle/macos/*.app을 지우므로 DMG를 마운트해서 본다.
set -euo pipefail

DMG="${1:?사용법: verify-dmg.sh <파일.dmg> [--require-cert]}"
REQUIRE_CERT=0
[ "${2:-}" = "--require-cert" ] && REQUIRE_CERT=1

MNT="$(mktemp -d)"
hdiutil attach -nobrowse -readonly -mountpoint "$MNT" "$DMG" >/dev/null
trap 'hdiutil detach "$MNT" >/dev/null 2>&1 || true; rmdir "$MNT" 2>/dev/null || true' EXIT

APP="$MNT/agent-office.app"
codesign -dv --verbose=2 "$APP" 2>&1 | grep -E '^(Identifier|Authority|Signature)' || true
DR="$(codesign -d -r- "$APP" 2>&1 | grep designated || true)"
echo "$DR"
lipo -archs "$APP/Contents/MacOS/agent-office"
codesign --verify --deep --strict "$APP"

if [ "$REQUIRE_CERT" = 1 ] && ! grep -q 'certificate root' <<<"$DR"; then
  echo "오류: 인증서 서명이 붙지 않았습니다(DR이 certificate root 형태가 아님)." >&2
  exit 1
fi
