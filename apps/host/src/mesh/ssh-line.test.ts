import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import { LineSilence } from "./ssh-line.ts";

beforeEach(() => void jest.useFakeTimers());
afterEach(() => void jest.useRealTimers());

const S = 1_000;
function rig() {
  const silentAt: number[] = [];
  const began = performance.now();
  const line = new LineSilence(() => void silentAt.push(performance.now() - began));
  return { line, silentAt, pass: (ms: number) => void jest.advanceTimersByTime(ms) };
}

test("something written is left without a sign for 10 s: the line is silent, and not a moment earlier", () => {
  const { line, silentAt, pass } = rig();
  line.wrote();
  pass(9_999);
  expect(silentAt).toEqual([]);
  pass(1);
  expect(silentAt).toEqual([10 * S]);
});

test("output that was on its way as the key went out is no sign for it", () => {
  const { line, silentAt, pass } = rig();
  line.wrote();
  pass(10);
  line.heard();
  pass(5 * S);
  // ssh asks; that is younger than the key.
  line.wrote();
  pass(10 * S);
  expect(silentAt).toEqual([10 * S]);
});

test("a line that answers, however slowly within the 10 s, is never silent, and an idle one neither", () => {
  const { line, silentAt, pass } = rig();
  for (let round = 0; round < 20; round += 1) {
    line.wrote();
    pass(8 * S);
    line.heard();
  }
  pass(600 * S);
  expect(silentAt).toEqual([]);
});

test("typed all the time, one answer for the first key keeps none of the later ones from counting", () => {
  const { line, silentAt, pass } = rig();
  for (let key = 0; key < 30; key += 1) {
    line.wrote();
    pass(100);
  }
  // At 3 s an answer: it is a sign for what was written up to 2 s, so the oldest without one is from 2.1 s.
  line.heard();
  pass(20 * S);
  expect(silentAt).toEqual([12_100]);
});

test("ended, it says nothing more", () => {
  const { line, silentAt, pass } = rig();
  line.wrote();
  line.end();
  pass(20 * S);
  expect(silentAt).toEqual([]);
});
