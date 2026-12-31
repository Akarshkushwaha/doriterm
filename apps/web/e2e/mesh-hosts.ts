import { spawn } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { type Browser, expect, type Page } from "@playwright/test";
import { routeRelaySockets } from "./relay-route.ts";

const PROGRAM = join(import.meta.dirname, "..", "..", "..", "tests", "relay", "support", "web-mesh-hosts.ts");

/** Two real doriface-hosts, a and b, in one mesh behind the private relay (web-mesh-hosts.ts, which lists its asks). */
export interface MeshHosts {
  /** What a's core calls b. */
  readonly machine: string;
  /** Sends one ask and resolves with what follows `answer` on the line that answers it. */
  readonly ask: (line: string, answer: string) => Promise<string>;
  /** A page paired with a, its terminals open. */
  readonly pairedPage: (browser: Browser, prepare?: (page: Page) => Promise<unknown>) => Promise<Page>;
  readonly stop: () => Promise<void>;
}

/** `strangers`: b stays out of a's mesh, so a page paired with a has no other computer to go to. */
export async function startMeshHosts({ strangers = false } = {}): Promise<MeshHosts> {
  // Playwright sets FORCE_COLOR for its workers; wrangler would colour the line the helper waits for.
  const { FORCE_COLOR: _colour, ...inherited } = process.env;
  const helper = spawn("bun", [PROGRAM], {
    stdio: ["pipe", "pipe", "inherit"],
    env: { ...inherited, NO_COLOR: "1", ...(strangers ? { MESH_JOIN: "skip" } : {}) },
  });
  if (helper.stdout === null) throw new Error("mesh-hosts has no stdout");
  const reader = createInterface({ input: helper.stdout })[Symbol.asyncIterator]();
  const nextLine = async (prefix: string): Promise<string> => {
    const next = await reader.next();
    if (next.done === true) throw new Error(`mesh-hosts ended before a ${prefix.trim()} line`);
    return next.value.startsWith(prefix) ? next.value.slice(prefix.length) : nextLine(prefix);
  };
  const ask = (line: string, answer: string): Promise<string> => {
    helper.stdin?.write(`${line}\n`);
    return nextLine(answer);
  };
  const { relayUrl, machine } = JSON.parse(await nextLine("READY ")) as { relayUrl: string; machine: string };
  return {
    machine,
    ask,
    async pairedPage(browser, prepare) {
      const page = await (await browser.newContext({ serviceWorkers: "block" })).newPage();
      await prepare?.(page);
      await routeRelaySockets(page, relayUrl);
      await page.goto(`/pair${await ask("PAIR", "LINK ")}`);
      await page.getByRole("button", { name: "They match" }).click({ timeout: 30_000 });
      await page
        .getByRole("link", { name: "Open terminals" })
        .or(page.getByRole("button", { name: "Open terminals" }))
        .click({ timeout: 60_000 });
      return page;
    },
    async stop() {
      helper.kill("SIGTERM");
      await expect.poll(() => helper.exitCode ?? helper.signalCode, { timeout: 90_000 }).not.toBeNull();
    },
  };
}
