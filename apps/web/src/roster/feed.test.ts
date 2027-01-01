import { expect, test } from "bun:test";
import { REOPEN_MS, RosterFeed } from "./feed.ts";
import type { FeedLink, RosterLink } from "./link.ts";
import type { TerminalsState } from "./terminals-state.ts";

function starting() {
  const list = Promise.withResolvers<unknown>();
  const refused = Promise.withResolvers<FeedLink>();
  const never = new Promise<FeedLink>(() => {});
  const asked = { subscribes: 0 };
  const waits: { readonly run: () => void; readonly ms: number }[] = [];
  const states: TerminalsState[] = [];
  const connection = {
    closed: false,
    call: () => list.promise,
    subscribe: () => ((asked.subscribes += 1) === 1 ? refused.promise : never),
  } as unknown as RosterLink;
  const feed = new RosterFeed(
    connection,
    { terminals: (state) => states.push(state), event: () => undefined, gap: () => undefined },
    (run, ms) => {
      const wait = { run, ms };
      waits.push(wait);
      return () => void waits.splice(waits.indexOf(wait), 1);
    },
  );
  feed.start();
  return {
    feed,
    asked,
    waits,
    states,
    // The feed listens to both first, so it has acted by the time these are over.
    refuse: async () => {
      refused.reject(new Error("the core is busy"));
      await refused.promise.catch(() => undefined);
    },
    listed: async () => {
      list.resolve({ terminals: [], machines: [] });
      await list.promise;
    },
  };
}

test("a first stream that fails before the list comes is opened again once the list is in (#5761)", async () => {
  const { feed, asked, waits, states, refuse, listed } = starting();
  await refuse();
  // Without a picture it is the person who asks again (#819).
  expect(states.at(-1)).toMatchObject({ loaded: false, error: "Error: the core is busy" });
  expect(waits).toEqual([]);

  await listed();
  expect(states.at(-1)).toMatchObject({ loaded: true, error: null });
  expect(waits.map(({ ms }) => ms)).toEqual([REOPEN_MS]);
  waits[0]?.run();
  expect(asked.subscribes).toBe(2);
  feed.close();
});

test("a feed that is closed opens nothing again, whether it was waiting or not (#5583)", async () => {
  const waiting = starting();
  await waiting.refuse();
  await waiting.listed();
  waiting.feed.close();
  expect(waiting.waits).toEqual([]);

  const early = starting();
  await early.refuse();
  early.feed.close();
  await early.listed();
  expect(early.waits).toEqual([]);
});
