// 생성 파일 — 직접 고치지 않는다. scripts/tower-pixel.mjs build 가 assets-src/tower/scenes/<풍경>/에서 만든다.
// 풍경 세트 목록: 풍경 id → 그 풍경이 덮어쓰는 부품·전용 소품 아틀라스(같은 이름이면 공용 부품 대신 쓴다). 세트가 없는 풍경은 공용
// 아틀라스(`towerPixelAtlas.generated.ts`)만 쓴다.
import type { SceneAtlas } from "./towerArtTypes";
import { ATLAS as beach, type OwnArtName as beachOwn } from "./towerPixelAtlas.beach.generated";
import { ATLAS as castle, type OwnArtName as castleOwn } from "./towerPixelAtlas.castle.generated";
import { ATLAS as cruise, type OwnArtName as cruiseOwn } from "./towerPixelAtlas.cruise.generated";
import { ATLAS as factory, type OwnArtName as factoryOwn } from "./towerPixelAtlas.factory.generated";
import { ATLAS as spaceship, type OwnArtName as spaceshipOwn } from "./towerPixelAtlas.spaceship.generated";
import { ATLAS as steppe, type OwnArtName as steppeOwn } from "./towerPixelAtlas.steppe.generated";
import { ATLAS as valley, type OwnArtName as valleyOwn } from "./towerPixelAtlas.valley.generated";
import { ATLAS as volcano, type OwnArtName as volcanoOwn } from "./towerPixelAtlas.volcano.generated";
import { ATLAS as zombie, type OwnArtName as zombieOwn } from "./towerPixelAtlas.zombie.generated";

export const TOWER_SCENE_ATLASES: Readonly<Record<string, SceneAtlas>> = {
  "beach": beach,
  "castle": castle,
  "cruise": cruise,
  "factory": factory,
  "spaceship": spaceship,
  "steppe": steppe,
  "valley": valley,
  "volcano": volcano,
  "zombie": zombie,
};

/** 풍경 세트에만 있는 부품 이름(세트마다 합친 것). */
export type TowerSceneArtName = beachOwn | castleOwn | cruiseOwn | factoryOwn | spaceshipOwn | steppeOwn | valleyOwn | volcanoOwn | zombieOwn;
