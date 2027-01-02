import type { Locator } from "@playwright/test";
import { coreSize, sizesAgree } from "./core-size.ts";
import { expect, test } from "./fixtures.ts";
import { fakeSoftKeyboard } from "./phone-key-bar.ts";
import { pinch, twoFingersOn } from "./pinch.ts";
import { drawWithDom, drawWithWebgl } from "./preedit-ink.ts";
import { cellAt, desktopLeads, endLedTerminals, enter, numbered, watch } from "./scaled-view.ts";
import { Touch } from "./touch.ts";

// #5544: a phone that watches a wider terminal shows its whole width in tiny letters (pty-fit-scale.ts). A pinch makes
// those letters larger, a finger then pans to the rest, and the phone's own text size stays what it was.
test.use({
  serviceWorkers: "block",
  hasTouch: true,
  isMobile: true,
  deviceScaleFactor: 2,
  viewport: { width: 390, height: 844 },
});
endLedTerminals();

/** What a person sees of the terminal: how wide a letter is, which part of the grid, and the phone's text size. */
const seen = (terminal: Locator) =>
  terminal.evaluate((element) => {
    const cell = Number.parseFloat(element.style.getPropertyValue("--term-cell-width"));
    return {
      letter: cell * Number(element.dataset["ptyFitScale"] ?? "1"),
      left: element.scrollLeft,
      /** How wide the whole grid is on screen. */
      width: element.querySelector(".term-row")?.getBoundingClientRect().width ?? 0,
      leftEnd: element.scrollWidth - element.clientWidth,
      top: element.scrollTop,
      topEnd: element.scrollHeight - element.clientHeight,
      font: getComputedStyle(element).fontSize,
      pageWider: document.documentElement.scrollWidth > innerWidth,
    };
  });

/** One finger moves the picture by (`dx`, `dy`) from the terminal's middle. */
async function pan(terminal: Locator, touch: Touch, dx: number, dy: number): Promise<void> {
  const box = await terminal.boundingBox();
  if (box === null) throw new Error("the terminal has no box");
  const from = { x: box.x + box.width / 2 - dx / 2, y: box.y + box.height / 2 - dy / 2 };
  const to = { x: from.x + dx, y: from.y + dy };
  await touch.down(from);
  await touch.drag(from, to, 12);
  await touch.up(to);
}

for (const renderer of ["webgl", "dom"] as const)
  test(`a pinch enlarges a watched wider terminal, a finger pans it, and the phone's text size stays (${renderer})`, async ({
    page,
    browser,
  }) => {
    await (renderer === "webgl" ? drawWithWebgl : drawWithDom)(page);
    await fakeSoftKeyboard(page);
    const { address, pc } = await desktopLeads(browser, `zoom-${renderer}`);
    try {
      const deskSize = coreSize(address);
      const terminal = await watch(page, address);
      const before = await seen(terminal);

      await pinch(page, terminal, 80, 160);
      await expect.poll(async () => (await seen(terminal)).letter).toBeCloseTo(before.letter * 2, 1);
      const zoomed = await seen(terminal);
      expect(zoomed).toMatchObject({ font: before.font, pageWider: false });
      // All of the grid can be reached, and nothing past it.
      expect(Math.abs(zoomed.leftEnd - (zoomed.width - before.width))).toBeLessThan(3);
      // The middle of the picture is still in the middle, and the view is still on the end of the output.
      expect(Math.abs(zoomed.left - zoomed.leftEnd / 2)).toBeLessThan(20);
      const fromEnd = async () => {
        const now = await seen(terminal);
        return now.topEnd - now.top;
      };
      await expect.poll(fromEnd).toBeLessThan(2);

      const touch = await Touch.on(page);
      await pan(terminal, touch, -200, 0);
      await expect.poll(async () => (await seen(terminal)).left).toBeGreaterThan(zoomed.left + 100);
      await pan(terminal, touch, -300, 0);
      await expect.poll(async () => (await seen(terminal)).left).toBeGreaterThanOrEqual(zoomed.leftEnd - 1);

      // Output that comes meanwhile is followed, and neither moves the picture sideways nor makes it small again.
      await enter(pc, numbered(201, 260));
      await expect(terminal).toContainText("LINE-260", { timeout: 15_000 });
      await expect
        .poll(async () => {
          const now = await seen(terminal);
          return now.topEnd - now.top < 2 && now.left >= zoomed.leftEnd - 1 && now.letter === zoomed.letter;
        })
        .toBe(true);
      // Up the history by finger, as before.
      await pan(terminal, touch, 0, 300);
      await expect.poll(fromEnd).toBeGreaterThan(200);
      expect(coreSize(address)).toBe(deskSize);

      // Used, the terminal takes the phone's own width, at the phone's own text size.
      await page.getByRole("button", { name: "Show keyboard", exact: true }).click();
      await page.keyboard.type("x");
      await expect(terminal).not.toHaveAttribute("data-pty-fit-scale");
      await expect.poll(() => coreSize(address)).not.toBe(deskSize);
      await expect.poll(() => sizesAgree(address, terminal)).toBe("agree");
      const own = await seen(terminal);
      expect(own.font).toBe(before.font);
      expect(own.leftEnd).toBeLessThanOrEqual(0);
    } finally {
      await pc.context().close();
    }
  });

test("two quick taps with two fingers show the whole width again (#5544)", async ({ page, browser }) => {
  const { address, pc } = await desktopLeads(browser, "zoom-reset");
  try {
    const terminal = await watch(page, address);
    const before = await seen(terminal);
    await pinch(page, terminal, 60, 180);
    await expect.poll(async () => (await seen(terminal)).letter).toBeGreaterThan(before.letter * 2.5);
    const pair = [
      { x: 120, y: 400 },
      { x: 220, y: 400 },
    ];
    const fingers = await twoFingersOn(page);
    for (let tap = 0; tap < 2; tap++) {
      // oxlint-disable-next-line no-await-in-loop -- the second tap follows the first
      await fingers("touchStart", pair);
      // oxlint-disable-next-line no-await-in-loop -- a tap lifts before the next lands
      await fingers("touchEnd", []);
    }
    await expect.poll(() => seen(terminal)).toMatchObject({ letter: before.letter, left: 0, font: before.font });
  } finally {
    await pc.context().close();
  }
});

test("a zoomed full-screen program pans to each corner and stays there as it redraws (#5544)", async ({
  page,
  browser,
}) => {
  // WebKit would draw on a canvas, and the page's text waits while a program writes all the time.
  await drawWithDom(page);
  // Lower than the desktop's screen at this size, as with a keyboard or in a small window.
  await page.setViewportSize({ width: 390, height: 520 });
  const { address, pc } = await desktopLeads(browser, "zoom-full");
  try {
    const deskSize = coreSize(address);
    // A program that fills the screen, asks for the mouse and draws a counter ten times a second.
    await enter(
      pc,
      String.raw`printf '\033[?1049h\033[?1000h\033[?1006h\033[H'; i=1; while [ $i -lt $(tput lines) ]; do echo "ROW-$i"; i=$((i+1)); done; while :; do i=$((i+1)); printf '\033[1;1HTICK-%06d ' $i; sleep 0.1; done`,
    );
    const terminal = await watch(page, address);
    await expect(terminal).toContainText("TICK-", { timeout: 15_000 });
    const before = await seen(terminal);
    await pinch(page, terminal, 40, 320);
    await expect.poll(async () => (await seen(terminal)).letter).toBeGreaterThan(before.letter * 2.5);
    const zoomed = await seen(terminal);
    expect(zoomed.topEnd).toBeGreaterThan(100);

    const touch = await Touch.on(page);
    const tick = () => terminal.evaluate((element) => /TICK-(\d+)/.exec(element.textContent ?? "")?.[1] ?? "");
    const staysAt = async (corner: { readonly left: number; readonly top: number }): Promise<void> => {
      await expect
        .poll(async () => {
          const now = await seen(terminal);
          return Math.max(Math.abs(now.left - corner.left), Math.abs(now.top - corner.top));
        })
        .toBeLessThan(2);
      const drawn = await tick();
      await expect.poll(async () => Number(await tick()) - Number(drawn)).toBeGreaterThan(5);
      const now = await seen(terminal);
      expect(Math.max(Math.abs(now.left - corner.left), Math.abs(now.top - corner.top))).toBeLessThan(2);
    };
    for (const way of [1, -1]) {
      for (let swipe = 0; swipe < 4; swipe++) {
        // oxlint-disable-next-line no-await-in-loop -- one swipe after the other
        await pan(terminal, touch, 320 * way, 0);
        // oxlint-disable-next-line no-await-in-loop -- one swipe after the other
        if (swipe < 2) await pan(terminal, touch, 0, 240 * way);
      }
      // oxlint-disable-next-line no-await-in-loop -- one corner after the other
      await staysAt(way > 0 ? { left: 0, top: 0 } : { left: zoomed.leftEnd, top: zoomed.topEnd });
    }
    // The swipes past an edge were no input: the desktop still has its size.
    expect(coreSize(address)).toBe(deskSize);
    // The cell under a finger is still found where it is drawn.
    const last = await cellAt(terminal, "ROW-", 0);
    expect(last.cell).toBeCloseTo(zoomed.letter, 1);
  } finally {
    await pc.context().close();
  }
});
