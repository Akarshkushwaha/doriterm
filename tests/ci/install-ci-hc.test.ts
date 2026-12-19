import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { archiveNameFor, type CorePins, latestPinnedVersion } from "../../.github/scripts/install-ci-hc.ts";

test("latestPinnedVersion selects the highest semantic version from .github/core-pins.json", () => {
  const pins = JSON.parse(
    readFileSync(join(import.meta.dir, "..", "..", ".github", "core-pins.json"), "utf8"),
  ) as CorePins;
  const v23 = pins["0.1.23"];
  const v22 = pins["0.1.22"];
  expect(v23).toBeDefined();
  expect(v22).toBeDefined();
  if (v23 === undefined || v22 === undefined) throw new Error("missing expected pins");
  expect(latestPinnedVersion(pins)).toBe("0.1.23");
  expect(latestPinnedVersion({ "0.1.9": v23, "0.1.23": v23, "0.1.22": v22 })).toBe("0.1.23");
  expect(archiveNameFor("linux-x86_64")).toBe("herdr-core-linux-x86_64.tar.gz");
  expect(archiveNameFor("windows-x86_64")).toBe("herdr-core-windows-x86_64.zip");
});
