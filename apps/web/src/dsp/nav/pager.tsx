import { cn } from "@doriface/ui";
import type { ReactNode } from "react";
import type { DspNode } from "../document.ts";
import { Glyph } from "../icons.tsx";
import { useSurface } from "../interaction.tsx";
import { useAsked } from "../popover.tsx";
import { num, str } from "../props.ts";
import { pagerPageCount, clampPage, pageWindow, pagerRange, moreState } from "./pages.ts";

const formatCount = (value: number): string => Math.round(value).toLocaleString("en-US");

function Ring(): ReactNode {
  return (
    <span
      aria-hidden="true"
      className="inline-block size-3.5 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none"
    />
  );
}

function StepButton({
  dir,
  disabled,
  onClick,
}: {
  readonly dir: "prev" | "next";
  readonly disabled: boolean;
  readonly onClick: () => void;
}): ReactNode {
  return (
    <button
      type="button"
      role="button"
      tabIndex={-1}
      aria-label={dir === "prev" ? "Previous page" : "Next page"}
      aria-disabled={disabled || undefined}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={cn(
        "inline-flex size-7 shrink-0 items-center justify-center rounded-md transition-colors duration-150 motion-reduce:transition-none",
        disabled
          ? "cursor-default text-dim"
          : "cursor-pointer text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      <Glyph name={dir === "prev" ? "back" : "chev-r"} size={14} />
    </button>
  );
}

function RangeLabel({
  page,
  pageCount,
  total,
  size,
  pages,
  label,
  loading,
}: {
  readonly page: number;
  readonly pageCount: number;
  readonly total: unknown;
  readonly size: unknown;
  readonly pages: unknown;
  readonly label: string | undefined;
  readonly loading: boolean;
}): ReactNode {
  const range = pagerRange(page, pageCount, total, size, pages);
  const content =
    range === undefined ? (
      <span className="tabular-nums">
        <span className="text-muted-foreground">Page</span>{" "}
        <span className="font-medium text-foreground">{formatCount(page)}</span>{" "}
        <span className="text-muted-foreground">of</span>{" "}
        <span className="font-medium text-foreground">{formatCount(pageCount)}</span>
      </span>
    ) : range.start === 0 && range.end === 0 ? (
      <span className="tabular-nums">
        <span className="font-medium text-foreground">0</span> <span className="text-muted-foreground">of</span>{" "}
        <span className="font-medium text-foreground">0</span>
        {label === undefined ? null : <span className="text-muted-foreground"> {label}</span>}
      </span>
    ) : (
      <span className="tabular-nums">
        <span className="font-medium text-foreground">
          {formatCount(range.start)}–{formatCount(range.end)}
        </span>{" "}
        <span className="text-muted-foreground">of</span>{" "}
        <span className="font-medium text-foreground">{formatCount(num(total) ?? 0)}</span>
        {label === undefined ? null : <span className="text-muted-foreground"> {label}</span>}
      </span>
    );
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      {content}
      {loading ? <Ring /> : null}
    </span>
  );
}

type PagerVariant = "range" | "pages" | "more";

export function Pager({ node }: { readonly node: DspNode }): ReactNode {
  const surface = useSurface();
  const { p } = node;
  const variant: PagerVariant = p["variant"] === "pages" ? "pages" : p["variant"] === "more" ? "more" : "range";
  const pageCount = pagerPageCount(p["pages"], p["total"], p["size"]);
  const [askedPage, askPage] = useAsked<number>(p["page"]);
  const rawPage = askedPage ?? num(p["page"]) ?? 1;
  const page = clampPage(rawPage, pageCount);
  const loading = p["loading"] === true;
  const label = str(p["label"]);
  const aria = str(p["aria"]);
  const title = str(p["title"]);

  const goTo = (target: number): void => {
    if (surface === null) return;
    const next = clampPage(target, pageCount);
    if (next === page) return;
    askPage(next);
    surface.send({ ev: "change", id: node.id, value: next });
  };

  if (variant === "more") {
    const state = moreState(page, pageCount, p["total"], p["size"], p["pages"]);
    const doneText =
      num(p["total"]) === undefined
        ? `All${label === undefined ? "" : ` ${label}`} shown`
        : `All ${formatCount(num(p["total"]) ?? 0)}${label === undefined ? "" : ` ${label}`} shown`;
    const showText =
      state.offer === undefined
        ? `Show more${label === undefined ? "" : ` ${label}`}`
        : `Show ${formatCount(state.offer)} more${label === undefined ? "" : ` ${label}`}`;
    const leftText =
      state.left !== undefined
        ? `${formatCount(state.left)} left`
        : state.pagesLeft !== undefined && state.pagesLeft > 0
          ? `${formatCount(state.pagesLeft)} page${state.pagesLeft === 1 ? "" : "s"} left`
          : undefined;
    const inert = state.done || loading || surface === null;
    return (
      <div
        role="button"
        aria-disabled={inert || undefined}
        aria-busy={loading || undefined}
        aria-label={aria}
        title={title}
        data-variant="more"
        onMouseDown={(event) => event.preventDefault()}
        onClick={
          inert
            ? undefined
            : () => {
                surface.send({ ev: "action", id: node.id, act: "more" });
              }
        }
        className={cn(
          "flex min-w-0 items-center justify-center gap-2 border-t border-border pt-2 text-[13px]",
          inert ? "cursor-default" : "group cursor-pointer",
        )}
      >
        {state.done ? (
          <span className="text-muted-foreground">{doneText}</span>
        ) : (
          <span
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-lg px-3 font-medium text-primary transition-colors duration-150 motion-reduce:transition-none",
              !inert && "group-hover:bg-primary/10",
            )}
          >
            {loading ? <Ring /> : null}
            <span>{loading ? "Loading…" : showText}</span>
            {loading ? null : <Glyph name="chev" size={12} />}
          </span>
        )}
        {!state.done && leftText !== undefined ? (
          <span className="text-muted-foreground tabular-nums">· {leftText}</span>
        ) : null}
      </div>
    );
  }

  const goPrev = (): void => goTo(page - 1);
  const goNext = (): void => goTo(page + 1);

  if (variant === "pages") {
    const slots = pageWindow(page, pageCount);
    const slotWidth = `calc(${String(pageCount).length}ch + 1.25rem)`;
    return (
      <nav
        role="navigation"
        aria-label={aria ?? "Pagination"}
        aria-busy={loading || undefined}
        title={title}
        data-variant="pages"
        className="flex min-w-0 flex-wrap items-center justify-center gap-1 text-[13px]"
      >
        <StepButton dir="prev" disabled={page <= 1} onClick={goPrev} />
        {slots.map((slot, index) =>
          slot === "gap" ? (
            <span
              key={`gap-${index}`}
              aria-hidden="true"
              className="inline-flex h-7 items-center justify-center text-muted-foreground tabular-nums"
              style={{ width: slotWidth }}
            >
              …
            </span>
          ) : (
            <button
              key={slot}
              type="button"
              role="button"
              tabIndex={-1}
              aria-label={`Page ${slot}`}
              aria-current={slot === page ? "page" : undefined}
              onMouseDown={(event) => event.preventDefault()}
              onClick={slot === page ? undefined : () => goTo(slot)}
              className={cn(
                "inline-flex h-7 items-center justify-center rounded-md tabular-nums transition-colors duration-150 motion-reduce:transition-none",
                slot === page
                  ? "bg-primary/15 font-medium text-primary ring-1 ring-primary/25"
                  : "cursor-pointer text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
              style={{ width: slotWidth }}
            >
              {slot === page && loading ? <Ring /> : formatCount(slot)}
            </button>
          ),
        )}
        <StepButton dir="next" disabled={page >= pageCount} onClick={goNext} />
      </nav>
    );
  }

  return (
    <nav
      role="navigation"
      aria-label={aria ?? "Pagination"}
      aria-busy={loading || undefined}
      title={title}
      data-variant="range"
      className="flex min-w-0 items-center justify-between gap-3 text-[13px]"
    >
      <RangeLabel
        page={page}
        pageCount={pageCount}
        total={p["total"]}
        size={p["size"]}
        pages={p["pages"]}
        label={label}
        loading={loading}
      />
      <div className="inline-flex shrink-0 items-center rounded-lg border border-border">
        <StepButton dir="prev" disabled={page <= 1} onClick={goPrev} />
        <span aria-hidden="true" className="h-4 w-px bg-border" />
        <StepButton dir="next" disabled={page >= pageCount} onClick={goNext} />
      </div>
    </nav>
  );
}
