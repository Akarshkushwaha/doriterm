import { expect, test } from "bun:test";
import { REOPEN_MS, RosterFeed } from "./feed.ts";
import type { FeedLink, RosterLink } from "./link.ts";
import type { TerminalsState } from "./terminals-state.ts";

test("a first stream that fails before the list comes is opened again once the list is in (#5761)", async () => {
  const list = Promise.withResolvers<unknown>();
  const refused = Promise.withResolvers<FeedLink>();
  const never = new Promise<FeedLink>(() => {});
  let subscribes = 0;
  const waits: { readonly run: () => void; readonly ms: number }[] = [];
  const states: TerminalsState[] = [];
  const connection = {
    closed: false,
    call: () => list.promise,
    subscribe: () => ((subscribes += 1) === 1 ? refused.promise : never),
  } as unknown as RosterLink;
  const feed = new RosterFeed(
    connection,
    { terminals: (state) => states.push(state), event: () => undefined, gap: () => undefined },
    (run, ms) => (waits.push({ run, ms }), () => undefined),
  );
  feed.start();
  // The feed listens to both first, so it has acted by the time each wait here is over.
  refused.reject(new Error("the core is busy"));
  await refused.promise.catch(() => undefined);
  // Without a picture it is the person who asks again (#819).
  expect(states.at(-1)).toMatchObject({ loaded: false, error: "Error: the core is busy" });
  expect(waits).toEqual([]);

  list.resolve({ terminals: [], machines: [] });
  await list.promise;
  expect(states.at(-1)).toMatchObject({ loaded: true, error: null });
  expect(waits.map(({ ms }) => ms)).toEqual([REOPEN_MS]);
  waits[0]?.run();
  expect(subscribes).toBe(2);
  feed.close();
});
