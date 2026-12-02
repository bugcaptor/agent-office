import { describe, expect, it } from "vitest";
import type { ChatLogItem } from "@shared/types";
import { commandLine, isCommandOnly, splitLinks, tagHint, tagOpenByDefault, taskStatusTone, type ChatTagPart } from "../chatTags";

const tag = (o: Partial<ChatTagPart>): ChatTagPart => ({ type: "tag", tag: "pasted_content", ...o });

describe("splitLinks", () => {
  it("leaves text without addresses as one piece", () => {
    expect(splitLinks("no links here")).toEqual([{ text: "no links here" }]);
    expect(splitLinks("")).toEqual([{ text: "" }]);
  });

  it("drops trailing punctuation and unmatched closing brackets", () => {
    expect(splitLinks("see https://example.com/docs/guide. next")).toEqual([
      { text: "see " },
      { text: "https://example.com/docs/guide", url: "https://example.com/docs/guide" },
      { text: ". next" },
    ]);
    expect(splitLinks("(https://example.com/spec)").map((p) => p.url).filter(Boolean)).toEqual(["https://example.com/spec"]);
    expect(splitLinks("https://en.wikipedia.org/wiki/Foo_(bar)").map((p) => p.url)).toEqual(["https://en.wikipedia.org/wiki/Foo_(bar)"]);
  });

  it("keeps only ASCII so a following Korean particle is not part of the address", () => {
    const pieces = splitLinks("https://x.com에서 봤음");
    expect(pieces[0]).toEqual({ text: "https://x.com", url: "https://x.com" });
  });

  it("ignores non-web schemes and empty hosts", () => {
    expect(splitLinks("javascript:alert(1) https:// file:///etc").every((p) => !p.url)).toBe(true);
  });
});

describe("tag parts", () => {
  it("joins a slash command and a shell command into one line", () => {
    expect(commandLine(tag({ tag: "command", fields: [["name", "/usage"], ["message", "usage"], ["args", "--all"]] }))).toBe("/usage --all");
    expect(commandLine(tag({ tag: "command", fields: [["name", "/exit"], ["message", "exit"], ["args", ""]] }))).toBe("/exit");
    expect(commandLine(tag({ tag: "bash-input", body: "ls -la" }))).toBe("$ ls -la");
  });

  it("uses the summary field for a task notification and the first line otherwise", () => {
    expect(tagHint(tag({ tag: "task-notification", fields: [["task-id", "b8"], ["summary", "Background command failed"]] }))).toBe("Background command failed");
    expect(tagHint(tag({ body: "\nfirst\nsecond" }))).toBe("first");
    expect(tagHint(tag({ tag: "agent-message", body: "## Done\n\n- item" }))).toBe("Done");
  });

  it("opens short pasted text and output but folds long ones and notices", () => {
    expect(tagOpenByDefault(tag({ body: "a\nb" }))).toBe(true);
    expect(tagOpenByDefault(tag({ body: Array(7).fill("x").join("\n") }))).toBe(false);
    expect(tagOpenByDefault(tag({ tag: "local-command-stdout", body: "Goodbye!" }))).toBe(true);
    expect(tagOpenByDefault(tag({ tag: "agent-message", body: "short" }))).toBe(false);
  });

  it("maps task status to a tone", () => {
    expect(["completed", "failed", "killed", "running", "stopped"].map(taskStatusTone)).toEqual(["ok", "bad", "bad", "run", "off"]);
  });

  it("knows a message that holds only commands", () => {
    const item = (parts: ChatLogItem["parts"]): ChatLogItem => ({ seq: 1, role: "user", kind: "text", text: "x", isError: false, sidechain: false, parts });
    expect(isCommandOnly(item([tag({ tag: "command", fields: [["name", "/usage"]] })]))).toBe(true);
    expect(isCommandOnly(item([{ type: "text", text: "hi" }, tag({ tag: "command" })]))).toBe(false);
    expect(isCommandOnly(item(undefined))).toBe(false);
  });
});
