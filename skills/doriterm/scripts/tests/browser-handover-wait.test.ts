import { describe, expect, test } from "bun:test";
import { codeOf, type fakeCore } from "./support/fake-window.ts";
import { giveBack, never, PANE, REASON, setup } from "./support/handed-window.ts";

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

  test.each([
    ["the pane", (core: ReturnType<typeof fakeCore>) => core.setLayout({ spaces: [] })],
    [
      "the pane with its hold",
      (core: ReturnType<typeof fakeCore>) => {
        core.setHolds({});
        core.setLayout({ spaces: [] });
      },
    ],
  ])("%s gone from the document is a cancelled hand-over, never a return", async (_name, goes) => {
    const { core, as } = setup();
    const { handover } = await as("t9").handOver(PANE, REASON);

    goes(core);

    expect(await as("t9").waitForReturn(PANE, { handover })).toMatchObject({
      outcome: "cancelled",
    });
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
