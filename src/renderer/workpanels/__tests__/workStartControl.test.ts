import { describe, expect, it } from "vitest";
import type { RemoteMachine } from "@shared/types";
import { resolveStartAgent } from "../workStartControl";

const local = [{ id: "a1", name: "Ada" }, { id: "a2", name: "Twin" }, { id: "a3", name: "Twin" }, { id: "a4", name: "bo" }];
const machine = (deviceId: string, name: string, characters: [string, string][]): RemoteMachine => ({
  deviceId, name, online: true, repos: [],
  characters: characters.map(([agentId, cname]) => ({ id: `${deviceId}:${agentId}`, agentId, name: cname, role: "dev" }) as RemoteMachine["characters"][number]),
});
const machines = [machine("d-1", "ZBOOK", [["x1", "Ada"], ["x2", "Cleo"]]), machine("d-2", "Mini", [["y1", "Cleo"]])];

describe("resolveStartAgent", () => {
  it("이 머신 id·이름(대소문자 무시는 하나일 때)과 다른 머신 `기기:캐릭터`를 푼다", () => {
    expect(resolveStartAgent("a1", local, machines)).toEqual({ id: "a1" });
    expect(resolveStartAgent(" Ada ", local, machines)).toEqual({ id: "a1" });
    expect(resolveStartAgent("BO", local, machines)).toEqual({ id: "a4" });
    expect(resolveStartAgent("d-1:x2", local, machines)).toEqual({ id: "d-1:x2" });
    expect(resolveStartAgent("zbook:cleo", local, machines)).toEqual({ id: "d-1:x2" });
    expect(resolveStartAgent("Mini:y1", local, machines)).toEqual({ id: "d-2:y1" });
  });
  it("모르거나 겹치는 이름은 거절한다", () => {
    expect(resolveStartAgent("Twin", local, machines)).toEqual({ error: "start-ambiguous-agent" });
    expect(resolveStartAgent("Cleo", local, machines)).toEqual({ error: "start-unknown-agent" });
    expect(resolveStartAgent("Nobody", local, machines)).toEqual({ error: "start-unknown-agent" });
    expect(resolveStartAgent("ZBOOK:Nobody", local, machines)).toEqual({ error: "start-unknown-agent" });
    expect(resolveStartAgent(" ", local, machines)).toEqual({ error: "start-unknown-agent" });
  });
});
