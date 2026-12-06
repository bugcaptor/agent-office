# 저장소 타워 그림 원본

사이드뷰 픽셀아트 타워(`src/renderer/office/tower/`)의 부품 그림 원본이다. 부품은 모두 **목표 해상도로 점을 직접 찍은 문자 격자**이고,
`node scripts/tower-pixel.mjs build`가 한 장의 아틀라스 모듈 `src/renderer/office/tower/art/towerPixelAtlas.generated.ts`(PNG data
URL + 프레임, 그림 px)로 묶는다. 엔진은 그 파일만 읽는다 — 손으로 고치지 않는다.

| 파일 | 내용 |
| --- | --- |
| `pixel/<이름>.txt` | 부품 하나(아래 형식). 파일 이름 = 부품 이름 = `TowerArtName` |
| `pixel/palette.txt` | 공용 팔레트(`기호 #rrggbb 설명`) |
| `keyart.png` | 분위기 참고 그림('벽돌 디오라마'). 런타임·빌드에 쓰지 않는다 |
| `out/` | 확인용 그림(git 제외): `pixel/preview.png`·`tile.png`·`mock.png`·`atlas.png`·`report.txt` |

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

## 도구(`scripts/tower-pixel.mjs`)

```sh
node scripts/tower-pixel.mjs check [이름…]    # 크기·기호 검사
node scripts/tower-pixel.mjs preview [이름…]  # out/pixel/preview.png(8배, 체크무늬 바탕) + 부품별 1배 PNG
node scripts/tower-pixel.mjs tile [이름…]     # out/pixel/tile.png: 타일을 3×3(가로 띠 4×2)으로 이어 4배 — 이음매 점검
node scripts/tower-pixel.mjs mock [시트.png…]  # out/pixel/mock.png: 책상·의자 뒤에 커스텀 캐릭터(64px) 앉힌 4배 미리보기
node scripts/tower-pixel.mjs build            # 아틀라스 모듈 + out/pixel/atlas.png·report.txt
```

부품을 더하거나 빼면 `TowerArtName` 타입이 바뀌므로 `art/towerPaint.ts`의 배치도 함께 고친다.

## 화면 확인

- `npm run gui:shot -- --scenario tower --script scripts/gui-steps/<단계>.mjs --dpr 2 --size 1920x1200`
  - `tower.mjs` 낮·밤·노을·핍보이·가까이, `tower-rooms.mjs` 회의실·로비, `tower-structure.mjs` 서버실·엘리베이터,
    `tower-outside.mjs` 옥상·바깥 시간대 4종, `tower-lift.mjs` 엘리베이터 동작.
- 웹 상태판: `npm run build:web-tower && node scripts/dash-tower-shot.mjs [출력 폴더]`.
- 화면을 확대해 그림 1px이 고른 정수 기기 px인지 본다(배율이 단위에 안 맞는 좁은 화면 — 배율 1 — 은 예외).
