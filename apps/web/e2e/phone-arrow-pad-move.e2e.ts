// #2616: the arrow pad drags by its grabber and pins with its padlock; its place and the lock are this device's, so a
// reload, or another terminal, opens it where it was left. A drag sends no key and keeps the keyboard up.
import type { Locator, Page } from "@playwright/test";
import { atRest } from "./at-rest.ts";
import { expect, test } from "./fixtures.ts";
import { expectTouchTargets, key, openPhoneTerminal, PHONE } from "./phone-key-bar.ts";

test.use({ serviceWorkers: "block", ...PHONE });

const pad = (page: Page): Locator => page.getByRole("group", { name: "Arrow keys", exact: true });
const grabber = (page: Page): Locator => key(page, "Move arrow keys");
const padlock = (page: Page): Locator => key(page, "Lock arrow keys in place");

async function openPad(page: Page): Promise<void> {
  const toggle = key(page, "Arrow keys");
  await toggle.scrollIntoViewIfNeeded();
  await toggle.click();
  await expect(pad(page)).toBeVisible();
  await atRest(page);
}

async function box(locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  const found = await locator.boundingBox();
  if (found === null) throw new Error("not laid out");
  return found;
}

/** Drags the grabber by (dx, dy) with one pointer, in steps, as a finger does. */
async function drag(page: Page, dx: number, dy: number): Promise<void> {
  const from = await box(grabber(page));
  const x = from.x + from.width / 2;
  const y = from.y + from.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 12 });
  await page.mouse.up();
}

test("the arrow pad drags by its grabber, stays on screen, pins with its padlock, and keeps its place after a reload", async ({
  page,
}) => {
  const terminal = await openPhoneTerminal(page);
  await openPad(page);
  const textarea = page.locator("[data-terminal] textarea");
  await expectTouchTargets(pad(page));
  const before = await box(pad(page));
  const screen = await terminal.innerText();

  // A drag moves the pad by the drag's distance, its tail no longer points at the key, and no key reaches the program.
  await drag(page, -60, -180);
  await expect.poll(async () => (await box(pad(page))).y).toBeCloseTo(before.y - 180, 0);
  expect((await box(pad(page))).x).toBeCloseTo(before.x - 60, 0);
  await expect(pad(page).locator('[data-slot="pad-tail"]')).toHaveCount(0);
  await expect(textarea).toBeFocused();
  await atRest(page);
  expect(await terminal.innerText()).toBe(screen);

  // Past the screen's edge the pad stops at it: the pad and its grabber stay whole on screen.
  await drag(page, -1000, -2000);
  const handle = await box(page.locator('[data-slot="pad-handle"]'));
  const edged = await box(pad(page));
  expect(Math.round(edged.x)).toBe(0);
  expect(Math.round(handle.y)).toBe(0);

  // Pinned, the grabber moves nothing.
  await drag(page, 120, 300);
  await expect.poll(async () => Math.round((await box(pad(page))).y)).toBe(Math.round(edged.y + 300));
  const pinnedAt = await box(pad(page));
  await padlock(page).click();
  await expect(padlock(page)).toHaveAttribute("aria-pressed", "true");
  await expect(textarea).toBeFocused();
  await drag(page, 80, 80);
  await atRest(page);
  expect(await box(pad(page))).toEqual(pinnedAt);

  // A reload opens the pad where it was left, still pinned: the place is this device's, kept with its keys bar.
  await page.reload();
  await expect(page.locator("[data-terminal]")).toContainText("$", { timeout: 20_000 });
  await key(page, "Show keyboard").click();
  await expect(key(page, "Hide keyboard")).toBeVisible();
  await atRest(page);
  await openPad(page);
  expect(await box(pad(page))).toEqual(pinnedAt);
  await expect(padlock(page)).toHaveAttribute("aria-pressed", "true");
});
