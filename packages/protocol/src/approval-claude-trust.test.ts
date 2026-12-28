import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { personAsked } from "./person-asked.ts";
import { replyFits, replyKeys, replyShown } from "./approval-reply.ts";
import { readScreenPrompt } from "./approval-screen.ts";

/** Claude Code 2.1.356's trust dialog, recorded at 200x120 in a folder it has not been trusted in. */
const TRUST_FOLDER = readFileSync(`${import.meta.dir}/testing/claude-screens/2.1.356-200x120-trust-folder.txt`, "utf8");
const RULE = "─".repeat(40);
const FOOTER = " enter to confirm · esc to cancel";
const read = (screen: string) => readScreenPrompt("claude-code", screen);
const blocked = { state: "blocked", kind: "permission", app: "claude-code" };
const choose = (label: string, screen = TRUST_FOLDER) => {
  const prompt = read(screen);
  const option = prompt?.options.find((each) => each.label === label);
  if (prompt === undefined || option === undefined) throw new Error(`no ${label}`);
  return { prompt, option, reply: { kind: "option", option: option.id } as const };
};

describe("Claude Code's trust dialog", () => {
  test("a folder not trusted yet: the question, the folder and its two rows, read whole", () => {
    const prompt = read(TRUST_FOLDER);
    expect(prompt).toMatchObject({
      kind: "permission",
      asks: "asks to trust this folder",
      question: "Trust this folder?",
      command: "/work/project",
      body: "Files here can run code without asking. Learn more",
      cancel: { key: "esc", label: "Cancel" },
      cursor: "1",
    });
    expect(prompt?.options.map((row) => [row.id, row.label, row.keys, row.open, row.declines])).toEqual([
      ["1", "No, exit", [], ["enter"], true],
      ["2", "Yes, I trust this folder", [], ["enter"], false],
    ]);
    expect(personAsked({ status: blocked }, TRUST_FOLDER)).toBe(true);
  });

  test("a row without a number is chosen by its label: move the cursor to it, then enter", () => {
    const yes = choose("Yes, I trust this folder");
    expect(replyFits(yes.prompt, yes.reply)).toBe(true);
    expect(replyKeys(yes.prompt, yes.reply)).toEqual(["down", "enter"]);
    const no = choose("No, exit");
    expect(replyKeys(no.prompt, no.reply)).toEqual(["enter"]);
    const onYes = TRUST_FOLDER.replace(" ❯ No, exit", "   No, exit").replace("   Yes, I trust this folder", " ❯ Yes, I trust this folder");
    expect(read(onYes)?.cursor).toBe("2");
    expect(replyKeys(choose("Yes, I trust this folder", onYes).prompt, choose("Yes, I trust this folder", onYes).reply)).toEqual(["enter"]);
    expect(replyKeys(choose("No, exit", onYes).prompt, choose("No, exit", onYes).reply)).toEqual(["up", "enter"]);
  });

  test("numbered rows of an older trust question are picked by their number", () => {
    const screen = [
      RULE,
      " Do you trust the files in this folder?",
      "",
      " /work/project",
      "",
      " Claude Code may read, write, or execute files in this directory.",
      "",
      " ❯ 1. Yes, proceed",
      "   2. No, exit",
      "",
      FOOTER,
    ].join("\n");
    const prompt = read(screen);
    expect(prompt).toMatchObject({ kind: "permission", question: "Do you trust the files in this folder?", command: "/work/project", cursor: "1" });
    expect(prompt?.options.map((row) => [row.id, row.label, row.keys, row.declines])).toEqual([
      ["1", "Yes, proceed", ["1"], false],
      ["2", "No, exit", ["2"], true],
    ]);
    expect(replyKeys(prompt!, { kind: "option", option: "2" })).toEqual(["2"]);
  });

  test("a repository question with numbered rows reads the same", () => {
    const screen = [
      RULE,
      " Trust this repository?",
      "",
      " /work/repo",
      "",
      " ❯ 1. No, exit",
      "   2. Yes, I trust this repository",
      "",
      FOOTER,
    ].join("\n");
    const prompt = read(screen);
    expect(prompt?.question).toBe("Trust this repository?");
    expect(prompt?.options.map((row) => [row.id, row.label, row.declines])).toEqual([
      ["1", "No, exit", true],
      ["2", "Yes, I trust this repository", false],
    ]);
  });

  test("a footer with other words, a row indented otherwise, or no cursor is not this dialog", () => {
    expect(read(TRUST_FOLDER.replace(FOOTER, " type your answer"))).toBeUndefined();
    expect(read(TRUST_FOLDER.replace("   Yes, I trust this folder", "        Yes, I trust this folder"))).toBeUndefined();
    expect(read(TRUST_FOLDER.replace(" ❯ No, exit", "   No, exit"))).toBeUndefined();
  });

  test("a changed row does not match the option that was chosen", () => {
    const yes = choose("Yes, I trust this folder");
    const changed = TRUST_FOLDER.replace("Yes, I trust this folder", "Yes, and run every command");
    const now = read(changed);
    expect(now).toBeDefined();
    expect(replyShown(yes.prompt, now!, yes.reply)).toBe(false);
  });
});
