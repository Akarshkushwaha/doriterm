import { admission, countSessions, type SessionCounts } from "./admission.ts";
import { rethrowAfter } from "./inbox.ts";
import { SessionLink, type SessionTransport } from "./session-link.ts";
import { SessionProgress } from "./session-progress.ts";
import type { UplinkOptions } from "./uplink-options.ts";
import type { UplinkFault } from "./uplink-wire.ts";
import { systemWakeClock } from "./wake-watch.ts";
import { CloseCode, encodeClose, MAX_PENDING_SESSIONS, type MuxFrame, MuxType } from "./wire/index.ts";

type SessionFrame = Exclude<
  MuxFrame,
  { type: typeof MuxType.Batch | typeof MuxType.Pass | typeof MuxType.PairSlot | typeof MuxType.PairSlotAck }
>;

/** What is wrong with the whole uplink: the relay broke the protocol, or (`silent`) no new session gets an answer. */
interface SessionFault extends UplinkFault {
  readonly silent: boolean;
}

/** The client sessions an uplink carries, by sessionId: who is let in, who makes room, and how each ends. */
export class UplinkSessions {
  readonly #options: Pick<UplinkOptions, "onSession" | "onRefused" | "onEvicted">;
  readonly #sessions = new Map<number, SessionLink>();
  readonly #progress: SessionProgress;

  constructor(options: UplinkOptions) {
    this.#options = options;
    this.#progress = new SessionProgress(options.wakeClock ?? systemWakeClock);
  }

  /** A new connection is up: its sessions have to show their own silence. */
  connected(): void {
    this.#progress.connected();
  }

  /** Active sessions by class, for host status. */
  counts(): SessionCounts {
    return countSessions(this.#active());
  }

  /** Handles one frame of a session; what it returns is wrong with the uplink, not with the session. */
  handle(frame: SessionFrame, send: SessionTransport["sendFrame"]): SessionFault | undefined {
    const session = this.#sessions.get(frame.sessionId);
    if (frame.type === MuxType.Data) {
      if (session === undefined) return undefined;
      if (!session.answered && frame.payload.byteLength > 0) this.#progress.requested(session);
      session.deliver(frame.payload);
      return undefined;
    }
    if (frame.type === MuxType.Credit) {
      if (session === undefined || session.credited(frame.bytes)) return undefined;
      const reason = `credit for unsent bytes on session ${frame.sessionId}`;
      return { code: CloseCode.RelayProtocolError, reason, silent: false };
    }
    if (frame.type === MuxType.Close) {
      if (session === undefined) return undefined;
      // Keep serving existing sessions: only with none left may the uplink be given up.
      const reason =
        frame.code === CloseCode.IdleTimeout && !session.answered && this.#active().length === 0
          ? this.#progress.stalled(session)
          : undefined;
      if (reason !== undefined) return { code: CloseCode.IdleTimeout, reason, silent: true };
      session.ended(frame.code);
      return undefined;
    }
    if (session !== undefined)
      return { code: CloseCode.ProtocolError, reason: `session ${frame.sessionId} is already open`, silent: false };
    this.#open(frame, send);
    return undefined;
  }

  /** Ends every session with the uplink's close `code`. */
  end(code: number): void {
    const sessions = [...this.#sessions.values()];
    this.#sessions.clear();
    const sessionCode = code === CloseCode.Normal ? CloseCode.GoingAway : code;
    rethrowAfter(sessions.map((session) => () => session.ended(sessionCode)));
  }

  #open(frame: Extract<MuxFrame, { type: typeof MuxType.Open }>, send: SessionTransport["sendFrame"]): void {
    if (this.#sessions.size - this.#active().length >= MAX_PENDING_SESSIONS) {
      send(encodeClose(frame.sessionId, CloseCode.RateLimited));
      return this.#options.onRefused?.({ sessionId: frame.sessionId, reason: "pending_cap" });
    }
    const link = new SessionLink(
      frame.sessionId,
      frame.pairSlot,
      {
        sendFrame: send,
        release: (sessionId) => this.#sessions.delete(sessionId),
        answer: (sessionId, sessionClass) => {
          const verdict = admission(sessionClass, this.#active());
          if (verdict.kind === "evict") this.#evict(verdict.session);
          if (verdict.kind !== "refuse") {
            this.#progress.answered();
            return true;
          }
          this.#options.onRefused?.({ sessionId, reason: "active_cap" });
          return false;
        },
      },
      frame.restore,
    );
    this.#sessions.set(frame.sessionId, link);
    return this.#options.onSession(link);
  }

  /** Sessions the host has sent DATA on, oldest first; the rest are pending (contract "Session admission"). */
  #active(): SessionLink[] {
    return [...this.#sessions.values()].filter((session) => session.answered);
  }

  /** Its CLOSE goes out before the device's first DATA, so the relay has freed the slot when that DATA arrives. */
  #evict(session: SessionLink): void {
    session.close(CloseCode.RateLimited, "the host made room for a device");
    this.#options.onEvicted?.(session.sessionId);
  }
}
