import { cn } from "@doriface/ui";
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { DspNode } from "../document.ts";
import { Glyph } from "../icons.tsx";
import { useSurface } from "../interaction.tsx";
import { Popover, useAsked, type PopoverAnchor } from "../popover.tsx";
import { str } from "../props.ts";
import {
  type MenuItem,
  type MenuEntry,
  parseMenuEntries,
  allMenuItems,
  checkedSignature,
  containsActive,
} from "./menu-items.ts";

type MenuVariant = "default" | "dense";

export const MENU_PANEL: Readonly<Record<MenuVariant, string>> = {
  default: "min-w-40 rounded-xl border border-border bg-popover p-1.5 text-[13px] shadow-lg",
  dense: "min-w-40 rounded-lg border border-border bg-popover p-1 text-[12.5px] shadow-lg",
};

function menuLead(item: MenuItem, checked: boolean, size: number): ReactNode {
  if (item.radio !== undefined) {
    if (checked) return <span className="inline-block size-1.5 rounded-full bg-current" />;
    return item.icon === undefined ? null : <Glyph name={item.icon} size={size} />;
  }
  if (item.checked !== undefined) {
    if (checked) return <Glyph name="check" size={size} />;
    return item.icon === undefined ? null : <Glyph name={item.icon} size={size} />;
  }
  return item.icon === undefined ? null : <Glyph name={item.icon} size={size} />;
}

function MenuRow({
  item,
  variant,
  active,
  checked,
  submenuOpen,
  rowRef,
  onChoose,
  onOpenSub,
}: {
  readonly item: MenuItem;
  readonly variant: MenuVariant;
  readonly active: boolean;
  readonly checked: boolean;
  readonly submenuOpen: boolean | undefined;
  readonly rowRef: RefObject<HTMLDivElement | null> | undefined;
  readonly onChoose: () => void;
  readonly onOpenSub: (() => void) | undefined;
}): ReactNode {
  const off = item.disabled !== false;
  const rich = item.detail !== undefined;
  const submenu = onOpenSub !== undefined;
  const dense = variant === "dense";
  const iconSize = dense ? 12 : 14;
  const click = (): void => {
    if (off) return;
    if (onOpenSub !== undefined) onOpenSub();
    else onChoose();
  };
  return (
    <div
      ref={rowRef}
      role={item.radio !== undefined ? "menuitemradio" : item.checked !== undefined ? "menuitemcheckbox" : "menuitem"}
      data-act={item.id}
      aria-checked={item.radio !== undefined || item.checked !== undefined ? checked : undefined}
      aria-disabled={off || undefined}
      aria-haspopup={submenu ? "menu" : undefined}
      aria-expanded={submenu ? submenuOpen : undefined}
      title={typeof item.disabled === "string" ? item.disabled : undefined}
      onClick={click}
      onMouseDown={(event) => event.preventDefault()}
      onMouseEnter={off ? undefined : onOpenSub}
      className={cn(
        "flex w-full items-center gap-2 rounded-md px-2 text-left",
        dense ? "min-h-6 text-[12.5px]" : "min-h-7 text-[13px]",
        rich && "py-1.5",
        off ? "cursor-default opacity-50" : "cursor-pointer",
        active && "bg-muted",
        !off && !active && "hover:bg-muted",
        item.danger && "text-destructive",
        "transition-colors duration-100 motion-reduce:transition-none",
      )}
    >
      {rich ? (
        <span
          className={cn(
            "flex shrink-0 items-center justify-center rounded-md bg-muted",
            dense ? "size-6" : "size-8",
            item.danger && "bg-destructive/10",
          )}
        >
          {menuLead(item, checked, iconSize)}
        </span>
      ) : (
        <span className={cn("flex shrink-0 items-center justify-center", dense ? "w-3.5" : "w-4")}>
          {menuLead(item, checked, iconSize)}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className={cn("block truncate", rich && "font-medium")}>{item.label}</span>
        {rich ? <span className="block truncate text-[11.5px] text-muted-foreground">{item.detail}</span> : null}
      </span>
      {item.keys === undefined ? null : (
        <kbd className="shrink-0 font-mono text-[11px] text-muted-foreground">{item.keys}</kbd>
      )}
      {submenu ? <Glyph name="chev-r" size={12} className="shrink-0 text-muted-foreground" /> : null}
    </div>
  );
}

function SubmenuItem({
  item,
  submenu,
  variant,
  active,
  checkedOf,
  onChoose,
  open,
  onOpen,
  onClose,
}: {
  readonly item: MenuItem;
  readonly submenu: readonly MenuEntry[];
  readonly variant: MenuVariant;
  readonly active: string | undefined;
  readonly checkedOf: (item: MenuItem) => boolean;
  readonly onChoose: (item: MenuItem) => void;
  readonly open: boolean;
  readonly onOpen: () => void;
  readonly onClose: () => void;
}): ReactNode {
  const rowRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ readonly x: number; readonly y: number } | null>(null);

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const row = rowRef.current;
    if (row === null) return;
    const rect = row.getBoundingClientRect();
    const next = { x: rect.right + 2, y: rect.top };
    setPos((prev) => (prev !== null && prev.x === next.x && prev.y === next.y ? prev : next));
  }, [open]);

  return (
    <>
      <MenuRow
        item={item}
        variant={variant}
        active={item.id === active}
        checked={checkedOf(item)}
        submenuOpen={open}
        rowRef={rowRef}
        onChoose={() => onChoose(item)}
        onOpenSub={onOpen}
      />
      {open && pos !== null ? (
        <Popover
          anchor={{ x: pos.x, y: pos.y, trigger: rowRef.current }}
          onClose={onClose}
          role="menu"
          className={MENU_PANEL[variant]}
        >
          <MenuList entries={submenu} variant={variant} active={active} checkedOf={checkedOf} onChoose={onChoose} />
        </Popover>
      ) : null}
    </>
  );
}

export function MenuList({
  entries,
  variant,
  active,
  checkedOf,
  onChoose,
}: {
  readonly entries: readonly MenuEntry[];
  readonly variant: MenuVariant;
  readonly active: string | undefined;
  readonly checkedOf: (item: MenuItem) => boolean;
  readonly onChoose: (item: MenuItem) => void;
}): ReactNode {
  const [openSub, setOpenSub] = useState<string | null>(null);
  return (
    <>
      {entries.map((entry, index) => {
        if (entry.kind === "separator") {
          return <div key={`sep-${index}`} role="separator" className="my-1 h-px bg-border" />;
        }
        if (entry.kind === "header") {
          return (
            <div
              key={`head-${index}`}
              role="presentation"
              className="px-2 py-1 text-[11px] font-medium text-muted-foreground"
            >
              {entry.label}
            </div>
          );
        }
        const item = entry.item;
        if (item.items !== undefined) {
          const open =
            openSub === item.id || (active !== undefined && (item.id === active || containsActive(item.items, active)));
          return (
            <SubmenuItem
              key={`item-${index}-${item.id}`}
              item={item}
              submenu={item.items}
              variant={variant}
              active={active}
              checkedOf={checkedOf}
              onChoose={onChoose}
              open={open}
              onOpen={() => setOpenSub(item.id)}
              onClose={() => setOpenSub((current) => (current === item.id ? null : current))}
            />
          );
        }
        return (
          <MenuRow
            key={`item-${index}-${item.id}`}
            item={item}
            variant={variant}
            active={item.id === active}
            checked={checkedOf(item)}
            submenuOpen={undefined}
            rowRef={undefined}
            onChoose={() => onChoose(item)}
            onOpenSub={undefined}
          />
        );
      })}
    </>
  );
}

export function Menu({ node }: { readonly node: DspNode }): ReactNode {
  const surface = useSurface();
  const { p } = node;
  const entries = parseMenuEntries(p["items"]);
  const variant: MenuVariant = p["variant"] === "dense" ? "dense" : "default";
  const active = str(p["active"]);
  const align = p["align"] === "end" ? "end" : "start";
  const text = str(p["text"]);
  const icon = str(p["icon"]);
  const title = str(p["title"]);
  const triggerVariant = p["trigger"] === "quiet" || p["trigger"] === "primary" ? p["trigger"] : "default";
  const size = p["size"] === "sm" ? "sm" : "md";
  const caret = p["caret"] === true;
  const disabledReason = typeof p["disabled"] === "string" ? p["disabled"] : undefined;
  const disabled = p["disabled"] === true || disabledReason !== undefined;
  const iconOnly = text === undefined;

  const [askedOpen, askOpen] = useAsked<boolean>(p["open"]);
  const open = surface !== null && (askedOpen ?? p["open"] === true);
  const [askedChecks, askChecks] = useAsked<Readonly<Record<string, boolean>>>(checkedSignature(entries));
  const checkedOf = (item: MenuItem): boolean =>
    askedChecks !== undefined && Object.hasOwn(askedChecks, item.id)
      ? askedChecks[item.id] === true
      : item.checked === true;

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [anchor, setAnchor] = useState<PopoverAnchor | null>(null);

  useLayoutEffect(() => {
    if (!open) {
      setAnchor(null);
      return;
    }
    const trigger = triggerRef.current;
    if (trigger === null) return;
    setAnchor({ rect: trigger.getBoundingClientRect(), align, trigger });
  }, [open, align]);

  const toggle = (): void => {
    if (surface === null || disabled) return;
    const next = !open;
    askOpen(next);
    surface.send({ ev: "toggle", id: node.id, open: next });
  };

  const choose = (item: MenuItem): void => {
    if (surface === null) return;
    const isCheck = item.checked !== undefined || item.radio !== undefined;
    let nextChecked: boolean | undefined;
    if (isCheck) {
      const next: Record<string, boolean> = {};
      const items = allMenuItems(entries);
      if (item.radio !== undefined) {
        nextChecked = true;
        for (const other of items) {
          if (other.radio === item.radio) next[other.id] = other.id === item.id;
          else if (other.checked !== undefined || other.radio !== undefined) next[other.id] = checkedOf(other);
        }
      } else {
        nextChecked = !checkedOf(item);
        for (const other of items) {
          if (other.checked !== undefined || other.radio !== undefined) {
            next[other.id] = other.id === item.id ? nextChecked : checkedOf(other);
          }
        }
      }
      askChecks(next);
    }
    surface.send({
      ev: "action",
      id: node.id,
      act: item.id,
      ...(nextChecked === undefined ? {} : { checked: nextChecked }),
    });
    askOpen(false);
    surface.send({ ev: "toggle", id: node.id, open: false });
  };

  const closeOutside = (): void => {
    if (surface === null || !open) return;
    askOpen(false);
    surface.send({ ev: "toggle", id: node.id, open: false });
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        tabIndex={-1}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={iconOnly ? (title ?? "Menu") : undefined}
        aria-disabled={disabled || undefined}
        title={disabledReason ?? title}
        onMouseDown={(event) => event.preventDefault()}
        onClick={toggle}
        className={cn(
          "inline-flex shrink-0 items-center gap-1.5 rounded-md font-medium transition-colors duration-150 motion-reduce:transition-none",
          size === "sm" ? "h-[22px] px-2 text-xs" : "h-7 px-2.5 text-[12.5px]",
          iconOnly && (size === "sm" ? "w-[22px] justify-center px-0" : "w-7 justify-center px-0"),
          triggerVariant === "default" && "border border-border bg-card text-foreground hover:bg-muted",
          triggerVariant === "quiet" && "text-muted-foreground hover:bg-muted hover:text-foreground",
          triggerVariant === "primary" && "bg-primary text-primary-foreground hover:bg-primary/90",
          disabled ? "cursor-default opacity-50" : "cursor-pointer",
        )}
      >
        {icon === undefined ? (
          iconOnly ? (
            <Glyph name="more" size={size === "sm" ? 12 : 14} />
          ) : null
        ) : (
          <Glyph name={icon} size={size === "sm" ? 12 : 14} />
        )}
        {text === undefined ? null : <span className="truncate">{text}</span>}
        {caret ? (
          <Glyph
            name="chev"
            size={12}
            className={cn(
              "shrink-0 transition-transform duration-200 motion-reduce:transition-none",
              open && "rotate-180",
            )}
          />
        ) : null}
      </button>
      {open && anchor !== null ? (
        <Popover
          anchor={anchor}
          onClose={(reason) => {
            if (reason === "escape") {
              askOpen(false);
              return;
            }
            closeOutside();
          }}
          role="menu"
          className={MENU_PANEL[variant]}
        >
          <MenuList entries={entries} variant={variant} active={active} checkedOf={checkedOf} onChoose={choose} />
        </Popover>
      ) : null}
    </>
  );
}
