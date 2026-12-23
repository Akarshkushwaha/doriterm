import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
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

    for (const read of [host.devices(), loadConfig(path)])
      await expect(read).rejects.toMatchObject({
        code: "file_unreadable",
        message: expect.stringContaining(path),
      });
  },
);
