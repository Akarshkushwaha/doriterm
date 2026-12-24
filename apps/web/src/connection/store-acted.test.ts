import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import type { HcConnection } from "@doriface/client";
import { ASK_AGAIN_MS, QUIET_AFTER_ACT_MS } from "./acted-check.ts";
import type { OpenConnection } from "./connect.ts";
import { type ConnectionSettings, DEFAULT_RELAY_URL, DEFAULT_SETTINGS } from "./settings.ts";
import { UnprovenLinks } from "./wake.ts";
import { WAKE_PROBE_MAX_MS, WAKE_PROBE_MIN_MS } from "./wake-probe.ts";

// store.ts builds the app's store from localStorage as it loads; bun has none, so an empty one stands in for that load.
Object.assign(globalThis, { localStorage: { getItem: () => null, setItem: () => undefined } });
const { ConnectionStore } = await import("./store.ts");
Reflect.deleteProperty(globalThis, "localStorage");

const RELAY: ConnectionSettings = {
  ...DEFAULT_SETTINGS,
  mode: "relay",
  relayUrl: DEFAULT_RELAY_URL,
  hostId: "h0st",
  hostKey: "k3y",
};
/** An echo, or any other frame, back on a healthy line. */
const ECHO_MS = 100;

/** The page's monotonic clock, moved with the fake timers, which leave performance.now() alone. */
let clock = 0;

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

/** An open line and what happens on it; `session`: whether it can be carried on over a new socket. */
async function openLine({ session = true, answers = true, links = new UnprovenLinks() } = {}) {
  const asked: string[] = [];
  const drops: string[] = [];
  const line = { heardAt: clock, answers, uploading: false };
  const connection = {
    hello: { core: { id: "c0re", name: "" } },
    rtt: { srtt: 40 },
    closed: false,
    get heardAt() {
      return line.heardAt;
    },
    get uploading() {
      return line.uploading;
    },
    onClose: () => () => undefined,
    close: () => void drops.push("closed"),
    call: (method: string, _params: unknown, options: { readonly signal?: AbortSignal } = {}) => {
      asked.push(method);
      return new Promise((resolve, reject) => {
        options.signal?.addEventListener("abort", () => reject(options.signal?.reason));
        if (!line.answers) return;
        setTimeout(() => {
          line.heardAt = clock;
          resolve({});
        }, ECHO_MS);
      });
    },
  } as unknown as HcConnection;
  const secure = {
    closed: false,
    detached: false,
    allowResume: () => undefined,
    onDetached: () => () => undefined,
    lost: (reason: Error) => (drops.push(reason.name), true),
    abandon: () => undefined,
  };
  const opened = { connection, path: "relay", ...(session ? { session: { secure, redial: () => undefined } } : {}) };
  const open = () => Promise.resolve(opened as unknown as OpenConnection);
  const store = new ConnectionStore(RELAY, open, undefined, { links }, () => clock);
  store.start();
  await pass(0);
  expect(store.state.phase).toBe("open");
  return { store, connection, line, asked, drops };
}

/** Moves the clock in small steps and lets what became due settle in between, as a page does. */
async function pass(ms: number): Promise<void> {
  const step = Math.min(ms, 50);
  clock += step;
  jest.advanceTimersByTime(step);
  for (let turn = 0; turn < 8; turn += 1) await Promise.resolve(); // oxlint-disable-line no-await-in-loop -- in order
  if (ms > step) await pass(ms - step);
}

test("a line that goes silent is asked 2 s after a person acts, and dropped when the question stays unanswered", async () => {
  const { store, connection, asked, drops } = await openLine({ answers: false });
  store.acted(connection);
  await pass(QUIET_AFTER_ACT_MS - 50);
  expect(asked).toEqual([]);
  await pass(50);
  expect(asked).toEqual(["server.status"]);
  await pass(WAKE_PROBE_MIN_MS - 50);
  expect(drops).toEqual([]);
  await pass(50);
  expect(drops).toEqual(["WakeProbeUnansweredError"]);
  store.stop();
});

test("a line that went silent in the middle of typing is asked 2 s after the first key nothing followed", async () => {
  const { store, connection, line, asked } = await openLine({ answers: false });
  store.acted(connection);
  await pass(ECHO_MS);
  line.heardAt = clock;
  await pass(900);
  store.acted(connection);
  await pass(QUIET_AFTER_ACT_MS + 1_000);
  expect(asked).toEqual(["server.status"]);
  store.stop();
});

test("a healthy line is never asked while what a person does is answered, and nothing runs once they stop", async () => {
  const { store, connection, line, asked } = await openLine();
  const atRest = jest.getTimerCount();
  for (let key = 0; key < 40; key += 1) {
    store.acted(connection);
    await pass(ECHO_MS); // oxlint-disable-line no-await-in-loop -- one key after another
    line.heardAt = clock;
    await pass(150); // oxlint-disable-line no-await-in-loop -- as above
  }
  await pass(QUIET_AFTER_ACT_MS * 2);
  expect(asked).toEqual([]);
  expect(jest.getTimerCount()).toBeLessThanOrEqual(atRest);
  store.stop();
});

test("a program that hides what is typed costs one question in 10 s, and never the line", async () => {
  const { store, connection, asked, drops } = await openLine();
  for (let at = 0; at < 30_000; at += 500) {
    store.acted(connection);
    await pass(500); // oxlint-disable-line no-await-in-loop -- one key after another
  }
  expect(asked.length).toBeGreaterThan(0);
  expect(asked.length).toBeLessThanOrEqual(30_000 / ASK_AGAIN_MS + 1);
  expect(drops).toEqual([]);
  store.stop();
});

test("a question that waits behind an upload is late, not lost: signs of life keep the line (#5063)", async () => {
  const { store, connection, line, asked, drops } = await openLine({ answers: false });
  line.uploading = true;
  store.acted(connection);
  await pass(QUIET_AFTER_ACT_MS);
  expect(asked).toHaveLength(1);
  // Credit for 64 KiB every 4 s, as at 128 kbit/s, for longer than any question may wait.
  for (let credit = 0; credit < 10; credit += 1) {
    line.heardAt = clock;
    await pass(4_000); // oxlint-disable-line no-await-in-loop -- one after another
  }
  expect(drops).toEqual([]);
  // The upload's line dies: the same question gives up one wait later.
  await pass(WAKE_PROBE_MAX_MS * 2);
  expect(drops).toEqual(["WakeProbeUnansweredError"]);
  store.stop();
});

test("a line whose session cannot be carried on is left to its heartbeat", async () => {
  const { store, connection, asked } = await openLine({ session: false, answers: false });
  store.acted(connection);
  await pass(30_000);
  expect(asked).toEqual([]);
  store.stop();
});

test("a stopped store asks nothing any more", async () => {
  const { store, connection, asked } = await openLine({ answers: false });
  store.acted(connection);
  store.stop();
  await pass(30_000);
  expect(asked).toEqual([]);
});

test("what was typed while the line was asked waits for the session, which carries on: it is not told as lost", async () => {
  const links = new UnprovenLinks();
  const told: boolean[] = [];
  links.subscribe((_, proven) => told.push(proven));
  const { store, connection, drops } = await openLine({ answers: false, links });
  store.acted(connection);
  await pass(QUIET_AFTER_ACT_MS);
  expect(links.has(connection)).toBe(true);
  await pass(WAKE_PROBE_MIN_MS);
  expect(drops).toEqual(["WakeProbeUnansweredError"]);
  // The keys before the question are in the session and arrive with it, so the ones after it must too.
  expect(links.has(connection)).toBe(true);
  expect(told).toEqual([]);
  store.stop();
});
