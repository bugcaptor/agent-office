# Agent Office

여러 AI 코딩 에이전트의 터미널 세션을 **2D 픽셀 아트 사무실**로 관리하는 Tauri v2 데스크톱 앱입니다.

Claude Code, Codex, Antigravity(agy), Pi, Kilo 같은 에이전트를 여러 개 돌리면 어느 터미널이 무슨 일을 하고 있는지 놓치기 쉽습니다. Agent Office는 세션 하나를 사무실에서 일하는 캐릭터로 보여 주어, 타이쿤 게임을 보듯 에이전트 상태를 한눈에 파악하고 오갈 수 있게 합니다.

## 주요 기능 한눈에 보기

- **픽셀 오피스 & 터미널**: 캐릭터 1명 = 터미널 세션 1개. 작업 중이면 저장소 층 자리에 앉아 일하고, 응답을 기다리면 느낌표와 알림이 뜨며, 쉬면 로비 라운지로 내려옵니다. 10가지 풍경과 4가지 테마(밝음·미드나이트·벚꽃·Pip-Boy)를 조합할 수 있습니다.
- **대화 보기 & 작업 도구**: 터미널 보기와 채팅형 대화 보기(이미지·권한/질문 카드·보낼 대기열)를 탭마다 오갈 수 있습니다. 작업 폴더 탐색·Git 상태·마크다운 문서 뷰어·포스트잇 메모·실행 레시피·저장소 일괄 점검을 지원합니다.
- **업무 보드·자동 진행·예약·팀 토의**: 에이전트에게 업무와 플랜을 맡겨 순서대로 자동 진행하거나 예약 실행할 수 있고, 역할 카드를 맡은 팀원들이 토의해 결정 메모를 남기게 할 수 있습니다.
- **웹 상태판·셸 도우미·머신 연동**: 폰이나 다른 PC 브라우저에서 상태를 보고 조작할 수 있고, 여러 컴퓨터의 Agent Office를 연결해 원격 캐릭터 조작·업무 분배·팀 토의·파일 전송·에이전트 간 대화를 할 수 있습니다.
- **CLI 제어 & 기록**: `agent-office ctl`로 외부에서 앱을 제어할 수 있으며, 세션 로그·학습자료·캐릭터 일기·세션 활동 분석·이 달의 우수사원·구독 사용량 뱃지를 제공합니다.

## Quick Start

macOS(Apple Silicon)와 Windows(x64)는 [GitHub 릴리즈](https://github.com/bugcaptor/agent-office/releases/latest)의 설치 파일을 받아 쓰는 것이 가장 빠릅니다. Intel Mac·Linux이거나 소스를 고쳐 쓰려면 [직접 빌드](#직접-빌드)하세요.

### 설치 파일 받기

[최신 릴리즈](https://github.com/bugcaptor/agent-office/releases/latest)에서 OS에 맞는 파일을 받습니다.

| OS | 파일 |
| --- | --- |
| macOS (Apple Silicon 전용) | `agent-office_<버전>_aarch64.dmg` |
| Windows (x64) | `agent-office_<버전>_x64-setup.exe` |

**macOS**: DMG를 열어 `agent-office.app`을 **응용 프로그램** 폴더로 끌어다 놓습니다. Apple 공증($99/년 유료 프로그램)을 받지 않은 앱이라 첫 실행 때 "확인되지 않은 개발자" 경고가 뜹니다. **한 번만** 허용해 주세요.

> 앱을 실행 → 경고가 뜨면 닫기 → **시스템 설정 → 개인정보 보호 및 보안** → 아래로 스크롤 → **"확인 없이 열기"**
>
> 터미널에서는 `xattr -dr com.apple.quarantine /Applications/agent-office.app`

이후 뜨는 "사진", "미디어 라이브러리", "이동식 볼륨" 권한 요청은 **전부 거부해도 기능에 지장이 없습니다.** 릴리즈는 매번 같은 인증서로 서명하므로 업데이트해도 권한을 다시 묻지 않습니다.

**Windows**: `setup.exe`를 실행해 설치합니다.

**업데이트**: v0.8.1부터는 앱이 시작할 때 새 릴리즈를 확인해 하단 바에 **`새 버전 vX.Y.Z`** 배지를 띄웁니다. 배지를 눌러 **받기**를 고르면 이 컴퓨터용 설치 파일을 받아 체크섬을 확인한 뒤 열어 줍니다. 그 전 버전은 위 방법으로 한 번 손으로 설치하세요. 확인을 끄거나 버전을 건너뛰는 법은 [docs/guide.md](docs/guide.md)의 "앱 업데이트"에 있습니다.

## 직접 빌드

### 요구사항

- [Node.js](https://nodejs.org) 20.19+ 또는 22.12+ (Vite 7 기준)
- [Rust 툴체인](https://rustup.rs) (설치용 번들 빌드는 Cargo 1.91+ 필요)
- Linux는 Tauri v2 시스템 의존성이 추가로 필요합니다 → [공식 사전 준비 문서](https://v2.tauri.app/start/prerequisites/)

### macOS / Linux

```bash
git clone https://github.com/bugcaptor/agent-office.git
cd agent-office
./scripts/build-and-run.sh
```

의존성 설치까지 자동으로 처리하고 개발 모드(`npm run tauri dev`)로 앱을 띄웁니다. 첫 빌드는 Rust 컴파일 때문에 몇 분 걸립니다. `npm start`로도 같은 스크립트가 실행됩니다.

계속 쓸 거라면 응용 프로그램으로 설치하세요.

```bash
./scripts/build-and-run.sh --install
```

macOS에서는 자체 서명 인증서(없으면 만들지 물어봅니다)로 서명해 빌드하고 `/Applications`에 설치한 뒤 실행합니다. Apple 계정은 필요 없습니다. 서명이 없으면 "사진·미디어 라이브러리·이동식 볼륨" 권한 프롬프트가 **빌드할 때마다** 다시 뜹니다. 프롬프트는 전부 거부해도 기능에 지장이 없으며, 자세한 이유는 [docs/macos-signing.md](docs/macos-signing.md)에 있습니다. Linux 등 다른 OS에서는 `npm run build:bundle`로 배포용 산출물(`src-tauri/target/release/`)을 만듭니다.

### Windows

```powershell
git clone https://github.com/bugcaptor/agent-office.git
cd agent-office
.\scripts\build-and-run.cmd
```

의존성 설치 후 개발 모드로 실행합니다(`npm run start:win`과 동일). Rust는 MSVC 툴체인이 필요합니다 → [Tauri 사전 준비](https://v2.tauri.app/start/prerequisites/). 설치해서 계속 쓰려면:

```powershell
.\scripts\build-and-run.cmd --install
```

NSIS 인스톨러를 빌드해 현재 사용자 계정(`%LOCALAPPDATA%\agent-office`)에 조용히 설치하고 실행합니다(관리자 권한 불필요). 인스톨러 파일만 원하면 `npm run build:win` → `src-tauri\target\release\bundle\nsis\`.

## 첫 실행 / 첫 에이전트

처음 켜면 **동의 화면**이 뜹니다. 작업 라벨 요약·캐릭터 일기·에이전트 관찰 연동을 켤지 묻는 화면이며 **전부 꺼진 상태가 기본**입니다. 나중에 하단 ⚙ 설정에서 언제든 바꿀 수 있으므로, 잘 모르겠으면 그냥 넘어가도 세션 관리·캐릭터·테마 같은 핵심 기능은 전부 동작합니다.

캐릭터를 만들려면 화면 하단 왼쪽의 **`＋ New Agent`**를 누르고 **이름**(예: `builder`)을 넣은 뒤 저장합니다. 저장하면 캐릭터가 사무실에 나타나고 터미널 세션이 시작됩니다(작업할 저장소는 오른쪽 **저장소** 탭에서 추가하거나 업무·저장소로 시작할 때 고릅니다).

| 하고 싶은 것 | 방법 |
| --- | --- |
| 터미널 열기 | 캐릭터를 **클릭** |
| 대화 보기로 전환 | 터미널 상단 오른쪽 **`💬`** 버튼 |
| 각종 동작 (폴더 보기·재시작·저장소 메모·스크립트·일기·메모·파일 보내기 등) | 상단 세션 탭을 **우클릭** ([메뉴 전체](docs/guide.md#터미널-탭-우클릭-메뉴)) |
| 캐릭터 더 만들기 | 하단 **`＋ New Agent`** |
| 저장소 추가 / 저장소로 시작 | 오른쪽 **저장소** 탭 **`＋ 저장소 추가`** / 상단 **`⌕ 저장소로 시작`** (`⌥⌘R`) |
| 풍경·테마 바꾸기 | 하단 오른쪽 **`🎨`** 버튼 (풍경 10종 × 테마 4종) |

에이전트가 응답을 기다리면 캐릭터 머리 위에 느낌표가 뜨고 오른쪽에 알림이 쌓입니다. 알림을 클릭하면 그 터미널로 바로 이동합니다.

> 💡 캐릭터 외형이 마음에 안 든다면 [예쁜 캐릭터를 쉽게 만드는 법](docs/guide.md#예쁜-캐릭터를-쉽게-만드는-법)을 참고하세요. 이미지 생성 AI나 로컬 Codex CLI로 만든 그림을 올릴 수 있습니다.

## 문서 안내

| 문서 | 내용 |
| --- | --- |
| [docs/guide.md](docs/guide.md) | **기본 사용 안내 & 개발자 절** — 주요 기능, AI 연동(옵트인), 터미널·대화 보기, 오피스 꾸미기, 단축키, 작업 규칙·빌드·테스트 |
| [docs/work-and-cli.md](docs/work-and-cli.md) | **업무·팀 토의·CLI 제어** — 업무 수신함(`office-task`), 플랜·자동 진행, 예약, 팀 토의, 외부 CLI 제어(`ctl`) |
| [docs/remote-and-link.md](docs/remote-and-link.md) | **웹 상태판·셸 도우미·머신 연동** — 브라우저 원격 보기·조작, 로컬 LLM 셸 도우미, 머신 연동·파일 전송(`office-file`)·에이전트 대화(`office-peer`) |
| [docs/macos-signing.md](docs/macos-signing.md) | **macOS 코드 서명** — 권한 프롬프트가 반복되는 이유, 자체 서명 인증서 관리, DMG 배포 절차 |
| [docs/README.md](docs/README.md) | **코드 지도** — 렌더러·Rust 경계 및 모듈 위치 안내 |
| [scripts/README.md](scripts/README.md) | **스크립트 안내** — 빌드, macOS 서명, 헤드리스 GUI·웹 상태판 스크린샷, 버전 올리기 |

## 라이선스

MIT — [LICENSE](LICENSE) 참조. 번들 폰트(Galmuri11, Neo둥근모)는 각자 SIL Open Font License 1.1을 따릅니다([src/renderer/styles/fonts/README.md](src/renderer/styles/fonts/README.md)).
