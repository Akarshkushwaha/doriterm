import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { RevisionLedger } from "typevault/core";
import { MOST_PER_SIGNER } from "./clean.ts";
import type { VaultContext } from "./context.ts";
import { EMPTY_VAULT, mergeVaults, type VaultDoc } from "./doc.ts";
import { localKeyholder } from "./keyholder.ts";
import { contextOf, MESH, type TestDevice, testDevice } from "./testing.ts";
import { maintain, readEntry, resolveVault, writeEntry } from "./vault.ts";

const START = Date.parse("2026-11-24T00:00:00.000Z");
afterEach(() => {
  setSystemTime();
});

/** A device at so many hours after the start by its own clock, among these members. */
interface Act {
  readonly device: TestDevice;
  readonly members: readonly TestDevice[];
  readonly hours: number;
  readonly gone?: TestDevice;
}
/** Sets the clock of the device that acts: the date in what it signs and the one it checks others against. */
function contextAt({ device, members, hours, gone }: Act): VaultContext {
  const now = new Date(START + hours * 3_600_000);
  setSystemTime(now);
  const removed = new Set(gone === undefined ? [] : [gone.signPub]);
  return { ...contextOf(device, members), removed, now: () => now.toISOString() };
}
const upkeep = (doc: VaultDoc, act: Act): Promise<VaultDoc> => maintain(doc, contextAt(act));
async function save(doc: VaultDoc, act: Act, value: string, name = "soniox"): Promise<VaultDoc> {
  const ctx = contextAt(act);
  return writeEntry(await maintain(doc, ctx), ctx, name, { $default: { type: "secret", value } });
}
async function read(doc: VaultDoc, act: Act, name = "soniox"): Promise<unknown> {
  const entry = await readEntry(doc, contextAt(act), name);
  return entry.kind === "open" ? entry.payload.fields["$default"]?.value : entry.kind;
}
async function settle(doc: VaultDoc, acts: readonly Act[]): Promise<VaultDoc> {
  let next = doc;
  for (let round = 0; round < 8; round += 1) {
    const before = JSON.stringify(next);
    // oxlint-disable-next-line no-await-in-loop -- one device after the other
    for (const act of acts) next = await upkeep(next, act);
    if (JSON.stringify(next) === before) return next;
  }
  throw new Error("the devices never agree");
}
async function readAll(doc: VaultDoc, acts: readonly Act[]): Promise<readonly unknown[]> {
  const out: unknown[] = [];
  // oxlint-disable-next-line no-await-in-loop -- each reads by its own clock
  for (const act of acts) out.push(await read(doc, act));
  return out;
}
/** Each case draws new record ids, so that none of them settles it by luck. */
async function often(once: () => Promise<void>): Promise<void> {
  // oxlint-disable-next-line no-await-in-loop -- as above
  for (let attempt = 0; attempt < 4; attempt += 1) await once();
}
const vaults = (doc: VaultDoc): number => Object.keys(doc.tiers).length;

/** A vault that three devices open, saved at the given hour, and what each of the two that stay does later. */
async function shared(savedAt = 0) {
  const [laptop, phone, third] = [await testDevice(), await testDevice(), await testDevice()];
  const all = [laptop, phone, third];
  let doc = await save(EMPTY_VAULT, { device: laptop, members: all, hours: savedAt }, "sk-live");
  for (const device of [phone, third, laptop, phone])
    // oxlint-disable-next-line no-await-in-loop -- one device after the other
    doc = await upkeep(doc, { device, members: all, hours: savedAt });
  for (const device of all)
    // oxlint-disable-next-line no-await-in-loop -- as above
    expect(await read(doc, { device, members: all, hours: savedAt })).toBe("sk-live");
  /** While all three are members. */
  const among = (device: TestDevice, hours: number): Act => ({ device, members: all, hours });
  /** Once the third one was removed. */
  const act = (device: TestDevice, hours: number): Act => ({ device, members: [laptop, phone], hours, gone: third });
  return { laptop, phone, third, doc, among, act };
}

/** The same device, except that it opens nothing sealed inside a generation. */
function blind(device: TestDevice): TestDevice {
  const inner = localKeyholder(device.deviceKey);
  return {
    ...device,
    key: {
      ...inner,
      unwrap: async (wrap, gen, publicKey) => {
        const handle = await inner.unwrap(wrap, gen, publicKey);
        return handle === undefined ? undefined : { ...handle, open: async () => undefined };
      },
    },
  };
}
const changed = (payload: string): string => (payload.startsWith("A") ? "B" : "A") + payload.slice(1);
/** The same copy with every entry's sealed bytes changed and their signatures left as they were. */
const damaged = (doc: VaultDoc): VaultDoc => ({
  ...doc,
  entries: Object.fromEntries(
    Object.entries(doc.entries).map(([id, byTier]) => [
      id,
      Object.fromEntries(
        Object.entries(byTier).map(([tier, item]) => [tier, { ...item, payload: changed(item.payload) }]),
      ),
    ]),
  ),
});

describe("a new generation leaves no key behind", () => {
  for (const [clock, savedAt, sealedAt] of [
    ["an hour behind the one that saved it", 1, 0],
    ["a day ahead of the one that saved it", 0, 24],
  ] as const)
    test(`when the clock of the device that seals it is ${clock}`, async () => {
      const { laptop, phone, doc: start, act } = await shared(savedAt);
      const sealed = await upkeep(start, act(phone, sealedAt));
      expect(resolveVault(sealed, contextAt(act(phone, sealedAt))).tier?.gen).toBe(2);
      const acts = [act(laptop, 25), act(phone, 25)];
      const doc = await settle(sealed, acts);
      expect(await readAll(doc, acts)).toEqual(["sk-live", "sk-live"]);
      expect(vaults(doc)).toBe(1);
    });

  for (const who of ["another device's", "its own"] as const)
    test(`when the device that seals it cannot open an entry of ${who} vault; that one goes once a device has read it`, async () => {
      const { laptop, phone, doc: start, act } = await shared();
      const [sealer, other] = who === "its own" ? [laptop, phone] : [phone, laptop];
      const sealed = mergeVaults(await upkeep(start, act(blind(sealer), 1)), EMPTY_VAULT, MESH);
      expect(vaults(sealed)).toBe(2);
      const acts = [act(other, 2), act(sealer, 2)];
      const doc = await settle(sealed, acts);
      expect(await readAll(doc, acts)).toEqual(["sk-live", "sk-live"]);
      expect(vaults(doc)).toBe(1);
    });

  test("when the only copy at hand is damaged and a machine brings an intact one back", async () => {
    const { laptop, phone, doc: start, act } = await shared();
    const sealed = await upkeep(mergeVaults(EMPTY_VAULT, damaged(start), MESH), act(phone, 1));
    const acts = [act(phone, 2), act(laptop, 2)];
    const doc = await settle(mergeVaults(start, sealed, MESH), acts);
    expect(await readAll(doc, acts)).toEqual(["sk-live", "sk-live"]);
    expect(vaults(doc)).toBe(1);
  });

  test("what the vault's own key did not sign does not keep an older one", async () => {
    const { phone, doc: start, act } = await shared();
    const [id, byTier] = Object.entries(start.entries)[0] ?? ["", {}];
    const [tier, envelope] = Object.entries(byTier)[0] ?? ["", undefined];
    if (envelope === undefined) throw new Error("no entry");
    const other = `${id.slice(0, -4)}ffff`;
    const planted = { ...start, entries: { ...start.entries, [other]: { [tier]: { ...envelope, id: other } } } };
    const doc = await settle(planted, [act(phone, 1)]);
    expect(vaults(doc)).toBe(1);
    expect(await read(doc, act(phone, 1))).toBe("sk-live");
  });

  test("with replaced keys in it the older one still goes", async () => {
    const { laptop, phone, doc: start, act, among } = await shared();
    const twice = await save(await save(start, among(phone, 1), "sk-second"), among(laptop, 2), "sk-third");
    const acts = [act(phone, 3), act(laptop, 3)];
    const doc = await settle(twice, acts);
    expect(vaults(doc)).toBe(1);
    expect(await readAll(doc, acts)).toEqual(["sk-third", "sk-third"]);
  });
});

describe("a vault started while the one with the key was out of reach", () => {
  for (const who of ["the device that started the first one", "another device"] as const)
    test(`by ${who}: the key is in use again once a machine brings the first one back`, () =>
      often(async () => {
        const { laptop, phone, doc: start, among } = await shared();
        const starter = who === "another device" ? phone : laptop;
        const opened = await upkeep(EMPTY_VAULT, among(starter, 1));
        const acts = [among(starter, 2), among(starter === phone ? laptop : phone, 2)];
        const doc = await settle(mergeVaults(start, opened, MESH), acts);
        expect(await readAll(doc, acts)).toEqual(["sk-live", "sk-live"]);
      }));

  test("another name comes in marked for replacement when a removed device could write it; the same name stays as it is", () =>
    often(async () => {
      const { laptop, third, doc: start, among, act } = await shared();
      const written = await save(
        await save(start, among(third, 1), "sk-other", "other"),
        among(third, 1),
        "sk-removed",
      );
      let opened = await upkeep(EMPTY_VAULT, among(laptop, 1));
      for (const device of [third, laptop, third])
        // oxlint-disable-next-line no-await-in-loop -- one device after the other
        opened = await upkeep(opened, among(device, 1));
      opened = await save(await upkeep(opened, act(laptop, 1)), act(laptop, 1), "sk-current");
      expect(resolveVault(opened, contextAt(act(laptop, 1))).tier?.gen).toBe(2);
      const doc = await settle(mergeVaults(written, opened, MESH), [act(laptop, 2)]);
      expect(await read(doc, act(laptop, 2))).toBe("sk-current");
      const other = await readEntry(doc, contextAt(act(laptop, 2)), "other");
      expect(other.kind === "open" && other.payload.needsRotation).toBe(true);
    }));

  test("of any number of vaults one signer fills, a merge keeps a fixed few, the same in any order", async () => {
    const laptop = await testDevice();
    const started = await Promise.all(
      Array.from({ length: 30 }, (_, at) =>
        save(
          EMPTY_VAULT,
          { device: { ...laptop, ledger: new RevisionLedger() }, members: [laptop], hours: 0 },
          "sk-made-up",
          `key-${String(at)}`,
        ),
      ),
    );
    const forward = started.reduce((all, one) => mergeVaults(all, one, MESH), EMPTY_VAULT);
    expect(vaults(forward)).toBe(MOST_PER_SIGNER);
    expect(started.reduceRight((all, one) => mergeVaults(all, one, MESH), EMPTY_VAULT)).toEqual(forward);
  });
});

describe("a key saved over another one", () => {
  test("replaces it although the clock of the device that saves is behind the one that saved before", async () => {
    const { laptop, phone, doc: start, among } = await shared(2);
    const doc = await save(start, among(phone, 0), "sk-next");
    expect(await readAll(doc, [among(laptop, 3), among(phone, 3)])).toEqual(["sk-next", "sk-next"]);
  });

  test("a device that has read the new key refuses an older copy", async () => {
    const { laptop, phone, doc: start, among } = await shared();
    const next = await save(start, among(laptop, 1), "sk-next");
    expect(await read(next, among(phone, 2))).toBe("sk-next");
    expect(await read(start, among(phone, 2))).toBe("rolled-back");
  });

  test("a device that has read only the last of three refuses every copy before it", async () => {
    const { laptop, phone, doc: start, among } = await shared();
    const copies = [start];
    for (const value of ["sk-1", "sk-2", "sk-3"])
      // oxlint-disable-next-line no-await-in-loop -- one save after the other
      copies.push(await save(copies.at(-1) ?? start, among(laptop, copies.length), value));
    expect(await read(copies.at(-1) ?? start, among(phone, 5))).toBe("sk-3");
    for (const copy of copies.slice(0, -1))
      // oxlint-disable-next-line no-await-in-loop -- each copy in turn
      expect(await read(copy, among(phone, 5))).toBe("rolled-back");
  });
});
