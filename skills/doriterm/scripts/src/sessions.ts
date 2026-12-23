// `dt.sessions`: what the Sessions pane does (sisyphuslabs/doriterm#3162) for terminals a restart
// stopped. hc lists them with the reason their program went with its core or machine; restore
// starts each again in its folder (a bare shell or an agent re-runs, anything else is only typed at
// the prompt, never run) and puts it in the pane its stopped terminal held, through the journal;
// dismiss removes their records; peek reads their last lines. Show the pane with dt.panes.open.
import { commit, type Deps } from "./commit.ts";
import { checkOptions } from "./dialect/refusals.ts";
import { readDoc, viewOf, type SpaceView } from "./doc.ts";
import { DoritermError, fail } from "./errors.ts";
import { compact, count, list, rawOf, text, type Raw } from "./json.ts";
import { asNode, type Node } from "./pane-tree.ts";
import { hcAddress, LOCAL, onOf } from "./rpc.ts";
import { wordsOf } from "./targets.ts";
import { isProtected, machinesIn, parseTerminal } from "./terminals.ts";
import {
  panesOf,
  remoteTerminalBlock,
  remoteTerminalOf,
  replacePane,
  terminalBlock,
} from "./vendor/doriterm-layout/layout/tree.ts";

/** hc's reasons for a program that did not end by itself but went with its core or machine. */
const WENT_WITH_ITS_MACHINE = new Set([
  "stopped_by_restart",
  "server_stop",
  "host_shutdown",
  "holder_lost",
]);
/** The app's `SHELLS` (apps/web/src/workspace/model.ts). */
const SHELLS = new Set([
  ..."zsh bash fish sh dash nu pwsh powershell cmd elvish xonsh tcsh csh ksh ion".split(" "),
]);
const AGENTS = new Set(["omo", "claude", "codex", "opencode"]);
const WRAPPERS = new Set(["env", "nice", "nohup", "exec", "sudo"]);
const PEEK_LINES = 40;

export type Restorable = {
  readonly address: string;
  readonly name: string;
  readonly machine: string;
  readonly folder: string;
  readonly command: readonly string[];
  readonly endedMs: number | null;
  /** A bare shell or an agent re-runs; anything else is typed at the new shell's prompt, not run. */
  readonly rerun: boolean;
  /** A person opened it: restored or dismissed only with their words in `asked`. */
  readonly protected: boolean;
  /** The pane that showed it, when a tab still does. */
  readonly pane?: string;
};
export type Restored = {
  readonly stopped: string;
  /** The new terminal; null on a dry run or when none is known to have started. */
  readonly address: string | null;
  /** Whether it took the stopped terminal's pane. */
  readonly placed: boolean;
  /** The command typed at the prompt for the person to run, not sent; null when it re-runs. */
  readonly typed: string | null;
  /** Why it did not start or, when `address` names it, why its pane was not changed. */
  readonly error?: unknown;
};

const base = (word: string): string => word.split("/").at(-1) ?? word;

/** The program and its arguments, past env wrappers with their options and settings. */
const unwrapped = (argv: readonly string[]): readonly string[] => {
  const at = argv.findIndex(
    (word) => !WRAPPERS.has(base(word)) && !word.startsWith("-") && !word.includes("="),
  );
  return at < 0 ? [] : [base(argv[at] ?? ""), ...argv.slice(at + 1)];
};

/** The script a shell was given by `-c`, `-lc` or the like, which hc also starts a command line with. */
const scriptOf = ([program = "", flag = "", script]: readonly string[]): string | undefined =>
  SHELLS.has(program) && /^-[a-z]*c$/.test(flag) ? script : undefined;

/** The program a person recognises in a command line, past shell and env wrappers. */
const programOf = (argv: readonly string[]): string => {
  const command = unwrapped(argv);
  const script = scriptOf(command);
  return script === undefined ? (command[0] ?? "") : programOf(script.split(" "));
};

/** An option that only sets a shell up: not `-c` with its command attached, nor `--command=...`. */
const setsUp = (word: string): boolean =>
  word.startsWith("-") && !word.includes("=") && !/^-[^-]*c/i.test(word);

/** Whether running it again repeats nothing: an agent, or a shell given no script or command. */
const rerunsSafely = (argv: readonly string[]): boolean => {
  const command = unwrapped(argv);
  const [program = "", ...rest] = command;
  if (AGENTS.has(program)) return true;
  const script = scriptOf(command);
  if (script === undefined) return SHELLS.has(program) && rest.every(setsUp);
  return !/[;&|<>`$()\n]/.test(script) && rerunsSafely(script.split(" "));
};

const quote = (word: string): string =>
  /^[\w./:=@%+-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;

const machineOf = (address: string): string => {
  const slash = address.lastIndexOf("/");
  return slash < 0 ? LOCAL : address.slice(0, slash);
};
const localOf = (address: string): string => address.slice(address.lastIndexOf("/") + 1);

const rowOf = (raw: Raw): Restorable | null => {
  const address = text(raw, "address");
  if (address === undefined || !WENT_WITH_ITS_MACHINE.has(text(raw, "reason") ?? "")) return null;
  const command = list(raw, "argv").filter((word) => typeof word === "string");
  return {
    address,
    name: text(raw, "name") ?? text(raw, "title") ?? programOf(command),
    machine: machineOf(address),
    folder: text(raw, "cwd") ?? "",
    command,
    endedMs: count(raw, "finished_ms") ?? null,
    rerun: rerunsSafely(command),
    protected: isProtected({ name: text(raw, "name") }),
  };
};

const mayAct = (row: Restorable, asked: string | undefined, action: string): void => {
  if (row.protected && asked === undefined)
    throw new DoritermError(
      "protected",
      `${row.address} was opened by a person; refusing to ${action} it`,
      `${action} it only when the person asked: pass their words in { asked }`,
    );
};

/** A window that can show a stopped terminal: its machine's own or, with `core`, one that borrows it. */
type Window = {
  readonly machine: string;
  /** The permanent id of the terminal's core, which a borrowed pane names it by. */
  readonly core?: string;
};
type Stopped = { readonly row: Restorable; readonly windows: readonly Window[] };

const paneShowing = (spaces: readonly SpaceView[], terminal: string, core?: string) => {
  for (const tab of spaces.flatMap((space) => space.tabs)) {
    const root = asNode(tab.raw["root"]) ?? {};
    const shown = panesOf(root).find((pane) => {
      if (core === undefined) return pane.terminal === terminal;
      const remote = remoteTerminalOf(pane);
      return remote?.machine === core && remote.terminal === terminal;
    });
    if (shown !== undefined) return { tab: tab.id, root, pane: shown.id };
  }
  return undefined;
};

const blockOf = (id: string, terminal: string, core?: string): Node =>
  core === undefined
    ? terminalBlock(id, terminal)
    : remoteTerminalBlock(id, { machine: core, terminal });

export const sessionsApi = (deps: Deps, caller: string | undefined) => {
  const listed = async (on?: string): Promise<readonly Stopped[]> => {
    const reply = rawOf(await deps.rpc("terminal.list", { all: true }));
    machinesIn(reply, on);
    const cores = new Map(
      list(reply, "machines").map((each) => [text(rawOf(each), "name"), text(rawOf(each), "id")]),
    );
    const rows = list(reply, "terminals").flatMap((each) => rowOf(rawOf(each)) ?? []);
    return rows
      .filter((row) => on === undefined || row.machine === on)
      .map((row) => {
        const core = cores.get(row.machine);
        const borrowing = core === undefined ? [] : [{ machine: LOCAL, core }];
        return { row, windows: [{ machine: row.machine }, ...borrowing] };
      });
  };
  const pick = async (addresses: readonly string[]): Promise<readonly Stopped[]> => {
    const all = await listed();
    return addresses.map((address) => {
      const stopped = all.find(
        ({ row }) => row.address === address || row.address === hcAddress(address),
      );
      if (stopped === undefined) {
        throw new DoritermError(
          "missing",
          `${address} is not a terminal a restart stopped`,
          "dt.sessions.list() names the ones that are",
        );
      }
      return stopped;
    });
  };
  type Given = { readonly dryRun: boolean; readonly asked: string | undefined };
  const placeIn = (window: Window, stopped: string, restored: string, given: Given) =>
    commit(deps, {
      machine: window.machine,
      label: `restore ${stopped}`,
      dryRun: given.dryRun,
      ...(given.asked === undefined ? {} : { asked: given.asked }),
      plan: (snap) => {
        const shown = paneShowing(snap.spaces, stopped, window.core);
        if (shown === undefined)
          return { ops: [], notes: [`no pane showed ${stopped}; ${restored} runs without one`] };
        const { tab, root: from, pane } = shown;
        const to = replacePane(from, pane, blockOf(pane, restored, window.core));
        return { ops: to === null ? [] : [{ kind: "tab.root", tab, from, to }], notes: [] };
      },
    });
  const start = async (row: Restorable): Promise<string> => {
    const params = compact({
      argv: row.rerun ? row.command : undefined,
      cwd: row.folder,
      ...onOf(row.machine),
      outlive_parent: true,
      caller,
    });
    return parseTerminal(await deps.rpc("terminal.run", params)).address;
  };
  /** Its failure is part of the result: thrown, it would hide what the call already started. */
  const restoreOne = async ({ row, windows }: Stopped, given: Given): Promise<Restored> => {
    const typed = row.rerun ? null : row.command.map(quote).join(" ");
    let address: string | null = null;
    let placed = false;
    try {
      mayAct(row, given.asked, "restore");
      if (!given.dryRun) address = await start(row);
      const restored = localOf(address ?? "<restored>");
      for (const window of windows) {
        const change = await placeIn(window, localOf(row.address), restored, given);
        placed ||= change.ops.length > 0;
      }
      return { stopped: row.address, address, placed, typed };
    } catch (error) {
      return { stopped: row.address, address, placed, typed, error };
    }
  };
  return {
    /** Terminals a restart stopped, with their folder, command and the pane that showed them. */
    list: async (at: { readonly on?: string } = {}): Promise<readonly Restorable[]> => {
      checkOptions(fail, "sessions.list", at, ["on"]);
      const all = await listed(at.on);
      const machines = new Set(all.flatMap(({ windows }) => windows.map(({ machine }) => machine)));
      const spaces = new Map(
        await Promise.all(
          [...machines].map(
            async (machine) => [machine, viewOf((await readDoc(deps.rpc, machine)).value)] as const,
          ),
        ),
      );
      return all.map(({ row, windows }) => {
        const [pane] = windows.flatMap(({ machine, core }) => {
          const shown = paneShowing(spaces.get(machine) ?? [], localOf(row.address), core);
          return shown === undefined ? [] : [`${machine}/${shown.tab}/${shown.pane}`];
        });
        return pane === undefined ? row : { ...row, pane };
      });
    },
    /** Starts each again in its folder and puts it in each pane its stopped terminal held, one by one. */
    restore: async (
      addresses: readonly string[],
      given: { readonly dryRun?: boolean; readonly asked?: string } = {},
    ): Promise<readonly Restored[]> => {
      checkOptions(fail, "sessions.restore", given, ["dryRun", "asked"]);
      const how = { dryRun: given.dryRun === true, asked: wordsOf(given.asked) };
      const done: Restored[] = [];
      for (const stopped of await pick(addresses)) done.push(await restoreOne(stopped, how));
      return done;
    },
    /** Removes their records: they leave Sessions on every device, and cannot be restored or peeked. */
    dismiss: async (
      addresses: readonly string[],
      given: { readonly asked?: string } = {},
    ): Promise<{ readonly dismissed: readonly string[] }> => {
      checkOptions(fail, "sessions.dismiss", given, ["asked"]);
      const asked = wordsOf(given.asked);
      const rows = (await pick(addresses)).map(({ row }) => row);
      for (const row of rows) mayAct(row, asked, "dismiss");
      for (const row of rows) await deps.rpc("terminal.rm", { terminal: hcAddress(row.address) });
      return { dismissed: rows.map((row) => row.address) };
    },
    /** The last lines a terminal printed (default 40), read once; nothing is restored or sent. */
    peek: async (address: string, given: { readonly lines?: number } = {}) => {
      checkOptions(fail, "sessions.peek", given, ["lines"]);
      const read = rawOf(
        await deps.rpc("terminal.read", {
          terminal: hcAddress(address),
          lines: given.lines ?? PEEK_LINES,
        }),
      );
      return { address, text: text(read, "text") ?? "" };
    },
  };
};
