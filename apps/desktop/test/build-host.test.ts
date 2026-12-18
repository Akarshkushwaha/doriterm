import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileArgs, compileHost, nativeTarget, resolveTargets } from "../scripts/build-host.ts";

const accepted = "expected all or one of mac-arm64, mac-x64, linux-x64, linux-arm64, win-x64, win-arm64";

const dir = mkdtempSync(join(tmpdir(), "build-host-"));

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

// A host without a target of its own is a message and exit 2, not an uncaught throw (#1130).
test("no argument on a host the build does not know is refused with the accepted targets (#1130)", () => {
  expect(resolveTargets([], "freebsd", "x64")).toEqual({ error: `unknown host target freebsd-x64; ${accepted}` });
});

test("no argument names this host's target, and all names every target the build packages", () => {
  expect(resolveTargets([], "darwin", "arm64")).toEqual({ names: ["mac-arm64"] });
  expect(resolveTargets(["all"], "darwin", "arm64")).toEqual({
    names: ["mac-arm64", "mac-x64", "linux-x64", "linux-arm64", "win-x64", "win-arm64"],
  });
});

test("a name the build does not know is refused, naming it (#1130)", () => {
  expect(resolveTargets(["freebsd-x64"])).toEqual({ error: `unknown host target freebsd-x64; ${accepted}` });
});

test("an unknown target on the command line prints the accepted targets and exits 2 (#1130)", () => {
  const script = join(import.meta.dir, "..", "scripts", "build-host.ts");
  const run = Bun.spawnSync([process.execPath, script, "freebsd-x64"], { stdout: "pipe", stderr: "pipe" });
  expect({ code: run.exitCode, stderr: run.stderr.toString().trim() }).toEqual({
    code: 2,
    stderr: `unknown host target freebsd-x64; ${accepted}`,
  });
});

const envRead = (key: string): string => `process.env["${key}"] ?? null`;

// The app starts the host in the home folder; a .env or bunfig.toml there must not reach the host's environment (#2347).
test("a binary built with the host's arguments ignores a .env and bunfig.toml in its working folder (#2347)", async () => {
  const probe = join(dir, "env-probe.ts");
  writeFileSync(
    probe,
    `console.log(JSON.stringify({ dotenv: ${envRead("DORITERM_2347_DOTENV")}, bunfig: ${envRead("DORITERM_2347_BUNFIG")} }));\n`,
  );
  const outfile = join(dir, "env-probe");
  const build = Bun.spawnSync([process.execPath, ...compileArgs(nativeTarget(), outfile, undefined, undefined, probe)]);
  expect(build.exitCode).toBe(0);
  const home = join(dir, "probe-home");
  mkdirSync(home);
  writeFileSync(join(home, ".env"), "DORITERM_2347_DOTENV=set\n");
  writeFileSync(join(home, "preload.ts"), 'process.env["DORITERM_2347_BUNFIG"] = "set";\n');
  writeFileSync(join(home, "bunfig.toml"), 'preload = ["./preload.ts"]\n');
  const { DORITERM_2347_DOTENV: _d, DORITERM_2347_BUNFIG: _b, ...env } = process.env;
  const run = Bun.spawnSync([outfile], { cwd: home, env, stdout: "pipe" });
  expect({ code: run.exitCode, stdout: run.stdout.toString() }).toEqual({
    code: 0,
    stdout: '{"dotenv":null,"bunfig":null}\n',
  });
});

describe("release host", () => {
  const outfile = join(dir, "doriface-host");
  const compileBudgetMs = 30_000;
  beforeAll(async () => {
    expect(await compileHost(nativeTarget(), outfile, "9.8.7-rc.1")).toBe(0);
  }, compileBudgetMs);

  test("a host compiled for a release version reports that version", () => {
    const run = Bun.spawnSync([outfile, "--version"], { stdout: "pipe", stderr: "pipe" });
    expect({ code: run.exitCode, stdout: run.stdout.toString() }).toEqual({
      code: 0,
      stdout: "doriface-host 9.8.7-rc.1\n",
    });
  });

  test("bundled and installed skills carry the release version", async () => {
    // The skills are read when the host is compiled (a macro): the binary carries both at its own version (#2653), and a
    // copy it installs names that version in its SKILL.md (#3438).
    const home = join(dir, "home");
    const skill = (args: readonly string[]) =>
      Bun.spawnSync([outfile, "skill", ...args], { env: { ...process.env, HOME: home }, stdout: "pipe" });
    const missing = [{ dir: "~/.agents/skills", state: "missing" }];
    expect(JSON.parse(skill(["status", "--json"]).stdout.toString())).toEqual({
      bundled: "9.8.7-rc.1",
      dirs: missing,
      skills: [
        { name: "doriterm", bundled: "9.8.7-rc.1", dirs: missing },
        { name: "doriterm-ultimate", bundled: "9.8.7-rc.1", dirs: missing },
      ],
    });
    expect(skill(["install", "--state-dir", join(dir, "state")]).exitCode).toBe(0);
    const texts = await Promise.all(
      ["doriterm", "doriterm-ultimate"].map((name) =>
        Bun.file(join(home, ".agents", "skills", name, "SKILL.md")).text(),
      ),
    );
    for (const text of texts) expect(text).toContain('metadata:\n  version: "9.8.7-rc.1"');
  });
});
