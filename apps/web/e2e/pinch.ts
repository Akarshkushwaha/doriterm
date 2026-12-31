import type { CDPSession, Locator, Page } from "@playwright/test";

export interface Point {
  readonly x: number;
  readonly y: number;
}

export async function twoFingers(cdp: CDPSession, type: "touchStart" | "touchMove" | "touchEnd", points: Point[]) {
  await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(({ x, y }, id) => ({ x, y, id })) });
}

/** Two fingers land `from` px apart across the terminal's middle and spread or close to `to` px, in steps. */
export async function pinch(
  page: Page,
  terminal: Locator,
  from: number,
  to: number,
  release = true,
): Promise<CDPSession> {
  const box = await terminal.boundingBox();
  if (box === null) throw new Error("the terminal has no box");
  const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
  const pair = (gap: number): Point[] => [
    { x: cx - gap / 2, y: cy },
    { x: cx + gap / 2, y: cy },
  ];
  const cdp = await page.context().newCDPSession(page);
  await twoFingers(cdp, "touchStart", pair(from));
  for (let step = 1; step <= 8; step++) {
    // oxlint-disable-next-line no-await-in-loop -- each move lands after the last, as a finger's does
    await twoFingers(cdp, "touchMove", pair(from + ((to - from) * step) / 8));
  }
  if (release) await twoFingers(cdp, "touchEnd", []);
  return cdp;
}
