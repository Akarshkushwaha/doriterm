import { describe, expect, test } from "bun:test";
import { forgetCachedIdentity, hasBrowserIdentity, loadBrowserIdentity } from "../mesh/identity.ts";
import { DEFAULT_SLOT, slotKeys } from "../mesh/identity-slots.ts";
import { joinedStore, meshFixture } from "../mesh/mesh-fixture.test-support.ts";
import { type KeyValueStore, memoryStore } from "./idb.ts";
import { KeyUnreadableError } from "./stored-key.ts";

const holdsCryptoKey = (value: unknown): boolean =>
  value instanceof CryptoKey || Reflect.get(Object(value), "privateKey") instanceof CryptoKey;

/** A store that, while locked, answers null for every record holding a CryptoKey, as an iPhone does (#4735). */
function lockable() {
  const base = memoryStore();
  const lock = { on: false };
  const storage: KeyValueStore = {
    get: async (key) => {
      const value = await base.get(key);
      return lock.on && holdsCryptoKey(value) ? null : value;
    },
    put: (key, value) => base.put(key, value),
  };
  return { storage, lock };
}

describe("a key the browser will not hand back now (#4735)", () => {
  for (const joined of [true, false]) {
    test(`fails the load and is the same key after the unlock, ${joined ? "in a mesh" : "paired only"}`, async () => {
      const { storage, lock } = lockable();
      if (joined) await joinedStore(storage, meshFixture(), DEFAULT_SLOT);
      const keys = slotKeys(storage, DEFAULT_SLOT);
      const before = await loadBrowserIdentity(keys);
      forgetCachedIdentity(keys);

      lock.on = true;
      await expect(loadBrowserIdentity(keys)).rejects.toBeInstanceOf(KeyUnreadableError);
      await expect(hasBrowserIdentity(keys)).rejects.toBeInstanceOf(KeyUnreadableError);

      lock.on = false;
      expect((await loadBrowserIdentity(keys)).card.publicKey).toEqual(before.card.publicKey);
    });
  }

  test("a deleted key, stored as null, is still a missing key", async () => {
    const { storage } = lockable();
    await loadBrowserIdentity(storage);
    await storage.put("mesh-sign-key", null);
    expect(await hasBrowserIdentity(storage)).toBe(false);
  });
});
