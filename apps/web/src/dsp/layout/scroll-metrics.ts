export interface Metrics {
  readonly top: number;
  readonly left: number;
  readonly viewW: number;
  readonly viewH: number;
  readonly contentW: number;
  readonly contentH: number;
  readonly belowCount: number;
  readonly partial: boolean;
  readonly edgeUp: boolean;
  readonly edgeDown: boolean;
}

export const ZERO_METRICS: Metrics = {
  top: 0,
  left: 0,
  viewW: 0,
  viewH: 0,
  contentW: 0,
  contentH: 0,
  belowCount: 0,
  partial: false,
  edgeUp: false,
  edgeDown: false,
};

export function sameMetrics(a: Metrics, b: Metrics): boolean {
  return (
    a.top === b.top &&
    a.left === b.left &&
    a.viewW === b.viewW &&
    a.viewH === b.viewH &&
    a.contentW === b.contentW &&
    a.contentH === b.contentH &&
    a.belowCount === b.belowCount &&
    a.partial === b.partial &&
    a.edgeUp === b.edgeUp &&
    a.edgeDown === b.edgeDown
  );
}

export const GAPS: Readonly<Record<string, string>> = {
  none: "gap-0",
  xs: "gap-0.5",
  sm: "gap-1.5",
  md: "gap-2.5",
  lg: "gap-4",
};

export function glide(view: HTMLDivElement, top: number): void {
  const behavior: ScrollBehavior =
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
  if (typeof view.scrollTo === "function") view.scrollTo({ top, behavior });
  else view.scrollTop = top;
}
