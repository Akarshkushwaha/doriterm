import { expect, test } from "bun:test";
import { joinedRows } from "./joined-rows.ts";

test("the rows of a wrapped line are that line again, blanks at a row's end included (#5540)", () => {
  const read = ["$ echo water the tomatoes", "water the tomatoes", "$ now the  beans and peas", "$"];
  expect(
    joinedRows(["$ echo water", " the", "tomatoes", "water the", "tomatoes", "$ now the", "beans and peas", "$"], read),
  ).toEqual(read);
});

test("the first row may begin inside its line, above the screen", () => {
  expect(joinedRows([" the", "tomatoes", "$"], ["$ echo water the tomatoes", "$"])).toEqual([" the tomatoes", "$"]);
});

test("the last row may end inside its line", () => {
  expect(joinedRows(["$ echo", " wat"], ["$ echo water"])).toEqual(["$ echo wat"]);
});

test("rows that are lines of their own stay so, also where another line spells them out", () => {
  const read = ["one two", "", "one", " two", "three"];
  expect(joinedRows(["one", " two", "three"], read)).toEqual(["one", " two", "three"]);
  expect(joinedRows(["four", "", "five"], read)).toEqual(["four", "", "five"]);
});
