// The exit code of `machines exec`: its failures are part of the result, not thrown, so the command
// line alone would exit 0 and `machines exec ... && next` would go on (#5022).
import { runCli, type CliIo } from "../vendor/surface/cli.ts";
import type { doritermSurface } from "./index.ts";

type Surface = ReturnType<typeof doritermSurface>;

/** Runs the command line; 1 when `machines exec` did not run to exit 0 on every machine it named. */
export const runDoriterm = async (
  surface: Surface,
  argv: readonly string[],
  given: Partial<CliIo> & { readonly cli?: string } = {},
): Promise<number> => {
  // A server's exit code is its own, whatever its clients' commands did.
  if (argv[0] === "mcp") return runCli(surface, argv, given);
  let failed = false;
  const { exec } = surface.ops.machines;
  const invoke: typeof exec.invoke = async (input) => {
    const ran = await exec.invoke(input);
    failed =
      ran.rejected.length > 0 ||
      ran.skipped.length > 0 ||
      ran.fulfilled.some(({ value }) => value.exitCode !== 0);
    return ran;
  };
  const ops = {
    ...surface.ops,
    machines: { ...surface.ops.machines, exec: { ...exec, invoke } },
  };
  const code = await runCli({ ...surface, ops }, argv, given);
  return code === 0 && failed ? 1 : code;
};
