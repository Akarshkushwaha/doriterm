import { type HcConnection, HcTimeoutError } from "@doriface/client";
import { type UnprovenLinks, unprovenLinks, WakeProbeUnansweredError } from "./wake.ts";

/** The longest a wake's check waits, and the whole wait when the link has no round-trip sample yet (#653). */
export const WAKE_PROBE_MAX_MS = 10_000;
/** The shortest: a slow but live relay link is not dropped into a reconnect for answering in two round trips. */
export const WAKE_PROBE_MIN_MS = 1_500;

/**
 * How long a wake gives an open link to answer one call before it is treated as gone (#1370): four smoothed round trips
 * and 500 ms, as a retransmission timeout is sized, kept within {@link WAKE_PROBE_MIN_MS}..{@link WAKE_PROBE_MAX_MS}.
 */
export function wakeProbeMs(srtt: number | undefined): number {
  if (srtt === undefined || !Number.isFinite(srtt)) return WAKE_PROBE_MAX_MS;
  return Math.min(WAKE_PROBE_MAX_MS, Math.max(WAKE_PROBE_MIN_MS, 4 * srtt + 500));
}

/** The smallest question the core answers at once: no terminal makes its answer longer. */
const QUESTION = "server.status";

/** A connection's smoothed round trip in ms, or undefined before its first sample. */
export type SrttOf = (connection: HcConnection) => number | undefined;

/**
 * The connection's own round-trip estimate (design D7). A link with no answered call yet has no sample and waits
 * {@link WAKE_PROBE_MAX_MS}; one with samples is dropped within a few round trips, so a phone that woke on a socket the
 * relay already closed resumes in about 1.5 s instead of holding typed input for 10 s (#2853).
 */
export const measuredSrtt: SrttOf = (connection) => connection.rtt?.srtt;

/** How a store sizes a wake's check and where it lists the link meanwhile; both are the app's own unless a test passes others. */
export interface WakeProbing {
  readonly srttOf?: SrttOf | undefined;
  readonly links?: UnprovenLinks | undefined;
}

/**
 * A check on an open link, after a wake (#653) or when nothing answers what a person did (acted-check.ts): one call the
 * core answers at once. An answer of any kind, an error included, proves the link; {@link wakeProbeMs} of its round trip
 * without a sign of life goes to `unanswered`, which drops the link. A sign of life (`HcConnection.heardAt`) starts that
 * wait again: behind an upload the question is late, not lost, and dropping the link would lose the upload. While one is
 * out the wait is {@link WAKE_PROBE_MAX_MS}: signs of life are as far apart as the uplink is slow.
 * `unanswered` says whether the session carries on over a new socket; its resume then settles the link.
 * Until the check settles the link is listed as unproven, so typed input waits instead of going into it (#1370).
 */
export class WakeProbe {
  /** The link a check is out on, so several page events cost one call. */
  #probing: HcConnection | null = null;
  readonly #srttOf: SrttOf;
  readonly #links: UnprovenLinks;

  constructor(probing: WakeProbing = {}) {
    this.#srttOf = probing.srttOf ?? measuredSrtt;
    this.#links = probing.links ?? unprovenLinks;
  }

  ask(
    connection: HcConnection,
    proving: (on: boolean) => void,
    unanswered: (reason: WakeProbeUnansweredError) => boolean,
  ): void {
    if (this.#probing === connection) return;
    this.#probing = connection;
    this.#links.start(connection);
    proving(true);
    const limit = new AbortController();
    const waitMs = (): number => (connection.uploading ? WAKE_PROBE_MAX_MS : wakeProbeMs(this.#srttOf(connection)));
    let heardAt = connection.heardAt;
    const check = (): void => {
      if (connection.heardAt === heardAt) return limit.abort(new HcTimeoutError(QUESTION, waitMs()));
      heardAt = connection.heardAt;
      timer = setTimeout(check, waitMs());
    };
    let timer = setTimeout(check, waitMs());
    let carried = false;
    void connection
      .call(QUESTION, {}, { timeoutMs: Infinity, signal: limit.signal })
      .finally(() => clearTimeout(timer))
      .then(
        () => true,
        (error: unknown) => {
          // A stop, or a newer connection, ended this check's claim on the link while it waited.
          if (error instanceof HcTimeoutError && this.#probing === connection)
            carried = unanswered(new WakeProbeUnansweredError(error.method, error.timeoutMs));
          return !(error instanceof HcTimeoutError) && !connection.closed;
        },
      )
      .then((proven) => {
        if (this.#probing === connection) this.#probing = null;
        proving(false);
        // Keys typed before the question went into the session and arrive with it. Those that waited go after them, however
        // long that takes: settled as lost here, they would expire, and a command would arrive cut in two.
        if (!carried) this.#links.settle(connection, proven);
        return proven;
      });
  }

  /** Ends the check's claim on its link: the store is closing it, so what waited goes to the next stream. */
  stop(): void {
    const probing = this.#probing;
    this.#probing = null;
    if (probing !== null) this.#links.settle(probing, false);
  }
}
