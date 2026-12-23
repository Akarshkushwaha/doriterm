import { expect, test } from "bun:test";
import { DeviceDocStore } from "./device-doc.ts";

type Doc = readonly string[];
const add =
  (word: string) =>
  (doc: Doc): Doc =>
    doc.includes(word) ? doc : [...doc, word];

/** A store of words over `stored`; a save fails while `full` is set. */
function words(stored: Doc) {
  const disk = { full: false, saves: [] as Doc[] };
  const store = new DeviceDocStore<Doc>(
    [],
    async () => stored,
    async (doc) => {
      if (disk.full) throw new Error("the disk is full");
      disk.saves.push(doc);
    },
  );
  return { store, disk };
}

test("changes made before the load finishes apply in order on top of what was stored", async () => {
  const { store, disk } = words(["stored"]);
  await Promise.all([store.update(add("first")), store.update(add("second"))]);
  expect(store.value).toEqual(["stored", "first", "second"]);
  expect(disk.saves).toEqual([
    ["stored", "first"],
    ["stored", "first", "second"],
  ]);
});

test("a failed load tells its subscribers, settles, and lets no change through", async () => {
  const saves: Doc[] = [];
  const store = new DeviceDocStore<Doc>(
    [],
    async () => {
      throw new Error("the read failed");
    },
    async (doc) => void saves.push(doc),
  );
  const told: (string | undefined)[] = [];
  store.subscribe(() => told.push(store.error?.message));
  await store.loaded;
  await store.update(add("lost"));
  expect(told).toEqual(["the read failed"]);
  expect(store.value).toEqual([]);
  expect(saves).toEqual([]);
});

test("a failed save rejects its own change only: the value stays, and the next change is saved with it", async () => {
  const { store, disk } = words([]);
  disk.full = true;
  const failed = store.update(add("first"));
  await expect(failed).rejects.toThrow("the disk is full");
  expect(store.value).toEqual(["first"]);
  expect(store.error).toBeNull();
  disk.full = false;
  await store.update(add("second"));
  expect(disk.saves).toEqual([["first", "second"]]);
});

test("a change that changes nothing is written only while storage is behind", async () => {
  const { store, disk } = words(["stored"]);
  await store.update(add("stored"));
  expect(disk.saves).toEqual([]);
  disk.full = true;
  await expect(store.update(add("new"))).rejects.toThrow("the disk is full");
  disk.full = false;
  await store.update(add("new"));
  await store.update(add("new"));
  expect(disk.saves).toEqual([["stored", "new"]]);
});

test("a subscriber hears of the load and of each change until it leaves", async () => {
  const { store } = words(["stored"]);
  const heard: Doc[] = [];
  const leave = store.subscribe(() => heard.push(store.value));
  await store.update(add("first"));
  leave();
  await store.update(add("second"));
  expect(heard).toEqual([["stored"], ["stored", "first"]]);
});
