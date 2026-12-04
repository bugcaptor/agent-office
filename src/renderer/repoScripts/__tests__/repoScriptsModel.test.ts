import { describe, expect, it } from "vitest";
import { lacksErrexit, repoStatePart } from "../repoScriptsModel";

describe("repoStatePart", () => {
  it("splits counted codes and keeps plain ones", () => {
    expect(repoStatePart("conflicts:3")).toEqual({ key: "conflicts", n: 3 });
    expect(repoStatePart("index-lock")).toEqual({ key: "index-lock" });
  });
});

describe("lacksErrexit", () => {
  it("warns only for multi-line scripts that keep going after an error", () => {
    expect(lacksErrexit("git pull --ff-only")).toBe(false);
    expect(lacksErrexit("git fetch\ngit merge --ff-only")).toBe(true);
    expect(lacksErrexit("# comment\nset -eu\ngit fetch\ngit merge")).toBe(false);
    expect(lacksErrexit("set -euo pipefail\na\nb")).toBe(false);
    expect(lacksErrexit("set -o errexit\na\nb")).toBe(false);
    expect(lacksErrexit("$ErrorActionPreference = 'Stop'\na\nb")).toBe(false);
    expect(lacksErrexit("set -x\na\nb")).toBe(true);
  });
});
