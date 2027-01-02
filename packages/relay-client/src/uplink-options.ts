import type { RelayProofs } from "./pass-book.ts";
import type { SessionLink } from "./session-link.ts";
import type { HostSigner } from "./signer.ts";
import type { CreateSocket } from "./socket.ts";
import type { WakeClock } from "./wake-watch.ts";
import type { TrafficClass } from "./wire/index.ts";

export type UplinkState =
  | { readonly state: "connecting"; readonly attempt: number }
  /** The challenge answer is sent; the relay closes with 4403 if it is wrong. */
  | { readonly state: "answered" }
  /** The uplink closed and redials; `reason` is the close frame's text, empty when the socket died without one. */
  | { readonly state: "waiting"; readonly code: number; readonly reason: string; readonly retryInMs: number }
  /** The uplink stopped for good; `reason` is the final close frame's text, or the host's own for `stop()`. */
  | { readonly state: "stopped"; readonly code: number; readonly reason: string };

/**
 * A session the uplink refused with CLOSE 4429 because a contract cap was full: an OPEN while 8 sessions wait for the
 * host's first DATA (`pending_cap`), or a first DATA while 32 sessions are active (`active_cap`). The host enforces the
 * caps so that a relay that ignores them cannot make it allocate sessions without bound.
 */
export interface SessionRefusal {
  readonly sessionId: number;
  readonly reason: "pending_cap" | "active_cap";
}

export interface UplinkOptions {
  /** e.g. `https://relay-doriface.omo.dev`. */
  readonly relayUrl: string;
  readonly signer: HostSigner;
  /** Called for every client session the relay opens; the link ends when the client leaves or the uplink drops. */
  readonly onSession: (session: SessionLink) => void;
  readonly onState?: (state: UplinkState) => void;
  /** Called for every session refused over the session caps; the refused session allocates nothing. */
  readonly onRefused?: (refusal: SessionRefusal) => void;
  /** Called for an active mesh line closed with 4429 to admit a device at the active cap (#3488). */
  readonly onEvicted?: (sessionId: number) => void;
  /**
   * The relay refused this connection's signed PAIR_SLOT, so a slot went unsigned for that request (#22): told at most
   * once per connection. Clients of contract v1.9 refuse an unsigned slot, so this names an outdated relay.
   */
  readonly onUnsignedPairSlot?: (slot: string) => void;
  readonly createSocket?: CreateSocket;
  readonly random?: () => number;
  readonly pingIntervalMs?: number;
  /** How long the socket has to open, as a client's has (#4770); default {@link RELAY_CONNECT_TIMEOUT_MS}. */
  readonly openMs?: number;
  /** How long the uplink may hear nothing, not even a `pong`, before it counts as lost; default UPLINK_SILENCE_MS (uplink.ts). */
  readonly silenceMs?: number;
  /** The clocks the uplink's wake watch reads (#3485); tests pass fake time. */
  readonly wakeClock?: WakeClock;
  /** Ask the relay for session credit (contract v1.4); default true. */
  readonly credit?: boolean;
  /** The host's relay passes (contract v1.6): with them the uplink asks for passes and presents proofs. */
  readonly proofs?: RelayProofs | undefined;
  /** Optional traffic bucket (`?traffic=test` or `?traffic=internal`); omitted for normal end-user uplinks. */
  readonly traffic?: TrafficClass | undefined;
  /**
   * Batch mux frames both ways (contract v1.13, `?batch=1`); default false, since a relay older than v1.13 ignores the
   * query and refuses the BATCH frames the host would send. Frames sent within one `batchWindowMs` leave as one message; 0 (the default) batches the
   * frames of one task.
   */
  readonly batch?: boolean;
  readonly batchWindowMs?: number;
}
