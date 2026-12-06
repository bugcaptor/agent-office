// src/renderer/office/tower/art/towerArtTypes.ts
//
// 생성 아틀라스 모듈이 공유하는 모양(그림 px). 공용 아틀라스(`towerPixelAtlas.generated.ts`)와 풍경 세트
// (`towerSceneAtlases.generated.ts`가 묶는 `towerPixelAtlas.<풍경>.generated.ts`)가 같은 모양이다.

export interface AtlasFrame {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SceneAtlas {
  png: string;
  frames: Readonly<Record<string, AtlasFrame>>;
}
