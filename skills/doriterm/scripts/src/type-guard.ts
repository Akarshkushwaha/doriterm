// Nothing is typed into a terminal while a person is asked there: a permission question, a plan, a
// sign-in, or anything that cannot be told from one. The app's own readers judge the screen
// (src/vendor/person-asked), whatever the program says of itself.
import { terminalAsksPerson } from "./vendor/person-asked/index.ts";
import { DoritermError, type Kind } from "./errors.ts";
import { compact, rawOf, text } from "./json.ts";
import type { Rpc } from "./rpc.ts";

const TYPES = new Set(["terminal.send", "terminal.keys"]);

const forAPerson = (what: string): DoritermError =>
  new DoritermError(
    "person_only",
    `${what} waits for a person; nothing was sent`,
    "a person answers it in the app or its terminal; do not try it with exec, run, a script or hc",
  );

// A look that ends in one of these leaves open what the core did; for the call that types it is certain: nothing.
const OPEN_ENDED: readonly Kind[] = ["outcome_unknown", "timeout", "bug", "failed"];

const unread = (terminal: string, error: unknown): unknown =>
  error instanceof DoritermError && OPEN_ENDED.includes(error.kind)
    ? new DoritermError(
        "screen_unread",
        `${terminal} could not be looked at first (${error.message}); nothing was typed`,
        "call it again: nothing is typed into a terminal that cannot be looked at",
      )
    : error;

/**
 * Looks at the terminal as the core shows it now, and throws when a person is asked there or when it cannot be looked at.
 * Whoever types into a terminal without the rpc below calls this first.
 */
export const refuseForPerson = async (
  rpc: Rpc,
  address: string,
  signal?: AbortSignal,
): Promise<void> => {
  const core = {
    terminal: (terminal: string) => rpc("terminal.get", { terminal }, signal),
    screen: async (terminal: string, lines = 0) => {
      const shown = text(
        rawOf(await rpc("terminal.read", compact({ terminal, lines }), signal)),
        "text",
      );
      if (shown === undefined)
        throw new DoritermError(
          "bad_reply",
          `hc terminal.read: no screen of ${terminal}`,
          "nothing was typed",
        );
      return shown;
    },
  };
  const asked: unknown = await terminalAsksPerson(core, address).catch((error: unknown) => {
    throw unread(address, error);
  });
  if (asked !== false) throw forAPerson(address);
};

/**
 * The rpc behind every connection: each call that types looks at the terminal first, and one that
 * cannot be looked at gets nothing. Interrupt always goes through: it only declines.
 */
export const lookBeforeTyping =
  (rpc: Rpc): Rpc =>
  async (method, params = {}, signal) => {
    const address = TYPES.has(method) ? text(params, "terminal") : undefined;
    if (address !== undefined) await refuseForPerson(rpc, address, signal);
    return rpc(method, params, signal);
  };
