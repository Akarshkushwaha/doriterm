import { cn } from "@doriface/ui";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
  type UIEvent,
} from "react";
import type { DspNode } from "../document.ts";
import { Glyph } from "../icons.tsx";
import { useSurface } from "../interaction.tsx";
import { object, str } from "../props.ts";
import { type ScrollVariant, extentCss, nounOf, nounLabel } from "./sizes.ts";
import { commonStyle, clips } from "./box.ts";
import { type Metrics, ZERO_METRICS, sameMetrics, GAPS, glide } from "./scroll-metrics.ts";

export function Scroll({ node, children }: { readonly node: DspNode; readonly children: ReactNode }): ReactNode {
  const surface = useSurface();
  const { p } = node;
  const variant: ScrollVariant = p["variant"] === "fade" ? "fade" : "bar";
  const sticking = p["stick"] === "end";
  const barMode = p["bar"] === "always" ? "always" : "auto";
  const gapClass = GAPS[str(p["gap"]) ?? ""] ?? "gap-0";
  const noun = nounOf(p["noun"]);
  const report = p["report"] === true;
  const boundary = object(p["max"]);
  const bound = boundary === undefined ? undefined : extentCss(boundary["h"]);
  const pinProp = typeof p["pinned"] === "boolean" ? p["pinned"] : undefined;
  const pinKey = pinProp === undefined ? "default" : String(pinProp);
  const [pin, setPin] = useState<{ readonly key: string; readonly value: boolean } | null>(null);
  const pinned = !sticking ? true : pin !== null && pin.key === pinKey ? pin.value : (pinProp ?? true);
  const [metrics, setMetrics] = useState<Metrics>(ZERO_METRICS);
  const [unseen, setUnseen] = useState<readonly string[]>([]);
  const [barShown, setBarShown] = useState(false);
  const [hover, setHover] = useState(false);
  const [draggingBar, setDraggingBar] = useState(false);
  const viewRef = useRef<HTMLDivElement>(null);
  const prevIdsRef = useRef<readonly string[] | null>(null);
  const autoScrollRef = useRef(false);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reportTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const barDragRef = useRef<{ readonly pointerId: number } | null>(null);
  const scrollableRef = useRef(false);
  const pinKeyRef = useRef(pinKey);

  const measure = (): void => {
    const view = viewRef.current;
    if (view === null) return;
    const below = view.scrollHeight - view.scrollTop - view.clientHeight;
    const viewRect = view.getBoundingClientRect();
    let belowCount = 0;
    for (const child of view.children) {
      if (child.getBoundingClientRect().top >= viewRect.bottom - 1) belowCount += 1;
    }
    const next: Metrics = {
      top: view.scrollTop,
      left: view.scrollLeft,
      viewW: view.clientWidth,
      viewH: view.clientHeight,
      contentW: view.scrollWidth,
      contentH: view.scrollHeight,
      belowCount,
      partial: below > 1 && belowCount === 0,
      edgeUp: view.scrollTop > 1,
      edgeDown: below > 1,
    };
    setMetrics((previous) => (sameMetrics(previous, next) ? previous : next));
  };

  const flashBar = (): void => {
    const view = viewRef.current;
    if (view === null || view.scrollHeight <= view.clientHeight + 1) return;
    setBarShown(true);
    if (hideTimerRef.current !== null) clearTimeout(hideTimerRef.current);
    hideTimerRef.current = setTimeout(() => {
      hideTimerRef.current = null;
      setBarShown(false);
    }, 900);
  };

  const scheduleReport = (view: HTMLDivElement): void => {
    if (!report) return;
    if (reportTimerRef.current !== null) clearTimeout(reportTimerRef.current);
    reportTimerRef.current = setTimeout(() => {
      reportTimerRef.current = null;
      surface?.send({
        ev: "scroll",
        id: node.id,
        value: {
          top: view.scrollTop,
          left: view.scrollLeft,
          view: { w: view.clientWidth, h: view.clientHeight },
          content: { w: view.scrollWidth, h: view.scrollHeight },
        },
      });
    }, 120);
  };

  const onScroll = (event: UIEvent<HTMLDivElement>): void => {
    const view = event.currentTarget;
    if (autoScrollRef.current) {
      autoScrollRef.current = false;
      measure();
      return;
    }
    const atEnd = view.scrollHeight - view.scrollTop - view.clientHeight <= 1;
    measure();
    if (barMode === "auto") flashBar();
    if (sticking) {
      if (atEnd) {
        if (!pinned) setPin({ key: pinKey, value: true });
        if (unseen.length > 0) setUnseen([]);
      } else if (pinned) {
        setPin({ key: pinKey, value: false });
      } else if (unseen.length > 0) {
        const viewRect = view.getBoundingClientRect();
        const ids = node.c.map((child) => child.id);
        const remaining = unseen.filter((id) => {
          const index = ids.indexOf(id);
          const element = index < 0 ? null : view.children.item(index);
          return element === null || element.getBoundingClientRect().top >= viewRect.bottom - 1;
        });
        if (remaining.length !== unseen.length) setUnseen(remaining);
      }
    }
    scheduleReport(view);
  };

  const beginBar = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    const view = viewRef.current;
    if (view === null) return;
    const track = event.currentTarget;
    track.setPointerCapture(event.pointerId);
    barDragRef.current = { pointerId: event.pointerId };
    setDraggingBar(true);
    const rect = track.getBoundingClientRect();
    if (rect.height <= 0) return;
    const ratio = Math.min(Math.max((event.clientY - rect.top) / rect.height, 0), 1);
    const thumbFraction = view.scrollHeight <= 0 ? 1 : view.clientHeight / view.scrollHeight;
    const span = 1 - thumbFraction;
    const position = span <= 0 ? 0 : (ratio - thumbFraction / 2) / span;
    view.scrollTop = Math.min(Math.max(position, 0), 1) * (view.scrollHeight - view.clientHeight);
  };

  const moveBar = (event: PointerEvent<HTMLDivElement>): void => {
    const drag = barDragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) return;
    const view = viewRef.current;
    if (view === null) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.height <= 0) return;
    const ratio = Math.min(Math.max((event.clientY - rect.top) / rect.height, 0), 1);
    const thumbFraction = view.scrollHeight <= 0 ? 1 : view.clientHeight / view.scrollHeight;
    const span = 1 - thumbFraction;
    const position = span <= 0 ? 0 : (ratio - thumbFraction / 2) / span;
    view.scrollTop = Math.min(Math.max(position, 0), 1) * (view.scrollHeight - view.clientHeight);
  };

  const endBar = (event: PointerEvent<HTMLDivElement>): void => {
    const drag = barDragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) return;
    barDragRef.current = null;
    setDraggingBar(false);
  };

  const jumpEnd = (): void => {
    const view = viewRef.current;
    setPin({ key: pinKey, value: true });
    setUnseen([]);
    if (view !== null) view.scrollTop = view.scrollHeight;
  };

  const pageDown = (): void => {
    const view = viewRef.current;
    if (view === null) return;
    const target = Math.min(view.scrollTop + view.clientHeight * 0.85, view.scrollHeight);
    glide(view, target);
  };

  useEffect(
    () => () => {
      if (hideTimerRef.current !== null) clearTimeout(hideTimerRef.current);
      if (reportTimerRef.current !== null) clearTimeout(reportTimerRef.current);
    },
    [],
  );

  useLayoutEffect(() => {
    const view = viewRef.current;
    if (view === null) return undefined;
    if (pinKeyRef.current !== pinKey) {
      pinKeyRef.current = pinKey;
      if (sticking && pinProp === false) {
        if (view.scrollTop !== 0) {
          autoScrollRef.current = true;
          view.scrollTop = 0;
        }
        if (unseen.length > 0) setUnseen([]);
      }
    }
    const ids = node.c.map((child) => child.id);
    const previous = prevIdsRef.current;
    if (previous === null) prevIdsRef.current = ids;
    else if (previous.length !== ids.length || previous.some((id, index) => id !== ids[index])) {
      prevIdsRef.current = ids;
      if (pinned) {
        if (unseen.length > 0) setUnseen([]);
      } else {
        const known = new Set(previous);
        const viewRect = view.getBoundingClientRect();
        const added = ids.filter((id, index) => {
          if (known.has(id)) return false;
          const element = view.children.item(index);
          return element === null || element.getBoundingClientRect().top >= viewRect.bottom - 1;
        });
        if (added.length > 0) {
          setUnseen((current) => {
            const currentSet = new Set(current);
            return [...current, ...added.filter((id) => !currentSet.has(id))];
          });
        }
      }
    }
    const keepEnd = (): void => {
      if (sticking && pinned) {
        const end = view.scrollHeight - view.clientHeight;
        if (end > 0 && Math.abs(view.scrollTop - end) > 0.5) {
          autoScrollRef.current = true;
          view.scrollTop = end;
        }
      }
      measure();
    };
    keepEnd();
    const scrollable = view.scrollHeight > view.clientHeight + 1;
    const wasScrollable = scrollableRef.current;
    scrollableRef.current = scrollable;
    if (scrollable && !wasScrollable && barMode === "auto") flashBar();
    if (!scrollable && barShown) setBarShown(false);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(keepEnd);
    if (observer !== null) {
      observer.observe(view);
      for (const child of view.children) observer.observe(child);
    }
    return () => {
      observer?.disconnect();
    };
  });

  const can = metrics.contentH > metrics.viewH + 1;
  const barVisible = can && (barMode === "always" || hover || barShown || draggingBar);
  const thumbHeight = can ? Math.max((metrics.viewH / metrics.contentH) * 100, 6) : 0;
  const thumbTop = can
    ? Math.min(Math.max((metrics.top / metrics.contentH) * 100, 0), Math.max(0, 100 - thumbHeight))
    : 0;
  const chipShown = variant === "fade" && metrics.edgeDown && !(sticking && !pinned);
  const pillShown = sticking && !pinned && can && (metrics.edgeDown || unseen.length > 0);
  const stops: string[] = [];
  if (metrics.edgeUp) stops.push("transparent 0", "black 16px");
  else stops.push("black 0");
  if (metrics.edgeDown) stops.push("black calc(100% - 16px)", "transparent 100%");
  else stops.push("black 100%");
  const mask =
    variant === "fade" && (metrics.edgeUp || metrics.edgeDown)
      ? `linear-gradient(to bottom, ${stops.join(", ")})`
      : undefined;
  const viewStyle: CSSProperties | undefined =
    bound === undefined && mask === undefined
      ? undefined
      : {
          ...(bound === undefined ? {} : { maxHeight: bound }),
          ...(mask === undefined ? {} : { maskImage: mask, WebkitMaskImage: mask }),
        };
  const chipUnit = noun === undefined ? undefined : metrics.belowCount === 1 ? noun.one : noun.many;
  const chipLabel = metrics.partial ? "More" : nounLabel(metrics.belowCount, "more", noun);
  const pillUnit = noun === undefined ? undefined : unseen.length === 1 ? noun.one : noun.many;
  const pillWords = pillUnit === undefined ? "new" : `new ${pillUnit}`;
  const pillLabel = unseen.length === 0 ? "Jump to latest" : `${nounLabel(unseen.length, "new", noun)}, jump to latest`;

  return (
    <div
      className={cn(
        "sf-scroll relative flex min-h-0 min-w-0 flex-col",
        variant === "fade" && "fade",
        sticking && "stick",
        can && "can",
        clips(p) && "overflow-hidden",
      )}
      style={commonStyle(p)}
      data-id={node.id}
      data-variant={variant}
      title={str(p["title"])}
      aria-label={str(p["aria"])}
      data-role={str(p["role"])}
      data-mark={str(p["mark"])}
      data-href={str(p["href"])}
      data-tone={str(p["tone"])}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
    >
      <div
        ref={viewRef}
        role={sticking ? "log" : undefined}
        onScroll={onScroll}
        className={cn(
          "sf-scroll-view flex flex-auto min-h-0 min-w-0 flex-col overflow-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
          gapClass,
          variant === "fade" && metrics.edgeUp && "up",
          variant === "fade" && metrics.edgeDown && "down",
        )}
        style={viewStyle}
      >
        {children}
      </div>
      {can ? (
        <div
          aria-hidden="true"
          onPointerDown={beginBar}
          onPointerMove={moveBar}
          onPointerUp={endBar}
          onPointerCancel={endBar}
          onLostPointerCapture={endBar}
          className={cn(
            "absolute inset-y-0 right-0 z-10 w-3 touch-none",
            barVisible ? "cursor-pointer" : "pointer-events-none",
          )}
        >
          <div
            className={cn(
              "absolute right-0.5 rounded-full bg-muted-foreground/40 transition-[width,opacity,background-color] duration-150 motion-reduce:transition-none",
              barVisible ? "opacity-100" : "opacity-0",
              hover || draggingBar ? "w-2 bg-muted-foreground/60" : "w-1.5",
            )}
            style={{ top: `${thumbTop}%`, height: `${thumbHeight}%` }}
          />
        </div>
      ) : null}
      {chipShown ? (
        <button
          type="button"
          aria-label={`${chipLabel}, scroll down`}
          onClick={pageDown}
          className="absolute bottom-2 right-2 z-10 inline-flex items-center gap-1 rounded-full border border-border bg-card/85 px-2 py-0.5 text-[11px] text-muted-foreground shadow-sm backdrop-blur-sm transition duration-150 motion-reduce:transition-none"
        >
          {metrics.partial ? (
            <span>More</span>
          ) : (
            <>
              <span className="font-mono tabular-nums">{metrics.belowCount}</span>
              <span>{chipUnit === undefined ? "more" : `more ${chipUnit}`}</span>
            </>
          )}
          <Glyph name="arrow-down" size={11} />
        </button>
      ) : null}
      {pillShown ? (
        <button
          type="button"
          aria-label={pillLabel}
          onClick={jumpEnd}
          className={cn(
            "sf-scroll-jump absolute bottom-2 right-2 z-20 inline-flex items-center justify-center gap-1 rounded-full border border-border bg-primary text-primary-foreground shadow-sm transition duration-150 motion-reduce:transition-none",
            unseen.length === 0 ? "size-7" : "px-2.5 py-1 text-[11px] font-medium",
          )}
        >
          <Glyph name="arrow-down" size={12} />
          {unseen.length === 0 ? null : (
            <>
              <span className="font-mono tabular-nums">{unseen.length}</span>
              <span>{pillWords}</span>
            </>
          )}
        </button>
      ) : null}
    </div>
  );
}
