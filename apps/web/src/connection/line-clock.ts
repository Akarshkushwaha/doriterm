import { ageMs, type Moment, momentNow } from "./moment.ts";

/** How often the clock looks at itself while it runs. */
const LOOK_EVERY_MS = 1_000;
/** The most one look can add: what lies further back is time in which the page did not run. */
const SEEN_MS = 2_000;

/**
 * How long a line has kept the page waiting: the one measure of whether input was late (#5286). It runs only while a
 * question to the core is out, so nothing that happens in the page before the question counts: a timer the browser held
 * back, or the wait for its turn. It counts only time in which the page is seen to run, so neither does a busy main thread
 * or a sleep of the computer. Every answer says that the line moves, so a slow one is told from one that stands still by
 * that alone, whatever is on its way. Only a file gives no such sign: the clock stands while one is being sent.
 */
export class LineClock {
  readonly #uploading: () => boolean;
  readonly #looks: (() => void) | undefined;
  #ms = 0;
  /** What it had counted when the line last moved. */
  #movedAt = 0;
  #out = 0;
  #looked: Moment = momentNow();
  #lost = false;
  #next: ReturnType<typeof setTimeout> | undefined;

  /** `looks`: told at every look, for whoever has to know that a line stands still before it answers. */
  constructor(uploading: () => boolean, looks?: () => void) {
    this.#uploading = uploading;
    this.#looks = looks;
  }

  /** What it has counted so far. */
  get ms(): number {
    this.#look();
    return this.#ms;
  }

  /** How long the line has stood still now for something written when the clock said `from`. */
  stoodStill(from: number): number {
    return this.ms - Math.max(from, this.#movedAt);
  }

  /** A question went out. */
  asked(): void {
    this.#look();
    this.#out += 1;
    this.#lost = false;
    this.#run();
  }

  /** A question has its answer: the line moves. */
  answered(): void {
    this.failed();
    this.#movedAt = this.#ms;
  }

  /** A question will get no answer. */
  failed(): void {
    this.#look();
    this.#out -= 1;
  }

  /** The line is gone: what was on it came by now or not at all. Runs again with the next question, or {@link goOn}. */
  stop(): void {
    this.#look();
    this.#lost = true;
  }

  /** There is a new line, and a question from before may wait on it. */
  goOn(): void {
    this.#look();
    this.#lost = false;
    this.#run();
  }

  get #runs(): boolean {
    return this.#out > 0 && !this.#lost;
  }

  #run(): void {
    clearTimeout(this.#next);
    if (!this.#runs) return;
    this.#next = setTimeout(() => {
      this.#look();
      this.#run();
      this.#looks?.();
    }, LOOK_EVERY_MS);
  }

  #look(): void {
    if (this.#runs && !this.#uploading()) this.#ms += Math.min(ageMs(this.#looked), SEEN_MS);
    this.#looked = momentNow();
  }
}
