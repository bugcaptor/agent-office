import { describe, expect, it } from "vitest";
import { SCENE_ORDER } from "@shared/scenes";
import { OFFICE, overrideTowerScene, sceneSky, sceneWallTint, towerScene } from "../art/towerScenes";
import { SKY, WALL_TINT, artSetOf, repoWallTint } from "../art/towerArt";
import { TOWER_ATLAS_FRAMES } from "../art/towerPixelAtlas.generated";
import { TOWER_SCENE_ATLASES } from "../art/towerSceneAtlases.generated";

describe("풍경 정의", () => {
  it("모르는 풍경·없음은 사무실, 아직 그리지 않은 풍경도 사무실 정의", () => {
    expect(towerScene(undefined)).toBe(OFFICE);
    expect(towerScene("moon")).toBe(OFFICE);
    for (const id of SCENE_ORDER) expect(towerScene(id).id === id || towerScene(id) === OFFICE).toBe(true);
  });

  it("사무실은 지금 타워 값 그대로(하늘·벽지 색)", () => {
    for (const t of ["day", "dusk", "night", "crt"] as const) expect(sceneSky(OFFICE, t)).toEqual(SKY[t]);
    expect(sceneWallTint(OFFICE, { kind: "repo", id: "r1", repo: { key: "github.com/a/b" } as never })).toBe(repoWallTint("github.com/a/b"));
    expect(sceneWallTint(OFFICE, { kind: "lobby", id: "@lobby" })).toBe(WALL_TINT.lobby);
    expect(sceneWallTint(OFFICE, { kind: "server", id: "@server" })).toBe(WALL_TINT.server);
  });

  it("하늘 보정은 바꾼 값만 덮는다", () => {
    const def = { ...OFFICE, id: "beach" as const, sky: { day: { top: 0x123456 } } };
    expect(sceneSky(def, "day")).toEqual({ ...SKY.day, top: 0x123456 });
    expect(sceneSky(def, "night")).toBe(SKY.night);
  });

  it("바꿔 끼우기·되돌리기(임시 확인용)", () => {
    const def = { ...OFFICE, id: "beach" as const };
    overrideTowerScene("beach", def);
    expect(towerScene("beach")).toBe(def);
    overrideTowerScene("beach", undefined);
    expect(towerScene("beach")).toBe(OFFICE);
  });

  it("사무실 정의가 쓰는 부품은 모두 공용 아틀라스에 있다", () => {
    const names = new Set(Object.keys(TOWER_ATLAS_FRAMES));
    const r = OFFICE.rooms;
    const used = [
      ...Object.values(OFFICE.ground).filter((v) => typeof v === "string"),
      OFFICE.far.name,
      ...OFFICE.outside.map((p) => p.name),
      ...OFFICE.roof.map((p) => p.name),
      ...Object.values(OFFICE.exterior).flatMap((v) => (typeof v === "string" ? [v] : v && typeof v === "object" ? [v.name] : [])),
      r.wallpaper,
      r.baseboard,
      ...[r.repo, r.meeting, r.lobby, r.server].flatMap((d) => [...d.props.map((p) => p.name), ...d.windows.map((w) => w.name)]),
      ...r.repoRoomy.props.map((p) => p.name),
    ];
    for (const n of used) expect(names.has(n), n).toBe(true);
  });

  it("그림 세트가 없는 풍경은 공용 세트(아틀라스를 다시 올리지 않는다)", () => {
    for (const id of SCENE_ORDER) expect(artSetOf(id)).toBe(id in TOWER_SCENE_ATLASES ? id : "office");
    expect(artSetOf("moon")).toBe("office");
  });
});
