import { describe, expect, test } from "bun:test";
import { connect } from "../sdk.ts";
import { toBase64 } from "../src/json.ts";
import { runDoriterm } from "../surface/exit-code.ts";
import { doritermSurface } from "../surface/index.ts";
import { fakeCore } from "./support/fake-core.ts";

const run = async (exit: number | null, argv: readonly string[]) => {
  const core = fakeCore({
    machines: [
      { name: "box", state: "connected" },
      { name: "away", state: "unreachable" },
    ],
    exec: () => ({
      code: exit,
      stdout: toBase64("hi\n"),
      stderr: "",
      ms: 1,
      ...(exit === null ? { timed_out: true } : {}),
    }),
  });
  const out: string[] = [];
  const code = await runDoriterm(doritermSurface(connect({ rpc: core.rpc })), argv, {
    cli: "dt",
    out: (text) => out.push(text),
    err: (text) => out.push(text),
  });
  return { code, out: out.join("\n") };
};
const exec = (...on: readonly string[]): readonly string[] => [
  ...["machines", "exec", "--command", "x"],
  ...on.flatMap((name) => ["--on", name]),
];

describe("the exit code of machines exec (#5022)", () => {
  test("a command that exits 0 on every machine exits 0", async () => {
    expect((await run(0, exec("box"))).code).toBe(0);
  });

  test("a command that fails or is ended on a machine exits 1, with the whole result printed", async () => {
    const failed = await run(3, exec("box"));

    expect(failed.code).toBe(1);
    expect(JSON.parse(failed.out)).toMatchObject({
      fulfilled: [{ machine: "box", value: { exitCode: 3, stdout: "hi\n" } }],
    });
    expect((await run(null, exec("box"))).code).toBe(1);
  });

  test("a machine that is unknown or not connected exits 1, though the others ran it", async () => {
    const unknown = await run(0, exec("box", "nosuch"));
    const skipped = await run(0, exec("all"));

    expect(unknown.code).toBe(1);
    expect(JSON.parse(unknown.out).rejected).toHaveLength(1);
    expect(skipped.code).toBe(1);
    expect(JSON.parse(skipped.out).skipped).toHaveLength(1);
  });

  test("a usage error stays 2, and other calls keep 0", async () => {
    expect((await run(0, ["machines", "exec"])).code).toBe(2);
    expect((await run(3, ["machines", "list"])).code).toBe(0);
  });
});
