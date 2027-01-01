import { cn } from "@doriface/ui";
import { Fragment, useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import type { DspNode } from "../document.ts";
import { useSurface } from "../interaction.tsx";
import { num, str } from "../props.ts";
import {
  type SplitDir,
  type SplitVariant,
  extentCss,
  normalizeSizes,
  roundShares,
  clampShares,
  dragShares,
  paneMinFractions,
  sameShares,
} from "./sizes.ts";
import { commonStyle, clips } from "./box.ts";
import { type DragState, splitMemoryOf, savedShares } from "./split-memory.ts";

export function Split({ node, panes }: { readonly node: DspNode; readonly panes: readonly ReactNode[] }): ReactNode {
  const surface = useSurface();
  const { p } = node;
  const variant: SplitVariant = p["variant"] === "gutter" || p["variant"] === "tiles" ? p["variant"] : "hairline";
  const dir: SplitDir = p["dir"] === "col" ? "col" : "row";
  const count = panes.length;
  const identity = str(p["key"]) ?? node.id;
  const initial = normalizeSizes(p["sizes"], count);
  const sizesKey = JSON.stringify(initial);
  const grow = num(p["grow"]) ?? 0;
  const minProp = p["min"];
  const paneMins = Array.from({ length: count }, (_, index) =>
    extentCss(Array.isArray(minProp) ? minProp[index] : minProp),
  );
  const height = extentCss(p["h"]) ?? (dir === "col" ? extentCss("12lines") : undefined);
  const active = num(p["active"]);
  const activeHandle = active !== undefined && Number.isInteger(active) ? active : undefined;
  const memory = splitMemoryOf(surface?.send);
  const [dragged, setDragged] = useState<{
    readonly identity: string;
    readonly sizesKey: string;
    readonly shares: readonly number[];
  } | null>(() => {
    const saved = savedShares(memory, identity, sizesKey);
    return saved === undefined ? null : { identity, sizesKey, shares: saved };
  });
  const [held, setHeld] = useState<number | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const sourceRef = useRef({ identity, sizesKey });
  const shares =
    dragged !== null && dragged.identity === identity && dragged.sizesKey === sizesKey ? dragged.shares : initial;

  useEffect(() => {
    const source = sourceRef.current;
    if (source.identity === identity && source.sizesKey === sizesKey) return;
    sourceRef.current = { identity, sizesKey };
    memory.delete(source.identity);
    const saved = savedShares(memory, identity, sizesKey);
    if (saved === undefined) {
      memory.delete(identity);
      setDragged(null);
    } else {
      setDragged({ identity, sizesKey, shares: saved });
    }
  }, [identity, sizesKey, memory]);

  const remember = (next: readonly number[]): void => {
    memory.set(identity, { sizesKey, shares: next });
    setDragged({ identity, sizesKey, shares: next });
  };

  const dragContext = (): { readonly span: number; readonly mins: readonly number[] } | null => {
    const box = boxRef.current;
    if (box === null) return null;
    const rect = box.getBoundingClientRect();
    const span = dir === "row" ? rect.width : rect.height;
    if (span <= 0) return null;
    const computed = getComputedStyle(box);
    const cellWidth = Number.parseFloat(computed.getPropertyValue("--sf-cw")) || 8;
    const lineHeight = Number.parseFloat(computed.getPropertyValue("--sf-lh")) || 17;
    return { span, mins: paneMinFractions(minProp, count, span, cellWidth, lineHeight) };
  };

  const beginDrag = (at: number, event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0 || dragRef.current !== null) return;
    const context = dragContext();
    if (context === null) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const origin = clampShares(shares, context.mins);
    dragRef.current = {
      pointerId: event.pointerId,
      at,
      startX: event.clientX,
      startY: event.clientY,
      origin,
      shares: origin,
      mins: context.mins,
      span: context.span,
    };
    setHeld(at);
    if (!sameShares(origin, shares)) remember(origin);
  };

  const moveDrag = (at: number, event: PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId || drag.at !== at) return;
    const offset = dir === "row" ? event.clientX - drag.startX : event.clientY - drag.startY;
    const next = dragShares(drag.origin, at, offset / drag.span, drag.mins);
    if (sameShares(next, drag.shares)) return;
    dragRef.current = { ...drag, shares: next };
    remember(next);
  };

  const endDrag = (at: number, event: PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId || drag.at !== at) return;
    dragRef.current = null;
    setHeld(null);
    const final = roundShares(drag.shares);
    if (!sameShares(final, roundShares(drag.origin))) {
      surface?.send({ ev: "change", id: node.id, value: final });
    }
  };

  const cancelDrag = (at: number, event: PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId || drag.at !== at) return;
    dragRef.current = null;
    setHeld(null);
    if (sameShares(drag.origin, initial)) {
      memory.delete(identity);
      setDragged(null);
    } else {
      remember(drag.origin);
    }
  };

  const resetSizes = (): void => {
    const context = dragContext();
    if (context === null) return;
    const target = clampShares(initial, context.mins);
    const current = clampShares(shares, context.mins);
    if (sameShares(roundShares(target), roundShares(current))) return;
    if (sameShares(target, initial)) {
      memory.delete(identity);
      setDragged(null);
    } else {
      remember(target);
    }
    surface?.send({ ev: "change", id: node.id, value: roundShares(target) });
  };

  return (
    <div
      className={cn("sf-split flex min-w-0 flex-col", held !== null && "held", clips(p) && "overflow-hidden")}
      style={commonStyle(p)}
      data-id={node.id}
      data-variant={variant}
      data-dir={dir}
      title={str(p["title"])}
      aria-label={str(p["aria"])}
      data-role={str(p["role"])}
      data-mark={str(p["mark"])}
      data-href={str(p["href"])}
      data-tone={str(p["tone"])}
    >
      <div
        ref={boxRef}
        className={cn(
          "flex min-h-0 min-w-0",
          dir === "row" ? "flex-row" : "flex-col",
          grow > 0 && height === undefined && "flex-1",
          variant === "hairline" && "overflow-hidden rounded-lg border border-border bg-card",
        )}
        style={height === undefined ? undefined : { height }}
      >
        {panes.map((pane, at) => {
          const firstShare = shares[at] ?? 0;
          const secondShare = shares[at + 1] ?? 0;
          const isHeld = held === at || activeHandle === at;
          return (
            <Fragment key={at}>
              <div
                className={cn(
                  "flex min-h-0 min-w-0 flex-col",
                  variant !== "hairline" && "rounded-lg border border-border bg-card",
                )}
                style={{
                  flexGrow: firstShare,
                  flexBasis: 0,
                  minWidth: dir === "row" ? paneMins[at] : undefined,
                  minHeight: dir === "col" ? paneMins[at] : undefined,
                }}
              >
                <div className="min-h-0 min-w-0 flex-auto overflow-auto px-3 py-2.5">{pane}</div>
              </div>
              {at < count - 1 ? (
                <div
                  role="separator"
                  aria-orientation={dir === "row" ? "vertical" : "horizontal"}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(firstShare * 100)}
                  aria-label="Resize panes"
                  onPointerDown={(event) => beginDrag(at, event)}
                  onPointerMove={(event) => moveDrag(at, event)}
                  onPointerUp={(event) => endDrag(at, event)}
                  onPointerCancel={(event) => cancelDrag(at, event)}
                  onLostPointerCapture={(event) => cancelDrag(at, event)}
                  onDoubleClick={resetSizes}
                  className={cn(
                    "group relative z-10 flex shrink-0 touch-none items-center justify-center",
                    dir === "row" ? "cursor-col-resize" : "cursor-row-resize",
                    variant === "hairline" &&
                      cn(
                        "bg-border transition-colors duration-150 group-hover:bg-primary/50 motion-reduce:transition-none",
                        isHeld && "bg-primary",
                        dir === "row" ? "w-px self-stretch" : "h-px w-full",
                      ),
                    variant === "gutter" && (dir === "row" ? "w-1.5" : "h-1.5 w-full"),
                    variant === "tiles" && (dir === "row" ? "w-2" : "h-2 w-full"),
                  )}
                >
                  {variant === "hairline" ? (
                    <>
                      <span
                        aria-hidden="true"
                        className={cn(
                          "absolute",
                          dir === "row"
                            ? "-left-1.5 -right-1.5 inset-y-0 cursor-col-resize"
                            : "-bottom-1.5 -top-1.5 inset-x-0 cursor-row-resize",
                        )}
                      />
                      <span
                        aria-hidden="true"
                        className={cn(
                          "absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary shadow-sm transition duration-200 ease-out motion-reduce:transition-none",
                          isHeld
                            ? "scale-100 opacity-100"
                            : "scale-0 opacity-0 group-hover:scale-100 group-hover:opacity-100",
                          dir === "row" ? "h-6 w-0.5" : "h-0.5 w-6",
                        )}
                      />
                    </>
                  ) : null}
                  {variant === "gutter" ? (
                    <span
                      aria-hidden="true"
                      className={cn("grid gap-0.5", dir === "row" ? "grid-cols-2" : "grid-cols-3")}
                    >
                      {Array.from({ length: 6 }, (_, dot) => (
                        <span
                          key={dot}
                          className={cn(
                            "size-0.5 rounded-full transition-colors duration-150 motion-reduce:transition-none",
                            isHeld ? "bg-primary" : "bg-muted-foreground/40 group-hover:bg-muted-foreground/70",
                          )}
                        />
                      ))}
                    </span>
                  ) : null}
                  {variant === "tiles" ? (
                    <span
                      aria-hidden="true"
                      className={cn(
                        "absolute rounded-full bg-primary transition-opacity duration-150 motion-reduce:transition-none",
                        isHeld ? "opacity-100" : "opacity-0 group-hover:opacity-60",
                        dir === "row"
                          ? "inset-y-0 left-1/2 w-0.5 -translate-x-1/2"
                          : "inset-x-0 top-1/2 h-0.5 -translate-y-1/2",
                      )}
                    />
                  ) : null}
                  {isHeld ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute left-1/2 top-1/2 z-20 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-md border border-border bg-card/90 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-foreground shadow-sm backdrop-blur-sm"
                    >
                      {Math.round(firstShare * 100)}% <span className="text-muted-foreground">│</span>{" "}
                      {Math.round(secondShare * 100)}%
                    </span>
                  ) : null}
                </div>
              ) : null}
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}
