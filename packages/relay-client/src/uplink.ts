import type { SessionCounts } from "./admission.ts";
import { redialDelay } from "./backoff.ts";
import { RELAY_CONNECT_TIMEOUT_MS } from "./connector.ts";
import { keepAlive, watchLiveness } from "./flow-control.ts";
import { LinkClosedError } from "./link.ts";
import { PairSlotMalformedError, type PairSlotResult, PairSlotRequests } from "./pair-requests.ts";
import { UplinkPasses } from "./uplink-passes.ts";
import { closeSocket, defaultCreateSocket, isConnecting, isOpen, relaySocketUrl } from "./socket.ts";
import {
  authMessage,
  BATCH_QUERY,
  CHALLENGE_BYTES,
  CloseCode,
  CREDIT_QUERY,
  encodeAuthAnswer,
  encodePairSlotClear,
  encodePairSlotRequest,
  type MuxFrame,
  pairSlotStatement,
  hostIdOf,
  MuxType,
  PING_INTERVAL_MS,
  PONG,
  relayOriginOf,
  TRAFFIC_QUERY,
} from "./wire/index.ts";
import type { UplinkOptions } from "./uplink-options.ts";
import { UplinkSessions } from "./uplink-sessions.ts";
import { framesOf, UplinkWire } from "./uplink-wire.ts";

/**
 * Reconnecting cannot fix these: another uplink for this host took over. A 4403 is not one of them: the relay sends it
 * for an answer that came too late as well as for a wrong key, and this host's key never changes while it runs, so a
 * redial with backoff answers a fresh challenge instead of leaving the host off the relay until a restart (#2669).
 */
const FINAL_CODES: ReadonlySet<number> = new Set([CloseCode.UplinkReplaced]);
/** How long a pair-slot request waits for the relay's reply; a host's stop waits this long to release its slot. */
export const PAIR_SLOT_REPLY_TIMEOUT_MS = 10_000;
/** An uplink that stayed up this long after answering redials within one backoff floor, then backs off from the bottom. */
const STABLE_MS = 30_000;
/**
 * Two missed `pong`s and some slack: the relay answers every 30 s `ping` at once, and reaps an uplink it has not heard
 * from for 90 s, so a host that hears nothing for 75 s redials before the relay's reap has been in effect for long (#2378).
 */
export const UPLINK_SILENCE_MS = 75_000;

/** The host's one connection to the relay, carrying every client session multiplexed by sessionId. */
export class Uplink {
  readonly hostId: string;
  /** Resolves with the close code once the uplink stops for good: `stop()` or 4409. */
  readonly stopped: Promise<number>;
  readonly #options: UplinkOptions;
  readonly #url: string;
  readonly #relayOrigin: string;
  readonly #sessions: UplinkSessions;
  readonly #stop = Promise.withResolvers<number>();
  readonly #pairSlots = new PairSlotRequests();
  readonly #passes: UplinkPasses | undefined;
  #socket: WebSocket | undefined;
  #wire: UplinkWire | undefined;
  #stopPings: (() => void) | undefined;
  #stopDeadline: (() => void) | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #attempt = 0;
  /** The backoff step for the next failure; a stable uplink's quick redial does not use one up. */
  #step = 0;
  #answeredAt: number | undefined;
  #pairSlot: string | undefined;
  /** Whether this connection already told onUnsignedPairSlot. */
  #toldUnsigned = false;
  #pairSlotQueue: Promise<void> = Promise.resolve();
  #done = false;

  private constructor(hostId: string, options: UplinkOptions) {
    this.hostId = hostId;
    this.#options = options;
    const params = new URLSearchParams();
    if (options.credit !== false) params.set(...CREDIT_QUERY);
    if (options.batch === true) params.set(...BATCH_QUERY);
    if (options.traffic !== undefined) params.set(TRAFFIC_QUERY, options.traffic);
    const query = params.size === 0 ? "" : `?${params.toString()}`;
    this.#url = relaySocketUrl(options.relayUrl, `/v1/host/${hostId}${query}`);
    this.#relayOrigin = relayOriginOf(this.#url);
    this.stopped = this.#stop.promise;
    this.#sessions = new UplinkSessions(options);
    const { proofs } = options;
    this.#passes =
      proofs === undefined
        ? undefined
        : new UplinkPasses(proofs, this.#relayOrigin, hostId, options.random ?? Math.random);
  }

  static async start(options: UplinkOptions): Promise<Uplink> {
    const uplink = new Uplink(await hostIdOf(options.signer.publicKey), options);
    uplink.#connect();
    return uplink;
  }

  /**
   * Registers a pairing slot (the typed code's first 3 characters) so a client with only the code can find this
   * host. "taken" means another host holds the slot: draw a new code. Rejects if the uplink is not connected.
   */
  registerPairSlot(slot: string, noiseStaticPub: Uint8Array, expiresAt: number): Promise<PairSlotResult> {
    return this.#onePairSlotRequest(async () => {
      const outcome = await this.#signedPairSlotRequest(slot, noiseStaticPub, expiresAt);
      if (outcome === "registered") this.#pairSlot = slot;
      return outcome;
    });
  }

  /**
   * Every registration is sent in the signed form of contract v1.9 first: the host's signature over its slot, Noise key
   * and the offer's expiry (#22). A relay older than v1.9 acks it Malformed; then this request alone is sent unsigned,
   * so the next registration tries the signed form again and a relay updated meanwhile gets it.
   */
  async #signedPairSlotRequest(slot: string, noiseStaticPub: Uint8Array, expiresAt: number): Promise<PairSlotResult> {
    const signature = await this.#options.signer.sign(pairSlotStatement(slot, noiseStaticPub, expiresAt));
    try {
      return await this.#pairSlotRequest(slot, encodePairSlotRequest(slot, noiseStaticPub, { expiresAt, signature }));
    } catch (error) {
      if (!(error instanceof PairSlotMalformedError)) throw error;
      if (!this.#toldUnsigned) {
        this.#toldUnsigned = true;
        this.#options.onUnsignedPairSlot?.(slot);
      }
      return this.#pairSlotRequest(slot, encodePairSlotRequest(slot, noiseStaticPub));
    }
  }

  /**
   * Releases the host's registered slot (an empty PAIR_SLOT), e.g. once pairing succeeded or expired. The relay keeps
   * the slot per host, so this works across reconnects; a new process passes `slot` from its own pairing state.
   */
  clearPairSlot(slot: string | undefined = this.#pairSlot): Promise<void> {
    return this.#onePairSlotRequest(async () => {
      if (slot === undefined) return;
      await this.#pairSlotRequest(slot, encodePairSlotClear());
      this.#pairSlot = undefined;
    });
  }

  /** Runs PAIR_SLOT operations one at a time, so each reply answers the request that is actually waiting. */
  #onePairSlotRequest<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.#pairSlotQueue.then(operation);
    this.#pairSlotQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  #pairSlotRequest(slot: string, frame: Uint8Array<ArrayBuffer>): Promise<PairSlotResult> {
    const ws = this.#connected();
    const reply = this.#pairSlots.wait(slot, PAIR_SLOT_REPLY_TIMEOUT_MS);
    ws.send(frame);
    return reply;
  }

  #connected(): WebSocket {
    const ws = this.#socket;
    if (ws === undefined || !isOpen(ws) || this.#answeredAt === undefined) {
      throw new LinkClosedError("the uplink is not connected");
    }
    return ws;
  }

  /** Closes the uplink and every session on it, and stops reconnecting. */
  stop(): void {
    this.#finish(CloseCode.Normal, "host stopping");
  }

  #connect(): void {
    this.#timer = undefined;
    this.#answeredAt = undefined;
    this.#sessions.connected();
    this.#options.onState?.({ state: "connecting", attempt: this.#attempt });
    const url = this.#passes?.attemptUrl(this.#url) ?? this.#url;
    const ws = (this.#options.createSocket ?? defaultCreateSocket)(url);
    ws.binaryType = "arraybuffer";
    this.#socket = ws;
    this.#passes?.attempting(ws);
    let challenged = false;
    const wire = new UplinkWire(ws, this.#options.batch === true, this.#options.batchWindowMs);
    this.#wire = wire;
    this.#stopPings = keepAlive(ws, this.#options.pingIntervalMs ?? PING_INTERVAL_MS);
    const { openMs = RELAY_CONNECT_TIMEOUT_MS, silenceMs = UPLINK_SILENCE_MS } = this.#options;
    // A half-open socket never fires close: the uplink drops it and redials as if the relay had closed it (#2378), within
    // seconds of waking when the machine slept (#3485).
    this.#stopDeadline = watchLiveness(ws, { openMs, silenceMs }, this.#options.wakeClock, (reason) => {
      this.#stopPings?.();
      closeSocket(ws, CloseCode.IdleTimeout, "no answer from the relay");
      this.#lost(ws, CloseCode.IdleTimeout, reason);
    });
    ws.addEventListener("message", (event: MessageEvent<unknown>) => {
      if (event.data === PONG) return;
      if (!(event.data instanceof ArrayBuffer))
        return closeSocket(ws, CloseCode.UnsupportedData, "binary messages only");
      const bytes = new Uint8Array(event.data);
      if (challenged) return this.#message(wire, bytes);
      wire.arrived(bytes.byteLength);
      challenged = true;
      this.#passes?.challenged();
      this.#answer(ws, bytes).catch(() => closeSocket(ws, CloseCode.InternalError, "signing failed"));
    });
    ws.addEventListener("close", (event: CloseEvent) => this.#lost(ws, event.code, event.reason));
  }

  async #answer(ws: WebSocket, challenge: Uint8Array): Promise<void> {
    if (challenge.byteLength !== CHALLENGE_BYTES) return closeSocket(ws, CloseCode.ProtocolError, "bad challenge");
    const { signer } = this.#options;
    const signature = await signer.sign(authMessage(this.#relayOrigin, this.hostId, challenge));
    if (!isOpen(ws)) return;
    ws.send(encodeAuthAnswer(signer.publicKey, signature));
    this.#answeredAt = Date.now();
    this.#toldUnsigned = false;
    this.#options.onState?.({ state: "answered" });
  }

  /**
   * Handles one relay message; every message is acked on arrival, a BATCH as a whole, and each session bounds its own
   * backlog. A BATCH is decoded completely before any of its frames is handled, so a malformed one handles none.
   */
  #message(wire: UplinkWire, bytes: Uint8Array): void {
    const { ws } = wire;
    const frames = framesOf(bytes, this.#options.batch === true);
    if ("code" in frames) return closeSocket(ws, frames.code, frames.reason);
    wire.arrived(bytes.byteLength);
    for (const frame of frames) {
      if (!isOpen(ws)) return;
      this.#frame(wire, frame);
    }
  }

  #frame(wire: UplinkWire, frame: MuxFrame): void {
    const { ws } = wire;
    if (frame.type === MuxType.Batch) return closeSocket(ws, CloseCode.ProtocolError, "a BATCH cannot carry a BATCH");
    if (frame.type === MuxType.Pass) {
      if (this.#passes?.frame(frame.payload) !== true) closeSocket(ws, CloseCode.RelayProtocolError, "bad PASS");
      return;
    }
    if (frame.type === MuxType.PairSlotAck) {
      if (!this.#pairSlots.settle(frame.payload)) closeSocket(ws, CloseCode.RelayProtocolError, "bad PAIR_SLOT_ACK");
      return;
    }
    if (frame.type === MuxType.PairSlot)
      return closeSocket(ws, CloseCode.RelayProtocolError, "PAIR_SLOT is host to relay");
    const fault = this.#sessions.handle(frame, wire.send);
    if (fault === undefined) return;
    if (!fault.silent) return closeSocket(ws, fault.code, fault.reason);
    // The relay still answers and new sessions do not get through: the same redial path as a silent relay.
    this.#stopPings?.();
    this.#stopDeadline?.();
    closeSocket(ws, fault.code, fault.reason);
    this.#lost(ws, fault.code, fault.reason);
  }

  /** Active sessions by class, for host status. */
  sessionCounts(): SessionCounts {
    return this.#sessions.counts();
  }

  #lost(ws: WebSocket, code: number, reason: string): void {
    if (ws !== this.#socket) return;
    this.#socket = undefined;
    this.#wire?.drop();
    this.#wire = undefined;
    this.#pairSlots.failAll(`the uplink closed with ${code} before the relay answered`);
    if (FINAL_CODES.has(code)) return this.#finish(code, reason);
    // A 4403 refused the answer, so the uplink never authenticated and was never stable, however long ago it answered:
    // a key the relay keeps refusing climbs the backoff to 30 s instead of earning the quick redial (#2669).
    const stable =
      code !== CloseCode.RelayAuthFailed &&
      this.#answeredAt !== undefined &&
      Date.now() - this.#answeredAt >= STABLE_MS;
    if (stable) {
      this.#attempt = 0;
      this.#step = 0;
    }
    const rateLimited = code === CloseCode.RateLimited;
    const retryInMs =
      this.#passes?.reconnectDelay(code) ?? redialDelay(stable, rateLimited, this.#step, this.#options.random);
    this.#attempt += 1;
    if (!stable || rateLimited) this.#step += 1;
    this.#options.onState?.({ state: "waiting", code, reason, retryInMs });
    this.#timer = setTimeout(() => this.#connect(), retryInMs);
    // Last, so a session's throwing close listener cannot cancel the reconnect.
    this.#sessions.end(code);
  }

  #finish(code: number, reason: string): void {
    if (this.#done) return;
    this.#done = true;
    clearTimeout(this.#timer);
    this.#passes?.stop();
    const ws = this.#socket;
    this.#socket = undefined;
    this.#stopPings?.();
    this.#stopDeadline?.();
    this.#pairSlots.failAll("the uplink stopped");
    // Frames sessions already sent leave before the close that ends them.
    this.#wire?.flush();
    this.#wire = undefined;
    // A socket still connecting is closed too; otherwise it could authenticate after the stop.
    if (ws !== undefined && (isConnecting(ws) || isOpen(ws))) ws.close(CloseCode.Normal, "host stopping");
    this.#options.onState?.({ state: "stopped", code, reason });
    this.#stop.resolve(code);
    this.#sessions.end(code);
  }
}
