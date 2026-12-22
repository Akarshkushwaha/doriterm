import { useSyncExternalStore } from "react";

/**
 * One pane's live IME composition text, fed from its terminal grid's preedit tracking (use-preedit.ts) to anything
 * drawn over that grid - a DSP surface's composer has no other way to see a composition still in progress (#4657),
 * since pty bytes only ever carry a composition once it commits. Empty when nothing is being composed.
 */
export class ComposingStore {
  #value = "";
  readonly #listeners = new Set<() => void>();
  get value(): string {
    return this.#value;
  }
  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  set = (value: string): void => {
    if (value === this.#value) return;
    this.#value = value;
    for (const listener of this.#listeners) listener();
  };
}

export function useComposing(store: ComposingStore): string {
  return useSyncExternalStore(store.subscribe, () => store.value);
}
