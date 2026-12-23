import { expect, spyOn, test } from "bun:test";
import { realSchedule } from "../src/bunshin/schedule.ts";

test("a wait longer than a timer can hold is cut to the longest one, never fired at once", () => {
  const timers = spyOn(globalThis, "setTimeout");
  try {
    realSchedule(30 * 86_400_000, () => undefined)();

    expect(timers.mock.calls.map(([, ms]) => ms)).toEqual([2 ** 31 - 1]);
  } finally {
    timers.mockRestore();
  }
});
