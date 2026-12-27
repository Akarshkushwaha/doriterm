import { generateX25519, relayWebSocketUrl } from "@doriface/crypto";
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateToken } from "./auth.ts";
import { requestControl } from "./control.ts";
import { type Host, startHost } from "./host.ts";
import { inviteFileFromWire } from "./invite-file.ts";
import { DeviceStore } from "./state/devices.ts";
import { PairingStore } from "./state/pairing.ts";
import { markLine } from "./system-log/join-mark.ts";
import { FakeRelay } from "./testing/fake-relay.ts";
import { createHcSession, HELLO, type HcSession } from "./testing/hc-session.ts";
import { client, field } from "./testing/offer-doc-client.ts";
import { RelayClientBridge } from "./testing/relay-client-bridge.ts";
import { openWsClient } from "./testing/ws-client.ts";

// Every way an invite is opened that may ask nobody, each on a running host: while nothing is connected, and once it is.
setDefaultTimeout(60_000);

const CLI = join(import.meta.dir, "cli.ts");

interface Running {
  readonly dir: string;
  readonly session: HcSession;
  readonly host: Host;
  readonly token: string;
  readonly logs: string[];
  /** What it wrote to the system's log. */
  readonly system: string[];
}
let relay: FakeRelay;
let bridge: RelayClientBridge;
const running: Running[] = [];

async function start(name: string, inviting = false): Promise<Running> {
  const dir = mkdtempSync(join(tmpdir(), `dh-paths-${name}-`));
  const session = createHcSession(`paths-${name}`);
  const token = generateToken();
  const logs: string[] = [];
  const system: string[] = [];
  const host = await startHost({
    listen: { hostname: "127.0.0.1", port: 0 },
    token,
    hc: session.hc,
    session: session.name,
    env: session.env,
    stateDir: dir,
    ...(inviting ? { relay: { url: relay.url } } : {}),
    systemLog: {
      write: async (hostId, mark) => void system.push(markLine(hostId, mark)),
      read: async () => ({ marks: [] }),
    },
    log: (line) => void logs.push(line),
  });
  const started = { dir, session, host, token, logs, system };
  running.push(started);
  return started;
}

beforeAll(() => {
  relay = new FakeRelay();
  bridge = new RelayClientBridge(relay);
});
afterAll(async () => {
  await bridge.stop();
  await Promise.all(running.map(({ host }) => host.stop()));
  await Promise.all(running.map(({ session }) => session.dispose()));
  for (const { dir } of running.splice(0)) rmSync(dir, { recursive: true, force: true });
  await relay.stop();
});

const connectDevice = ({ dir }: Running): void => void new DeviceStore(dir).add(generateX25519().publicKey, "phone");

test.each<[string, (on: Running) => Promise<unknown>]>([
  [
    "the app's own host, over loopback",
    async ({ host, token }) => {
      const headers = { authorization: `Bearer ${token}` };
      return (await fetch(`http://127.0.0.1:${host.port}/v1/pair`, { method: "POST", headers })).json();
    },
  ],
  ["a host that runs as a service, over host.sock", ({ dir }) => requestControl(dir, { op: "pair-open" })],
])("a device's invite of %s asks nobody only for the first device", async (_, open) => {
  const a = await start("device");
  expect(await open(a)).toMatchObject({ state: "pending", offer: { asks: false } });
  expect(new PairingStore(a.dir).read()?.unasked).toBe("app");
  connectDevice(a);
  expect(await open(a)).toMatchObject({ state: "pending", offer: { asks: true } });
  expect(new PairingStore(a.dir).read()?.unasked).toBeUndefined();
});

interface Joining {
  /** The digits it shows when the inviting side asks for them; none when it came in without. */
  readonly digits?: string;
  readonly joined: Promise<unknown>;
}

/** The installer's own command on a new machine, whose output is all a person sees there: its input is the installer. */
async function joinsByCommand(link: string, name: string): Promise<Joining> {
  const { dir } = await start(name);
  const args = ["mesh", "join", link, "--yes", "--name", name, "--relay", bridge.url, "--state-dir", dir];
  const child = Bun.spawn([process.execPath, CLI, ...args], { stdin: "ignore", stdout: "pipe", stderr: "inherit" });
  const shown = Promise.withResolvers<string | undefined>();
  const listen = async (): Promise<void> => {
    let said = "";
    for await (const chunk of child.stdout) {
      said += Buffer.from(chunk).toString();
      const digits = /This machine shows (\d{3} \d{3})\./.exec(said)?.[1];
      if (digits !== undefined) shown.resolve(digits);
    }
    shown.resolve(undefined);
    expect(await child.exited).toBe(0);
  };
  const joined = listen();
  const digits = await shown.promise;
  return digits === undefined ? { joined } : { digits, joined };
}

/** The desktop app on a new machine, which asks its own host over loopback and reads the digits there. */
async function joinsByApp(link: string, name: string): Promise<Joining> {
  const { host, token } = await start(name);
  const fragment = new URLSearchParams(new URL(link).hash.slice(1));
  fragment.set("r", relayWebSocketUrl(bridge.url));
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  const route = `http://127.0.0.1:${host.port}/v1/mesh/join`;
  const body = JSON.stringify({ link: `${link.split("#")[0]}#${fragment.toString()}`, name, digits: true });
  let over = false;
  const joined = fetch(route, { method: "POST", headers, body }).then(async (answer) => {
    over = true;
    expect(await answer.json()).toMatchObject({ meshId: expect.any(String) });
    expect(await (await fetch(route, { headers })).json()).toEqual({ digits: null });
    return undefined;
  });
  const read = async (): Promise<string | undefined> => {
    if (over) return undefined;
    const { digits } = Object(await (await fetch(route, { headers })).json());
    return typeof digits === "string" ? digits : read();
  };
  const digits = await read();
  return digits === undefined ? { joined } : { digits, joined };
}

const membersOf = async ({ dir }: Running): Promise<readonly string[]> =>
  (Object(await requestControl(dir, { op: "mesh-status" })).members ?? []).map(({ name }: { name: string }) => name);

test.each([
  ["the one-line command", false, joinsByCommand],
  ["Add this computer", true, joinsByApp],
] as const)("a machine's invite of %s asks nobody only for the first one", async (_, own, joins) => {
  const a = await start("machine", true);
  await relay.answers.next();
  // The host serves the documents from its first client on.
  const web = await openWsClient(a.host.url, a.token);
  web.socket.send(HELLO);
  await web.reader.line();
  const app = await client(a.session);
  const invite = async (request: string): Promise<string> => {
    await app.request(request, false, own);
    const answered = (value: Parameters<typeof field>[0]): boolean =>
      field(value, "request") === request && field(value, "link") !== undefined;
    return String(field(await app.until(answered), "link"));
  };
  try {
    const links = [await invite("r1")];
    const first = await joins(links[0] ?? "", "first");
    await first.joined;
    expect(first.digits).toBeUndefined();
    expect(a.logs).toContain('mesh: nobody was asked about "first" (one-line)');
    expect(await requestControl(a.dir, { op: "mesh-status" })).toMatchObject({
      notices: [{ name: "first", unasked: true }],
    });

    links.push(await invite("r2"));
    const second = await joins(links[1] ?? "", "second");
    expect(second.digits).toMatch(/^\d{3} \d{3}$/);
    expect(await membersOf(a)).not.toContain("second");
    const { nonce } = Object(await requestControl(a.dir, { op: "mesh-pending" }));
    await requestControl(a.dir, { op: "mesh-approve", nonce, approve: true, code: second.digits });
    await second.joined;
    expect(await membersOf(a)).toContain("second");
    expect(a.logs).toContain('control: approved "second" over host.sock');
    expect(a.logs).not.toContain('mesh: nobody was asked about "second" (one-line)');
    // The system's log has who came in, and nothing that lets anybody in.
    expect(a.system.map((line) => /name="(.*)"$/.exec(line)?.[1])).toEqual(["first", "second"]);
    const secrets = links.map((link) => new URLSearchParams(new URL(link).hash.slice(1)).get("p") ?? "");
    expect(secrets.map((secret) => secret.length)).toEqual([43, 43]);
    const written = a.system.join("\n");
    for (const secret of [...secrets, second.digits ?? "", (second.digits ?? "").replace(" ", ""), a.token, "pair#"])
      expect(written).not.toContain(secret);
  } finally {
    await app.close();
    web.socket.close();
  }
});

test("a script's device invite is refused once something is connected, its machine invite never asks", async () => {
  const a = await start("script", true);
  await relay.answers.next();
  const link = { relay: bridge.url };
  await requestControl(a.dir, { op: "pair", auto: true, link });
  expect(new PairingStore(a.dir).read()?.unasked).toBe("script-device");
  connectDevice(a);
  await expect(requestControl(a.dir, { op: "pair", auto: true, link })).rejects.toThrow("a device is paired");
  const { file } = inviteFileFromWire(await requestControl(a.dir, { op: "mesh-pair", auto: true, link }));
  const machine = await joinsByCommand(readFileSync(file, "utf8").trim(), "server");
  await machine.joined;
  expect(machine.digits).toBeUndefined();
  expect(a.logs).toContain('mesh: nobody was asked about "server" (script-machine)');
});
