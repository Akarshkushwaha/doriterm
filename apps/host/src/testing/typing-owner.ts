import { PendingJoins } from "../mesh/pending-joins.ts";

/**
 * An owner who types the digits of every device that asks, at once: for a suite that pairs several devices on one host in
 * its own process and is about something else. Returns the way to stop.
 */
export function typingOwner(): () => void {
  const { ask } = PendingJoins.prototype;
  PendingJoins.prototype.ask = function answered(this: PendingJoins, join, now) {
    const decision = ask.call(this, join, now);
    if (join.kind === "device") this.decide(join.nonce, true, join.code);
    return decision;
  };
  return () => {
    PendingJoins.prototype.ask = ask;
  };
}
