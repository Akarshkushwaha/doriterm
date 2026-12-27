// Handing a task out so that its worker can report on it: the record is written before the worker
// can run, the ticket goes into the task's text and nowhere else, and the text names one command
// that any agent with a shell can run.
import { createHash, randomBytes } from "node:crypto";
import { join } from "node:path";
import { checkOptions } from "./dialect/refusals.ts";
import { DoritermError, fail } from "./errors.ts";
import { machineFor } from "./machine.ts";
import { addressOn, LOCAL, type Rpc } from "./rpc.ts";
import { editTasks, withRoom, type Handed } from "./task-report-doc.ts";
import { terminalHandle } from "./terminal-handle.ts";
import {
  getTerminal,
  runTerminal,
  SPAWN_OPTIONS,
  type RunOptions,
  type Terminal,
} from "./terminals.ts";

/** On the terminal a task was started in, so it is found even if its address was never recorded. */
export const TASK_LABEL = "dt.task";

type Reporting = {
  /** The absolute path of this skill's cli.ts on the worker's machine, when it is elsewhere. */
  readonly cli?: string;
};
/** Start a worker: `run` is its command line, and the task's text becomes the last argument. */
export type StartWorker = Reporting & RunOptions & { readonly run: readonly string[] };
/** Send the task to the worker that already runs in terminal `to`, once its turn has ended. */
export type SendWorker = Reporting & { readonly to: string };
export type HandOutOptions = StartWorker | SendWorker;

export type HandedOut = {
  /** What agents.result() takes: `r1a2...`, or `machine/r1a2...` for a worker elsewhere. */
  readonly task: string;
  /** The worker's terminal. */
  readonly address: string;
};

export type HandOutDeps = {
  readonly rpc: Rpc;
  readonly caller: string | undefined;
  readonly now: () => number;
};

export const proofOf = (secret: string): string =>
  createHash("sha256").update(secret).digest("hex");

const TITLE_LENGTH = 80;

const FIND_CLI = `b=$(command -v bun || echo "$HOME/.bun/bin/bun")
c="\${DT_CLI:-$HOME/.agents/skills/doriterm/scripts/cli.ts}"
"$b" "$c" agents report --help >/dev/null && printf '%s\\n%s' "$b" "$c"`;

const shellWord = (word: string): string =>
  /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;

/** The command that reports from `machine`, tried there first: a worker without one can only go quiet. */
const reportCommand = async (deps: HandOutDeps, machine: string, cli: string | undefined) => {
  const path = cli ?? (machine === LOCAL ? join(import.meta.dir, "..", "cli.ts") : undefined);
  const found = await machineFor(deps.rpc, machine, deps.caller).exec(FIND_CLI, {
    timeoutSeconds: 60,
    ...(path === undefined ? {} : { env: { DT_CLI: path } }),
  });
  const [bun = "", script = ""] = found.stdout.split("\n");
  if (found.exitCode !== 0 || script === "") {
    throw fail(
      "unsupported",
      "no_report_command",
      `a worker on ${machine} could not report: ${path ?? "~/.agents/skills/doriterm/scripts/cli.ts"} does not run there with agents report (exit ${found.exitCode ?? "none"}): ${found.stderr.trim().slice(0, 300)}`,
      "install bun and update the doriterm skill on that machine, or name its cli.ts there with { cli }; nothing was handed out",
    );
  }
  return [bun, script].map(shellWord).join(" ");
};

const withInstructions = (task: string, command: string, ticket: string): string =>
  // Agents read a first word like -x as an option and @x as a file.
  `${/^[-@]/.test(task) ? " " : ""}${task}

When this task is over, report once by running this in a shell on this machine:
${command} agents report --ticket ${ticket} --state completed --summary "<what you did and what you found>" --paths <absolute path of a file you made>
--state is completed, blocked (you cannot go on; say what you need) or failed. Repeat --paths for each file, or leave it out. The doriterm MCP tool agents_report takes the same values. Only the first report counts. The ticket is yours alone: pass it to nobody.`;

const START_OPTIONS = ["run", "cli", "on", ...SPAWN_OPTIONS];

const mayHaveHappened = (error: unknown): boolean =>
  !(error instanceof DoritermError) ||
  ["outcome_unknown", "timeout", "unreachable"].includes(error.kind);

const handedTo = (terminal: Terminal, turn: number): Handed => ({
  terminal: terminal.address.slice(terminal.address.lastIndexOf("/") + 1),
  pid: terminal.pid,
  turn,
});

/** Where the worker is, and how the text with the ticket reaches it. */
type Route = {
  readonly machine: string;
  readonly give: (message: string, id: string) => Promise<Handed>;
};

const startRoute = ({ rpc, caller }: HandOutDeps, options: StartWorker): Route => {
  checkOptions(fail, "agents.handOut", options, START_OPTIONS);
  const { run, cli: _, ...rest } = options;
  if (!Array.isArray(run) || run.length === 0) {
    throw fail(
      "usage",
      "bad_options",
      "agents.handOut needs a worker",
      'pass { run: ["claude"] } to start one, or { to: "t3" } for one that runs already',
    );
  }
  return {
    machine: options.on ?? LOCAL,
    give: async (message, id) => {
      const labels = { ...rest.labels, [TASK_LABEL]: id };
      return handedTo(await runTerminal(rpc, [...run, message], { ...rest, labels }, caller), 0);
    },
  };
};

const sendRoute = async ({ rpc, caller }: HandOutDeps, options: SendWorker): Promise<Route> => {
  checkOptions(fail, "agents.handOut", options, ["to", "cli"]);
  const worker = await getTerminal(rpc, options.to);
  // Sent into a running turn it joins that turn, and no turn count tells whether it was begun.
  if (worker.status === "working") {
    throw fail(
      "busy",
      "worker_busy",
      `${options.to} is working; nothing was sent`,
      `dt.terminal("${options.to}").wait() returns when its turn ends; hand the task out then`,
    );
  }
  return {
    machine: worker.machine,
    give: async (message, id) => {
      const { turn } = await terminalHandle(rpc, worker.address, caller).send(message, {
        key: `task.${id}`,
        ...(worker.pid === undefined ? {} : { expect: { pid: worker.pid } }),
        ...(worker.status === "idle" ? { ifStatus: "idle" } : {}),
      });
      return handedTo(worker, turn);
    },
  };
};

export const handOutTask = async (
  deps: HandOutDeps,
  task: string,
  options: HandOutOptions,
): Promise<HandedOut> => {
  const { rpc, now } = deps;
  const { machine, give } =
    "to" in options ? await sendRoute(deps, options) : startRoute(deps, options);
  const command = await reportCommand(deps, machine, options.cli);
  const id = `r${randomBytes(8).toString("hex")}`;
  const secret = randomBytes(16).toString("hex");
  const record = {
    proof: proofOf(secret),
    title: task.trim().slice(0, TITLE_LENGTH),
    by: deps.caller,
    atMs: now(),
    handed: undefined,
    report: undefined,
  };
  await editTasks(rpc, machine, (tasks) => ({ ...withRoom(tasks, now()), [id]: record }));
  const name = addressOn(machine, id);
  const unclear = (error: unknown): DoritermError =>
    fail(
      "outcome_unknown",
      "handed_unclear",
      `task ${name} may have reached its worker: ${error instanceof Error ? error.message : String(error)}`,
      `never hand it out again before dt.agents.result("${name}") tells what became of it`,
    );
  const handed = await give(withInstructions(task, command, `${id}.${secret}`), id).catch(
    async (error: unknown) => {
      if (mayHaveHappened(error)) throw unclear(error);
      // Nobody got the ticket, so the record serves nobody; the refusal is what the caller must see.
      await editTasks(rpc, machine, (tasks) =>
        Object.fromEntries(Object.entries(tasks).filter(([kept]) => kept !== id)),
      ).catch(() => undefined);
      throw error;
    },
  );
  await editTasks(rpc, machine, (tasks) => {
    const kept = tasks[id];
    return kept === undefined ? null : { ...tasks, [id]: { ...kept, handed } };
  }).catch((error: unknown) => {
    throw unclear(error);
  });
  return { task: name, address: addressOn(machine, handed.terminal) };
};
