import { afterEach, expect, test } from "bun:test";
import { GlyphWarmup } from "./glyph-warmup.ts";
import { swapGlobals } from "./wterm-gpu-fakes.ts";

let restore = (): void => {};
afterEach(() => restore());

let fonts = 0;

/** A warmup on a fake element, in a font of its own so no other case has laid its characters out already. */
function warmup(): { readonly warm: GlyphWarmup; readonly scheduled: unknown[] } {
  const font = `monospace-${(fonts += 1)}`;
  restore = swapGlobals({ getComputedStyle: () => ({ fontSize: "13px", fontFamily: font }) });
  const scheduled: unknown[] = [];
  const element = { dataset: {} } as unknown as HTMLElement;
  return {
    warm: new GlyphWarmup(
      element,
      () => null,
      (work) => void scheduled.push(work),
    ),
    scheduled,
  };
}

/** `text`'s bytes `at` bytes into a larger buffer: output arrives as part of a frame, rarely at a word boundary. */
function bytesAt(text: string, at: number): Uint8Array {
  const encoded = new TextEncoder().encode(text);
  const frame = new Uint8Array(at + encoded.length + 3);
  frame.set(encoded, at);
  return frame.subarray(at, at + encoded.length);
}

test("a wide character is queued wherever it sits in a chunk, however the chunk lines up and however short it is", () => {
  for (const text of ["한", "a한", "abcdefgh한", "한abcdefgh", "abcdefghij日k"]) {
    for (let at = 0; at < 4; at++) {
      const { warm, scheduled } = warmup();
      warm.note(bytesAt(text, at));
      expect({ text, at, scheduled: scheduled.length }).toEqual({ text, at, scheduled: 1 });
    }
  }
});

test("output without a wide character, accented letters included, queues nothing", () => {
  for (const text of ["a", "ab", "plain build output\r\n", "café crème brûlée, naïve résumé\r\n"]) {
    for (let at = 0; at < 4; at++) {
      const { warm, scheduled } = warmup();
      warm.note(bytesAt(text, at));
      expect({ text, at, scheduled: scheduled.length }).toEqual({ text, at, scheduled: 0 });
    }
  }
});
