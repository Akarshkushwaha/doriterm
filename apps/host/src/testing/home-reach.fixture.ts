import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const CLI = join(import.meta.dir, "..", "cli.ts");

/** Run by scratch-home.hc.test.ts: every way a test has to the home folder it was started with. */
test("writes into the home folder from this process, and from the CLI", () => {
  writeFileSync(join(homedir(), "reached"), "");
  expect(Bun.spawnSync([process.execPath, CLI, "skill", "install"]).exitCode).toBe(0);
});

test("a child whose env names no HOME gets the scratch one, not the account's", () => {
  const { PATH } = process.env;
  const child = Bun.spawnSync({
    cmd: [process.execPath, "-p", 'require("node:os").homedir()'],
    env: { PATH },
    stdout: "pipe",
  });
  expect(child.stdout.toString().trim()).toBe(homedir());
});
