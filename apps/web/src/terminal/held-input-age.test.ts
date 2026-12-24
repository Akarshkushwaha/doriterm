import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import type { HcConnection } from "@doriface/client";
import { UnprovenLinks } from "../connection/wake.ts";
import { type Dropped, HeldInput, HOLD_MS, type InputSink } from "./held-input.ts";
import { MachineLines } from "./machine-lines.ts";
import type { TerminalInput } from "./terminal-view-props.ts";

// #5286: a typed key reaches the program within HOLD_MS of the keystroke, or the person is told that it was not sent.
// The time is the key's own: not counted from when the line went, nor from when its session was given up.

beforeEach(() => void jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

const link = {} as HcConnection;

/** A terminal whose line can go away while its session is being carried on: the stream stays open, the link unproven. */
function typing() {
  const took: TerminalInput[] = [];
  const open: InputSink = { write: (data) => (took.push(data), true) };
  let sink: InputSink | null = open;
  const links = new UnprovenLinks();
  const dropped: Dropped[] = [];
  let standing = false;
  const held = new HeldInput(
    links,
    () => link,
    () => sink,
    {
      lines: new MachineLines(),
      machine: () => undefined,
      dropped: (why) => (dropped.push(why), (standing = true)),
      dismissed: () => !standing,
    },
  );
  held.watch();
  return {
    dismiss: () => {
      standing = false;
    },
    held,
    took,
    dropped,
    away: () => links.start(link),
    back: () => links.settle(link, true),
    /** The session is given up; the next one's stream takes what still waits. */
    givenUp: () => {
      links.settle(link, false);
      sink = null;
    },
    reattached: () => {
      sink = open;
      held.flush();
    },
  };
}
const line = (terminal: ReturnType<typeof typing>, text: string): void => {
  for (const key of text) terminal.held.send(key);
};

test("a short break: every key arrives once, in order, and nothing is said", () => {
  const terminal = typing();
  terminal.away();
  jest.advanceTimersByTime(3_000);
  line(terminal, "ls\r");
  jest.advanceTimersByTime(2_000);
  terminal.back();
  expect([terminal.took.join(""), terminal.dropped]).toEqual(["ls\r", []]);
  jest.advanceTimersByTime(2 * HOLD_MS);
  expect([terminal.took.join(""), terminal.dropped]).toEqual(["ls\r", []]);
});

for (const away of [45_000, 63_000, 85_000])
  test(`a line typed as the connection goes away for ${away / 1_000} s is not sent late, and the person is told once`, () => {
    const terminal = typing();
    terminal.away();
    jest.advanceTimersByTime(3_000);
    line(terminal, "make deploy\r");
    jest.advanceTimersByTime(HOLD_MS);
    expect(terminal.dropped, "told as soon as it is too late").toEqual(["expired"]);
    jest.advanceTimersByTime(away - 3_000 - HOLD_MS);
    terminal.back();
    expect([terminal.took, terminal.dropped]).toEqual([[], ["expired"]]);
  });

test("the time goes on when the session is given up: it does not start over for the next one", () => {
  const terminal = typing();
  terminal.away();
  line(terminal, "x\r");
  jest.advanceTimersByTime(6_000);
  terminal.givenUp();
  jest.advanceTimersByTime(4_000);
  terminal.reattached();
  expect([terminal.took, terminal.dropped]).toEqual([[], ["expired"]]);
});

test("a computer that slept fires no timer meanwhile: the key's age is read again before it is written", () => {
  const terminal = typing();
  terminal.away();
  line(terminal, "x\r");
  jest.setSystemTime(Date.now() + 60_000);
  terminal.back();
  expect([terminal.took, terminal.dropped]).toEqual([[], ["expired"]]);
});

test("once a key is not sent, nothing typed behind it is, its Enter included", () => {
  const terminal = typing();
  terminal.away();
  line(terminal, "rm -r ");
  jest.advanceTimersByTime(HOLD_MS - 1_000);
  line(terminal, "old");
  jest.advanceTimersByTime(1_000);
  line(terminal, " logs\r");
  jest.advanceTimersByTime(500);
  terminal.back();
  line(terminal, "\r");
  expect([terminal.took, terminal.dropped]).toEqual([[], ["expired"]]);
});

test("after a pause, what is typed anew once the line is back is sent", () => {
  const terminal = typing();
  terminal.away();
  line(terminal, "x\r");
  jest.advanceTimersByTime(HOLD_MS);
  terminal.back();
  jest.advanceTimersByTime(3_000);
  line(terminal, "ls\r");
  expect([terminal.took.join(""), terminal.dropped]).toEqual(["ls\r", ["expired"]]);
});

test("a key that was written before the line went is not told as not sent", () => {
  const terminal = typing();
  line(terminal, "ls\r");
  terminal.away();
  jest.advanceTimersByTime(3 * HOLD_MS);
  terminal.back();
  expect([terminal.took.join(""), terminal.dropped]).toEqual(["ls\r", []]);
});

/** "git pu" went before the line did; what came after it was not sent, and the line is back. */
function halfLine() {
  const terminal = typing();
  line(terminal, "git pu");
  terminal.away();
  line(terminal, "sh");
  jest.advanceTimersByTime(HOLD_MS);
  terminal.back();
  terminal.took.length = 0;
  return terminal;
}

for (const [name, enter] of [
  ["Enter", "\r"],
  ["Enter as the kitty protocol writes it", "\u001b[13u"],
  ["Enter as bytes", new Uint8Array([13])],
] as const)
  test(`${name} alone never starts input again: it would run the half line at the prompt`, () => {
    const terminal = halfLine();
    jest.advanceTimersByTime(1_000);
    terminal.held.send(enter);
    jest.advanceTimersByTime(5_000);
    terminal.held.send(enter);
    expect(terminal.took).toEqual([]);
  });

for (const key of ["\u0003", "\u001b[99;5u", new Uint8Array([3])])
  test(`Ctrl+C (${JSON.stringify(key)}) starts input again at once: it clears the half line`, () => {
    const terminal = halfLine();
    terminal.held.send(key);
    line(terminal, "ls\r");
    expect(terminal.took).toEqual([key, "l", "s", "\r"]);
  });

test("Ctrl+C while the line is still away does not reach the program later than any other key", () => {
  const terminal = typing();
  terminal.away();
  line(terminal, "x");
  jest.advanceTimersByTime(HOLD_MS);
  terminal.held.send("\u0003");
  terminal.back();
  expect(terminal.took).toEqual([]);
});

test("typing on without a pause after the line is back sends nothing, however long it goes on", () => {
  const terminal = halfLine();
  for (let at = 0; at < 10; at += 1) {
    jest.advanceTimersByTime(1_500);
    line(terminal, "x");
  }
  expect(terminal.took).toEqual([]);
});

test("dismissing the notice starts input again at once", () => {
  const terminal = halfLine();
  terminal.dismiss();
  line(terminal, "ls\r");
  expect(terminal.took.join("")).toBe("ls\r");
});

test("a paste keeps its rule: it waits for a session being carried on, and goes in its place", () => {
  const terminal = typing();
  terminal.away();
  terminal.held.send("pasted", "paste");
  jest.advanceTimersByTime(45_000);
  terminal.back();
  expect([terminal.took, terminal.dropped]).toEqual([["pasted"], []]);
});

test("a paste before a key that is not sent still goes; one behind it does not", () => {
  const terminal = typing();
  terminal.away();
  terminal.held.send("before", "paste");
  line(terminal, "x");
  terminal.held.send("behind", "paste");
  jest.advanceTimersByTime(HOLD_MS);
  terminal.back();
  expect([terminal.took, terminal.dropped]).toEqual([["before"], ["expired"]]);
});

test("after the notice was dismissed Enter alone still does not go, and the notice comes back", () => {
  const terminal = halfLine();
  terminal.dismiss();
  terminal.held.send("\r");
  expect([terminal.took, terminal.dropped]).toEqual([[], ["expired", "expired"]]);
});

test("a clock set back while a key waits does not make it young again", () => {
  jest.useRealTimers();
  const terminal = typing();
  terminal.away();
  terminal.held.send("x", "key", { wall: Date.now() + 600_000, ticks: performance.now() - HOLD_MS });
  terminal.back();
  expect([terminal.took, terminal.dropped]).toEqual([[], ["expired"]]);
});

test("a mouse moved and scrolled over a terminal whose line is away: no notice, nothing late, and it stops no key", () => {
  const terminal = typing();
  terminal.away();
  for (let at = 0; at < 45; at += 1) {
    terminal.held.send("\u001b[<64;3;4M", "pointer");
    jest.advanceTimersByTime(1_000);
  }
  const fresh = terminal.held.pending.length;
  terminal.back();
  expect([terminal.dropped, terminal.took.length <= 10, fresh > 0]).toEqual([[], true, true]);
  terminal.took.length = 0;
  line(terminal, "ls\r");
  expect(terminal.took.join("")).toBe("ls\r");
});

test("moving the mouse after a key was not sent does not put off the start of new input", () => {
  const terminal = halfLine();
  for (let at = 0; at < 6; at += 1) {
    jest.advanceTimersByTime(500);
    terminal.held.send("\u001b[<35;3;4M", "pointer");
  }
  terminal.took.length = 0;
  terminal.held.send("l");
  expect(terminal.took).toEqual(["l"]);
});
