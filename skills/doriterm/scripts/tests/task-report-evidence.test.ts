import { expect, test } from "bun:test";
import type { Raw } from "../src/json.ts";
import {
  KEEP_MS,
  MAX_REPORT_BYTES,
  MAX_TASKS,
  withRoom,
  type TaskRecord,
} from "../src/task-report-doc.ts";
import { judge } from "../src/task-report-evidence.ts";
import { terminalRow } from "./support/hc-shapes.ts";
import { says } from "./support/task-mesh.ts";

const HANDED = { terminal: "t3", pid: 100, turn: 2 };
const seen = (more: Raw, handed = HANDED) =>
  judge("bee/t3", handed, terminalRow("bee/t3", { pid: 100, argv: ["claude"], ...more }));

test.each([
  ["died", "exited with code 3", { state: "finished", exit_code: 3 }],
  ["died", "ended by SIGKILL", { state: "finished", signal: 9 }],
  ["died", "holder_lost", { state: "finished", reason: "holder_lost" }],
  ["not_started", "no turn has begun", says("idle", 2)],
  ["quiet", "turn 2 to 3", says("idle", 3)],
  ["quiet", 'error: "rate limit"', says("error", 3, "rate limit")],
  ["waiting", 'blocked: "run rm?"', says("blocked", 2, "run rm?")],
  ["working", "says it is working", says("working", 2)],
  ["unknown", "does not tell its core", {}],
  ["unknown", "now runs another (pid 200)", { ...says("idle", 3), pid: 200 }],
  ["unknown", "runs no program", { pid: null, keep: true, reason: "server_stop" }],
] as const)("without a report it is %s when %s", (state, evidence, more) => {
  const judged = seen(more);

  expect(judged.state).toBe(state);
  expect(judged.evidence).toContain(evidence);
});

test("a terminal its core no longer has was removed after its program ended", () => {
  expect(judge("t3", HANDED, undefined).state).toBe("died");
});

test("a kept terminal whose first program was never recorded proves nothing", () => {
  const judged = judge(
    "t3",
    { terminal: "t3", pid: undefined, turn: 0 },
    terminalRow("t3", { pid: 100, keep: true, ...says("idle", 0) }),
  );

  expect(judged.state).toBe("unknown");
});

const DAY = 86_400_000;
const NOW = 100 * DAY;
const record = (atMs: number, reported: boolean): TaskRecord => ({
  proof: "0".repeat(64),
  title: "",
  by: undefined,
  atMs,
  handed: undefined,
  report: reported
    ? { state: "completed", summary: "", paths: [], atMs, from: undefined }
    : undefined,
});

test("old records go, then the oldest reported, and a young one without a report never", () => {
  const young = Array.from({ length: MAX_TASKS - 2 }, (_, at) => [
    `y${at}`,
    record(NOW - 1000 + at, false),
  ]);
  const tasks: Record<string, TaskRecord> = {
    ...Object.fromEntries(young),
    ancient: record(NOW - KEEP_MS, false),
    told: record(NOW - 10, true),
    late: record(NOW - 2 * DAY, false),
  };

  const kept = withRoom(tasks, NOW);
  expect(Object.keys(kept)).toHaveLength(MAX_TASKS - 1);
  expect(Object.keys(kept)).not.toContain("ancient");
  expect(Object.keys(kept)).not.toContain("told");
  expect(Object.keys(kept)).toContain("late");

  const full = { ...Object.fromEntries(young), a: record(NOW, false), b: record(NOW, false) };
  expect(() => withRoom(full, NOW)).toThrow("already keeps");
});

test("a full document of the longest reports stays under what hc stores", () => {
  const longest: TaskRecord = {
    ...record(NOW, true),
    title: "\u0001".repeat(80),
    by: "t".repeat(32),
    handed: { terminal: "t".repeat(32), pid: 4_194_304, turn: 1_000_000 },
  };
  const each = JSON.stringify({ [`r${"0".repeat(16)}`]: longest }).length + MAX_REPORT_BYTES;

  expect(each * MAX_TASKS).toBeLessThan(1024 * 1024);
});
