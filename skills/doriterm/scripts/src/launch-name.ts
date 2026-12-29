import { randomBytes } from "node:crypto";
import { text, type Raw } from "./json.ts";

/**
 * The params of a `terminal.run`, with a name when nothing else would show later that no person opened the terminal: hc
 * keeps no word of its opener, only its name and the terminal it was started from, and an agent that runs in no terminal
 * has none. Without either, no prompt in it can be accepted (openedByAgent in src/vendor/person-asked).
 */
export const namedLaunch = (params: Raw): Raw => {
  const from = text(params, "parent") ?? text(params, "caller");
  if (text(params, "name") !== undefined || (from !== undefined && params["no_parent"] !== true))
    return params;
  return { ...params, name: `spawned-${randomBytes(6).toString("hex")}` };
};
