import { type KeyValueStore, refusesToClone } from "./idb.ts";
import type { KeyName } from "./key-authority.ts";

/** A stored key the browser will not hand back now. It may still be there, so nothing may replace or delete it. */
export class KeyUnreadableError extends Error {
  override readonly name = "KeyUnreadableError";
  readonly key: KeyName;

  constructor(key: KeyName) {
    super("This device's keys cannot be read right now. Unlock the device, then try again.");
    this.key = key;
  }
}

const PROBE = "key-read.probe";

/** Whether a CryptoKey stored now comes back. The probe protects nothing, so it is left in place and overwritten. */
async function givesKeysBack(storage: KeyValueStore, subtle: SubtleCrypto): Promise<boolean> {
  const key = await subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt"]);
  try {
    await storage.put(PROBE, key);
    return (await storage.get(PROBE)) instanceof CryptoKey;
  } catch (cause) {
    if (refusesToClone(cause)) return false;
    throw cause;
  }
}

/**
 * Reads a stored key. A deleted key is stored as null, and WebKit also answers null for a record whose CryptoKey it cannot
 * unwrap, as on a locked iPhone (#4735). So a null counts as deleted only while this store gives a fresh CryptoKey back,
 * and only when it is still null after that; otherwise the read fails and the key is left alone.
 */
export async function readStoredKey(storage: KeyValueStore, key: KeyName): Promise<unknown> {
  const stored = await storage.get(key);
  const subtle = globalThis.crypto?.subtle;
  if (stored !== null || subtle === undefined) return stored;
  if (!(await givesKeysBack(storage, subtle))) throw new KeyUnreadableError(key);
  return storage.get(key);
}
