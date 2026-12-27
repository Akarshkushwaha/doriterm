import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { coreLook } from "./core-look.ts";
import { createHcSession, type HcSession } from "./testing/hc-session.ts";

setDefaultTimeout(30_000);
let session: HcSession;
beforeAll(() => {
  session = createHcSession("doriface-core-look-test");
});
afterAll(async () => {
  await session.dispose();
});
const hc = async (...args: readonly string[]): Promise<string> => {
  const child = Bun.spawn([session.hc, ...args], { env: session.env, stdout: "pipe", stderr: "inherit" });
  const said = await new Response(child.stdout).text();
  expect(await child.exited).toBe(0);
  return said;
};

test("a terminal of the real core is looked at as it stands, over one line that ends with the look", async () => {
  const screen = join(
    import.meta.dir,
    "../../../packages/protocol/src/testing/claude-screens/2.1.356-200x120-bash-1lines-no-phone-yet.txt",
  );
  const asks = `printf '\\033]7501;state=blocked:kind=question:app=claude-code\\033\\\\'; cat '${screen}'; sleep 60`;
  await hc("run", "--bg", "--name", "asks", "--", "sh", "-c", asks);
  await hc("run", "--bg", "--name", "shell", "--", "sh", "-c", "echo ready; sleep 60");
  await hc("wait", "asks", "--output", "esc to cancel", "--timeout", "10");
  await hc("wait", "shell", "--output", "ready", "--timeout", "10");
  const look = coreLook({ hc: session.hc, session: session.name, env: session.env });
  expect(await Promise.all([look.asksPerson("asks"), look.asksPerson("shell")])).toEqual([true, false]);
  expect(look.asksPerson("nobody")).rejects.toThrow();
  await look.stop();
  expect(look.kill()).toEqual([]);
  expect(look.asksPerson("shell")).rejects.toThrow("stopping");
});
