import type { WTerm } from "@wterm/react";
import { afterEach, describe, expect, test } from "bun:test";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { HostSize } from "./host-size.ts";
import {
  applyPtyFitScale,
  clearPtyFitScale,
  computePtyFitScale,
  pansPtyZoom,
  ptyFitScaleOf,
  resetPtyZoom,
  shownCellWidth,
  startPtyZoom,
  usePtyFitScale,
} from "./pty-fit-scale.ts";

interface MockTerminalHarness {
  readonly wt: WTerm;
  readonly element: HTMLElement;
  readonly grid: HTMLElement;
  readonly ops: string[];
  readonly styles: {
    width: string;
    transformOrigin: string;
    transform: string;
    marginRight: string;
    marginBottom: string;
  };
  readonly dataset: Record<string, string | undefined>;
  /** Each scale wterm was told, with how many DOM writes had been made by then. */
  readonly told: { readonly scale: number; readonly writes: number }[];
  setRectWidth: (width: number) => void;
  setCols: (cols: number) => void;
  setOffsetHeight: (height: number) => void;
  fireGpuDrawn: () => void;
}

function createMockTerminal(initial: {
  width: number;
  cols: number;
  charWidth: number;
  dpr: number;
  offsetHeight: number;
}): MockTerminalHarness {
  const ops: string[] = [];
  let rectWidth = initial.width;
  let cols = initial.cols;
  let offsetHeight = initial.offsetHeight;
  const gpuListeners = new Set<() => void>();

  const styles = { width: "", transformOrigin: "", transform: "", marginRight: "", marginBottom: "" };
  const gridStyle = {
    get width() {
      return styles.width;
    },
    set width(value: string) {
      ops.push("write:style.width");
      styles.width = value;
    },
    get transformOrigin() {
      return styles.transformOrigin;
    },
    set transformOrigin(value: string) {
      ops.push("write:style.transformOrigin");
      styles.transformOrigin = value;
    },
    get transform() {
      return styles.transform;
    },
    set transform(value: string) {
      ops.push("write:style.transform");
      styles.transform = value;
    },
    get marginRight() {
      return styles.marginRight;
    },
    set marginRight(value: string) {
      ops.push("write:style.marginRight");
      styles.marginRight = value;
    },
    get marginBottom() {
      return styles.marginBottom;
    },
    set marginBottom(value: string) {
      ops.push("write:style.marginBottom");
      styles.marginBottom = value;
    },
  };

  const grid = {
    style: gridStyle,
    get offsetHeight() {
      ops.push("read:offsetHeight");
      return offsetHeight;
    },
  } as unknown as HTMLElement;

  const rawDataset: Record<string, string | undefined> = {};
  const dataset = new Proxy(rawDataset, {
    set(target, prop, value) {
      ops.push(`write:dataset.${String(prop)}`);
      target[String(prop)] = String(value);
      return true;
    },
    deleteProperty(target, prop) {
      ops.push(`delete:dataset.${String(prop)}`);
      return Reflect.deleteProperty(target, prop);
    },
  });

  const element = {
    dataset,
    style: {
      getPropertyValue(name: string) {
        return name === "--term-cell-width" ? `${initial.charWidth}px` : "";
      },
    },
    querySelector(selector: string) {
      ops.push(`query:${selector}`);
      return selector === ".term-grid" ? grid : null;
    },
    getBoundingClientRect() {
      return { width: rectWidth };
    },
    ownerDocument: {
      defaultView: { devicePixelRatio: initial.dpr },
    },
  } as unknown as HTMLElement;

  const told: { scale: number; writes: number }[] = [];
  const wt = {
    element,
    setFitScale(scale: number) {
      told.push({ scale, writes: ops.filter(isWriteOp).length });
    },
    get cols() {
      return cols;
    },
    onGpuDrawn(listener: () => void) {
      gpuListeners.add(listener);
      return () => void gpuListeners.delete(listener);
    },
  } as unknown as WTerm;

  return {
    wt,
    element,
    grid,
    ops,
    styles,
    dataset: rawDataset,
    told,
    setRectWidth(width: number) {
      rectWidth = width;
    },
    setCols(nextCols: number) {
      cols = nextCols;
    },
    setOffsetHeight(height: number) {
      offsetHeight = height;
    },
    fireGpuDrawn() {
      for (const listener of gpuListeners) listener();
    },
  };
}

const isWriteOp = (op: string): boolean => op.startsWith("write:") || op.startsWith("delete:");

function stubComputedStyle(): void {
  globalThis.getComputedStyle = (() => ({
    paddingLeft: "0px",
    paddingRight: "0px",
    borderLeftWidth: "0px",
    borderRightWidth: "0px",
  })) as unknown as typeof globalThis.getComputedStyle;
}

function NoFrame() {}

describe("computePtyFitScale (#3406)", () => {
  test("returns scale 1 when the PTY grid already fits inside the terminal content width", () => {
    expect(computePtyFitScale(334, 33, 10, 3)).toEqual({ scale: 1, gridWidth: 330 });
    expect(computePtyFitScale(658, 65, 10, 2.625)).toEqual({ scale: 1, gridWidth: 650 });
  });

  test("returns scale 1 for zero or invalid metrics", () => {
    expect(computePtyFitScale(0, 114, 10, 3)).toEqual({ scale: 1, gridWidth: 0 });
    expect(computePtyFitScale(334, 0, 10, 3)).toEqual({ scale: 1, gridWidth: 0 });
    expect(computePtyFitScale(334, 114, 0, 3)).toEqual({ scale: 1, gridWidth: 0 });
  });

  test("scales down a PC-width PTY grid on Galaxy Z Fold 7 cover and unfolded screens so no glyph clips", () => {
    const cases = [
      { label: "cover 345@3.13", contentWidth: 319, cols: 114, charWidth: 9.90625, dpr: 3.13 },
      { label: "cover 360@3", contentWidth: 334, cols: 114, charWidth: 10, dpr: 3 },
      { label: "cover 412@2.625", contentWidth: 386, cols: 114, charWidth: 9.90625, dpr: 2.625 },
      { label: "inner 717@2.75", contentWidth: 625, cols: 114, charWidth: 10.1875, dpr: 2.75 },
      { label: "inner 750@2.625", contentWidth: 658, cols: 114, charWidth: 9.90625, dpr: 2.625 },
      { label: "inner 800@2.625", contentWidth: 708, cols: 114, charWidth: 9.90625, dpr: 2.625 },
    ] as const;

    for (const entry of cases) {
      const { scale, gridWidth } = computePtyFitScale(entry.contentWidth, entry.cols, entry.charWidth, entry.dpr);
      expect(scale).toBeGreaterThan(0);
      expect(scale).toBeLessThan(1);
      expect(gridWidth * scale).toBeLessThanOrEqual(entry.contentWidth + 1e-9);
      expect(entry.cols * entry.charWidth * scale).toBeLessThanOrEqual(entry.contentWidth + 1e-9);
    }
  });

  test("unfolded screen receives a larger fit scale than the narrow cover screen for the same PTY", () => {
    const folded = computePtyFitScale(334, 114, 10, 3);
    const unfolded = computePtyFitScale(658, 114, 10, 2.625);
    expect(unfolded.scale).toBeGreaterThan(folded.scale);
  });

  test("accounts for GPU canvas DPR rounding when computing gridWidth", () => {
    // 100 * 8.133 = 813.3; at DPR 2, Math.round(813.3 * 2) / 2 = 1627 / 2 = 813.5 > 813.3
    const res = computePtyFitScale(813.4, 100, 8.133, 2);
    expect(res.gridWidth).toBe(813.5);
    expect(res.scale).toBeCloseTo(813.4 / 813.5, 6);
  });
});

describe("applyPtyFitScale and clearPtyFitScale idempotency (#3406)", () => {
  const originalGetComputedStyle = globalThis.getComputedStyle;
  const originalResizeObserver = globalThis.ResizeObserver;
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const originalActEnv = (globalThis as Record<string, unknown>)["IS_REACT_ACT_ENVIRONMENT"];

  afterEach(() => {
    globalThis.getComputedStyle = originalGetComputedStyle;
    globalThis.ResizeObserver = originalResizeObserver;
    if (originalWindow === undefined) Reflect.deleteProperty(globalThis, "window");
    else globalThis.window = originalWindow;
    if (originalDocument === undefined) Reflect.deleteProperty(globalThis, "document");
    else globalThis.document = originalDocument;
    if (originalActEnv === undefined) Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
    else (globalThis as Record<string, unknown>)["IS_REACT_ACT_ENVIRONMENT"] = originalActEnv;
  });

  test("reads offsetHeight before any style write and skips all DOM writes on unchanged repeated calls", () => {
    stubComputedStyle();
    const harness = createMockTerminal({ width: 360, cols: 120, charWidth: 10, dpr: 3, offsetHeight: 400 });

    applyPtyFitScale(harness.wt);

    const readIdx = harness.ops.indexOf("read:offsetHeight");
    const firstWriteIdx = harness.ops.findIndex(isWriteOp);
    expect(readIdx).toBeGreaterThanOrEqual(0);
    expect(firstWriteIdx).toBeGreaterThan(readIdx);
    expect(harness.ops.slice(firstWriteIdx)).not.toContain("read:offsetHeight");
    expect(harness.styles).toEqual({
      width: "1200px",
      transformOrigin: "top left",
      transform: "scale(0.3)",
      marginRight: "-840px",
      marginBottom: "-280px",
    });
    expect(harness.dataset["ptyFitScale"]).toBe("0.3000");

    // Repeated calls with identical metrics perform zero DOM writes and zero post-write offsetHeight reads.
    harness.ops.length = 0;
    applyPtyFitScale(harness.wt);
    applyPtyFitScale(harness.wt);
    expect(harness.ops.filter(isWriteOp)).toEqual([]);

    // Changing only offsetHeight updates only marginBottom after reading offsetHeight first.
    harness.setOffsetHeight(500);
    harness.ops.length = 0;
    applyPtyFitScale(harness.wt);
    expect(harness.ops.indexOf("read:offsetHeight")).toBeLessThan(harness.ops.findIndex(isWriteOp));
    expect(harness.ops.filter(isWriteOp)).toEqual(["write:style.marginBottom"]);
    expect(harness.styles.marginBottom).toBe("-350px");

    // Steady state again after the height update.
    harness.ops.length = 0;
    applyPtyFitScale(harness.wt);
    expect(harness.ops.filter(isWriteOp)).toEqual([]);
  });

  test("wterm is told the scale before the grid is written, and 1 before it is cleared (#5564)", () => {
    stubComputedStyle();
    const harness = createMockTerminal({ width: 360, cols: 120, charWidth: 10, dpr: 3, offsetHeight: 400 });
    expect(ptyFitScaleOf(harness.element)).toBe(1);
    expect(shownCellWidth(harness.element)).toBe(10);

    applyPtyFitScale(harness.wt);
    expect(harness.told).toEqual([{ scale: 0.3, writes: 0 }]);
    expect(ptyFitScaleOf(harness.element)).toBe(0.3);
    expect(shownCellWidth(harness.element)).toBe(3);

    harness.ops.length = 0;
    clearPtyFitScale(harness.element);
    expect(harness.told.slice(1)).toEqual([{ scale: 1, writes: 0 }]);
    expect(ptyFitScaleOf(harness.element)).toBe(1);
    expect(shownCellWidth(harness.element)).toBe(10);
  });

  test("a pinch zooms from the whole width to the device's own size and back, around the fingers (#5544)", () => {
    stubComputedStyle();
    const harness = createMockTerminal({ width: 360, cols: 120, charWidth: 10, dpr: 3, offsetHeight: 400 });
    const element = Object.assign(harness.element, {
      clientLeft: 0,
      clientTop: 0,
      clientWidth: 360,
      clientHeight: 400,
      scrollWidth: 1200,
      scrollHeight: 400,
      scrollLeft: 0,
      scrollTop: 0,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 360 }),
    });
    const tops: number[] = [];
    Object.assign(harness.wt, {
      bridge: { usingAltScreen: () => true, getScrollbackCount: () => 0 },
      scrollViewTo: (top: number) => tops.push(top),
    });
    // Not scaled: the pinch is the font size's.
    expect(startPtyZoom(harness.wt, { x: 180, y: 100 })).toBeNull();
    expect(resetPtyZoom(harness.wt)).toBe(false);

    applyPtyFitScale(harness.wt);
    expect(pansPtyZoom(element, -10, 0)).toBeNull();
    const zoom = startPtyZoom(harness.wt, { x: 180, y: 100 });
    zoom?.(2, { x: 180, y: 100 });
    expect(ptyFitScaleOf(element)).toBeCloseTo(0.6, 9);
    expect(harness.dataset["ptyZoomed"]).toBe("");
    // 180 px in at 0.3 is 360 px in at 0.6, and still under the fingers at 180.
    expect([element.scrollLeft, tops.at(-1) ?? 0].map(Math.round)).toEqual([180, 100]);
    expect([pansPtyZoom(element, -10, 2), pansPtyZoom(element, 10, 2)]).toEqual([true, true]);
    element.scrollLeft = 0;
    expect([pansPtyZoom(element, -10, 2), pansPtyZoom(element, 10, 2)]).toEqual([true, false]);

    zoom?.(20, { x: 180, y: 100 });
    expect(ptyFitScaleOf(element)).toBe(1);

    // A reconnect clears the scale and brings it back: the zoom and the place are kept.
    element.scrollLeft = 250;
    clearPtyFitScale(element);
    expect(harness.dataset["ptyZoomed"]).toBeUndefined();
    element.scrollLeft = 0;
    applyPtyFitScale(harness.wt);
    expect([ptyFitScaleOf(element), element.scrollLeft]).toEqual([1, 250]);

    startPtyZoom(harness.wt, { x: 0, y: 0 })?.(0.1, { x: 0, y: 0 });
    expect([ptyFitScaleOf(element), harness.dataset["ptyZoomed"]]).toEqual([0.3, undefined]);
    startPtyZoom(harness.wt, { x: 0, y: 0 })?.(2, { x: 0, y: 0 });
    expect(resetPtyZoom(harness.wt)).toBe(true);
    expect([ptyFitScaleOf(element), harness.dataset["ptyZoomed"]]).toEqual([0.3, undefined]);
  });

  test("a pinch after the screen's width changed starts from the whole width as it is now (#5544)", () => {
    stubComputedStyle();
    const harness = createMockTerminal({ width: 360, cols: 120, charWidth: 10, dpr: 3, offsetHeight: 400 });
    Object.assign(harness.element, { clientLeft: 0, clientTop: 0, scrollLeft: 0, scrollTop: 0 });
    Object.assign(harness.wt, {
      bridge: { usingAltScreen: () => true, getScrollbackCount: () => 0 },
      scrollViewTo: () => {},
    });
    const at = { x: 0, y: 0 };
    applyPtyFitScale(harness.wt);
    startPtyZoom(harness.wt, at)?.(2, at);
    expect(ptyFitScaleOf(harness.element)).toBeCloseTo(0.6, 9);

    // Turned, or split: the zoom is shown as it was, and the whole width is now 0.2.
    harness.setRectWidth(240);
    applyPtyFitScale(harness.wt);
    expect(ptyFitScaleOf(harness.element)).toBeCloseTo(0.6, 9);
    startPtyZoom(harness.wt, at)?.(0.25 / 0.6, at);
    expect(ptyFitScaleOf(harness.element)).toBeCloseTo(0.25, 9);
    expect(harness.dataset["ptyZoomed"]).toBe("");
  });

  test("clearPtyFitScale is a zero-query, zero-write no-op when already clear", () => {
    stubComputedStyle();
    const harness = createMockTerminal({ width: 360, cols: 120, charWidth: 10, dpr: 3, offsetHeight: 400 });

    // Never scaled: clearing performs zero DOM queries and zero DOM writes.
    clearPtyFitScale(harness.element);
    expect(harness.ops).toEqual([]);

    // After applying once, clearing resets dataset and all four inline styles.
    applyPtyFitScale(harness.wt);
    harness.ops.length = 0;
    clearPtyFitScale(harness.element);
    expect(harness.dataset["ptyFitScale"]).toBeUndefined();
    expect(harness.styles).toEqual({
      width: "",
      transformOrigin: "",
      transform: "",
      marginRight: "",
      marginBottom: "",
    });
    expect(harness.ops.filter(isWriteOp)).toEqual([
      "delete:dataset.ptyFitScale",
      "write:style.width",
      "write:style.transformOrigin",
      "write:style.transform",
      "write:style.marginRight",
      "write:style.marginBottom",
    ]);

    // Clearing again when already clear performs zero DOM queries and zero DOM writes.
    harness.ops.length = 0;
    clearPtyFitScale(harness.element);
    expect(harness.ops).toEqual([]);

    // Calling applyPtyFitScale when the grid already fits (scale >= 1) also performs zero DOM writes.
    harness.setCols(30);
    harness.ops.length = 0;
    applyPtyFitScale(harness.wt);
    expect(harness.ops.filter(isWriteOp)).toEqual([]);
  });

  test("usePtyFitScale onGpuDrawn is a zero-DOM no-op while followingPty is false and zero-write on steady following frames", async () => {
    stubComputedStyle();
    const view = {
      HTMLIFrameElement: NoFrame,
      addEventListener() {},
      removeEventListener() {},
      document: {
        activeElement: null,
        fonts: { addEventListener() {}, removeEventListener() {} },
      },
    };
    const container = {
      nodeType: 1,
      nodeName: "DIV",
      tagName: "DIV",
      namespaceURI: "http://www.w3.org/1999/xhtml",
      addEventListener() {},
      removeEventListener() {},
      ownerDocument: { addEventListener() {}, removeEventListener() {}, defaultView: view },
    } as unknown as Element;

    class StubResizeObserver {
      observe() {}
      disconnect() {}
    }

    Object.assign(globalThis, {
      IS_REACT_ACT_ENVIRONMENT: true,
      window: view,
      document: view.document,
      ResizeObserver: StubResizeObserver,
    });

    const harness = createMockTerminal({ width: 360, cols: 120, charWidth: 10, dpr: 3, offsetHeight: 400 });
    const hostSize = new HostSize(true);

    function Probe() {
      usePtyFitScale(harness.wt, hostSize);
      return null;
    }

    const root = createRoot(container);
    try {
      await act(async () => root.render(createElement(Probe)));

      // Active / unscaled state (followingPty === false): WebGL frames do zero DOM queries or writes.
      harness.ops.length = 0;
      harness.fireGpuDrawn();
      harness.fireGpuDrawn();
      harness.fireGpuDrawn();
      expect(harness.ops).toEqual([]);

      // Transition into following a wider PTY: applies once with read-before-write, then steady WebGL frames do zero writes.
      const stream = { resize: () => true, focus: () => true };
      const gridView = {
        cols: 36,
        rows: 24,
        autoResize: true,
        resize(nextCols: number) {
          gridView.cols = nextCols;
          harness.setCols(nextCols);
        },
        fit() {
          gridView.cols = 36;
          harness.setCols(36);
        },
      };
      hostSize.asks(gridView);
      harness.ops.length = 0;
      hostSize.ptySized(stream, gridView, { cols: 120, rows: 24 });
      expect(harness.dataset["ptyFitScale"]).toBe("0.3000");
      expect(harness.ops.indexOf("read:offsetHeight")).toBeLessThan(harness.ops.findIndex(isWriteOp));

      harness.ops.length = 0;
      harness.fireGpuDrawn();
      harness.fireGpuDrawn();
      expect(harness.ops.filter(isWriteOp)).toEqual([]);

      // Reclaiming input clears fit scale synchronously; subsequent WebGL frames perform zero DOM operations.
      hostSize.inputStarts(stream, gridView);
      expect(harness.dataset["ptyFitScale"]).toBeUndefined();
      harness.ops.length = 0;
      harness.fireGpuDrawn();
      harness.fireGpuDrawn();
      expect(harness.ops).toEqual([]);
    } finally {
      await act(async () => root.unmount());
    }
  });
});
