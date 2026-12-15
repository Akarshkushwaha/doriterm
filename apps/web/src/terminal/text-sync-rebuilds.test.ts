import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { swapGlobals, wtermDist } from "./wterm-gpu-fakes.ts";

/**
 * The installed (patched) @wterm/dom terminal rebuilds its hidden DOM text from the GPU-painted rows only rarely while
 * output keeps coming (#3664). Every rebuild replaces the nodes of each row the output changed (one per wide glyph for
 * Korean), and on Windows any UI Automation client makes the browser serialize them again, so a focused pane under a
 * Korean stream plus a spinner rebuilt every second and stuttered the whole machine. The text still comes current once
 * output goes quiet.
 */

const { WTerm } = (await import(join(wtermDist, "wterm.js"))) as {
  WTerm: { prototype: Record<"_scheduleTextSync", (this: object) => void> };
};

const FRAME_MS = 16;
const SPINNER_MS = 80;
const STREAM_MS = 60_000;
/** An agent's stream pauses between bursts: here 300 ms every 2 s. */
const BURST_MS = 2_000;
const PAUSE_MS = 300;
const SETTLE_MS = 400;

let restore = (): void => {};
afterEach(() => restore());

/** A clock and timers the test advances by hand. */
function fakeTime() {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; run: () => void }>();
  const advanceTo = (until: number): void => {
    for (;;) {
      const due = [...timers.entries()]
        .filter(([, timer]) => timer.at <= until)
        .toSorted((a, b) => a[1].at - b[1].at)[0];
      if (due === undefined) break;
      timers.delete(due[0]);
      now = due[1].at;
      due[1].run();
    }
    now = until;
  };
  restore = swapGlobals({
    performance: { now: () => now },
    setTimeout: (run: () => void, ms: number) => {
      const id = nextId++;
      timers.set(id, { at: now + Math.max(0, ms), run });
      return id;
    },
    clearTimeout: (id: number) => timers.delete(id),
  });
  return { advanceTo, now: () => now };
}

/** A terminal as `_scheduleTextSync` sees it: focused or not, counting its text rebuilds and when they ran. */
function terminal(focused: boolean) {
  const rebuilds: number[] = [];
  const self = {
    _textStaleSince: null,
    _textSyncTimer: null,
    element: { contains: () => focused, ownerDocument: { activeElement: {} } },
    _syncText: () => rebuilds.push(performance.now()),
  };
  return { schedule: () => WTerm.prototype["_scheduleTextSync"].call(self), rebuilds };
}

/**
 * A minute of an agent streaming Korean (a frame every 16 ms, each frame stale) in bursts, then quiet. With `spinner`,
 * a spinner keeps painting through the pauses. Each painted frame whose text is stale schedules a sync, as
 * `_renderFrame` does.
 */
function stream(focused: boolean, spinner: boolean): { rebuilds: number[]; quietAt: number } {
  const time = fakeTime();
  const pane = terminal(focused);
  for (let at = 0; at < STREAM_MS; at += FRAME_MS) {
    const paused = at % BURST_MS >= BURST_MS - PAUSE_MS;
    if (paused && !(spinner && at % SPINNER_MS < FRAME_MS)) continue;
    time.advanceTo(at);
    pane.schedule();
  }
  const quietAt = time.now();
  time.advanceTo(quietAt + 1_000);
  return { rebuilds: pane.rebuilds, quietAt };
}

test("a focused pane under a minute of Korean output and a spinner rebuilds its text at most once every 5 s", () => {
  const { rebuilds, quietAt } = stream(true, true);
  const midStream = rebuilds.filter((at) => at <= quietAt);
  expect(midStream.length).toBeLessThanOrEqual(STREAM_MS / 5_000);
  expect(midStream.length).toBeGreaterThan(0);
  // Once output goes quiet, the text comes current within the idle wait.
  const settled = rebuilds.filter((at) => at > quietAt);
  expect(settled).toHaveLength(1);
  expect((settled[0] ?? Infinity) - quietAt).toBeLessThanOrEqual(SETTLE_MS);
});

test("the pauses of a bursty stream are not taken for output going quiet", () => {
  const { rebuilds, quietAt } = stream(false, false);
  expect(rebuilds).toHaveLength(1);
  expect((rebuilds[0] ?? Infinity) - quietAt).toBeLessThanOrEqual(SETTLE_MS);
});
