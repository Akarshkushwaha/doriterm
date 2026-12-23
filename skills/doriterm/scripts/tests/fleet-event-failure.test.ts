import { expect, test } from "bun:test";
import { join } from "node:path";
import { connect } from "../sdk.ts";
import { fakeCore } from "./support/fake-core.ts";

const sdk = join(import.meta.dir, "..", "sdk.ts");
const support = join(import.meta.dir, "support", "fake-core.ts");

/** A core without `machine.exec`, so no machine's executor can be started and each feed fails. */
// Inside a function: while a top-level await is pending, Bun prints what reportError gets and goes on.
const PROGRAM = `
import { connect } from ${JSON.stringify(sdk)};
import { fakeCore } from ${JSON.stringify(support)};
const core = fakeCore({ machines: [{ name: "box", state: "connected" }] });
const dt = connect({ rpc: core.rpc });
const printed = Promise.withResolvers();
const print = console.error;
console.error = (line) => { print(line); printed.resolve(); };
const listen = async () => {
  const stop = dt.bunshin.events({ topics: ["message"] }).subscribe(() => {});
  await printed.promise;
  // What reportError does to a process happens before the next turn.
  await new Promise((next) => setImmediate(next));
  stop();
  await dt.close();
  console.log("went on");
  process.exit(0);
};
void listen();
`;

test("a machine whose event feed fails is printed, and does not end the program (#5016)", async () => {
  const run = Bun.spawn([process.execPath, "-e", PROGRAM], { stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([
    new Response(run.stdout).text(),
    new Response(run.stderr).text(),
    run.exited,
  ]);

  expect({ out, code }).toEqual({ out: "went on\n", code: 0 });
  expect(err).toContain("bunshin events: ");
});

test("connect({ reportError }) receives the failure of a dt program's feed", async () => {
  const core = fakeCore({ machines: [{ name: "box", state: "connected" }] });
  const reported = Promise.withResolvers<unknown>();
  const dt = connect({ rpc: core.rpc, reportError: reported.resolve });
  const stop = dt.bunshin.events({ topics: ["message"] }).subscribe(() => undefined);

  expect(await reported.promise).toBeInstanceOf(Error);
  stop();
  await dt.close();
});
