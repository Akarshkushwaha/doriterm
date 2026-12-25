import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import type { HcConnection } from "@doriface/client";
import type { SecureSession } from "@doriface/crypto";
import { HeldInput, HOLD_MS, type InputSink } from "../terminal/held-input.ts";
import { MachineLines } from "../terminal/machine-lines.ts";
import { typingOf, typingStates } from "../terminal/typing-state.ts";
import type { OpenConnection } from "./connect.ts";
import { wireResume } from "./resume-wiring.ts";
import { UnprovenLinks } from "./wake.ts";

// #5183: two terminals share one session. Whatever is typed and pasted into them, and however the line breaks, each
// program gets the beginning of it in order, once; and where something is missing, the person is told in that terminal.

beforeEach(() => void jest.useFakeTimers());
afterEach(() => {
  jest.useRealTimers();
  typingStates.keepOf(new Set());
});

/** Lets every answer that is due reach its reader. */
async function settle(ms = 0): Promise<void> {
  jest.advanceTimersByTime(ms);
  // oxlint-disable-next-line no-await-in-loop -- one turn of the queue after the other
  for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
}

interface Next {
  readonly arrives: number;
  readonly stays: boolean;
  /** The host holds the session no longer once it has ended. */
  readonly forgets?: boolean;
}

type Record_ =
  | {
      readonly kind: "input";
      readonly to: number;
      readonly name: number;
      readonly program: number;
      readonly breaks: number;
    }
  | { readonly kind: "question"; readonly answer: () => void; readonly fail: () => void };

/** One connection after the other to one core, with two terminals; the real wiring carries each session on. */
function shared(id: string) {
  const links = new UnprovenLinks();
  const got: number[][] = [[], []];
  /** The program each terminal runs, and the one the page's stream is for: another one until the page hears of it. */
  const runs = [0, 0];
  const knows = [0, 0];
  let breaks = 0;
  let dials = 0;
  let ended = false;
  /** Typed while the connection was away or not yet proven. */
  const waited = new Set<number>();
  /** Written to a program that had just ended, with no break in between: nobody can tell that from a command that ended it. */
  const unknowable = new Set<number>();
  const settings = { lines: new MachineLines(), machine: () => undefined, dropped: () => undefined };
  let connection = {} as HcConnection;
  let sinks: (InputSink | null)[] = [null, null];
  let records: Record_[] = [];
  let received = 0;
  let line: "up" | "away" | "ended" = "ended";
  let detach: ((reason: Error) => void) | undefined;
  let endsAt: ((from: number) => number | null) | undefined;
  /** How the next try to carry the session on goes: how much of what is sent then arrives, and whether the line stays. */
  let next: Next = { arrives: Number.POSITIVE_INFINITY, stays: true };
  let detached = false;
  let closed = false;
  const held = [0, 1].map((nth) => {
    const input = new HeldInput(
      links,
      () => connection,
      () => sinks[nth] ?? null,
      { ...settings, typing: typingOf(() => `${id}-${nth}`) },
    );
    input.watch();
    return input;
  });
  const deliver = (count: number, end = records.length): void => {
    for (let left = count; left > 0 && received < end; left -= 1) {
      const record = records[received];
      received += 1;
      if (record?.kind === "question") record.answer();
      else if (record !== undefined && runs[record.to] === record.program) got[record.to]?.push(record.name);
    }
  };
  /** The core says which programs have ended, before anything it answers next. */
  const hear = (): void => {
    for (const nth of [0, 1])
      if (knows[nth] !== runs[nth]) {
        sinks[nth] = null;
        for (const record of records)
          if (record.kind === "input" && record.to === nth && record.program === knows[nth])
            if (record.breaks === breaks && !waited.has(record.name)) unknowable.add(record.name);
        held[nth]?.programLost();
        held[nth]?.lost(held[nth].pending.splice(0), "restarted");
        attach(nth);
      }
  };
  const attach = (nth: number): void => {
    knows[nth] = runs[nth] ?? 0;
    const program = knows[nth];
    const mine = records;
    const sink: InputSink = {
      write: (data) => {
        if (records !== mine || closed || knows[nth] !== program) return false;
        mine.push({ kind: "input", to: nth, name: Number.parseInt(String(data), 10), program, breaks });
        return true;
      },
    };
    sinks[nth] = sink;
    held[nth]?.drainTo(sink);
  };
  const over = (): void => {
    line = "ended";
    closed = true;
    for (const record of records.slice(received)) if (record.kind === "question") record.fail();
    sinks = [null, null];
    for (const each of held) each.ended();
  };
  const open = (): void => {
    const mine: Record_[] = [];
    records = mine;
    received = 0;
    line = "up";
    detached = false;
    closed = false;
    connection = {
      uploading: false,
      carriedOn: () => undefined,
      call: () =>
        new Promise<void>((resolve, reject) => {
          if (records !== mine || closed) reject(new Error("closed"));
          else mine.push({ kind: "question", answer: resolve, fail: () => reject(new Error("closed")) });
        }),
    } as unknown as HcConnection;
    const secure = {
      get detached() {
        return detached;
      },
      get closed() {
        return closed;
      },
      counters: {
        get sent() {
          return mine.length;
        },
      },
      allowResume: (options: { endsAt: typeof endsAt }) => void (endsAt = options.endsAt),
      onDetached: (listener: typeof detach) => ((detach = listener), () => undefined),
      abandon: over,
      resume: async () => {
        if (next.forgets === true && ended) throw Object.assign(new Error("the host does not hold it"), { code: 4413 });
        const end = endsAt?.(received) ?? null;
        if (end !== null) {
          ended = true;
          deliver(next.arrives, end);
          throw Object.assign(new Error("a record must not be sent any more"), { code: 4413 });
        }
        line = "up";
        detached = false;
        hear();
      },
    } as unknown as SecureSession;
    wireResume(
      {
        connection,
        path: "relay",
        session: { secure, redial: async () => ((dials += 1), { close: () => undefined }) },
      } as unknown as OpenConnection,
      { resuming: () => undefined, links },
    );
    // A program that restarted meanwhile gets nothing typed for the one before it (use-terminal-attach.ts).
    for (const nth of [0, 1]) {
      if (knows[nth] !== runs[nth]) held[nth]?.lost(held[nth].pending.splice(0), "restarted");
      attach(nth);
    }
  };
  open();
  return {
    got,
    held,
    deliver: (count: number) => {
      if (line !== "up") return;
      hear();
      deliver(count);
    },
    give: (nth: number, name: number, kind: "key" | "paste") => {
      if (line !== "up" || links.has(connection)) waited.add(name);
      held[nth]?.send(`${name} `, kind);
    },
    /** The line goes away; the session is carried on as `how` says, once the time for a try has come. */
    breaks: (ms: number, how: Next) => {
      if (line !== "up") return;
      next = how;
      line = "away";
      breaks += 1;
      detached = true;
      const last = detach;
      links.start(connection);
      jest.advanceTimersByTime(ms);
      last?.(new Error("the line went away"));
    },
    over: () => {
      if (closed) return;
      links.settle(connection, false);
      over();
    },
    opens: () => {
      if (closed) open();
    },
    /** A terminal's program is lost and another one starts. The page hears of it with what the core says next. */
    restarts: (nth: number) => void (runs[nth] = (runs[nth] ?? 0) + 1),
    unknowable,
    dials: () => dials,
    holdOf: (nth: number) => typingStates.of(`${id}-${nth}`)?.hold ?? null,
  };
}

test("a paste in one terminal, cut off as a key too old in the other ends the session, is told in its own", async () => {
  const both = shared("cut");
  both.held[0]?.send("1", "paste");
  both.held[1]?.send("2");
  both.breaks(HOLD_MS + 1_000, { arrives: 0, stays: false });
  await settle(20);
  expect([both.got, both.holdOf(0)?.why, both.holdOf(1)?.why]).toEqual([[[], []], "unknown", "not sent"]);
  expect(both.dials()).toBe(4);

  // It arrives: the host says so when it is asked once more, and nothing is said about it.
  for (const [name, arrives] of [
    ["at once", Number.POSITIVE_INFINITY],
    ["one record a try", 1],
  ] as const) {
    const whole = shared(name);
    whole.held[0]?.send("1", "paste");
    whole.held[0]?.send("2", "paste");
    whole.held[1]?.send("3");
    whole.breaks(HOLD_MS + 1_000, { arrives, stays: false });
    // oxlint-disable-next-line no-await-in-loop -- one after the other
    await settle(20);
    expect([name, whole.got, whole.holdOf(0), whole.holdOf(1)?.why]).toEqual([name, [[1, 2], []], null, "not sent"]);
    // One dial for each time the host is asked.
    expect(whole.dials()).toBe(arrives === 1 ? 3 : 2);
  }
});

test("a host that does not hold the session any more is not asked again", async () => {
  const both = shared("forgets");
  both.held[0]?.send("1", "paste");
  both.held[1]?.send("2");
  both.breaks(HOLD_MS + 1_000, { arrives: 0, stays: false, forgets: true });
  await settle(20);
  expect([both.dials(), both.holdOf(0)?.why]).toEqual([2, "unknown"]);
});

test("the host has it, but the program it was for is another one by then: it is in doubt", async () => {
  const both = shared("other");
  both.held[0]?.send("1", "paste");
  both.held[1]?.send("2");
  both.restarts(0);
  both.breaks(HOLD_MS + 1_000, { arrives: Number.POSITIVE_INFINITY, stays: false });
  await settle(20);
  expect(both.holdOf(0)).toBeNull();
  both.opens();
  expect([both.got, both.holdOf(0)?.why]).toEqual([[[], []], "unknown"]);
});

test("a program lost behind the answer to a break: what waited for it is in doubt; long after, nothing is", async () => {
  const late = shared("behind");
  late.breaks(2_000, { arrives: 9, stays: true });
  late.held[0]?.send("1");
  await settle();
  // The question behind the break, and with its answer what waited.
  late.deliver(1);
  await settle();
  late.restarts(0);
  late.deliver(0);
  expect([late.got[0], late.holdOf(0)?.why]).toEqual([[], "unknown"]);

  const calm = shared("calm");
  calm.breaks(2_000, { arrives: 9, stays: true });
  await settle();
  calm.deliver(1);
  await settle(600_000);
  // The command that ends the program: it arrived, and its own answer can no longer come first.
  calm.held[0]?.send("1");
  calm.deliver(1);
  calm.restarts(0);
  calm.deliver(0);
  expect([calm.got[0], calm.holdOf(0)]).toEqual([[1], null]);
});

/** mulberry32: the same steps for the same seed. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

test("two terminals, keys, pastes and breaks in any order: nothing is missing without a word", async () => {
  for (let seed = 1; seed <= 300; seed += 1) {
    const roll = random(seed);
    const below = (limit: number): number => Math.floor(roll() * limit);
    const both = shared(`s${seed}`);
    const given: number[][] = [[], []];
    const told: boolean[] = [false, false];
    const steps: string[] = [];
    let name = 0;
    const look = (): void => {
      for (const nth of [0, 1]) if (both.holdOf(nth) !== null) told[nth] = true;
    };
    /* oxlint-disable no-await-in-loop -- the steps follow each other */
    for (let step = 0; step < 24; step += 1) {
      const nth = below(2);
      const action = below(13);
      if (action <= 4) {
        name += 1;
        if (both.holdOf(nth) === null) given[nth]?.push(name);
        both.give(nth, name, below(3) === 0 ? "paste" : "key");
        steps.push(`${nth}:${name}`);
      } else if (action <= 7) {
        const count = 1 + below(6);
        both.deliver(count);
        steps.push(`arrive ${count}`);
      } else if (action === 8) {
        const ms = [500, 3_000, HOLD_MS + 1][below(3)] ?? 0;
        const arrives = below(3) === 0 ? below(2) : Number.POSITIVE_INFINITY;
        both.breaks(ms, { arrives, stays: true });
        steps.push(`away ${ms}, then ${arrives}`);
      } else if (action === 12) {
        both.restarts(nth);
        steps.push(`${nth} restarts`);
      } else if (action === 9) {
        if (below(4) === 0) both.over();
        both.opens();
        steps.push("connection");
      } else {
        const ms = [9, 300, 1_200, HOLD_MS + 1][below(4)] ?? 0;
        await settle(ms);
        steps.push(`${ms} ms`);
      }
      await settle();
      look();
    }
    for (let turn = 0; turn < 6; turn += 1) {
      both.opens();
      both.deliver(Number.POSITIVE_INFINITY);
      await settle(1_500);
    }
    await settle(HOLD_MS + 1_500);
    both.deliver(Number.POSITIVE_INFINITY);
    await settle(20);
    look();
    for (const nth of [0, 1]) {
      const got = both.got[nth] ?? [];
      const what = { seed, nth, steps: steps.join(", "), got, given: given[nth] };
      expect({ ...what, inOrder: got.every((each, at) => at === 0 || each > (got[at - 1] ?? 0)) }).toMatchObject({
        inOrder: true,
      });
      const whole = given[nth]?.every((each) => got.includes(each) || both.unknowable.has(each)) === true;
      expect({ ...what, wholeOrTold: whole || told[nth] === true }).toMatchObject({ wholeOrTold: true });
    }
    /* oxlint-enable no-await-in-loop */
    typingStates.keepOf(new Set());
  }
});
