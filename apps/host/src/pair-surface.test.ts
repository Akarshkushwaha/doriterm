import { describe, expect, test } from "bun:test";
import { generateHostIdentity, generateX25519, PAIRING_TTL_MS } from "@doriface/crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PairOffers } from "./pair-surface.ts";
import { DeviceStore } from "./state/devices.ts";
import { passFor } from "./state/first-device.ts";
import type { MeshStore } from "./state/mesh.ts";
import { PairingStore } from "./state/pairing.ts";
import { machine, MeshFixture } from "./testing/mesh-history.ts";

const identity = generateHostIdentity();

interface Over {
  readonly now?: () => number;
  readonly agentWaiting?: () => boolean;
  readonly deviceWaiting?: () => boolean;
  readonly mesh?: (dir: string) => MeshStore;
}
function surface({ mesh: meshIn, ...over }: Over = {}) {
  const dir = mkdtempSync(join(tmpdir(), "dh-pair-surface-"));
  const pairing = new PairingStore(dir);
  const devices = new DeviceStore(dir);
  const mesh = meshIn?.(dir);
  const offers = new PairOffers({
    identity,
    pairing,
    devices,
    open: async (agent, ttlMs, unasked) =>
      pairing.offer(Date.now(), false, agent, ttlMs, undefined, undefined, unasked),
    pass: () => passFor("app", devices, mesh),
    relayUrl: "wss://relay.example",
    ...over,
  });
  return { dir, pairing, devices, offers };
}

describe("this computer's pairing offer", () => {
  test("nothing opened yet reads as none", () => {
    const { offers, pairing } = surface();
    expect(offers.state()).toEqual({ state: "none" });
    pairing.offer(Date.now(), true);
    expect(offers.state()).toEqual({ state: "none" });
  });

  test("opening answers the pending offer, and its state stays pending", async () => {
    const { offers } = surface();
    const opened = await offers.open();
    if (opened.state !== "pending") throw new Error(`opened ${opened.state}`);
    expect(opened.offer.code).toHaveLength(8);
    expect(opened.offer.link.startsWith("doriface://pair#")).toBe(true);
    const state = offers.state();
    if (state.state !== "pending") throw new Error(`state ${state.state}`);
    expect(state.offer.code).toBe(opened.offer.code);
    expect(state.offer.expiresAt).toBe(opened.offer.expiresAt);
  });

  test("while nothing is connected the offer asks nobody; with a device or another member of the mesh it asks", async () => {
    const alone = surface();
    expect(await alone.offers.open()).toMatchObject({ offer: { asks: false } });
    expect(alone.pairing.read()?.unasked).toBe("app");
    alone.devices.add(generateX25519().publicKey, "phone");
    expect(await alone.offers.open()).toMatchObject({ offer: { asks: true } });
    expect(alone.pairing.read()?.unasked).toBeUndefined();

    const inMesh = (joiner: boolean) =>
      surface({
        mesh: (dir) => {
          const mesh = new MeshFixture(dir, machine("studio"));
          if (joiner) mesh.admit(mesh.founder, machine("laptop"));
          return mesh.store;
        },
      });
    expect(await inMesh(false).offers.open()).toMatchObject({ offer: { asks: false } });
    expect(await inMesh(true).offers.open()).toMatchObject({ offer: { asks: true } });
  });

  test("a device's offer lives two minutes, whether it asks or not; an assistant's as long as any", async () => {
    const { offers, devices } = surface();
    const lives = async (agent: boolean): Promise<number> => {
      const before = Date.now();
      const opened = await offers.open(agent);
      return opened.state === "pending" ? Math.round((opened.offer.expiresAt - before) / 1000) : 0;
    };
    expect(await lives(false)).toBe(120);
    devices.add(generateX25519().publicKey, "phone");
    expect(await lives(false)).toBe(120);
    expect(await lives(true)).toBe(PAIRING_TTL_MS / 1000);
  });

  test("an offer a device used reads as paired, naming the device", async () => {
    const { offers, pairing, devices } = surface();
    const opened = await offers.open();
    if (opened.state !== "pending") throw new Error(`opened ${opened.state}`);
    const claim = pairing.claimLink();
    if ("refused" in claim) throw new Error(`claim refused: ${claim.reason}`);
    expect(claim.complete()).toBe(true);
    const key = generateX25519().publicKey;
    devices.add(key, "Safari on iOS");
    const state = offers.state();
    if (state.state !== "paired") throw new Error(`state ${state.state}`);
    expect(state.device?.name).toBe("Safari on iOS");
    expect(state.device?.id).toMatch(/^[0-9A-F]{8}$/);
  });

  test("an agent offer whose handshake confirmed waits for approval: no device is said to be paired (#2939)", async () => {
    let waiting = true;
    const { offers, pairing } = surface({ agentWaiting: () => waiting });
    const opened = await offers.open(true);
    if (opened.state !== "pending") throw new Error(`opened ${opened.state}`);
    expect(opened.offer.link).toContain("a=1");
    const claim = pairing.claimLink();
    if ("refused" in claim) throw new Error(`claim refused: ${claim.reason}`);
    expect(claim.complete()).toBe(true);
    expect(offers.state()).toEqual({ state: "approval" });
    // Denied, expired or hung up: the request is gone and no device came, so the offer reads as ended.
    waiting = false;
    expect(offers.state()).toEqual({ state: "expired" });
  });

  test("a device offer that asks reads as waiting until its device is let in, and as ended when it is not", async () => {
    let waiting = true;
    const { offers, pairing, devices } = surface({ deviceWaiting: () => waiting });
    await offers.open(false, undefined, true);
    const claim = pairing.claimLink();
    if ("refused" in claim) throw new Error(`claim refused: ${claim.reason}`);
    expect(claim.complete()).toBe(true);
    expect(offers.state()).toEqual({ state: "approval" });
    waiting = false;
    expect(offers.state()).toEqual({ state: "expired" });
    devices.add(generateX25519().publicKey, "Doriterm");
    expect(offers.state()).toMatchObject({ state: "paired", device: { name: "Doriterm" } });
  });

  test("a mesh invite that took the offer's place is not shown as this computer's offer: its link pairs no device (#5180)", async () => {
    const { offers, pairing } = surface();
    await offers.open();
    pairing.offer(Date.now(), true);
    expect(offers.state()).toEqual({ state: "expired" });
  });

  test("a device that paired is still named while the next mesh invitation is open (#5394)", async () => {
    const { offers, pairing, devices } = surface();
    const opened = await offers.open();
    if (opened.state !== "pending") throw new Error(`opened ${opened.state}`);
    const claim = pairing.claimLink();
    if ("refused" in claim) throw new Error(`claim refused: ${claim.reason}`);
    expect(claim.complete()).toBe(true);
    const key = generateX25519().publicKey;
    devices.add(key, "Safari on iOS");
    // Right after pairing, the host opens a short mesh invite so the new browser can join its mesh.
    pairing.offer(Date.now(), true);
    const state = offers.state();
    if (state.state !== "paired") throw new Error(`state ${state.state}`);
    expect(state.device?.name).toBe("Safari on iOS");
  });

  test("an agent offer waiting for approval keeps its state while another invitation is open (#5394)", async () => {
    let waiting = true;
    const { offers, pairing } = surface({ agentWaiting: () => waiting });
    const opened = await offers.open(true);
    if (opened.state !== "pending") throw new Error(`opened ${opened.state}`);
    const claim = pairing.claimLink();
    if ("refused" in claim) throw new Error(`claim refused: ${claim.reason}`);
    expect(claim.complete()).toBe(true);
    pairing.offer(Date.now(), true);
    expect(offers.state()).toEqual({ state: "approval" });
    waiting = false;
    expect(offers.state()).toEqual({ state: "expired" });
  });

  test("an offer that ran out reads as expired, not as paired", async () => {
    const clock = { now: Date.now() };
    const { offers } = surface({ now: () => clock.now });
    const opened = await offers.open();
    if (opened.state !== "pending") throw new Error(`opened ${opened.state}`);
    clock.now = clock.now + PAIRING_TTL_MS + 1_000;
    expect(offers.state()).toEqual({ state: "expired" });
  });

  test("an offer a device used before any device is recorded still reads as paired", async () => {
    const { offers, pairing } = surface();
    const opened = await offers.open();
    if (opened.state !== "pending") throw new Error(`opened ${opened.state}`);
    const claim = pairing.claimLink();
    if ("refused" in claim) throw new Error(`claim refused: ${claim.reason}`);
    claim.complete();
    expect(offers.state()).toEqual({ state: "paired", device: null });
  });

  test("an offer opened earlier and then gone is paired only while it had time left", async () => {
    const clock = { now: Date.now() };
    const { offers, pairing } = surface({ now: () => clock.now });
    const opened = await offers.open();
    if (opened.state !== "pending") throw new Error(`opened ${opened.state}`);
    const claim = pairing.claimLink();
    if ("refused" in claim) throw new Error(`claim refused: ${claim.reason}`);
    claim.complete();
    clock.now = opened.offer.expiresAt + 1;
    expect(offers.state()).toEqual({ state: "expired" });
  });
});
