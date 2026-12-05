# 저장소 타워 그림 원본

사이드뷰 픽셀아트 타워(`src/renderer/office/tower/`)의 부품 그림 원본이다. 엔진은 여기서 만든 아틀라스 모듈
`src/renderer/office/tower/art/towerAtlas.generated.ts`(PNG data URL + 프레임)만 읽는다. 그 파일은 손으로 고치지 않는다.

| 파일 | 내용 |
| --- | --- |
| `keyart.png` | 스타일 기준 키 아트('벽돌 디오라마'). 부품을 뽑을 때 참고 그림으로 붙인다 |
| `prompts/keyart.txt` | 키 아트 프롬프트 |
| `prompts/_common.txt` | 부품 시트 공통 규칙(마젠타 배경, 간격, 정면·측면 입면, 크기 기준). `OUT`은 저장할 파일 이름 |
| `prompts/<시트>.txt` | 시트마다 부품 목록(순서대로, 목표 픽셀 크기 표기) |
| `raw/<시트>.png` | Codex 이미지 생성 결과(마젠타 배경 부품 시트) |
| `manifest.json` | 시트마다 상자 번호 → 부품 이름·목표 크기(`w`·`h`), 필요하면 `crop`(상자 안 비율 [x0,y0,x1,y1]). `colors`는 공용 팔레트 색 수 |
| `out/` | 확인용 상자 그림·아틀라스 PNG(git 제외) |

## 다시 만들기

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
3. 아틀라스 만들기: `node scripts/tower-art.mjs build` → 생성 모듈을 다시 쓴다. 부품 이름을 더하거나 빼면
   `TowerArtName` 타입이 바뀌므로 `towerPaint.ts`도 함께 고친다.
4. 확인: `npm run gui:shot -- --scenario tower --script scripts/gui-steps/tower.mjs`(낮·밤·노을·핍보이·가까이 보기 사진).

처리는 브라우저 캔버스(playwright-core + 설치된 Chrome)로 한다: 마젠타와 분홍 가장자리를 빼고, 이어진 덩어리를 부품으로
잡아, 목표 크기 격자의 칸마다 중앙값으로 줄인 뒤, 모든 부품을 함께 k-means 공용 팔레트로 맞춘다.
