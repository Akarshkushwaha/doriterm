import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import type { HcConnection } from "@doriface/client";
import { HeldInput, type InputSink } from "../terminal/held-input.ts";
import { MachineLines } from "../terminal/machine-lines.ts";
import { KEY_LATE_MS, SessionInput, sessionInput } from "./session-input.ts";
import { UnprovenLinks } from "./wake.ts";

// #5286, a line that went silent: what is typed into it is sealed in the session's records and would be sent again when
// the session is carried on. The host says which records it has; from there on nothing too old may go.

beforeEach(() => void jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

/** A session that numbers its records, with terminals that write into it; `other` is what else goes out on it. */
function session() {
  let sent = 0;
  const connection = {} as HcConnection;
  const input = new SessionInput(() => sent);
  sessionInput.set(connection, input);
  const open: InputSink = { write: () => ((sent += 1), true) };
  const terminal = () => {
    const notices: string[] = [];
    const held = new HeldInput(
      new UnprovenLinks(),
      () => connection,
      () => open,
      { lines: new MachineLines(), machine: () => undefined, dropped: (why) => notices.push(why) },
    );
    held.watch();
    return { held, notices };
  };
  return { input, terminal, other: () => (sent += 1) };
}

test("keys typed 1 s and 38 s into a silence of 43 s: neither goes, and there is one notice", () => {
  const { input, terminal, other } = session();
  const { held, notices } = terminal();
  other();
  jest.advanceTimersByTime(1_000);
  held.send("x");
  jest.advanceTimersByTime(37_000);
  held.send("\r");
  jest.advanceTimersByTime(5_000);
  expect(input.endsAt(1)).toBe(1);
  expect([notices, input.settled]).toEqual([["expired"], true]);
  // The rest of the line, typed on without a pause, goes nowhere either.
  held.send("y");
  expect(held.pending).toEqual([]);
});

test("a silence of 5 s: the session is carried on with every key", () => {
  const { input, terminal } = session();
  const { held, notices } = terminal();
  held.send("l");
  held.send("s");
  jest.advanceTimersByTime(5_000);
  expect([input.endsAt(0), notices, input.settled]).toEqual([null, [], false]);
});

test("a key the host has is not told as not sent, however old it is", () => {
  const { input, terminal, other } = session();
  const { held, notices } = terminal();
  held.send("l");
  jest.advanceTimersByTime(5 * KEY_LATE_MS);
  other();
  expect([input.endsAt(1), notices]).toEqual([null, []]);
});

test("what stands before the old key still goes, and every terminal with input from there on is told once", () => {
  const { input, terminal, other } = session();
  const [first, second, third] = [terminal(), terminal(), terminal()];
  other();
  other();
  first.held.send("old");
  jest.advanceTimersByTime(KEY_LATE_MS);
  second.held.send("fresh");
  second.held.send("fresh too");
  third.held.send("answer", false);
  expect(input.endsAt(0)).toBe(2);
  expect([first.notices, second.notices, third.notices]).toEqual([["expired"], ["expired"], []]);
});

test("a paste alone is carried on after 45 s, whole", () => {
  const { input, terminal } = session();
  const { held, notices } = terminal();
  held.send("a paste", true, null);
  jest.advanceTimersByTime(45_000);
  expect([input.endsAt(0), notices]).toEqual([null, []]);
});

test("a key behind a paste that has not arrived is left as it was: the paste must not be cut off (#5183)", () => {
  const { input, terminal } = session();
  const { held, notices } = terminal();
  held.send("a paste", true, null);
  held.send("\r");
  jest.advanceTimersByTime(45_000);
  expect([input.endsAt(0), notices]).toEqual([null, []]);
  // Once the host has the paste, the key alone is judged by its age again.
  expect([input.endsAt(1), notices]).toEqual([1, ["expired"]]);
});
