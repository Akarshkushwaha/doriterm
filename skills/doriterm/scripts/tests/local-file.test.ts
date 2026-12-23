import { expect, test } from "bun:test";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hostApi } from "../src/host.ts";
import { loadConfig } from "../src/organize.ts";
import { scratchDir } from "./support/scratch.ts";

// Root reads a file whatever its mode.
test.skipIf(process.getuid?.() === 0)(
  "a file that is there and cannot be read is a typed error that names it",
  async () => {
    const dir = scratchDir();
    const path = join(dir, "devices.json");
    writeFileSync(path, "{}", { mode: 0o000 });
    const host = hostApi(
      async () => ({}),
      { home: dir, env: {}, exists: () => false },
      () => dir,
    );

    const unreadable = { code: "file_unreadable", message: expect.stringContaining(path) };
    await expect(host.devices()).rejects.toMatchObject(unreadable);
    await expect(loadConfig(path)).rejects.toMatchObject(unreadable);

    // Nor is a file missing whose folder cannot be entered.
    chmodSync(dir, 0o000);
    try {
      await expect(host.devices()).rejects.toMatchObject(unreadable);
    } finally {
      chmodSync(dir, 0o700);
    }
  },
);
