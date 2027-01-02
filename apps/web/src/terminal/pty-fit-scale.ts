import type { WTerm } from "@wterm/react";
import { useEffect } from "react";
import type { HostSize } from "./host-size.ts";
import type { Finger } from "./pinch-font.ts";

export interface PtyFitMetrics {
  /** Scale factor in (0, 1] applied to `.term-grid` so all PTY columns fit inside the terminal's content box. */
  readonly scale: number;
  /** Natural unscaled width of the PTY grid in CSS px (accounting for GPU canvas DPR rounding). */
  readonly gridWidth: number;
}

interface AppliedPtyFit {
  readonly wt: WTerm;
  readonly scale: number;
  /** The scale that shows the whole width: `scale` is above it once a pinch zoomed in. */
  readonly fit: number;
  readonly grid: HTMLElement;
  readonly width: string;
  readonly transform: string;
  readonly marginRight: string;
  readonly marginBottom: string;
  readonly fitScale: string;
}

/** Tracks the last fit scale applied to each `.wterm` element so unchanged frames skip all DOM writes. */
const appliedFits = new WeakMap<HTMLElement, AppliedPtyFit>();

/** A person's zoom into a followed grid (#5544): the scale they pinched to, and where they had panned to sideways. */
interface PtyZoom {
  readonly scale: number;
  readonly left: number;
}

/** Kept for the view's life, over a reconnect too; a view at the whole width has none. */
const zooms = new WeakMap<HTMLElement, PtyZoom>();
/** A pinch that ends this close to the whole width shows the whole width. */
const FIT_SNAP = 1.02;

/**
 * Computes the horizontal scale factor needed to fit `cols` columns of width `charWidth` inside `contentWidth` without
 * right-edge clipping (#3406). Returns `{ scale: 1, gridWidth }` when the grid already fits or inputs are unset.
 */
export function computePtyFitScale(contentWidth: number, cols: number, charWidth: number, dpr: number): PtyFitMetrics {
  if (!(contentWidth > 0) || !(cols > 0) || !(charWidth > 0)) return { scale: 1, gridWidth: 0 };
  const ratio = dpr > 0 ? dpr : 1;
  const natural = cols * charWidth;
  const gridWidth = Math.max(natural, Math.round(natural * ratio) / ratio);
  if (gridWidth <= contentWidth) return { scale: 1, gridWidth };
  return { scale: contentWidth / gridWidth, gridWidth };
}

const px = (value: string): number => Number.parseFloat(value) || 0;

/** The scale `.term-grid` is shown at inside `element`: 1 unless it follows a wider PTY. */
export const ptyFitScaleOf = (element: HTMLElement): number => appliedFits.get(element)?.scale ?? 1;

/**
 * The width a cell takes on screen, for whatever is placed or hit-tested over the grid from outside it. wterm writes the
 * cell's own width on the terminal's style, so this is read without a style flush; NaN before it has measured one.
 */
export const shownCellWidth = (element: HTMLElement): number =>
  Number.parseFloat(element.style.getPropertyValue("--term-cell-width")) * ptyFitScaleOf(element);

/** Clears any fit-to-width transform from `.term-grid` so wterm measures and draws at native 1:1 scale. */
export function clearPtyFitScale(element: HTMLElement): void {
  const prev = appliedFits.get(element);
  const hasDataset = element.dataset["ptyFitScale"] !== undefined;
  if (prev === undefined && !hasDataset) return;
  const zoom = zooms.get(element);
  if (zoom !== undefined) zooms.set(element, { ...zoom, left: element.scrollLeft });
  prev?.wt.setFitScale(1);
  appliedFits.delete(element);
  if (hasDataset) delete element.dataset["ptyFitScale"];
  if (element.dataset["ptyZoomed"] !== undefined) delete element.dataset["ptyZoomed"];
  const grid = prev?.grid ?? element.querySelector<HTMLElement>(".term-grid");
  if (grid === null) return;
  if (grid.style.width !== "") grid.style.width = "";
  if (grid.style.transformOrigin !== "") grid.style.transformOrigin = "";
  if (grid.style.transform !== "") grid.style.transform = "";
  if (grid.style.marginRight !== "") grid.style.marginRight = "";
  if (grid.style.marginBottom !== "") grid.style.marginBottom = "";
}

/** Measures the terminal's unscaled cell width from wterm's own CSS variable or its `.term-size-probe` on `.wterm`. */
function unscaledCharWidth(element: HTMLElement): number {
  const fromVar = px(element.style.getPropertyValue("--term-cell-width"));
  if (fromVar > 0) return fromVar;
  return element.querySelector(".term-size-probe")?.getBoundingClientRect().width ?? 0;
}

/**
 * Fits `.term-grid` (both DOM rows and the WebGL `.term-gpu-canvas` inside it) into the terminal's inner content box
 * when following a wider PTY (#3406), compensating vertical layout height so scroll ends at the bottom row. wterm is told
 * the scale before the transform changes, so the history it draws, its scrolling and its input field match (#5564). A
 * grid the person zoomed into is shown at their scale instead, and pans (#5544).
 */
export function applyPtyFitScale(wt: WTerm): void {
  const element = wt.element;
  const grid = element.querySelector<HTMLElement>(".term-grid");
  if (grid === null) return;
  const style = getComputedStyle(element);
  const rect = element.getBoundingClientRect();
  const contentWidth =
    rect.width -
    px(style.paddingLeft) -
    px(style.paddingRight) -
    px(style.borderLeftWidth) -
    px(style.borderRightWidth);
  const dpr = element.ownerDocument.defaultView?.devicePixelRatio ?? 1;
  const { scale: fit, gridWidth } = computePtyFitScale(contentWidth, wt.cols, unscaledCharWidth(element), dpr);
  if (fit >= 1) {
    clearPtyFitScale(element);
    return;
  }
  const zoom = zooms.get(element);
  const scale = Math.min(1, Math.max(fit, zoom?.scale ?? fit));
  const zoomed = scale > fit;
  const naturalHeight = grid.offsetHeight;
  const width = `${gridWidth}px`;
  const transform = `scale(${scale})`;
  // The browser counts the unscaled box as content to scroll to: both margins take off what the scale does (#5544).
  const marginRight = `${-(gridWidth * (1 - scale))}px`;
  const marginBottom = naturalHeight > 0 ? `${-(naturalHeight * (1 - scale))}px` : "";
  const fitScale = scale.toFixed(4);
  const prev = appliedFits.get(element);
  const sameGrid = prev !== undefined && prev.grid === grid && element.dataset["ptyFitScale"] === prev.fitScale;
  const sameZoom = prev !== undefined && prev.scale > prev.fit === zoomed;
  if (
    sameGrid &&
    sameZoom &&
    prev.width === width &&
    prev.transform === transform &&
    prev.marginRight === marginRight &&
    prev.marginBottom === marginBottom
  ) {
    // Zoomed in, a new width of the screen changes only what the whole width is: the next pinch measures from it.
    if (prev.fit !== fit) appliedFits.set(element, { ...prev, fit });
    return;
  }
  wt.setFitScale(scale, zoomed);
  if (!sameGrid || prev.width !== width) grid.style.width = width;
  if (!sameGrid) grid.style.transformOrigin = "top left";
  if (!sameGrid || prev.transform !== transform) grid.style.transform = transform;
  if (!sameGrid || prev.marginRight !== marginRight) grid.style.marginRight = marginRight;
  if (!sameGrid || prev.marginBottom !== marginBottom) {
    if (marginBottom !== "" || grid.style.marginBottom !== "") grid.style.marginBottom = marginBottom;
  }
  if (!sameGrid || prev.fitScale !== fitScale) element.dataset["ptyFitScale"] = fitScale;
  if (zoomed && !sameZoom) element.dataset["ptyZoomed"] = "";
  else if (!zoomed && element.dataset["ptyZoomed"] !== undefined) delete element.dataset["ptyZoomed"];
  appliedFits.set(element, { wt, scale, fit, grid, width, transform, marginRight, marginBottom, fitScale });
  if (prev === undefined && zoomed && zoom !== undefined) element.scrollLeft = zoom.left;
}

/**
 * Two fingers land on a followed grid, `at` their middle: returns what zooms it as they spread by `ratio`, or null when
 * the grid is not scaled and a pinch changes the font size (#5544). It goes from the whole width up to the size this
 * device draws its own text at, and what was under the fingers stays under them. A view on the end of its history stays
 * on the end, so it goes on following the output.
 */
export function startPtyZoom(wt: WTerm, at: Finger): ((ratio: number, at: Finger) => void) | null {
  const element = wt.element;
  const from = appliedFits.get(element)?.scale;
  if (from === undefined) return null;
  const box = element.getBoundingClientRect();
  const style = getComputedStyle(element);
  const left = box.left + element.clientLeft + px(style.paddingLeft);
  const top = box.top + element.clientTop + px(style.paddingTop);
  const held = { x: (element.scrollLeft + at.x - left) / from, y: (element.scrollTop + at.y - top) / from };
  const follows =
    wt.bridge?.usingAltScreen() === false &&
    wt.bridge.getScrollbackCount() > 0 &&
    element.scrollHeight - element.scrollTop - element.clientHeight < 5;
  return (ratio, to) => {
    const fit = appliedFits.get(element)?.fit;
    if (fit === undefined) return;
    const scale = Math.min(1, from * ratio);
    if (scale <= fit * FIT_SNAP) zooms.delete(element);
    else zooms.set(element, { scale, left: element.scrollLeft });
    applyPtyFitScale(wt);
    const shown = ptyFitScaleOf(element);
    element.scrollLeft = held.x * shown - (to.x - left);
    // Said to wterm either way: with fingers down it takes the sideways scroll for the reader leaving the end.
    if (follows) wt.scrollToBottom();
    else wt.scrollViewTo(held.y * shown - (to.y - top));
  };
}

/** Shows a followed grid's whole width again; false when the grid is not scaled. */
export function resetPtyZoom(wt: WTerm): boolean {
  if (!appliedFits.has(wt.element)) return false;
  zooms.delete(wt.element);
  applyPtyFitScale(wt);
  return true;
}

/**
 * Whether a finger moving by (`dx`, `dy`) pans a grid the person zoomed into: there is more of it on that side. Null when
 * the grid is not zoomed.
 */
export function pansPtyZoom(element: HTMLElement, dx: number, dy: number): boolean | null {
  const applied = appliedFits.get(element);
  if (applied === undefined || applied.scale <= applied.fit) return null;
  const sideways = Math.abs(dx) > Math.abs(dy);
  const at = sideways ? element.scrollLeft : element.scrollTop;
  const end = sideways ? element.scrollWidth - element.clientWidth : element.scrollHeight - element.clientHeight;
  return (sideways ? dx : dy) > 0 ? at > 0 : at < end - 1;
}

/**
 * Scales a terminal that is following another viewer's wider PTY (`hostSize.followingPty`) so all columns stay visible
 * without right-edge clipping on phones, foldables (cover and unfolded screens), and narrow panes (#3406). Restores
 * native 1:1 scale synchronously before `fitOwnBox()` whenever this view reclaims or leads the PTY again.
 */
export function usePtyFitScale(wt: WTerm | null, hostSize: HostSize): void {
  useEffect(() => {
    if (wt === null) return undefined;
    const element = wt.element;
    const grid = element.querySelector<HTMLElement>(".term-grid");
    const sync = (): void => {
      if (hostSize.followingPty) applyPtyFitScale(wt);
      else clearPtyFitScale(element);
    };
    const onGpuDrawn = (): void => {
      if (hostSize.followingPty) applyPtyFitScale(wt);
    };
    const stopFollowing = hostSize.onFollowingPty((following) => {
      if (following) applyPtyFitScale(wt);
      else clearPtyFitScale(element);
    });
    const observer = new ResizeObserver(sync);
    observer.observe(element);
    if (grid !== null) observer.observe(grid);
    window.addEventListener("resize", sync);
    document.fonts.addEventListener("loadingdone", sync);
    const stopGpu = wt.onGpuDrawn(onGpuDrawn);
    sync();
    return () => {
      stopFollowing();
      observer.disconnect();
      window.removeEventListener("resize", sync);
      document.fonts.removeEventListener("loadingdone", sync);
      stopGpu();
      clearPtyFitScale(element);
    };
  }, [wt, hostSize]);
}
