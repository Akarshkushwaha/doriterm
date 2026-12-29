// A terminal as the app's readers take it (src/vendor/person-asked), from a reply of the core.
import { DoritermError } from "./errors.ts";
import { count, isRaw, text, type Raw } from "./json.ts";
import { labelsOf } from "./terminals.ts";
import type { Terminal } from "./vendor/person-asked/index.ts";

/** What the call that looks says once the look failed: nothing went in. */
export const NOTHING = "nothing was typed";

export const badReply = (what: string): DoritermError =>
  new DoritermError("bad_reply", `hc ${what}`, NOTHING);

/** What the program said of itself; one without a state counts as waiting. */
const statusOf = (said: unknown): NonNullable<Terminal["status"]> | null => {
  if (!isRaw(said)) return null;
  const app = text(said, "app");
  const kind = text(said, "kind");
  return {
    state: text(said, "state") ?? "",
    ...(app === undefined ? {} : { app }),
    ...(kind === undefined ? {} : { kind }),
  };
};

/** `raw` is the reply to `terminal.get` of `address`. */
export const shownTerminal = (address: string, raw: Raw): Terminal => {
  const state = text(raw, "state");
  if (state === undefined) throw badReply(`terminal.get: no state of ${address}`);
  return {
    address: text(raw, "address") ?? address,
    name: text(raw, "name") ?? null,
    parent: text(raw, "parent") ?? null,
    template: text(raw, "template") ?? null,
    state,
    status: statusOf(raw["status"]),
    status_ms: count(raw, "status_ms") ?? 0,
    turn: count(raw, "turn") ?? 0,
    cwd: text(raw, "cwd") ?? "",
    labels: labelsOf(raw),
    argv: [],
    cols: count(raw, "cols") ?? 0,
    rows: count(raw, "rows") ?? 0,
    created_ms: count(raw, "created_ms") ?? 0,
    screen: text(raw, "screen") ?? "",
  };
};
