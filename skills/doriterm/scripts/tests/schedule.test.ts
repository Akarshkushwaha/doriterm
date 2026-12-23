import { expect, spyOn, test } from "bun:test";
import { machinesApi } from "../src/machines.ts";
import { realSchedule } from "../src/schedule.ts";
import { localCore } from "./support/local-core.ts";

test("a wait longer than a timer can hold is cut to the longest one, never fired at once", () => {
  const timers = spyOn(globalThis, "setTimeout");
  try {
    realSchedule(30 * 86_400_000, () => undefined)();

    expect(timers.mock.calls.map(([, ms]) => ms)).toEqual([2 ** 31 - 1]);
  } finally {
    timers.mockRestore();
  }
});

test("a fanout limit longer than a timer can hold does not end the calls at once", async () => {
  const waited: number[] = [];
  const timers = spyOn(globalThis, "setTimeout");
  try {
    const { fulfilled } = await machinesApi(localCore().rpc).fanout(
      ["box"],
      async ({ name }) => name,
      { timeoutSeconds: 25 * 86_400 },
    );
    expect(fulfilled.map(({ value }) => value)).toEqual(["box"]);
    waited.push(...timers.mock.calls.map(([, ms]) => Number(ms)));
  } finally {
    timers.mockRestore();
  }

  expect(waited.filter((ms) => ms > 2 ** 31 - 1)).toEqual([]);
});
