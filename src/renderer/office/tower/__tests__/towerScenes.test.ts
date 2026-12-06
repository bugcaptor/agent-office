import { describe, expect, it } from "vitest";
import { SCENE_ORDER } from "@shared/scenes";
import { BEACH, CASTLE, CRUISE, FACTORY, OFFICE, SPACESHIP, STEPPE, TOWER_SCENE_DEFS, VALLEY, overrideTowerScene, sceneSky, sceneWallTint, towerScene, type TowerSceneDef } from "../art/towerScenes";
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

  it("바꿔 끼우기·되돌리기(임시 확인용) — 되돌리면 원래 정의", () => {
    const def = { ...OFFICE, id: "beach" as const };
    overrideTowerScene("beach", def);
    expect(towerScene("beach")).toBe(def);
    overrideTowerScene("beach", undefined);
    expect(towerScene("beach")).toBe(BEACH);
    overrideTowerScene("valley", { ...OFFICE, id: "valley" });
    overrideTowerScene("valley", undefined);
    expect(towerScene("valley")).toBe(TOWER_SCENE_DEFS.valley ?? OFFICE);
  });

  const usedParts = (def: TowerSceneDef) => {
    const r = def.rooms;
    return [
      ...Object.values(def.ground).filter((v) => typeof v === "string"),
      def.far.name,
      ...def.outside.map((p) => p.name),
      ...def.roof.map((p) => p.name),
      ...Object.values(def.exterior).flatMap((v) => (typeof v === "string" ? [v] : v && typeof v === "object" ? [v.name] : [])),
      r.wallpaper,
      r.baseboard,
      ...[r.repo, r.meeting, r.lobby, r.server].flatMap((d) => [...d.props.map((p) => p.name), ...d.windows.map((w) => w.name)]),
      ...r.repoRoomy.props.map((p) => p.name),
      ...(def.skyArt ?? []).map((a) => a.name),
    ];
  };

  it("풍경 정의가 쓰는 부품은 모두 그 풍경 세트나 공용 아틀라스에 있다", () => {
    for (const [id, def] of Object.entries(TOWER_SCENE_DEFS)) {
      expect(def!.id).toBe(id);
      const names = new Set([...Object.keys(TOWER_ATLAS_FRAMES), ...Object.keys(TOWER_SCENE_ATLASES[id]?.frames ?? {})]);
      for (const n of usedParts(def!)) expect(names.has(n), `${id}: ${n}`).toBe(true);
    }
  });

  it("해변: 자기 그림 세트, 창 밖 바다 띠, 사무실과 다른 바깥", () => {
    expect(towerScene("beach")).toBe(BEACH);
    expect(artSetOf("beach")).toBe("beach");
    expect(BEACH.windowView?.bands.length).toBeGreaterThan(0);
    expect(OFFICE.windowView).toBeUndefined();
    expect(BEACH.outside.map((p) => p.name)).toContain("lifeguard");
    // 풍경 세트에만 있는 소품은 공용 아틀라스에 없다(사무실에 새지 않는다).
    for (const n of ["palm", "parasol", "tiki_torch", "lifeguard"]) expect(n in TOWER_ATLAS_FRAMES).toBe(false);
  });

  it("계곡: 자기 그림 세트, 땅속·기초는 막돌, 창 밖 산·숲 띠, 저장소 벽은 통나무 색을 살린다", () => {
    expect(towerScene("valley")).toBe(VALLEY);
    expect(artSetOf("valley")).toBe("valley");
    expect(VALLEY.exterior.underWall).toBe("stone_wall");
    expect(OFFICE.exterior.underWall).toBeUndefined();
    expect(VALLEY.windowView?.bands.length).toBeGreaterThan(0);
    expect(VALLEY.outside.filter((p) => p.glow).map((p) => p.name)).toEqual(["campfire", "campfire", "campfire", "campfire"]);
    // 저장소 색은 흰색 쪽으로 섞여 옅다(사무실 벽지 색보다 밝다).
    const ch = (c: number) => ((c >> 16) & 255) + ((c >> 8) & 255) + (c & 255);
    expect(ch(VALLEY.walls.repo("github.com/a/b"))).toBeGreaterThan(ch(OFFICE.walls.repo("github.com/a/b")));
    for (const n of ["pine", "tent", "campfire", "chimney", "stone_wall", "cabin_eave"]) expect(n in TOWER_ATLAS_FRAMES).toBe(false);
  });

  it("우주선: 자기 그림 세트, 시간대와 상관없는 우주 하늘(별·행성·성운), 땅속은 현창 없는 외판, 시안 유도등", () => {
    expect(towerScene("spaceship")).toBe(SPACESHIP);
    expect(artSetOf("spaceship")).toBe("spaceship");
    // 낮·노을·밤 하늘은 같은 우주 — 시간대는 조명 색(shade)·방 어둠으로만 갈린다. 단색 화면은 공용 초록 하늘.
    const day = sceneSky(SPACESHIP, "day");
    for (const t of ["dusk", "night"] as const) {
      const sky = sceneSky(SPACESHIP, t);
      expect([sky.top, sky.bottom, sky.stars]).toEqual([day.top, day.bottom, true]);
      expect(sky.shade).toBe(SKY[t].shade);
    }
    expect(day.stars).toBe(true);
    expect(sceneSky(SPACESHIP, "crt")).toBe(SKY.crt);
    expect(SPACESHIP.skyArt?.map((a) => a.name)).toEqual(["nebula", "planet"]);
    expect(OFFICE.skyArt).toBeUndefined();
    expect(SPACESHIP.starCount).toBeGreaterThan(260);
    expect(SPACESHIP.exterior.underWall).toBe("hull_plate");
    expect(SPACESHIP.outside.filter((p) => p.glow).every((p) => p.name === "guide_light" && p.glow!.color === "cyan")).toBe(true);
    expect(SPACESHIP.roof.filter((p) => p.name === "thruster").every((p) => p.glow?.color === "cyan")).toBe(true);
    for (const n of ["shuttle", "hydro_pod", "holo_pad", "nav_console", "bridge_header", "planet", "nebula", "hull_plate"]) expect(n in TOWER_ATLAS_FRAMES).toBe(false);
  });

  it("성: 자기 그림 세트, 총안 흉벽(공용보다 높다), 창 밖 언덕 띠, 횃불 기둥·화로 불빛, 전용 소품은 공용에 없다", () => {
    expect(towerScene("castle")).toBe(CASTLE);
    expect(artSetOf("castle")).toBe("castle");
    expect(TOWER_SCENE_ATLASES.castle?.frames.parapet.h).toBeGreaterThan(TOWER_ATLAS_FRAMES.parapet.h);
    expect(CASTLE.windowView?.bands.length).toBeGreaterThan(0);
    expect(CASTLE.outside.filter((p) => p.glow).every((p) => p.name === "torch_post" && p.glow!.color === "lamp")).toBe(true);
    expect(CASTLE.roof.filter((p) => p.glow).map((p) => p.name)).toEqual(["brazier"]);
    // 화로 불꽃 빛은 그림 안(불꽃 자리)에 있다.
    const brazier = TOWER_SCENE_ATLASES.castle!.frames.brazier;
    for (const r of CASTLE.roof.find((p) => p.name === "brazier")!.glow!.glass) expect(r.x + r.w).toBeLessThanOrEqual(brazier.w);
    expect(CASTLE.rooms.lobby.props.map((p) => p.name)).toContain("royal_canopy");
    for (const n of ["torch_post", "turret", "royal_canopy", "armor", "tapestry", "crest", "red_carpet"]) expect(n in TOWER_ATLAS_FRAMES).toBe(false);
  });

  it("초원: 자기 그림 세트, 창 밖 산·언덕 띠, 말뚝 등불, 무쇠 화로 불꽃은 방 소품 불빛(사무실 방에는 없다)", () => {
    expect(towerScene("steppe")).toBe(STEPPE);
    expect(artSetOf("steppe")).toBe("steppe");
    expect(STEPPE.windowView?.bands.length).toBeGreaterThan(0);
    expect(STEPPE.outside.filter((p) => p.glow).every((p) => p.name === "hitch_post" && p.glow!.color === "lamp")).toBe(true);
    expect(STEPPE.outside.map((p) => p.name)).toEqual(expect.arrayContaining(["ger", "ovoo", "shrub"]));
    const roomProps = (def: TowerSceneDef) => {
      const r = def.rooms;
      return [r.repo, r.meeting, r.lobby, r.server, r.repoRoomy].flatMap((d) => d.props);
    };
    const stoves = roomProps(STEPPE).filter((p) => p.glow);
    expect(stoves.map((p) => p.name)).toEqual(["iron_stove", "iron_stove"]);
    // 화로 불꽃 빛은 그림 안(불 문 자리)에 있다.
    const stove = TOWER_SCENE_ATLASES.steppe!.frames.iron_stove;
    for (const r of stoves[0].glow!.glass) {
      expect(r.x + r.w).toBeLessThanOrEqual(stove.w);
      expect(r.y + r.h).toBeLessThanOrEqual(stove.h);
    }
    for (const def of [OFFICE, BEACH, VALLEY, SPACESHIP, CASTLE]) expect(roomProps(def).some((p) => p.glow)).toBe(false);
    expect(STEPPE.rooms.lobby.props.map((p) => p.name)).toContain("ger_canopy");
    for (const n of ["ger", "hitch_post", "ovoo", "iron_stove", "ger_canopy", "morin_khuur", "airag_barrel", "felt_rug"]) expect(n in TOWER_ATLAS_FRAMES).toBe(false);
  });

  it("크루즈: 자기 그림 세트, 둥근 현창(다른 풍경은 네모 창), 흘수선 아래 선체, 등부표·돛대 불빛은 그림 안", () => {
    expect(towerScene("cruise")).toBe(CRUISE);
    expect(artSetOf("cruise")).toBe("cruise");
    expect(CRUISE.roundWindow).toBe(true);
    for (const def of [OFFICE, BEACH, VALLEY, SPACESHIP, CASTLE, STEPPE]) expect(def.roundWindow).toBeFalsy();
    expect(CRUISE.exterior.underWall).toBe("hull_red");
    const frames = TOWER_SCENE_ATLASES.cruise!.frames;
    // 현창 유리(짧은 변 / 2 - 2.5)는 그림 안, 창 밖 바다 띠는 유리 가운데 아래에서 시작.
    expect(frames.window.w).toBe(frames.window.h);
    expect(CRUISE.windowView!.horizon.window).toBeLessThan(frames.window.h);
    const lit = [...CRUISE.outside, ...CRUISE.roof].filter((p) => p.glow);
    expect(new Set(lit.map((p) => p.name))).toEqual(new Set(["buoy", "radar_mast"]));
    for (const p of lit) {
      const f = frames[p.name as keyof typeof frames];
      for (const r of p.glow!.glass) {
        expect(r.x + r.w).toBeLessThanOrEqual(f.w);
        expect(r.y + r.h).toBeLessThanOrEqual(f.h);
      }
    }
    expect(CRUISE.rooms.lobby.props.map((p) => p.name)).toEqual(expect.arrayContaining(["bar_shelf", "cocktail"]));
    for (const n of ["buoy", "lifeboat", "dolphin", "funnel", "radar_mast", "bar_shelf", "ship_wheel", "telegraph", "pool", "hull_red"]) expect(n in TOWER_ATLAS_FRAMES).toBe(false);
  });

  it("공장: 자기 그림 세트, 거푸집 콘크리트 기초, 투광등 불빛은 그림 안, 방 높이 한 장 벽지(노출 배관)", () => {
    expect(towerScene("factory")).toBe(FACTORY);
    expect(artSetOf("factory")).toBe("factory");
    expect(FACTORY.exterior.underWall).toBe("foundation");
    expect(FACTORY.roundWindow).toBeFalsy();
    const frames = TOWER_SCENE_ATLASES.factory!.frames;
    // 벽지는 방 안 높이(층 96 − 바닥판 12) 한 장 — 배관이 층마다 한 번.
    expect(frames.wallpaper.h).toBe(84);
    expect(FACTORY.windowView!.horizon.window).toBeLessThan(frames.window.h);
    const lit = [...FACTORY.outside, ...FACTORY.roof].filter((p) => p.glow);
    expect(new Set(lit.map((p) => p.name))).toEqual(new Set(["yard_light", "antenna"]));
    for (const p of FACTORY.outside.filter((o) => o.glow)) {
      const f = frames[p.name as keyof typeof frames];
      for (const r of p.glow!.glass) {
        expect(r.x + r.w).toBeLessThanOrEqual(f.w);
        expect(r.y + r.h).toBeLessThanOrEqual(f.h);
      }
    }
    expect(FACTORY.rooms.lobby.props.map((p) => p.name)).toContain("control_board");
    for (const n of ["yard_light", "drum", "forklift", "sawtooth", "smokestack", "conveyor", "pegboard", "control_board", "hazard_zone", "foundation"]) expect(n in TOWER_ATLAS_FRAMES).toBe(false);
  });

  it("그림 세트가 없는 풍경은 공용 세트(아틀라스를 다시 올리지 않는다)", () => {
    for (const id of SCENE_ORDER) expect(artSetOf(id)).toBe(id in TOWER_SCENE_ATLASES ? id : "office");
    expect(artSetOf("moon")).toBe("office");
  });
});
