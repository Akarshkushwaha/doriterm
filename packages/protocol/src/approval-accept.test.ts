import { readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";
import type { Status, Terminal } from "./__generated__/hc-api.ts";
import { type AcceptMark, acceptMarkOf, acceptPrompt, AcceptRefused, checkAccept } from "./approval-accept.ts";
import { approvalKey, markApproval } from "./approval-prompt.ts";
import { MemoryApprovalCore } from "./testing/approval-core.ts";
import { CLAUDE_BLOCKED, terminalAt } from "./testing/approval-terminal.ts";

const recorded = (name: string) =>
  readFileSync(`${import.meta.dir}/testing/claude-screens/2.1.356-200x120-${name}.txt`, "utf8");
const personOnly = (name: string) => readFileSync(`${import.meta.dir}/testing/person-only-screens/${name}.txt`, "utf8");
const TRUST = recorded("trust-folder");
const BASH = recorded("bash-1lines-no-phone-yet");
const PLAN = recorded("plan-short-no-phone-yet");
const CHOICE = recorded("question-single-choice-no-phone-yet");
const CHOICE_OPEN = recorded("ask-typed-open");
const BOXES = recorded("ask-boxes-checked");
const BOXES_READY = recorded("ask-boxes-submit");
const QUESTION: Status = { ...CLAUDE_BLOCKED, kind: "question" };
const YES = "Yes, I trust this folder";
const WHO = { by: "an agent", client: "c1" };
const pause = () => Promise.resolve();

/** A terminal another terminal started, unless told otherwise. */
const agents = (status: Status = CLAUDE_BLOCKED, facts: Partial<Terminal> = {}): Terminal => ({
  ...terminalAt("t3", status),
  parent: "t1",
  ...facts,
});

/** A core whose keys and text go in only as {@link checkAccept} lets them, as the SDK and a host do it. */
function machine(terminal: Terminal, screen: string, after: string | null = "$ ") {
  const core = new MemoryApprovalCore(terminal, screen);
  if (after !== null) core.showAfterKeys(after);
  const accept = (labels: readonly string[], more: { text?: string; keys?: readonly string[] } = {}) =>
    acceptPrompt(
      {
        terminal: (at) => core.terminal(at),
        screen: (at, history) => core.screen(at, history),
        doc: (name, on) => core.doc(name, on),
        setDoc: (name, on, value, version) => core.setDoc(name, on, value, version),
        keys: async (at, keys, mark) => {
          await checkAccept(core, at, mark, { keys });
          await core.keys(at, keys);
        },
        send: async (at, text, mark) => {
          await checkAccept(core, at, mark, text);
          await core.send(at, text);
        },
      },
      "t3",
      { labels, ...(more.text === undefined ? {} : { text: more.text }) },
      { who: WHO, pause, ...(more.keys === undefined ? {} : { keys: more.keys }) },
    );
  return { core, accept, keys: () => core.pressed.flatMap(({ keys }) => keys) };
}

const codeOf = async (work: Promise<unknown>): Promise<string> => {
  try {
    await work;
    return "accepted";
  } catch (error) {
    if (error instanceof AcceptRefused) return error.code;
    throw error;
  }
};

describe("an option is chosen by its exact label", () => {
  test.each([
    ["a trust question", CLAUDE_BLOCKED, TRUST, YES, ["down", "enter"]],
    ["a trust question, declined", CLAUDE_BLOCKED, TRUST, "No, exit", ["enter"]],
    ["a permission", CLAUDE_BLOCKED, BASH, "Yes", ["1"]],
    ["a plan", CLAUDE_BLOCKED, PLAN, "Yes, manually approve edits", ["2"]],
    ["a choice", QUESTION, CHOICE, "SQLite", ["2"]],
  ] as const)("%s", async (_, status, screen, label, keys) => {
    const box = machine(agents(status), screen);
    expect(await box.accept([label])).toEqual({ terminal: "t3", labels: [label] });
    expect(box.keys()).toEqual([...keys]);
    expect(box.core.sent).toEqual([]);
  });

  test.each([
    ["a part of it", CLAUDE_BLOCKED, TRUST, ["Yes"]],
    ["other letters", CLAUDE_BLOCKED, TRUST, [YES.toLowerCase()]],
    ["its number", CLAUDE_BLOCKED, BASH, ["1"]],
    ["words of one's own to a plan", CLAUDE_BLOCKED, PLAN, ["Use another table"]],
    ["words of one's own to a choice", QUESTION, CHOICE, ["MongoDB"]],
    ["two of one choice", QUESTION, CHOICE, ["Postgres", "SQLite"]],
    ["one box twice", QUESTION, BOXES, ["Lint", "Lint"]],
    ["none", CLAUDE_BLOCKED, BASH, []],
    ["a row for typed text, without any", CLAUDE_BLOCKED, PLAN, ["Tell Claude what to change"]],
  ] as const)("%s is no label: nothing is typed", async (_, status, screen, labels) => {
    const box = machine(agents(status), screen);
    expect(await codeOf(box.accept(labels))).toBe("option_missing");
    expect([box.keys(), box.core.sent, box.core.docNames()]).toEqual([[], [], []]);
  });

  test("a refusal names the options as they are drawn", async () => {
    const refused = machine(agents(), TRUST).accept(["Yes"]);
    await expect(refused).rejects.toThrow(`"No, exit", "${YES}"`);
  });

  test("the caller's own keys go in only when they are the option's", async () => {
    const box = machine(agents(), TRUST);
    expect(await codeOf(box.accept([YES], { keys: ["enter"] }))).toBe("usage");
    expect(box.keys()).toEqual([]);
    await box.accept([YES], { keys: ["down", "enter"] });
    expect(box.keys()).toEqual(["down", "enter"]);
  });
});

describe("text and boxes", () => {
  test("text goes into the row its label names, once it is open", async () => {
    const box = machine(agents(QUESTION), CHOICE, CHOICE_OPEN);
    const accepted = box.accept(["Type something else"], { text: "MongoDB, please" });
    // The question stands until its text is in.
    expect(await codeOf(accepted)).toBe("not_closed");
    expect([box.keys(), box.core.sent]).toEqual([["3"], [{ address: "t3", text: "MongoDB, please" }]]);
  });

  test("text goes with no other row", async () => {
    const box = machine(agents(QUESTION), CHOICE);
    expect(await codeOf(box.accept(["Postgres"], { text: "please" }))).toBe("option_missing");
    expect(await codeOf(box.accept(["Type something else"], { text: " \n " }))).toBe("usage");
    expect([box.keys(), box.core.sent]).toEqual([[], []]);
  });

  test("a row that does not open gets no text", async () => {
    const box = machine(agents(QUESTION), CHOICE, null);
    expect(await codeOf(box.accept(["Type something else"], { text: "MongoDB" }))).toBe("not_closed");
    expect([box.keys(), box.core.sent]).toEqual([["3"], []]);
  });

  test("the named boxes are left checked, then sent once they are seen so", async () => {
    const box = machine(agents(QUESTION), BOXES, BOXES_READY);
    expect(await codeOf(box.accept(["Lint"]))).toBe("not_closed");
    expect(box.keys()).toEqual(["right", "enter"]);
    const other = machine(agents(QUESTION), BOXES, BOXES_READY);
    expect(await codeOf(other.accept(["Types"]))).toBe("not_closed");
    expect(other.keys()).toEqual(["1", "2", "right"]);
  });
});

describe("what stays a person's in a terminal an agent opened", () => {
  test.each([
    "claude-2.1.356-200x120-api-key",
    "sudo-password",
    "sudo-password-ko",
    "passwd-password-ko",
    "su-password-ko",
    "passwd-password",
    "ssh-password",
    "ssh-key-passphrase",
    "getpass-password",
    "docker-login-password",
    "gh-2.106.0-login-token",
    "gh-2.106.0-switch-account",
    "gh-2.106.0-logout-account",
  ])("%s", async (name) => {
    const box = machine(agents(), personOnly(name));
    for (const label of ["Yes", "someone (github.com) - active", "x"])
      // oxlint-disable-next-line no-await-in-loop -- one after the other, as an agent would
      expect(await codeOf(box.accept([label], { text: "x" }))).toBe("person_only");
    expect([box.keys(), box.core.sent]).toEqual([[], []]);
  });

  // Not recordings: no program shows these without a real account. Each is a recorded dialog with other words in it.
  test.each([
    ["the choice of an account", "Which account should it use?", "someone@example.com"],
    ["a sign-in", "Sign in to the registry?", "Yes, sign in"],
    ["a password", "Enter your password to go on", "Skip"],
    ["a purchase", "The plan is used up. Go on?", "Upgrade to the Max plan"],
    ["a price", "How should it go on?", "Add 5 seats for $20/month"],
    ["a purchase in Korean", "결제할까요?", "예"],
    ["a purchase in a Korean answer", "사용량을 다 썼습니다. 어떻게 할까요?", "유료 플랜으로 업그레이드"],
    ["a price in Korean", "어떻게 할까요?", "월 29,000원에 계속하기"],
    ["the choice of an account in Korean", "어느 계정으로 할까요?", "개인"],
    ["a sign-in in Korean", "레지스트리에 로그인할까요?", "예"],
    ["a password in Korean", "비밀번호를 입력하세요", "건너뛰기"],
    ["a password in Korean, its syllables as letters", "비밀번호를 입력하세요".normalize("NFD"), "건너뛰기"],
  ])("%s, asked as an ordinary question", async (_, question, label) => {
    const text = CHOICE.replace("Which database should it use?", question).replace("Postgres", label);
    const box = machine(agents(QUESTION), text);
    expect(await codeOf(box.accept([label]))).toBe("person_only");
    expect(box.keys()).toEqual([]);
    const ordinary = machine(agents(QUESTION), CHOICE.replace("Postgres", "Use the pay table"));
    expect(await codeOf(ordinary.accept(["Use the pay table"]))).toBe("accepted");
  });

  test.each([
    ["결제 모듈을 어디에 둘까요?", "src/pay"],
    ["비밀번호 입력 화면을 만들까요?", "예"],
    ["계정 테이블에 열을 추가할까요?", "예"],
    ["로그인 화면의 색은?", "파랑"],
    ["암호화 방식을 고르세요", "AES-256"],
    ["Which token bucket size should it use?", "100"],
    ["Where does the password hash go?", "In the account table"],
  ])("%s is a question about the work, and stays the agent's", async (question, label) => {
    const text = CHOICE.replace("Which database should it use?", question).replace("Postgres", label);
    const box = machine(agents(QUESTION), text);
    expect(await codeOf(box.accept([label]))).toBe("accepted");
  });

  test("a command may name a purchase or a password: its question does not", async () => {
    const text = BASH.replace(/touch probe-\S+/, "echo Enter your password, buy a plan");
    const box = machine(agents(), text);
    expect(text).not.toBe(BASH);
    expect(await codeOf(box.accept(["Yes"]))).toBe("accepted");
  });

  test("any prompt on a screen that still shows a sign-in", async () => {
    const page = "▔".repeat(36) + "\n  Login\n\n  Select login method:\n";
    const box = machine(agents(), `${page}\n${BASH}`);
    expect(await codeOf(box.accept(["Yes"]))).toBe("person_only");
    expect(box.keys()).toEqual([]);
  });

  test("a prompt that is not read whole, or of an agent that is not known", async () => {
    const part = readFileSync(
      `${import.meta.dir}/testing/claude-screens/2.1.356-36x23-bash-30lines-question-first.txt`,
      "utf8",
    );
    for (const [status, screen] of [
      [CLAUDE_BLOCKED, part],
      [{ app: "omo", state: "blocked", kind: "question" }, "Continue? [Y/n]"],
      [{ app: "claude-code", state: "blocked", kind: "auth" }, TRUST],
    ] as const) {
      const box = machine(agents(status), screen);
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      expect(await codeOf(box.accept(["Yes"]))).toBe("person_only");
      expect(box.keys()).toEqual([]);
    }
  });
});

test.each([
  ["the app opened for a person", { name: "opened-0a1b", parent: null }],
  ["the app opened from another", { name: "opened-0a1b", parent: "t1" }],
  ["nobody is known to have opened", { parent: null }],
])("a terminal %s takes no accept", async (_, facts) => {
  for (const [status, screen, label] of [
    [CLAUDE_BLOCKED, TRUST, YES],
    [CLAUDE_BLOCKED, BASH, "Yes"],
    [QUESTION, CHOICE, "Postgres"],
  ] as const) {
    const box = machine(agents(status, facts), screen);
    // oxlint-disable-next-line no-await-in-loop -- one after the other
    expect(await codeOf(box.accept([label]))).toBe("person_only");
    expect([box.keys(), box.core.docNames()]).toEqual([[], []]);
  }
});

describe("the prompt it was chosen on", () => {
  test("a terminal without one takes nothing", async () => {
    const box = machine(agents({ app: "claude-code", state: "idle" }), "❯ ");
    expect(await codeOf(box.accept(["Yes"]))).toBe("not_open");
    expect(box.keys()).toEqual([]);
  });

  test("one its program has not spoken of yet is worth another call, not a person", async () => {
    const box = machine({ ...agents(), status: null }, TRUST);
    expect(await codeOf(box.accept([YES]))).toBe("unread");
    expect(box.keys()).toEqual([]);
  });

  test("another one by the time of the keys: nothing is pressed, whatever its rows say", async () => {
    const box = machine(agents(), BASH, null);
    const doc = box.core.doc.bind(box.core);
    // The claim is written between the first look and the second.
    box.core.doc = async (name, on) => {
      box.core.show(agents(), recorded("bash-2lines-no-phone-yet"));
      return doc(name, on);
    };
    expect(await codeOf(box.accept(["Yes"]))).toBe("not_open");
    expect(box.keys()).toEqual([]);
  });

  test("one that stands after the keys is told as such", async () => {
    const box = machine(agents(), BASH, null);
    expect(await codeOf(box.accept(["Yes"]))).toBe("not_closed");
    expect(box.keys()).toEqual(["1"]);
  });

  test("two agents at once: one of them presses", async () => {
    const box = machine(agents(), BASH);
    const codes = await Promise.all([codeOf(box.accept(["Yes"])), codeOf(box.accept(["Yes"]))]);
    expect(codes.toSorted()).toEqual(["accepted", "not_open"]);
    expect(box.keys()).toEqual(["1"]);
  });
});

const markOf = (terminal: Terminal, screen: string, labels: readonly string[]): AcceptMark => {
  const approval = markApproval(terminal, screen);
  if (approval === undefined) throw new Error("no prompt");
  return { labels, prompt: approvalKey(approval) };
};
const judged = (terminal: Terminal, screen: string, mark: AcceptMark, typed: { keys: string[] } | string) =>
  codeOf(checkAccept(new MemoryApprovalCore(terminal, screen), "t3", mark, typed));

describe("the machine that holds the terminal judges the keys itself", () => {
  test("the option's own keys, for the prompt that was marked", async () => {
    const mark = markOf(agents(), TRUST, [YES]);
    expect(await judged(agents(), TRUST, mark, { keys: ["down", "enter"] })).toBe("accepted");
    expect(await judged(agents(), TRUST, mark, { keys: ["enter"] })).toBe("not_open");
    expect(await judged(agents(), TRUST, { ...mark, labels: ["Yes"] }, { keys: ["down", "enter"] })).toBe("not_open");
    expect(await judged(agents(), TRUST, { ...mark, prompt: "1000.1.0" }, { keys: ["down", "enter"] })).toBe(
      "not_open",
    );
    const later = { ...agents(), status_ms: 2000 };
    expect(await judged(later, TRUST, mark, { keys: ["down", "enter"] })).toBe("not_open");
  });

  test("the opener and the screen are its own, whatever the mark says", async () => {
    const mark = markOf(agents(), TRUST, [YES]);
    const persons = agents(CLAUDE_BLOCKED, { name: "opened-0a1b" });
    expect(await judged(persons, TRUST, mark, { keys: ["down", "enter"] })).toBe("person_only");
    expect(await judged(agents(), personOnly("sudo-password"), mark, "secret")).toBe("person_only");
  });

  test("text goes only into the open row the mark names", async () => {
    const mark = markOf(agents(QUESTION), CHOICE, ["Type something else"]);
    expect(await judged(agents(QUESTION), CHOICE_OPEN, mark, "MongoDB")).toBe("accepted");
    expect(await judged(agents(QUESTION), CHOICE, mark, "MongoDB")).toBe("not_open");
    expect(await judged(agents(QUESTION), CHOICE_OPEN, mark, "a\nb")).toBe("not_open");
    expect(await judged(agents(QUESTION), CHOICE_OPEN, { ...mark, labels: ["Postgres"] }, "MongoDB")).toBe("not_open");
    expect(await judged(agents(QUESTION), CHOICE_OPEN, { ...mark, prompt: "1.1.0" }, "MongoDB")).toBe("not_open");
  });

  test("boxes are sent only as they were chosen", async () => {
    const mark = markOf(agents(QUESTION), BOXES, ["Lint"]);
    expect(await judged(agents(QUESTION), BOXES_READY, mark, { keys: ["enter"] })).toBe("accepted");
    expect(await judged(agents(QUESTION), BOXES_READY, { ...mark, labels: ["Types"] }, { keys: ["enter"] })).toBe(
      "not_open",
    );
    expect(await judged(agents(QUESTION), BOXES, mark, { keys: ["enter"] })).toBe("not_open");
  });

  test.each([undefined, null, "Yes", {}, { labels: "Yes", prompt: "1" }, { labels: [1], prompt: "1" }, { labels: [] }])(
    "%j is no mark",
    (value) => {
      expect(acceptMarkOf(value)).toBeUndefined();
    },
  );
});
