import { randomBytes } from "node:crypto";
import { text, type Raw } from "./json.ts";

const made = (what: "spawned" | "restored"): string => `${what}-${randomBytes(6).toString("hex")}`;

/**
 * The params of a `terminal.run`, with a name when nothing else would show later that no person opened the terminal: hc
 * keeps no word of its opener, only its name and the terminal it was started from, and an agent that runs in no terminal
 * has none. Without either, no prompt in it can be accepted (openedByAgent in src/vendor/person-asked).
 */
export const namedLaunch = (params: Raw): Raw => {
  const from = text(params, "parent") ?? text(params, "caller");
  if (text(params, "name") !== undefined || (from !== undefined && params["no_parent"] !== true))
    return params;
  return { ...params, name: made("spawned") };
};

/**
 * The name of a terminal that goes on for a stopped one no agent opened: the core shows only who restored it, and this
 * name says that it is not the restorer's. An agent's own needs none.
 */
export const restoredName = (wasAgents: boolean): string | undefined =>
  wasAgents ? undefined : made("restored");
