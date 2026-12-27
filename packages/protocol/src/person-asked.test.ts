import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";
import type { Status } from "./__generated__/hc-api.ts";
import { personAsked } from "./person-asked.ts";
import { CODEX_PROMPT_SCREEN } from "./testing/approval-screens.ts";
import * as prompts from "./testing/prompt-screens.ts";

const RECORDED = `${import.meta.dir}/testing/claude-screens`;
const recorded = readdirSync(RECORDED);
const screen = (name: string) => readFileSync(`${RECORDED}/${name}`, "utf8");
const claude = (fields: Partial<Status> = {}): Status => ({
  app: "claude-code",
  state: "blocked",
  kind: "question",
  ...fields,
});
const asked = (status: Status | null, text: string) => personAsked({ status }, text);

/** Everything an agent may say of itself, true or not. */
const WORDS: readonly (Status | null)[] = [
  null,
  claude(),
  claude({ kind: "permission" }),
  { app: "claude-code", state: "idle" },
  { app: "claude-code", state: "working" },
  { app: "codex", state: "blocked", kind: "question" },
  { app: "omo", state: "blocked", kind: "question" },
  { app: "omo", state: "working" },
];

describe("a permission or a plan on the screen", () => {
  const files = recorded.filter((name) => !/-question-(single|multiple)|-ask-(steps|boxes|submit|typed)/.test(name));

  test.each(files)("%s is for a person, whatever the agent says of itself", (name) => {
    expect(WORDS.map((status) => asked(status, screen(name)))).toEqual(WORDS.map(() => true));
  });

  test("also with no cursor drawn on its rows, whole or in part", () => {
    for (const name of ["200x120-bash-1lines-no-phone-yet", "36x23-bash-30lines-question-first"]) {
      const text = screen(`2.1.356-${name}.txt`).replaceAll("❯", " ");
      expect(WORDS.map((status) => asked(status, text))).toEqual(WORDS.map(() => true));
    }
  });

  test("so is Codex's, and Claude Code's of earlier versions", () => {
    for (const text of [
      CODEX_PROMPT_SCREEN,
      prompts.CLAUDE_EDIT_SCREEN,
      prompts.CLAUDE_CREATE_SCREEN,
      prompts.CLAUDE_PLAN_SCREEN,
      prompts.CLAUDE_BASH_311_SCREEN,
    ])
      expect(WORDS.map((status) => asked(status, text))).toEqual(WORDS.map(() => true));
  });
});

describe("a question to choose from", () => {
  const whole = [
    ...recorded.filter((name) => /-question-single|-ask-(steps|boxes|typed)/.test(name)).map(screen),
    prompts.CLAUDE_QUESTION_SCREEN,
    prompts.CLAUDE_MULTI_SCREEN,
  ];

  test("read whole, it takes an assistant's keys", () => {
    expect(whole.length).toBeGreaterThan(8);
    for (const text of whole) expect(asked(claude(), text)).toBe(false);
  });

  test("the agent's word for something else stands against it", () => {
    for (const kind of ["permission", "auth", "leave"])
      for (const text of whole) expect(asked(claude({ kind }), text)).toBe(true);
  });

  test("another agent showing it is not read by its own reader", () => {
    for (const text of whole) expect(asked({ app: "omo", state: "blocked", kind: "question" }, text)).toBe(true);
  });

  test("shown only in part, it is for a person", () => {
    const part = screen("2.1.356-36x23-question-multiple-choice-question-first.txt");
    expect(WORDS.map((status) => asked(status, part))).toEqual(WORDS.map(() => true));
  });
});

describe("an agent that waits with nothing readable on its screen", () => {
  test.each([
    ["a question of an agent without a reader", { app: "omo", state: "blocked", kind: "question" }],
    ["a sign-in", { app: "codex", state: "blocked", kind: "auth" }],
    ["no reason", { app: "omo", state: "blocked" }],
    ["Claude Code's word alone", claude()],
  ] as const)("%s is for a person", (_, status) => {
    expect(asked(status, "Continue? [Y/n] ")).toBe(true);
  });
});

describe("an agent that says it does not wait", () => {
  const LOGIN = [
    "  Login",
    "",
    "  Select login method:",
    "",
    "  ❯ 1. Claude account with subscription",
    "    2. Anthropic Console account",
    "",
    "  esc to cancel",
  ].join("\n");
  const idle: Status = { app: "claude-code", state: "idle" };

  test("with a menu up, it is for a person", () => {
    expect(asked(idle, LOGIN)).toBe(true);
    expect(asked(null, LOGIN)).toBe(true);
  });

  test.each([
    ["its input line below a numbered message", "❯ 1. fix the build\n  2. run the tests\n\n● Done.\n\n❯ "],
    ["a numbered list in its answer", "● Steps:\n  1. fix the build\n  2. run the tests\n\n❯ "],
    ["a shell", "~/work $ ls\nnotes.md\n~/work $ "],
    ["nothing", ""],
  ])("with %s, keys go through", (_, text) => {
    expect(asked(idle, text)).toBe(false);
    expect(asked(null, text)).toBe(false);
  });
});
