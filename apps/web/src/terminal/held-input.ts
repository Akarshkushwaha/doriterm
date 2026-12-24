import type { HcConnection, TerminalStream } from "@doriface/client";
import {
  ageMs,
  type InputKind,
  type InputNotices,
  KEY_LATE_MS,
  type Moment,
  momentNow,
  sessionInput,
} from "../connection/session-input.ts";
import type { UnprovenLinks } from "../connection/wake.ts";
import type { MachineLines } from "./machine-lines.ts";
import type { TerminalInput } from "./terminal-view-props.ts";

/** Where input goes: the open stream, which answers false once it is no longer open. */
export interface InputSink {
  /** `person`: the person typed it, not the terminal answering a program's query (#2794). */
  write(data: TerminalInput, person: boolean): boolean;
}

/**
 * A stream as the sink of a terminal's input: the person's input goes as typed input, and the terminal's own answers as
 * automatic input (AUTOMATIC_INPUT where the core takes it, else DATA), which the core never counts as the person typing.
 */
export function streamSink(stream: Pick<TerminalStream, "write" | "writeAutomatic">): InputSink {
  return { write: (data, person) => (person ? stream.write(data) : stream.writeAutomatic(data)) };
}

/** One input waiting to be written, with whether the person typed it: the mark lives and goes with the input. */
export interface HeldEntry {
  readonly data: TerminalInput;
  readonly person: boolean;
  readonly kind: InputKind;
  /** The keystroke, or when it was pasted or answered. */
  readonly at: Moment;
}

/**
 * How long input waits before it is dropped: never sent stale (#1489, #2003). A typed key's time is its own, from the
 * keystroke (#5286); a paste's and an answer's starts once its stream, link or machine's line is known to be down.
 */
export const HOLD_MS = KEY_LATE_MS;
/**
 * How long the person must have typed nothing before a key is taken for new input after one was not sent: the rest of a
 * line must not run without its beginning. As long as after a closed terminal (use-type-ahead.ts).
 */
export const FRESH_START_MS = 2_000;
/** The most input, in bytes, that waits; more is dropped rather than sent late (#1489, #2003). */
export const HOLD_BYTES = 4096;

/** Why input that waited was dropped. `unconfirmed`: what was written before it may not have arrived either. */
export type Dropped = "expired" | "overflow" | "unconfirmed";

/** The added machine a terminal is on: while its line is down, input waits for it instead of being lost (#1489). */
export interface MachineHold {
  readonly lines: MachineLines;
  /** Retire the old viewer before the queue drains. Its replacement is writable after the attach reply. */
  readonly renewViewer?: () => void;
  /** The terminal's added machine by name; undefined for a terminal on the machine the page is connected to. */
  readonly machine: () => string | undefined;
  /**
   * Input that waited was dropped, none of it sent (`unconfirmed` comes also when none waited); `machine` is the added
   * machine it waited for, if any.
   */
  readonly dropped: (why: Dropped, machine: string | undefined) => void;
  /** Typed input went out, but the line stalled and may have delivered it too late; nothing was dropped. */
  readonly cameLate?: () => void;
  /** Whether the person has dismissed the notice of what was not sent; absent, only a pause starts input again. */
  readonly dismissed?: () => boolean;
}

const encoder = new TextEncoder();
const sizeOf = ({ data }: HeldEntry): number => (typeof data === "string" ? encoder.encode(data).length : data.length);

const textOf = (data: TerminalInput): string => (typeof data === "string" ? data : new TextDecoder().decode(data));
/** Enter alone, in the legacy encoding and the kitty one: it would run what already stands at the prompt. */
const ENTER: ReadonlySet<string> = new Set(["\r", "\n", "\r\n", "\u001b[13u", "\u001b[13;1u", "\u001b[13;1:1u"]);
/** Ctrl+C in both encodings: it clears a half-typed line. */
const INTERRUPT: ReadonlySet<string> = new Set(["\u0003", "\u001b[99;5u", "\u001b[99;5:1u"]);

/**
 * One terminal's typed input, written in the order typed (#1370), Ctrl+C included, whatever it waited for (#2303). A
 * Ctrl+C typed after a command is there to cancel it: sent first, it would reach an idle prompt and the command would
 * then run. In order, the worst case is keys meant for the shell reaching a program still running, as on a local
 * terminal.
 *
 * Every input joins `pending` and leaves it only when a write took it, so none is written twice. It is written at once
 * unless the view's link is being proved after a wake: then it waits until the link answers, and goes to the same stream;
 * a link that does not answer is dropped, and what waited goes to the next stream with the reattach.
 *
 * Input for a terminal whose added machine's line is down waits too, since hc drops it while keeping the stream open
 * (#1489). Whatever it waits for (a stream after a drop, a link being proved, a machine's line) the wait is the same
 * (#2003): past HOLD_BYTES, or HOLD_MS after the link is known to be down, what waits is dropped, and the view says it
 * was not sent. HOLD_MS is the input's, not its cause's: a machine's line back while the stream is still down keeps the
 * time already waited (#2303). A link being proved is not known down: its check has its own deadline
 * (WAKE_PROBE_MAX_MS), and HOLD_MS starts if it fails.
 *
 * A typed key is bound more tightly (#5286): it is written within HOLD_MS of the keystroke or not at all, whatever it
 * waits for, a link being proved or a session being carried on included. Its age is read again right before the write,
 * since no timer fires while the computer sleeps. Once a key is not sent, nothing typed behind it is, so a program never
 * gets a line with its beginning missing: see {@link FRESH_START_MS}.
 */
export class HeldInput {
  /** Typed and not written yet, oldest first: no stream was open, the link was being proved, or the machine was away. */
  readonly pending: HeldEntry[] = [];
  /** True while a drain is inside sink.write, so a release that fires from there does not take a byte twice (#1490). */
  #flushing = false;
  readonly #links: UnprovenLinks;
  readonly #connection: () => HcConnection;
  readonly #sink: () => InputSink | null;
  readonly #hold: MachineHold | undefined;
  /** Bytes waiting, and the drop due once HOLD_MS has passed; none while nothing waits. */
  #heldBytes = 0;
  /** Fires when the oldest typed key waiting is HOLD_MS old. */
  #aging: ReturnType<typeof setTimeout> | undefined;
  /** Set from a key not sent until input starts again: when the person last typed. */
  #stoppedAt: Moment | null = null;
  #expiry: ReturnType<typeof setTimeout> | undefined;
  /** The added machine the due drop waits for; undefined when it waits for this terminal's own stream (#2266 review 3). */
  #expiryFor: string | undefined;

  constructor(links: UnprovenLinks, connection: () => HcConnection, sink: () => InputSink | null, hold?: MachineHold) {
    this.#links = links;
    this.#connection = connection;
    this.#sink = sink;
    this.#hold = hold;
  }

  /** Input sent now would be written at once: a stream is open and proven, the machine is here, nothing waits. */
  ready(): boolean {
    return (
      this.pending.length === 0 &&
      this.#sink() !== null &&
      !this.#links.has(this.#connection()) &&
      this.#awayMachine() === undefined
    );
  }

  /** `at`: the keystroke, when it was not just now. */
  send(data: TerminalInput, kind: InputKind = "key", at: Moment = momentNow()): void {
    if ((kind === "key" || kind === "paste") && this.#stopped(data)) return;
    const entry = { data, person: kind !== "answer", kind, at };
    if (this.ready()) {
      this.pending.push(entry);
      return this.flush();
    }
    this.#wait(this.#awayMachine(), entry);
    if (!this.#links.has(this.#connection())) this.flush();
  }

  /**
   * The connection ended and the person's last input may not have arrived (HcConnection.arrived). It is not written again,
   * and what waited after it is not written either: the program could get a command with a hole in it.
   */
  unconfirmed(): void {
    this.#stoppedAt ??= momentNow();
    this.#drop("unconfirmed", undefined);
  }

  /**
   * Drops the first typed key that has waited HOLD_MS and all input behind it, and says so.
   */
  #dropLate(): void {
    // A click or a scroll that comes late is wrong, too, and nothing to tell anybody.
    const fresh = this.pending.filter(({ kind, at }) => kind !== "pointer" || ageMs(at) < HOLD_MS);
    if (fresh.length < this.pending.length) this.pending.splice(0, Infinity, ...fresh);
    const late = this.pending.findIndex(({ kind, at }) => kind === "key" && ageMs(at) >= HOLD_MS);
    if (late === -1) return;
    this.#stoppedAt ??= momentNow();
    this.pending.splice(late);
    if (this.pending.length === 0) this.#release();
    else this.#heldBytes = this.pending.reduce((bytes, entry) => bytes + sizeOf(entry), 0);
    this.#hold?.dropped("expired", this.#awayMachine());
  }

  /** After a key was not sent, whether this one is not sent either; the notice of the first stands for them all. */
  #stopped(data: TerminalInput): boolean {
    const last = this.#stoppedAt;
    if (last === null) return false;
    const text = textOf(data);
    const dismissed = this.#hold?.dismissed?.() === true;
    const starts =
      !ENTER.has(text) && (dismissed || (this.ready() && (INTERRUPT.has(text) || ageMs(last) >= FRESH_START_MS)));
    this.#stoppedAt = starts ? null : momentNow();
    // The notice stands for as long as something is not sent.
    if (!starts && dismissed) this.#hold?.dropped("expired", this.#awayMachine());
    return !starts;
  }

  /** Writes what waits until the stream refuses one; the refused input stays first in line for the next stream. */
  flush(): void {
    const sink = this.#sink();
    if (sink === null || this.#awayMachine() !== undefined) return;
    // A release can fire from inside sink.write - the link proving, or a machine's line coming back - before the loop
    // has shifted the byte that write just took. Draining again from there would take the same byte twice (#1490).
    if (this.#flushing) return;
    this.#flushing = true;
    try {
      for (this.#dropLate(); ; this.#dropLate()) {
        const [next] = this.pending;
        if (next === undefined || !this.#write(sink, next)) break;
        this.pending.shift();
      }
    } finally {
      this.#flushing = false;
    }
    if (this.pending.length === 0) return this.#release();
    // A write the stream refused (it closed during that write) leaves input waiting like any other (#2266 review).
    this.#rewait();
  }

  /** Hands what waits to a stream that has just opened, in order; what it refuses is not kept (use-terminal-attach.ts). */
  drainTo(sink: InputSink): void {
    this.#dropLate();
    for (const entry of this.pending.splice(0)) this.#write(sink, entry);
  }

  /** Writes one input, noted in its session by when its key was pressed: a resume must not send that late either. */
  #write(sink: InputSink, { data, person, kind, at }: HeldEntry): boolean {
    const write = (): boolean => sink.write(data, person);
    const session = sessionInput.get(this.#connection());
    return session === undefined ? write() : session.write(write, { kind, at }, this.#notices);
  }

  /** What became of input already written; when the host never got it, nothing typed behind it is sent either. */
  readonly #notices: InputNotices = {
    notSent: () => {
      this.#stoppedAt ??= momentNow();
      this.#release();
      this.pending.length = 0;
      this.#hold?.dropped("expired", undefined);
    },
    late: () => this.#hold?.cameLate?.(),
  };

  /** Writes what waited once this view's link is proved or its machine is back; returns the cleanup for the view. */
  watch(): () => void {
    const proved = this.#links.subscribe((connection, proven) => {
      if (connection !== this.#connection()) return;
      if (proven) this.flush();
      else if (this.pending.length > 0) this.#expireIn(undefined);
    });
    const lines = this.#hold?.lines.subscribe((connection) => {
      if (connection === this.#connection() && this.#awayMachine() === undefined) this.#back();
    });
    return () => {
      proved();
      lines?.();
      this.#release();
      clearTimeout(this.#aging);
    };
  }

  /** The terminal's added machine while its line is down, as last read; undefined otherwise. */
  #awayMachine(): string | undefined {
    const machine = this.#hold?.machine();
    if (machine === undefined || this.#hold?.lines.down(this.#connection(), machine) !== true) return undefined;
    return machine;
  }

  /** Input that cannot be written now waits, in the order typed; a wait drained by a reattach starts afresh. */
  #wait(machine: string | undefined, entry: HeldEntry): void {
    if (this.pending.length === 0) this.#release();
    this.#heldBytes += sizeOf(entry);
    if (this.#heldBytes > HOLD_BYTES) return this.#drop("overflow", machine);
    this.pending.push(entry);
    if (machine !== undefined || this.#sink() === null) this.#expireIn(machine);
    this.#age();
  }

  /** Books the drop of the oldest typed key waiting, if one waits. */
  #age(): void {
    clearTimeout(this.#aging);
    const oldest = this.pending.find(({ kind }) => kind === "key");
    if (oldest === undefined) return;
    this.#aging = setTimeout(
      () => {
        this.#dropLate();
        this.#age();
      },
      Math.max(0, HOLD_MS - ageMs(oldest.at)),
    );
  }

  /** What waits is dropped HOLD_MS from now, unless a drop is already due; it says what it waited for by then. */
  #expireIn(machine: string | undefined): void {
    if (this.#expiry !== undefined) return;
    this.#expiry = setTimeout(() => this.#drop("expired", this.#expiryFor), HOLD_MS);
    this.#expiryFor = machine;
  }

  /**
   * The machine's line is back, and what waited goes out in the order typed. If it still cannot, it waits on as input
   * for this terminal does: timed only while no stream is open (#2266 review), and then within the time it has already
   * waited, not a fresh HOLD_MS (#2303).
   */
  #back(): void {
    // Only a drop started for a machine's line is this return's to change: another machine's change is not.
    if (this.#expiry === undefined || this.#expiryFor === undefined) return;
    // The core announces a connected machine before it reattaches that machine's viewers (#4113).
    // The old stream accepts writes in this gap but forwards them to the dead line.
    if (this.pending.length > 0 && this.#sink() !== null) this.#hold?.renewViewer?.();
    // The stream is down too: the drop already due stays, now in this terminal's words. A stream that is open (a link
    // being proved, or one that takes it now) has no drop due: the check, or the write, settles it.
    if (this.#sink() === null) this.#expiryFor = undefined;
    else this.#release();
    this.#rewait();
    if (!this.#links.has(this.#connection())) this.flush();
  }

  /** What waits, after its cause changed: counted again, and timed, in this terminal's words, only while no stream is open. */
  #rewait(): void {
    this.#heldBytes = this.pending.reduce((bytes, entry) => bytes + sizeOf(entry), 0);
    if (this.#heldBytes > HOLD_BYTES) return this.#drop("overflow", undefined);
    if (this.#sink() === null) this.#expireIn(undefined);
  }

  #drop(why: Dropped, machine: string | undefined): void {
    this.#release();
    if (this.pending.some(({ kind }) => kind === "key")) this.#stoppedAt ??= momentNow();
    const lost = this.pending.splice(0).length;
    // A reattach may have taken what waited already; then nothing was lost here.
    if (lost > 0 || why !== "expired") this.#hold?.dropped(why, machine);
  }

  #release(): void {
    clearTimeout(this.#expiry);
    this.#expiry = undefined;
    this.#expiryFor = undefined;
    this.#heldBytes = 0;
  }
}
