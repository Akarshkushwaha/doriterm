import { expect, test } from "bun:test";
import { checkFirst } from "./held-notice.tsx";
import type { Hold } from "./typing-state.ts";

const hold = (why: Hold["why"], longer = false): Hold => ({
  why,
  what: "typing",
  longer,
  since: null,
  beat: false,
  interrupt: null,
});
const OLD_LINE = "The old line may still be there. Check it before you type on.";

test("a Ctrl+C that may not have cleared the line: the notice says to check the old line, whatever else befell", () => {
  expect(checkFirst(hold("behind signal"), { lineBegun: true, clearInDoubt: true })).toBe(OLD_LINE);
  expect(checkFirst(hold("unknown"), { lineBegun: true, clearInDoubt: true })).toBe(OLD_LINE);
  expect(checkFirst(hold("unknown", true), { lineBegun: true, clearInDoubt: true })).toBe(
    `The connection was away for more than 10 seconds. ${OLD_LINE}`,
  );
});

test("without that doubt every case keeps its words", () => {
  const begun = { lineBegun: true, clearInDoubt: false };
  expect(checkFirst(hold("not sent"), begun)).toBe("The start of your line did arrive. Check it before you type on.");
  expect(checkFirst(hold("unknown"), begun)).toBe("Check the terminal before you type on.");
  expect(checkFirst(hold("not sent"), { lineBegun: false, clearInDoubt: false })).toBeNull();
});
