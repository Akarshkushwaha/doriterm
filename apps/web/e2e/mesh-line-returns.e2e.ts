import { writeFileSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { lastKeyAnswered, noteAnswers } from "./answered-keys.ts";
import { flips, recordFlips } from "./machine-flips.ts";
import { type MeshHosts, startMeshHosts } from "./mesh-hosts.ts";
import { PRIVATE_RELAY_SKIP } from "./private-relay.ts";

// The mesh's own line (`connect --mesh`, through the hosts' line grants and the real relay code) breaks and comes back:
// the twins of machine-blip, terminal-reconnect-machine and hidden-pane-reattach, which use a line of their own (#2289).
test.skip(process.env["DORIFACE_RELAY_DIR"] === undefined, PRIVATE_RELAY_SKIP);
test.use({ serviceWorkers: "block" });
test.describe.configure({ mode: "serial" });
test.setTimeout(240_000);

let hosts: MeshHosts;
let page: Page;
/** The shell on b that the helper started, on screen. */
let terminal: Locator;
let address = "";

test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  hosts = await startMeshHosts();
  page = await hosts.pairedPage(browser, noteAnswers);
  await page
    .getByRole("button", { name: /\bon-b\b/ })
    .filter({ hasText: hosts.machine })
    .first()
    .click({ timeout: 60_000 });
  const shown = page.locator(`[data-terminal^="${hosts.machine}/"]:visible`).first();
  await expect(shown).toContainText("$", { timeout: 30_000 });
  address = (await shown.getAttribute("data-terminal")) ?? "";
  terminal = page.locator(`[data-terminal="${address}"]`);
});

test.afterAll(async () => {
  await page?.context().close();
  await hosts?.stop();
});

/** Runs in the shell on b, and is known to have arrived there; the word it prints is not in what is typed. */
const says = async (into: Locator, word: string): Promise<void> => {
  await into.getByRole("textbox").focus();
  await page.keyboard.type(`echo ${word}-$((40+2))`);
  await page.keyboard.press("Enter");
  await expect(into).toContainText(`${word}-42`, { timeout: 30_000 });
  await lastKeyAnswered(page);
};
/**
 * Runs `during` while the shell on b waits for a file, which is written once `during` is over. What the shell prints then
 * comes over the line that was made anew: before that, a key would be typed into the break, and the person told so.
 */
const throughBreak = async (word: string, during: () => Promise<unknown>): Promise<void> => {
  const go = test.info().outputPath("go");
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`until [ -e '${go}' ]; do sleep 0.1; done; echo ${word}-$((40+2))`);
  await page.keyboard.press("Enter");
  await lastKeyAnswered(page);
  await during();
  writeFileSync(go, "");
};
/** The line is gone for as long as it takes the page to say so. */
const cutUntilShown = async (): Promise<void> => {
  await hosts.ask("CUT", "CUT");
  const row = page.locator(`[data-machine-header="${hosts.machine}"]`);
  await expect(row).toHaveAttribute("title", `${hosts.machine}, reconnecting`, { timeout: 30_000 });
  await hosts.ask("HEAL", "HEALED");
};
const notice = (): Locator => page.locator("[data-held-input]");

test("the mesh line breaks and comes back: neither the machine nor its tab flips, and the same terminal goes on", async () => {
  await says(terminal, "before");
  await recordFlips(page, hosts.machine, address);
  await throughBreak("line", cutUntilShown);
  await expect(terminal).toContainText("line-42", { timeout: 30_000 });
  await says(terminal, "after");
  await expect(terminal).toContainText("before-42");
  await expect(notice()).toHaveCount(0);
  expect(await flips(page)).toEqual([]);
});

test("the other computer's host stops and starts again: the same terminal goes on, with what it showed", async () => {
  await throughBreak("host", async () => {
    await hosts.ask("STOP", "STOPPED");
    await hosts.ask("START", "STARTED");
  });
  await expect(terminal).toContainText("host-42", { timeout: 30_000 });
  await says(terminal, "restarted");
  await expect(terminal).toContainText("after-42");
  await expect(notice()).toHaveCount(0);
});

test("a pane out of view as the line breaks: shown again, it has what was printed meanwhile, and goes on", async () => {
  await throughBreak("hidden", async () => {
    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await page
      .getByRole("menuitem", { name: /Terminal/ })
      .first()
      .click();
    const other = page.locator(
      `[data-focused="true"] [data-terminal^="${hosts.machine}/"]:not([data-terminal="${address}"])`,
    );
    await expect(other).toContainText("$", { timeout: 30_000 });
    await expect(terminal).toBeHidden();
    await cutUntilShown();
  });
  await page.getByRole("tablist", { name: "Tabs" }).getByRole("tab").first().click();
  await expect(terminal).toBeVisible();
  await expect(terminal).toContainText("hidden-42", { timeout: 30_000 });
  await says(terminal, "again");
});

test("the first computer's host is gone: a fresh page reaches the same terminal over the other computer's own connection", async () => {
  await hosts.ask("STOP_INVITER", "STOPPED");
  await page.reload();
  // b is now the page's own computer: its terminals carry no machine's name.
  const direct = page.locator(`[data-terminal="${address.slice(hosts.machine.length + 1)}"]`);
  await expect(direct).toContainText("again-42", { timeout: 60_000 });
  await says(direct, "directly");
});
