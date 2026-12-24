import { describe, expect, test } from "bun:test";
import { catchUp } from "./history-backfill.ts";

const numbered = (from: number, to: number): string[] =>
  Array.from({ length: Math.max(0, to - from + 1) }, (_, index) => `l-${from + index}`);

const ROWS = 26;
const screenAt = (last: number): string[] => numbered(last - ROWS + 1, last);
/** The view left off with its first 180 lines in its history, the rest of them on its screen. */
const LEFT_OFF = { history: numbered(1, 180), screen: numbered(181, 206) };
const size = { cols: 97, rows: ROWS + 1 };

/** A core that goes on printing: each read, its two calls together, finds it at the next of `moments` (last line printed). */
function printingCore(moments: readonly number[], screenOf: (last: number) => readonly string[] = screenAt) {
  let calls = 0;
  return {
    reads: () => calls / 2,
    call: async (_method: "terminal.read", { lines }: { readonly lines: number }) => {
      const last = moments[Math.min(Math.floor(calls / 2), moments.length - 1)] ?? 0;
      calls += 1;
      const history = numbered(1, last - ROWS);
      const above = lines === 0 ? [] : history.slice(-lines);
      return {
        text: [...above, ...screenOf(last), ""].join("\n"),
        complete: true,
        how: lines === 0 ? "screen" : "history",
      };
    },
  };
}

const linesOf = (found: Awaited<ReturnType<typeof catchUp>>): readonly string[] =>
  "lines" in found ? found.lines : [];

/** What a reattach adds when the screen was painted at `painted`, and what follows it on the screen. */
async function joined(core: ReturnType<typeof printingCore>, painted: number) {
  const found = await catchUp(core as never, "t1", LEFT_OFF, Promise.resolve(screenAt(painted)), {
    terminal: size,
    size,
  });
  return { kind: found.kind, lines: [...linesOf(found), ...screenAt(painted)] };
}

describe("a history read that crosses the repaint", () => {
  test.each([1, 2, 5, 26, 40, 400])(
    "lines printed after the read and before the paint are there, once: %i",
    async (between) => {
      const core = printingCore([400, 400 + between + 3]);
      expect(await joined(core, 400 + between)).toEqual({ kind: "recovered", lines: numbered(181, 400 + between) });
    },
  );

  test("so they are when the view's place took both reads to find", async () => {
    const core = printingCore([1_000, 1_000, 1_008]);
    expect(await joined(core, 1_005)).toEqual({ kind: "recovered", lines: numbered(181, 1_005) });
  });

  test.each([0, 1, 5, 26, 40])(
    "a read that is not older than the paint is not made again: %i lines newer",
    async (later) => {
      const core = printingCore([400 + later, 900]);
      expect(await joined(core, 400)).toEqual({ kind: "recovered", lines: numbered(181, 400) });
      expect(core.reads()).toBe(1);
    },
  );

  test("output that begins between the read and the paint is there too", async () => {
    const core = printingCore([206, 212]);
    const found = await catchUp(core as never, "t1", LEFT_OFF, Promise.resolve(screenAt(211)), {
      terminal: size,
      size,
    });
    expect([...linesOf(found), ...screenAt(211)]).toEqual(numbered(181, 211));
    expect(found.kind).toBe("recovered");
  });

  test("a screen drawn over between the two is read once more, loses nothing and is not said to", async () => {
    // A program that keeps a status line on its screen: the paint never looks like a read.
    const core = printingCore([400, 401, 402, 403], (last) => ["working", ...screenAt(last).slice(1)]);
    const painted = ["still working", ...screenAt(400).slice(1)];
    const found = await catchUp(core as never, "t1", LEFT_OFF, Promise.resolve(painted), { terminal: size, size });
    expect(found.kind).toBe("recovered");
    expect(linesOf(found).slice(0, 194)).toEqual(numbered(181, 374));
    expect(core.reads()).toBe(2);
  });

  test("when the core cannot be read a second time, what was read is added and lines are said to be missing", async () => {
    const core = printingCore([400]);
    let reads = 0;
    const once = {
      call: async (method: "terminal.read", params: { readonly lines: number }) => {
        reads += 1;
        if (reads > 2) throw new Error("closed");
        return core.call(method, params);
      },
    };
    const found = await catchUp(once as never, "t1", LEFT_OFF, Promise.resolve(screenAt(410)), {
      terminal: size,
      size,
    });
    expect(found).toEqual({ kind: "gap", lines: numbered(181, 374) });
  });
});
