import { afterEach, beforeEach, expect, jest, setSystemTime, test } from "bun:test";
import { HcRpcError } from "@doriface/protocol";
import { InputAnswers } from "./input-answers.ts";
import { momentNow } from "./moment.ts";

beforeEach(() => void jest.useFakeTimers());
afterEach(() => {
  setSystemTime();
  jest.useRealTimers();
});

const rpcError = (kind: string): HcRpcError => new HcRpcError({ code: -32_000, message: kind, data: { kind } });
const settled = (turns = 6): Promise<void> =>
  turns === 0 ? Promise.resolve() : Promise.resolve().then(() => settled(turns - 1));

/** What another machine answers. */
function rig() {
  const questions: PromiseWithResolvers<unknown>[] = [];
  const news: string[] = [];
  const answers = new InputAnswers(
    () => {
      const question = Promise.withResolvers<unknown>();
      questions.push(question);
      return question.promise;
    },
    () => false,
    false,
    (what) => news.push(what),
  );
  return {
    answers,
    questions,
    news,
    key: (nth: number) => answers.wrote(nth, { kind: "key", at: momentNow(), bytes: 0, late: () => undefined }),
    answer: async (nth = questions.length - 1) => {
      questions[nth]?.resolve(null);
      await settled();
    },
    fail: async () => {
      questions.at(-1)?.reject(new Error("lost the line to b during the call"));
      await settled();
    },
  };
}

test("an answer shows that what was written before its question is there, and nothing behind it", async () => {
  const it = rig();
  it.key(3);
  jest.advanceTimersByTime(8);
  it.key(5);
  await it.answer();
  expect([3, 4, 5].map((nth) => it.answers.arrived(nth))).toEqual([true, false, false]);
  jest.advanceTimersByTime(1_000);
  await it.answer();
  expect([it.answers.arrived(5), it.news]).toEqual([true, ["answered", "answered"]]);
});

test("an error that is not about the line is an answer, too: the core got as far as the question", async () => {
  const it = rig();
  it.key(1);
  jest.advanceTimersByTime(8);
  it.questions[0]?.reject(rpcError("machine_unknown"));
  await settled();
  jest.advanceTimersByTime(20_000);
  expect([it.answers.arrived(1), it.news]).toEqual([true, ["answered"]]);
});

test("a question that comes back unanswered shows nothing, and says so", async () => {
  const it = rig();
  it.key(1);
  jest.advanceTimersByTime(8);
  await it.fail();
  expect([it.answers.arrived(1), it.news]).toEqual([false, ["failed"]]);
});

test("no answer for 10 s is a silence, told each time anew until one comes; time asleep is none", async () => {
  const it = rig();
  it.key(1);
  jest.advanceTimersByTime(8 + 9_999);
  expect(it.news).toEqual([]);
  jest.advanceTimersByTime(1);
  expect([it.news, it.questions.length]).toEqual([["silent"], 2]);
  jest.advanceTimersByTime(5_000);
  setSystemTime(new Date(Date.now() + 3_600_000));
  jest.advanceTimersByTime(5_000);
  expect([it.news, it.questions.length]).toEqual([["silent"], 3]);
  await it.answer();
  jest.advanceTimersByTime(60_000);
  expect([it.news, it.questions.length]).toEqual([["silent", "answered"], 3]);
});
