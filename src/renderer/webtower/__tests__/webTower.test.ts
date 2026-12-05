import { describe, expect, it, vi } from "vitest";
import { buildWebTower, charAtWork, charRepoKey, charWaiting, webBuilding, type WebChar } from "../webTowerSnapshot";
import { characterImageUrl, createWebTowerHost, type WebTowerState } from "../webTowerHost";
import { getSpriteOverride, resetSpriteOverrides } from "../../office/gen/spriteOverrides";
import type { TowerText } from "../../office/tower/towerTypes";

const app = { key: "github.com/acme/app", name: "app", kind: "remote" };
const running = { state: "running" };

const chars: WebChar[] = [
  { agentId: "a", name: "Ada", repo: app, session: running, liveCli: "claude", turn: { phase: "working" }, asks: [], appearance: { seed: "s-a", archetype: "elf", spriteUpdatedAt: 7 } },
  { agentId: "b", name: "Bo", repo: app, session: running, liveCli: "claude", turn: { phase: "idle" }, asks: [{ id: "q" }] },
  { agentId: "c", name: "Cy", repo: { key: "", name: "", kind: "none" }, session: null, liveCli: null },
  { agentId: "s", name: "Sh", repo: app, session: running, liveCli: "claude", shellAssist: true },
  { agentId: "office-agent", name: "office" },
  { agentId: "m1:x", name: "Xe", remote: true, machine: { id: "m1", name: "Desk", online: true }, repo: { key: "github.com/acme/infra", name: "infra", kind: "remote" }, session: running, liveCli: "codex", turn: { phase: "needs-human" } },
];

describe("webTowerSnapshot", () => {
  it("캐릭터 상태: 답 대기는 권한 요청·턴 단계, 일함은 에이전트 CLI(셸 캐릭터 제외), 저장소는 살아 있는 세션의 key", () => {
    expect(charWaiting(chars[0])).toBe(false);
    expect(charWaiting(chars[1])).toBe(true);
    expect(charAtWork(chars[0])).toBe(true);
    expect(charAtWork(chars[2])).toBe(false);
    expect(charAtWork(chars[3])).toBe(false);
    expect(charRepoKey(chars[0])).toBe(app.key);
    expect(charRepoKey(chars[2])).toBeUndefined();
    // liveCli 키가 없는 옛 앱은 세션이 도는 동안 일한다고 본다.
    expect(charAtWork({ agentId: "o", name: "o", session: running })).toBe(true);
  });

  it("이 머신 캐릭터·층과 옆 건물을 나눈다(일반 에이전트는 서지 않는다)", () => {
    const out = buildWebTower({
      repos: [{ id: "r-1", key: app.key, name: "app", order: 0, state: "working", workers: [{}, {}], tasks: { review: 2 } }, { id: "r-2", key: "k2", name: "two", state: "bogus" }],
      chars,
      machines: [{ id: "m1", name: "Desk", online: true, floors: [{ key: app.key, name: "app" }, { key: "github.com/acme/infra", name: "infra" }] }],
    });
    expect(out.characters.map((c) => c.id)).toEqual(["a", "b", "c", "s"]);
    expect(out.characters[0].profile).toMatchObject({ id: "a", name: "Ada", seed: "s-a", archetype: "elf", spriteUpdatedAt: 7 });
    expect(out.characters[2].profile.seed).toBe("c");
    expect(out.repos).toEqual([
      { id: "r-1", key: app.key, name: "app", order: 0, state: "working", workers: 2, unread: 2 },
      { id: "r-2", key: "k2", name: "two", order: 1, state: "idle", workers: 0, unread: 0 },
    ]);
    expect(out.buildings).toHaveLength(1);
    const b = out.buildings[0];
    expect(b.characters.map((c) => c.id)).toEqual(["m1:x"]);
    expect(b.repos.map((r) => [r.id, r.state, r.workers])).toEqual([[app.key, "idle", 0], ["github.com/acme/infra", "human", 1]]);
  });

  it("끊긴 머신은 아무도 일하지 않고, 층 목록이 없으면 캐릭터 세션 저장소로 층을 세운다", () => {
    const remote = chars.filter((c) => c.remote);
    const off = webBuilding({ id: "m1", name: "Desk", online: false }, remote);
    expect(off.online).toBe(false);
    expect(off.characters[0]).toMatchObject({ atWork: false, waiting: false, repoKey: undefined });
    expect(off.repos.map((r) => r.name)).toEqual(["infra"]);
  });
});

const text: TowerText = { lobby: "L", meeting: "M", server: "S", vacation: "V", dropStart: (n) => n, zoomIn: "+", zoomOut: "-", zoomFit: "o" };

describe("webTowerHost", () => {
  const state = (): WebTowerState => ({ repos: [], chars: chars.slice(0, 3), machines: [], text });
  const controls = () => ({ openFloor: vi.fn(), requestStart: vi.fn(), reorderFloors: vi.fn(), openCharacter: vi.fn(), openBuilding: vi.fn(), hover: vi.fn() });

  it("동작은 상태판 함수로, 옆 건물 고르기는 스냅샷 building을 바꾼다", () => {
    const c = controls();
    const web = createWebTowerHost(c, state(), { decodeSheet: () => new Promise(() => {}) });
    const seen = vi.fn();
    web.host.subscribe(seen);
    web.host.openFloor("r-1");
    web.host.requestStart("r-1", "c");
    web.host.reorderFloors(["r-2", "r-1"]);
    web.host.openCharacter("a");
    expect(c.openFloor).toHaveBeenCalledWith("r-1");
    expect(c.requestStart).toHaveBeenCalledWith("r-1", "c");
    expect(c.reorderFloors).toHaveBeenCalledWith(["r-2", "r-1"]);
    expect(c.openCharacter).toHaveBeenCalledWith("a");
    expect(web.host.snapshot().building).toBe("@here");
    web.host.openBuilding?.("m1");
    expect(c.openBuilding).toHaveBeenCalledWith("m1");
    expect(web.host.snapshot().building).toBe("m1");
    expect(seen).toHaveBeenCalled();
    web.host.bus.emitAgentHoverChanged("a", 1, 2);
    expect(c.hover).toHaveBeenCalledWith("a");
  });

  it("캐릭터 상태를 가짜 버스로 넣는다(씬이 새 세계를 지어도 다시 넣는다)", () => {
    const web = createWebTowerHost(controls(), state(), { decodeSheet: () => new Promise(() => {}) });
    const cli = new Map<string, string | null>();
    const pending = new Map<string, boolean>();
    web.bus.onAgentCliChanged((id, v) => cli.set(id, v));
    web.bus.onNotificationChanged((id, v) => pending.set(id, v));
    web.replay();
    expect(Object.fromEntries(cli)).toEqual({ a: "web", b: "web", c: null });
    expect(Object.fromEntries(pending)).toEqual({ a: false, b: true, c: false });
    web.update({ chars: [{ ...chars[0], liveCli: null }, chars[1], chars[2]] });
    expect(cli.get("a")).toBeNull();
  });

  it("올린 시트는 판마다 한 번 받아 오버라이드에 넣고 외형을 다시 맞춘다", async () => {
    resetSpriteOverrides();
    const sheet = { width: 64, height: 16 } as unknown as CanvasImageSource;
    const decode = vi.fn(async () => sheet);
    const web = createWebTowerHost(controls(), state(), { decodeSheet: decode });
    const seen = vi.fn();
    web.host.subscribe(seen);
    expect(decode).toHaveBeenCalledWith(characterImageUrl("a", "sprite", 7));
    expect(characterImageUrl("m1:x", "sprite", 7)).toBe("/api/agents/m1%3Ax/sprite?v=7");
    await Promise.resolve();
    await Promise.resolve();
    expect(getSpriteOverride("a")).toBe(sheet);
    expect(seen).toHaveBeenCalled();
    web.update({ repos: [] });
    expect(decode).toHaveBeenCalledTimes(1);
    resetSpriteOverrides();
  });
});
