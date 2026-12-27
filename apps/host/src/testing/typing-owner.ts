import { PendingJoins } from "../mesh/pending-joins.ts";

const { ask } = PendingJoins.prototype;
let owners = 0;

/**
 * An owner who types the digits of every device that asks a host of this process, at once: for a suite that pairs several
 * devices on one host and is about something else. Returns the way to stop.
 */
export function typingOwner(): () => void {
  owners += 1;
  PendingJoins.prototype.ask = function answered(this: PendingJoins, join, now) {
    const decision = ask.call(this, join, now);
    if (join.kind === "device") this.decide(join.nonce, true, join.code);
    return decision;
  };
  let here = true;
  return () => {
    if (here) owners -= 1;
    here = false;
    if (owners === 0) PendingJoins.prototype.ask = ask;
  };
}
