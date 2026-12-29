import { describe, expect, test } from "bun:test";
import { openedByAgent } from "./terminal-opener.ts";

const PARENT = { parent: "t1" };

describe("who opened a terminal, by what the core fixes at its start", () => {
  test.each([
    ["the app, for a person", { name: "opened-0a1b2c3d4e5f" }, false],
    ["the app, from a terminal", { name: "opened-0a1b2c3d4e5f", ...PARENT }, false],
    ["one restored for another", { name: "restored-t12", ...PARENT }, false],
    ["one moved for another", { name: "moved-t12", ...PARENT }, false],
    ["one moved for another, in short", { name: "mv-t12", ...PARENT }, false],
    ["another terminal", PARENT, true],
    ["another terminal, from a template", { ...PARENT, template: "claude" }, true],
    ["a starter that named it", { name: "review" }, true],
    ["a starter that named it, from a template", { name: "review", template: "claude" }, true],
    ["the app, from a template: its name is the template's", { name: "claude", template: "claude" }, false],
    ["a template, and nobody says whose", { template: "claude" }, false],
    ["nobody says", { name: null, parent: null, template: null }, false],
    ["nobody says, with empty words", { name: "", parent: "" }, false],
  ] as const)("%s", (_, facts, expected) => {
    expect(openedByAgent(facts)).toBe(expected);
  });
});
