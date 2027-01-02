import { describe, expect, test } from "bun:test";
import { confirmed, FileChecks, fromFolder } from "./file-links.ts";
import { type CellSource, linkAt, type TerminalLink } from "./links.ts";

test("a relative path is taken from the working folder, with . and .. resolved", () => {
  expect(fromFolder("src/deploy.ts", "/repo")).toBe("/repo/src/deploy.ts");
  expect(fromFolder("./a/./b.ts", "/repo/")).toBe("/repo/a/b.ts");
  expect(fromFolder("../up/c.md", "/repo/sub")).toBe("/repo/up/c.md");
  expect(fromFolder("a.ts", null)).toBeNull();
  expect(fromFolder("a.ts", "C:\\work")).toBeNull();
});

/** A check the test answers by hand, recording what it was asked. */
function manualCheck() {
  const asked: string[] = [];
  const answers = new Map<string, (file: boolean) => void>();
  const fails = new Map<string, (error: Error) => void>();
  const check = (path: string) =>
    new Promise<boolean>((resolve, reject) => {
      asked.push(path);
      answers.set(path, resolve);
      fails.set(path, reject);
    });
  return {
    asked,
    check,
    answer: (path: string, file: boolean) => answers.get(path)?.(file),
    fail: (path: string) => fails.get(path)?.(new Error("away")),
  };
}

describe("FileChecks", () => {
  test("asks once per path, remembers the answer, and shares a check in flight", async () => {
    const manual = manualCheck();
    const checks = new FileChecks(manual.check);
    const first = checks.ask("/r/a.ts");
    const second = checks.ask("/r/a.ts");
    expect(checks.known("/r/a.ts")).toBeUndefined();
    manual.answer("/r/a.ts", true);
    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(checks.known("/r/a.ts")).toBe(true);
    expect(await checks.ask("/r/a.ts")).toBe(true);
    expect(manual.asked).toEqual(["/r/a.ts"]);
  });

  test("a failed check is not remembered, so the next look asks again", async () => {
    const manual = manualCheck();
    const checks = new FileChecks(manual.check);
    const first = checks.ask("/r/a.ts");
    manual.fail("/r/a.ts");
    expect(await first).toBe(false);
    expect(checks.known("/r/a.ts")).toBeUndefined();
    void checks.ask("/r/a.ts");
    expect(manual.asked).toEqual(["/r/a.ts", "/r/a.ts"]);
  });

  test("at most four checks run at once; past that it answers false without asking", async () => {
    const manual = manualCheck();
    const checks = new FileChecks(manual.check);
    for (const name of ["a", "b", "c", "d"]) void checks.ask(`/r/${name}`);
    expect(await checks.ask("/r/e")).toBe(false);
    expect(manual.asked).toEqual(["/r/a", "/r/b", "/r/c", "/r/d"]);
  });

  test("remembers at most 256 paths, forgetting the least recently read", async () => {
    const checks = new FileChecks(async () => true);
    await checks.ask("/r/0");
    for (let at = 1; at <= 256; at += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one at a time, so each is remembered in order and none is past the in-flight bound
      await checks.ask(`/r/${at}`);
      if (at === 128) checks.known("/r/0");
    }
    expect(checks.known("/r/0")).toBe(true);
    expect(checks.known("/r/1")).toBeUndefined();
  });
});

const files = (exist: readonly string[]) => new FileChecks(async (path) => exist.includes(path));

const line = (text: string): CellSource => ({
  getScrollbackCount: () => 0,
  getRows: () => 1,
  getCols: () => text.length,
  getCell: (_row, col) => ({ char: text.codePointAt(col) ?? 32 }),
  getScrollbackCell: () => ({ char: 32 }),
  getScrollbackLineLen: () => 0,
});
const linkIn = (text: string, on: string) => linkAt(line(text), { row: 0, col: text.indexOf(on) });

describe("confirmed", () => {
  const relative: TerminalLink = {
    href: null,
    path: "src/a.ts",
    relative: true,
    line: 3,
    target: "src/a.ts:3",
    text: "src/a.ts:3",
    runs: [],
  };
  test("a relative path that is a file opens as its absolute path, keeping its line", async () => {
    const checks = files(["/repo/src/a.ts"]);
    const pending = confirmed(relative, "/repo", checks);
    expect(pending).toBeInstanceOf(Promise);
    expect(await pending).toMatchObject({ path: "/repo/src/a.ts", relative: false, line: 3 });
    expect(confirmed(relative, "/repo", checks)).toMatchObject({ path: "/repo/src/a.ts" });
  });

  test("a relative path that is no file, or with no folder to start from, is no link", async () => {
    const checks = files([]);
    expect(await confirmed(relative, "/repo", checks)).toBeNull();
    expect(confirmed(relative, "/repo", checks)).toBeNull();
    expect(confirmed(relative, null, checks)).toBeNull();
  });

  describe("with Korean right behind it", () => {
    test.each([
      ["/tmp/report.md에도", "/tmp/report.md"],
      ["/tmp/보고서.md를", "/tmp/보고서.md"],
      ["/tmp/보고서는", "/tmp/보고서"],
      ["~/문서/메모", "~/문서/메모"],
      ["src/app.ts에서", "/repo/src/app.ts"],
    ])("%s opens the file that is there", async (text, file) => {
      const checks = files([file]);
      const link = linkIn(text, "/");
      const opened = await confirmed(link, "/repo", checks);
      expect(opened).toMatchObject({ path: file, relative: false });
      expect(opened?.runs).toEqual([{ row: 0, start: 0, end: opened?.text.length ?? -1 }]);
      // Known now, so it comes at once: the hover draws only what needs no more asking.
      expect(confirmed(link, "/repo", checks)).toMatchObject({ path: file });
    });

    test("a file whose name really ends so wins over the shorter one", async () => {
      const both = files(["/tmp/report.md에도", "/tmp/report.md"]);
      expect(await confirmed(linkIn("/tmp/report.md에도", "r"), null, both)).toMatchObject({
        path: "/tmp/report.md에도",
      });
    });

    test("no file, no link; and a pointer on the particle opens nothing", async () => {
      expect(await confirmed(linkIn("/tmp/report.md에도", "r"), null, files([]))).toBeNull();
      expect(await confirmed(linkIn("/tmp/report.md에도", "에"), null, files(["/tmp/report.md"]))).toBeNull();
    });

    test("an unanswered check does not open the shorter path", async () => {
      const checks = new FileChecks(async (path) => {
        if (path.endsWith("에도")) throw new Error("away");
        return true;
      });
      expect(await confirmed(linkIn("/tmp/report.md에도", "r"), null, checks)).toBeNull();
    });
  });

  test("absolute paths and URLs pass as found, with nothing asked", () => {
    const checks = new FileChecks(() => {
      throw new Error("asked");
    });
    const absolute: TerminalLink = { href: null, path: "/tmp/x", target: "/tmp/x", text: "/tmp/x", runs: [] };
    const url: TerminalLink = { href: "https://e.com/", target: "https://e.com", text: "https://e.com", runs: [] };
    expect(confirmed(absolute, "/repo", checks)).toBe(absolute);
    expect(confirmed(url, "/repo", checks)).toBe(url);
    expect(confirmed(null, "/repo", checks)).toBeNull();
  });
});
