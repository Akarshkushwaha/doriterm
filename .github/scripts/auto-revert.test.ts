import { expect, test } from "bun:test";
import { currentFailure, reconcile } from "./auto-revert.ts";

const sha = "a".repeat(40);
const red = { id: 1, run_attempt: 1, event: "push", head_sha: sha, head_branch: "dev", conclusion: "failure" };
const green = {
  ...red,
  id: 2,
  event: "workflow_dispatch",
  head_sha: "revert",
  head_branch: `auto-revert/${sha}-1-1`,
  conclusion: "success",
};

test("only the latest failed dev push at the tip qualifies", () => {
  expect(currentFailure(red, red, sha)).toBe(true);
  for (const conclusion of ["success", "cancelled", null]) {
    const run = { ...red, conclusion };
    expect(currentFailure(run, run, sha)).toBe(false);
  }
  expect(currentFailure(red, red, "newer")).toBe(false);
  expect(currentFailure(red, { ...red, run_attempt: 2 }, sha)).toBe(false);
  expect(currentFailure(red, { ...red, id: 3 }, sha)).toBe(false);
});

async function simulate(run: typeof red, tree = "original", tip = sha) {
  const writes: string[] = [];
  await reconcile(run, "owner/repo", async <T>(path: string, body?: object) => {
    if (body) {
      writes.push(path);
      return { merged: true, sha: "revert" } as T;
    }
    if (path.startsWith("actions/workflows/"))
      return {
        workflow_runs: [path.includes("head_sha=parent") ? { ...red, head_sha: "parent", conclusion: "success" } : red],
      } as T;
    if (path.startsWith("pulls?"))
      return (
        run === red
          ? []
          : [{ number: 3, state: "open", labels: [], head: { sha: "revert" }, user: { login: "github-actions[bot]" } }]
      ) as T;
    const reads: Record<string, unknown> = {
      "actions/runs/1": red,
      "actions/runs/2": green,
      "commits/dev": { sha: tip },
      [`commits/${sha}`]: {
        parents: [{ sha: "parent" }, { sha: "topic" }],
        commit: { message: "Merge pull request #1 from owner/topic" },
      },
      "commits/parent": { commit: { tree: { sha: "original" } } },
      "commits/revert": { parents: [{ sha }], commit: { tree: { sha: tree } } },
    };
    if (!(path in reads)) throw Error(path);
    return reads[path] as T;
  });
  return writes;
}

test("a new failure opens a revert and starts full CI", async () => {
  expect(await simulate(red)).toEqual(["git/commits", "git/refs", "pulls", "actions/workflows/ci.yml/dispatches"]);
});
test("only green CI on the exact restore can land", async () => {
  expect(await simulate(green)).toEqual(["pulls/3/merge", "actions/workflows/ci.yml/dispatches"]);
  expect(await simulate(green, "modified")).toEqual([]);
  expect(await simulate(green, "original", "newer")).toEqual([]);
  expect(await simulate({ ...green, conclusion: "cancelled" })).toEqual([]);
});
