import { HcRpcError } from "@doriface/protocol";
import { ageMs, type Moment, momentNow, sleptSince } from "./moment.ts";

/** A typed key reaches the terminal within this of the keystroke, or the person is told that it was not sent (#5286). */
export const KEY_LATE_MS = 10_000;
/** The slowest line a paste is still given its time on, 4 KB/s: what is behind it is no sign of a stalled one before that. */
export const BYTES_PER_MS = 4;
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
  /** How many bytes were pasted; 0 for a key. */
  readonly bytes: number;
  readonly late: () => void;
}

/** A key whose question has not gone out, and how much later than a key may be its answer may come. */
interface UnaskedKey extends Pick<AskedFor, "at" | "late"> {
  readonly allowMs: number;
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
  readonly #uploading: () => boolean;
  #unasked: UnaskedKey[] = [];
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
  /** Bytes pasted, and how many of them are there: what is typed behind them takes as long. */
  #pasted = 0;
  #pastedThere = 0;

  /** `ask`: a small call the core answers at once. `news`: told of another machine's answers and silences. */
  constructor(
    ask: () => Promise<unknown>,
    uploading: () => boolean,
    everyKey: boolean,
    news?: (news: AnswerNews) => void,
  ) {
    this.#ask = ask;
    this.#uploading = uploading;
    this.#everyKey = everyKey;
    this.#news = news;
  }

  /** How much longer an answer may take for what is pasted and has none yet; a file's size is not known here. */
  #allowMs(): number {
    return this.#uploading() ? Number.POSITIVE_INFINITY : (this.#pasted - this.#pastedThere) / BYTES_PER_MS;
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
    if (input.kind === "paste") this.#pasted += input.bytes;
    else this.#unasked.push({ at: input.at, allowMs: this.#allowMs(), late: input.late });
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
    if (this.#asking || (this.#unasked.length === 0 && this.#pasted === this.#pastedThere)) return;
    this.#asking = !this.#everyKey;
    const settled = this.#put(this.#unasked.splice(0));
    if (this.#everyKey) return;
    void settled.then(() => setTimeout(() => ((this.#asking = false), this.#question()), ASK_EVERY_MS));
  }

  /** Asks once. An answer that takes long says of `keys` that they may have come late. */
  async #put(keys: readonly UnaskedKey[]): Promise<void> {
    const [pasted, last, breaks] = [this.#pasted, this.#last, this.#breaks];
    // Pasted since the keys were written: the question goes behind it, so its answer says when the paste was through.
    const nowMs = this.#allowMs();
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
    this.#pastedThere = Math.max(this.#pastedThere, pasted);
    this.arrivedTo(last);
    this.#news?.("answered");
    // The answer waited out a break, not the keys: the host had them, or the session has judged them.
    if (this.#breaks !== breaks) return;
    const late = keys.filter(({ at, allowMs }) => ageMs(at) >= KEY_LATE_MS + Math.max(allowMs, nowMs));
    for (const tell of new Set(late.map((key) => key.late))) tell();
  }

  /** Asks anew: the first question may be on a line that is gone. Time asleep was not the machine's silence. */
  #overdue(asked: Moment): void {
    void this.#put([]);
    if (!sleptSince(asked)) this.#news?.("silent");
  }
}
