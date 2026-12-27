// Results of handed-out work: dt.agents.handOut / report / result / tasks.
import { win32 } from "node:path";
import { checkChoice, checkOptions } from "./dialect/refusals.ts";
import { DoritermError, fail, hasCode } from "./errors.ts";
import { list, rawOf, type Raw } from "./json.ts";
import { addressOn, hcAddress, LOCAL, type Rpc } from "./rpc.ts";
import {
  editTasks,
  MAX_REPORT_BYTES,
  readTasks,
  REPORT_STATES,
  type Handed,
  type ReportState,
  type TaskRecord,
  type TaskReport,
} from "./task-report-doc.ts";
import { judge, type Judged, type Unreported } from "./task-report-evidence.ts";
import { handOutTask, proofOf, TASK_LABEL, type HandOutOptions } from "./task-report-handout.ts";
import { parseTerminal } from "./terminals.ts";

export type ReportOptions = {
  /** From the task's text: `<task>.<secret>`. */
  readonly ticket: string;
  readonly state: ReportState;
  readonly summary: string;
  readonly paths?: readonly string[];
};

export type Reported = {
  readonly task: string;
  readonly state: ReportState;
  /** This same report was accepted before; sending it again changed nothing. */
  readonly repeated: boolean;
};

export type TaskResult = {
  readonly task: string;
  /** The worker's terminal; undefined when the hand-out never told and no terminal carries it. */
  readonly address: string | undefined;
  readonly state: ReportState | Unreported;
  /** What the worker reported; undefined without a report. */
  readonly report: Omit<TaskReport, "state"> | undefined;
  readonly evidence: string;
  readonly next: string;
};

export type TaskRow = {
  readonly task: string;
  readonly title: string;
  readonly address: string | undefined;
  /** Who handed it out: a terminal on the machine of the one who did. */
  readonly by: string | undefined;
  readonly atMs: number;
  /** The state its worker reported; undefined until it does. */
  readonly reported: ReportState | undefined;
};

const TICKET = /^(r[0-9a-f]{16})\.([0-9a-f]{32})$/;

const splitTask = (task: string): { readonly machine: string; readonly id: string } => {
  const slash = task.lastIndexOf("/");
  return { machine: slash < 0 ? LOCAL : task.slice(0, slash), id: task.slice(slash + 1) };
};

const noTask = (task: string): DoritermError =>
  fail(
    "not_found",
    "task_unknown",
    `no handed-out task ${task}`,
    "dt.agents.tasks({ on }) lists a machine's tasks; they are kept for 30 days, fewer when there are very many",
  );

const checkReport = (options: ReportOptions): Omit<TaskReport, "atMs" | "from"> => {
  checkOptions(fail, "agents.report", options, ["ticket", "state", "summary", "paths"]);
  checkChoice(fail, "agents.report", "state", options.state, REPORT_STATES);
  const { state, summary, paths = [] } = options;
  if (summary.trim() === "") {
    throw fail(
      "usage",
      "bad_options",
      "agents.report: the summary is empty",
      "say in a sentence what was done, or what stops you, and report again",
    );
  }
  const relative = paths.find((path) => !win32.isAbsolute(path));
  if (relative !== undefined) {
    throw fail(
      "usage",
      "bad_options",
      `agents.report: ${relative} is not an absolute path, and its reader stands in another folder`,
      "write every path from the root and report again",
    );
  }
  const bytes = Buffer.byteLength(JSON.stringify({ summary, paths }));
  if (bytes > MAX_REPORT_BYTES) {
    throw fail(
      "too_large",
      "too_large",
      `the report takes ${bytes} bytes, over the ${MAX_REPORT_BYTES} one may take; nothing was recorded`,
      "write the details to a file, name it in paths, and report again with a short summary",
    );
  }
  return { state, summary, paths: [...paths] };
};

const reportedResult = (task: string, { handed }: TaskRecord, report: TaskReport): TaskResult => {
  const { machine } = splitTask(task);
  const { state, ...rest } = report;
  const from = report.from ?? "a program outside a terminal";
  const moved = handed !== undefined && report.from !== handed.terminal;
  return {
    task,
    address: handed === undefined ? undefined : addressOn(machine, handed.terminal),
    state,
    report: rest,
    evidence: `reported with this task's ticket from ${from}${moved ? `, not from ${handed.terminal}, which got it` : ""}`,
    next:
      report.paths.length === 0
        ? "check the work itself: a report is the worker's word"
        : `check its paths on ${machine} with box.files.read: a report is the worker's word`,
  };
};

const sameReport = (a: TaskReport, b: Omit<TaskReport, "atMs" | "from">): boolean =>
  a.state === b.state &&
  a.summary === b.summary &&
  JSON.stringify(a.paths) === JSON.stringify(b.paths);

const unanswered = (error: unknown): error is DoritermError =>
  error instanceof DoritermError &&
  ["unreachable", "timeout", "outcome_unknown"].includes(error.kind);

export type TaskReportDeps = {
  readonly rpc: Rpc;
  readonly caller: string | undefined;
  readonly now?: () => number;
};

export const taskReportApi = ({ rpc, caller, now = Date.now }: TaskReportDeps) => {
  const recordOf = async (task: string): Promise<TaskRecord> => {
    const { machine, id } = splitTask(task);
    const record = (await readTasks(rpc, machine))[id];
    if (record === undefined) throw noTask(task);
    return record;
  };

  const terminalOf = async (address: string): Promise<Raw | undefined> => {
    try {
      return rawOf(await rpc("terminal.get", { terminal: address }));
    } catch (error) {
      if (hasCode(error, "not_found")) return undefined;
      throw error;
    }
  };

  /** Where the task went: as recorded, else the terminal that carries its label. */
  const find = async (task: string, record: TaskRecord): Promise<Handed | undefined> => {
    if (record.handed !== undefined) return record.handed;
    const { machine, id } = splitTask(task);
    const reply = await rpc("terminal.list", { all: true, labels: { [TASK_LABEL]: id } });
    const [row] = list(rawOf(reply), "terminals")
      .map(parseTerminal)
      .filter((terminal) => terminal.machine === machine);
    if (row === undefined) return undefined;
    return {
      terminal: row.address.slice(row.address.lastIndexOf("/") + 1),
      pid: undefined,
      turn: 0,
    };
  };

  const judgeTask = async (task: string, handed: Handed | undefined): Promise<Judged> => {
    if (handed === undefined) {
      return {
        state: "unknown",
        evidence:
          "whoever handed it out never recorded that it went through, and no terminal there carries it",
        next: "it may be on its way; if this stays so, look for its work before you hand it out again",
      };
    }
    const address = addressOn(splitTask(task).machine, handed.terminal);
    return judge(address, handed, await terminalOf(address));
  };

  const result = async (given: string): Promise<TaskResult> => {
    const task = hcAddress(given);
    const { machine } = splitTask(task);
    let handed: Handed | undefined;
    const unreported = (judged: Judged): TaskResult => ({
      task,
      address: handed === undefined ? undefined : addressOn(machine, handed.terminal),
      report: undefined,
      ...judged,
    });
    try {
      const record = await recordOf(task);
      if (record.report !== undefined) return reportedResult(task, record, record.report);
      handed = await find(task, record);
      const judged = await judgeTask(task, handed);
      // It may have reported and ended since the record was read: look again before saying it did not.
      const later = await recordOf(task);
      return later.report === undefined
        ? unreported(judged)
        : reportedResult(task, later, later.report);
    } catch (error) {
      if (!unanswered(error)) throw error;
      return unreported({
        state: "unknown",
        evidence: `${machine} does not answer: ${error.message}`,
        next: "dt.machines.list() shows its link; the record is kept there, so read the result again once it is back",
      });
    }
  };

  return {
    /** Hands `task` to a worker it starts (`run`) or that runs already (`to`), with a way to report. */
    handOut: (task: string, options: HandOutOptions) =>
      handOutTask({ rpc, caller, now }, task, options),
    /** The worker's side: its one report, on the core of its own machine. */
    report: async (options: ReportOptions): Promise<Reported> => {
      const said = checkReport(options);
      const [, id = "", secret = ""] = TICKET.exec(options.ticket) ?? [];
      let repeated = false;
      await editTasks(rpc, LOCAL, (tasks) => {
        const record = tasks[id];
        if (record === undefined || record.proof !== proofOf(secret)) {
          throw fail(
            "not_ours",
            "wrong_ticket",
            "that ticket belongs to no task of this machine; nothing was recorded",
            "copy the whole command from the task you were given and run it on the machine you were started on",
          );
        }
        if (record.report === undefined) {
          repeated = false;
          const report = { ...said, atMs: now(), from: caller };
          return { ...tasks, [id]: { ...record, report } };
        }
        if (!sameReport(record.report, said)) {
          throw fail(
            "wrong_state",
            "already_reported",
            `task ${id} was already reported as ${record.report.state}; this report was not recorded`,
            "the first report stands; tell the one who gave you the task what changed in your own words",
          );
        }
        repeated = true;
        return null;
      });
      return { task: id, state: said.state, repeated };
    },
    /** What became of a handed-out task: its report, or why there is none and what shows it. */
    result,
    /** The tasks handed out to workers on machine `on`, oldest first, for one who lost their names. */
    tasks: async (options: { readonly on?: string } = {}): Promise<readonly TaskRow[]> => {
      checkOptions(fail, "agents.tasks", options, ["on"]);
      const machine = options.on ?? LOCAL;
      return Object.entries(await readTasks(rpc, machine))
        .toSorted(([, a], [, b]) => a.atMs - b.atMs)
        .map(([id, { title, handed, by, atMs, report }]) => ({
          task: addressOn(machine, id),
          title,
          address: handed === undefined ? undefined : addressOn(machine, handed.terminal),
          by,
          atMs,
          reported: report?.state,
        }));
    },
  };
};
