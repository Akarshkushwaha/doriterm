import type { HcConnection } from "@doriface/client";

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

/** A moment on both clocks: one stands still while the computer sleeps, the other can be set back. */
export interface Moment {
  readonly wall: number;
  readonly ticks: number;
}
export const momentNow = (): Moment => ({ wall: Date.now(), ticks: performance.now() });
/** How long ago a moment was, by the clock that says more. */
export const ageMs = ({ wall, ticks }: Moment): number => Math.max(Date.now() - wall, performance.now() - ticks);

/** One input written into a session: the records it went out in, when its key was pressed, and whom to tell. */
interface Written {
  /** Its number among the inputs of its session. */
  readonly nth: number;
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

/**
 * What the person typed into one session, by the records it went out in; never the text. A key written into a line that
 * had gone silent is sent again when the session is carried on, however old it is by then (#5286). The host says first
 * which records it has, so what it lacks is known exactly: with a key among them that is too old, the session ends there,
 * and every input from it on is told as not sent.
 */
export class SessionInput {
  readonly #sent: () => number;
  readonly #ask: () => Promise<unknown>;
  readonly #uploading: () => boolean;
  readonly #everyKey: boolean;
  /** Keys written since the last question, and whether one is out. */
  #unasked: { readonly at: Moment; readonly behindLarge: boolean; readonly late: () => void }[] = [];
  #asking = false;
  #askSoon: ReturnType<typeof setTimeout> | undefined;
  /** How often the session was carried on or ended: a question from before says nothing about its keys (`#question`). */
  #resumes = 0;
  #written: Written[] = [];
  /** Where the session ended, once it did, and how many inputs lie before that. */
  #end: number | null = null;
  #beforeEnd = 0;
  /** How many inputs the host has said to have. The core may not have them, or have dropped them for a lost program. */
  #hostHas = 0;
  /** The host has said how much it has since `askEndAgain` was last answered. */
  #endHeard = false;
  /** Pastes written, and how many of them an answer has shown to be there: what is typed behind one takes as long as it. */
  #pastes = 0;
  #pastesThere = 0;
  /**
   * Keys and pastes written, and how many of them an answer has shown to be there. Counted, not timed: a browser's clock
   * can give a key and the question before it the same time.
   */
  #inputs = 0;
  #answeredTo = 0;
  /** Carried on, and what the page asked behind the break has no answer yet. */
  #breakOpen = false;

  /**
   * `sent`: how many records the session has sent. `ask`: a small call the core answers at once. `uploading`: whether a
   * large request, a file, may still be on its way. `everyKey`: ask behind every key without waiting for
   * the last answer.
   */
  constructor(sent: () => number, ask: () => Promise<unknown>, uploading: () => boolean, everyKey = false) {
    this.#everyKey = everyKey;
    this.#sent = sent;
    this.#ask = ask;
    this.#uploading = uploading;
  }

  /** Whether the session ended knowing what the host got: everybody concerned has been told. */
  get settled(): boolean {
    return this.#end !== null;
  }

  /** How many keys and pastes were written so far. */
  get inputs(): number {
    return this.#inputs;
  }

  /** Whether the input `nth` (1 for the first) is known to have reached the core, by an answer from behind it. */
  arrived(nth: number): boolean {
    return nth <= this.#answeredTo;
  }

  /** Whether at least the host has it. */
  onHost(nth: number): boolean {
    return nth <= Math.max(this.#answeredTo, this.#hostHas);
  }

  /**
   * Whether to ask the host once more what it has: the session has ended, and input before its end is not known to be
   * there. Not again after a try the host refused without a word about it, since it holds the session no longer.
   */
  askEndAgain(): boolean {
    const heard = this.#endHeard;
    this.#endHeard = false;
    return heard && !this.onHost(this.#beforeEnd);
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
    write: () => boolean,
    { kind, at, lineBegun }: Pick<Written, "kind" | "at" | "lineBegun">,
    { notSent, late }: InputNotices,
  ): boolean {
    // Nobody is told about these, and a session is not ended for them.
    if (kind === "pointer" || kind === "answer") return write();
    const first = this.#sent();
    const written = write();
    if (this.#sent() > first)
      this.#written.push({ nth: this.#inputs + 1, first, last: this.#sent() - 1, kind, at, lineBegun, notSent });
    if (this.#written.length > KEPT) this.#written.shift();
    if (!written) return false;
    this.#inputs += 1;
    if (kind === "paste") this.#pastes += 1;
    else {
      const behindLarge = this.#pastes > this.#pastesThere || this.#uploading();
      this.#unasked.push({ at, behindLarge, late });
    }
    if (this.#askSoon === undefined)
      this.#askSoon = setTimeout(() => {
        this.#askSoon = undefined;
        this.#question();
      }, ASK_AFTER_MS);
    return true;
  }

  /**
   * Asks the core something right behind the keys just written. It gets them in that order, so its answer says that they
   * are there: with one of them too old by then, it may have come late. Any other sign of the core would not do, since a
   * program that prints gives them all the time.
   */
  #question(): void {
    if (this.#asking || (this.#unasked.length === 0 && this.#pastes === this.#pastesThere)) return;
    this.#asking = !this.#everyKey;
    const keys = this.#unasked.splice(0);
    const pastes = this.#pastes;
    const inputs = this.#inputs;
    const resumes = this.#resumes;
    const answered = (): void => {
      this.#pastesThere = Math.max(this.#pastesThere, pastes);
      this.#answeredTo = Math.max(this.#answeredTo, inputs);
      // The answer waited out a break, not the keys: the host had them, or `endsAt` has judged them.
      if (this.#resumes !== resumes) return;
      const late = keys.filter(({ at, behindLarge }) => !behindLarge && ageMs(at) >= KEY_LATE_MS);
      for (const tell of new Set(late.map((key) => key.late))) tell();
    };
    // A connection that ends first answers nothing: `endsAt`, or the terminal's own close, says what became of the keys.
    const settled = this.#ask().then(answered, () => undefined);
    if (this.#everyKey) return;
    void settled.then(() => setTimeout(() => ((this.#asking = false), this.#question()), ASK_EVERY_MS));
  }

  /** ResumeOptions.endsAt: the first record from `received` on that holds a key pressed too long ago. */
  readonly endsAt = (received: number): number | null => {
    this.#resumes += 1;
    this.#breakOpen = true;
    // It has ended, and that was told: another try must not send the rest after all.
    if (this.#end !== null) return this.#endAt(this.#end, received);
    this.#written = this.#written.filter(({ last }) => last >= received);
    const late = this.#written.findIndex(({ kind, at }) => kind === "key" && ageMs(at) >= KEY_LATE_MS);
    const behind = late === -1 ? [] : this.#written.slice(late);
    const [first] = behind;
    if (first === undefined) return null;
    this.#end = first.first;
    this.#beforeEnd = first.nth - 1;
    this.#written = [];
    // Each terminal is told once, by its own first input that is not sent.
    const told = new Set<Written["notSent"]>();
    for (const { notSent, lineBegun } of behind)
      if (!told.has(notSent)) {
        told.add(notSent);
        notSent(lineBegun);
      }
    return this.#endAt(first.first, received);
  };

  /** Notes what the host has: with every record up to the end, all input before it is there. */
  #endAt(end: number, received: number): number {
    this.#endHeard = true;
    if (received >= end) this.#hostHas = this.#beforeEnd;
    return Math.max(end, received);
  }
}

/** The input written into each connection the store has opened. */
export const sessionInput = new WeakMap<HcConnection, SessionInput>();
