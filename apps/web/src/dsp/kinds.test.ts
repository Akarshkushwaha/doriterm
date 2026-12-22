import { describe, expect, test } from "bun:test";
import { buttonTooltip, isGfmTableHead, isTableSeparatorRow, tableColumnAlign, tableRowCells } from "./kinds.tsx";

describe("tableRowCells", () => {
  test("splits a piped row into trimmed cells, dropping the leading and trailing pipe", () => {
    expect(tableRowCells("| a | b | c |")).toEqual(["a", "b", "c"]);
  });

  test("keeps an escaped pipe inside a cell instead of splitting on it", () => {
    expect(tableRowCells("| a\\|b | c |")).toEqual(["a|b", "c"]);
  });

  test("tolerates missing outer pipes", () => {
    expect(tableRowCells("a | b")).toEqual(["a", "b"]);
  });
});

describe("tableColumnAlign", () => {
  test("reads left, right, center and no alignment from a separator cell's colons", () => {
    expect(tableColumnAlign("---")).toBeUndefined();
    expect(tableColumnAlign(":---")).toBe("left");
    expect(tableColumnAlign("---:")).toBe("right");
    expect(tableColumnAlign(":---:")).toBe("center");
  });
});

describe("isTableSeparatorRow", () => {
  test("accepts a row of only dashes and colons, rejects ordinary text", () => {
    expect(isTableSeparatorRow("| --- | :--- | ---: | :---: |")).toBe(true);
    expect(isTableSeparatorRow("| a | b |")).toBe(false);
    expect(isTableSeparatorRow("|  |")).toBe(false);
  });
});

describe("isGfmTableHead", () => {
  test("accepts a header and separator with the same cell count", () => {
    expect(isGfmTableHead("| a | b |", "| --- | --- |")).toBe(true);
  });

  test("rejects a separator row whose cell count does not match the header, per the GFM spec", () => {
    expect(isGfmTableHead("| a | b |", "| --- |")).toBe(false);
    expect(isGfmTableHead("a | b", "---")).toBe(false);
  });

  test("rejects a non-separator second line regardless of cell count", () => {
    expect(isGfmTableHead("| a | b |", "| x | y |")).toBe(false);
  });
});

describe("buttonTooltip", () => {
  test("prefers the disabled reason, then the title, then the label with keycaps", () => {
    expect(buttonTooltip({ text: "Undo", disabled: "Nothing to undo", title: "Undo", keys: ["z"] }, ["Z"])).toBe(
      "Nothing to undo",
    );
    expect(buttonTooltip({ text: "Save", title: "Save file", keys: ["r"] }, ["R"])).toBe("Save file");
    expect(buttonTooltip({ text: "Save", keys: ["r"] }, ["R"])).toBe("Save  R");
    expect(buttonTooltip({ text: "Save", keys: ["cmd", "enter"] }, ["⌘", "⏎"])).toBe("Save  ⌘+⏎");
    expect(buttonTooltip({ text: "Save", disabled: true }, [])).toBeUndefined();
    expect(buttonTooltip({ text: "Save" }, [])).toBeUndefined();
  });
});
