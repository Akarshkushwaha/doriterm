import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { connect } from "../sdk.ts";
import { BunshinSessionError } from "../src/bunshin/errors.ts";
import type { Rpc } from "../src/rpc.ts";
import { localCore, type Limits } from "./support/local-core.ts";

const seeded = async (limits: Limits = {}) => {
  const core = localCore([{ name: "box" }], limits);
  const home = core.home("box");
  mkdirSync(join(home, "src", "deep"), { recursive: true });
  writeFileSync(join(home, "top.ts"), "top\n");
  writeFileSync(join(home, "src", "a.ts"), "needle\nplain\n");
  writeFileSync(join(home, "src", "deep", "b.ts"), "x\nthe needle again\n");
  writeFileSync(join(home, "src", "deep", "c.md"), "needle in prose\n");
  return { core, home, box: await core.bunshin.machines.get("box") };
};

const failureOf = (work: Promise<unknown>): Promise<string> =>
  work.then(
    () => "resolved",
    (error: unknown) => (error instanceof BunshinSessionError ? error.message : String(error)),
  );

describe("glob", () => {
  test("a single star stays in its folder and a double star crosses folders", async () => {
    const { box, home } = await seeded();

    const flat = await box.files.glob(`${home}/src/*.ts`);
    const deep = await box.files.glob(`${home}/src/**/*.ts`);

    expect(flat.matches).toEqual([`${home}/src/a.ts`]);
    expect(deep.matches).toEqual([`${home}/src/a.ts`, `${home}/src/deep/b.ts`]);
  });

  test("a relative pattern with no folder part matches in the working folder", async () => {
    const { box } = await seeded();

    expect((await box.files.glob("*.ts")).matches).toEqual(["top.ts"]);
    expect((await box.files.glob("src/*.ts")).matches).toEqual(["src/a.ts"]);
  });

  test("a pattern ending in a slash matches folders only, each named with its slash", async () => {
    const { box, home } = await seeded();

    const one = await box.files.glob(`${home}/*/`);
    const any = await box.files.glob(`${home}/**/`);
    const named = await box.files.glob("src/deep/");
    const plain = await box.files.glob(`${home}/src/*`);

    expect(one.matches).toEqual([`${home}/src/`]);
    expect(any.matches).toEqual([`${home}/src/`, `${home}/src/deep/`]);
    expect(named.matches).toEqual(["src/deep/"]);
    expect(plain.matches).toEqual([`${home}/src/a.ts`, `${home}/src/deep`]);
  });

  test("results past the limit are cut and reported as truncated", async () => {
    const { box, home } = await seeded();

    const globbed = await box.files.glob(`${home}/src/**/*`, { limit: 2 });

    expect([globbed.matches.length, globbed.truncated]).toEqual([2, true]);
  });

  test("a listing cut at hc's output cap is reported as truncated, with no partial path", async () => {
    const { box, home } = await seeded({ stdoutBytes: 40 });

    const globbed = await box.files.glob("**/*");

    expect(globbed.truncated).toBe(true);
    expect(globbed.matches.length).toBeGreaterThan(0);
    expect(globbed.matches.filter((path) => !existsSync(join(home, path)))).toEqual([]);
  });

  test("a pattern without ** is not cut short by what lies in deeper folders (#4980)", async () => {
    const { box, home } = await seeded({ stdoutBytes: 2_000 });
    mkdirSync(join(home, "src", "big", "sub"), { recursive: true });
    for (let n = 0; n < 100; n += 1) {
      writeFileSync(join(home, "src", "big", "sub", `file-${n}.ts`), "");
    }

    const flat = await box.files.glob("src/*.ts");
    const folder = await box.files.glob("src/*/");
    const below = await box.files.glob("src/*/*.{ts,md}");

    expect(flat).toMatchObject({ matches: ["src/a.ts"], truncated: false });
    expect(folder).toMatchObject({ matches: ["src/big/", "src/deep/"], truncated: false });
    expect(below).toMatchObject({ matches: ["src/deep/b.ts", "src/deep/c.md"], truncated: false });
  });

  test("a base that is a link to a folder is entered (#4980)", async () => {
    const { box, home } = await seeded();
    symlinkSync(join(home, "src"), join(home, "linked"));

    expect((await box.files.glob("linked/*.ts")).matches).toEqual(["linked/a.ts"]);
    expect((await box.files.glob("linked/**/*.ts")).matches).toEqual([
      "linked/a.ts",
      "linked/deep/b.ts",
    ]);
  });

  test("a listing that ran out of time fails instead of returning part of it", async () => {
    const { core, box, home } = await seeded();
    core.alterExec(
      (line) => line.startsWith("find "),
      (reply) => ({ ...reply, timed_out: true, code: null }),
    );

    expect(await failureOf(box.files.glob(`${home}/**/*.ts`))).toContain("timed out");
  });
});

describe("grep", () => {
  test("a match carries bunshin's fields: path, byte offset of its line, snippet, utf8Lossy", async () => {
    const { box, home } = await seeded();

    const found = await box.files.grep(join(home, "src", "deep"), "the needle");

    expect(found).toEqual({
      path: join(home, "src", "deep"),
      matches: [
        {
          path: `${home}/src/deep/b.ts`,
          byteOffset: 2,
          snippet: "the needle again",
          utf8Lossy: false,
        },
      ],
      truncated: false,
    });
  });

  test("results past the limit are cut and reported as truncated", async () => {
    const { box, home } = await seeded();

    const grepped = await box.files.grep(join(home, "src"), "needle", { limit: 2 });

    expect([grepped.matches.length, grepped.truncated]).toEqual([2, true]);
  });

  // Root reads what no mode lets anyone else read.
  test.skipIf(process.getuid?.() === 0)(
    "an unreadable folder costs only its own matches, and is named (#4980)",
    async () => {
      const { box, home } = await seeded();
      const locked = join(home, "src", "locked");
      mkdirSync(locked);
      writeFileSync(join(locked, "d.ts"), "needle\n");
      chmodSync(locked, 0);
      try {
        const found = await box.files.grep(join(home, "src"), "needle");
        const none = await box.files.grep(join(home, "src"), "absent-word");
        const alone = await failureOf(box.files.grep(locked, "needle"));

        expect(found.matches).toHaveLength(3);
        expect(found.unread).toEqual([{ path: locked, reason: expect.any(String) }]);
        expect(none).toMatchObject({ matches: [], unread: [{ path: locked }] });
        expect(alone).not.toBe("resolved");
        expect(alone).not.toContain("no such path");
      } finally {
        chmodSync(locked, 0o700);
      }
    },
  );

  test("the search ends at its limit instead of reading on (#4980)", async () => {
    const { box, home } = await seeded();
    const pipe = join(home, "endless");
    // Its writer never closes it, so a search that reads to the end never answers.
    const script =
      'mkfifo "$1" && exec 3<>"$1" && printf "needle\\nneedle\\n" >&3 && echo && exec cat';
    const writer = Bun.spawn(["sh", "-c", script, "sh", pipe], { stdin: "pipe", stdout: "pipe" });
    try {
      await writer.stdout.getReader().read();

      const found = await box.files.grep(pipe, "needle", { limit: 1 });

      expect(found).toMatchObject({ matches: [{ byteOffset: 0 }], truncated: true });
      expect(found.unread).toBeUndefined();
    } finally {
      writer.kill();
    }
  });

  test("the limit is no failure where the shell ignores SIGPIPE", async () => {
    const { core, home } = await seeded();
    for (let n = 0; n < 200; n += 1) {
      writeFileSync(join(home, "src", `m-${n}.txt`), "needle\n".repeat(50));
    }
    const rpc: Rpc = (method, params = {}) => {
      const { argv } = params;
      if (method !== "machine.exec" || !Array.isArray(argv)) return core.rpc(method, params);
      const ignoring = ["sh", "-c", `trap '' PIPE; exec "$@"`, "sh", ...argv];
      return core.rpc(method, { ...params, argv: ignoring });
    };
    const box = await connect({ rpc }).machines.get("box");

    const found = await box.files.grep(join(home, "src"), "needle", { limit: 1 });

    expect(found.matches).toHaveLength(1);
    expect(found.truncated).toBe(true);
  });

  test("a line that is not UTF-8 is flagged lossy", async () => {
    const { box, home } = await seeded();
    writeFileSync(join(home, "latin.txt"), Buffer.from([0x6e, 0x65, 0x65, 0x64, 0xe9, 0x0a]));

    const found = await box.files.grep(join(home, "latin.txt"), "need");

    expect(found.matches.map((match) => match.utf8Lossy)).toEqual([true]);
  });

  test("a bad pattern and a missing path fail instead of finding nothing", async () => {
    const { box, home } = await seeded();

    expect(await failureOf(box.files.grep(home, "("))).not.toBe("resolved");
    expect(await failureOf(box.files.grep(join(home, "missing"), "x"))).not.toBe("resolved");
    expect((await box.files.grep(home, "absent-word")).matches).toEqual([]);
  });
});
