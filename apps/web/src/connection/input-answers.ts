import { HcRpcError } from "@doriface/protocol";
import { ageMs, type Moment, momentNow, sleptSince } from "./moment.ts";

/** A typed key reaches the terminal within this of the keystroke, or the person is told that it was not sent (#5286). */
export const KEY_LATE_MS = 10_000;
/** How long after an answer the next question may go out: a person's typing costs one small call a second at most. */
const ASK_EVERY_MS = 1_000;
/**
 * How long after a key the question goes out. The host sends the first output at once and bundles what follows for 16 ms:
 * asked right behind the key, the answer would go first and its echo wait.
 */
const ASK_AFTER_MS = 8;

/** Whether a question failed because a line is gone. Any other error comes from a core that got as far as it. */
export const saysNoLine = (error: unknown): boolean => !(error instanceof HcRpcError) || error.kind === "unavailable";

/** A key or a paste that went out. */
export interface AskedFor {
  readonly kind: "key" | "paste";
  /** The keystroke, or when it was pasted. */
  readonly at: Moment;
  /** A large request may be on its way in front of it. */
  readonly behindLarge: boolean;
  readonly late: () => void;
}

/**
 * What became of the questions to another machine. `silent`: none was answered for as long as a key may take.
 * `failed`: one came back unanswered, as when the line to the machine breaks.
 */
export type AnswerNews = "answered" | "silent" | "failed";

/**
 * Which of the keys and pastes written for one machine's core are known to have reached it: it is asked something right
 * behind them and gets both in that order. Any other sign of it would not do, since a program that prints gives them all
 * the time.
 */
export class InputAnswers {
  readonly #ask: () => Promise<unknown>;
  /** Ask behind every key without waiting for the last answer. */
  readonly #everyKey: boolean;
  readonly #news: ((news: AnswerNews) => void) | undefined;
  #unasked: AskedFor[] = [];
  #asking = false;
  #askSoon: ReturnType<typeof setTimeout> | undefined;
  /** How often the session was carried on or ended: a question from before says nothing about how long its keys took. */
  #breaks = 0;
  /**
   * The last input written for this machine, and up to which an answer has shown them to be there. Counted, not timed: a
   * browser's clock can give a key and the question before it the same time.
   */
  #last = 0;
  #answeredTo = 0;
  /** Pastes written, and how many of them are there: what is typed behind one takes as long as it. */
  #pastes = 0;
  #pastesThere = 0;

  /** `ask`: a small call the core answers at once. `news`: told of another machine's answers and silences. */
  constructor(ask: () => Promise<unknown>, everyKey: boolean, news?: (news: AnswerNews) => void) {
    this.#ask = ask;
    this.#everyKey = everyKey;
    this.#news = news;
  }

  /** A paste is not known to be there yet. */
  get #pasting(): boolean {
    return this.#pastes > this.#pastesThere;
  }

  arrived(nth: number): boolean {
    return nth <= this.#answeredTo;
  }

  /** The first `inputs` inputs are there: an answer said so that was not asked for here. */
  arrivedTo(inputs: number): void {
    this.#answeredTo = Math.max(this.#answeredTo, inputs);
  }

  broke(): void {
    this.#breaks += 1;
  }

  /** The session's input `nth` went to this machine. */
  wrote(nth: number, input: AskedFor): void {
    this.#last = nth;
    if (input.kind === "paste") this.#pastes += 1;
    else this.#unasked.push({ ...input, behindLarge: input.behindLarge || this.#pasting });
    if (this.#askSoon === undefined)
      this.#askSoon = setTimeout(() => {
        this.#askSoon = undefined;
        this.#question();
      }, ASK_AFTER_MS);
  }

  /** Asks at once, whatever is out: for whoever must know now whether the machine answers. */
  askNow(): void {
    void this.#put(this.#unasked.splice(0));
  }

  #question(): void {
    if (this.#asking || (this.#unasked.length === 0 && this.#pastes === this.#pastesThere)) return;
    this.#asking = !this.#everyKey;
    const settled = this.#put(this.#unasked.splice(0));
    if (this.#everyKey) return;
    void settled.then(() => setTimeout(() => ((this.#asking = false), this.#question()), ASK_EVERY_MS));
  }

  /** Asks once. An answer that takes long says of `keys` that they may have come late. */
  async #put(keys: readonly AskedFor[]): Promise<void> {
    const [pastes, last, breaks, behindPaste] = [this.#pastes, this.#last, this.#breaks, this.#pasting];
    const asked = momentNow();
    const overdue = this.#news === undefined ? undefined : setTimeout(() => this.#overdue(asked), KEY_LATE_MS);
    try {
      await this.#ask();
    } catch (error) {
      // A connection that ends answers nothing: its end says what became of the keys.
      if (saysNoLine(error)) return this.#news?.("failed");
      // Any other error is an answer: the core got as far as the question.
    } finally {
      clearTimeout(overdue);
    }
    this.#pastesThere = Math.max(this.#pastesThere, pastes);
    this.arrivedTo(last);
    this.#news?.("answered");
    // The answer waited out a break, not the keys: the host had them, or the session has judged them.
    if (this.#breaks !== breaks) return;
    // A paste written behind a key and before its question holds up the answer, not the key.
    if (behindPaste) return;
    const late = keys.filter(({ at, behindLarge }) => !behindLarge && ageMs(at) >= KEY_LATE_MS);
    for (const tell of new Set(late.map((key) => key.late))) tell();
  }

  /** Asks anew: the first question may be on a line that is gone. Time asleep was not the machine's silence. */
  #overdue(asked: Moment): void {
    void this.#put([]);
    if (!sleptSince(asked)) this.#news?.("silent");
  }
}
