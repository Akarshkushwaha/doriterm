#!/usr/bin/env bun
/**
 * `bun run test`: runs `bun test` (with any extra arguments) with every process it starts marked as this run and with a
 * $TMPDIR of the run's own, so every scratch session of the run lives in that dir. Once the whole suite has exited, it
 * stops each process the run left running (a herdr core, found by its mark or by the files it holds in the run's dir,
 * or a shell that could start one) and fails the run naming them. The suite starts with a decoy for a home folder, which
 * the preload moves every test out of (scratch-home.ts): a file changed there is a test that would have written into the
 * home of whoever runs the suite, and fails the run too.
 */
import { rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { RUN_DIR, RUN_MARK, stopRunProcesses, type TestRun } from "../src/testing/run-cores.ts";
import { makeRunDir, reapDeadRuns } from "../src/testing/run-dir.ts";
import { COMPILE_CACHE, decoyHome, filesIn } from "../src/testing/scratch-home.ts";

const run: TestRun = { mark: crypto.randomUUID(), dir: makeRunDir("dh-run-") };
// A run killed before its teardown left its dir and maybe its cores (#3245): this run removes them.
await reapDeadRuns(dirname(run.dir));
const decoy = decoyHome(join(run.dir, "decoy-home"));
const untouched = filesIn(decoy);
const suite = Bun.spawn([process.execPath, "test", ...Bun.argv.slice(2)], {
  env: {
    ...process.env,
    ...COMPILE_CACHE,
    [RUN_MARK]: run.mark,
    [RUN_DIR]: run.dir,
    TMPDIR: run.dir,
    HOME: decoy,
  },
  stdio: ["inherit", "inherit", "inherit"],
});
const code = await suite.exited;
const left = await stopRunProcesses(run);
const written = filesIn(decoy).filter((file) => !untouched.includes(file));
rmSync(run.dir, { recursive: true, force: true });
if (written.length > 0) {
  console.error(`the test run wrote into the home folder it was started with: ${written.length} files`);
  for (const file of written) console.error(`  ${file}`);
}
if (left.length > 0) {
  console.error(`processes outlived the test run (now stopped): ${left.length}`);
  for (const core of left) console.error(`  pid ${core.pid}: ${core.command} (${core.where})`);
}
process.exit(code === 0 && left.length + written.length > 0 ? 1 : code);
