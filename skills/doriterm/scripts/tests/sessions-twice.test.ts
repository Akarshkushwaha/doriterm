import { expect, test } from "bun:test";
import { coreError } from "../src/errors.ts";
import { sessionsApi } from "../src/sessions.ts";
import { depsFor, fakeCore, space, tab } from "./support/fake-core.ts";
import { terminalRow } from "./support/hc-shapes.ts";

const stopped = () => {
  const gone = new Set<unknown>();
  const row = {
    argv: ["bash"],
    cwd: "/",
    state: "finished",
    reason: "server_stop",
    finished_ms: 5,
  };
  const core = fakeCore({
    spaces: [space("sp", "Home", [tab("tb", "api", "t4")])],
    answers: {
      "terminal.list": () => ({
        terminals: gone.has("t4") ? [] : [terminalRow("t4", row)],
        hidden_finished: 0,
        machines: [],
      }),
      "terminal.rm": ({ terminal }) => {
        if (gone.has(terminal)) throw coreError("not_found", `no terminal ${String(terminal)}`);
        gone.add(terminal);
        return {};
      },
    },
  });
  return { core, sessions: sessionsApi(depsFor(core), "t9") };
};

test("a session named twice in one restore starts once", async () => {
  const { core, sessions } = stopped();

  const rows = await sessions.restore(["t4", "t4"]);

  expect(rows.map((row) => row.stopped)).toEqual(["t4"]);
  expect(core.calls().filter(({ method }) => method === "terminal.run")).toHaveLength(1);
});

test("a session named twice, or dismissed by two callers at once, is dismissed for each", async () => {
  const dismissed = { dismissed: ["t4"] };
  const { sessions } = stopped();

  expect(await stopped().sessions.dismiss(["t4", "t4"])).toEqual(dismissed);
  expect(await Promise.all([sessions.dismiss(["t4"]), sessions.dismiss(["t4"])])).toEqual([
    dismissed,
    dismissed,
  ]);
});
