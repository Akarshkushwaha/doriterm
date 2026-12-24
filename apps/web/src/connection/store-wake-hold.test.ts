import { afterEach, expect, jest, test } from "bun:test";
import type { HcConnection } from "@doriface/client";
import type { OpenConnection } from "./connect.ts";
import { type ConnectionSettings, DEFAULT_RELAY_URL, DEFAULT_SETTINGS } from "./settings.ts";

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

afterEach(() => jest.useRealTimers());

/**
 * An open connection whose calls the spec answers one at a time; an unanswered call ends as the real client ends it,
 * with the reason its signal is aborted with.
 */
function core() {
  const answers: (() => void)[] = [];
  const listeners: ((error?: Error) => void)[] = [];
  let closed = false;
  const connection = {
    hello: { core: { id: "c0re", name: "" } },
    get closed() {
      return closed;
    },
    onClose: (listener: (error?: Error) => void) => (listeners.push(listener), () => undefined),
    close: () => {
      if (closed) return;
      closed = true;
      for (const listener of listeners) listener(undefined);
    },
    call: (_method: string, _params: unknown, options: { readonly signal?: AbortSignal } = {}) =>
      new Promise((resolve, reject) => {
        answers.push(() => resolve([]));
        options.signal?.addEventListener("abort", () => reject(options.signal?.reason));
      }),
  };
  return {
    connection: connection as unknown as HcConnection,
    answer: () => answers.shift()?.(),
    closed: () => closed,
  };
}

async function turns(count = 5): Promise<void> {
  if (count === 0) return;
  await Promise.resolve();
  await turns(count - 1);
}

/** A store open on `live`, its round trip read through the seam as `srtt`. */
async function openOn(live: ReturnType<typeof core>, srtt: number | undefined) {
  const opened = (): Promise<OpenConnection> =>
    Promise.resolve({ connection: live.connection, path: "relay" as const });
  const store = new ConnectionStore(RELAY, opened, undefined, { srttOf: () => srtt });
  store.start();
  await turns();
  expect(store.state.phase).toBe("open");
  return store;
}

/** How long after a wake each of these links, whose core never answers, is dropped, to 100 ms. */
async function dropsAfter(lives: readonly ReturnType<typeof core>[]): Promise<readonly number[]> {
  const at = lives.map(() => 0);
  for (let ms = 100; ms <= 12_000; ms += 100) {
    jest.advanceTimersByTime(100);
    await turns(); // oxlint-disable-line no-await-in-loop -- one step of the clock after another
    for (const [index, live] of lives.entries()) if (live.closed() && at[index] === 0) at[index] = ms;
  }
  return at;
}

test("a wake's check waits four smoothed round trips and 500 ms, from 1.5 s to 10 s, and 10 s with no sample (#1370)", async () => {
  jest.useFakeTimers();
  const lives = [250, 1_000, 5_000, undefined].map((srtt) => ({ srtt, live: core() }));
  const stores = await Promise.all(lives.map(({ live, srtt }) => openOn(live, srtt)));
  for (const store of stores) store.retryNow();
  await turns();
  const dropped = dropsAfter(lives.map(({ live }) => live));
  for (const store of stores) store.subscribe(() => store.state.phase === "failed" && store.stop());
  expect(await dropped).toEqual([1_500, 4_500, 10_000, 10_000]);
});

test("the app's store sizes a wake's check by the connection's own measured round trip, not a fixed 10 s (#2853)", async () => {
  jest.useFakeTimers();
  const live = core();
  Object.assign(live.connection, { rtt: { srtt: 250, rttvar: 40, samples: 12 } });
  const store = new ConnectionStore(RELAY, () => Promise.resolve({ connection: live.connection, path: "relay" }));
  store.start();
  await turns();
  store.retryNow();
  await turns();
  store.subscribe(() => store.state.phase === "failed" && store.stop());
  expect(await dropsAfter([live])).toEqual([1_500]);
});

test("over a 250 ms relay a link that does not answer the wake is dropped at 1.5 s, not 10 s (#1370)", async () => {
  jest.useFakeTimers();
  const live = core();
  const store = await openOn(live, 250);
  store.retryNow();
  await turns();
  jest.advanceTimersByTime(1_499);
  await turns();
  expect(live.closed()).toBe(false);
  jest.advanceTimersByTime(1);
  await turns();
  expect(live.closed()).toBe(true);
  expect(store.state.phase).toBe("failed");
  store.stop();
});

test("the open state says the link is being proved from the wake until the core answers (#1370)", async () => {
  jest.useFakeTimers();
  const live = core();
  const store = await openOn(live, 250);
  const proving = () => (store.state.phase === "open" ? store.state.proving : "not open");
  expect(proving()).not.toBe(true);

  store.retryNow();
  expect(proving()).toBe(true);
  live.answer();
  await turns();
  expect(proving()).toBe(false);
  expect(live.closed()).toBe(false);
  store.stop();
});

test("a check that goes unanswered ends the proving with the link: the state is no longer open (#1370)", async () => {
  jest.useFakeTimers();
  const live = core();
  const store = await openOn(live, 250);
  store.retryNow();
  expect(store.state.phase === "open" && store.state.proving).toBe(true);
  jest.advanceTimersByTime(1_500);
  await turns();
  expect(store.state.phase).not.toBe("open");
  store.stop();
});
