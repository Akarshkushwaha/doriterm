/**
 * One document this device keeps: loaded once, saved on every change. Changes are updaters applied in order on top of
 * the loaded value, so one made before the load finishes keeps everything stored.
 */
export class DeviceDocStore<T> {
  #value: T;
  /** What storage holds, as read or last written: behind `#value` once a save has failed. */
  #saved: T;
  #error: Error | null = null;
  #queue: Promise<void>;
  readonly #listeners = new Set<() => void>();
  readonly #save: (value: T) => Promise<void>;
  /** Settles once the document was read or could not be ({@link error}); it never rejects. */
  readonly loaded: Promise<void>;

  /** `initial` is the value until `load` answers, and for good when it fails. */
  constructor(initial: T, load: () => Promise<T>, save: (value: T) => Promise<void>) {
    this.#value = initial;
    this.#saved = initial;
    this.#save = save;
    this.loaded = this.#load(load);
    this.#queue = this.loaded;
  }

  get value(): T {
    return this.#value;
  }

  /** Set when the stored document could not be read; writes are refused so nothing stored is overwritten. */
  get error(): Error | null {
    return this.#error;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Rejects when the change throws or its save fails; the changes after it still run. */
  update(change: (current: T) => T): Promise<void> {
    const applied = this.#queue.then(async () => this.#apply(change));
    this.#queue = applied.catch(() => undefined);
    return applied;
  }

  async #load(load: () => Promise<T>): Promise<void> {
    try {
      const value = await load();
      this.#saved = value;
      this.#set(value);
    } catch (cause) {
      this.#error = cause instanceof Error ? cause : new Error(String(cause));
      this.#tell();
    }
  }

  async #apply(change: (current: T) => T): Promise<void> {
    if (this.#error !== null) return;
    const next = change(this.#value);
    if (next === this.#value && next === this.#saved) return;
    this.#set(next);
    await this.#save(next);
    this.#saved = next;
  }

  #set(value: T): void {
    this.#value = value;
    this.#tell();
  }

  #tell(): void {
    for (const listener of this.#listeners) listener();
  }
}
