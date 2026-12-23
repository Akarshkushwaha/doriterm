import type { KeyValueStore } from "../storage/idb.ts";
import { vaultOf } from "../storage/key-vault.ts";

export const VAULT_KEY = "vault-key";

/**
 * The vault key of the iOS and Android apps, kept with the identity keys in the app's own key store and made on first
 * use (#707); undefined where the page's storage keeps it. The page reads it, because no worker reaches that store.
 */
export async function appVaultKey(storage: KeyValueStore): Promise<Uint8Array | undefined> {
  const vault = vaultOf(storage);
  if (vault === undefined) return undefined;
  const held: unknown = Reflect.get(Object(await vault.get(VAULT_KEY)), "privateKey");
  const privateKey = held instanceof Uint8Array ? held : crypto.getRandomValues(new Uint8Array(32));
  if (privateKey !== held) await vault.put(VAULT_KEY, { kind: "raw", privateKey });
  // A key an earlier release kept in the page's storage is never moved: the new one replaces it.
  await storage.put(VAULT_KEY, undefined);
  return privateKey;
}
