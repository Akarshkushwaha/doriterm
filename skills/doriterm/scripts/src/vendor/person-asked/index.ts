// @ts-nocheck -- built from the Doriterm app's packages/protocol/src/person-asked.ts by tools/vendor-readers.ts. Do not edit.
// @bun
// ../../../packages/protocol/src/approval-rows.ts
var indent = (line) => line.length - line.trimStart().length;
var ruleAt = (line, column, char) => indent(line) === column && line.trim().length >= 10 && [...line.trim()].every((each) => each === char);
function liveDialog(lines, found) {
  const bottom = lastIndex(lines, (line) => line.trim() !== "");
  return found.find((each) => each !== undefined && each.end === bottom)?.prompt;
}
var OPTION = /^\s*([\u276F\u203A>]\s*)?(\d+)\.\s+(.+)$/;
function optionRow(line) {
  const match = OPTION.exec(line);
  return match?.[2] === undefined || match[3] === undefined ? undefined : { number: match[2], label: match[3].trim(), cursor: match[1] !== undefined };
}
var numberColumn = (line) => {
  const row = optionRow(line);
  return row === undefined ? -1 : line.indexOf(`${row.number}.`);
};
function optionRows(lines) {
  const rows = [];
  for (const line of lines) {
    const row = optionRow(line);
    const last = rows.at(-1);
    if (row !== undefined)
      rows.push(row);
    else if (last !== undefined && line.trim() === "")
      break;
    else if (last !== undefined)
      rows[rows.length - 1] = { ...last, label: `${last.label} ${line.trim()}` };
  }
  return rows;
}
function lastIndex(lines, test, from = lines.length - 1) {
  for (let index = from;index >= 0; index--)
    if (test(lines[index] ?? "", index))
      return index;
  return -1;
}
var CONTEXT_LINES = 8;
function contextAbove(lines, dialogTop, prompt) {
  const asked = lastIndex(lines, (line) => prompt.test(line), dialogTop - 1);
  return lines.slice(asked + 1, dialogTop).map((line) => line.trim()).filter((line) => line !== "" && !/^[\u2500\u2501\u254C\u2594\u2581]/.test(line)).slice(-CONTEXT_LINES);
}
function bodyText(lines) {
  const kept = lines.map((line) => line.trimEnd()).filter((line) => !/^\s*[\u2500\u254C]{10,}$/.test(line));
  const margin = Math.min(...kept.filter((line) => line !== "").map((line) => line.length - line.trimStart().length));
  return kept.map((line) => line.slice(Number.isFinite(margin) ? margin : 0)).join(`
`).replaceAll(/\n{3,}/g, `

`).replace(/^\n+/, "").replace(/\n+$/, "");
}

// ../../../packages/protocol/src/approval-claude-rows.ts
var AGENT = "Claude Code";
var CANCEL = { key: "esc", label: "Cancel" };
var ASKED = /^\u276F /;
var DIALOG_TOP = /^\s*\u2500{10,}$/;
var CHECKBOX = /^\[(.)\]\s+(.*)$/;
var CANCELS = /\besc to cancel\b/i;
var PERMISSION_HINTS = new Set([
  "esc to cancel",
  "tab to amend",
  "ctrl+e to explain",
  "enter to confirm"
]);
var permissionFooter = (line) => knownHints(line, PERMISSION_HINTS);
function knownHints(line, known) {
  const hints = line.trim().split(" \xB7 ").map((hint) => `${hint.charAt(0).toLowerCase()}${hint.slice(1)}`);
  return hints.includes("esc to cancel") && hints.every((hint) => known.has(hint));
}
var CUT_TOP = /^\s*\u2191 \d+ more lines?$/;
function cutAtTop(lines) {
  const bottom = aboveBlank(lines, lines.length);
  return [bottom, aboveBlank(lines, bottom)].some((at) => CUT_TOP.test(lines[at] ?? ""));
}
var DIALOG_ROWS = 40;
var aboveBlank = (lines, at) => lastIndex(lines, (line) => line.trim() !== "", at - 1);
var isNo = (label) => label === "No" || label.startsWith("No,");
function rowsEnd(lines) {
  const first = lines.findIndex((line) => optionRow(line) !== undefined);
  if (first === -1)
    return -1;
  const blank = lines.findIndex((line, index) => index > first && line.trim() === "");
  return blank === -1 ? lines.length - 1 : blank - 1;
}
function detailedRows(lines, blankEnds = true) {
  const rows = [];
  const columns = [];
  const first = lines.find((line) => optionRow(line) !== undefined);
  const rowColumn = first === undefined ? -1 : numberColumn(first);
  for (const line of lines) {
    const last = rows.at(-1);
    const next = last === undefined ? 1 : Number(last.number) + 1;
    const drawn = optionRow(line);
    const row = drawn !== undefined && numberColumn(line) === rowColumn && Number(drawn.number) === next ? drawn : undefined;
    if (row !== undefined) {
      const box = CHECKBOX.exec(row.label);
      rows.push(row);
      columns.push(line.length - (box?.[2] ?? row.label).length);
    } else if (last !== undefined && line.trim() === "") {
      if (blankEnds)
        break;
    } else if (last === undefined || DIALOG_TOP.test(line) || indent(line) < (columns.at(-1) ?? 0))
      continue;
    else
      last.detail = last.detail === undefined ? line.trim() : `${last.detail} ${line.trim()}`;
  }
  return rows;
}
function cursorOf(rows) {
  return rows.find((row) => row.cursor)?.number;
}
function option(row, more = {}) {
  return {
    id: row.number,
    label: row.label,
    ...row.detail === undefined ? {} : { detail: row.detail },
    keys: [row.number],
    open: [],
    declines: false,
    typed: false,
    ...more
  };
}
var rowText = (entry) => [
  `${entry.id}. ${entry.checked === undefined ? "" : entry.checked ? "[x] " : "[ ] "}${entry.label}`,
  ...entry.detail === undefined ? [] : [entry.detail]
].join(`
`);

// ../../../packages/protocol/src/approval-claude-ask.ts
var TITLE = /^ {2}Ask(?: \u00B7 | {2})\S/;
var FOOTER = new Set([
  "\u2191/\u2193 to navigate",
  "\u2190/\u2192 to switch",
  "enter to select",
  "enter to submit",
  "enter to confirm",
  "space to toggle",
  "esc to cancel"
]);
var EDITOR = / \u00B7 ctrl\+g to edit in \S+ \u00B7 /;
var MORE = /^\s+[\u2191\u2193] \d+ more$/;
var CLOSES = /^ {2}(?:\u276F {4}| {5})(?:Submit|Next)$/;
var ON_SUBMIT = /^ {2}\u276F {4}Submit$/;
var TYPED = "Type something else";
var ROW_COLUMN = 4;
var LABEL_COLUMN = 7;
function paragraph(lines, at, step) {
  let end = at;
  while ((lines[end + step] ?? "").trim() !== "")
    end += step;
  const drawn = step === 1 ? lines.slice(at, end + 1) : lines.slice(end, at + 1);
  return { end, text: drawn.map((line) => line.trim()).join(step === 1 ? "   " : " ") };
}
function dialogOf(lines) {
  const bottom = lastIndex(lines, (line) => line.trim() !== "");
  const footer = paragraph(lines, bottom, -1);
  if (bottom === -1 || !knownHints(footer.text.replace(EDITOR, " \xB7 "), FOOTER))
    return;
  const top = lastIndex(lines, (line, at) => ruleAt(line, 0, "\u2500") && TITLE.test(lines[at + 1] ?? ""), footer.end);
  if (top === -1 || lines.slice(top, bottom).some((line) => ASKED.test(line)))
    return;
  return { top, bottom, footerAt: footer.end, title: paragraph(lines, top + 1, 1) };
}
var isDialogs = (line) => line.trim() === "" || numberColumn(line) === ROW_COLUMN || CLOSES.test(line) || indent(line) >= LABEL_COLUMN;
function askInPart(lines) {
  const dialog = dialogOf(lines);
  return dialog !== undefined && lines.slice(dialog.title.end, dialog.footerAt).some((line) => MORE.test(line));
}
function askUnread(lines) {
  return dialogOf(lines) !== undefined && readAsk(lines) === undefined;
}
function readAsk(lines) {
  const dialog = dialogOf(lines);
  if (dialog === undefined)
    return;
  const { top, bottom, footerAt, title } = dialog;
  const first = lastIndex(lines, (line) => optionRow(line)?.number === "1" && numberColumn(line) === ROW_COLUMN, footerAt - 1);
  if (first <= title.end)
    return;
  const drawn = lines.slice(first, footerAt);
  if (!drawn.every(isDialogs))
    return;
  const rows = detailedRows(drawn.filter((line) => !CLOSES.test(line)), false);
  const above = lines.slice(title.end + 1, first).map((line) => line.trim()).filter((line) => line !== "");
  const tabs = /^Ask {2}/.test(title.text) ? title.text.slice(5).split(/\s{2,}/) : [];
  const review = tabs.length > 0 && rows.map((row) => row.label).join(`
`) === `Submit answers
Cancel`;
  const boxes = rows.map((row) => CHECKBOX.exec(row.label));
  const multi = boxes.some((box) => box !== null);
  const labels = rows.map((row, index) => boxes[index]?.[2] ?? row.label);
  if (above.length === 0 || !review && labels.at(-1) !== TYPED)
    return;
  if (multi !== drawn.some((line) => CLOSES.test(line)) || multi && boxes.includes(null))
    return;
  if (!review && (boxes.at(-1)?.[1] ?? " ") !== " ")
    return;
  const options = rows.flatMap((row, index) => {
    const label = labels[index] ?? row.label;
    const typed = !review && index === rows.length - 1;
    if (typed && multi)
      return [];
    const box = boxes[index] ?? null;
    return [
      option({ ...row, label }, { declines: review && label === "Cancel", typed, ...box === null ? {} : { checked: box[1] !== " " } })
    ];
  });
  const question = review ? "" : above.join(" ");
  const body = review ? above.join(`
`) : "";
  const cursor = cursorOf(rows);
  const prompt = {
    agent: AGENT,
    kind: "question",
    asks: review ? "asks to submit your answers" : "asks a question",
    question,
    command: review ? "Submit answers" : question,
    body,
    context: contextAbove(lines, top, ASKED),
    files: [],
    multi,
    options,
    ...multi ? { submit: "right" } : {},
    ...multi && tabs.length === 0 ? { confirm: "enter", ready: drawn.some((line) => ON_SUBMIT.test(line)) } : {},
    cancel: CANCEL,
    ...stepOf(tabs, review),
    ...cursor === undefined ? {} : { cursor, typing: options.some((row) => row.id === cursor && row.typed) },
    block: [title.text, question, body, ...options.map(rowText)].join(`
`)
  };
  return { prompt, end: bottom };
}
function stepOf(tabs, review) {
  if (tabs.length < 2)
    return {};
  const open = tabs.findIndex((tab) => !tab.endsWith("\u2714"));
  return {
    step: {
      index: review ? tabs.length : open + 1,
      count: tabs.length,
      titles: tabs.map((tab) => tab.replace(/\s*\u2714$/, ""))
    }
  };
}

// ../../../packages/protocol/src/approval-claude-plan.ts
var PLAN_QUESTION = /Would you like to proceed\?\s*$/;
var EXIT_PLAN_QUESTION = /^\s*Exit plan mode\?\s*$/;
var PLAN_HEADING = /^\s*(?:Here is Claude's plan:|Ready to code\?)\s*$/;
var PLAN_FILE = /\u00B7\s+(\S+\.md)(?:\s+\u00B7\s+esc to cancel)?\s*$/i;
var PLAN_TOP = /^\s*\u2594{10,}$/;
var SCROLLS = /\s[\u2191\u2193]$/;
var PLAN_TYPED = /^Tell Claude what to change\b/;
function planOf(lines, rule, border) {
  const close = aboveBlank(lines, rule);
  if (!ruleAt(lines[close] ?? "", border, "\u254C"))
    return { plan: [], top: rule };
  const open = lastIndex(lines, (line) => ruleAt(line, border, "\u254C"), close - 1);
  const heading = aboveBlank(lines, open);
  if (open === -1 || !PLAN_HEADING.test(lines[heading] ?? "") || indent(lines[heading] ?? "") !== border + 1)
    return { plan: [], top: rule };
  const top = lastIndex(lines, (line) => ruleAt(line, border, "\u2500") || PLAN_TOP.test(line), heading);
  return { plan: lines.slice(open + 1, close), top: top === -1 ? rule : top };
}
function planInPart(lines) {
  const question = lastIndex(lines, (line) => PLAN_QUESTION.test(line));
  const rule = aboveBlank(lines, question);
  const top = lastIndex(lines, (line) => PLAN_TOP.test(line), rule);
  return question !== -1 && top !== -1 && lines.slice(top, rule).some((line) => SCROLLS.test(line));
}
var planRows = (lines) => detailedRows(lines).map(({ number, cursor, label, detail }) => {
  const words = detail === undefined ? label : `${label} ${detail}`;
  const typed = PLAN_TYPED.exec(words)?.[0];
  const rest = typed === undefined ? "" : words.slice(typed.length).trim();
  return typed === undefined || rest === "" ? { number, cursor, label: words } : { number, cursor, label: typed, detail: rest };
});
function readPlan(lines) {
  const question = lastIndex(lines, (line, index) => (PLAN_QUESTION.test(line) || EXIT_PLAN_QUESTION.test(line)) && ruleAt(lines[aboveBlank(lines, index)] ?? "", indent(line) - 1, "\u2500"));
  if (question === -1)
    return;
  const below = lines.slice(question + 1, question + 1 + DIALOG_ROWS);
  const last = rowsEnd(below);
  if (last === -1)
    return;
  const rows = planRows(below.slice(0, last + 1));
  const under = below.flatMap((line, index) => index > last && line.trim() !== "" ? [index] : []);
  const words = under.map((index) => (below[index] ?? "").trim()).join(" ");
  const footer = PLAN_FILE.test(words) ? words : undefined;
  const footerAt = under.at(-1) ?? -1;
  const named = footer === undefined ? undefined : PLAN_FILE.exec(footer)?.[1];
  const file = named?.startsWith("\u2026") === true ? undefined : named;
  const rule = aboveBlank(lines, question);
  const { plan, top } = planOf(lines, rule, indent(lines[question] ?? "") - 1);
  const body = bodyText(plan.map((line) => line.trimStart()));
  if (planInPart(lines) || lines.slice(top, rule).some((line) => ASKED.test(line)))
    return;
  if (body === "" && !EXIT_PLAN_QUESTION.test(lines[question] ?? ""))
    return;
  const asked = (lines[question] ?? "").trim();
  const options = rows.map((row) => option(row, { declines: isNo(row.label), typed: PLAN_TYPED.test(row.label) }));
  const cursor = cursorOf(rows);
  const prompt = {
    agent: AGENT,
    kind: "plan",
    asks: body === "" ? "wants to leave plan mode" : "has a plan ready",
    question: asked,
    command: body === "" ? asked : body.split(`
`)[0] ?? asked,
    body,
    context: contextAbove(lines, top, ASKED),
    files: file === undefined ? [] : [file],
    multi: false,
    options,
    cancel: CANCEL,
    ...cursor === undefined ? {} : { cursor, typing: options.some((row) => row.id === cursor && row.typed) },
    block: [body, asked, ...options.map(rowText), footer?.trim() ?? ""].join(`
`)
  };
  return { prompt, end: question + 1 + (footer === undefined ? last : footerAt) };
}

// ../../../packages/protocol/src/approval-claude-question.ts
var QUESTION_FOOTER = /^\s*Enter to select\b.*\bEsc to cancel\b/i;
var TAB_ROW = /^\s*(?:\u2190\s+)?[\u2610\u2612\u2714]\s/;
var TAB = /([\u2610\u2612\u2714])\s+(.+?)(?=\s{2,}|\s*\u2192|$)/g;
var REVIEW = /^\s*Review your answers\s*$/;
var SUBMIT_QUESTION = /^\s*Ready to submit your answers\?\s*$/;
var TYPE_SOMETHING = /^Type something\b/;
var ROW_COLUMN2 = 2;
function stepOf2(tabRow, review) {
  const tabs = [...tabRow.matchAll(TAB)].map((match) => ({ mark: match[1] ?? "", title: (match[2] ?? "").trim() }));
  if (tabs.length < 2)
    return;
  const open = tabs.findIndex((tab) => tab.mark === "\u2610");
  const index = review || open === -1 ? tabs.length : open + 1;
  return { index, count: tabs.length, titles: tabs.map((tab) => tab.title) };
}
function readQuestion(lines) {
  const end = lastIndex(lines, (line) => line.trim() !== "");
  const footerAt = QUESTION_FOOTER.test(lines[end] ?? "") ? end : -1;
  const firstRow = lastIndex(lines, (line) => optionRow(line)?.number === "1" && numberColumn(line) === ROW_COLUMN2, end);
  const tabAt = lines.findIndex((line, index) => index > 0 && index < firstRow && TAB_ROW.test(line) && ruleAt(lines[index - 1] ?? "", 0, "\u2500"));
  if (firstRow === -1 || tabAt === -1)
    return;
  const top = tabAt - 1;
  const dialog = lines.slice(tabAt + 1, firstRow);
  const reviewAt = footerAt === -1 ? dialog.findIndex((line) => REVIEW.test(line)) : -1;
  const review = reviewAt !== -1;
  const questionAt = review ? dialog.findIndex((line) => SUBMIT_QUESTION.test(line)) : dialog.findIndex((line) => line.trim() !== "");
  if (questionAt === -1 || !review && footerAt === -1)
    return;
  const question = dialog.slice(questionAt).map((line) => line.trim()).filter((line) => line !== "").join(" ");
  const rows = detailedRows(lines.slice(firstRow, footerAt === -1 ? end + 1 : footerAt), false);
  const multi = rows.some((row) => CHECKBOX.test(row.label));
  const options = rows.flatMap((row) => {
    const box = CHECKBOX.exec(row.label);
    const label = box?.[2] ?? row.label;
    const typed = TYPE_SOMETHING.test(label);
    if (typed && multi)
      return [];
    return [
      option({ ...row, label }, {
        declines: review && label === "Cancel",
        typed,
        ...box === null ? {} : { checked: box[1] !== " " }
      })
    ];
  });
  if (options.length === 0)
    return;
  const step = stepOf2(lines[tabAt] ?? "", review);
  const footer = footerAt === -1 ? "" : lines[footerAt]?.trim() ?? "";
  const body = review ? bodyText(dialog.slice(reviewAt + 1, questionAt)) : "";
  const cursor = cursorOf(rows);
  const prompt = {
    agent: AGENT,
    kind: "question",
    asks: review ? "asks to submit your answers" : "asks a question",
    question,
    command: question,
    body,
    context: contextAbove(lines, top, ASKED),
    files: [],
    multi,
    options,
    ...multi ? { submit: "right" } : {},
    ...CANCELS.test(footer) ? { cancel: CANCEL } : {},
    ...step === undefined ? {} : { step },
    ...cursor === undefined ? {} : { cursor, typing: options.some((row) => row.id === cursor && row.typed) },
    block: [(lines[tabAt] ?? "").trim(), question, body, ...options.map(rowText), footer].join(`
`)
  };
  return { prompt, end };
}

// ../../../packages/protocol/src/approval-claude.ts
var TIP = /^\s*Tip:/;
var COMMAND_BAR = /^\s*\u2502(?: |$)/;
var PERMISSION_QUESTION = /^\s*Do you want to \S/;
function questionEnd(lines, at) {
  const column = indent(lines[at] ?? "");
  const end = lines.findIndex((line, index) => index >= at && line.endsWith("?"));
  return end !== -1 && lines.slice(at, end + 1).every((line) => line !== "" && indent(line) === column) ? end : -1;
}
function permissionRows(lines) {
  const first = lines.findIndex((line) => line.trim() !== "");
  const column = numberColumn(lines[first] ?? "");
  const blank = lines.findIndex((line, index) => index > first && line.trim() === "");
  const end = blank === -1 ? lines.length : blank;
  const drawn = lines.slice(first, end);
  const known = lines.slice(end).every((line) => line.trim() === "") && drawn.every((line) => optionRow(line) === undefined ? indent(line) > column : numberColumn(line) >= column);
  const rows = known && first !== -1 ? optionRows(drawn) : [];
  return rows.every((row, index) => row.number === String(index + 1)) ? rows : [];
}
function readPermission(lines) {
  const question = lastIndex(lines, (line) => PERMISSION_QUESTION.test(line));
  const asks = question === -1 ? -1 : questionEnd(lines, question);
  if (asks === -1)
    return;
  const below = lines.slice(asks + 1, asks + 1 + DIALOG_ROWS);
  const footerAt = below.findIndex((line) => permissionFooter(line));
  if (footerAt === -1)
    return;
  const rows = permissionRows(below.slice(0, footerAt));
  if (rows.length === 0)
    return;
  const border = indent(lines[question] ?? "") - 1;
  const top = lastIndex(lines, (line) => ruleAt(line, border, "\u2500"), question);
  if (top === -1)
    return;
  const body = lines.slice(top + 1, question);
  if (body.some((line) => ASKED.test(line)))
    return;
  const ownRule = (line) => ruleAt(line, border, "\u254C");
  const header = body.find((line) => line.trim() !== "" && !TIP.test(line) && !ownRule(line))?.trim() ?? "";
  const rules = body.flatMap((line, index) => ownRule(line) ? [index] : []);
  const framed = rules.length >= 2 ? body.slice((rules[0] ?? 0) + 1, rules.at(-1)) : [];
  const barred = framed.every((line) => COMMAND_BAR.test(line));
  const between = barred ? framed.map((line) => line.replace(COMMAND_BAR, "")) : framed;
  const asked = lines.slice(question, asks + 1).map((line) => line.trim()).join(" ");
  const shown = between.map((line) => line.trim()).filter((line) => line !== "").join(`
`);
  const edit = /^(Edit|Create) file$/.exec(header);
  const description = body.slice(0, rules[0] ?? body.length).filter((line) => line.trim() !== "" && !TIP.test(line)).slice(1);
  const path = description.map((line) => line.trim()).join("");
  const file = edit === null || path === "" ? undefined : path;
  const command = file ?? (shown === "" ? asked.replace(/^Do you want to /, "") : shown);
  if (command === "")
    return;
  const block = [
    ...body.filter((line) => !TIP.test(line)).map((line) => line.trim()),
    asked,
    ...rows.map((row) => `${row.number}. ${row.label}`),
    below[footerAt]?.trim() ?? ""
  ].join(`
`);
  const cursor = cursorOf(rows);
  const prompt = {
    agent: AGENT,
    kind: "permission",
    asks: /^Bash\b/.test(header) ? "wants to run" : edit?.[1] === "Edit" ? "wants to edit" : edit?.[1] === "Create" ? "wants to create" : "asks for permission",
    question: asked,
    command,
    body: bodyText(file === undefined ? description.map((line) => line.trim()) : between),
    context: contextAbove(lines, top, ASKED),
    files: file === undefined ? [] : [file],
    multi: false,
    options: rows.map((row) => option(row, { declines: isNo(row.label) })),
    cancel: CANCEL,
    ...cursor === undefined ? {} : { cursor },
    block
  };
  return { prompt, end: asks + 1 + footerAt };
}
function readClaudePrompt(lines) {
  if (cutAtTop(lines))
    return;
  return liveDialog(lines, [readQuestion(lines), readAsk(lines), readPlan(lines), readPermission(lines)]);
}

// ../../../packages/protocol/src/approval-codex-titles.ts
var RUN_ROWS = [
  /^Yes, proceed$/,
  /^Yes, and don't ask again for commands that start with `.*`$/,
  /^Yes, and allow these permissions for this session$/,
  /^Yes, and don't ask again for this command in this session$/,
  /^No, continue without running it$/,
  /^No, and tell Codex what to do differently$/
];
var NETWORK_ROWS = [
  /^Yes, just this once$/,
  /^Yes, and allow this host for this conversation$/,
  /^Yes, and allow this host in the future$/,
  /^No, and block this host in the future$/,
  /^No, continue without running it$/,
  /^No, and tell Codex what to do differently$/
];
var PATCH_ROWS = [
  /^Yes, proceed$/,
  /^Yes, and don't ask again for these files$/,
  /^No, and tell Codex what to do differently$/
];
var PERMISSION_ROWS = [
  /^Yes, grant these permissions for this turn$/,
  /^Yes, grant for this turn with strict auto review$/,
  /^Yes, grant these permissions for this session$/,
  /^No, continue without permissions$/
];
var ELICITATION_ROWS = [
  /^Yes, provide the requested info$/,
  /^No, but continue without it$/,
  /^Cancel this request$/
];
var TITLES = [
  { title: /^Would you like to (run the following command)\?$/, asks: "wants to run", rows: RUN_ROWS, command: true },
  { title: /^Would you like to (send input to the existing terminal)\?$/, asks: "asks for permission", rows: RUN_ROWS },
  { title: /^Would you like to (send input to terminal \S+)\?$/, asks: "asks for permission", rows: RUN_ROWS },
  { title: /^Do you want to (approve network access to ".+")\?$/, asks: "asks for permission", rows: NETWORK_ROWS },
  { title: /^Would you like to (grant these permissions)\?$/, asks: "asks for permission", rows: PERMISSION_ROWS },
  { title: /^Would you like to (make the following edits)\?$/, asks: "wants to edit", rows: PATCH_ROWS },
  { title: /^(\S.* needs your approval)\.$/, asks: "asks for permission", rows: ELICITATION_ROWS, message: true },
  { title: /^Would you like to (.+)\?$/, asks: "asks for permission" }
];
function titleOf(line) {
  for (const entry of TITLES) {
    const asked = entry.title.exec(line.trim())?.[1];
    if (asked !== undefined)
      return { ...entry, asked };
  }
  return;
}
var FIELD = /^(?:Thread|Environment|Reason|Permission rule|Input|Server|Description|Destination): /;
var ASKED_CELL = /^[\u2022\u25E6] (?:Running|Exploring|Interacted with|Waited for|Added|Deleted|Edited|Calling)(?:\s|$)/;
var CELL_LINE = /^(?: {2}[\u2502\u2514]| {4})/;
function headerFits(header, title, ownCell) {
  for (const [index, line] of header.entries()) {
    const text = line.trim();
    if (text.startsWith("$ "))
      return title.command === true && ownCell;
    const wrapped = index > 0 && (header[index - 1] ?? "").trim() !== "";
    if (text !== "" && !FIELD.test(text) && !wrapped && title.message !== true)
      return false;
  }
  return true;
}
function rowsFit(labels, title) {
  const rows = title.rows;
  return rows === undefined || labels.every((label) => rows.some((row) => row.test(label)));
}

// ../../../packages/protocol/src/approval-codex.ts
var AGENT2 = "Codex";
var ASKED2 = /^\u203A /;
var PERMISSION_FOOTER = /\besc to cancel\b/;
var KEYED = /^(.*\S)\s+\((\S+)\)$/;
var CUT_HEADER = /^\s*\[(?:\u2026|\.{3})\s*\d+ lines\]/;
var DESTINATION = /^Destination:\s+(.+)$/;
var QUESTION_COUNTER = /^\s*Question (\d+)\/(\d+)\b/;
var QUESTION_FOOTER2 = /\benter to submit (?:answer|all)\b/;
var INTERRUPT = /\besc to interrupt\b/;
var LABEL_DETAIL = /^(.*?\S)\s{2,}(\S.*)$/;
var NOTES = /\(tab\)\s*$/;
var NOTES_OPEN = /^\s*\u203A\s+Add notes\b/;
function questionRows(below) {
  const column = numberColumn(below[0] ?? "");
  const rows = [];
  for (const line of below) {
    const row = optionRow(line);
    const last = rows.at(-1);
    if (row !== undefined && numberColumn(line) === column && row.number === String(rows.length + 1))
      rows.push(row);
    else if (line.trim() === "" || NOTES_OPEN.test(line))
      continue;
    else if (last !== undefined && indent(line) >= column + `${last.number}. `.length)
      rows[rows.length - 1] = { ...last, label: `${last.label} ${line.trim()}` };
    else
      return;
  }
  return rows;
}
var edgeAbove = (lines, at, column) => lastIndex(lines, (line) => line.trim() !== "" && indent(line) < column, at - 1);
function readPermission2(lines) {
  const footer = lastIndex(lines, (line) => PERMISSION_FOOTER.test(line));
  const first = lastIndex(lines, (line) => optionRow(line)?.number === "1", footer);
  if (footer === -1 || first === -1)
    return;
  const rows = optionRows(lines.slice(first, footer)).map((row) => {
    const keyed = KEYED.exec(row.label);
    const label = keyed?.[1] === undefined || keyed[2] === undefined ? row.label : keyed[1];
    return { number: row.number, label, cursor: row.cursor, key: keyed?.[1] === undefined ? undefined : keyed[2] };
  });
  if (rows.length === 0)
    return;
  const column = indent(lines[footer] ?? "");
  const edge = edgeAbove(lines, first, column);
  const titles = lines.flatMap((line, index) => index > edge && index < first && indent(line) === column && titleOf(line) !== undefined ? [index] : []);
  const question = titles[0] ?? -1;
  if (question === -1)
    return;
  const ownCell = ASKED_CELL.test(lines[edge] ?? "");
  const underCell = lines.slice(edge + 1, question).every((line) => line.trim() === "" || CELL_LINE.test(line));
  const commandAt = lines.findIndex((line, index) => index > question && index < first && /^\s*\$ /.test(line));
  const heading = titles.filter((index) => index < (commandAt === -1 ? first : commandAt)).length;
  const title = titleOf(lines[question] ?? "");
  const fits = !lines.slice(question + 1, first).some((line) => CUT_HEADER.test(line)) && title !== undefined && headerFits(lines.slice(question + 1, first), title, ownCell) && rowsFit(rows.map((row) => row.label), title);
  if (!fits || !(ownCell ? underCell && heading === 1 : titles.length === 1))
    return;
  const details = lines.slice(question + 1, first).map((line) => line.trim()).filter((line) => line !== "");
  const commandLine = details.findIndex((line) => line.startsWith("$ "));
  const asked = title.asked;
  const header = commandLine === -1 ? details : details.slice(0, commandLine);
  const destination = header.map((line) => DESTINATION.exec(line)?.[1]).find((path) => path !== undefined);
  const command = commandLine !== -1 ? details.slice(commandLine).join(`
`).replace(/^\$ /, "") : destination ?? asked;
  const block = [
    lines[question]?.trim() ?? "",
    ...details,
    ...rows.map((row) => `${row.number}. ${row.label}${row.key === undefined ? "" : ` (${row.key})`}`),
    lines[footer]?.trim() ?? ""
  ].join(`
`);
  const cursor = rows.find((row) => row.cursor)?.number;
  const prompt = {
    agent: AGENT2,
    kind: "permission",
    asks: title.asks,
    question: (lines[question] ?? "").trim(),
    command,
    body: bodyText(header.filter((line) => !DESTINATION.test(line))),
    context: contextAbove(lines, question, ASKED2),
    files: destination === undefined ? [] : [destination],
    multi: false,
    options: rows.map((row) => ({
      id: row.number,
      label: row.label,
      keys: row.key === undefined ? [] : [row.key],
      open: [],
      declines: row.label.startsWith("No"),
      typed: false
    })),
    cancel: { key: "esc", label: "Cancel" },
    ...cursor === undefined ? {} : { cursor },
    block
  };
  return { prompt, end: footer };
}
function readQuestion2(lines) {
  const footerAt = lastIndex(lines, (line) => QUESTION_FOOTER2.test(line));
  const firstRow = lastIndex(lines, (line) => optionRow(line)?.number === "1", footerAt);
  if (footerAt === -1 || firstRow === -1)
    return;
  const edge = edgeAbove(lines, firstRow, indent(lines[footerAt] ?? ""));
  const counters = lines.flatMap((line, index) => index > edge && index < firstRow && QUESTION_COUNTER.test(line) ? [index] : []);
  const counterAt = counters[0] ?? -1;
  if (counters.length !== 1)
    return;
  const counter = QUESTION_COUNTER.exec(lines[counterAt] ?? "");
  const question = lines.slice(counterAt + 1, firstRow).map((line) => line.trim()).filter((line) => line !== "").join(" ");
  const below = lines.slice(firstRow, footerAt);
  const rows = questionRows(below);
  if (question === "" || rows === undefined || rows.length === 0)
    return;
  const options = rows.map((row) => {
    const split = LABEL_DETAIL.exec(row.label);
    const label = split?.[1] ?? row.label;
    const detail = split?.[2];
    const typed = detail !== undefined && NOTES.test(detail);
    return {
      id: row.number,
      label,
      ...detail === undefined ? {} : { detail },
      keys: typed ? [] : [row.number],
      open: typed ? ["tab"] : [],
      declines: false,
      typed
    };
  });
  const index = Number(counter?.[1] ?? "1");
  const count = Number(counter?.[2] ?? "1");
  const footer = (lines[footerAt] ?? "").trim();
  const cursor = rows.find((row) => row.cursor)?.number;
  const prompt = {
    agent: AGENT2,
    kind: "question",
    asks: "asks a question",
    question,
    command: question,
    body: "",
    context: contextAbove(lines, counterAt, ASKED2),
    files: [],
    multi: false,
    options,
    ...INTERRUPT.test(footer) ? { cancel: { key: "esc", label: "Interrupt" } } : {},
    ...count >= 2 ? { step: { index, count, titles: [] } } : {},
    ...cursor === undefined ? {} : { cursor },
    typing: below.some((line) => NOTES_OPEN.test(line)),
    block: [`Question ${index}/${count}`, question, ...options.map((row) => `${row.id}. ${row.label}`), footer].join(`
`)
  };
  return { prompt, end: footerAt };
}
function readCodexPrompt(lines) {
  return liveDialog(lines, [readQuestion2(lines), readPermission2(lines)]);
}

// ../../../packages/protocol/src/approval-screen.ts
var READERS = {
  "claude-code": readClaudePrompt,
  codex: readCodexPrompt
};
var hasPromptReader = (app) => Object.hasOwn(READERS, app);
function readScreenPrompt(app, screen) {
  const reader = Object.hasOwn(READERS, app) ? READERS[app] : undefined;
  return reader?.(screen.split(`
`).map((line) => line.trimEnd()));
}
var readAnyPrompts = (screen) => Object.keys(READERS).flatMap((app) => readScreenPrompt(app, screen) ?? []);
function drawnInPart(app, screen) {
  if (app !== "claude-code")
    return false;
  const lines = screen.split(`
`).map((line) => line.trimEnd());
  return cutAtTop(lines) || askInPart(lines) || planInPart(lines);
}
var cutShort = (app, screen) => hasPromptReader(app) && !drawnInPart(app, screen) && readScreenPrompt(app, screen) === undefined && screen.split(`
`).some((line) => optionRow(line) !== undefined);

// ../../../packages/protocol/src/approval-prompt.ts
var ASKING_KINDS = new Set(["permission", "question"]);
function waitsOnApproval(terminal) {
  return terminal.state === "live" && terminal.status?.state === "blocked" && ASKING_KINDS.has(terminal.status.kind);
}

// ../../../packages/protocol/src/approval-live.ts
var DIALOG_HISTORY_LINES = 500;
async function liveScreen(core, address) {
  const [terminal, screen] = await Promise.all([core.terminal(address), core.screen(address)]);
  if (!waitsOnApproval(terminal) || !cutShort(terminal.status?.app ?? "", screen))
    return { terminal, screen };
  const [now, whole] = await Promise.all([core.terminal(address), core.screen(address, DIALOG_HISTORY_LINES)]);
  return { terminal: now, screen: whole };
}

// ../../../packages/protocol/src/approval-sign-in.ts
var CODEX = /^ {2}Welcome to Codex, OpenAI's/;
var CODEX_INPUT = /^\u203A(?: |$)/;
var CLAUDE_TITLE = /^ {2}Login$/;
var CLAUDE_ASKS = /^(?:Select login method:|How do you want to sign in\?|Paste code here if prompted)$/;
function signInShown(screen) {
  const lines = screen.split(`
`).map((line) => line.trimEnd());
  const codex = lines.findLastIndex((line) => CODEX.test(line));
  if (codex !== -1 && !lines.slice(codex).some((line) => CODEX_INPUT.test(line)))
    return true;
  return lines.some((line, at) => CLAUDE_TITLE.test(line) && ruleAt(lines[at - 1] ?? "", 0, "\u2594") || indent(line) === 2 && CLAUDE_ASKS.test(line.trim()));
}

// ../../../packages/protocol/src/person-asked.ts
var CURSOR = /^\s*[\u276F\u203A]/;
var RESTS = new Set(["idle", "working", "done", "error"]);
function personAsked({ status }, screen) {
  if (signInShown(screen) || readAnyPrompts(screen).some((prompt) => prompt.kind !== "question"))
    return true;
  const waits = status != null && !RESTS.has(status.state);
  const named = !waits || status.kind === undefined || status.kind === "question";
  if (named && readScreenPrompt(status?.app ?? "", screen)?.kind === "question")
    return false;
  const lines = screen.split(`
`);
  if (waits || drawnInPart("claude-code", screen) || askUnread(lines))
    return true;
  return optionRow(lines[lastIndex(lines, (line) => CURSOR.test(line))] ?? "") !== undefined;
}
async function terminalAsksPerson(core, address) {
  const { terminal, screen } = await liveScreen(core, address);
  return personAsked(terminal, screen);
}
export {
  personAsked,
  terminalAsksPerson
};
