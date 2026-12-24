import type { HcConnection } from "@doriface/client";

/** How long after a person acted the line may stay quiet before it is asked. An echo or an answer comes well within it. */
export const QUIET_AFTER_ACT_MS = 2_000;
/** The least time between two questions: a program that hides what is typed answers nothing on a healthy line. */
export const ASK_AGAIN_MS = 10_000;

interface Quiet {
  readonly connection: HcConnection;
  /** The first and the last thing done that nothing was heard after, as far as known when the timer last ran. */
  since: number;
  last: number;
}

/**
 * Finds a line that went silent while the browser still reports a network (a laptop leaving its Wi-Fi) when a person
 * notices it: they typed or asked for a terminal, and nothing at all came back. The feed's heartbeat finds it too, after
 * 45 s. At rest no timer runs and nothing is sent.
 */
export class ActedCheck {
  #quiet: Quiet | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #askedAt = Number.NEGATIVE_INFINITY;
  readonly #ask: (connection: HcConnection) => void;
  readonly #now: () => number;

  /** `now` is the clock `HcConnection.heardAt` is read from. */
  constructor(ask: (connection: HcConnection) => void, now: () => number) {
    this.#ask = ask;
    this.#now = now;
  }

  /** A person typed into `connection` or asked it for something. */
  acted(connection: HcConnection): void {
    const now = this.#now();
    if (this.#quiet?.connection === connection) {
      this.#quiet.last = now;
      return;
    }
    this.stop();
    this.#quiet = { connection, since: now, last: now };
    this.#timer = setTimeout(() => this.#due(), QUIET_AFTER_ACT_MS);
  }

  stop(): void {
    clearTimeout(this.#timer);
    this.#quiet = null;
  }

  #due(): void {
    const quiet = this.#quiet;
    if (quiet === null) return;
    const heardAt = quiet.connection.heardAt;
    if (quiet.connection.closed || heardAt > quiet.last) return this.stop();
    // Heard since the first: only what was done after that still waits.
    if (heardAt > quiet.since) quiet.since = quiet.last;
    const now = this.#now();
    const left = Math.max(quiet.since + QUIET_AFTER_ACT_MS, this.#askedAt + ASK_AGAIN_MS) - now;
    if (left > 0) {
      this.#timer = setTimeout(() => this.#due(), left);
      return;
    }
    this.stop();
    this.#askedAt = now;
    this.#ask(quiet.connection);
  }
}
