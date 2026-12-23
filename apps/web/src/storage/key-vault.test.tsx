import { base64urlEncode } from "@doriface/crypto";
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { hasBrowserIdentity, loadBrowserIdentity, resetBrowserIdentity } from "../mesh/identity.ts";
import { DEFAULT_SLOT, slotKeys } from "../mesh/identity-slots.ts";
import { KeyGate } from "../native/key-gate.tsx";
import { memoryStore } from "./idb.ts";
import { keepKeysIn, KeysLockedError, KeyVault, type NativeKeysPlugin } from "./key-vault.ts";

const NAMES = ["device-key", "mesh-sign-key"] as const;

/** The app's key store: `answers` are the owner's replies to its prompts, in order. */
function phone(...answers: boolean[]) {
  const sealed = new Map<string, string>();
  const plugin: NativeKeysPlugin = {
    unlock: async () =>
      answers.shift() === true ? { unlocked: true, keys: Object.fromEntries(sealed) } : { unlocked: false },
    save: async ({ name, key }) => void sealed.set(name, key),
    remove: async ({ name }) => void sealed.delete(name),
  };
  const page = memoryStore();
  const launch = () => {
    const vault = new KeyVault(plugin);
    keepKeysIn(page, vault);
    return vault;
  };
  return { sealed, page, vault: launch(), launch };
}

describe("the iOS and Android apps keep the identity keys outside the page's storage (#707)", () => {
  test("a new identity is stored by the app, not by the page, and opens again as the same one", async () => {
    const { sealed, page, vault, launch } = phone(true, true);
    await vault.unlock();
    const first = await loadBrowserIdentity(slotKeys(page, DEFAULT_SLOT));
    expect([...sealed.keys()].toSorted()).toEqual([...NAMES]);
    const inPage = await Promise.all(
      [...NAMES, "device-key.probe", "mesh-sign-key.probe"].map((name) => page.get(name)),
    );
    expect(inPage.filter(Boolean)).toEqual([]);

    // A second launch has empty caches, so it goes through another page store over the same app store.
    const next = memoryStore();
    const again = launch();
    keepKeysIn(next, again);
    await again.unlock();
    const second = await loadBrowserIdentity(slotKeys(next, DEFAULT_SLOT));
    expect(second.device.publicKey).toEqual(first.device.publicKey);
    expect(second.card.publicKey).toEqual(first.card.publicKey);
  });

  test("a cancelled prompt leaves the keys unread and the app locked, and Try again opens it", async () => {
    const { sealed, page, vault } = phone(false, true);
    for (const name of NAMES) sealed.set(name, base64urlEncode(new Uint8Array(32).fill(7)));
    const before = new Map(sealed);
    await vault.unlock();
    expect(vault.phase).toBe("locked");
    const keys = slotKeys(page, DEFAULT_SLOT);
    // Not "no identity": that answer would retire the mesh and make new keys.
    await expect(hasBrowserIdentity(keys)).rejects.toBeInstanceOf(KeysLockedError);
    await expect(loadBrowserIdentity(keys)).rejects.toBeInstanceOf(KeysLockedError);
    expect(sealed).toEqual(before);
    const locked = renderToStaticMarkup(<KeyGate vault={vault}>the-app</KeyGate>);
    expect(locked).toContain("Try again");
    expect(locked).not.toContain("the-app");

    await vault.unlock();
    await vault.opened;
    expect(await hasBrowserIdentity(keys)).toBe(true);
    expect(renderToStaticMarkup(<KeyGate vault={vault}>the-app</KeyGate>)).toBe("the-app");
  });

  test("a key left in the page's storage is never used, and goes when the identity is reset", async () => {
    const { page, vault } = phone(true);
    await Promise.all(NAMES.map((name) => page.put(name, { kind: "raw", privateKey: new Uint8Array(32).fill(3) })));
    await vault.unlock();
    const keys = slotKeys(page, DEFAULT_SLOT);
    expect(await hasBrowserIdentity(keys)).toBe(false);
    await resetBrowserIdentity(keys);
    expect(await Promise.all(NAMES.map((name) => page.get(name)))).toEqual([null, null]);
  });

  test("a prompt that fails says why and can be tried again", async () => {
    const vault = new KeyVault({
      unlock: () => Promise.reject(new Error("The prompt could not be shown.")),
      save: async () => undefined,
      remove: async () => undefined,
    });
    await vault.unlock();
    expect(vault.phase).toBe("locked");
    expect(renderToStaticMarkup(<KeyGate vault={vault}>the-app</KeyGate>)).toContain("could not be shown");
  });
});
