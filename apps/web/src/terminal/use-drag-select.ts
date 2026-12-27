import type { PinnedRange } from "@wterm/dom";
import type { WTerm } from "@wterm/react";
import { useEffect, useEffectEvent } from "react";
import { currentPlatform } from "../keys/trigger.ts";
import { heldSelection, holdSelection, onHeldSelection, releaseSelection } from "./held-selection.ts";

/** The most a drag past an edge scrolls in one frame, in px: about the pace of a browser's own drag. */
const EDGE_SCROLL_PX = 80;

/** What a press takes: a drag goes on by characters from a single click, by words from a double, by lines from a triple. */
const unitOf = (clicks: number): "edge" | "word" | "line" => (clicks < 2 ? "edge" : clicks === 2 ? "word" : "line");

/** The terminals whose drag is holding its selection now. */
const selecting = new WeakSet<Element>();

/** Whether a drag in `element` is holding its selection and mirroring it into the document for the moment. */
export const dragSelecting = (element: Element): boolean => selecting.has(element);

/**
 * Selects with the mouse: the press pins what is drawn under the pointer to its cells, the drag reaches from there to the
 * pointer, and the view holds that text from the moment it was reached (held-selection.ts). So output that redraws or
 * scrolls the lines meanwhile changes nothing (#5109, #5153), and the document keeps no selection once the button is up
 * that would stop an input method from composing (#592). Past the top or bottom edge the view scrolls on for as long as
 * the pointer is there. A selection holds at most the thousand lines the terminal keeps drawn for one, and stops there.
 *
 * The press is cancelled only once the pin stands; without one it is left to the browser, as it was before, so a drag
 * can never do worse than that. A cancelled press gives the browser no selection of its own: that one is tied to the
 * rows' text nodes, which each redraw replaces. While the button is down the held range is mirrored into the document,
 * so a script or a test that reads the page's selection sees it as before. With Shift this selects whatever the program
 * asked of the mouse, as in Ghostty and xterm; without, a program that takes the mouse gets the press. A drag takes the
 * keyboard from whatever had it outside the terminal, and from the terminal's own field once it moves, as a drag of the
 * browser's own rows did. Alt is wterm's rectangle, and a Ctrl or Cmd press on a link never gets here (terminal-links.tsx).
 */
export function useDragSelect(wt: WTerm | null, onPress: () => void): void {
  const pressed = useEffectEvent(onPress);
  useEffect(() => {
    if (wt === null) return undefined;
    const element = wt.element;
    const doc = element.ownerDocument;
    let unit: ReturnType<typeof unitOf> = "edge";
    let press: PinnedRange | null = null;
    let at = { x: 0, y: 0 };
    let frame = 0;
    let multiClick = false;
    let wheeled = false;
    let cleared = false;
    let moved = false;
    let applying = false;
    let mirroring = false;
    let stopMirror: (() => void) | null = null;

    const clearMirror = (): void => {
      if (!mirroring) return;
      mirroring = false;
      applying = true;
      try {
        doc.getSelection()?.removeAllRanges();
      } finally {
        applying = false;
      }
    };
    const mirror = (): void => {
      if (!selecting.has(element) || cleared || press === null) return;
      const selection = doc.getSelection();
      const held = heldSelection(element);
      if (selection === null) return;
      if (held?.range == null || held.range.collapsed || !held.range.startContainer.isConnected) {
        clearMirror();
        return;
      }
      applying = true;
      try {
        selection.removeAllRanges();
        selection.addRange(held.range);
      } finally {
        applying = false;
      }
      mirroring = true;
    };
    const onSelectionChange = (): void => {
      if (!selecting.has(element) || applying || cleared || !mirroring) return;
      const selection = doc.getSelection();
      if (selection === null || selection.rangeCount === 0 || selection.isCollapsed) {
        cleared = true;
        releaseSelection(element);
      }
    };
    const extend = (): void => {
      if (cleared) return;
      // First where the pointer is: on a canvas that brings the rows up to date, and the press is read from those.
      // Off the terminal's side it reaches the end or start of the terminal, as the browser's own drag did there.
      const box = element.getBoundingClientRect();
      const side = at.y >= box.top && at.y <= box.bottom && (at.x > box.right || at.x < box.left);
      const to =
        press === null
          ? null
          : side
            ? wt.drawnUnit(
                at.x > box.right ? box.right - 1 : box.left + 1,
                at.x > box.right ? box.bottom - 1 : box.top + 1,
                unit,
                true,
                true,
                press,
              )
            : wt.drawnUnit(at.x, at.y, unit, true, true, press);
      const from = press?.range() ?? null;
      if (from === null || to === null) return;
      const range = doc.createRange();
      const first = from.compareBoundaryPoints(Range.START_TO_START, to) <= 0 ? from : to;
      const last = from.compareBoundaryPoints(Range.END_TO_END, to) >= 0 ? from : to;
      range.setStart(first.startContainer, first.startOffset);
      range.setEnd(last.endContainer, last.endOffset);
      if (range.collapsed) releaseSelection(element);
      else holdSelection(element, range);
    };
    const scrollAtEdge = (): void => {
      frame = 0;
      const { top, bottom } = element.getBoundingClientRect();
      const past = at.y < top ? at.y - top : at.y > bottom ? at.y - bottom : 0;
      const before = element.scrollTop;
      element.scrollTop += Math.max(-EDGE_SCROLL_PX, Math.min(EDGE_SCROLL_PX, 2 * past));
      if (element.scrollTop === before) return;
      extend();
      frame = requestAnimationFrame(scrollAtEdge);
    };
    const stop = (): void => {
      press?.dispose();
      press = null;
      cancelAnimationFrame(frame);
      frame = 0;
      wheeled = false;
      moved = false;
      selecting.delete(element);
      clearMirror();
      stopMirror?.();
      stopMirror = null;
      doc.removeEventListener("selectionchange", onSelectionChange);
      element.removeEventListener("wheel", onWheel);
      element.removeEventListener("scroll", onScroll);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp, true);
      cleared = false;
    };
    const reach = (event: MouseEvent): void => {
      // Output that moves under a pointer at rest is not reached.
      if (event.clientX === at.x && event.clientY === at.y) return;
      at = { x: event.clientX, y: event.clientY };
      if (!moved) {
        moved = true;
        // A drag takes the keyboard from the terminal's own field too, as a press on the rows did; a click leaves it.
        const active = doc.activeElement;
        if (active instanceof HTMLElement && element.contains(active) && active !== doc.body) active.blur();
      }
      extend();
    };
    const onWheel = (): void => void (wheeled = true);
    // What the wheel brings under a pointer at rest is, once its rows are drawn.
    const onScroll = (): void => {
      if (wheeled) requestAnimationFrame(extend);
    };
    const onMove = (event: MouseEvent): void => {
      // The button was let go outside the window.
      if ((event.buttons & 1) === 0) return stop();
      reach(event);
      if (frame === 0) frame = requestAnimationFrame(scrollAtEdge);
    };
    const onUp = (event: MouseEvent): void => {
      if (event.button !== 0) return;
      if (!cleared && mirroring) {
        const selection = doc.getSelection();
        if (selection === null || selection.rangeCount === 0 || selection.isCollapsed) {
          cleared = true;
          releaseSelection(element);
        }
      }
      if (!cleared) reach(event);
      stop();
    };
    const onDown = (event: MouseEvent): void => {
      stop();
      multiClick = false;
      if (event.button !== 0 || event.altKey || opensMenu(event) || onScrollbar(element, event)) return;
      unit = unitOf(event.detail);
      const nearest = unit === "edge";
      const live = event.shiftKey || !wt.bridge?.mouseTracking?.();
      const range = wt.drawnUnit(event.clientX, event.clientY, unit, nearest, live);
      if (range === null) return;
      // Cancel the press only once the pin stands: without one the browser selects as it always did.
      const pinned = wt.pinRange(range, () => undefined, true);
      // A plain drag is left to the browser unless its press pins. A double or triple click holds the word or line it
      // was drawn over, as it did before, even when the frame under it has moved on (#5109).
      if (pinned === null && unit === "edge") return;
      press = pinned;
      event.preventDefault();
      letGo(element);
      pressed();
      multiClick = event.detail >= 2;
      at = { x: event.clientX, y: event.clientY };
      cleared = false;
      selecting.add(element);
      stopMirror = onHeldSelection(element, mirror);
      doc.addEventListener("selectionchange", onSelectionChange);
      if (!range.collapsed) holdSelection(element, range);
      else mirror();
      element.addEventListener("wheel", onWheel, { passive: true });
      element.addEventListener("scroll", onScroll);
      window.addEventListener("mousemove", onMove);
      // Before the terminal's own listeners, which copy what is held.
      window.addEventListener("mouseup", onUp, true);
    };
    // wterm selects a word or line of its own on the click that ends a double or triple click.
    const onClick = (event: MouseEvent): void => {
      if (multiClick && event.detail >= 2) event.preventDefault();
    };
    element.addEventListener("mousedown", onDown, { capture: true });
    element.addEventListener("click", onClick, { capture: true });
    window.addEventListener("blur", stop);
    return () => {
      stop();
      element.removeEventListener("mousedown", onDown, { capture: true });
      element.removeEventListener("click", onClick, { capture: true });
      window.removeEventListener("blur", stop);
    };
  }, [wt]);
}

/** Ctrl and a click are a Mac's right click. */
const opensMenu = (event: MouseEvent): boolean => event.ctrlKey && currentPlatform() === "mac";

const onScrollbar = (element: HTMLElement, event: MouseEvent): boolean =>
  event.target === element &&
  event.clientX >= element.getBoundingClientRect().left + element.clientLeft + element.clientWidth;

/** What the cancelled press would have done to the page: whatever was selected or focused outside `element` is let go. */
function letGo(element: HTMLElement): void {
  const doc = element.ownerDocument;
  const selection = doc.getSelection();
  if (selection !== null && !selection.isCollapsed) selection.removeAllRanges();
  const active = doc.activeElement;
  if (active instanceof HTMLElement && !element.contains(active)) active.blur();
}
