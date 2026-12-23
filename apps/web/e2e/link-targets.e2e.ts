import type { Locator, Page } from "@playwright/test";
import { hostCore } from "./core-doc.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { commandModifier } from "./platform-keys.ts";
import { openSettingsSection } from "./settings-sections.ts";

test.use({ serviceWorkers: "block" });

const URL_TEXT = "https://example.com/link-target";

/** Every href the page asked to open in a new tab; window.open is stubbed so a test never leaves the page. */
const opened = (page: Page): Promise<string[]> =>
  page.evaluate(() => (Reflect.get(window, "__opened") as string[] | undefined) ?? []);

async function linkPoint(terminal: Locator): Promise<{ x: number; y: number }> {
  const row = terminal
    .locator(".term-row:not(.term-scrollback-row)")
    .filter({ hasText: /^see http/ })
    .last();
  await expect(row).toBeVisible({ timeout: 15_000 });
  const box = await row.boundingBox();
  const cell = await terminal.evaluate((element) =>
    parseFloat(getComputedStyle(element).getPropertyValue("--term-cell-width")),
  );
  if (box === null) throw new Error("the row has no box");
  return { x: box.x + 10.5 * cell, y: box.y + box.height / 2 };
}

async function clickLink(page: Page, terminal: Locator): Promise<void> {
  const at = await linkPoint(terminal);
  const mod = (await commandModifier(page)) === "super" ? "Meta" : "Control";
  await page.keyboard.down(mod);
  await page.mouse.click(at.x, at.y);
  await page.keyboard.up(mod);
}

async function chooseWebTarget(page: Page, label: string): Promise<void> {
  await page.goto("/settings");
  await openSettingsSection(page, "Links");
  const segment = page.getByRole("group", { name: "Web links open in" }).getByRole("button", { name: label });
  await segment.click();
  await expect(segment).toHaveAttribute("aria-pressed", "true");
  await page.goto("/");
}

test("Settings, Links decides what Cmd/Ctrl+click on a web link does (#3091)", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    const seen: string[] = [];
    Object.defineProperty(window, "__opened", { value: seen });
    window.open = (url?: string | URL) => {
      seen.push(String(url));
      return null;
    };
  });
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`echo 'see ${URL_TEXT} now'`);
  await page.keyboard.press("Enter");

  // The default keeps today's behaviour: the link opens at once.
  await clickLink(page, terminal);
  await expect.poll(() => opened(page)).toEqual([URL_TEXT]);

  await chooseWebTarget(page, "Ask");
  const asked = page.locator("[data-terminal]").last();
  await clickLink(page, asked);
  const menu = page.getByRole("menu", { name: "Link" });
  await expect(menu).toContainText(URL_TEXT);
  expect(await opened(page)).toEqual([]);
  await page.keyboard.press("Escape");

  await chooseWebTarget(page, "Copy link");
  await clickLink(page, page.locator("[data-terminal]").last());
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(URL_TEXT);
  expect(await opened(page)).toEqual([]);
  await expect(menu).toHaveCount(0);
});

for (const { whose, own } of [
  { whose: "this computer", own: true },
  { whose: "another computer", own: false },
])
  test(`in the desktop app, a localhost link of a connected host on ${whose} ${own ? "opens its page" : "names that host"}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const core = Promise.withResolvers<string>();
    await page.exposeFunction("thisComputer", () => (own ? core.promise : "another-core"));
    await page.addInitScript(() => {
      const made: string[] = [];
      Object.defineProperty(window, "__made", { value: made });
      Reflect.set(window, "doriface", {
        loopbackSupport: async () => ({ core: await Reflect.get(window, "thisComputer")(), net: false }),
        forwardLoopback: async () => ({ refused: "unknown method" }),
        browser: {
          show: async (_id: string, url: string) => void made.push(url),
          hide: async () => undefined,
          close: async () => undefined,
          command: async () => undefined,
          onState: () => () => undefined,
        },
      });
    });
    await page.goto("/");
    const { id, name } = hostCore();
    core.resolve(id);
    const terminal = await openNewTerminal(page);
    await terminal.getByRole("textbox").focus();
    await page.keyboard.type("echo 'see http://localhost:5173/ now'");
    await page.keyboard.press("Enter");
    await clickLink(page, terminal);
    const pane = page.locator('[data-slot="browser"]');
    const made = (): Promise<string[]> => page.evaluate(() => Reflect.get(window, "__made"));
    if (own) {
      await expect.poll(made).toEqual(["http://localhost:5173/"]);
      await expect(pane.getByText(/^via /)).toHaveCount(0);
      return;
    }
    await expect(pane.getByRole("heading", { name: `localhost:5173 on ${name}` })).toBeVisible();
    await expect(pane.getByText(`via ${name}`)).toBeVisible();
    expect(await made()).toEqual([]);
    await page.screenshot({ path: test.info().outputPath("other-host.png") });
  });
