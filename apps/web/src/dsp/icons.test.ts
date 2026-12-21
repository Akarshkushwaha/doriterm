import { describe, expect, test } from "bun:test";
import { lucideName } from "./icons.tsx";

describe("lucideName", () => {
  test("a name Tern shares with Lucide maps to itself, and a renamed one to Lucide's name", () => {
    expect(lucideName("check")).toBe("check");
    expect(lucideName("gear")).toBe("settings");
    expect(lucideName("warn")).toBe("triangle-alert");
  });

  test("anything up to the last dot is dropped", () => {
    expect(lucideName("icon.folder")).toBe("folder");
    expect(lucideName("status.error")).toBe("x");
  });

  test("an alias names an icon when no icon has that name", () => {
    expect(lucideName("success")).toBe("check");
    expect(lucideName("bash")).toBe("square-terminal");
  });

  test("a name with no Lucide drawing has none", () => {
    expect(lucideName("app-claude")).toBeUndefined();
    expect(lucideName("no-such-icon")).toBeUndefined();
  });
});
