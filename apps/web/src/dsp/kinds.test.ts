import { describe, expect, test } from "bun:test";
import type { DspNode } from "./document.ts";
import { buttonTooltip, groupTurnChildren } from "./kinds.tsx";

const node = (id: string, chatPart?: string): DspNode => ({
  id,
  k: chatPart === undefined ? "tool" : "col",
  p: chatPart === undefined ? {} : { chatPart },
  c: [],
});

describe("groupTurnChildren", () => {
  test("keeps every message in place and groups a run of tool calls between messages into one aside", () => {
    const prompt = node("u", "prompt");
    const tool1 = node("t1");
    const tool2 = node("t2");
    const reply = node("a", "reply");
    expect(groupTurnChildren([prompt, tool1, tool2, reply])).toEqual([
      { kind: "message", node: prompt },
      { kind: "aside", nodes: [tool1, tool2] },
      { kind: "message", node: reply },
    ]);
  });

  test("groups a trailing run of tool calls that follows the last reply", () => {
    const reply = node("a", "reply");
    const tool = node("t");
    expect(groupTurnChildren([reply, tool])).toEqual([
      { kind: "message", node: reply },
      { kind: "aside", nodes: [tool] },
    ]);
  });

  test("has no aside at all when every child is a message", () => {
    const prompt = node("u", "prompt");
    const reply = node("a", "reply");
    expect(groupTurnChildren([prompt, reply])).toEqual([
      { kind: "message", node: prompt },
      { kind: "message", node: reply },
    ]);
  });

  test("an ask-user question card between tool calls stays visible, splitting the run into two asides", () => {
    const tool1 = node("t1");
    const question: DspNode = { id: "q", k: "questions", p: {}, c: [] };
    const tool2 = node("t2");
    expect(groupTurnChildren([tool1, question, tool2])).toEqual([
      { kind: "aside", nodes: [tool1] },
      { kind: "message", node: question },
      { kind: "aside", nodes: [tool2] },
    ]);
  });
});

describe("buttonTooltip", () => {
  test("prefers the disabled reason, then the title, then the label with keycaps", () => {
    expect(buttonTooltip({ text: "Undo", disabled: "Nothing to undo", title: "Undo", keys: ["z"] }, ["Z"])).toBe(
      "Nothing to undo",
    );
    expect(buttonTooltip({ text: "Save", title: "Save file", keys: ["r"] }, ["R"])).toBe("Save file");
    expect(buttonTooltip({ text: "Save", keys: ["r"] }, ["R"])).toBe("Save  R");
    expect(buttonTooltip({ text: "Save", keys: ["cmd", "enter"] }, ["⌘", "⏎"])).toBe("Save  ⌘+⏎");
    expect(buttonTooltip({ text: "Save", disabled: true }, [])).toBeUndefined();
    expect(buttonTooltip({ text: "Save" }, [])).toBeUndefined();
  });
});
