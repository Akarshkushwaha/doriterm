import type { HostIdentity } from "@doriface/crypto";
import { type PairingOfferView, pairingOfferView } from "./pair-offer.ts";
import { type DeviceStore, deviceIdOf, type PairedDevice } from "./state/devices.ts";
import { SHORT_OFFER_TTL_MS, type UnaskedPass } from "./state/first-device.ts";
import type { PairingStore, PendingPairing } from "./state/pairing.ts";

export interface PairedDeviceView {
  readonly name: string;
  readonly id: string;
  readonly pairedAt: string;
}

/**
 * The state of this host's pairing offer, as a surface shows it: a code to read, the device that used it, or that the
 * offer ran out.
 */
export type PairState =
  | { readonly state: "pending"; readonly offer: PairingOfferView }
  | { readonly state: "paired"; readonly device: PairedDeviceView | null }
  /** Who redeemed this surface's offer waits for an owner's approval (#2939); no device is stored yet. */
  | { readonly state: "approval" }
  | { readonly state: "expired" }
  | { readonly state: "none" };

export interface PairOffersOptions {
  readonly identity: HostIdentity;
  readonly pairing: PairingStore;
  readonly devices: DeviceStore;
  /** Opens a fresh offer, replacing any pending one (the running host's `pairDevice`); `agent` asks for approval. */
  readonly open: (
    agent: boolean,
    ttlMs: number | undefined,
    unasked: UnaskedPass | undefined,
  ) => Promise<PendingPairing>;
  /** The decision on an offer of this surface that asks nobody (`passFor`); undefined, and it asks. */
  readonly pass: () => UnaskedPass | undefined;
  readonly relayUrl: string;
  /** Whether an agent's pairing waits for an owner's approval now (the host's pending joins). */
  readonly agentWaiting?: (() => boolean) | undefined;
  /** Whether a device waits for it, on an offer that asks. */
  readonly deviceWaiting?: (() => boolean) | undefined;
  readonly webOrigin?: string | undefined;
  readonly now?: (() => number) | undefined;
}

/**
 * This host's side of a surface that offers it to a device: it remembers the offer it opened, so a consumed one reads
 * as paired rather than as an offer that simply vanished, and names the device that paired.
 */
export class PairOffers {
  readonly #options: PairOffersOptions;
  #opened:
    { readonly expiresAt: number; readonly at: number; readonly agent: boolean; readonly asks: boolean } | undefined;

  constructor(options: PairOffersOptions) {
    this.#options = options;
  }

  /** Opens an offer to show: an agent's lives as any does, a device's two minutes unless `ttlMs` says otherwise. */
  async open(agent = false, ttlMs = agent ? undefined : SHORT_OFFER_TTL_MS, always = false): Promise<PairState> {
    const pass = agent || always ? undefined : this.#options.pass();
    const offer = await this.#options.open(agent, ttlMs, pass);
    this.#opened = { expiresAt: offer.expiresAt, at: this.#now(), agent, asks: pass === undefined };
    return { state: "pending", offer: this.#view(offer) };
  }

  state(): PairState {
    const now = this.#now();
    const pending = this.#options.pairing.read();
    // A mesh invite can take the offer's place: its link pairs no device, so this surface's offer has ended.
    if (pending?.mesh === false && now < pending.expiresAt) return { state: "pending", offer: this.#view(pending) };
    const opened = this.#opened;
    if (opened === undefined) return { state: "none" };
    if (now >= opened.expiresAt) return { state: "expired" };
    // A device that paired with this offer is still named while the next invitation is open (#5394).
    const device = this.#pairedSince(opened.at);
    if (device !== null) return { state: "paired", device };
    // An offer that asks is spent when its handshake confirms; until an owner approves, no device is stored.
    const { agentWaiting, deviceWaiting } = this.#options;
    if ((opened.agent ? agentWaiting : deviceWaiting)?.() === true) return { state: "approval" };
    if (opened.agent || opened.asks) return { state: "expired" };
    // A mesh invite that took an unused offer's place ends it, and so does an owner who said no to a device that had to ask;
    // an offer consumed before its device was recorded reads paired.
    const asked = pending !== undefined || this.#options.pass() === undefined;
    return asked ? { state: "expired" } : { state: "paired", device };
  }

  #view(offer: PendingPairing): PairingOfferView {
    const { identity, relayUrl, webOrigin } = this.#options;
    return pairingOfferView({ identity, offer, relayUrl, webOrigin });
  }

  #pairedSince(since: number): PairedDeviceView | null {
    const recent = this.#options.devices.list().filter((device) => pairedAt(device) >= since);
    const device = recent[recent.length - 1];
    return device === undefined ? null : { name: device.name, id: deviceIdOf(device), pairedAt: device.pairedAt };
  }

  #now(): number {
    return this.#options.now?.() ?? Date.now();
  }
}

function pairedAt(device: PairedDevice): number {
  const at = Date.parse(device.pairedAt);
  return Number.isFinite(at) ? at : 0;
}
