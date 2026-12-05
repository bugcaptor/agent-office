# 저장소 타워 그림 원본

사이드뷰 픽셀아트 타워(`src/renderer/office/tower/`)의 부품 그림 원본이다. 엔진은 `node scripts/tower-pixel.mjs build`가 만든
아틀라스 모듈 `src/renderer/office/tower/art/towerPixelAtlas.generated.ts`(PNG data URL + 프레임, 그림 px)만 읽는다. 그 파일은
손으로 고치지 않는다.

**밀도(직접 작화, 12-06~)**: 그림 1px = 월드 0.5px(캐릭터 칸 64 그림 px = 월드 32px). 부품은 `pixel/<이름>.txt` 문자 격자로
목표 크기 그대로 그린다(줄이기 없음). 아직 안 그린 부품은 `build`가 예전 생성 아틀라스(`art/towerAtlas.generated.ts`, 아래
tower-art.mjs 출력 — 이제 런타임에서 읽지 않는다)의 프레임을 정수 2배(nearest)로 키워 임시로 넣고, 어느 부품이 임시인지
`out/pixel/report.txt`에 적는다. `mock` 모드는 책상·의자 뒤에 실제 커스텀 시트(256→64, 4:1 면적 평균 + 반투명 문턱)를 앉혀
`out/pixel/mock.png`로 밀도를 비교한다. 엔진: 텍스처 해상도 2·구운 층 뒷면 해상도 2·놓는 자리 그림 px 격자(`snapArt`), 카메라는
기기 px / 그림 px = 배율 × dpr / 2가 정수인 배율만(`zoomUnit`), 캐릭터 그림 위치도 그림 px 격자(`OfficeWorld` `artDensity`).

아래는 예전 생성 시트 파이프라인(tower-art.mjs) 설명이다 — 임시 부품의 출처로만 남는다.

| 파일 | 내용 |
| --- | --- |
| `keyart.png` | 스타일 기준 키 아트('벽돌 디오라마'). 부품을 뽑을 때 참고 그림으로 붙인다 |
| `prompts/keyart.txt` | 키 아트 프롬프트 |
| `prompts/_common.txt`, `prompts/<시트>.txt` | legacy 시트 프롬프트: 공통 규칙(`OUT`은 저장할 파일 이름)과 시트마다 부품 목록(순서대로, 목표 픽셀 크기 표기) |
| `prompts/grid/` | grid 시트 프롬프트: `_common.txt`(가이드대로 상자 채우기, 1 art px = P×P image px. `{OUT}`·`{P}`·`{W}`·`{H}`는 `prompt` 모드가 채움), `<시트>.txt`(`이름: 설명` 한 줄씩, 크기는 `prompt` 모드가 manifest에서 붙임) |
| `raw/<시트>.png` | Codex 이미지 생성 결과(마젠타 배경 부품 시트) |
| `manifest.json` | 아래 '두 방식' 참고. `colors`는 공용 팔레트 색 수, `palette`는 `legacy`(기본) 또는 `far` |
| `out/` | 확인용 그림·아틀라스 PNG·`report.txt`·`compare.png`·grid 가이드(`guides/`)·지난 시도(`grid-try/`) (git 제외) |

## 두 방식

시트마다 `manifest.json`의 `sheets.<시트>` 모양으로 정한다.

- **legacy**(기본, 부품 배열): 부품을 크게 그리게 하고, 덩어리 상자(`box` 번호, 필요하면 `crop` 상자 안 비율 [x0,y0,x1,y1]·`inset`)를
  목표 크기(`w`·`h`)의 칸마다 가운데 둘레 중앙값으로 줄인다. 크기 검증은 없다. **지금 아틀라스는 모두 이 방식이다.**
  manifest 최상위 `"resample": "vote"`(지금 설정)면 중앙값 대신 칸마다 투표로 줄인다: 부품 픽셀을 16색 라벨로 나눠 칸 가운데 가중
  투표(어두운 라벨 가중 `dark`)로 이긴 라벨의 중심색을 쓰고, 외톨이 점을 지우고 막힌 1칸 구멍을 메우며, `sym`이면 왼쪽 반(`"right"`면
  오른쪽)을 뒤집어 좌우 대칭을 맞춘다. 원본 피치(가구 시트 약 6px)와 칸(10~14px)이 정수배가 아니어서 중앙값으로 줄이면 외곽선이 한쪽만
  남는 것을 줄인다. 부품에 `median: true`면 그 부품만 중앙값(엘리베이터 칸·승강로·물탱크). **임시 방편**이다 — 목표 크기로 점을 직접
  찍어 다시 그리는 작업으로 바꿀 예정.
- **grid**(`{ "method": "grid", "items": [...] }`): 가이드 상자(목표 크기 × P image px)를 채워 처음부터 그 크기로 그리게 하고,
  가짜 픽셀 격자를 복원해 1칸 = 1픽셀로 되돌린 뒤 목표 크기와 맞는지 검증한다. 부품에 `tile`(반복 타일), `from`(같은 가이드로 다시
  뽑은 시트 `raw/<from>.png`), `"fit": "crop"`(강제 자름). 최상위 `guide`(P·시트 크기·간격·여백), `fixSheets`(어긋나는 부품만 모은 보충 시트).

**결론(12-05 시도)**: 작은 목표 크기(10~30px)에서는 처음부터 그 크기로 그리게 한 grid보다, 크게 그려 줄인 legacy가 더 보기 좋았다
(52개 중 51개가 크기는 맞았지만 형태·디테일이 뭉개짐). grid 방식은 목표 크기를 키우거나 큰 부품에 쓸 것. 그때 시트·가이드·manifest는
`out/grid-try/`에 남겨 두었다(git 제외, 이 머신에만).

## 다시 만들기 (legacy)

1. 시트 하나 다시 뽑기(키 아트를 참고 그림으로):

   ```sh
   cd assets-src/tower/raw
   k=furniture
   prompt="$(sed "s/OUT/$k.png/" ../prompts/_common.txt; echo; cat ../prompts/$k.txt)"
   codex exec --skip-git-repo-check -s workspace-write -C . "$prompt" --image ../keyart.png
   ```

   프롬프트를 먼저, `--image`를 뒤에 둔다(`-i`가 앞에 오면 프롬프트를 파일 목록으로 먹는다).
2. 상자 확인: `node scripts/tower-art.mjs boxes` → `out/boxes-<시트>.png`에 번호가 붙은 상자, 콘솔에 상자 크기.
   시트가 바뀌었으면 `manifest.json`의 상자 번호를 맞춘다.
3. 아틀라스 만들기: `node scripts/tower-art.mjs build` → 생성 모듈을 다시 쓰고 `out/report.txt`를 남긴다. 부품 이름을 더하거나 빼면
   `TowerArtName` 타입이 바뀌므로 `towerPaint.ts`도 함께 고친다.
4. 전후 비교: `node scripts/tower-art.mjs compare [ref] [배율]` → `out/compare.png`(왼쪽 ref 아틀라스, 오른쪽 지금, 같은 정수 배율).
5. 확인: `npm run gui:shot -- --scenario tower --script scripts/gui-steps/tower.mjs`(낮·밤·노을·핍보이·가까이 보기 사진).

## grid 방식 쓰기

1. manifest 시트를 `{ "method": "grid", "items": [...] }`로 바꾸고(부품 순서 = 가이드 자리 순서), `prompts/grid/<시트>.txt`에 설명을 둔다.
2. 가이드: `node scripts/tower-art.mjs guide` → `out/guides/<시트>.png`.
3. 뽑기: `prompt="$(node ../../../scripts/tower-art.mjs prompt $k)"` 후 `codex exec ... "$prompt" --image ../keyart.png --image ../out/guides/$k.png`
   (첫 그림 키 아트, 둘째 가이드).
4. 검증만: `node scripts/tower-art.mjs check <시트> <png>…` → 부품마다 복원 크기와 통과 여부(아무것도 쓰지 않음).
5. `boxes`(노란 점선 = 가이드 자리, 초록 = 찾은 부품)·`build`. grid 부품이 목표와 축마다 1px 넘게 다르면 `build`가 목록을 찍고 실패한다
   (`--allow-mismatch`면 경고하고 최근접 재표본).

격자 복원: 피치는 가이드 P(생성 크기가 다르면 비례), 부품마다 P ±3%에서 피치·위상을 맞춰 격자선 위 엣지 에너지가 가장 크게(상자를
목표 칸 수로 채운 격자가 거의 같은 점수면 그쪽). 칸 색은 두 단계 — 작은 팔레트(24색) 라벨의 가운데 가중 투표로 구조, 이긴 라벨
원본 픽셀의 가운데 가중 평균으로 색. 이 아이디어는 [Retro-Diffusion/pixel-art-fixer](https://github.com/Retro-Diffusion/pixel-art-fixer)의
`two_stage_pack`에서 왔다(MIT License, Copyright (c) 2026 Astropulse LLC). 코드는 옮기지 않고 직접 구현했다. 크기 검증은 ±1px이면
가로 가운데·세로 바닥 맞춤, 타일은 0~1px 큰 것만 자른다.

처리는 브라우저 캔버스(playwright-core + 설치된 Chrome)로 한다. 마지막에 모든 부품을 함께 k-means 공용 팔레트로 맞춘다.
