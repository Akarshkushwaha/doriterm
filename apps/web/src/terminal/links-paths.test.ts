import { describe, expect, test } from "bun:test";
import { type CellSource, linkAt, pathsIn } from "./links.ts";

const found = (text: string) => pathsIn(text).map(({ url, line, relative }) => ({ url, line, relative }));

describe("pathsIn", () => {
  test("absolute and home paths after a space or a quote; a URL's own path and trailing punctuation are not", () => {
    expect(pathsIn("wrote /tmp/out.png and ~/notes.md.").map((span) => span.url)).toEqual([
      "/tmp/out.png",
      "~/notes.md",
    ]);
    expect(pathsIn("see https://example.com/a/b now")).toEqual([]);
    expect(pathsIn("/ alone")).toEqual([]);
  });

  test("relative paths, with ./ and ../ or a folder or an extension, are found and marked relative", () => {
    expect(found("M src/deploy.ts ./a/b.ts ../up/c.md deploy.ts")).toEqual([
      { url: "src/deploy.ts", line: undefined, relative: true },
      { url: "./a/b.ts", line: undefined, relative: true },
      { url: "../up/c.md", line: undefined, relative: true },
      { url: "deploy.ts", line: undefined, relative: true },
    ]);
  });

  test("path:line and path:line:col give the path and its line; the span covers the place", () => {
    expect(found("a/b.ts:12:3 error, /x/y.rs:7: warning")).toEqual([
      { url: "a/b.ts", line: 12, relative: true },
      { url: "/x/y.rs", line: 7, relative: false },
    ]);
    expect(pathsIn("at a/b.ts:12:3")[0]).toMatchObject({ start: 3, end: 14 });
    expect(found("src/a.ts: bad")).toEqual([{ url: "src/a.ts", line: undefined, relative: true }]);
  });

  test("prose, numbers, versions, folders and URLs are not paths", () => {
    expect(pathsIn("hello world 1.2.3 v2.0 done. 3.14 src/")).toEqual([]);
    expect(pathsIn("open https://example.com/src/deploy.ts now")).toEqual([]);
    expect(pathsIn("mailto:me@example.com")).toEqual([]);
  });
});

const readings = (text: string) => pathsIn(text).map((span) => span.readings);

describe("pathsIn with Korean right behind a path", () => {
  test.each(["에도", "를", "은", "는", "입니다", "에서부터입니다"])(
    "after an extension %s is the name or not, whole",
    (ending) => {
      expect(readings(`보고서는 /tmp/report.md${ending} 있습니다.`)).toEqual([
        [`/tmp/report.md${ending}`, "/tmp/report.md"],
      ]);
      expect(readings(`src/app.ts${ending}`)).toEqual([[`src/app.ts${ending}`, "src/app.ts"]]);
    },
  );

  test("a Korean name is shortened a letter at a time, at most seven times", () => {
    expect(readings("/tmp/보고서에도")).toEqual([
      ["/tmp/보고서에도", "/tmp/보고서에", "/tmp/보고서", "/tmp/보고", "/tmp/보"],
    ]);
    expect(readings(`/tmp/${"가".repeat(40)}`)[0]).toHaveLength(8);
  });

  test("a path that ends in no Korean, or names a line, has one reading", () => {
    expect(readings("~/문서/보고서.md /tmp/a.ts:12에서")).toEqual([undefined, undefined]);
    expect(found("~/문서/보고서.md")).toEqual([{ url: "~/문서/보고서.md", line: undefined, relative: false }]);
  });

  test("a folder is no reading", () => {
    expect(readings("/tmp/reports/에도")).toEqual([["/tmp/reports/에도", "/tmp/reports/에"]]);
  });
});

const core = (text: string): CellSource => ({
  getScrollbackCount: () => 0,
  getRows: () => 1,
  getCols: () => text.length,
  getCell: (_row, col) => ({ char: text.codePointAt(col) ?? 32 }),
  getScrollbackCell: () => ({ char: 32 }),
  getScrollbackLineLen: () => 0,
});

describe("linkAt for a file path", () => {
  test("a relative path with a place opens its path at that line, underlined whole", () => {
    expect(linkAt(core("x src/deploy.ts:3 y"), { row: 0, col: 6 })).toEqual({
      href: null,
      path: "src/deploy.ts",
      relative: true,
      line: 3,
      target: "src/deploy.ts:3",
      text: "src/deploy.ts:3",
      runs: [{ row: 0, start: 2, end: 17 }],
    });
  });

  test("an absolute path is not relative and names no line", () => {
    expect(linkAt(core("/tmp/a.txt"), { row: 0, col: 1 })).toEqual({
      href: null,
      path: "/tmp/a.txt",
      target: "/tmp/a.txt",
      text: "/tmp/a.txt",
      runs: [{ row: 0, start: 0, end: 10 }],
    });
  });
});
