import { describe, expect, test } from "bun:test";
import { attribute, renderAttribution, scriptSource } from "./attribution.ts";
import type { ScenarioRun } from "./measure.ts";
import type { LongFrame, ProbeRecord, SlowEvent } from "./probe.ts";

const event = (interaction: number, name: string, start: number, processing: [number, number], duration: number) =>
  ({
    interaction,
    name,
    target: "button[aria-label=Back]",
    start,
    processingStart: processing[0],
    processingEnd: processing[1],
    duration,
  }) satisfies SlowEvent;

const script = (source: string, duration: number, forcedMs = 0) => ({
  source,
  invoker: "BUTTON#back.onclick",
  invokerType: "event-listener",
  durationMs: duration,
  forcedMs,
});

const frame = (start: number, duration: number, blocking: number, scripts: LongFrame["scripts"]): LongFrame => ({
  start,
  duration,
  blocking,
  styleAndLayoutMs: 12,
  scripts,
});

describe("attribute", () => {
  test("INP splits into input delay, processing and presentation that sum to it, from the slowest interaction", () => {
    const record: ProbeRecord = {
      frames: [],
      longFrames: [],
      events: [
        event(3, "pointerdown", 100, [110, 120], 40),
        event(7, "pointerdown", 1000, [1030, 1060], 96),
        event(7, "click", 1005, [1060, 1080], 88),
        event(0, "mousemove", 0, [0, 500], 500),
      ],
    };
    const { metrics, inp } = attribute(record);
    expect(metrics).toEqual({ inpDelayMs: 30, inpProcessingMs: 50, inpPresentationMs: 16, blockingMs: 0 });
    expect(inp?.event).toBe("pointerdown");
    expect(inp?.target).toBe("button[aria-label=Back]");
  });

  test("the INP interaction is charged the scripts of the long frames it overlaps, and only those", () => {
    const record: ProbeRecord = {
      frames: [],
      longFrames: [
        frame(990, 80, 30, [script("onBack assets/router.js:120", 60, 20)]),
        frame(2000, 70, 20, [script("poll assets/git.js:9", 55)]),
      ],
      events: [event(7, "click", 1000, [1010, 1070], 96)],
    };
    const { inp, top, metrics } = attribute(record);
    expect(inp?.scripts.map((row) => row.source)).toEqual(["onBack assets/router.js:120"]);
    expect(top.map((row) => [row.source, row.durationMs, row.count])).toEqual([
      ["onBack assets/router.js:120", 60, 1],
      ["poll assets/git.js:9", 55, 1],
    ]);
    expect(metrics.blockingMs).toBe(50);
  });

  test("scripts sum by source across frames and rank by time; an engine without LoAF reports null, not zero", () => {
    const record: ProbeRecord = {
      frames: [],
      longFrames: [
        frame(0, 60, 10, [script("a x.js:1", 20, 5), script("b y.js:2", 30)]),
        frame(100, 60, 10, [script("a x.js:1", 25, 4)]),
      ],
      events: [],
    };
    expect(attribute(record).top).toEqual([
      {
        source: "a x.js:1",
        invoker: "BUTTON#back.onclick",
        invokerType: "event-listener",
        durationMs: 45,
        forcedMs: 9,
        count: 2,
      },
      {
        source: "b y.js:2",
        invoker: "BUTTON#back.onclick",
        invokerType: "event-listener",
        durationMs: 30,
        forcedMs: 0,
        count: 1,
      },
    ]);
    const bare = attribute({ frames: [], longFrames: null, events: [] });
    expect(bare.metrics).toEqual({
      inpDelayMs: null,
      inpProcessingMs: null,
      inpPresentationMs: null,
      blockingMs: null,
    });
    expect(bare.inp).toBeNull();
  });
});

describe("scriptSource", () => {
  test("a built chunk is named without its content hash, so base and candidate name the same code alike", () => {
    expect(scriptSource("http://127.0.0.1:5199/assets/push-stack-B3x_9aQz.js", "blur", 4021)).toBe(
      "blur assets/push-stack.js:4021",
    );
    expect(scriptSource("", "", -1)).toBe("(anonymous) (inline)");
  });
});

describe("renderAttribution", () => {
  test("lists, per build and scenario, the slowest round's INP phases and the scripts that took the most time", () => {
    const base = {
      scenario: "agent-back",
      build: "candidate",
      engine: "chromium",
      inpMs: 96,
      inpDelayMs: 10,
      inpProcessingMs: 60,
      inpPresentationMs: 26,
      blockingMs: 50,
    };
    const runs = [
      {
        ...base,
        round: 0,
        attribution: { inp: null, top: [{ ...script("x a.js:1", 20), count: 1 }] },
      },
      {
        ...base,
        round: 1,
        inpMs: 120,
        attribution: {
          inp: { event: "click", target: "button", scripts: [{ ...script("onBack r.js:5", 70), count: 1 }] },
          top: [{ ...script("x a.js:1", 30), count: 2 }],
        },
      },
    ] as unknown as ScenarioRun[];
    const text = renderAttribution(runs);
    expect(text).toContain(
      "| candidate | chromium | agent-back | click on button | 10 / 60 / 26 | onBack r.js:5 (70) |",
    );
    expect(text).toContain("x a.js:1 (50, 3x)");
  });
});
