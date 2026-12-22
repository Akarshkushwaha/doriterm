import { describe, expect, test } from "bun:test";
import { editCursor } from "./editor-cursor.ts";

describe("editCursor", () => {
  test("a pure append lands the cursor at the new end", () => {
    expect(editCursor("hi", "hi there")).toBe(8);
  });

  test("an insertion in the middle lands right after what was typed", () => {
    expect(editCursor("hillo", "hi there llo")).toBe(9);
  });

  test("a backspace lands right where the deleted character was, not the string's end", () => {
    expect(editCursor("hello", "helo")).toBe(3);
  });

  test("a committed Hangul syllable arriving as one multi-char chunk lands after it", () => {
    expect(editCursor("Message: ", "Message: 안녕")).toBe(11);
  });

  test("a deletion inside Hangul text lands at the deletion point", () => {
    expect(editCursor("안녕하세요", "안녕요")).toBe(2);
  });

  test("replacing a middle run lands after the replacement", () => {
    expect(editCursor("the cat sat", "the dog sat")).toBe(7);
  });

  test("no change returns the text's own length", () => {
    expect(editCursor("same", "same")).toBe(4);
  });

  test("clearing the composer returns zero", () => {
    expect(editCursor("gone", "")).toBe(0);
  });
});
