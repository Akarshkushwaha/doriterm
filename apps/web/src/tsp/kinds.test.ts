import { describe, expect, test } from "bun:test";
import { buttonTooltip } from "./kinds.tsx";

describe("buttonTooltip", () => {
  test("prefers the disabled reason, then the title, then the label with keycaps", () => {
    expect(buttonTooltip({ text: "Undo", disabled: "Nothing to undo", title: "Undo", keys: ["z"] })).toBe(
      "Nothing to undo",
    );
    expect(buttonTooltip({ text: "Save", title: "Save file", keys: ["r"] })).toBe("Save file");
    expect(buttonTooltip({ text: "Save", keys: ["r"] })).toBe("Save  R");
    expect(buttonTooltip({ text: "Save", keys: ["cmd", "enter"] })).toBe("Save  ⌘+⏎");
    expect(buttonTooltip({ text: "Save", disabled: true })).toBeUndefined();
    expect(buttonTooltip({ text: "Save" })).toBeUndefined();
  });
});
