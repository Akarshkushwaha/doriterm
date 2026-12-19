import { expect, test } from "bun:test";
import { compareHcVersions, HC_VERSION_FLOOR, meetsHcFloor, parseHcVersion } from "./hc-version.ts";

test("the floor is the herdr-core Doriterm is built and tested against", () => {
  expect(HC_VERSION_FLOOR).toBe("0.1.17");
});

test.each([
  ["0.1.16", false],
  ["0.1.17", true],
  ["0.1.18", true],
  ["hc 0.1.17", true],
  ["0.2.0", true],
  ["0.1.17-rc.1", true],
] as const)("%p meets the floor: %p", (version, meets) => {
  expect(meetsHcFloor(version)).toBe(meets);
  expect(compareHcVersions(version, version)).toBe(0);
});

test("herdr-core and v-prefixed version strings parse and compare cleanly", () => {
  expect(parseHcVersion("hc 0.1.23")).toBe("0.1.23");
  expect(parseHcVersion("herdr-core 0.1.23")).toBe("0.1.23");
  expect(parseHcVersion("v0.1.23")).toBe("0.1.23");
  expect(parseHcVersion("not a version")).toBeUndefined();
  expect(compareHcVersions("0.1.22", "herdr-core 0.1.23")).toBeLessThan(0);
  expect(compareHcVersions("0.1.22", "v0.1.23")).toBeLessThan(0);
});
