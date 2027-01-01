import { cn } from "@doriface/ui";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { DspNode } from "../document.ts";
import { Glyph } from "../icons.tsx";
import { useSurface } from "../interaction.tsx";
import { Popover, useAsked, type PopoverAnchor } from "../popover.tsx";
import { object, str } from "../props.ts";

interface NavSub {
  readonly id: string;
  readonly label: string;
  readonly detail: string | undefined;
  readonly icon: string | undefined;
}

interface NavItem {
  readonly id: string;
  readonly label: string;
  readonly icon: string | undefined;
  readonly count: string | undefined;
  readonly subs: readonly NavSub[];
}

const detailText = (value: unknown): string | undefined =>
  typeof value === "string" ? value : typeof value === "number" && Number.isFinite(value) ? String(value) : undefined;

const countText = (value: unknown): string | undefined =>
  typeof value === "string"
    ? value === ""
      ? undefined
      : value
    : typeof value === "number" && Number.isFinite(value)
      ? String(value)
      : undefined;

export function parseNavItems(value: unknown): readonly NavItem[] {
  if (!Array.isArray(value)) return [];
  const items: NavItem[] = [];
  for (const raw of value) {
    const record = object(raw);
    if (record === undefined) continue;
    const id = str(record["id"]);
    if (id === undefined || id === "") continue;
    const subs: NavSub[] = [];
    if (Array.isArray(record["items"])) {
      for (const rawSub of record["items"]) {
        const subRecord = object(rawSub);
        if (subRecord === undefined) continue;
        const subId = str(subRecord["id"]);
        if (subId === undefined || subId === "") continue;
        subs.push({
          id: subId,
          label: str(subRecord["label"]) ?? subId,
          detail: detailText(subRecord["detail"]),
          icon: str(subRecord["icon"]),
        });
      }
    }
    items.push({
      id,
      label: str(record["label"]) ?? id,
      icon: str(record["icon"]),
      count: countText(record["count"]),
      subs,
    });
  }
  return items;
}

type NavVariant = "pills" | "links";

export function Nav({ node }: { readonly node: DspNode }): ReactNode {
  const surface = useSurface();
  const { p } = node;
  const variant: NavVariant = p["variant"] === "links" ? "links" : "pills";
  const items = parseNavItems(p["items"]);
  const [askedActive, askActive] = useAsked<string>(p["active"]);
  const active = askedActive ?? str(p["active"]);
  const [askedOpen, askOpen] = useAsked<string | null>(p["open"]);
  const openProp = str(p["open"]) ?? null;
  const openId = askedOpen !== undefined ? askedOpen : openProp;
  const openItem = items.find((item) => item.id === openId && item.subs.length > 0);
  const activeItem = items.find((item) => item.id === active || item.subs.some((sub) => sub.id === active));
  const activeItemId = activeItem?.id;
  const itemsKey = items
    .map((item) => `${item.id}:${item.label}:${item.count ?? ""}:${item.subs.map((sub) => sub.id).join(",")}`)
    .join("|");

  const barRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef(new Map<string, HTMLElement>());
  const [anchor, setAnchor] = useState<PopoverAnchor | null>(null);
  const [ink, setInk] = useState<{ readonly left: number; readonly width: number } | null>(null);

  useLayoutEffect(() => {
    if (openItem === undefined) {
      setAnchor(null);
      return;
    }
    const trigger = itemRefs.current.get(openItem.id) ?? null;
    if (variant === "links") {
      const bar = barRef.current;
      if (bar === null) return;
      setAnchor({ rect: bar.getBoundingClientRect(), trigger });
    } else if (trigger !== null) {
      setAnchor({ rect: trigger.getBoundingClientRect(), trigger });
    }
  }, [openItem?.id, variant, itemsKey]);

  useLayoutEffect(() => {
    if (variant !== "links") {
      setInk(null);
      return;
    }
    const bar = barRef.current;
    const item = activeItemId === undefined ? undefined : itemRefs.current.get(activeItemId);
    if (bar === null || item === undefined) {
      setInk(null);
      return;
    }
    const measure = (): void => {
      const barRect = bar.getBoundingClientRect();
      const itemRect = item.getBoundingClientRect();
      const next = { left: itemRect.left - barRect.left, width: itemRect.width };
      setInk((prev) =>
        prev !== null && Math.abs(prev.left - next.left) < 0.5 && Math.abs(prev.width - next.width) < 0.5 ? prev : next,
      );
    };
    measure();
    if (typeof ResizeObserver !== "function") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    observer.observe(item);
    return () => observer.disconnect();
  }, [variant, activeItemId, itemsKey]);

  const select = (itemId: string): void => {
    if (surface === null) return;
    askActive(itemId);
    surface.send({ ev: "select", id: node.id, item: itemId });
  };

  const clickItem = (item: NavItem): void => {
    if (surface === null) return;
    if (item.subs.length > 0) {
      askOpen(openId === item.id ? null : item.id);
      return;
    }
    select(item.id);
  };

  const pickSub = (sub: NavSub): void => {
    if (surface === null) return;
    askActive(sub.id);
    askOpen(null);
    surface.send({ ev: "select", id: node.id, item: sub.id });
  };

  const itemRef =
    (id: string) =>
    (element: HTMLElement | null): void => {
      if (element === null) itemRefs.current.delete(id);
      else itemRefs.current.set(id, element);
    };

  const panelWidth =
    variant === "links" && anchor !== null && "rect" in anchor
      ? { width: anchor.rect.right - anchor.rect.left }
      : undefined;

  return (
    <div className={cn("min-w-0", variant === "links" ? "w-full" : "w-fit")}>
      <div
        ref={barRef}
        role="menubar"
        data-variant={variant}
        className={cn(
          variant === "links"
            ? "relative flex w-full items-center gap-1 border-b border-border"
            : "inline-flex w-fit items-center gap-0.5 rounded-[11px] bg-muted p-[3px]",
        )}
      >
        {items.map((item) => {
          const itemActive = item.id === activeItemId;
          const itemOpen = openItem?.id === item.id;
          const hasSubs = item.subs.length > 0;
          return (
            <div
              key={item.id}
              ref={itemRef(item.id)}
              role="menuitem"
              data-item={item.id}
              aria-current={itemActive ? "page" : undefined}
              aria-haspopup={hasSubs ? "menu" : undefined}
              aria-expanded={hasSubs ? itemOpen : undefined}
              onClick={() => clickItem(item)}
              onMouseDown={(event) => event.preventDefault()}
              className={cn(
                "flex cursor-pointer items-center gap-1.5 text-[13px] font-medium transition-colors duration-150 motion-reduce:transition-none",
                variant === "links"
                  ? cn(
                      "relative h-9 px-2.5 text-muted-foreground hover:text-foreground",
                      itemActive && "text-foreground",
                    )
                  : cn(
                      "h-[26px] rounded-[11px] px-2.5",
                      itemActive
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground",
                    ),
              )}
            >
              {item.icon === undefined ? null : <Glyph name={item.icon} size={14} className="shrink-0" />}
              <span className="min-w-0 truncate">{item.label}</span>
              {item.count === undefined ? null : (
                <span
                  className={cn(
                    "rounded-full px-1.5 text-[10.5px] font-medium tabular-nums",
                    itemActive ? "bg-primary/15 text-primary" : "bg-foreground/10 text-muted-foreground",
                  )}
                >
                  {item.count}
                </span>
              )}
              {hasSubs ? (
                <Glyph
                  name="chev"
                  size={12}
                  className={cn(
                    "shrink-0 transition-transform duration-200 motion-reduce:transition-none",
                    itemOpen && "rotate-180",
                  )}
                />
              ) : null}
            </div>
          );
        })}
        {variant === "links" && ink !== null ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute bottom-0 left-0 h-0.5 rounded-full bg-primary transition-[transform,width] duration-300 ease-out motion-reduce:transition-none"
            style={{ transform: `translateX(${ink.left}px)`, width: ink.width }}
          />
        ) : null}
      </div>
      {openItem !== undefined && anchor !== null ? (
        <Popover
          anchor={anchor}
          onClose={() => askOpen(null)}
          role="menu"
          label={openItem.label}
          style={panelWidth}
          className={cn(
            variant === "links"
              ? "grid grid-cols-2 gap-1 rounded-xl border border-border bg-popover p-2 shadow-lg"
              : "min-w-44 rounded-xl border border-border bg-popover p-1.5 text-[13px] shadow-lg",
          )}
        >
          {variant === "links"
            ? openItem.subs.map((sub) => {
                const subActive = sub.id === active;
                return (
                  <div
                    key={sub.id}
                    role="menuitem"
                    data-sub={sub.id}
                    aria-current={subActive ? "page" : undefined}
                    onClick={() => pickSub(sub)}
                    onMouseDown={(event) => event.preventDefault()}
                    className={cn(
                      "group flex w-[236px] max-w-full cursor-pointer items-start gap-2.5 rounded-lg p-2 text-left transition-colors duration-150 motion-reduce:transition-none",
                      subActive ? "bg-muted" : "hover:bg-muted",
                    )}
                  >
                    <span
                      className={cn(
                        "flex size-8 shrink-0 items-center justify-center rounded-lg transition-colors duration-150 motion-reduce:transition-none",
                        subActive
                          ? "bg-primary/15 text-primary"
                          : "bg-muted text-muted-foreground group-hover:bg-primary/15 group-hover:text-primary",
                      )}
                    >
                      {sub.icon === undefined ? null : <Glyph name={sub.icon} size={16} />}
                    </span>
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate text-[13px] font-medium text-foreground">{sub.label}</span>
                      {sub.detail === undefined ? null : (
                        <span className="truncate text-xs text-muted-foreground">{sub.detail}</span>
                      )}
                    </span>
                  </div>
                );
              })
            : openItem.subs.map((sub) => {
                const subActive = sub.id === active;
                return (
                  <div
                    key={sub.id}
                    role="menuitem"
                    data-sub={sub.id}
                    aria-current={subActive ? "page" : undefined}
                    onClick={() => pickSub(sub)}
                    onMouseDown={(event) => event.preventDefault()}
                    className={cn(
                      "flex h-7 cursor-pointer items-center gap-2 rounded-md px-2 text-[13px]",
                      subActive ? "bg-muted font-medium text-foreground" : "text-foreground hover:bg-muted",
                    )}
                  >
                    {sub.icon === undefined ? null : <Glyph name={sub.icon} size={14} className="shrink-0" />}
                    <span className="min-w-0 truncate">{sub.label}</span>
                    {sub.detail === undefined ? null : (
                      <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">{sub.detail}</span>
                    )}
                    {subActive ? (
                      <Glyph
                        name="check"
                        size={12}
                        className={cn("shrink-0 text-primary", sub.detail === undefined && "ml-auto")}
                      />
                    ) : null}
                  </div>
                );
              })}
        </Popover>
      ) : null}
    </div>
  );
}
