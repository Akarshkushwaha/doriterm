import { connect } from "node:net";
import { join } from "node:path";
import type { PairOffer } from "../shared/bridge.ts";
import { pairOfferAnswer } from "./pair-offer.ts";

const ANSWER_TIMEOUT_MS = 10_000;
const MAX_ANSWER_BYTES = 64 * 1024;

/**
 * Asks the doriface-host already running on `stateDir` (a service the install line set up, #2805) to open one device
 * offer over its control socket (`host.sock`, in the 0700 state dir): one JSON request line, one JSON answer line. It is
 * the offer the app's own `/v1/pair` gives, so the app pairs with that host as a device (LEAD ruling C) and never holds
 * its client token. Undefined when no host answers there or its answer is not a pending offer.
 */
export function runningHostOffer(stateDir: string): Promise<PairOffer | undefined> {
  return new Promise((resolve) => {
    const socket = connect(join(stateDir, "host.sock"));
    let text = "";
    let settled = false;
    const done = (offer: PairOffer | undefined): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(offer);
    };
    const timer = setTimeout(() => done(undefined), ANSWER_TIMEOUT_MS);
    socket.setEncoding("utf8");
    socket.once("connect", () => socket.write(`${JSON.stringify({ op: "pair-offer" })}\n`));
    socket.on("data", (chunk: string) => {
      text += chunk;
      if (text.length > MAX_ANSWER_BYTES) return done(undefined);
      const end = text.indexOf("\n");
      if (end !== -1) done(offerOf(text.slice(0, end)));
    });
    socket.once("error", () => done(undefined));
    socket.once("close", () => done(offerOf(text)));
  });
}

function offerOf(line: string): PairOffer | undefined {
  let reply: unknown;
  try {
    reply = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (typeof reply !== "object" || reply === null || Reflect.get(reply, "ok") !== true) return undefined;
  const answer = pairOfferAnswer(Reflect.get(reply, "result"));
  return answer?.state === "pending" ? answer.offer : undefined;
}
