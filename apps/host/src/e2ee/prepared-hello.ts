import type { SecureLink } from "@doriface/crypto";
import type { KillableLink } from "../mesh/hc-machines.ts";
import type { Link } from "../link.ts";
import { joined } from "../rpc-lines.ts";

const LF = 0x0a;
const NONE = new Uint8Array(0);
const decoder = new TextDecoder();

const same = (a: Uint8Array, b: Uint8Array): boolean =>
  a.byteLength === b.byteLength && a.every((byte, index) => byte === b[index]);

/** Whether hc's line answers the hello: a refusal is for the client that asked. */
function answersHello(line: Uint8Array): boolean {
  try {
    return typeof JSON.parse(decoder.decode(line))?.result === "object";
  } catch {
    return false;
  }
}

/**
 * hc's answer to the hello every client sends first, kept so that it can go out right behind Noise message 2, before the
 * client has proved that it holds the session's keys (#1271). A recorded message 1 reaches that point too, so no request
 * of a client may reach the core there: the host asks for itself. The answer is the same for every client of one core.
 *
 * It is read from a connection the host keeps to its core anyway, and goes with that connection: a core that restarted
 * or was updated names other features. It can still be out of date for a moment, so the session's own answer is compared
 * with it ({@link comparedHello}) before anything the client sends goes on.
 */
export class PreparedHello {
  #line: Uint8Array | undefined;
  readonly #sent = new WeakMap<SecureLink, Uint8Array>();

  /** Reads the answer from this connection, whose first request is that hello; it is good while this is open. */
  watch(link: KillableLink): KillableLink {
    let held: Uint8Array | undefined = NONE;
    let line: Uint8Array | undefined;
    link.onData((bytes) => {
      if (held === undefined) return;
      held = joined(held, bytes);
      const end = held.indexOf(LF);
      if (end === -1) return;
      line = held.slice(0, end + 1);
      held = undefined;
      if (answersHello(line)) this.#line = line;
    });
    link.onClose(() => {
      held = undefined;
      if (this.#line === line) this.#line = undefined;
    });
    return link;
  }

  /** Sends the answer to `session`, which has not confirmed its keys, if there is one; without it the hello waits. */
  answer(session: SecureLink): void {
    const line = this.#line;
    if (line === undefined) return;
    try {
      session.send(line);
    } catch {
      // The session is gone, and so is whoever waited for this.
      return;
    }
    this.#sent.set(session, line);
  }

  /** What {@link answer} sent to this session, once, as the session is admitted. */
  taken(session: SecureLink): Uint8Array | undefined {
    const line = this.#sent.get(session);
    this.#sent.delete(session);
    return line;
  }

  /** The core answered otherwise: `line` goes to nobody any more. */
  wrong(line: Uint8Array): void {
    if (this.#line === line) this.#line = undefined;
  }
}

/**
 * The admitted link of a client that was sent `line` for its hello already. The hello goes to the core, and what the
 * client sent behind it waits until the core has answered: the same, and the client does not see that answer again; or
 * another one, and `stale` ends the session before the core has had anything else of it.
 */
export function comparedHello(link: Link, line: Uint8Array, stale: () => void): Link {
  const judged = Promise.withResolvers<void>();
  let state: "hello" | "waiting" | "good" | "over" = "hello";
  let answer: Uint8Array = NONE;
  link.onClose(() => {
    if (state !== "good") state = "over";
    judged.resolve();
  });
  return {
    async send(bytes) {
      if (state === "good") return link.send(bytes);
      if (state === "over") return undefined;
      answer = joined(answer, bytes);
      const end = answer.indexOf(LF);
      if (end === -1) return undefined;
      const good = same(answer.subarray(0, end + 1), line);
      state = good ? "good" : "over";
      if (!good) stale();
      judged.resolve();
      const rest = answer.subarray(end + 1);
      return good && rest.byteLength > 0 ? link.send(rest) : undefined;
    },
    onData: (handler) =>
      link.onData(async (bytes) => {
        let rest = bytes;
        if (state === "hello") {
          state = "waiting";
          const end = bytes.indexOf(LF) + 1;
          await handler(bytes.subarray(0, end));
          rest = bytes.subarray(end);
          if (rest.byteLength === 0) return undefined;
        }
        await judged.promise;
        return state === "good" ? handler(rest) : undefined;
      }),
    onClose: (handler) => link.onClose(handler),
    close: () => link.close(),
  };
}
