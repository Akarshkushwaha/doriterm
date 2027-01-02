import { expect, test } from "bun:test";
import { FILE_CAP, fileOfRow, filesGroup, listFilesLine, parseListing } from "./palette-files.ts";

const root = { space: "website", machine: "build-box", dir: "~/website" };

test("listed files become Files rows, named by path, with their space and machine on the right", () => {
  const rows = filesGroup(root, { kind: "read", files: ["src/deploy.ts", "docs/deploy-notes.md"] });
  expect(rows.map(({ label, hint, group }) => [group, label, hint])).toEqual([
    ["Files", "src/deploy.ts", "website \u00b7 build-box"],
    ["Files", "docs/deploy-notes.md", "website \u00b7 build-box"],
  ]);
  expect(fileOfRow(rows[0]?.id ?? "")).toBe("src/deploy.ts");
  expect(fileOfRow("agent:t1")).toBeNull();
});

test.each([
  ["reading", "Reading the space's files…", undefined],
  ["failed", "Find files in this space", "Could not read the folder"],
  ["no folder", "Find files in this space", "This space has no folder"],
  ["needs core", "Find files in this space", "Needs a newer core"],
] as const)("a listing that is not there (%s) is one disabled row that says so (#5940)", (kind, label, hint) => {
  const rows = filesGroup(root, { kind });
  expect(rows.map((row) => [row.label, row.hint, row.disabled])).toEqual([[label, hint, true]]);
});

test("the listing is git's own file list or find, never .git, and capped", () => {
  expect(listFilesLine()).toContain("git ls-files");
  expect(listFilesLine()).toContain("-not -path './.git/*'");
  expect(listFilesLine()).toContain(`head -n ${FILE_CAP}`);
  const many = Array.from({ length: FILE_CAP + 10 }, (_, index) => `f${index}`).join("\n");
  expect(parseListing(btoa(`${many}\n`))).toHaveLength(FILE_CAP);
  expect(parseListing(btoa("a.ts\n\nb.ts\n"))).toEqual(["a.ts", "b.ts"]);
});
