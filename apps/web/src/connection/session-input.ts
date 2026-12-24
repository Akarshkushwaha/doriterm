import type { HcConnection } from "@doriface/client";

/** A typed key reaches the terminal within this of the keystroke, or the person is told that it was not sent (#5286). */
export const KEY_LATE_MS = 10_000;
/** More inputs than can be on their way: a session keeps 1 MiB of records, and one is never smaller than 50 bytes. */
const KEPT = 20_000;

/** One input written into a session: the records it went out in, when its key was pressed, and whom to tell. */
interface Written {
  readonly first: number;
  readonly last: number;
  /** `Date.now()` at the keystroke, or null for a paste, which may arrive late. */
  readonly typedAt: number | null;
  readonly notSent: () => void;
}

/**
 * What the person typed into one session, by the records it went out in; never the text. A key written into a line that
 * had gone silent is sent again when the session is carried on, however old it is by then (#5286). The host says first
 * which records it has, so what it lacks is known exactly: with a key among them that is too old, the session ends there,
 * and every input from it on is told as not sent.
 */
export class SessionInput {
  readonly #sent: () => number;
  #written: Written[] = [];
  #settled = false;

  /** `sent`: how many records the session has sent. */
  constructor(sent: () => number) {
    this.#sent = sent;
  }

  /** Whether the session ended knowing what the host got: everybody concerned has been told. */
  get settled(): boolean {
    return this.#settled;
  }

  /** Runs `write`, and notes the records it sent as input typed at `typedAt`. */
  write(write: () => boolean, typedAt: number | null, notSent: () => void): boolean {
    const first = this.#sent();
    const written = write();
    if (this.#sent() > first) this.#written.push({ first, last: this.#sent() - 1, typedAt, notSent });
    if (this.#written.length > KEPT) this.#written.shift();
    return written;
  }

  /** ResumeOptions.endsAt: the first record from `received` on that holds a key pressed too long ago. */
  readonly endsAt = (received: number): number | null => {
    this.#written = this.#written.filter(({ last }) => last >= received);
    const now = Date.now();
    const late = this.#written.findIndex(({ typedAt }) => typedAt !== null && now - typedAt >= KEY_LATE_MS);
    const behind = late === -1 ? [] : this.#written.slice(late);
    const [first] = behind;
    // A key behind a paste that has not arrived goes with it as before (#5183 is to end that).
    if (first === undefined || this.#written.slice(0, late).some(({ typedAt }) => typedAt === null)) return null;
    this.#settled = true;
    this.#written = [];
    for (const notSent of new Set(behind.map((each) => each.notSent))) notSent();
    return first.first;
  };
}

/** The input written into each connection that has a session to carry on. */
export const sessionInput = new WeakMap<HcConnection, SessionInput>();
