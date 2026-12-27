import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import type { VaultContext } from "./context.ts";
import { EMPTY_VAULT, mergeVaults, type VaultDoc } from "./doc.ts";
import { readTier } from "./records.ts";
import { asResolved, openTier } from "./resolve.ts";
import { openEvery } from "./entries.ts";
import { contextOf, MESH, type TestDevice, testDevice } from "./testing.ts";
import { maintain, readEntry, writeEntry } from "./vault.ts";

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
/** Each case draws new record ids, so that none of them settles it by luck. */
async function often(once: () => Promise<void>): Promise<void> {
  // oxlint-disable-next-line no-await-in-loop -- as above
  for (let attempt = 0; attempt < 3; attempt += 1) await once();
}

/** Every value under the name that this device can open in any vault, a retired one not. */
async function values(doc: VaultDoc, act: Act): Promise<readonly unknown[]> {
  const ctx = contextAt(act);
  const found = await Promise.all(
    Object.entries(doc.tiers).map(async ([id, record]) => {
      const body = readTier(record, MESH);
      if (body === undefined) return [];
      const tier = asResolved({ ...body, id });
      const handle = await openTier(doc, ctx, tier);
      return handle === undefined ? [] : openEvery(doc, tier, handle);
    }),
  );
  const kept = found.flat().filter(({ payload }) => payload.name === "soniox" && payload.tags.length === 0);
  return [...new Set(kept.map(({ payload }) => payload.fields["$default"]?.value))].toSorted();
}
const BOTH = ["sk-here", "sk-there"];

/** Three devices, and two keys saved for the same item on two machines that were apart. */
async function conflict(where: "one vault" | "two vaults") {
  const [laptop, phone, third] = [await testDevice(), await testDevice(), await testDevice()];
  const all = [laptop, phone, third];
  const among = (device: TestDevice, hours: number): Act => ({ device, members: all, hours });
  const act = (device: TestDevice, hours: number): Act => ({ device, members: [laptop, phone], hours, gone: third });
  const start = async (first: TestDevice): Promise<VaultDoc> => {
    let doc = await upkeep(EMPTY_VAULT, among(first, 0));
    // oxlint-disable-next-line no-await-in-loop -- one device after the other
    for (const device of [...all, ...all]) doc = await upkeep(doc, among(device, 0));
    return doc;
  };
  const one = await start(laptop);
  const other = where === "one vault" ? one : await start(phone);
  const here = await save(one, among(laptop, 1), "sk-here");
  const there = await save(other, among(phone, 1), "sk-there");
  const doc = mergeVaults(here, there, MESH);
  expect(await values(doc, among(laptop, 1))).toEqual(BOTH);
  return { laptop, phone, third, all, doc, among, act };
}

for (const where of ["one vault", "two vaults"] as const)
  describe(`two keys saved apart for the same item, in ${where}, both stay`, () => {
    test("through ten rounds of maintenance on each device, and every device shows the same one", () =>
      often(async () => {
        const { all, doc: start, among } = await conflict(where);
        let doc = start;
        for (let round = 0; round < 10; round += 1)
          // oxlint-disable-next-line no-await-in-loop -- one device after the other
          for (const device of all) doc = await upkeep(doc, among(device, 2 + round));
        const shown: unknown[] = [];
        for (const device of all) {
          // oxlint-disable-next-line no-await-in-loop -- as above
          expect(await values(doc, among(device, 12))).toEqual(BOTH);
          // oxlint-disable-next-line no-await-in-loop -- as above
          shown.push(await read(doc, among(device, 12)));
        }
        expect(new Set(shown).size).toBe(1);
      }));

    test("through a removal and the new vault that follows it", () =>
      often(async () => {
        const { laptop, phone, doc: start, act } = await conflict(where);
        const acts = [act(phone, 2), act(laptop, 2)];
        const doc = await settle(start, acts);
        for (const each of acts)
          // oxlint-disable-next-line no-await-in-loop -- one device after the other
          expect(await values(doc, each)).toEqual(BOTH);
      }));

    test("when a device starts again with nothing in its memory", () =>
      often(async () => {
        const { laptop, phone, doc: start, among } = await conflict(where);
        const { ledger, memory, strangers, pins } = await testDevice();
        const again = { ...phone, ledger, memory, strangers, pins };
        const doc = await settle(start, [among(again, 2), among(laptop, 2)]);
        expect(await values(doc, among(again, 2))).toEqual(BOTH);
      }));

    test("when another item is saved", () =>
      often(async () => {
        const { laptop, phone, doc: start, among } = await conflict(where);
        const doc = await settle(await save(start, among(laptop, 2), "sk-other", "other"), [among(phone, 3)]);
        expect(await values(doc, among(phone, 3))).toEqual(BOTH);
      }));

    test("until a new key is saved for that item: it alone is left, on every device and from every copy", () =>
      often(async () => {
        const { all, third, doc: start, among } = await conflict(where);
        const met = await settle(
          start,
          all.map((device) => among(device, 2)),
        );
        const saved = await save(met, among(third, 3), "sk-next");
        const doc = await settle(
          mergeVaults(start, saved, MESH),
          all.map((device) => among(device, 4)),
        );
        for (const device of all) {
          // oxlint-disable-next-line no-await-in-loop -- one device after the other
          expect(await values(doc, among(device, 4))).toEqual(["sk-next"]);
          // oxlint-disable-next-line no-await-in-loop -- as above
          expect(await read(doc, among(device, 4))).toBe("sk-next");
        }
      }));
  });
