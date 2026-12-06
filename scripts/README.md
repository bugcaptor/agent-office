# scripts

프로젝트 빌드·설치·유지보수·화면 검증용 스크립트 모음.

| 스크립트 | 용도 |
| --- | --- |
| `build-and-run.sh` / `.cmd` / `.ps1` | 클론 직후 의존성 설치 + 개발 실행 또는 설치(`--install`) |
| `build-bundle.mjs` | Cargo 1.91+ 임시 빌드 디렉터리로 배포 번들 빌드 후 중간 캐시 자동 정리 |
| `sweep-target.mjs` | `src-tauri/target/`의 오래된 Rust 증분 빌드 캐시 정리(`pretauri` 훅) |
| `make-signing-cert.sh`, `sign-macos.sh` | macOS 자체 서명 인증서 생성 및 `.app` 서명·설치 |
| `bump-version.mjs` | 버전이 들어 있는 5개 파일 일괄 갱신 |
| `release.mjs` | 로컬 요약 노트를 담은 `vX.Y.Z` 주석 태그와 버전 올림 커밋을 만들어 GitHub에 푸시(릴리즈 워크플로 시작), `--check`로 태그·버전 일치 확인 |
| `release-mac-local.mjs` | CI macOS 빌드가 안 될 때 이 Mac에서 태그를 구워(필요하면 임시 worktree) 서명 확인 후 릴리즈 초안에 DMG를 올리고 게시 |
| `verify-dmg.sh` | 릴리즈 DMG를 마운트해 앱 서명·DR·아키텍처 확인(`--require-cert`), CI와 로컬이 같이 씀 |
| `release-notes.mjs` | 직전 태그 이후 커밋 요약 노트: `--local`은 claude -p→codex→Ollama→LM Studio, CI는 태그 메시지→API 키, 실패 시 커밋 제목 나열 |
| `tower-pixel.mjs` | `assets-src/tower/` 직접 작화 격자 검사·미리보기·타일 점검·아틀라스 생성 |
| `gui-shot.mjs` + `gui-steps/*.mjs` | Tauri 빌드 없이 앱 렌더러를 헤드리스 Chrome + 가짜 백엔드로 캡처 |
| `dash-shot.mjs`, `dash-files-shot.mjs`, `dash-memo-shot.mjs`, `dash-notify-shot.mjs`, `dash-pair-shot.mjs`, `dash-proposals-shot.mjs`, `dash-queue-shot.mjs`, `dash-repos-shot.mjs`, `dash-scripts-shot.mjs`, `dash-session-card-shot.mjs`, `dash-shell-shot.mjs`, `dash-tasks-shot.mjs`, `dash-tower-shot.mjs` | 웹 상태판 정적 페이지를 가짜 API로 캡처·검증 |

## 빌드 앤 런 (build-and-run.sh / .cmd / .ps1)

클론 직후 한 번에 실행하는 진입 스크립트. 요구사항(node·cargo) 점검 → 필요 시 `npm install` → 기본은 `npm run tauri dev`.

**macOS / Linux** (`npm start`):
```bash
./scripts/build-and-run.sh            # 바로 실행(개발 모드)
./scripts/build-and-run.sh --install  # macOS: 서명 + /Applications 설치, 그 외: build:bundle
./scripts/build-and-run.sh --help
```

**Windows** (`npm run start:win` / `npm run install:win`):
```powershell
.\scripts\build-and-run.cmd            # 바로 실행(개발 모드)
.\scripts\build-and-run.cmd --install  # NSIS 인스톨러 빌드 + %LOCALAPPDATA%\agent-office 설치 + 실행
```

## 번들 빌드와 캐시 청소 (build-bundle.mjs, sweep-target.mjs)

- **`build-bundle.mjs`** (`npm run build:bundle`): Cargo 1.91+의 `CARGO_BUILD_BUILD_DIR`을 임시 폴더로 지정해 `tauri build`를 실행한다. 번들 빌드에 성공하면 저장소 안의 개발·릴리즈 Rust 중간 캐시(`.fingerprint`, `deps`, `incremental` 등)를 정리하고 앱·인스톨러 산출물만 남긴다.
- **`sweep-target.mjs`** (`npm run sweep`, `npm run tauri`의 `pretauri` 훅): 개발 빌드 중 쌓이는 오래된 `incremental/` 디렉터리와(설치돼 있으면) `cargo-sweep`으로 `deps/` 잔존물을 정리한다.
  - `AGENT_OFFICE_SKIP_SWEEP=1`: 이번 빌드에서 청소 건너뛰기
  - `AGENT_OFFICE_SWEEP_DAYS=N`: 잔존물 기준 일수 (기본 `3`)

## 헤드리스 GUI 확인 (gui-shot.mjs)

Tauri 빌드 없이 앱 렌더러를 헤드리스 Chrome과 가짜 백엔드로 띄워 스크린샷을 남긴다. `--script`로 클릭·입력을 재현한다(예: `scripts/gui-steps/terminal.mjs`). 가짜 백엔드와 시나리오는 `src/renderer/guiHarness/`에 있다.

```bash
npm run gui:shot -- --scenario fresh,office,working --out /tmp/shots
npm run gui:shot -- --scenario working --script scripts/gui-steps/terminal.mjs
npm run gui:shot -- --scenario office --serve   # Vite 하네스 서버만 유지
```

## 웹 상태판 확인 (dash-*-shot.mjs)

`src-tauri/web/`의 정적 파일(`dash.html`, `dash.css`, `theme.js`, `dash.js`, `start.js`, `tasks.js`, `repos.js`, `shell.js`, `scripts.js`, `files.js`, `memo.js`, `proposals.js`, `boot.js`)을 가짜 HTTP API 서버로 띄워 헤드리스 Chrome으로 화면과 동작을 검증한다.

```bash
node scripts/dash-shot.mjs [출력 폴더]              # 캐릭터 목록·상세·스플릿뷰·권한·업무·머신 연동 전반
node scripts/dash-files-shot.mjs [출력 폴더]        # 파일 탭(업로드·머신 선택·기록·이어 보내기)
node scripts/dash-memo-shot.mjs [출력 폴더]         # 저장소 메모 시트(보기·편집·충돌 알림·삭제·컨텍스트·클라이언트 끊김)
node scripts/dash-notify-shot.mjs [출력 폴더]       # 데스크톱 알림·탭 제목 대기 수
node scripts/dash-pair-shot.mjs [출력 폴더]         # 기기 등록(초대 → 확인 코드 → 허용), 등급 표시, 거절·tailnet 거절 화면
node scripts/dash-proposals-shot.mjs [출력 폴더]    # 캐릭터 설정 제안 승인 카드(보기·조작·전체 등급별 동작)
node scripts/dash-queue-shot.mjs [출력 폴더]        # 업무 탭 작업 큐·트리거 표시(칩·상세·사용량 대기·처리 시간 제한)
node scripts/dash-repos-shot.mjs [출력 폴더]        # 저장소 탭(목록·상세·칸반·메모/스크립트/기록/변경·저장소로 시작·폰 목록→상세)
node scripts/dash-scripts-shot.mjs [출력 폴더]      # 다른 머신 캐릭터 화면의 저장소 스크립트 칸
node scripts/dash-session-card-shot.mjs [출력 폴더] # 업무 상세의 진행 세션 카드
node scripts/dash-shell-shot.mjs [출력 폴더]        # 셸 탭(머신 셸: 명령 제안·실행·출력 블록)
node scripts/dash-tasks-shot.mjs [출력 폴더]        # 업무 탭(저장소 묶음·일하는 중 띠·저장소 칸·시작 창·다른 머신 보드)
node scripts/dash-tower-shot.mjs [출력 폴더]        # 저장소 탭 타워(먼저 npm run build:web-tower, DASH_SCENE·DASH_REMOTE_SCENE 지원)
```

## 타워 풍경 점검

풍경 그림은 `assets-src/tower/`의 직접 작화 격자에서 만든다(규칙·도구 `node scripts/tower-pixel.mjs` — [assets-src/tower/README.md](../assets-src/tower/README.md)). 앱 화면으로 보는 단계:

```bash
# 풍경 하나: 시간대 4종·멀리 보기·층 가까이·옥상·땅
TOWER_SCENE=beach npm run gui:shot -- --scenario tower --script scripts/gui-steps/tower-scene.mjs --dpr 2 --size 1920x1200 --out /tmp/scene-beach
# 10종 × 시간대 4종을 한 장으로(scene-grid.png)
npm run gui:shot -- --scenario tower --script scripts/gui-steps/tower-scene-grid.mjs --dpr 1 --size 1280x900 --out /tmp/scene-grid
# 웹 타워: 접속 머신 풍경·연동 머신 건물 풍경
npm run build:web-tower && DASH_SCENE=castle DASH_REMOTE_SCENE=cruise node scripts/dash-tower-shot.mjs /tmp/dash-tower
```

## macOS 서명 (make-signing-cert.sh, sign-macos.sh)

macOS TCC 권한 프롬프트(사진·미디어 라이브러리·이동식 볼륨)가 **빌드할 때마다** 다시 뜨는 것을 막는다. 배경과 원리는 [docs/macos-signing.md](../docs/macos-signing.md)가 정본이고, 여기서는 조작법만 다룬다.

### 사용법

```bash
npm run cert:mac       # 자체 서명 인증서 생성 — 최초 1회
npm run install:mac    # 빌드 + 서명 + /Applications 에 설치
npm run build:mac      # 빌드 + 서명 (설치는 안 함, .app만)
npm run build:mac:dmg  # 배포용 DMG 빌드 (설치는 안 함) — 릴리스 산출물

tccutil reset All com.bugcaptor.agent-office   # 최초 1회, 애드혹 시절 잔재 청소
```

스크립트를 직접 부를 수도 있다:

```bash
./scripts/sign-macos.sh                      # 기본 경로의 번들에 서명
./scripts/sign-macos.sh --install            # 서명 후 설치까지
./scripts/sign-macos.sh path/to/some.app     # 경로 직접 지정
./scripts/sign-macos.sh --help
```

### 아이덴티티 선택 순서

1. 환경변수 `APPLE_SIGNING_IDENTITY`
2. 자체 서명 `Agent Office Local Signing` (`make-signing-cert.sh`가 만든 것)
3. `Apple Development` (Xcode 무료 인증서 — 이 경우에만 DR을 팀 ID `subject.OU` 기준으로 덮어씀)

인증서는 이름이 아니라 **SHA-1 해시로 지정**해 서명하므로, 로컬 서명은 키체인 신뢰 설정이 없어도 동작한다. 단, 릴리스 DMG(`npm run build:mac:dmg`)는 이름 조회를 쓰므로 신뢰 설정이 필요하다.

### 환경변수

| 변수 | 용도 | 기본값 |
| --- | --- | --- |
| `AGENT_OFFICE_SIGNING_CN` | 자체 서명 인증서 이름 | `Agent Office Local Signing` |
| `AGENT_OFFICE_CERT_DAYS` | 인증서 유효기간(일) | `7300` (20년) |
| `AGENT_OFFICE_KEYCHAIN` | 인증서를 넣을 키체인 | 로그인 키체인 |
| `AGENT_OFFICE_SKIP_TRUST` | `1`이면 신뢰 설정 건너뜀 | `0` |
| `AGENT_OFFICE_INSTALL_DIR` | `--install` 설치 위치 | `/Applications` |
| `AGENT_OFFICE_TEAM_ID` | Apple Development용 팀 ID | 인증서 OU에서 자동 추출 |
| `APPLE_SIGNING_IDENTITY` | 서명 아이덴티티 직접 지정 | (자동 선택) |

- `--install`은 기존 설치본을 `rm -rf` 후 `ditto`로 교체한다(`cp -R`은 서명을 깨뜨림).
- universal(Intel+Apple Silicon) DMG: `npm run build:mac:dmg -- --target universal-apple-darwin`.

## 버전 올리기 (bump-version.mjs)

버전이 들어 있는 5개 파일(`package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`)을 한 번에 갱신한다. 커밋은 하지 않는다.

```bash
npm run bump          # patch (1.4.2 → 1.4.3)
npm run bump:minor    # minor (1.4.2 → 1.5.0)
npm run bump:major    # major (1.4.2 → 2.0.0)
node scripts/bump-version.mjs 2.3.4   # 특정 버전 직접 지정
```
