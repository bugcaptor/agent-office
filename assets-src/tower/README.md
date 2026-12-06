# 저장소 타워 그림 원본

사이드뷰 픽셀아트 타워(`src/renderer/office/tower/`)의 부품 그림 원본이다. 부품은 모두 **목표 해상도로 점을 직접 찍은 문자 격자**이고,
`node scripts/tower-pixel.mjs build`가 한 장의 아틀라스 모듈 `src/renderer/office/tower/art/towerPixelAtlas.generated.ts`(PNG data
URL + 프레임, 그림 px)로 묶는다(풍경 세트는 풍경마다 `towerPixelAtlas.<풍경>.generated.ts`와 목록 `towerSceneAtlases.generated.ts`).
엔진은 그 파일만 읽는다 — 손으로 고치지 않는다.

| 파일 | 내용 |
| --- | --- |
| `pixel/<이름>.txt` | 부품 하나(아래 형식). 파일 이름 = 부품 이름 = `TowerArtName` |
| `pixel/palette.txt` | 공용 팔레트(`기호 #rrggbb 설명`) |
| `scenes/<풍경>/<이름>.txt` | 풍경 세트: 그 풍경이 **덮어쓰는 부품**(공용과 같은 이름이면 대체)과 **풍경 전용 소품**. 풍경 id는 `src/shared/scenes.ts` |
| `scenes/<풍경>/palette.txt` | 풍경 팔레트 확장(공용 팔레트에 더하는 풍경 색만, 기호가 공용과 겹치면 안 된다) |
| `keyart.png` | 분위기 참고 그림('벽돌 디오라마'). 런타임·빌드에 쓰지 않는다 |
| `out/` | 확인용 그림(git 제외): `pixel/preview.png`·`tile.png`·`mock.png`·`atlas.png`·`report.txt`, 풍경 세트는 `pixel/<풍경>/` |

예전 생성 시트 파이프라인(Codex 시트 → `scripts/tower-art.mjs`로 줄이기, `raw/`·`prompts/`·`manifest.json`)은 12-06에 모든 부품을
직접 작화로 바꾸며 지웠다. 줄인 그림은 형태가 뭉개지고 대칭이 깨져 쓰지 않는다. 필요하면 git 이력(커밋 4205a902 이전)에서 찾는다.

## 밀도

- **그림 1px = 월드 0.5px**(`ART_DENSITY` 2). 캐릭터 칸 64 그림 px = 월드 32px(몸 16 × `CHARACTER_SCALE` 2), 타일 16 월드 px =
  32 그림 px, 층 높이 96 그림 px.
- 엔진: 아틀라스 텍스처 해상도 2, 놓는 자리는 그림 px 격자(`snapArt`), 층 뒷면은 해상도 2로 굽는다 — 새 Graphics 좌표도 0.5 격자에 둔다.
  카메라는 기기 px / 그림 px = 배율 × dpr / 2가 정수인 배율만 쓴다(`zoomUnit`). 캐릭터 커스텀 시트는 이 밀도를 따르지 않는다:
  화면에 그려지는 크기(배율 × 몸 2 × dpr)에 맞춰 원본(칸 256)에서 면적 평균으로 줄여, 가까이 보면 원본 해상도까지 보인다
  (`OfficeWorld` `setRenderScale`). 생성 그림은 격자가 없어 칸 64로 고정해 줄이면 흐리기 때문이다. `artDensity`는 위치만 그림 px 격자에 맞춘다.

## 격자 형식

```
# desk 60x26 책상 정면(앉은 사람 앞), 8개 층에서 간격 4
.oooooooooooo…
oyyyyyyyyyyyy…
```

- 첫 줄 `# <이름> <w>x<h> [메모]`. 그다음 정확히 h줄, 줄마다 정확히 w글자. `.`은 투명, 그 밖의 글자는 팔레트 기호.
- 빈 줄과 `;`로 시작하는 줄은 건너뛴다(메모용).
- 격자는 직접 쓰거나, 사각형·거울 같은 도형 보조(일회용 스크립트)로 뼈대를 만든 뒤 점 단위로 다듬는다. **줄이기(리샘플)로 만들지 않는다.**
- 유리 자리(창·아치 창)는 투명으로 두고 엔진이 하늘색을 깐다. 타일 부품(`brick`·`shaft`·`wallpaper`·`slab`·`floor_planks`·
  `baseboard`·`parapet`·`sidewalk`·`soil`·`grass`·`skyline`)은 이음매가 맞게 그린다.

## 팔레트 규칙

- 부품은 `palette.txt`의 기호만 쓴다(지금 36색). 새 색이 꼭 필요하면 이유를 주석으로 적고 더한다 — 전체 48색 안팎.
- 계열마다 어두움 → 밝음 3~4단계(나무 `d m n l h y`, 금속 `k s t u v w`, 크림 `A B C D`, 잎 `e f g i`, 파랑 `b c x z`, 빨강 `R S T`,
  테라코타 `P O Q`, 노랑 `Y Z W`, 먼 도시 `E F`). 외곽선은 `o`(따뜻한 검정).
- 시간대(낮·노을·밤·핍보이)는 스프라이트 색조 곱하기다. 가장 밝은 색을 넓게 깔면 낮에 하얗게 뜨므로 하이라이트는 가장자리 1~2줄로만.

## 품질 기준

- 1px 외곽선(`o`)은 끊김 없이, 곡선 계단은 고르게(1-1-2 같은 불규칙 계단 금지), 외톨이 점·잡음 없음. 먼 배경(`skyline`)만 외곽선 없음.
- 대칭 물건(책상·의자·탁자·창·문·조명·정수기·랙 등)은 정확히 좌우 대칭. 비대칭 디테일(책 색, 화이트보드 펜, 버튼, LED)은 의도한 곳에만.
- 빛은 위·왼쪽 위에서. 대칭 물건은 위에서 오는 빛(윗면 밝게·아랫면 그늘)으로 대칭을 지킨다.
- 캐릭터(64px)와 나란히 놓아(`mock`) 크기·밀도를 본다. 앉은 모습(의자 → 캐릭터 → 책상 → 노트북 순서)이 자연스러워야 한다.
- 같은 물건이 다른 물건처럼 읽히지 않게 — 예: 의자 등받이는 천 색(사무 의자 남색, 회의 의자 빨강)이라 노트북·모니터 회색과 갈린다.

## 풍경 세트

사무실(기본)은 `pixel/` 공용 부품 그대로다. 다른 풍경은 `scenes/<풍경>/`에 바꿀 부품만 둔다.

- **덮어쓰기**: 공용과 같은 이름(`brick`·`wallpaper`·`window`·`parapet`·`skyline`·`grass`·`tree`…)이면 그 풍경에서는 세트 것을 쓴다.
  크기는 바뀌어도 되지만 타일 부품은 같은 이음매 규칙을 지키고, 층 높이(96)·타일(32)에 맞는 크기로 그린다.
- **전용 소품**: 공용에 없는 이름(예: 야자수·파라솔)은 그 풍경에서만 쓴다. 이름은 풍경을 알 수 있게(`palm`, `parasol`…).
- **공유(덮어쓰지 않는다)**: 책상·의자·노트북·카페 탁자·안내 데스크 자리·엘리베이터(`car_*`·`landing`)·랙·간판·상태 불빛.
  건물 실루엣(층 배치 `towerLayout`)은 바꾸지 않는다 — 외벽 재질·옥상·땅·바깥 물건·방 마감·소품으로 풍경을 낸다.
- **팔레트**: 공용 36색 + 풍경 색 16 안팎(`report.txt`에 풍경별 추가 색 수, 16을 넘으면 표시). 램프마다 3~4단계, 외곽선은 공용 `o`.
- **배치·값**: 그림이 아닌 풍경별 값(하늘 보정, 땅·외벽·옥상 부품, 먼 풍경 띠, 바깥 물건과 해 진 뒤 불빛, 방마다 창·소품·천장등 자리,
  벽지 색 규칙, 멀리 보기 색)은 `src/renderer/office/tower/art/towerScenes.ts`의 풍경 정의 한 곳에 쓴다(사무실 = `OFFICE`).
  소품은 층 배치를 바꾸지 않는 자리(벽 장식·바깥·옥상·로비 빈 곳·회의실 벽)에 둔다.
- **땅속 외벽**: 풍경 정의 `exterior.underWall`(선택)을 주면 땅속 층(서버실) 외벽과 기초 벽을 그 부품으로 그린다(없으면 `wall`).
  계곡은 통나무 외벽 + 막돌 기초(`stone_wall`).
- **창 밖 풍경 띠**: 창 유리는 투명으로 두고, 바다·산처럼 유리 아래쪽에 보일 것은 풍경 정의 `windowView`(창 종류마다 수평선 높이 +
  위에서 아래로 띠 색·높이)로 엔진이 깐다 — 바깥 그늘을 곱해 시간대를 따른다(그림에 구우면 밤에도 낮 색으로 남는다).
- **풍경 기준(해변, 12-06)**: 덮어쓴 부품 13(외벽 `brick`·난간 `parapet`·먼 띠 `skyline`·땅 `grass`·`sidewalk`·`soil`·벽지 `wallpaper`·
  바닥 단면 `floor_planks`·창 `window`·`window_arch`·천장등 `lamp_on`·`lamp_off`·차양 `awning`), 전용 소품 13(바깥·옥상 6, 방 7),
  추가 색 11, 바깥 = 먼 띠 + 땅 3단 + 양옆 물건 7~9개(해 지면 켜지는 불빛 포함), 옥상 물건 4~5개, 방 소품은 층마다 사무실 자리를
  바꿔 끼우는 정도(저장소 층 1 + 넉넉한 층 5~6, 회의실 4~5, 로비 8~9). 서버실은 사무실 그대로. 캡처 `tower-scene.mjs` 14장 +
  웹 타워(`DASH_SCENE=<풍경> node scripts/dash-tower-shot.mjs`).
- **계곡(12-06)**: 해변 기준 그대로 — 덮어쓴 부품 13(해변과 같은 목록), 전용 소품 14(바깥·옥상 `pine`·`tent`·`campfire`(불빛)·
  `rock`·`stump`·`chimney`, 방 `woodpile`·`paddles`·`mountain_pic`·`kettle_shelf`·`camp_mat`·`pine_pot`·`cabin_eave`, 땅속 외벽
  `stone_wall`), 추가 색 14(돌 L→U, 침엽수 H→K, 물 G·V, 먼 산 j·p·q, 불꽃 X). 통나무·풀은 공용 나무·잎 램프를 쓴다. 실내 통나무 벽은
  외벽보다 한 단계 밝게(외벽과 방이 갈리게), 저장소 벽 색은 흰색과 6:4로 섞어 옅게 곱한다.
- **우주선(12-06)**: 해변 기준에 덮어쓴 부품 15(해변 목록 + 걸레받이 `baseboard` 조명 띠·문 `door` 에어록), 전용 소품 17(바깥·옥상
  `guide_light`(시안 불빛)·`shuttle`·`crystal`·`boulder`·`cargo`·`dish`·`thruster`(노즐 불빛), 하늘 `planet`·`nebula`, 방 `hydro_pod`·
  `holo_pad`·`nav_console`·`status_screen`·`star_chart`·`bridge_header`·`hazard_mat`, 땅속 외벽 `hull_plate`), 추가 색 13(시안 G·H·I,
  보라 J·K, 행성 지표 L→U, 먼 능선 j·p·q, 성운 a). 선체·격벽·데크는 공용 금속(k→w)을 쓴다. 하늘은 시간대와 상관없는 우주 — 풍경 정의
  `sky`에서 낮·노을·밤의 하늘 색을 같게 두고 별을 늘 띄우며(`starCount`로 더 빽빽하게), `skyArt`(하늘 그림: 건물 끝에서 잰 거리·옥상 위 높이)가
  해·달을 대신한다. 시간대는 바깥 조명 색(`shade`)과 방 어둠으로만 드러난다(단색 화면은 공용 초록 하늘). 불빛 색 `cyan`(유도등·추진기).
- **성(12-06)**: 해변 기준에 덮어쓴 부품 15(해변 목록 + 걸레받이 `baseboard` 돌 띠·문 `door` 홍예석 나무 양문), 전용 소품 15(바깥·옥상
  `torch_post`(불빛)·`hedge_cone`·`well`·`barrel`·`turret`·`flag`·`brazier`(불빛), 방 `crest`·`tapestry`·`sconce`·`armor`·`red_carpet`·
  `royal_canopy`·`goblet_shelf`·`topiary_pot`, 바깥 나무는 공용 `tree`), 추가 색 14(성돌 G→K, 보라 L·M·N, 먼 언덕·마을 j·p·a·q·r, 불꽃 X).
  실내 석벽은 공용 크림, 외벽 석축은 성돌로 어둡게(저장소 색은 흰색과 반반 섞어 곱함). 흉벽 `parapet`은 64x24로 공용(16)보다 높다 —
  옥상 물건 발(옥상 위 월드 6)이 총안 바닥(월드 7)보다 낮아 돌 띠 뒤에 숨는다(총안 사이로 떠 보이지 않게). 로비 아치 창은 유리 전체가
  불투명 스테인드글라스라 창 밖 띠가 가려지고, 작은 창은 아치 머리만 색유리·아래는 맑은 유리(창 밖 언덕 띠). 땅속 외벽은 따로 그리지 않고
  `underTint`로 석축을 어둡게 쓴다.
- **초원(12-06)**: 해변 기준에 덮어쓴 부품 15(해변 목록 + 걸레받이 `baseboard` 칠한 나무 굽·문 `door` 게르 칠한 양문), 전용 소품 15(바깥·옥상
  `ger`·`hitch_post`(말뚝 등불, 성 횃불 기둥과 같은 불꽃 자리)·`shrub`·`ovoo`·`banner`, 방 `ornament_plate`·`wall_rug`·`chest`·`flower_pot`·
  `airag_barrel`·`iron_stove`·`low_table`·`felt_rug`·`ger_canopy`·`morin_khuur`), 추가 색 11(초원 풀 G·H·I·J, 들꽃 보라 L·M, 먼 산·언덕 j·p·a·r,
  불꽃 X). 펠트는 공용 크림, 칠한 나무는 공용 테라코타·빨강, 기하 문양 띠는 공용 파랑·노랑. 외벽은 누빔 펠트(B)로 어둡게, 실내는 크림 펠트(C) 위
  나무 격자로 밝게(저장소 색은 흰색과 0.45 섞어 곱함). 무쇠 화로 불꽃은 방 소품 불빛(풍경 정의 `RoomProp.glow`): 바깥 불빛과 같은 규칙으로
  불꽃 칸을 색조 없이 다시 칠하고 해가 지면 둘레 빛을 더해, 방 불을 꺼도 밝다. 화로 굴뚝은 바닥에서 천장까지(그림 84 = 방 안 높이).
- **크루즈(12-06)**: 해변 기준에 덮어쓴 부품 15(해변 목록 + 걸레받이 `baseboard` 티크·놋쇠 띠·문 `door` 흰 틀 티크 양문), 전용 소품 16(바깥·옥상
  `buoy`(빨간 불빛)·`lifeboat`·`dolphin`·`gull_post`·`funnel`·`radar_mast`(항공등)·`deck_chair`·`pool`, 방 `ship_wheel`·`telegraph`·`life_ring`·
  `sea_chart`·`bar_shelf`·`cocktail`·`palm_planter`, 땅속 외벽 `hull_red`), 추가 색 12(바다 N·G·H·I·J·K, 수영장 L, 구조 주황 X, 먼 바다·섬 a·j·p·q).
  흰 선체는 공용 금속(차갑게), 실내 흰 패널은 공용 크림(따뜻하고 밝게, 저장소 색은 흰색과 반반 섞어 곱함), 티크는 공용 나무, 놋쇠는 공용 노랑.
  땅 대신 바다: `grass` = 물마루, `sidewalk` = 수면, `soil` = 물속, 땅속 외벽 `hull_red`(흘수선 아래 빨간 방오 도료). 물에 뜬 바깥 물건은
  밑동에 물결 띠(땅 물결과 같은 I·H)를 그려 물에 잠긴 듯 보인다. 작은 창 `window`는 40x40 놋쇠 현창 — 풍경 정의 `roundWindow`면 엔진이
  유리를 둥글게(그림 가운데 원, 반지름 = 짧은 변 / 2 - 2.5) 깔고 창 밖 띠도 그 원 안에만 칠한다. 난간 `parapet`은 128x28(구명환이 128마다,
  옥상 물건 발은 불워크 뒤에 숨는다).
- **공장(12-06)**: 해변 기준에 덮어쓴 부품 15(해변 목록 + 걸레받이 `baseboard` 노란 선·줄무늬 강판·문 `door` 빗금 기둥 셔터), 전용 소품 16(바깥·옥상
  `yard_light`(투광등 불빛)·`drum`·`forklift`·`pallet_crates`·`bollard`·`sawtooth`·`smokestack`·`roof_fan`(+ 공용 `antenna`), 방 `gauge`·`pegboard`·
  `tool_chest`·`extinguisher`·`conveyor`·`hazard_zone`·`control_board`, 땅속 외벽 `foundation`), 추가 색 12(산업 벽돌 G→J, 콘크리트 K→N·기름 얼룩 U,
  먼 공장 지대 j·p·연기 a). 사무실도 벽돌이라 갈리게 — 외벽은 사무실 테라코타보다 어둡고 붉은 벽돌 11x3에 회색 줄눈, 타일 양 끝 철골 기둥(외벽 한 칸이
  철골 틀에 벽돌을 메운 모양), 옥상은 노란 안전 난간(64x28, 아래 16줄이 갓·벽돌이라 옥상 물건 발이 숨는다). 벽지 `wallpaper`는 64x84 — 방 안 높이
  (층 96 − 바닥판 12) 한 장이라 천장 아래 노출 배관이 층마다 한 번만 지나고, 허리 아래 두 톤 블록 벽(저장소 색은 흰색과 반반 섞어 곱함). 철골·셔터·
  배관·기계는 공용 금속, 노란 난간·빗금은 공용 노랑, 드럼통은 공용 파랑, 공구함·소화기는 공용 빨강, 팔레트·상자는 공용 나무. 톱니 지붕은 한 칸(64)을
  옥상에 붙여 셋 놓는다.
- **화산(12-06)**: 해변 기준에 덮어쓴 부품 15(해변 목록 + 걸레받이 `baseboard` 흑요석·문 `door` 현무암 문틀 쇠 양문), 전용 소품 15(바깥·옥상
  `lava_lantern`(화로 등 불빛)·`lava_pool`(용암 웅덩이 불빛)·`obsidian_rock`·`lava_flower`·`ore_cart`·`forge_chimney`(+ 공용 `antenna`), 방 `anvil`·
  `forge`(화덕 불빛)·`forge_emblem`·`tool_rack`·`quench_barrel`·`lava_bar`·`throne_crest`·`ember_rug`, 땅속 외벽 `magma_rock`), 추가 색 16(현무암 G→J,
  응회암 K·L·M, 용암 N·U·V, 흑요석 X·r·q, 먼 화산 j·p·연기 a — 기준 상한). 외벽은 주상절리 현무암 기둥(용암 빛 틈), 실내는 응회암 막돌(보로노이
  돌 — 외벽보다 밝게, 저장소 색은 흰색과 반반 섞어 곱함), 바닥 단면은 흑요석 판. 쇠는 공용 금속, 불꽃 속은 공용 노랑. 불빛 색 `lava`(주황 — 용암·
  화덕·화로 등). 하늘은 재 낀 하늘: 낮도 잿빛 남색 → 흙먼지 살구로 밝지 않게, 노을은 붉게, 밤 지평선은 용암 빛으로 붉고 별은 적게(`starCount` 140).
  땅속 `soil`은 64x64(32면 마그마 맥이 빗금처럼 반복돼 보인다). 난간 `parapet`은 64x24(부러진 기둥 끝 아래 16줄이 막혀 옥상 물건 발이 숨는다).
- **좀비(12-06)**: 해변 기준에 덮어쓴 부품 15(해변 목록 + 걸레받이 `baseboard` 청테이프 붙인 널·문 `door` 빗장·자물쇠 건 널 문), 전용 소품 16(바깥·옥상
  `burn_barrel`(드럼통 모닥불 불빛)·`dead_tree`(까마귀)·`barbed_fence`·`tire_stack`·`barricade`(깡통 경보)·`sandbags`·`watch_tower`(처마 랜턴 불빛)·
  `water_barrel`·`solar_panel`(+ 공용 `antenna`), 방 `bedroll`·`radio_bench`(랜턴 불빛)·`ration_shelf`·`tally_board`·`survival_map`·`supply_canopy`, 땅속 외벽
  `cinder_block`), 추가 색 16(낡은 널 G→J, 국방 천 K·L·M, 녹 N·U·V, 아스팔트 X·r·q, 먼 폐건물 j·p·연기 a). 아기자기한 생존자 기지 — 핏자국·시체 없이
  "고쳐 쓴 흔적"(덧댄 널·못·헝겊 패치·청테이프·주워 온 통조림)으로 폐허감을 낸다. 외벽 `brick`은 32x96(층 높이 한 장 — 녹슨 골함석·새 널·함석 덧판이
  층마다 한 번), 벽지 `wallpaper`는 128x84(방 안 높이 한 장, 헝겊 패치 넷만 — 64x32로 촘촘히 반복하면 번잡하다, 저장소 색은 흰색과 반반 섞어 곱함).
  창은 X자 못질 판자, 로비 아치 창은 가로 판자 셋(판자 사이로 창 밖 폐건물 띠). 하늘은 흐린 하늘(낮 회청 → 잿빛, 노을 탁한 자주 → 흙빛 주황,
  밤 별 90). 먼 띠 `skyline`의 깨진 창은 투명이라 하늘이 비친다(앞 줄 창 뒤에 뒤 줄 건물이 있으면 뒤 줄 색).
- **크기**: 웹 타워 번들(IIFE 한 파일)은 모든 아틀라스를 data URL로 품는다. `build`가 `report.txt`에 번들 크기를 적는다
  (12-06 기준 사무실+해변+계곡+우주선+성+초원+크루즈+공장+화산+좀비 약 796KB — 풍경 세트 PNG 각 7KB 안팎, 풍경 하나에 약 13~14KB) — 크게 늘면 풍경별 지연 로드를 검토한다.

### 풍경 10종(12-06)

| 풍경 | 정의 | 부품(덮어쓴 것 + 전용) | 추가 색 |
| --- | --- | --- | --- |
| 사무실(기본) | `OFFICE` | 공용 63 | 공용 36 |
| 해변 | `BEACH` | 26 (13 + 13) | 11 |
| 계곡 | `VALLEY` | 27 (13 + 14) | 14 |
| 우주선 | `SPACESHIP` | 32 (15 + 17) | 13 |
| 성 | `CASTLE` | 30 (15 + 15) | 14 |
| 초원 | `STEPPE` | 30 (15 + 15) | 11 |
| 크루즈 | `CRUISE` | 31 (15 + 16) | 12 |
| 공장 | `FACTORY` | 31 (15 + 16) | 12 |
| 화산 | `VOLCANO` | 30 (15 + 15) | 16 |
| 좀비 | `ZOMBIE` | 31 (15 + 16) | 16 |

풍경은 머신별 설정이다(🎨 메뉴, 저장은 `theme/sceneStorage.ts`). 이 머신 건물은 고른 풍경으로, 연동 머신 건물은 그 머신이 보낸 풍경으로,
웹 타워는 접속한 머신 풍경으로 그린다(데이터 흐름은 `docs/README.md` "연동 머신 건물"). 예전 사무실 씬의 타일 그리기 풍경은 지웠다 — 풍경은 이 세트만이다.

### 풍경 하나를 더하거나 고치는 순서

1. `src/shared/scenes.ts`에 id(새 풍경일 때), `scenes/<풍경>/palette.txt`에 추가 색(16 안팎, 공용 기호와 겹치지 않게).
2. 덮어쓸 부품(`brick`·`parapet`·`skyline`·`grass`·`sidewalk`·`soil`·`wallpaper`·`floor_planks`·`baseboard`·`window`·`window_arch`·
   `lamp_on`·`lamp_off`·`awning`·`door`)과 전용 소품을 목표 해상도로 찍는다 — 도형 보조로 뼈대를 만들고 점 단위로 다듬는다.
3. `check`·`preview`·`tile --scene <풍경>`, `mock --scene <풍경>`으로 캐릭터와 나란히 크기·밀도를 본다. 그다음 `build`.
4. `art/towerScenes.ts`에 풍경 정의(하늘 보정·땅·외벽·옥상·바깥 물건·방 소품 자리·창 밖 띠·불빛)를 쓰고 `TOWER_SCENE_DEFS`에 넣는다.
5. 화면 확인(아래): 그 풍경의 `tower-scene.mjs`, 다른 풍경과 나란히 `tower-scene-grid.mjs`, 웹 `DASH_SCENE`.

## 도구(`scripts/tower-pixel.mjs`)

```sh
node scripts/tower-pixel.mjs check [이름…]    # 크기·기호 검사
node scripts/tower-pixel.mjs preview [이름…]  # out/pixel/preview.png(8배, 체크무늬 바탕) + 부품별 1배 PNG
node scripts/tower-pixel.mjs tile [이름…]     # out/pixel/tile.png: 타일을 3×3(가로 띠 4×2)으로 이어 4배 — 이음매 점검
node scripts/tower-pixel.mjs mock [시트.png…]  # out/pixel/mock.png: 책상·의자 뒤에 커스텀 캐릭터(64px) 앉힌 4배 미리보기
node scripts/tower-pixel.mjs build            # 아틀라스 모듈(공용 + 모든 풍경 세트 + 목록) + out/pixel/atlas.png·report.txt
node scripts/tower-pixel.mjs check --scene beach   # 풍경 세트(check·preview·tile·mock 모두 --scene, 출력은 out/pixel/beach/)
```

부품을 더하거나 빼면 `TowerArtName` 타입이 바뀌므로 `art/towerScenes.ts`의 배치(풍경 정의)도 함께 고친다.

## 화면 확인

- 풍경: `TOWER_SCENE=<풍경> npm run gui:shot -- --scenario tower --script scripts/gui-steps/tower-scene.mjs --dpr 2 --size 1920x1200`
  — 시간대 4종·멀리 보기(낮·밤)·층 가까이(저장소 층·로비·회의실·서버실)·옥상·땅(낮·밤)을 `scene-<풍경>-*`로 찍는다.
- `npm run gui:shot -- --scenario tower --script scripts/gui-steps/<단계>.mjs --dpr 2 --size 1920x1200`
  - `tower.mjs` 낮·밤·노을·핍보이·가까이, `tower-rooms.mjs` 회의실·로비, `tower-structure.mjs` 서버실·엘리베이터,
    `tower-outside.mjs` 옥상·바깥 시간대 4종, `tower-lift.mjs` 엘리베이터 동작.
- 전체 점검: `npm run gui:shot -- --scenario tower --script scripts/gui-steps/tower-scene-grid.mjs --dpr 1 --size 1280x900` — 10종 × 시간대 4종을
  한 장(`scene-grid.png`, 행 = 풍경, 열 = 낮·노을·밤·핍보이)으로 모은다. 풍경 사이 품질 차이를 볼 때 쓴다(칸은 줄인 그림이라 점 확인은 원본 칸 PNG로).
- 연동 머신 건물: `npm run gui:shot -- --scenario machines --script scripts/gui-steps/machines.mjs` — 붙은 머신(studio-pc)은 화산 풍경, 이 머신은 사무실.
- 웹 상태판: `npm run build:web-tower && node scripts/dash-tower-shot.mjs [출력 폴더]` — 접속 머신 풍경은 `DASH_SCENE=<풍경>`,
  연동 머신(ZOMENDESK) 건물 풍경은 `DASH_REMOTE_SCENE=<풍경>`(둘 다 주면 그 풍경으로 그렸는지 단언한다).
- 화면을 확대해 그림 1px이 고른 정수 기기 px인지 본다(배율이 단위에 안 맞는 좁은 화면 — 배율 1 — 은 예외).
