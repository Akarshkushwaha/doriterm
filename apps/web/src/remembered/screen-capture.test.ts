import { expect, test } from "bun:test";
import { ghosttyWasmUrl } from "@doriface/ghostty-wasm";
import { GhosttyCore } from "@wterm/ghostty";
import { captureScreen, REMEMBERED_CLEAR, replayOf } from "./screen-capture.ts";

const [COLS, ROWS] = [20, 4];

async function grid(cols = COLS, rows = ROWS): Promise<GhosttyCore> {
  const core = await GhosttyCore.load({ wasmPath: ghosttyWasmUrl });
  core.init(cols, rows);
  return core;
}

const cells = (core: GhosttyCore): unknown[] =>
  Array.from({ length: core.getRows() * core.getCols() }, (_, at) => {
    const { char, chars, fg, bg, fgRgb, bgRgb, flags, width } = core.getCell(
      Math.floor(at / core.getCols()),
      at % core.getCols(),
    );
    return { text: chars ?? (char === 0 ? 32 : char), fg, bg, fgRgb, bgRgb, flags, width };
  });

const SAMPLES: readonly (readonly [string, string])[] = [
  ["colors and styles", "\u001b[1;31mred\u001b[0m \u001b[3;4;38;5;200;48;2;1;2;3mtrue\u001b[7mback\u001b[0m\r\nplain"],
  ["blank cells with a background", "\u001b[44m   \u001b[0m\r\n\r\nend"],
  ["wide and joined characters", "한글 e\u0301 |\r\nab"],
  ["a line that wraps", `${"x".repeat(COLS + 5)}\r\nnext`],
  ["a wide character that did not fit", `${"x".repeat(COLS - 1)}한글`],
  ["a full-screen program", "shell\u001b[?1049h\u001b[H\u001b[7m title \u001b[0m\u001b[4;1Hstatus"],
  ["a cursor left in the middle", "one\r\ntwo\u001b[1;2H"],
  ["more lines than the screen", Array.from({ length: 12 }, (_, line) => `line ${line}`).join("\r\n")],
];

test.each(SAMPLES)("%s: written back, the screen is the same", async (_, output) => {
  const [shown, drawn] = [await grid(), await grid()];
  shown.writeString(output);
  const kept = captureScreen(shown);
  drawn.writeString(replayOf(kept, ROWS));
  expect(cells(drawn)).toEqual(cells(shown));
  expect(drawn.getCursor()).toMatchObject({ row: shown.getCursor().row, col: shown.getCursor().col });
  expect(captureScreen(drawn).tail).toEqual(kept.tail);
});

test("the clear takes the screen, its history and a hidden cursor away", async () => {
  const core = await grid();
  core.writeString(`${SAMPLES[7]?.[1] ?? ""}\u001b[?25l`);
  const other = await grid();
  other.writeString(replayOf(captureScreen(core), ROWS));
  expect(other.getCursor().visible).toBe(false);
  other.writeString(REMEMBERED_CLEAR);
  expect(other.getScrollbackCount()).toBe(0);
  expect(captureScreen(other)).toMatchObject({ tail: [], cursor: { row: 0, col: 0, visible: true } });
  expect(captureScreen(other).screen.trim()).toBe("");
});
