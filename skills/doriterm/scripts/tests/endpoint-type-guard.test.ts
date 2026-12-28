// The executor types into terminals of its machine's core too: it looks first, as the SDK's own calls do.
import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import type { Clock } from "../endpoint/clock.ts";
import { localHandlers } from "../endpoint/handlers.ts";
import { ptyPaths, resolveRoots } from "../endpoint/pty/paths.ts";
import { SOCKETS_ENV } from "../src/bunshin/wire.ts";
import { text, type Raw } from "../src/json.ts";
import type { Rpc } from "../src/rpc.ts";
import { terminalRow } from "./support/hc-shapes.ts";
import { frameReply } from "./support/terminal-ops-fakes.ts";
import { onCleanUp, scratchDir, socketDir } from "./support/scratch.ts";
import { codeOf } from "./support/waiting-machine.ts";

const SIGN_IN = "  Login\n\n  Paste code here if prompted\n";

/** The executor on a core with one terminal, whose program says it is idle whatever stands on its screen. */
const executorOn = (screen: string | undefined, row: Raw = {}) => {
  const typed: string[] = [];
  const rpc: Rpc = async (method, params = {}) => {
    if (method === "terminal.send" || method === "terminal.keys") {
      typed.push(text(params, "text") ?? method);
      return { started: true, turn: 1 };
    }
    if (method === "terminal.read")
      return screen === undefined ? {} : { text: screen, complete: true, how: "screen" };
    if (method === "doc.get") return { value: null, version: 0 };
    return terminalRow(text(params, "terminal") ?? "", {
      status: { app: "claude-code", state: "idle" },
      argv: ["claude"],
      ...row,
    });
  };
  const clock: Clock = { now: () => 0, after: () => () => {} };
  const env = { XDG_STATE_HOME: scratchDir(), [SOCKETS_ENV]: socketDir() };
  const handlers = localHandlers({
    env,
    rpcOf: () => rpc,
    now: clock.now,
    recorder: { bun: "bun", main: "main.ts", clock },
  });
  const write = (handle_id: string, data: string): Promise<unknown> =>
    Promise.resolve(handlers.get("write_stdin")?.({ handle_id, data }));
  /** A recorder that takes what is written to `session`, as for a program the executor started. */
  const record = (session: string): string[] => {
    const paths = ptyPaths(resolveRoots(env), session);
    mkdirSync(paths.socketsDir, { recursive: true });
    const taken: string[] = [];
    const listener = Bun.listen({
      unix: paths.socket,
      socket: {
        data: (socket, chunk) => {
          taken.push(new TextDecoder().decode(chunk));
          socket.write(`${JSON.stringify(frameReply(session, ""))}\n`);
        },
      },
    });
    onCleanUp(() => listener.stop(true));
    return taken;
  };
  return { typed, write, record };
};

describe("write_stdin on the executor", () => {
  // The first may be a recording of the executor's own, the second cannot be one.
  test.each(["t3", "box/t3"])(
    "types nothing into %s while a person is asked there",
    async (handle) => {
      const { typed, write } = executorOn(SIGN_IN);
      expect(await codeOf(write(handle, "123456\n"))).toBe("person_only");
      expect(typed).toEqual([]);
    },
  );

  test.each(["t3", "box/t3"])(
    "types nothing into %s when its screen does not come",
    async (handle) => {
      const { typed, write } = executorOn(undefined);
      expect(await codeOf(write(handle, "yes\n"))).toBe("screen_unread");
      expect(typed).toEqual([]);
    },
  );

  test("a program the executor started gets nothing while a person is asked, or once it ended", async () => {
    const asked = executorOn(SIGN_IN);
    const refused = asked.record("t3");
    expect(await codeOf(asked.write("t3", "123456\n"))).toBe("person_only");
    expect(refused).toEqual([]);

    const ended = executorOn("~/work $ ", { state: "finished" });
    const late = ended.record("t3");
    await ended.write("t3", "make\n");
    expect(late).toEqual([]);

    const free = executorOn("~/work $ ");
    const taken = free.record("t3");
    await free.write("t3", "make\n");
    expect(taken.join("")).toContain("make");
  });

  test("types where nobody is asked, and answers an empty write without a look", async () => {
    const { typed, write } = executorOn("~/work $ ");
    await write("t3", "make\n");
    expect(typed).toEqual(["make"]);

    const asked = executorOn(SIGN_IN);
    await asked.write("t3", "");
    expect(asked.typed).toEqual([]);
  });
});
