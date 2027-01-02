import { AckCounter } from "./flow-control.ts";
import { FrameBatcher } from "./frame-batcher.ts";
import type { SessionTransport } from "./session-link.ts";
import { isOpen } from "./socket.ts";
import { CloseCode, decodeBatch, decodeMux, MuxError, type MuxFrame, MuxType } from "./wire/index.ts";

/** Why an uplink has to close. */
export interface UplinkFault {
  readonly code: number;
  readonly reason: string;
}

/** One socket's way out for mux frames, and its acks for what came in. */
export class UplinkWire {
  readonly ws: WebSocket;
  readonly #acks = new AckCounter();
  readonly #batcher: FrameBatcher | undefined;

  /** `batch`: frames leave in BATCH messages (contract v1.13), those sent within `windowMs` together. */
  constructor(ws: WebSocket, batch: boolean, windowMs: number | undefined) {
    this.ws = ws;
    this.#batcher = batch
      ? new FrameBatcher((message) => {
          if (!isOpen(ws)) return false;
          ws.send(message);
          return true;
        }, windowMs)
      : undefined;
  }

  arrived(bytes: number): void {
    const ack = this.#acks.ackFor(bytes);
    if (ack !== undefined && isOpen(this.ws)) this.ws.send(ack);
  }

  /** The socket took the frame ("sent"), a batch holds it ("held"), or it can no longer be carried ("refused"). */
  readonly send: SessionTransport["sendFrame"] = (frame, settled) => {
    if (!isOpen(this.ws)) return "refused";
    if (this.#batcher === undefined) {
      this.ws.send(frame);
      return "sent";
    }
    this.#batcher.push(frame, (fate) => settled?.(fate === "sent"));
    return "held";
  };

  /** Sends what a batch still holds. */
  flush(): void {
    this.#batcher?.flush();
  }

  /** The socket is gone: what a batch still holds goes nowhere. */
  drop(): void {
    this.#batcher?.drop();
  }
}

/** The mux frames of one relay message, a BATCH's together; none of them when one is malformed. */
export function framesOf(bytes: Uint8Array, batch: boolean): readonly MuxFrame[] | UplinkFault {
  try {
    const frame = decodeMux(bytes);
    if (frame.type !== MuxType.Batch) return [frame];
    if (!batch) return { code: CloseCode.RelayProtocolError, reason: "BATCH on an uplink that did not dial ?batch=1" };
    return decodeBatch(frame.payload).map((inner) => decodeMux(inner));
  } catch (error) {
    if (error instanceof MuxError) return { code: CloseCode.ProtocolError, reason: error.message };
    throw error;
  }
}
