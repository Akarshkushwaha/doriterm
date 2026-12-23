import { base64urlEncode, x25519FromSecret } from "@doriface/crypto";
import { localKeyholder, remoteKeyholder, serveKeyholder } from "@doriface/vault";
import { bech32 } from "@scure/base";
import { expect, test } from "bun:test";
import { seal } from "typevault/core";
import { type KeyValueStore, memoryStore } from "../storage/idb.ts";
import { keepKeysIn, KeysLockedError, KeyVault } from "../storage/key-vault.ts";
import { appVaultKey, VAULT_KEY } from "./app-vault-key.ts";
import { answerOn, callOver, startedWith, startKeyholder } from "./vault-channel.ts";
import { deviceKeyOfApp, loadVaultKey } from "./vault-key.ts";

const message = new TextEncoder().encode("tier key");

/** A phone whose app keeps keys, over a page store that records each value written to it. */
function phone() {
  const sealed = new Map<string, string>();
  const written: unknown[] = [];
  const held = memoryStore();
  const page: KeyValueStore = {
    get: held.get,
    put: (key, value) => {
      written.push(value);
      return held.put(key, value);
    },
  };
  const vault = new KeyVault({
    unlock: async () => ({ unlocked: true, keys: Object.fromEntries(sealed) }),
    save: async ({ name, key }) => void sealed.set(name, key),
    remove: async ({ name }) => void sealed.delete(name),
  });
  keepKeysIn(page, vault);
  return { sealed, written, page, vault };
}

test("in the apps the vault key is kept by the app and never written to the page's storage (#707)", async () => {
  const { sealed, written, page, vault } = phone();
  await expect(appVaultKey(page)).rejects.toBeInstanceOf(KeysLockedError);
  await vault.unlock();
  const first = await appVaultKey(page);
  if (first === undefined) throw new Error("the app gave no vault key");
  expect([...sealed]).toEqual([[VAULT_KEY, base64urlEncode(first)]]);
  expect(written.filter((value) => value != null)).toEqual([]);
  expect(await appVaultKey(page)).toEqual(first);
});

test("a vault key an earlier release left in the page's storage is replaced and deleted, never moved (#707)", async () => {
  const { page, vault } = phone();
  const old = await loadVaultKey(page, null);
  await vault.unlock();
  const key = await appVaultKey(page);
  if (key === undefined) throw new Error("the app gave no vault key");
  expect((await deviceKeyOfApp(key)).recipient).not.toBe(old.recipient);
  expect(await page.get(VAULT_KEY)).toBeUndefined();
});

test("the worker started with the app's key opens what is sealed to that key, and calls it os-keystore (#707)", async () => {
  const privateKey = crypto.getRandomValues(new Uint8Array(32));
  const { port1, port2 } = new MessageChannel();
  port1.start();
  port2.start();
  answerOn(
    port2,
    startedWith(port2).then(async (given) => {
      if (given === undefined) throw new Error("the page sent no key");
      return serveKeyholder(localKeyholder(await deviceKeyOfApp(given)));
    }),
  );
  startKeyholder(port1, privateKey);
  const holder = await remoteKeyholder(callOver(port1));
  const key = await deviceKeyOfApp(privateKey);
  expect(holder.recipient).toBe(key.recipient);
  expect(holder.protection).toBe("os-keystore");
  expect(await key.unseal(await seal([holder.recipient], message))).toEqual(message);
  // The age identity holds this very key, not one derived from it.
  expect(x25519FromSecret(privateKey).publicKey).toEqual(bech32.decodeToBytes(holder.recipient).bytes);
  port1.close();
  port2.close();
});
