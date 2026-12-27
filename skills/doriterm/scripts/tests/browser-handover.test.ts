import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { browserPaneApi, type Omowright } from "../src/browser-pane.ts";
import { browserZoom } from "../src/browser-zoom.ts";
import { fileJournal } from "../src/journal.ts";
import { isRaw, rawOf, type Raw } from "../src/json.ts";
import { panelsApi } from "../src/panels.ts";
import { panesApi } from "../src/panes-api.ts";
import { codeOf, fakeCore, fakeEndpoint, isPaneStream } from "./support/fake-window.ts";
import { scratchDir } from "./support/scratch.ts";

const PANE = "local/tb1/p1";
const REASON = "Sign in to the registry";

/** The app: it answers a grant with its endpoint, and a hand-over with `cut` when it is there to show it. */
const app = (port: () => number, shows = true) => {
  const keys: string[] = [];
  const answer = (holds: Raw): Raw | null => {
    const hold = rawOf(holds[PANE]);
    if (typeof hold["key"] === "string" && hold["endpoint"] === undefined) {
      keys.push(hold["key"]);
      return { ...holds, [PANE]: { ...hold, endpoint: { port: port(), app: "a1" } } };
    }
    const handover = hold["handover"];
    if (!shows || !isRaw(handover) || handover["cut"] !== undefined) return null;
    if (handover["returned"] !== undefined) return null;
    return { ...holds, [PANE]: { ...hold, handover: { ...handover, cut: "a1" } } };
  };
  return { answer, key: () => keys.at(-1) };
};

/** What Give back writes. */
const giveBack = (core: ReturnType<typeof fakeCore>): void => {
  const handover = rawOf(rawOf(rawOf(core.ui()["holds"])[PANE])["handover"]);
  core.setHolds({
    [PANE]: { kind: "agent", terminal: handover["by"], handover: { ...handover, returned: 2 } },
  });
};

const setup = (shows = true) => {
  const window = app(() => 1, shows);
  const core = fakeCore(window.answer);
  const as = (caller: string) => browserPaneApi({ rpc: core.rpc, caller, events: core.events });
  return { core, as };
};

const never: Omowright = {
  connectDoriterm: () => Promise.reject(new Error("a handed-over page was connected to")),
};

describe("handing a page to the person", () => {
  test("the person sees the reason, and the agent hears the return", async () => {
    const { core, as } = setup();
    const given = await as("t9").handOver(PANE, REASON);

    expect(given).toMatchObject({ pane: PANE, shown: true });
    expect(rawOf(core.ui()["holds"])[PANE]).toMatchObject({
      kind: "human",
      handover: { id: given.handover, by: "t9", reason: REASON },
    });

    const waiting = as("t9").waitForReturn(PANE, { handover: given.handover });
    giveBack(core);
    expect(await waiting).toMatchObject({ outcome: "returned" });
    expect(core.live()).toBe(0);
  });

  test("a connection opened before is closed, and nothing passes through it any more", async () => {
    const heard: string[] = [];
    let write = (_text: string): Promise<void> => Promise.resolve();
    const omowright: Omowright = {
      connectDoriterm: async ({ pane, browser }) => {
        const answered = Promise.withResolvers<void>();
        const stream = await browser.stream(pane, {
          onData: (bytes) => {
            heard.push(new TextDecoder().decode(bytes));
            answered.resolve();
          },
        });
        if (!isPaneStream(stream)) throw new Error("not a pane stream");
        write = (text) => stream.write(new TextEncoder().encode(`${text}\0`));
        await write('{"id":1}');
        await answered.promise;
      },
    };
    const window = app(() => endpoint.port);
    const endpoint = fakeEndpoint(window.key);
    const core = fakeCore(window.answer);
    const agent = browserPaneApi({ rpc: core.rpc, caller: "t9", events: core.events });
    try {
      await agent.connect(PANE, { omowright });
      const before = heard.length;

      await agent.handOver(PANE, REASON);

      expect(await codeOf(write('{"id":2}'))).toBe("not_reachable");
      expect(heard).toHaveLength(before);
    } finally {
      endpoint.stop();
    }
  });

  test("no agent, the one that gave it included, gets the page while the person has it", async () => {
    const { core, as } = setup();
    await as("t9").handOver(PANE, REASON);
    const held = core.ui();

    for (const caller of ["t9", "t4"]) {
      expect(await codeOf(as(caller).connect(PANE, { omowright: never }))).toBe("with_person");
      const panels = panelsApi(core.rpc, caller);
      expect(await codeOf(panels.hold(PANE))).toBe("with_person");
      expect(await codeOf(panels.release(PANE))).toBe("with_person");
      expect(await as(caller).release(PANE)).toEqual({ written: false });
    }
    expect(await codeOf(as("t4").handOver(PANE, "Pay the invoice"))).toBe("with_person");
    expect(core.ui()).toEqual(held);
  });

  test("a page the person has is neither zoomed nor closed under them, unless they asked", async () => {
    const { core, as } = setup();
    await as("t9").handOver(PANE, REASON);
    const deps = { rpc: core.rpc, journal: fileJournal(join(scratchDir(), "journal.json")) };
    const panes = panesApi(deps, panelsApi(core.rpc, "t9").focus);

    expect(await codeOf(browserZoom(deps)(PANE, 2))).toBe("with_person");
    expect(await codeOf(panes.close(PANE))).toBe("with_person");
    expect(await codeOf(panes.close(PANE, { asked: "close that page" }))).toBe("resolved");
  });

  test("a page another agent drives is not this agent's to give", async () => {
    const core = fakeCore(() => null, { [PANE]: { kind: "agent", terminal: "t1", key: "k" } });
    const agent = browserPaneApi({ rpc: core.rpc, caller: "t9", events: core.events });

    expect(await codeOf(agent.handOver(PANE, REASON))).toBe("held");
  });

  test("the same hand-over asked again is the same one: the person is asked once", async () => {
    const { as } = setup();
    const first = await as("t9").handOver(PANE, REASON);
    const again = await as("t9").handOver(PANE, REASON);

    expect(again.handover).toBe(first.handover);
  });

  test("without an app that shows it, the agent is told to say it itself", async () => {
    const { as } = setup(false);

    const given = await as("t9").handOver(PANE, REASON, { answerMs: 20 });

    expect(given.shown).toBe(false);
    expect(given.next).toContain("tell the person yourself");
  });

  test.each([
    ["two lines", "Sign in\nthen pay"],
    ["text turned around", "Sign in \u202Egro.live"],
    ["nothing", "  "],
    ["too much", "a".repeat(201)],
  ])("a reason of %s is refused before the page is given", async (_name, reason) => {
    const { core, as } = setup();

    expect(await codeOf(as("t9").handOver(PANE, reason))).toBe("usage");
    expect(core.ui()).toEqual({});
  });
});

describe("waiting for the page", () => {
  test("a return that came while nobody waited is read from the document", async () => {
    const { core, as } = setup();
    const { handover } = await as("t9").handOver(PANE, REASON);
    giveBack(core);

    expect(await as("t9").waitForReturn(PANE, { handover })).toMatchObject({ outcome: "returned" });
  });

  test("the time running out is a check-in, not an end", async () => {
    const { core, as } = setup();
    await as("t9").handOver(PANE, REASON);

    expect(await as("t9").waitForReturn(PANE, { timeoutSeconds: 0.02 })).toMatchObject({
      outcome: "with_person",
    });
    giveBack(core);
    expect(await as("t9").waitForReturn(PANE)).toMatchObject({ outcome: "returned" });
  });

  test("a pane the person closed ends the wait and leaves no hold behind", async () => {
    const { core, as } = setup();
    await as("t9").handOver(PANE, REASON);

    const waiting = as("t9").waitForReturn(PANE);
    core.setLayout({ spaces: [] });

    expect(await waiting).toMatchObject({ outcome: "closed" });
    expect(core.ui()["holds"]).toEqual({});
  });

  test("an older hand-over is not mistaken for the current one", async () => {
    const { core, as } = setup();
    const first = await as("t9").handOver(PANE, REASON);
    giveBack(core);
    await as("t9").handOver(PANE, "Press Pay");

    expect(await as("t9").waitForReturn(PANE, { handover: first.handover })).toMatchObject({
      outcome: "ended",
    });
  });

  test("a page given back is kept for the agent that gave it", async () => {
    const { core, as } = setup();
    await as("t9").handOver(PANE, REASON);
    giveBack(core);

    expect(await codeOf(as("t4").connect(PANE, { omowright: never }))).toBe("held");
    expect(await as("t9").release(PANE)).toEqual({ written: true });
  });
});
