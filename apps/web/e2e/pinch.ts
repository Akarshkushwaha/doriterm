import type { Locator, Page } from "@playwright/test";

export interface Point {
  readonly x: number;
  readonly y: number;
}

type TouchStep = "touchStart" | "touchMove" | "touchEnd";
/** Two fingers that land, move or lift: the points still down. */
export type TwoFingers = (type: TouchStep, points: readonly Point[]) => Promise<void>;

/** Two fingers on `page`: Chromium's own input, and in WebKit, which has none for two, the same events by script. */
export async function twoFingersOn(page: Page): Promise<TwoFingers> {
  if (page.context().browser()?.browserType().name() !== "chromium")
    return (type, points) => page.evaluate(scriptedFingers, { type, points });
  const cdp = await page.context().newCDPSession(page);
  return async (type, points) => {
    await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(({ x, y }, id) => ({ x, y, id })) });
  };
}

/** The pointer events and the touch event of one step, on the element the first finger came down on. */
function scriptedFingers({ type, points }: { readonly type: TouchStep; readonly points: readonly Point[] }): void {
  const page = window as Window & { scriptedFingers?: { target: Element; points: readonly Point[] } };
  const [first] = points;
  if (type === "touchStart" && first !== undefined) {
    const target = document.elementFromPoint(first.x, first.y);
    if (target !== null) page.scriptedFingers = { target, points };
  }
  const held = page.scriptedFingers;
  if (held === undefined) return;
  const { target } = held;
  const shared = { bubbles: true, cancelable: true, composed: true };
  const touchesAt = (at: readonly Point[]) =>
    at.map(({ x, y }, identifier) => ({ clientX: x, clientY: y, identifier, target }));
  // Fingers that lift are where they were last.
  const changed = touchesAt(type === "touchEnd" ? held.points : points);
  const name = { touchStart: "pointerdown", touchMove: "pointermove", touchEnd: "pointerup" }[type];
  for (const { clientX, clientY, identifier } of changed)
    target.dispatchEvent(
      new PointerEvent(name, {
        ...shared,
        clientX,
        clientY,
        pointerId: identifier + 2,
        pointerType: "touch",
        isPrimary: identifier === 0,
      }),
    );
  const event = new Event(type.toLowerCase(), shared);
  target.dispatchEvent(
    Object.defineProperties(event, { touches: { value: touchesAt(points) }, changedTouches: { value: changed } }),
  );
  if (type === "touchEnd") delete page.scriptedFingers;
  else held.points = points;
}

/** Two fingers land `from` px apart across the terminal's middle and spread or close to `to` px, in steps. */
export async function pinch(
  page: Page,
  terminal: Locator,
  from: number,
  to: number,
  release = true,
): Promise<TwoFingers> {
  const box = await terminal.boundingBox();
  if (box === null) throw new Error("the terminal has no box");
  const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
  const pair = (gap: number): Point[] => [
    { x: cx - gap / 2, y: cy },
    { x: cx + gap / 2, y: cy },
  ];
  const fingers = await twoFingersOn(page);
  await fingers("touchStart", pair(from));
  for (let step = 1; step <= 8; step++) {
    // oxlint-disable-next-line no-await-in-loop -- each move lands after the last, as a finger's does
    await fingers("touchMove", pair(from + ((to - from) * step) / 8));
  }
  if (release) await fingers("touchEnd", []);
  return fingers;
}
