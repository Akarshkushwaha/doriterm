// The record of handed-out tasks: the document `doriterm.results` on the core of the WORKER's
// machine. The worker writes only to its own core, so a report needs no link back to the one who
// handed the work out, and it outlives a restart of either side. It is written by compare-and-set.
import { untilWritten } from "./doc-write.ts";
import { DoritermError, fail, REPORT_HC } from "./errors.ts";
import { compact, count, list, rawOf, text, type Raw } from "./json.ts";
import { onOf, type Rpc } from "./rpc.ts";

export const RESULTS_DOC = "doriterm.results";

export const REPORT_STATES = ["completed", "blocked", "failed"] as const;
export type ReportState = (typeof REPORT_STATES)[number];

export type TaskReport = {
  readonly state: ReportState;
  readonly summary: string;
  readonly paths: readonly string[];
  readonly atMs: number;
  /** The terminal the report was sent from, by its own word (HC_TERMINAL_ID). */
  readonly from: string | undefined;
};

/** Who got the task: its terminal on that machine, the program's pid and the turn it was at. */
export type Handed = {
  readonly terminal: string;
  readonly pid: number | undefined;
  readonly turn: number;
};

export type TaskRecord = {
  /** SHA-256 of the ticket's secret; the secret itself is only in the task's text. */
  readonly proof: string;
  readonly title: string;
  readonly by: string | undefined;
  readonly atMs: number;
  /** Absent until the hand-out is known to have gone through. */
  readonly handed: Handed | undefined;
  readonly report: TaskReport | undefined;
};

export type TaskRecords = Readonly<Record<string, TaskRecord>>;

const DAY_MS = 86_400_000;
export const KEEP_MS = 30 * DAY_MS;
export const MAX_TASKS = 200;
/** What one report may take: with MAX_TASKS of them the document stays under hc's 1 MiB. */
export const MAX_REPORT_BYTES = 4000;

const reportOf = (raw: Raw): TaskReport | undefined => {
  const state = REPORT_STATES.find((each) => each === raw["state"]);
  if (state === undefined) return undefined;
  return {
    state,
    summary: text(raw, "summary") ?? "",
    paths: list(raw, "paths").filter((path): path is string => typeof path === "string"),
    atMs: count(raw, "atMs") ?? 0,
    from: text(raw, "from"),
  };
};

const handedOf = (raw: Raw): Handed | undefined => {
  const terminal = text(raw, "terminal");
  if (terminal === undefined) return undefined;
  return { terminal, pid: count(raw, "pid"), turn: count(raw, "turn") ?? 0 };
};

const recordOf = (raw: Raw): TaskRecord => ({
  proof: text(raw, "proof") ?? "",
  title: text(raw, "title") ?? "",
  by: text(raw, "by"),
  atMs: count(raw, "atMs") ?? 0,
  handed: handedOf(rawOf(raw["handed"])),
  report: reportOf(rawOf(raw["report"])),
});

const read = async (rpc: Rpc, machine: string) => {
  const reply = rawOf(await rpc("doc.get", { name: RESULTS_DOC, ...onOf(machine) }));
  const version = count(reply, "version");
  if (version === undefined) {
    throw new DoritermError("bad_reply", `doc.get ${RESULTS_DOC} returned no version`, REPORT_HC);
  }
  const tasks = Object.entries(rawOf(rawOf(reply["value"])["tasks"]));
  return {
    version,
    tasks: Object.fromEntries(tasks.map(([id, value]) => [id, recordOf(rawOf(value))])),
  };
};

export const readTasks = async (rpc: Rpc, machine: string): Promise<TaskRecords> =>
  (await read(rpc, machine)).tasks;

/** Writes `edit` of the tasks as read, made anew after a conflict; null writes nothing. */
export const editTasks = async (
  rpc: Rpc,
  machine: string,
  edit: (tasks: TaskRecords) => TaskRecords | null,
): Promise<void> =>
  untilWritten(async () => {
    const { version, tasks } = await read(rpc, machine);
    const next = edit(tasks);
    if (next === null) return;
    const value = {
      tasks: Object.fromEntries(Object.entries(next).map(([id, r]) => [id, compact(r)])),
    };
    await rpc("doc.set", { name: RESULTS_DOC, version, value, ...onOf(machine) });
  });

/**
 * `tasks` with room for one more: none older than KEEP_MS, and of too many the oldest reported ones
 * go first, then the oldest a day old or more. A younger task without a report is never dropped.
 */
export const withRoom = (tasks: TaskRecords, nowMs: number): TaskRecords => {
  const kept = Object.entries(tasks)
    .filter(([, task]) => nowMs - task.atMs < KEEP_MS)
    .toSorted(([, a], [, b]) => a.atMs - b.atMs);
  const over = kept.length - (MAX_TASKS - 1);
  if (over <= 0) return Object.fromEntries(kept);
  const droppable = [
    ...kept.filter(([, task]) => task.report !== undefined),
    ...kept.filter(([, task]) => task.report === undefined && nowMs - task.atMs >= DAY_MS),
  ];
  if (droppable.length < over) {
    throw fail(
      "quota",
      "tasks_full",
      `that machine already keeps ${kept.length} tasks of the last day without a report`,
      "read them with dt.agents.tasks({ on }) and let some report before you hand out more there",
    );
  }
  const dropped = new Set(droppable.slice(0, over).map(([id]) => id));
  return Object.fromEntries(kept.filter(([id]) => !dropped.has(id)));
};
