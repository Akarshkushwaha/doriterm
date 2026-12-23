import { useSyncExternalStore } from "react";
import { DeviceDocStore } from "../storage/device-doc.ts";
import { deviceStore, memoryStore, type KeyValueStore } from "../storage/idb.ts";
import { defaultSettings, type KeyBarSettings, reviveSettings } from "./settings.ts";

const KEY = "key-bar";

/** This device's keys bar. */
export class KeyBarStore extends DeviceDocStore<KeyBarSettings> {
  constructor(storage: KeyValueStore) {
    super(
      defaultSettings(),
      async () => reviveSettings(await storage.get(KEY)),
      (settings) => storage.put(KEY, settings),
    );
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
