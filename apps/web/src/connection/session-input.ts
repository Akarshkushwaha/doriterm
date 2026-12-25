import type { HcConnection } from "@doriface/client";
import { LineClock } from "./line-clock.ts";
import { ageMs, type Moment, momentNow } from "./moment.ts";
import { pageHidden } from "./visibility-watch.ts";

/** A typed key reaches the terminal within this of the keystroke, or the person is told that it was not sent (#5286). */
export const KEY_LATE_MS = 10_000;
/** More inputs than can be on their way: a session keeps 1 MiB of records, and one is never smaller than 50 bytes. */
const KEPT = 20_000;

/**
 * What an input is. A `key` is anything the person types: keys, the phone's keys and message field, dictation, an input
 * method's text. A `paste` may arrive late (#5183). A `pointer` is a mouse report the renderer writes for a program that
 * asked for them, an `answer` the terminal's own reply to a program: neither is told when it is not sent.
 */
export type InputKind = "key" | "paste" | "pointer" | "answer";

/** One input written into a session: the records it went out in, when its key was pressed, and whom to tell. */
interface Written {
  readonly first: number;
  readonly last: number;
  readonly kind: InputKind;
  /** The keystroke, or when it was pasted. */
  readonly at: Moment;
  /** Whether a line was half-typed in that terminal before it. */
  readonly lineBegun: boolean;
  readonly notSent: InputNotices["notSent"];
}

/** Whom to tell about input typed into one terminal. */
export interface InputNotices {
  /** The host never got it, and will not. `lineBegun`: it got the start of the line that this went on with. */
  readonly notSent: (lineBegun: boolean) => void;
  /** It reached the terminal, but too late: the line stalled and went on by itself, so nothing could hold it back. */
  readonly late: () => void;
}

/** How long after an answer the next question may go out: a person's typing costs one small call a second at most. */
const ASK_EVERY_MS = 1_000;
/**
 * How long after a key the question goes out. The host sends the first output at once and bundles what follows for 16 ms:
 * asked right behind the key, the answer would go first and its echo wait.
 */
const ASK_AFTER_MS = 8;

/** A key without an answer yet: what the line's clock said when it was written, and whom to tell that it was late. */
interface Unanswered {
  readonly nth: number;
  /** Its last record. */
  readonly last: number;
  readonly from: number;
  /** The line stood still for too long with this key on it. */
  readonly tooLong: boolean;
  readonly late: () => void;
}

/**
 * Runs `ask` after `ms`, or at once when the page is hidden or gets hidden before: a browser holds a hidden page's timers
 * back, for a minute and more, and nobody looks at an echo there that the answer could get in the way of. It can hold back
 * those of a page in use as well, so an overdue `ask` runs with the next frame the page draws, or when the answer is called.
 */
function soon(ask: () => void, ms: number): () => void {
  if (pageHidden()) {
    ask();
    return () => undefined;
  }
  const from = momentNow();
  const page = globalThis.document as Document | undefined;
  let ran = false;
  const now = (): void => {
    ran = true;
    clearTimeout(timer);
    page?.removeEventListener("visibilitychange", now);
    ask();
  };
  const timer = setTimeout(now, ms);
  page?.addEventListener("visibilitychange", now);
  const overdue = (): void => {
    if (!ran && ageMs(from) >= ms) now();
  };
  const drawn = (): void => {
    overdue();
    if (!ran) requestAnimationFrame(drawn);
  };
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(drawn);
  return overdue;
}

/**
 * What the person typed into one session, by the records it went out in; never the text. A key written into a line that
 * had gone silent is sent again when the session is carried on, however old it is by then (#5286). The host says first
 * which records it has, so what it lacks is known exactly: with a key among them that is too old, the session ends there,
 * and every input from it on is told as not sent.
 */
export class SessionInput {
  readonly #sent: () => number;
  readonly #ask: (queued: boolean) => Promise<unknown>;
  readonly #everyKey: boolean;
  readonly #clock: LineClock;
  #unanswered: Unanswered[] = [];
  /** A question is out, and no other goes before its answer. */
  #asking = false;
  /** A question is booked: asks when it is overdue. */
  #booked: (() => void) | undefined;
  /** When the last answer came. */
  #answeredAt: Moment | undefined;
  #written: Written[] = [];
  /** Where the session ended, once it did. */
  #end: number | null = null;
  /**
   * Keys and pastes written, and how many of them an answer has shown to be there. Counted, not timed: a browser's clock
   * can give a key and the question before it the same time.
   */
  #inputs = 0;
  #answeredTo = 0;
  /** Carried on, and what the page asked behind the break has no answer yet. */
  #breakOpen = false;

  /**
   * `sent`: how many records the session has sent. `ask`: a small call the core answers at once; `queued` when it goes out
   * between the pieces of a large input. `uploading`: whether a large request, a file, may still be on its way. `everyKey`:
   * ask behind every key without waiting for the last answer.
   */
  constructor(
    sent: () => number,
    ask: (queued: boolean) => Promise<unknown>,
    uploading: () => boolean,
    everyKey = false,
  ) {
    this.#everyKey = everyKey;
    this.#sent = sent;
    this.#ask = ask;
    this.#clock = new LineClock(uploading);
  }

  /** How many keys and pastes were written so far. */
  get inputs(): number {
    return this.#inputs;
  }

  /** Whether the input `nth` (1 for the first) is known to have reached the core, by an answer from behind it. */
  arrived(nth: number): boolean {
    return nth <= this.#answeredTo;
  }

  /** Whether a program may have ended during the last break without the page having heard of it (`breakOver`). */
  get freshFromBreak(): boolean {
    return this.#breakOpen;
  }

  /** The core has answered a question asked behind the break and the first `inputs` inputs: it has them. */
  breakOver(inputs: number): void {
    this.#breakOpen = false;
    this.#answeredTo = Math.max(this.#answeredTo, inputs);
  }

  /** Runs `write`, and notes the records it sent as input of this kind from that moment. */
  write(
    write: (between: () => void) => boolean,
    { kind, at, lineBegun }: Pick<Written, "kind" | "at" | "lineBegun">,
    { notSent, late }: InputNotices,
  ): boolean {
    // Nobody is told about these, and a session is not ended for them.
    if (kind === "pointer" || kind === "answer") return write(() => undefined);
    const first = this.#sent();
    // A question between the pieces of a large input: its answers say that the line moves.
    const written = write(() => void this.#question(true));
    if (this.#sent() > first) this.#written.push({ first, last: this.#sent() - 1, kind, at, lineBegun, notSent });
    if (this.#written.length > KEPT) this.#written.shift();
    if (!written) return false;
    this.#inputs += 1;
    if (kind === "key")
      this.#unanswered.push({ nth: this.#inputs, last: this.#sent() - 1, from: this.#clock.ms, tooLong: false, late });
    if (this.#booked === undefined) this.#book();
    else this.#booked();
    return true;
  }

  /** Books the next question, for whatever has none yet: right behind the keys, and a second after the last answer. */
  #book(): void {
    if (this.#asking || this.#inputs === this.#answeredTo) return;
    const paceMs = this.#answeredAt === undefined ? 0 : ASK_EVERY_MS - ageMs(this.#answeredAt);
    let asked = false;
    const overdue = soon(
      () => {
        asked = true;
        this.#booked = undefined;
        void this.#paced();
      },
      Math.max(ASK_AFTER_MS, paceMs),
    );
    if (!asked) this.#booked = overdue;
  }

  /** The question behind the input: one at a time, but behind every key where nothing says afterwards what arrived. */
  async #paced(): Promise<void> {
    this.#asking = !this.#everyKey;
    const answered = await this.#question();
    this.#asking = false;
    if (!answered || this.#everyKey) return;
    this.#answeredAt = momentNow();
    this.#book();
  }

  /**
   * Asks the core something right behind what was written. It gets both in that order, so its answer says that the input is
   * there. Any other sign of the core would not do, since a program that prints gives them all the time. False when the
   * connection ends first: `endsAt`, or the terminal's own close, says then what became of the keys.
   */
  async #question(queued = false): Promise<boolean> {
    const inputs = this.#inputs;
    this.#clock.asked();
    try {
      await this.#ask(queued);
    } catch {
      this.#clock.failed();
      return false;
    }
    this.#judge();
    this.#clock.answered();
    this.#answeredTo = Math.max(this.#answeredTo, inputs);
    this.#tellLate(({ nth }) => nth <= inputs);
    return true;
  }

  /** Marks the keys that were on the line while it stood still for too long. */
  #judge(): void {
    this.#unanswered = this.#unanswered.map((key) => ({
      ...key,
      tooLong: key.tooLong || this.#clock.stoodStill(key.from) >= KEY_LATE_MS,
    }));
  }

  /** The keys `there` have reached the core: a terminal with one that was on its way too long is told, once. */
  #tellLate(there: (key: Unanswered) => boolean): void {
    const arrived = this.#unanswered.filter(there);
    this.#unanswered = this.#unanswered.filter((key) => !there(key));
    for (const tell of new Set(arrived.filter(({ tooLong }) => tooLong).map(({ late }) => late))) tell();
  }

  /** The line under the session is gone. */
  lineLost(): void {
    this.#clock.stop();
  }

  /** The session is carried on over a new line. */
  lineBack(): void {
    this.#clock.goOn();
  }

  /** Something came from the core, an echo perhaps: a question the browser's timers have held back goes out behind it. */
  heard(): void {
    this.#booked?.();
  }

  /** ResumeOptions.endsAt: the first record from `received` on that holds a key pressed too long ago. */
  readonly endsAt = (received: number): number | null => {
    this.#breakOpen = true;
    // What the host has came before the line was lost. What it lacks is judged here, by when it was typed.
    this.#judge();
    this.#tellLate(({ last }) => last < received);
    // It has ended, and that was told: another try must not send the rest after all.
    if (this.#end !== null) return Math.max(this.#end, received);
    this.#written = this.#written.filter(({ last }) => last >= received);
    const late = this.#written.findIndex(({ kind, at }) => kind === "key" && ageMs(at) >= KEY_LATE_MS);
    const behind = late === -1 ? [] : this.#written.slice(late);
    const [first] = behind;
    if (first === undefined) return null;
    this.#end = first.first;
    this.#written = [];
    this.#unanswered = [];
    // Each terminal is told once, by its own first input that is not sent.
    const told = new Set<Written["notSent"]>();
    for (const { notSent, lineBegun } of behind)
      if (!told.has(notSent)) {
        told.add(notSent);
        notSent(lineBegun);
      }
    return first.first;
  };
}

/** The input written into each connection the store has opened. */
export const sessionInput = new WeakMap<HcConnection, SessionInput>();
