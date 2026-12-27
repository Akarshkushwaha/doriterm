// Two cores joined as machines, each with its own documents and terminals, which outlive every client:
// a new client on them is a side that restarted. `ay` reaches the other as `bee`, and `bee` as `ay`.
import { coreError } from "../../src/errors.ts";
import { compact, list, rawOf, text, type Raw } from "../../src/json.ts";
import type { Rpc } from "../../src/rpc.ts";
import { taskReportApi } from "../../src/task-report.ts";
import { asHcAnswers, asStored, execReply, machineRow, terminalRow } from "./hc-shapes.ts";

type Side = "ay" | "bee";
type Fault = "refuse" | "lose reply" | undefined;

const other = (side: Side): Side => (side === "ay" ? "bee" : "ay");

export const taskMesh = () => {
  const docs: Record<Side, { readonly version: number; readonly value: unknown }> = {
    ay: { version: 0, value: null },
    bee: { version: 0, value: null },
  };
  const terminals: Record<Side, Map<string, Raw>> = { ay: new Map(), bee: new Map() };
  const state: {
    linked: boolean;
    skill: boolean;
    start: Fault;
    now: number;
    onGet: (() => Promise<void>) | undefined;
    failWritesFrom: number;
    writes: number;
  } = {
    linked: true,
    skill: true,
    start: undefined,
    now: 1_000,
    onGet: undefined,
    failWritesFrom: Number.POSITIVE_INFINITY,
    writes: 0,
  };

  const reach = (from: Side, on: string | undefined): Side => {
    if (on === undefined) return from;
    if (on !== other(from)) throw coreError("machine_unknown", `no machine ${on}`);
    if (!state.linked) throw coreError("unavailable", `lost the line to ${on}`);
    return other(from);
  };
  const place = (from: Side, address: string) => {
    const slash = address.indexOf("/");
    const prefix = address.slice(0, slash + 1);
    const at = reach(from, slash < 0 ? undefined : address.slice(0, slash));
    const id = address.slice(slash + 1);
    const row = terminals[at].get(id);
    if (row === undefined) throw coreError("not_found", `no terminal ${address}`);
    return { at, id, row, shown: { ...row, address: `${prefix}${id}` } };
  };

  const answer = async (from: Side, method: string, params: Raw): Promise<unknown> => {
    const on = text(params, "on");
    switch (method) {
      case "doc.get":
        return docs[reach(from, on)];
      case "doc.set": {
        const at = reach(from, on);
        state.writes += 1;
        if (state.writes >= state.failWritesFrom) throw coreError("internal", "disk full");
        if (params["version"] !== docs[at].version) throw coreError("conflict", "version moved");
        docs[at] = { version: docs[at].version + 1, value: asStored(params["value"]) };
        return { version: docs[at].version };
      }
      case "machine.exec": {
        reach(from, on);
        const stdout = Buffer.from("/opt/bun\n/opt/my skill/cli.ts").toString("base64");
        return execReply(state.skill ? { stdout } : { code: 1 });
      }
      case "terminal.run": {
        const at = reach(from, on);
        if (state.start === "refuse") throw coreError("spawn_failed", "no such program");
        const id = `t${terminals[at].size + 1}`;
        const row = terminalRow(id, {
          argv: list(params, "argv"),
          labels: rawOf(params["labels"]),
          pid: 100,
        });
        terminals[at].set(id, row);
        if (state.start === "lose reply")
          throw coreError("unavailable", "lost the line during the call");
        return { ...row, address: on === undefined ? id : `${on}/${id}` };
      }
      case "terminal.get": {
        const { shown } = place(from, text(params, "terminal") ?? "");
        await state.onGet?.();
        return shown;
      }
      case "terminal.label": {
        const { at, id, row } = place(from, text(params, "terminal") ?? "");
        const next = { ...row, labels: { ...rawOf(row["labels"]), ...rawOf(params["labels"]) } };
        terminals[at].set(id, next);
        return next;
      }
      case "terminal.send": {
        const { at, id, row } = place(from, text(params, "terminal") ?? "");
        const word = text(rawOf(row["status"]), "state");
        if (params["if"] !== undefined && params["if"] !== word)
          throw coreError("status_mismatch", "it works");
        terminals[at].set(id, { ...row, argv: [text(params, "text") ?? ""] });
        return { started: true, turn: row["turn"] ?? 0 };
      }
      case "terminal.list": {
        const wanted = Object.entries(rawOf(params["labels"]));
        const rows = (at: Side, prefix: string) =>
          [...terminals[at]]
            .filter(([, row]) =>
              wanted.every(([key, value]) => rawOf(row["labels"])[key] === value),
            )
            .map(([id, row]) => ({ ...row, address: `${prefix}${id}` }));
        const far = other(from);
        return {
          terminals: [...rows(from, ""), ...(state.linked ? rows(far, `${far}/`) : [])],
          hidden_finished: 0,
          machines: [machineRow(far)],
        };
      }
      default:
        throw coreError("unknown_method", method);
    }
  };

  const rpcOf = (side: Side): Rpc =>
    asHcAnswers((method, params = {}) => answer(side, method, params));
  return {
    state,
    rpcOf,
    /** A client on `side`; `terminal` is the one it runs in. Nothing it knew before a restart is kept. */
    client: (side: Side, terminal?: string) =>
      taskReportApi({ rpc: rpcOf(side), caller: terminal, now: () => state.now }),
    /** The last word of the worker's command line, or the text sent to it: where its ticket is. */
    given: (side: Side, id: string): string =>
      String(list(terminals[side].get(id) ?? {}, "argv").at(-1)),
    put: (side: Side, id: string, more: Raw): void => {
      terminals[side].set(id, {
        ...(terminals[side].get(id) ?? terminalRow(id)),
        ...compact(more),
      });
    },
    drop: (side: Side, id: string): void => void terminals[side].delete(id),
    stored: (side: Side): string => JSON.stringify(docs[side].value),
  };
};

export const ticketIn = (given: string): string => /--ticket (\S+)/.exec(given)?.[1] ?? "";

/** Fields of a terminal whose program tells its status. */
export const says = (word: string, turn: number, msg?: string): Raw => ({
  reported: true,
  turn,
  status: compact({ state: word, msg }),
});
