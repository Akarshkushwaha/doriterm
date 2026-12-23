import { useSyncExternalStore } from "react";
import { DeviceDocStore } from "../storage/device-doc.ts";
import { deviceStore, memoryStore, type DocumentStore } from "../storage/idb.ts";
import { defaultSettings, type KeyBarSettings, KEYBAR_VERSION, reviveSettings } from "./settings.ts";

const KEY = "key-bar";

/** The stored keys bar is a newer build's: this one shows its defaults and writes nothing, as with the keymap. */
export class NewerKeyBarError extends Error {
  constructor() {
    super("The key bar was saved by a newer version of Doriterm; it is left as it is.");
    this.name = "NewerKeyBarError";
  }
}

function readKeyBar(stored: unknown): KeyBarSettings {
  const version: unknown = typeof stored === "object" && stored !== null ? Reflect.get(stored, "version") : undefined;
  if (typeof version === "number" && version > KEYBAR_VERSION) throw new NewerKeyBarError();
  return reviveSettings(stored);
}

/** This device's keys bar. */
export class KeyBarStore extends DeviceDocStore<KeyBarSettings> {
  constructor(storage: DocumentStore) {
    super(storage, KEY, { initial: defaultSettings(), read: readKeyBar, write: (settings) => settings });
  }

  get settings(): KeyBarSettings {
    return this.value;
  }
}

export const keyBarStore =
  typeof indexedDB === "undefined" ? new KeyBarStore(memoryStore()) : new KeyBarStore(deviceStore);

export function useKeyBarSettings(store: KeyBarStore = keyBarStore): KeyBarSettings {
  return useSyncExternalStore(store.subscribe, () => store.settings);
}

export function useKeyBarError(store: KeyBarStore = keyBarStore): Error | null {
  return useSyncExternalStore(store.subscribe, () => store.error);
}
