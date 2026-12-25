import { expect, test } from "bun:test";
import { LineLostReader } from "./line-lost.ts";

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const LOST = "\u0018\r\u001b[0m\u001b[2K[line to b lost; reconnecting...]";
const REPAINT = "\u0018\u001b[!p\u001b[H\u001b[2J$ ";
const read = (...chunks: readonly string[]) => {
  const reader = new LineLostReader();
  return chunks.map((chunk) => reader.read(bytes(chunk), "b"));
};

test("the core's sentence is found alone, behind output, before the repaint, and in two parts", () => {
  expect(read(LOST)).toEqual(["last"]);
  expect(read(`ls\r\n${LOST}`)).toEqual(["last"]);
  expect(read(`ls\r\n${LOST}${REPAINT}`)).toEqual(["earlier"]);
  for (let at = 1; at < LOST.length; at += 1) expect(read(LOST.slice(0, at), LOST.slice(at))).toEqual([null, "last"]);
  expect(read(LOST, REPAINT, LOST)).toEqual(["last", null, "last"]);
});

test("the sentence names the terminal's own machine", () => {
  const reader = new LineLostReader();
  expect([reader.read(bytes(LOST), "studio"), reader.read(bytes(LOST.replace(" b ", " studio ")), "studio")]).toEqual([
    null,
    "last",
  ]);
});

for (const [what, text] of [
  ["the words without the core's escapes", "[line to b lost; reconnecting...]"],
  ["the words in a log", "12:03 \u001b[2K[line to b lost; reconnecting...]\r\n"],
  ["another machine's name", LOST.replace(" b ", " c ")],
  ["other words, as another version of the core may use", LOST.replace("lost", "down")],
  ["a program that cancels a sequence", `\u0018${"x".repeat(200)}`],
] as const) {
  test(`${what}: not taken for it`, () => {
    expect(read(text, "more")).toEqual([null, null]);
  });
}
