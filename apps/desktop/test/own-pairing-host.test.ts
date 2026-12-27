// The app and a host that already runs on this computer: the host asks, and the app answers through its local socket.
import { startHost } from "@doriface/host";
import { createHcSession, FakeRelay, type HcSession, RelayClientBridge } from "@doriface/host/testing";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DeviceStore } from "../../host/src/state/devices.ts";
import { LocalHost, LocalHostStartError } from "../src/main/local-host.ts";
import { OwnPairing } from "../src/main/own-pairing.ts";
import { requestRunningHost } from "../src/main/running-host.ts";

const CLI = join(import.meta.dir, "..", "..", "host", "src", "cli.ts");
/** The bundled host's program, which only Windows asks through. */
const COMMAND = { file: process.execPath, args: [CLI] };
const scratch = mkdtempSync(join(tmpdir(), "own-pairing-"));
const stateDir = join(scratch, "host");
const relay = new FakeRelay();
const bridge = new RelayClientBridge(relay);
let hc: HcSession;
let host: Awaited<ReturnType<typeof startHost>>;

beforeAll(async () => {
  hc = createHcSession("own-pairing");
  host = await startHost({
    listen: { hostname: "127.0.0.1", port: 0 },
    token: "own-pairing-token-own-pairing-token-own",
    hc: hc.hc,
    session: hc.name,
    env: hc.env,
    stateDir,
    relay: { url: relay.url },
    log: () => undefined,
  });
  await relay.answers.next();
}, 30_000);
afterAll(async () => {
  await host.stop();
  await bridge.stop();
  await relay.stop();
  await hc.dispose();
  rmSync(scratch, { recursive: true, force: true });
});

const names = (): readonly string[] => new DeviceStore(stateDir).list().map((each) => each.name);

/** Pairs an app with `link`: who was paired before it answered for itself with `admit`, and what that answer gave. */
async function pairs(name: string, link: string, admit: (digits: string) => Promise<boolean>) {
  // The app's page pairs as any device does; the host's own connect command stands in for it here.
  const args = ["connect", link, "--relay", bridge.url, "--state-dir", join(scratch, name), "--name", name];
  const device = Bun.spawn([process.execPath, CLI, ...args], { stdin: "ignore", stdout: "ignore", stderr: "pipe" });
  let said = "";
  let before: readonly string[] | undefined;
  let admitted: boolean | undefined;
  const decoder = new TextDecoder();
  for await (const chunk of device.stderr) {
    said += decoder.decode(chunk, { stream: true });
    const digits = /Compare this code there: (\d{3} \d{3})/.exec(said)?.[1];
    if (digits !== undefined && admitted === undefined) {
      before = names();
      admitted = await admit(digits);
    }
  }
  return { before, admitted };
}

test("the app is let in once it sends the digits of its own pairing through the host's local socket", async () => {
  // The app finds that a host runs here already, as it starts its own.
  const app = new LocalHost({
    command: COMMAND,
    hc: () => hc.hc,
    cwd: tmpdir(),
    env: { ...hc.env, DORIFACE_HOST_STATE_DIR: stateDir },
    log: () => undefined,
    stateDir: () => stateDir,
  });
  const started = await app.start().catch((error: unknown) => error);
  const link = started instanceof LocalHostStartError ? (started.failure.offer?.link ?? "") : "";
  expect(await pairs("This app", link, (digits) => app.admitThisApp(digits))).toEqual({ before: [], admitted: true });
  expect(names()).toEqual(["This app"]);
}, 30_000);

test("the app is let in the same way where it asks through the bundled host's program, as on Windows", async () => {
  const before = names();
  const ask = (dir: string, request: Readonly<Record<string, unknown>>) =>
    requestRunningHost(dir, request, COMMAND, undefined, "win32");
  const own = new OwnPairing(ask);
  const reply = await ask(stateDir, { op: "pair-offer" });
  own.offerFetched();
  const link = reply.kind === "ok" ? Object(reply.result).offer.link : "";
  expect(await pairs("Windows app", link, (digits) => own.admit(stateDir, digits))).toEqual({ before, admitted: true });
  expect(names()).toEqual([...before, "Windows app"]);
}, 30_000);
