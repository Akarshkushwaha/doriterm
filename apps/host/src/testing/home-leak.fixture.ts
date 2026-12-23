import { test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { RUN_DIR } from "./run-cores.ts";

/** Run by scratch-home.hc.test.ts through `bun run test`'s runner: writes into the home folder the run started with. */
test("writes into the home folder the run was started with", () => {
  writeFileSync(join(process.env[RUN_DIR] ?? "", "decoy-home", "leaked"), "");
});
