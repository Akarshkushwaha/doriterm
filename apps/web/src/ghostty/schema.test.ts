import { describe, expect, test } from "bun:test";
import { BEHAVIOR_KEYS } from "./keys-spacing-behavior.ts";

describe("schema-declared settings controls", () => {
  test("copy-on-select declares its switch presentation without changing its enum values", () => {
    const copy = BEHAVIOR_KEYS.find((key) => key.key === "copy-on-select");
    expect(copy?.control).toBe("switch");
    expect(copy?.kind).toEqual({ type: "enum", values: ["true", "false", "clipboard"] });
  });

  test("boolean keys do not need a control override", () => {
    expect(BEHAVIOR_KEYS.filter((key) => key.kind.type === "bool" && key.control !== undefined)).toEqual([]);
  });
});
