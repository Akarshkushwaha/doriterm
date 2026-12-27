import type { JsonObject, Terminal } from "@doriface/protocol";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, jest, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { FakeCore, machine, terminal } from "../roster/fake-core.test-support.ts";
import { rosterFor } from "../roster/roster.ts";
import { PersonAskCard } from "./person-ask-card.tsx";

const DOC = "doriterm.asks";

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const asked = (fields: JsonObject = {}): JsonObject => ({
  key: "k",
  id: "r1",
  question: "Ship it?",
  choices: [{ label: "Ship" }, { label: "Wait" }],
  at: 5,
  by: { kind: "agent", terminal: "t7" },
  ...fields,
});
const nameTerminal = ({ labels }: Terminal) => ({ name: labels["title"] ?? "a terminal", mark: "shell" });
const answeredBy = (device: string, choice: string) => asked({ answer: { choice, device, client: device, at: 6 } });

/** The card on a page of its own core, which holds `asks` before the page opens. */
async function opened(asks: JsonObject[], on: string | null = null, upFor = 400) {
  const core = new FakeCore(crypto.randomUUID());
  core.machines = [machine("bee")];
  core.terminals = [terminal("t7", { labels: { title: "release lane" } }), terminal("bee/t7")];
  core.setDoc(DOC, { asks }, on, true);
  const connection = core.connection();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  let now = 0;
  // The fake answers the calls the roster makes, which is all the card asks of a connection.
  await act(async () =>
    root.render(<PersonAskCard connection={connection as never} nameTerminal={nameTerminal} clock={() => now} />),
  );
  now += upFor;
  return {
    core,
    connection,
    roster: rosterFor(connection as never),
    pass: (ms: number) => void (now += ms),
    card: () => host.querySelector("[data-ask]"),
    text: () => host.querySelector("[data-ask]")?.textContent ?? "",
    answer: (id = "r1") => {
      const { asks: stored } = Object(core.doc(DOC, on).value) as {
        asks: { id: string; answer?: { choice: string } }[];
      };
      return stored.find((each) => each.id === id)?.answer?.choice;
    },
    click: (name: string) =>
      act(async () => {
        const event = new MouseEvent("click", { bubbles: true, cancelable: true });
        Object.defineProperty(event, "isTrusted", { value: true });
        [...host.querySelectorAll("button")].find((each) => each.textContent === name)?.dispatchEvent(event);
      }),
    press: (choice: number, trusted = true) =>
      act(async () => {
        const event = new MouseEvent("click", { bubbles: true, cancelable: true });
        Object.defineProperty(event, "isTrusted", { value: trusted });
        host.querySelector(`[data-ask-choice="${choice}"]`)?.dispatchEvent(event);
      }),
    write: (...next: JsonObject[]) => act(async () => core.setDoc(DOC, { asks: next }, on)),
    [Symbol.asyncDispose]: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

test("one press answers, and the card names the agent that asked", async () => {
  await using page = await opened([asked()]);
  expect(page.text()).toContain("release lane asks, from t7 on fake");
  await page.press(2);
  expect(page.answer()).toBe("Wait");
  expect(page.text()).toBe("You answered Wait");
});

test("a question on another machine is answered there", async () => {
  await using page = await opened([asked()], "bee");
  expect(page.text()).toContain("t7 on bee");
  await page.press(1);
  expect(page.answer()).toBe("Ship");
});

test("another device pressed first: its answer stands, and this one is told", async () => {
  await using page = await opened([asked()]);
  // Written without its event, so this page still shows the question open as the person presses.
  page.core.setDoc(DOC, { asks: [answeredBy("Laptop", "Wait")] }, null, true);
  await page.press(1);
  expect(page.answer()).toBe("Wait");
  expect(page.text()).toBe("Laptop answered Wait");
});

test("a press that crosses a withdrawal answers neither that round nor the one asked again", async () => {
  await using page = await opened([asked()]);
  page.core.setDoc(DOC, { asks: [asked({ id: "r2" })] }, null, true);
  await page.press(1);
  expect(page.answer()).toBeUndefined();
  expect(page.text()).toContain("taken back");
});

test("a press while the link is away says so, and the next one answers", async () => {
  await using page = await opened([asked()]);
  const call = page.connection.call;
  Object.assign(page.connection, { call: () => Promise.reject(new Error("the link is away")) });
  await page.press(1);
  expect(page.text()).toContain("did not get through");
  expect(page.answer()).toBeUndefined();
  Object.assign(page.connection, { call });
  await page.press(1);
  expect(page.answer()).toBe("Ship");
});

test("a page script's own click is no press", async () => {
  await using page = await opened([asked()]);
  await page.press(1, false);
  expect(page.answer()).toBeUndefined();
});

test("every choice of a hostile document has its own button and its own answer", async () => {
  const choices = ["\u202eyes", "\u200b", " ", "same", "same", "x".repeat(50_000)].map((label) => ({ label }));
  await using page = await opened([asked({ question: "?".repeat(50_000), choices })]);
  expect(page.card()?.querySelectorAll("[data-ask-choice]")).toHaveLength(6);
  expect(page.text()).toContain("(a label with no text)");
  await page.press(6);
  expect(page.answer()).toBe("x".repeat(50_000));
});

test("the page learns that it was asked once a question may be open, and not from closed ones", async () => {
  await using page = await opened([asked({ withdrawn: { at: 6 } })]);
  expect(page.roster.asked).toBe(false);
  await page.write(asked());
  expect(page.roster.asked).toBe(true);
});

test("a press in a question's first 400 ms answers nothing, and the next one does", async () => {
  await using page = await opened([asked()], null, 399);
  await page.press(1);
  expect(page.answer()).toBeUndefined();
  expect(page.card()?.getAttribute("data-ask-state")).toBe("open");
  page.pass(1);
  await page.press(1);
  expect(page.answer()).toBe("Ship");
});

test("a question unfolded from Later waits as one that just came up", async () => {
  await using page = await opened([asked()]);
  await page.click("Later");
  expect(page.card()).toBeNull();
  await page.click("Agent question");
  await page.press(1);
  expect(page.answer()).toBeUndefined();
  page.pass(400);
  await page.press(1);
  expect(page.answer()).toBe("Ship");
});

test("a question that takes the place of another waits again", async () => {
  jest.useFakeTimers();
  try {
    await using page = await opened([asked(), asked({ key: "k2", id: "r2", question: "And the docs?", at: 6 })]);
    await page.press(1);
    expect(page.text()).toBe("You answered Ship");
    page.pass(10_000);
    await act(async () => jest.advanceTimersByTime(1500));
    expect(page.text()).toContain("And the docs?");
    await page.press(2);
    expect(page.answer("r2")).toBeUndefined();
    page.pass(400);
    await page.press(2);
    expect(page.answer("r2")).toBe("Wait");
  } finally {
    jest.useRealTimers();
  }
});
