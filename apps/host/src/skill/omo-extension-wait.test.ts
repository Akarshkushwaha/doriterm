import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { hostAgentSkill } from "../commands/skill.ts";
import { MARKER_FILE } from "./agent-skill.ts";
import {
  extensionBundle,
  extensionDir,
  extensionFile,
  liveChild,
  makeScratch,
  recordFor,
  removeScratch,
  type Scratch,
  setupOld,
  controlledTimer,
  writeHolderIn,
  currentBootAtMs,
} from "./omo-extension.test-support.ts";
import { SKILL_RECHECK_MS } from "./skill-recheck.ts";
import { skillHooks } from "./skill-host.ts";

let scratch: Scratch;
let savedAgentDir: string | undefined;
const stopping: (() => Promise<void>)[] = [];

beforeEach(() => {
  savedAgentDir = process.env["OMO_CODING_AGENT_DIR"];
  delete process.env["OMO_CODING_AGENT_DIR"];
  scratch = makeScratch();
});
afterEach(async () => {
  await Promise.all(stopping.splice(0).map((stop) => stop()));
  if (savedAgentDir !== undefined) process.env["OMO_CODING_AGENT_DIR"] = savedAgentDir;
  else delete process.env["OMO_CODING_AGENT_DIR"];
  removeScratch(scratch);
});

const writeHolder = (name: string, value: unknown): string => writeHolderIn(scratch.omoAgent, name, value);

describe("an omo extension update waits for open omo sessions (#5249)", () => {
  test("changed files wait for a real live session, and the injected recheck installs them once it ends", async () => {
    await setupOld(scratch);
    const dir = extensionDir(scratch);
    const file = extensionFile(scratch);
    const snapshot = () =>
      [dir, file, join(dir, MARKER_FILE)].map((path) => {
        const { ino, mtimeMs, ctimeMs } = statSync(path);
        return { ino, mtimeMs, ctimeMs };
      });
    const before = snapshot();
    const child = await liveChild(stopping);
    writeHolder(`${child.pid}.json`, recordFor(child));
    const timer = controlledTimer();
    let refreshed = 0;
    const hooks = skillHooks(
      hostAgentSkill(undefined, scratch.home, [extensionBundle("0.1.37")]),
      () => (refreshed += 1),
      () => {},
      timer.timer,
    );

    await hooks.refreshOutdated();

    expect(snapshot()).toEqual(before);
    expect((await hooks.status()).dirs).toEqual([
      { dir: "~/.omo/agent/extensions", state: "outdated", version: "0.1.36", waiting: "open-session" },
    ]);
    expect(timer.armed()).toBe(1);
    expect(timer.periods).toEqual([SKILL_RECHECK_MS]);
    expect(refreshed).toBe(1);

    await timer.fire();
    expect(snapshot()).toEqual(before);
    expect(timer.armed()).toBe(1);
    expect(refreshed).toBe(1);

    await child.stop();
    await timer.fire();

    expect(readFileSync(file, "utf8")).toContain("0.1.37");
    expect((await hooks.status()).dirs).toEqual([
      { dir: "~/.omo/agent/extensions", state: "installed", version: "0.1.37" },
    ]);
    expect(timer.armed()).toBe(0);
    expect(refreshed).toBe(2);
    await hooks.stop();
  });

  const nonHolding: readonly [string, () => Promise<void>][] = [
    ["no sessions directory", async () => undefined],
    [
      "a dead pid",
      async () => {
        const gone = Bun.spawn(["true"]);
        await gone.exited;
        writeHolder(`${gone.pid}.json`, {
          pid: gone.pid,
          bootAtMs: currentBootAtMs(),
          processStartedAtMs: Date.now() - 3_600_000,
        });
      },
    ],
    [
      "another boot",
      async () => {
        const child = await liveChild(stopping);
        writeHolder(`${child.pid}.json`, { ...recordFor(child), bootAtMs: currentBootAtMs() - 10 * 60_000 });
      },
    ],
    [
      "a reused pid",
      async () => {
        const child = await liveChild(stopping);
        writeHolder(`${child.pid}.json`, { ...recordFor(child), processStartedAtMs: child.startedAtMs - 60_000 });
      },
    ],
    ["a malformed record", async () => void writeHolder("1.json", "{not json")],
  ];
  test.each(nonHolding)("%s does not hold the update", async (_name, arrange) => {
    await setupOld(scratch);
    await arrange();
    const host = hostAgentSkill(undefined, scratch.home, [extensionBundle("0.1.37")]);

    await host.refreshOutdated();

    expect(readFileSync(extensionFile(scratch), "utf8")).toContain("0.1.37");
    expect((await host.status()).dirs).toEqual([
      { dir: "~/.omo/agent/extensions", state: "installed", version: "0.1.37" },
    ]);
  });
});
