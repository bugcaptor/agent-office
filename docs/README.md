# docs/

설계·명세 문서는 두지 않는다. 동작은 코드와 테스트가 정본이다. 여기에는 사용 안내, 운영 절차처럼 코드로 알 수 없는 것과 코드 찾아가기 길잡이만 둔다.

| 문서 | 내용 |
| --- | --- |
| [guide.md](guide.md) | 기본 사용 안내와 개발자 절(작업 규칙 정본·빌드·테스트) |
| [work-and-cli.md](work-and-cli.md) | 업무 보드·자동 진행·예약·팀 토의·외부 CLI 제어(`ctl`) |
| [remote-and-link.md](remote-and-link.md) | 웹 상태판·저장소 스크립트(`office-script`)·셸 도우미·머신 연동·파일 전송(`office-file`)·에이전트 대화(`office-peer`)·저장소 공유 메모(`office-memo`)·캐릭터 제안·보내기(`office-character`) |
| [macos-signing.md](macos-signing.md) | macOS 서명 원리, 인증서 관리, DMG 배포 절차 |
| 이 파일 | 코드 지도 |

## 코드 지도

### 경계: 렌더러 ↔ Rust

| 무엇 | 어디 |
| --- | --- |
| 커맨드·이벤트 이름 | `src/shared/ipc.ts` |
| 렌더러가 보는 API 계약 | `src/shared/types/api.ts`의 `AgentOfficeApi`, 도메인 타입 `src/shared/types/*.ts` |
| 계약 구현(Tauri invoke) | `src/renderer/ipc/tauriApi.ts` |
| Rust 커맨드 | `src-tauri/src/ipc/commands/*.rs`, 등록은 `src-tauri/src/lib.rs`의 `generate_handler!` |
| Rust 미러 타입 | `src-tauri/src/types.rs` |
| TS·Rust 직렬화 대조 | `src/shared/contract-fixtures/` ↔ `src-tauri/tests/contract_fixtures.rs`. 업무 목록 `work-items-file.json`은 `src/shared/__tests__/workItemsFixture.test.ts`가 TS `WorkItem` 전체 키 포함 여부를 함께 검사한다 |

### Rust 핵심 (`src-tauri/src/`)

| 영역 | 어디 |
| --- | --- |
| 앱 진입·서브커맨드 분기(`ctl`·`task`·`md`·`discuss`·`file`·`peer`·`character`·`help`·`memo`·`script`·`--observer-forward`·`--sessiond`)·부팅 배선 | `main.rs`, `lib.rs` |
| 앱 상태·공용 실행기·HTTP 봉투·레거시 정리 | `state.rs`, `proc_runner.rs`, `httpapi.rs`, `legacy_cleanup.rs`, `i18n.rs` |
| PTY 세션·셸 래퍼·CLI별 훅 주입(Claude·Codex·agy·pi·kilo)·데이터 루트 | `session/` (`manager.rs`가 중심, `agy_hook.rs`·`agy_trust.rs`·`pi_extension.rs`·`kilo_plugin.rs`, 터미널에서 도는 에이전트 CLI 감시(`agent-cli` 이벤트·`get_agent_clis`) `agent_cli.rs`), `agent_paths.rs` |
| 앱 종료 후 캐릭터 세션 존속(Unix fd 핸드오프, Windows ConPTY 호스트) | `session/handoff_v1.rs`, `sessiond/`, `windows_session_host/` |
| CLI 훅 수신·작업 상태 판정·권한/질문 중계 | `observer/` (`server.rs`, `claude.rs`, `codex.rs`, `event.rs`, `forwarder.rs`, `permission.rs`) |
| 알림·턴 사용량 | `notification/hub.rs` |
| 대화 입력·보낼 메시지 대기열·Stop 훅 누락 Claude 턴 정산(idle_prompt 포함) | `chat_queue.rs`, `turn_halt.rs` (펌프는 `lib.rs`에서 기동) |
| 세션 이벤트 시계열·터미널 전사 기록·학습자료 | `session_events/`, `session_log/` (이미지 파싱 포함 `agent_transcript/`) |
| 구독 사용량(rate limit)·API 키 저장소 | `usage/`, `api_keys.rs`, `key_store.rs` |
| 라벨 요약·일기 생성(LLM 호출)·Codex 이미지 생성 | `summarizer/`, `codex_imagegen/` |
| 영속화(설정·프로필·업무·메모·일기·어워드·역할·토의) | `persistence/` (예약 명세 파싱은 `work_inbox.rs`의 `normalize_schedule`) |
| 업무 보내기·자동 진행·태스크 대화·일반 에이전트 | `work_send.rs`, `work_send/`, `auto_run.rs`, `task_chat.rs`, `office_agent.rs` |
| 에이전트 CLI·공통 안내문·문서 뷰어 | `work_inbox_cli.rs`, `role_cli.rs`, `office_instructions.rs`, `office_help.rs`, `doc_view.rs`, `doc_view_cli.rs` |
| 캐릭터 설정 제안·채용(`office-character`) | `character_proposal/` (`mod.rs`, `store.rs`, `cli.rs`, `watch.rs`, `bundle.rs`), `ipc/commands/character_proposal.rs`, 계약 픽스처 `src/shared/contract-fixtures/character-proposals-file.json` |
| 플랜 마크다운(`# 루트`·`## 단계` 파싱·검사·보드와 맞추기·내보내기·템플릿, CLI·웹·앱 공용) | `plan_md.rs`(`parse`·`resolve`·`export`·`template`·`inbox_request`, 테스트 `plan_md/tests.rs`), CLI `work_inbox_cli.rs` `import`·`export`·`template`, 수신함 `plan-import:` 요청 `persistence/work_inbox.rs` `parse_plan_import`, IPC `plan_md_*`, 웹 `/api/tasks/plan-import`·`/:id/plan-md`·`/plan-template`(`webdash/board.rs` `PlanImport`·`PlanExport`), 렌더러 `workpanels/planMarkdown.ts`·`PlanMarkdownDialog.tsx`·저장소 `applyPlanChange`, 웹 `web/tasks.js` `renderPlanMdPanel` |
| 외부 CLI 제어 `ctl`·플랜 위임·턴 관측 | `control/` (`client.rs`, `routes.rs`, `autorun.rs`, `discussion.rs`, `files.rs`, `turns.rs`) |
| 작업 폴더·Git·마크다운·파일 색인·외부 앱·전원 | `workdir/`, `markdown.rs`, `file_index/`, `file_scan.rs`, `file_manager.rs`, `editor.rs`, `terminal.rs`, `shell_export.rs`, `run_recipes/`, `power.rs` |

### 렌더러 핵심 (`src/renderer/`)

| 영역 | 어디 |
| --- | --- |
| 진입·부팅·종료 가드 | `main.tsx`, `bootstrap.ts`, `App.tsx`, `quitGuard.ts` |
| 전역 상태·파생값·백엔드 이벤트 브리지 | `store/appStore.ts`, `store/selectors.ts`, `ipc/sessionBridge.ts` |
| 오피스 공용 부품(PixiJS)·캐릭터 생성·풍경 id | 타워와 회의실 연출이 함께 쓰는 월드·엔티티 `office/world/`·`office/entities/`, 생성기 `office/gen/`, 맵 계약 `office/map/`(타워는 `towerLayout`이 합성 맵을 만든다). 예전 사무실 씬과 풍경 10종 타일 그리기(`OfficeScene`·`OfficeCanvas`·`office/scenes/`·`TileRenderer`)는 12-06에 지웠다 — 풍경은 타워 그림 세트(`assets-src/tower/scenes/<풍경>/`, 아래 저장소 타워). 풍경 id 레지스트리는 `@shared/scenes`, 저장은 `theme/sceneStorage.ts`, 테마의 Pixi 색(`theme.pixi`)은 트로피 색만 남았다 |
| 책상 배정(에이전트 CLI 실행 중=책상, 아니면 로비)·캐릭터 동선·줄 넘침 표지 | CLI 상태 `ipc/sessionBridge.ts`(`agent-cli` 이벤트·`get_agent_clis` → 스토어 `agentClis` → `OfficeBus.onAgentCliChanged`), 월드 배선(재배정 시점·줄 슬롯·`+N` 표지, 타워는 옵션 `assignDesks`로 `towerLayout.assignTowerDesks`를 넣고 `queue: false`로 줄을 끈다 — 답 대기 캐릭터도 자기 층 책상, 책상이 다 차면 그 층 선 자리 `TowerFloor.stands`) `office/world/OfficeWorld.ts`, 캐릭터 FSM `office/entities/behaviorFsm.ts`·`CharacterEntity.ts`, 표지 `office/entities/QueueOverflowOverlay.ts`(문구는 호스트가 넣음), gui 확인 시나리오 `crowd`·`scripts/gui-steps/crowd.mjs`, 답 대기 자리 `tower`·`scripts/gui-steps/tower-waiting.mjs`. `office/map/deskAssignment.ts`(기본 배정 폴백)와 `office/world/pathing.ts`(좌표·라운지 분산)는 공용 월드 보조로 남는다 |
| 저장소 타워(이 머신 씬) | 호스트 독립 모듈 `office/tower/`: 진입 `mountTower(el, host)`·계약 `towerTypes.ts`(`TowerHost` 스냅샷·동작, 스토어·Tauri·i18n을 직접 부르지 않는다), 순수 배치 `towerLayout.ts`(`buildTower` 사이드뷰 층 띠 20×3·로비 20×4, 바닥 줄 하나만 걷기, 좌석은 바닥 줄(`seat.sinkPx` 음수 = 의자 위), 엘리베이터 문 tx18, 책상 모자라면 그 층만 촘촘하게 8개, `assignTowerDesks` 층 안 이전 자리 유지, `towerLight`, `repoDropIndex`·`reorderFloors`), 카메라 `towerCamera.ts`(순수: 희망 보기 zoom·fromBottom와 화면에 맞춰 자른 카메라 `towerCamera`, 맞춤 `fitView`, 층 가운데로 `centerFloorView`(배율 그대로)·띠 누르기로 들어가기 `focusFloorView`, 저장 보기 검사 `parseSavedView`, 멀리 보기 띠 `buildFarBands`·`farYOfWorld`, `visibleRows`), 건물별 보기 기억 `towerViewMemory.ts`(localStorage, 처음 보는 건물만 한 번 맞춤), 씬 `TowerScene.ts`(OfficeWorld 하나 + 합성 맵, 층마다 구운 뒷면·화면 밖 층 숨기기, 멀리 보기 띠, 엘리베이터 칸 그리기, 배율 단추는 `mountTower`의 DOM). 그림 `office/tower/art/`: 아틀라스 `towerPixelAtlas.generated.ts`(PNG data URL·프레임, 그림 px. `node scripts/tower-pixel.mjs build`가 `assets-src/tower/pixel/` 직접 작화 격자(목표 해상도로 찍은 문자 격자, 공용 팔레트)에서 만든다 — 손으로 고치지 않는다. 규칙·도구는 `assets-src/tower/README.md`. 밀도 그림 1px = 월드 0.5px `ART_DENSITY`, 배율 단위 `zoomUnit`, 캐릭터 위치를 그림 px 격자에 맞추는 `OfficeWorld` `artDensity`(커스텀 시트는 화면 크기에 맞춰 원본에서 줄인다 `setRenderScale`)), `towerArt.ts`(텍스처 — `TowerArt.load(풍경)`이 공용 아틀라스 위에 풍경 세트 `towerSceneAtlases.generated.ts`(`assets-src/tower/scenes/<풍경>/`)를 같은 이름으로 덮어쓴다, `artSetOf` — ·테마 → 시간대 `timeOfDay`·하늘·저장소 벽 색), 풍경 정의 `towerScenes.ts`(그림이 아닌 풍경별 값: 하늘 보정 `sceneSky`, 땅·외벽·옥상·바깥 물건·불빛, 방마다 창·소품·천장등 자리, 벽지 색 `sceneWallTint`, 멀리 보기 색, 창 밖 풍경 띠 `windowView` — 사무실 = `OFFICE`, 해변 = `BEACH`, 계곡 = `VALLEY`(땅속·기초 외벽 `exterior.underWall`), 우주선 = `SPACESHIP`(해·달 대신 하늘 그림 `skyArt` — 행성·성운, 별 개수 `starCount`, 시안 불빛 `cyan`), 성 = `CASTLE`(공용보다 높은 총안 흉벽 `parapet`), 초원 = `STEPPE`(방 소품 불빛 `RoomProp.glow` — 무쇠 화로 불꽃), 크루즈 = `CRUISE`(둥근 현창 유리 `roundWindow`, 흘수선 아래 선체 `underWall`), 공장 = `FACTORY`(거푸집 콘크리트 기초 `underWall`, 방 높이 한 장 벽지 — 천장 노출 배관), 화산 = `VOLCANO`(용암 불빛 `lava`), 좀비 = `ZOMBIE`(층 높이 한 장 외벽 32x96, 방 높이 한 장 벽지 128x84), 풍경 목록 `TOWER_SCENE_DEFS` — 10종 모두 그렸고 모르는 id는 `OFFICE`로), `towerPaint.ts`(풍경 정의대로 건물 단면·옥상·바깥 그리기 — 로비는 카페: 공용 좌석이 깅엄 식탁보 카페 탁자·벤트우드 의자, 안내 데스크가 카페 카운터(보스 자리)·에스프레소 머신·칠판 메뉴판, 문 위 차양·길가 입간판, 방 불빛 `setRoomLit`·노트북 `setLaptop`). 책상 위 미니미 봉제인형: `office/gen/dollFactory.ts`·`dollPlush.ts`(일하러 앉아 서브에이전트가 없을 때 각 미니미 스프라이트를 인형으로 변환해 책상에 올림). 로비 커피(생활감): 맵 `coffeeSpot`(카운터 왼쪽 칸) — 쉬는 캐릭터가 가끔 머신 앞에서 커피를 내리고(`behaviorFsm` `coffee` 상태, 탕비실 예약으로 한 사람씩, 머신 김 `FloorPaint.steam` ← `OfficeWorld.anyBrewing`), 잔을 들고 돌아와 홀짝인다(잔·김 그림 `mug`·`cup_steam_a/b` → `OfficeWorld.setCarryArt`, 들고 있는 동안 김, 일하러 가면 잔을 내려놓음). 기분 이모지 `entities/EmoteOverlay.ts`(머리 위 말풍선, `bakeEmojiTexture` 고해상도 시스템 글리프): 잔을 받을 때·모금마다, 일하는 중 "…" 차례에 가끔 대신, 잔 없이 쉬거나 회의에서 듣는 동안 가끔, 일을 마치고 일어설 때 — 고르기는 이름으로 고정한 따로 난수(`CharacterEntity` `moodRand`). 엘리베이터는 맵 계약 `map.elevator`(문 줄) + 순수 `office/world/elevator.ts`(요청 순서·여러 명 탑승)를 OfficeWorld가 갖고, 캐릭터 갈래는 `behaviorFsm.stepLift`(liftWait → liftRide → liftExit). 동작 줄이기(`TowerHost.reducedMotion`)면 순간이동. 씬 밖 캐릭터 고르기 → `renderer/tower/towerFocus.ts`(`showAgentFloor`가 부른다). 타워 위 캐릭터 목록(오른쪽 아래, 답 대기 → 일하는 중 → 쉬는 중, 누르면 그 층으로 옮겨 열기·쉬는 캐릭터 끌어 시작·터치 고르기, 접기 기억)과 겹침 고르기(씬에서 그림이 겹친 자리를 누르면 그 자리에 고르기 창) `office/tower/towerRoster.ts`(`TowerRoster`·`CrowdPicker`·순수 `rosterEntries`, 쉬는 캐릭터 클릭 → `TowerHost.startCharacter` → 앱 `RepoStartPalette` `openRepoStartPalette(agentId)`) ← `TowerScene` `onCharactersChanged`·`onCrowd`·`tapAgent`·`drawFace`(씬이 그리는 앞모습)·`dragAgentOver`/`dropAgent`·`raiseAgent`, 겹침 판정은 그림 픽셀 `OfficeWorld.agentsAtGlobal` ← `entities/alphaHit.ts`(누르기 사각형은 칸 전체라 이웃 여백이 덮는다 — 씬 누르기·끌기도 그림이 걸친 맨 앞 캐릭터를 집는다), gui 확인 `scripts/gui-steps/tower-roster.mjs`(`--scenario crowd`). 앱 어댑터 `renderer/tower/`(`appTowerHost.ts`, `towerSnapshot.ts` 상태 판정 = 웹 `repo_routes::summarize`와 같은 순서, `TowerCanvas.tsx`, 오른쪽 패널 `rightPanelStore.ts`·`RepoDetailPanel.tsx` ← IPC `repo_detail_extra`), gui 확인 시나리오 `tower`·`scripts/gui-steps/tower.mjs`·`tower-lift.mjs`(엘리베이터·동작 줄이기), `tower30`(저장소 30개)·`tower-camera.mjs`(처음 한 번 맞춤·데이터·폭 변화에도 배율 유지·다시 열면 기억한 보기·화면 밖 층·멀리 보기·프레임 간격) 터치(두 손가락 배율, 로비 얼굴 누르기 → 층 누르기로 시작 `onPickChanged`·`TowerText.pickFloor`)·그리기 멈춤 `TowerHandle.setPaused`·기억한 보기가 없을 때 처음 멀리 보기 `MountTowerOptions.startFar`는 `TowerScene`·`mountTower`에 있다. 줄 넘침 문구는 호스트가 넣는다(`TowerText.queueMore` → `OfficeWorld.setQueueMoreText`, 오피스 모듈은 i18n을 부르지 않는다) |
| 웹 타워(저장소 탭 왼쪽) | 번들 엔트리 `src/renderer/webtower/main.ts`(`window.AgentOfficeTower.mount`, `pixi.js/unsafe-eval`), 설정 `vite.web-tower.config.ts` → `src-tauri/web/gen/web-tower.js`(추적 제외) → `src-tauri/build.rs`(없으면 대체 파일) → webdash `/tower.js`·글꼴 `/fonts/DungGeunMo.woff2`. 웹 어댑터 `webtower/webTowerHost.ts`(가짜 버스로 CLI·답 대기 넣기, 올린 시트·미니미는 `/api/agents/:id/sprite`·`minimi` → `sprite/imageDecode.ts` → 오버라이드), 순수 스냅샷 `webtower/webTowerSnapshot.ts`(`/api/repos` 요약 + `/api/state` 캐릭터 `appearance`·`liveCli`·`repo` + `machines[].floors` → 연동 머신 건물). 프런트 `web/repos.js`(타워·목록 보기 전환 기억, 건물 고르기 칩, 간판 끌기 → `POST /api/repos/order` → 렌더러 op `repo-reorder`). 화면 확인 `scripts/dash-tower-shot.mjs` |
| 연동 머신 건물·건물 고르기 | 순수 거리 순서 `office/tower/towerStreet.ts`(`streetOrder` 이 머신이 맨 왼쪽·`subjectOf`·`streetSplit` — 옮겨 갈 때 미끄러지는 방향), 계약 `TowerSnapshot.buildings`·`building`(`HERE_BUILDING`), 씬 `TowerScene.ts`(크게 볼 건물 바꾸기 `switchBuilding` — 그 건물의 기억한 보기로 열고, 다른 머신 건물은 목업 버스로 캐릭터 상태를 넣고 이 머신 조작을 막는다. 타워 옆에 작은 건물은 그리지 않는다), 앱 어댑터 `renderer/tower/towerSnapshot.ts` `remoteBuilding`(그 머신 등록부 `floors` → 층, 세션 `repoKey` → 책상), 크게 볼 건물 상태 `link/remoteFloors.ts` `floor`(기기 id, null = 이 머신)·`floorMachine`, 풍경(머신별): 렌더러 `theme/scenePublish.ts` → IPC `office_scene_publish` → `WebDashState::scene`(웹 `/api/state`의 `scene`) · 연동 클라이언트 저장소 보고 `link::work::repo_report`의 `scene` → 호스트 `link::remote` `RemoteMachine.scene`(명단 파일에 남김, 웹 `machines[].scene`) → `TowerBuilding.scene` → `TowerScene`이 크게 보는 건물 풍경으로(`setScene`은 이 머신 건물, 앱 `TowerCanvas scene`·웹 `main.ts` `update({scene})`), 화면 확인 `scripts/gui-steps/tower-scene.mjs`(`TOWER_SCENE=<풍경>`)·전체 점검 그리드 `tower-scene-grid.mjs`(10종 × 시간대 4종 한 장), 웹 `scripts/dash-tower-shot.mjs`(`DASH_SCENE`·`DASH_REMOTE_SCENE`), 건물 고르기 탭 `link/RemoteFloorBar.tsx`(타워 위 왼쪽, 탭의 `data-floor`가 기기 id 또는 `local`), 웹은 `web/repos.js` `buildingBar` 칩, 씬 밖에서 고른 캐릭터의 건물로 `link/localFloors.ts` `showAgentFloor`, gui 확인 시나리오 `machines`(붙은 머신 studio-pc는 화산 풍경)·`floors`·`crowd` |
| 테마 4종·소리·단축키·레이아웃·전원 | `theme/`, `sound/`, `shortcuts/`, `layout/`, `power/`, `ui/` |
| 터미널 탭·xterm·대화 보기 | `terminal/` (`TerminalHost.tsx`, `TerminalRegistry.ts`, `AgentTabStrip.tsx`, 재시작 경고 창 현재 터미널 화면 미리보기 `TerminalScreenPreview.tsx`·`terminalScreen.ts` ← IPC `chat_view_terminal_screen` / 웹 `GET /api/agents/:agent/screen`·`dash.js` `termPreview`, 검토 대기 업무의 ‘완료하고 터미널 재시작’ 배너 `WorkReviewBanner.tsx` — 고르기 `workpanels/reviewBanner.ts`, 화면 확인 `scripts/gui-steps/work-review-banner.mjs`), `chatView/` (`ChatView.tsx`, `chatViewModel.ts`, `chatViewStore.ts`, CLI 감싸기 태그 카드·주소 링크 `ChatTagParts.tsx`·`ChatLinkText.tsx`·`chatTags.ts`) |
| 프로필·외형·세션 조작·이름표(폴더명 상시) | `profile/`, `portrait/`, `sprite/`, `agent/`, `labels/` |
| 캐릭터 내보내기·가져오기(한 명 `profile/characterIo.ts`·`useCharacterIo.ts`, 묶음 zip) | 묶음 `profile/characterBatch.ts`(순수)·`characterBatchActions.ts`·`CharacterBatchDialog.tsx`(모달 `character-batch`, 하단 바 ⇅), 번들 타입·파서 `src/shared/types/characterBundle.ts`, zip 포장 `src-tauri/src/ipc/commands/character_zip.rs`, gui 확인 `scripts/gui-steps/character-batch.mjs` |
| 캐릭터 설정 제안(앱 승인 카드·배너·티커·웹 적용 브리지) | `characterProposal/` (`proposalStore.ts`, `proposalModel.ts`, `proposalImages.ts`, `CharacterProposalCard.tsx`, `CharacterProposalFieldEditor.tsx`, `CharacterProposalBanner.tsx`, `CharacterProposalTicker.tsx`, `startConfigureChat.ts`, `webDashProposalControl.ts`), 타입 `src/shared/types/characterProposal.ts`, 설정 `settings/SystemTab.tsx`(`characterProposalEnabled`), 시작 버튼 `profile/ProfileDialog.tsx`·`terminal/AgentTabStrip.tsx`, gui 확인 `scripts/gui-steps/character-proposal.mjs`(`--scenario character-proposal`) |
| 업무 패널(늘 표시·접기만, 묶음 머리 얼굴·이름 → 그 캐릭터 터미널)·자동 진행·예약·태스크 대화·일반 에이전트 | `workpanels/` (`workSchedule.ts`, `scheduleRunner.ts`, `autoRun.ts`, `autoRunControl.ts` 등), `officeAgent/officeAgentStore.ts` |
| 앱 업무 상세의 읽기 보기·수정 전환 | `workpanels/WorkEditor.tsx`(`WorkView`, `viewing`·`onEdit`), 이 머신과 다른 머신의 편집 상태 `workpanels/WorkItemsPanel.tsx`·`workpanels/RemoteBoardView.tsx`(`editingId`) |
| 작업 큐(큐 루트·요청·재시도 한도·켜짐/꺼짐) | 타입 `shared/types/workPanels.ts` `WorkQueue`·`WorkQueueUsageLimits`·`WorkQueueTimeLimit`·`WorkQueueCompletion`·`WorkRequester`·`InboxQueue`·`InboxQueueTimeLimit`, 순수 계산 `workpanels/workQueue.ts`(`guardQueue`·`queueAttempt`·`inboxRequester`·`withTimeLimit`), 실행 판단 `workpanels/workQueueRun.ts`(`queueStep`·`queueVerdict`·`parseQueueReport`·`queueMembers`·`queueCompletion`·`withCompletion`·`effectiveHandoffMinutes`·`queueRunTimes`·`queueFailureOf`), 실행기 `workpanels/queueRunner.ts`(`installQueueRunner`·완료 판정 처리 `complete`·실패 보고 이벤트 `onQueueFailure`·처리 시간 제한(`queueWorkerContext`·`handoff`·`timeout`, 상태 `WorkQueue.timeLimit`·`WorkQueueRun.handoffAt`)·사용량 대기 `usageHolds`(판정 `usage/usageForecastStore.ts` `assessQueueTask`·한계선 `usage/usageForecast.ts` `windowLimit`, 상태 `WorkQueue.usageGuard`·`usageLimits`·`usageWait`, 켜기·끄기·한계선 `workQueue.ts` `withUsageGuard`·`withUsageLimits`)), 실패·완료 보고 글·고르기·전달 표시 `workpanels/workQueueReport.ts`(완료 보고 `queueCompletionReport`·`queueCompletionNotice`·`undeliveredCompletions`·`withCompletionDelivered`), 화면 계산 `workpanels/workQueueView.ts`(`queueSummary`·`queueRequestResult`·`queueCreateBlocked`), 화면 `workpanels/WorkQueueSection.tsx`(상세 영역, `QueueTimeLimit` 포함)·`WorkItemsPanel.tsx`(`queueBlock`·칩), 웹 업무 탭 `src-tauri/web/tasks.js` `renderQueueSection`(보기 전용, 행 필드는 `webdash/board.rs` `board_view`), 실패·완료 보고 전달과 거절 알림 `workpanels/queueDelivery.ts`(`installQueueDelivery`) → Rust `peer::deliver_queue_report`(명령 `deliver_queue_report`, 머신 사이 `queue-report`), 저장소 `workItemStore.ts` `importInbox`·`noteQueueRejections`·`setQueue`·`reconcile`, 수신함 `persistence/work_inbox.rs` `QueueRequest`·`QueueUsageLimits`·`parse_usage_limit`·`QueueTimeLimit`·`parse_time_limit`·`parse_handoff_minutes`, CLI `work_inbox_cli.rs` `add_queued`·`set_time_limit`·`describe_queue_failure` |
| 작업 큐 트리거(주기 스크립트 → 큐 요청) | Rust `queue_trigger/`(`mod.rs` 정의·켜짐 지문·상태 저장, `schedule.rs` 주기, `output.rs` JSON Lines 읽기, `run.rs` 20초 tick 실행기·시험 실행·알림, `cli.rs` `office-task trigger`), 명령 `ipc/commands/queue_triggers.rs`, 요청 생성 `work_inbox_cli.rs`(수신함 `requester-kind: trigger`), 타입 `shared/types/queueTriggers.ts`, 화면 `workpanels/QueueTriggerSection.tsx`(큐 상세의 트리거 영역)·`queueTriggerView.ts`(상태·주기 계산)·`queueTriggerStore.ts`(목록·`queue-triggers-changed`)·`WorkItemsPanel.tsx`(큐 루트 칩), 실패 알림 `workpanels/queueTriggerAlerts.ts`, 웹 업무 탭 `src-tauri/web/tasks.js` `renderQueueSection`(보기 전용, 행 필드 `queueTrigger`는 `webdash/board.rs` `board_view`·`trigger_summary`) |
| 작업 폴더·문서 팔레트·포스트잇 메모·실행 레시피·저장소 점검 | `workdir/`, `markdown/`, `memo/`, `run/`, `repository-audit/` |
| 알림·사용량·턴 시간 집계·분석·우수사원·일기·세션 로그 | `notification/`, `usage/`, `timeline/`, `analytics/`, `awards/`, `diary/`, `sessionlog/` |
| 마스코트 창·신호등·말풍선 | `mascot/`, `store/mascotLights.ts`, `store/mascotSpeech.ts`, `ipc/mascotBridge.ts` |
| 설정·정보 | `settings/`, `about/` |
| 앱 업데이트(최신 릴리즈 확인·사람이 누른 뒤 받기·SHA-256 대조·설치 파일 열기) | Rust `src-tauri/src/app_update.rs`(`check`·`download`·`pick_asset`, 받을 주소는 Rust가 다시 조회해 정함), IPC `ipc/commands/app_update.rs`(`check_app_update`·`download_app_update` Channel 진행률), 렌더러 `update/updateStore.ts`(시작 시 확인·수동 확인·건너뛰기)·`update/UpdateDialog.tsx`(팝업·하단 배지 `UpdateBadge`), 설정 `settings/SystemTab.tsx` `UpdateSettings`(`updateCheckEnabled`·`skippedUpdateVersion`), gui 확인 `scripts/gui-steps/update.mjs` |
| 다국어(6개 언어) | `src/shared/i18n/catalog.ts`, `src/shared/i18n/locales/`, 하드코딩 검사 `src/renderer/__tests__/noHardcodedHangul.test.ts` |

### 웹 상태판 & 셸 도우미

사용 안내는 [remote-and-link.md](remote-and-link.md)에 있다.

| 무엇 | 어디 |
| --- | --- |
| 웹 상태판 서버·설정·바인드·HTTPS(tailnet / LAN CA) | `webdash/` (`mod.rs`, `net.rs`, `tls.rs`, `lan_tls.rs`, `snapshot.rs` — 캐릭터 스냅숏(`liveCli`는 `session/agent_cli.rs` 값)·포그라운드/저장소(`repo`) 조회 캐시) |
| 머신별 CPU·메모리(웹 상태판 캐릭터 탭 맨 위 띠) | 재기 루프·마지막 값 `src-tauri/src/machine_load.rs`(`sysinfo`, 5초), 연동 전송 `Up::Live` 종류 `load` → `link/remote.rs` `ingest`·`RemoteWeb.loads`, `/api/state`의 `loads`(지문 `rev` 밖, `webdash/routes.rs` `state`), 화면 `src-tauri/web/dash.js` `renderLoads`·`paintLoads` |
| 웹 상태판 접근 제어: 기기 등록(초대 → 앱 허용 → HttpOnly 기기 쿠키)·등급(보기·조작·전체)·기능별 허용·실패 차단, 접속 기록, tailnet 사용자 확인 | `webdash/access.rs`(`need` 경로별 등급·기능, `Access`, `Failures`), `webdash/audit.rs`, `webdash/tailnet_id.rs`, 검사 순서 `webdash/routes.rs` `gate`·`auth`·`/auth/pair`, IPC `web_dash_pair_*`·`web_dash_device_*`·`web_dash_audit`, 앱 화면 `settings/WebDashSection.tsx`·`webdash/WebDashPairCard.tsx`, 웹 `web/dash.js` `startPairing`·`renderLogin` |
| 웹 상태판 API·대화 로그·Markdown 정화·사람 쪽 말의 CLI 감싸기 태그 조각(`<pasted_content>`·`<task-notification>` …)·파일·메모·캐릭터 제안 라우트 | `webdash/routes.rs`, 업무 보드 읽기·조작 공용 함수와 `/api/tasks*` 라우트 `webdash/board.rs`(`list`·`run`·`BoardOp`), `webdash/files_routes.rs`, `webdash/memo_routes.rs`, `webdash/proposal_routes.rs`(등급 검사 `webdash/access.rs` `proposal_apply_level`), `webdash/log.rs`, `webdash/files.rs`(작업 폴더 링크 파일·답변 첨부 로컬 이미지), `webdash/markdown.rs`, `webdash/wrapped.rs`(웹 `dash.js` `tagParts`·`linkify`, 앱 대화 보기 `chatView/ChatTagParts.tsx`) |
| 웹 업무 상세의 읽기 보기·수정 전환·Markdown 본문 | `src-tauri/web/tasks.js`(`renderTaskView`, `editing` 집합), `GET /api/tasks` 응답 전용 `bodyHtml`(본문이 있을 때 서버에서 그려 거른 HTML)은 `src-tauri/src/webdash/board.rs`의 `with_body_html`에서 붙임. 머신 간 사본과 `src/shared/contract-fixtures/link-board.json`은 같은 파일의 `board_view`를 따른다 |
| 웹 상태판 정적 페이지(프런트, CSP가 인라인 스크립트를 막아 `theme.js`·`boot.js`로 뺌) | `src-tauri/web/` (`dash.html`, `dash.css`, `theme.js`, `dash.js`, `start.js`, `tasks.js`, `repos.js`, `shell.js`, `scripts.js`, `files.js`, `memo.js`, `proposals.js`, `boot.js`) |
| 웹 저장소 탭·시작 창 | 서버 `src-tauri/src/webdash/repo_routes.rs`(`GET /api/repos`·`/repos/events` SSE `repo-summary`·`/repos/:id`·`POST /repos/:id/start`·`/start-options`, 순수 요약 `summarize`), 업무 행 `repoRef`·`starter`·`check_start`는 `webdash/board.rs`, 추천·후보는 렌더러 `webdash/webDashControl.ts` op `start-options`·`repo-start`가 계산, 프런트 `web/repos.js`(목록·상세·칸반·탭)·`web/start.js`(시작 창)·`web/tasks.js`(저장소 묶음·일하는 중 띠·저장소 칸) |
| 웹 상태판 상단 대기 줄 | `src-tauri/web/dash.js`(`attnList`·`paintAttn`), `src-tauri/web/dash.html`(`#attn`), `src-tauri/web/dash.css`(`.attn`), 화면 확인 `scripts/dash-notify-shot.mjs` |
| 웹 상태판 IPC·렌더러 브리지·설정 | `ipc/commands/web_dash.rs`, `ipc/commands/chat_view.rs`, `src/renderer/webdash/` (`webDashControl.ts`, `webDashStore.ts`, `WebDashIndicator.tsx`), `src/renderer/characterProposal/webDashProposalControl.ts`, `settings/WebDashSection.tsx` |
| 셸 도우미 백엔드(머신 셸 `office-shell`, OSC 6973 표식·출력 블록·셸 훅·LLM) | `shell_assist/` (`marks.rs`, `recorder.rs`, `scripts.rs`, `llm.rs`, `config.rs`), 세션 id `types.rs` `MACHINE_SHELL_ID`, 출력 급전 `session/output.rs`, `ipc/commands/shell_assist.rs`, 웹 셸 탭 라우트·링크 물음 `shell` `webdash/shell_routes.rs`(`link/share.rs`가 넘김) |
| 셸 도우미 렌더러·설정 | 곁 탭 `machineShell/machineShellStore.ts`(하단 막대 `layout/BottomBar.tsx` ›_ 단추, 웹 op `machine-shell-open`·`close`는 `webdash/webDashControl.ts`), `settings/ShellAssistSection.tsx`, `terminal/ShellAssistBar.tsx`, 웹 `web/shell.js` |
| 스크린샷 확인 | 웹: `scripts/dash-shot.mjs`·`dash-notify-shot.mjs`·`dash-shell-shot.mjs`·`dash-files-shot.mjs`·`dash-memo-shot.mjs`·`dash-proposals-shot.mjs`·`dash-tasks-shot.mjs`(업무 탭 저장소 묶음·시작 창·보드 고르기)·`dash-repos-shot.mjs`(저장소 탭)·`dash-tower-shot.mjs`(저장소 탭 타워, 먼저 `npm run build:web-tower`)·`dash-queue-shot.mjs`(업무 탭 작업 큐·트리거 표시)·`dash-session-card-shot.mjs`(업무 상세 진행 세션 카드), 앱: `scripts/gui-steps/work-session-card.mjs`(`--scenario workpanels`, 업무 상세 진행 세션 카드)· `scripts/gui-steps/queue.mjs`(`--scenario queue`, 작업 큐·트리거 화면)·`queue-usage.mjs`(`--scenario queue-usage`, 작업 큐 사용량 대기·처리 시간 제한)·`character-proposal.mjs`(`--scenario character-proposal`)·`web-dash.mjs`·`chat-view.mjs`·`office-agent.mjs`·`shell-assist.mjs` |

### 저장소 등록부

캐릭터와 분리된 이 머신의 저장소 목록(`<app_data>/repos.json`)과 첫 실행 이주(캐릭터·저장소 분리).

| 무엇 | 어디 |
| --- | --- |
| 등록부 저장·추가(`repo_of`로 key)·이름·삭제·층 순서 | `src-tauri/src/repo_registry/mod.rs` |
| 첫 실행 이주(프로필 cwd → 등록부, 업무 repo 채우기, 할 일·검토 담당 → `lastAssigneeAgentId`, 백업 `*.bak-repo-split`, 표시 파일 `repo-split.version`) | `src-tauri/src/repo_registry/migrate.rs`, 기동 `lib.rs` setup |
| 앱 IPC·렌더러 스토어·이주 알림·공유 타입 | `src-tauri/src/ipc/commands/repo_registry.rs`, `src/renderer/repoRegistry/repoRegistryStore.ts`, `src/shared/types/repoRegistry.ts` |
| 등록부 바뀜 감시(앱 밖 `office-task repos add|remove`도 1초 안에 반영) | Rust `repo_registry/mod.rs` `RegistryWatcher`·`spawn_watcher`(기동 `lib.rs`) → 이벤트 `repo-registry-changed` → `repoRegistryStore.ts` `installRepoRegistry`(다시 `load`) |
| 저장소 추가·빼기 찾기 쉬운 곳(오른쪽 패널 저장소 탭 목록·＋ 저장소 추가, 상세 ‘등록부에서 빼기’, 업무 패널 빈 등록부 안내) | `tower/RepoDetailPanel.tsx`(`RepoListView`), `repoRegistryStore.ts` `pickAndAddRepo`, `workpanels/WorkItemsPanel.tsx`, CLI `work_inbox_cli.rs` `repos_add`·`repos_remove`, gui `scripts/gui-steps/repo-manage.mjs` |
| 설정 → 저장소 탭(추가·이름·빼기 경고·끌어 순서) | `src/renderer/repoRegistry/RepoRegistryTab.tsx`, 순수 `repoRegistryTabModel.ts` |
| 상단 ‘저장소로 시작’ 검색(퍼지, 단축키 `repoStartShortcut`, `Shift+Enter`·`›_`로 저장소 터미널) | `src/renderer/repoRegistry/RepoStartPalette.tsx`, 순위 `repoSearch.ts`, 진입 `layout/TopBar.tsx`·`shortcuts/agentShortcuts.ts` |
| 저장소 터미널 `›_`(시작 창 `terminal` 모드로 캐릭터를 골라 `startRepoSession` `cwd`로 그 캐릭터 터미널, 진입 `startActions.ts` `openRepoTerminalWithPicker`; 캐릭터가 없을 때만 캐릭터·에이전트 없는 순수 셸 곁 탭 `repo-term-*`, 관찰 훅·CLI 래퍼 제외) | 세션 id `src-tauri/src/types.rs` `REPO_TERMINAL_PREFIX`·`is_repo_terminal_id`, 순수 셸 분기 `session/manager.rs`, 공유 타입 `src/shared/types/session.ts`, 스토어 `src/renderer/repoTerminal/repoTerminalStore.ts`, 탭·요약 바·브랜치 감시 `terminal/AgentTabStrip.tsx`·`TerminalHost.tsx`·`TerminalSummaryBar.tsx`·`labels/gitBranchWatcher.ts`, 진입 `tower/RepoDetailPanel.tsx`·`RepoWorktreesTab.tsx`·`workpanels/WorkItemsPanel.tsx`·`StartDialog.tsx`·`repoRegistry/RepoStartPalette.tsx` |
| 시작 창(보내기·플랜 ▶·예약/큐 켜기·저장소로 시작 공용: 후보·추천·동시 작업·재시작·CLI 덮어쓰기·첫 지시) | `src/renderer/workpanels/StartDialog.tsx`, 열기 `startDialogStore.ts`(`pickStart`), 진입 `startActions.ts`, 순수 `startDialogModel.ts` |
| 업무 패널 저장소별 묶음·‘지금 일하는 중’ 띠·편집기 저장소 칸 | `workpanels/WorkItemsPanel.tsx`·`repoGroups.ts` `repoGroupsOf`, `WorkingStrip.tsx`·`workingRows.ts`, `WorkEditor.tsx` `WorkRepoSelect` |
| 세션 폴더·저장소 해석(업무 → 큐 루트 → 플랜 루트 순 물려받기, 등록부 경로, 브랜치·워크트리 준비, last_used_at 갱신) | Rust `repo_registry/mod.rs`(`session_repo`·`touch`·`work_place`·`entry_for_dir`·`prepare_work_dir`·`worktree_default`·`worktree_owner`·`RepoSpec`·`resolve_spec`·`repo_label`), IPC `repo_prepare_work`, 세션 `session/manager.rs` `repo_key_of`·`cwd_of`, TS `repoRegistry/workPlace.ts`, 순수 `workpanels/workStart.ts`(`inheritedRepo`·`normalizeWorkRepo`·`resolveWorktree`·`worktreeOwner`·`recommendStartAgent`·`sameRepoWorkers`), 실행 `workpanels/workSendStore.ts` `startWork`·`startRepoSession` |
| 업무 워크트리 정리(병합·깨끗함·쓰는 세션 없음·업무 끝남·10분 지남만, `office/` 브랜치 함께), 주기 검토(시작 1분 뒤·설정 주기·업무 완료, 설정 `worktreeSweepMode` 확인받고/바로/끔·`worktreeSweepMinutes`), 정리 검토 카드·확인 창, 저장소 상세 워크트리 탭 | Rust `repo_registry/worktrees.rs`(`list`·`clean`, `only` 목록은 지우기 직전 재판정), IPC `repo_worktrees`·`repo_worktrees_clean`(`ipc/commands/repo_registry.rs`, `ids`), 렌더러 `repoRegistry/worktreeSweep.ts`·`worktreeReviewStore.ts`·`WorktreeReview.tsx`, 설정 `RepoRegistryTab.tsx` `WorktreeSweepSetting`, `tower/RepoWorktreesTab.tsx`, 화면 확인 `scripts/gui-steps/worktree-review.mjs`, 검토 배너 재시작 자리 `workPlace.ts` `outsideWorktree` |
| `office-task start`·`repos`(CLI → 실행 중인 앱) | 요청 파일 `<app_data>/task-requests/<id>.json` ↔ `.result.json`: Rust `task_control.rs`(op `start`은 웹 상태판 다리로 렌더러 op `work-start`, op `repo-workers`는 Rust가 답함), CLI `work_inbox_cli.rs`, 렌더러 처리 `workpanels/workStartControl.ts`(`handleWorkStart`·`resolveStartAgent`) |
| 첫 실행 이주 화면 알림 | `repoRegistry/repoRegistryStore.ts` `installRepoMigrationNotice`(IPC `repo_migration_notice`) |

### 저장소 스크립트

사용 안내는 [remote-and-link.md의 저장소 스크립트](remote-and-link.md#저장소-스크립트)에 있다.

| 무엇 | 어디 |
| --- | --- |
| 저장·켜기 지문·캐릭터 실행, 프로세스·출력, 에이전트 CLI | `src-tauri/src/repo_scripts/` (`mod.rs`, `runtime.rs`, `cli.rs`의 `office-script`), 세션 안내 `src-tauri/src/office_instructions.rs` |
| 앱 IPC·관리 창·공유 타입 | `src-tauri/src/ipc/commands/repo_scripts.rs`, `src/renderer/repoScripts/RepoScriptsDialog.tsx`, `src/shared/types/repoScripts.ts` |
| 웹 실행·출력 화면·다른 머신 중계 | `src-tauri/src/webdash/script_routes.rs`(캐릭터), `repo_routes.rs` `/api/repos/:id/scripts`(저장소, `repo_scripts::repo_target`·`*_at`), `src-tauri/web/scripts.js`(주인 `{agentId, scriptsBase, repoOwner}`), 링크 물음 `scripts`는 `src-tauri/src/link/share.rs` |
| 화면 확인 | 웹 `scripts/dash-repos-shot.mjs`(저장소 탭)·`dash-scripts-shot.mjs`(다른 머신 캐릭터), 앱 `scripts/gui-steps/repo-scripts.mjs` (`--scenario machines`) |

### 머신 연동·파일 보내기·에이전트 대화

사용 안내는 [remote-and-link.md의 머신 연동](remote-and-link.md#머신-연동-호스트클라이언트)에 있다.

| 무엇 | 어디 |
| --- | --- |
| 링크 설정·프로토콜·호스트/클라이언트·TLS·아웃박스 | `link/` (`mod.rs`, `protocol.rs`, `host.rs`, `client.rs`, `client_tls.rs`, `outbox.rs`, `address.rs`), `ipc/commands/link.rs` |
| 원격 보기·원격 조작(연동 머신 건물·원격 대화) | `link/share.rs`, `link/remote.rs`(`RemoteFloor` 등록부 층·`RemoteCharacter.repo_key`, `link-remote.json`에 남김, `remote::current`), 렌더러 `link/` (`linkStore.ts`, `remoteFloors.ts`, `RemoteFloorBar.tsx`, `RemoteChatDialog.tsx`), `settings/LinkSection.tsx` |
| 원격 업무 분배·저장소 클론 매칭·원격 토의·다른 머신 업무 보드 | `link/work.rs`(`repo_report` 등록부 보고·`registry_root`·`work_dir` 등록부 → 클론 → 홈), `link/board.rs`(사본 `client-board`·조작 `board-op`, 사본 `ops`로 새 조작 지원 판단 `supports`·옛 앱 `link-board-unsupported`, 시작 후보 `renderer/link/remoteWork.ts` `machineHasRepo`·`remoteBoard.ts` `defaultRemotePick`, IPC `link_board_list`·`link_board_op`, 타입 `RemoteBoard` `src/shared/types/link.ts`, 웹 업무 탭 `web/tasks.js` `renderBoardBar`·`boardChars`·`isHere`·`itemRepo`와 `web/dash.js` 보드별 사본 `boards`·`remoteBoardIds`),
 `link/repos.rs`, `link/discuss.rs`, 렌더러 `link/remoteWork.ts`, `link/receivedWork.ts`, `discussion/remoteDiscussion.ts`, `discussion/participants.ts` |
| 앱 업무 패널 원격 보드·저장소별 묶기 | 렌더러 `link/remoteBoard.ts`(별도 스토어·폴링·`link_board_op`), `workpanels/` (`WorkBoardBar.tsx` 보드 고르기, `RemoteBoardView.tsx`, `repoGroups.ts` `repoGroupsOf`), 원격 편집 `WorkEditor` `board`·`WorkScheduleSection` `remote`, 계약 픽스처 `src/shared/contract-fixtures/link-board.json`(대조 `webdash/board.rs` 테스트) |
| 머신 간 파일 보내기(`office-file`·`ctl file`) | `files/` (`mod.rs`, `model.rs`, `manifest.rs`, `receive.rs`, `engine.rs`, `cli.rs`), `link/files.rs`, `control/files.rs`, `ipc/commands/files.rs`, 렌더러 `files/` (`filesStore.ts`, `FilesDialog.tsx`) |
| 에이전트끼리 조회·대화(`office-peer`) | `peer/` (`mod.rs`, `cli.rs`), `link/peer.rs`, `settings/LinkSection.tsx`(`PeerTalkSection`) |
| 저장소 공유 메모(`office-memo`): 저장·세션 목차, CLI, 연동 사본·쓰기 올리기, 설정 토글 | `repo_memo/` (`mod.rs`, `store.rs`, `cli.rs`, `sync.rs`), 저장소 키 `link/repos.rs`(`RepoId`), `settings/LinkSection.tsx`(`RepoMemoSection`) |
| 저장소 메모 화면: 화면 계약(목록·판 지문·판 확인 쓰기), 웹 라우트·시트, 앱 IPC·창 | `repo_memo/screen.rs`, 캐릭터 저장소 `webdash/snapshot.rs`(`character_repos`), `webdash/memo_routes.rs`, `src-tauri/web/memo.js`, `ipc/commands/repo_memo.rs`, 렌더러 `repoMemo/` (`RepoMemoBoard.tsx` 편집판 — 창과 오른쪽 패널 저장소 상세 메모 탭이 함께 씀, `RepoMemoDialog.tsx`, `repoMemoModel.ts`), 타입 `src/shared/types/repoMemo.ts` |
| 머신 간 캐릭터 보내기(`office-character send`·`machines`) | 번들 `character_proposal/bundle.rs`(`PortableProfile`·`CharacterBundle`, 로컬 환경 필드 제외·PNG base64), 링크 `link/character.rs`(`character-import`·`character-send`·`character-send-res`, 호스트가 보낸 쪽 머신 id·이름 덮어씀), CLI `character_proposal/cli.rs`·요청 감시 `<app_data>/character-requests/` |
| gui 확인 | `scripts/gui-steps/link.mjs`, `machines.mjs`(연동 머신 건물·건물 고르기), `machines-character.mjs`(`--scenario machines-character`), `remote-board.mjs`(앱 업무 패널 원격 보드, `--scenario machines-work`), `discussion-machines.mjs`, `files.mjs`, `repo-memo.mjs`, `repo-detail-memo.mjs`(저장소 상세 메모 탭) |

### 팀 토의

사용 안내는 [work-and-cli.md의 팀 토의](work-and-cli.md#팀-토의)에 있다.

| 무엇 | 어디 |
| --- | --- |
| 타입·계약 fixture | TS `src/shared/types/role.ts`·`discussion.ts`, Rust `src-tauri/src/types.rs`, `src/shared/contract-fixtures/` (`roles-file.json`, `discussions-file.json`, `*-discussion-*.json`) |
| Rust 커맨드 | `ipc/commands/persistence.rs`(저장·메모·수신함), `ipc/commands/work_panels.rs`(탭 세션·ctl 회신), `ipc/commands/doc_view.rs`(메모·속기록 브라우저 열기) |
| 역할·토의 저장소와 CLI 수신함 | `persistence/role_store.rs`·`role_inbox.rs`·`discussion_store.rs`·`discussion_inbox.rs`, CLI `role_cli.rs`·`discussion_cli.rs`, 렌더러 `discussion/roleStore.ts`·`RolesDialog.tsx`·`discussionStore.ts`·`discussionInbox.ts` |
| 토의 탭 세션·사회자 진행·결정 메모 | Rust `discussion_session.rs`, 렌더러 `discussion/` (`discussionSessionStore.ts`, `discussionRun.ts`, `discussionMemo.ts`, `DiscussionSection.tsx`, `DiscussionEditor.tsx`) |
| `ctl discuss` 중계 | `control/discussion.rs`, `control/client.rs`, 렌더러 `discussion/discussionControl.ts` |
| 오피스 회의실 연출·회의록 보드·속기록 | `discussion/` (`officeStage.ts`, `meetingBoardModel.ts`, `MeetingBoard.tsx`, `transcriptModel.ts`, `DiscussionTranscript.tsx`), `office/` (`map/mapData.ts`, `entities/MeetingAvatar.ts`, `entities/DiscussionOverlay.ts`) |
| gui 확인 | 시나리오 `discussions`·`meeting`·`meeting-machines`·`discussions-machines`, 스크립트 `scripts/gui-steps/discussion*.mjs` |

### 도구

| 무엇 | 어디 |
| --- | --- |
| 헤드리스 GUI 확인 `npm run gui:shot` | `scripts/gui-shot.mjs`, 가짜 백엔드·시나리오 `src/renderer/guiHarness/`, 스텝 스크립트 `scripts/gui-steps/` |
| 빌드·서명·스크린샷·버전 스크립트 | [scripts/README.md](../scripts/README.md) |
