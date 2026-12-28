import { AGENT, ASKED, CANCEL, cursorOf, isNo, option, permissionFooter } from "./approval-claude-rows.ts";
import {
  bodyText,
  contextAbove,
  type Found,
  indent,
  lastIndex,
  numberColumn,
  optionRow,
  type OptionRow,
  ruleAt,
  type ScreenPrompt,
} from "./approval-rows.ts";

/** The question Claude Code asks before it reads a folder it has not been trusted in. */
const TRUST_QUESTION = /^\s*(?:Trust this (?:folder|repository)\?|Do you trust the files in this folder\?)\s*$/;
/** A row of a list the agent draws without numbers: `❯ No, exit`. */
const CURSOR_ROW = /^(\s*)([❯›>])(\s+)(\S.*)$/;

type Row = OptionRow & { readonly labelCol: number };

/** One line as a row of an unnumbered list: its label column, label, and whether the cursor is on it. */
function cursorRow(line: string): Row | undefined {
  if (line.trim() === "") return undefined;
  const glyph = CURSOR_ROW.exec(line);
  if (glyph === null) return { number: "", label: line.trim(), cursor: false, labelCol: indent(line) };
  const labelCol = (glyph[1]?.length ?? 0) + (glyph[2]?.length ?? 0) + (glyph[3]?.length ?? 0);
  return { number: "", label: (glyph[4] ?? "").trim(), cursor: true, labelCol };
}

/** The numbered rows that end `between`: consecutive from 1 at the same number column, nothing after them but blanks. */
function numberedRows(between: readonly string[]): OptionRow[] | undefined {
  let end = between.length - 1;
  while (end >= 0 && (between[end] ?? "").trim() === "") end -= 1;
  if (end < 0) return undefined;
  const last = between[end] ?? "";
  if (optionRow(last) === undefined) return undefined;
  const column = numberColumn(last);
  const rows: OptionRow[] = [];
  let at = end;
  while (at >= 0 && optionRow(between[at] ?? "") !== undefined && numberColumn(between[at] ?? "") === column) {
    const row = optionRow(between[at] ?? "");
    if (row !== undefined) rows.unshift(row);
    at -= 1;
  }
  return rows.length > 0 && rows.every((row, index) => Number(row.number) === index + 1) ? rows : undefined;
}

/** The unnumbered cursor rows that end `between`: one contiguous list whose lines all start at the cursor row's column. */
function cursorRows(between: readonly string[]): Row[] | undefined {
  let end = between.length - 1;
  while (end >= 0 && (between[end] ?? "").trim() === "") end -= 1;
  if (end < 0 || optionRow(between[end] ?? "") !== undefined) return undefined;
  let paragraph = end;
  while (paragraph >= 0 && (between[paragraph] ?? "").trim() !== "") {
    if (CURSOR_ROW.test(between[paragraph] ?? "")) break;
    paragraph -= 1;
  }
  if (paragraph < 0) return undefined;
  const cursorLine = cursorRow(between[paragraph] ?? "");
  if (cursorLine === undefined || !cursorLine.cursor) return undefined;
  const column = cursorLine.labelCol;
  let start = paragraph;
  for (let at = paragraph - 1; at >= 0; at -= 1) {
    const row = cursorRow(between[at] ?? "");
    if (row === undefined || row.labelCol !== column) break;
    start = at;
  }
  const rows: Row[] = [];
  for (let at = start; at <= end; at += 1) {
    const row = cursorRow(between[at] ?? "");
    if (row === undefined || row.labelCol !== column || row.label === "") return undefined;
    rows.push(row);
  }
  return rows.filter((row) => row.cursor).length === 1 ? rows : undefined;
}

/**
 * Claude Code's trust dialog, as 2.1.356 draws it before it reads a folder not trusted yet:
 *
 *     ▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔
 *      Trust this folder?
 *
 *      /path/to/folder
 *
 *      Files here can run code without asking. Learn more
 *
 *      ❯ No, exit
 *        Yes, I trust this folder
 *
 *      enter to confirm · esc to cancel
 *
 * Older versions ask "Trust this repository?" or "Do you trust the files in this folder?" with numbered rows. The rows are
 * the last lines before the footer: numbered from 1, or an unnumbered list with the cursor on one of its rows. A numbered
 * row is picked by its number; an unnumbered one by moving the cursor to it (↑/↓) and pressing enter.
 */
export function readTrust(lines: readonly string[]): Found | undefined {
  const bottom = lastIndex(lines, (line) => line.trim() !== "");
  if (bottom === -1 || !permissionFooter(lines[bottom] ?? "")) return undefined;
  const question = lastIndex(lines, (line) => TRUST_QUESTION.test(line), bottom);
  if (question === -1) return undefined;
  const border = indent(lines[question] ?? "") - 1;
  const top = lastIndex(lines, (line) => ruleAt(line, border, "─"), question);
  if (top === -1) return undefined;
  if (lines.slice(top + 1, question).some((line) => ASKED.test(line))) return undefined;
  const between = lines.slice(question + 1, bottom);
  const numbered = numberedRows(between);
  const unnumbered = numbered === undefined ? cursorRows(between) : undefined;
  const rows = numbered ?? unnumbered;
  if (rows === undefined || rows.length === 0) return undefined;
  let rowStart = between.length - 1;
  while (rowStart >= 0 && (between[rowStart] ?? "").trim() === "") rowStart -= 1;
  rowStart = rowStart - rows.length + 1;
  const words = between.slice(0, rowStart).map((line) => line.trim()).filter((line) => line !== "");
  const folder = words.find((line) => /^(?:~|\/|[A-Za-z]:[\\/])/.test(line));
  const prose = words.filter((line) => line !== folder);
  const drawn = rows.map((row, index) => ({ ...row, number: String(index + 1) })) as OptionRow[];
  const options = drawn.map((row) => {
    const base = option(row, { declines: isNo(row.label) });
    return unnumbered === undefined ? base : { ...base, keys: [], open: ["enter"] as const };
  });
  const cursor = cursorOf(drawn);
  const asked = (lines[question] ?? "").trim();
  const prompt: ScreenPrompt = {
    agent: AGENT,
    kind: "permission",
    asks: "asks to trust this folder",
    question: asked,
    command: folder ?? asked,
    body: bodyText(prose),
    context: contextAbove(lines, top, ASKED),
    files: [],
    multi: false,
    options,
    cancel: CANCEL,
    ...(cursor === undefined ? {} : { cursor }),
    block: [asked, ...prose, ...options.map((each) => each.label), (lines[bottom] ?? "").trim()].join("\n"),
  };
  return { prompt, end: bottom };
}
