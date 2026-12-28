// Every typed call looks at the terminal first (src/type-guard.ts), judged by the app's own readers.
import { describe, expect, test } from "bun:test";
import { DoritermError } from "../src/errors.ts";
import { text, type Raw } from "../src/json.ts";
import type { Rpc } from "../src/rpc.ts";
import { lookBeforeTyping } from "../src/type-guard.ts";

const RULE = "─".repeat(40);
const PERMISSION = [
  RULE,
  " Bash command",
  " Create the probe file",
  "╌".repeat(40),
  " touch probe-a.txt",
  "╌".repeat(40),
  " Do you want to proceed?",
  " ❯ 1. Yes",
  "   2. No",
  "",
  " tab to amend · esc to cancel",
].join("\n");
const CHOICE = [
  RULE,
  "  Ask · Database",
  "",
  "  Which database should it use?",
  "  ❯ 1. Postgres",
  "    2. SQLite",
  "    3. Type something else",
  "",
  "  enter to select · esc to cancel",
].join("\n");

const TITLE = ["▔".repeat(36), "  Login"];
/** Claude Code's place for the code of a sign-in, at 36 columns. */
const PASTE_CODE = [
  ...TITLE,
  "  Browser didn't open? Use the URL",
  "  below to sign in (c to copy)",
  "",
  "https://claude.ai/xxxxx/xxxxxxxxx",
  "",
  "  Paste code here if prompted",
  "  >",
  "",
  "  esc to cancel",
].join("\n");
const SIGN_IN_MENU = [
  ...TITLE,
  "",
  "  Select login method:",
  "",
  "  ❯ 1. Claude account with subscription",
  "    2. Anthropic Console account",
  "",
  "  esc to cancel",
].join("\n");
const CODEX_KEY = [
  "  Welcome to Codex, OpenAI's",
  "command-line coding agent",
  "",
  "> Use your own OpenAI API key for",
  "usage-based billing",
  "",
  "  Paste or type your API key below.",
  "  Press enter to save",
].join("\n");
/** A question whose answer already holds words the person typed. */
const OWN_WORDS = [
  RULE,
  "  Ask · Checks",
  "",
  "  Which checks should run?",
  "    1. [ ] Lint",
  "    2. [ ] Types",
  "    3. [✔]  my own words",
  "  ❯    Submit",
  "",
  "  enter to confirm · esc to cancel",
].join("\n");

const core = (status: Raw | undefined, screen: string | undefined) => {
  const calls: string[] = [];
  const rpc: Rpc = async (method, params = {}) => {
    calls.push(method);
    if (method === "terminal.get")
      return {
        address: text(params, "terminal"),
        state: "live",
        turn: 1,
        ...(status && { status }),
      };
    if (method === "terminal.read") return screen === undefined ? {} : { text: screen };
    return { typed: true };
  };
  return { rpc: lookBeforeTyping(rpc), calls };
};
const blocked = (app: string, kind?: string): Raw => ({
  app,
  state: "blocked",
  ...(kind && { kind }),
});
const outcome = (call: Promise<unknown>): Promise<string> =>
  call.then(
    () => "typed",
    (error: unknown) => (error instanceof DoritermError ? error.code : String(error)),
  );
const TYPED: readonly (readonly [string, Raw])[] = [
  ["terminal.send", { terminal: "t3", text: "yes", force: true }],
  ["terminal.send", { terminal: "box/t3", text: "yes" }],
  ["terminal.keys", { terminal: "t3", keys: ["enter"] }],
];

describe("a terminal where a person is asked gets nothing", () => {
  test.each([
    ["a permission", blocked("claude-code", "permission"), PERMISSION],
    ["a permission called a question", blocked("claude-code", "question"), PERMISSION],
    ["a permission of a program that says it is idle", { app: "omo", state: "idle" }, PERMISSION],
    ["a sign-in", blocked("codex", "auth"), "Paste code here"],
    ["a question of a program no reader knows", blocked("omo", "question"), "Continue? [Y/n]"],
    ["no reason named", blocked("omo"), "Continue? [Y/n]"],
    ["Claude's place for a code, idle", { app: "claude-code", state: "idle" }, PASTE_CODE],
    ["Claude's sign-in menu, idle", { app: "claude-code", state: "idle" }, SIGN_IN_MENU],
    ["Claude's place for a code, no status", undefined, PASTE_CODE],
    ["Codex's place for a key, idle", { app: "codex", state: "idle" }, CODEX_KEY],
    ["a state nobody knows", { app: "claude-code", state: "asking" }, "❯ "],
    ["own words in the answer, idle", { app: "claude-code", state: "idle" }, OWN_WORDS],
    ["own words in the answer", blocked("claude-code", "question"), OWN_WORDS],
  ])("%s", async (_, status, screen) => {
    for (const [method, params] of TYPED) {
      const { rpc, calls } = core(status, screen);
      // oxlint-disable-next-line no-await-in-loop -- one call after the other
      expect(await outcome(rpc(method, params))).toBe("person_only");
      expect(calls).not.toContain(method);
    }
  });

  test("nor does one whose screen the core does not give", async () => {
    const { rpc, calls } = core(undefined, undefined);
    expect(await outcome(rpc("terminal.keys", { terminal: "t3", keys: ["enter"] }))).toBe(
      "screen_unread",
    );
    expect(calls).not.toContain("terminal.keys");
  });
});

test("a whole question to choose from, an idle agent and a shell take what is typed", async () => {
  for (const [status, screen] of [
    [blocked("claude-code", "question"), CHOICE],
    [{ app: "claude-code", state: "idle" }, "❯ "],
    [undefined, "~/work $ "],
  ] as const)
    for (const [method, params] of TYPED)
      // oxlint-disable-next-line no-await-in-loop -- one call after the other
      expect(await outcome(core(status, screen).rpc(method, params))).toBe("typed");
});

test("every other call passes without a look, interrupt among them", async () => {
  const { rpc, calls } = core(blocked("claude-code", "permission"), PERMISSION);
  await rpc("terminal.interrupt", { terminal: "t3" });
  await rpc("terminal.read", { terminal: "t3" });
  expect(calls).toEqual(["terminal.interrupt", "terminal.read"]);
});
