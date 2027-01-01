import { cn } from "@doriface/ui";
import {
  Fragment,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { useWidthTier } from "../../device/width-tier.ts";
import type { DspNode } from "../document.ts";
import { Glyph, hasGlyph } from "../icons.tsx";
import { useSurface } from "../interaction.tsx";
import { clampOffset } from "../kinds-input.tsx";
import { Popover, useAsked, type PopoverAnchor, type PopoverRect } from "../popover.tsx";
import { nonEmpty, object, str } from "../props.ts";
import { disabledState } from "./disabled.ts";
import {
  type SelectOption,
  groupGlyphName,
  selectGroups,
  selectTab,
  selectChoosesGroup,
  parseSelectOptions,
  selectActiveValue,
  selectCountLabel,
  selectEmptyText,
} from "./select-options.ts";
import { MarkedSelectText, SelectSearchLine } from "./option-text.tsx";

export function Select({ node }: { readonly node: DspNode }): ReactNode {
  const surface = useSurface();
  const { p } = node;
  const quiet = p["variant"] === "quiet";
  const small = p["size"] === "sm";
  const options = parseSelectOptions(p["options"]);
  const groupIcons = object(p["groupIcons"]);
  const groupLabels = object(p["groupLabels"]);
  const groups = selectGroups(options, groupLabels);
  const tabbed = p["tabs"] === true && groups.length > 0;
  const allLabel = nonEmpty(p["allLabel"]) ?? "All";
  const iconFor = (option: SelectOption): string | undefined =>
    option.icon ?? (option.group === undefined ? undefined : str(groupIcons?.[option.group]));
  const propValue = str(p["value"]);
  const label = str(p["label"]) ?? "";
  const placeholder = str(p["placeholder"]) ?? "";
  const query = str(p["query"]) ?? "";
  const cursor = clampOffset(p["cursor"], query);
  const search = p["search"] === true;
  const { disabled, reason } = disabledState(p);
  const name = str(p["aria"]) ?? (label !== "" ? label : undefined);
  const [askedOpen, askOpen] = useAsked<boolean>(p["open"] === true);
  const [askedValue, askValue] = useAsked<string | undefined>(propValue);
  const open = surface !== null && !disabled && (askedOpen ?? p["open"] === true);
  const value = askedValue ?? propValue;
  const active = selectActiveValue(options, value, str(p["active"]));
  const openRef = useRef(open);
  useLayoutEffect(() => {
    openRef.current = open;
  }, [open]);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const rowsRef = useRef<HTMLDivElement | null>(null);
  const activeRowRef = useRef<HTMLDivElement | null>(null);
  const listId = useId();
  const [rect, setRect] = useState<PopoverRect | null>(null);
  const [menuBox, setMenuBox] = useState<{ readonly width: number; readonly height: number } | null>(null);

  useLayoutEffect(() => {
    if (!open) {
      setRect(null);
      setMenuBox(null);
      return;
    }
    const trigger = triggerRef.current;
    if (trigger === null) return;
    const box = trigger.getBoundingClientRect();
    setRect((previous) =>
      previous !== null &&
      previous.left === box.left &&
      previous.top === box.top &&
      previous.right === box.right &&
      previous.bottom === box.bottom
        ? previous
        : { left: box.left, top: box.top, right: box.right, bottom: box.bottom },
    );
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    const content = contentRef.current;
    if (content === null) return;
    const next = { width: content.offsetWidth + 10, height: content.offsetHeight + 10 };
    setMenuBox((previous) =>
      previous !== null && previous.width === next.width && previous.height === next.height ? previous : next,
    );
  });

  const current = options.find((option) => option.value === value);
  const shownText = nonEmpty(p["shown"]) ?? current?.label ?? value;
  const shownIcon = nonEmpty(p["shownIcon"]) ?? (current === undefined ? undefined : iconFor(current));
  const [pickedTab, pickTab] = useState<string | null | undefined>(undefined);
  const compact = useWidthTier() === "compact";
  const choosingGroup = selectChoosesGroup(compact, tabbed, pickedTab, query);
  const tab = tabbed ? selectTab(groups, pickedTab, current?.group, query) : null;
  useEffect(() => {
    if (!open) pickTab(undefined);
  }, [open]);
  const listed = open && rect !== null && !choosingGroup;
  useLayoutEffect(() => {
    if (!listed) return;
    const rows = rowsRef.current;
    const row = activeRowRef.current;
    if (rows === null || row === null) return;
    const top = row.offsetTop;
    const bottom = top + row.offsetHeight;
    if (top < rows.scrollTop) rows.scrollTop = top;
    else if (bottom > rows.scrollTop + rows.clientHeight) rows.scrollTop = bottom - rows.clientHeight;
  }, [listed, tab, active, options.length, small, search, quiet]);

  const visible = tab === null ? options : options.filter((option) => option.group === tab);
  const rowHeight = small ? 26 : 30;
  const emptyText = selectEmptyText(p["empty"], search, query);
  const countLabel = selectCountLabel(options.length, p["total"], query);
  const searchPlaceholder = placeholder !== "" ? placeholder : "Search…";
  const triggerPlaceholder = placeholder !== "" ? placeholder : "Select…";
  const searching = search && !quiet && open;

  const toggleOpen = (): void => {
    if (surface === null || disabled) return;
    if (open && search && !quiet) return;
    const next = !open;
    openRef.current = next;
    askOpen(next);
    surface.send({ ev: "toggle", id: node.id, open: next });
  };

  const pick = (option: SelectOption): void => {
    if (surface === null || disabled || option.disabled) return;
    const changed = value !== option.value;
    openRef.current = false;
    askValue(option.value);
    askOpen(false);
    if (changed) surface.send({ ev: "change", id: node.id, value: option.value });
    surface.send({ ev: "toggle", id: node.id, open: false });
  };

  const closeOutside = (): void => {
    if (surface === null || !openRef.current) return;
    openRef.current = false;
    askOpen(false);
    surface.send({ ev: "toggle", id: node.id, open: false });
  };

  const viewportWidth = typeof window === "undefined" ? 1024 : window.innerWidth;
  // What the person can see: a phone's soft keyboard shrinks the visual viewport, not the layout one.
  const viewportHeight = typeof window === "undefined" ? 768 : (window.visualViewport?.height ?? window.innerHeight);
  const alignEnd = rect !== null && menuBox !== null && rect.left + menuBox.width > viewportWidth - 8;
  const flipUp =
    rect !== null &&
    menuBox !== null &&
    viewportHeight - rect.bottom < menuBox.height + 8 &&
    rect.top > menuBox.height + 8;
  const anchor: PopoverAnchor | null =
    rect === null ? null : { rect, align: alignEnd ? "end" : "start", trigger: triggerRef.current };
  const popoverStyle: CSSProperties | undefined =
    flipUp && rect !== null && menuBox !== null ? { top: Math.max(8, rect.top - 4 - menuBox.height) } : undefined;

  const rows = visible.map((option, index) => {
    const previous = index > 0 ? visible[index - 1] : undefined;
    const header = tab === null && option.group !== undefined && option.group !== previous?.group;
    const icon = iconFor(option);
    const isCurrent = option.value === value;
    const isActive = option.value === active;
    return (
      <Fragment key={`${index}-${option.value}`}>
        {header ? (
          <div
            role="presentation"
            className="mi-sec sf-select-group px-2 py-1 text-[11px] font-medium text-muted-foreground"
          >
            {groups.find((group) => group.id === option.group)?.label ?? option.group}
          </div>
        ) : null}
        <div
          ref={isActive ? activeRowRef : undefined}
          role="option"
          data-i={index}
          aria-selected={isCurrent}
          aria-disabled={option.disabled || undefined}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => pick(option)}
          className={cn(
            "sf-select-opt mi flex min-w-0 items-center gap-2 rounded-md px-2",
            small ? "min-h-[26px] text-[12.5px]" : "min-h-[30px] text-[13px]",
            option.disabled ? "cursor-default opacity-45" : "cursor-pointer hover:bg-muted",
            isActive && !option.disabled && "sel bg-muted",
            isCurrent && (quiet ? "cur bg-muted font-medium" : "cur"),
          )}
        >
          {quiet ? null : (
            <span
              className="mi-ck inline-flex w-4 shrink-0 items-center justify-center text-primary"
              aria-hidden="true"
            >
              {isCurrent ? <Glyph name="check" size={14} /> : null}
            </span>
          )}
          {icon !== undefined && hasGlyph(icon) ? (
            <span className="sf-select-ic inline-flex shrink-0 items-center text-muted-foreground">
              <Glyph name={icon} size={small ? 12 : 14} />
            </span>
          ) : null}
          <span className="sf-select-name min-w-0 flex-1 truncate">
            {search ? <MarkedSelectText text={option.label} query={query} /> : option.label}
          </span>
          {option.detail === undefined ? null : (
            <span className="sub min-w-0 max-w-[55%] truncate font-mono text-[11.5px] tabular-nums text-muted-foreground">
              {option.detail}
            </span>
          )}
        </div>
      </Fragment>
    );
  });

  return (
    <div
      data-id={node.id}
      data-variant={quiet ? "quiet" : "field"}
      data-size={small ? "sm" : "md"}
      className={cn(
        "sf sf-select relative inline-flex min-w-0 max-w-full flex-col self-start",
        p["fixed"] === true && "shrink-0",
        open && "open",
        search && "search",
        disabled && "disabled",
      )}
    >
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open && anchor !== null ? listId : undefined}
        aria-label={name}
        aria-disabled={disabled || undefined}
        title={reason ?? str(p["title"])}
        tabIndex={-1}
        onMouseDown={(event) => event.preventDefault()}
        onClick={toggleOpen}
        className={cn(
          "sf-select-btn inline-flex min-w-0 max-w-full items-center gap-1.5 text-left font-sans transition-colors duration-150 motion-reduce:transition-none",
          quiet
            ? cn(
                "rounded-md text-[12.5px] font-medium text-foreground",
                small ? "h-[22px] px-1.5" : "h-7 px-2",
                open ? "bg-muted" : "hover:bg-muted",
              )
            : cn(
                "rounded-lg border bg-card text-[13px]",
                small ? "h-[26px] px-2" : "h-[30px] px-2.5",
                open
                  ? "border-primary/60 ring-[3px] ring-primary/15"
                  : "border-border hover:border-muted-foreground/40",
              ),
          searching && "searching",
          shownText === undefined && "empty",
          disabled ? "cursor-default opacity-45" : "cursor-pointer",
        )}
      >
        {searching ? (
          <SelectSearchLine query={query} cursor={cursor} count={countLabel} placeholder={searchPlaceholder} />
        ) : (
          <>
            {shownIcon !== undefined && hasGlyph(shownIcon) ? (
              <span className="sf-select-ic inline-flex shrink-0 items-center text-muted-foreground">
                <Glyph name={shownIcon} size={small ? 12 : 14} />
              </span>
            ) : null}
            {label === "" ? null : <span className="sf-select-label shrink-0 text-muted-foreground">{label}</span>}
            <span
              className={cn(
                "sf-select-v v min-w-0 truncate",
                shownText === undefined
                  ? "ph text-muted-foreground"
                  : quiet
                    ? "font-medium text-foreground"
                    : "text-foreground",
              )}
            >
              {shownText ?? triggerPlaceholder}
            </span>
            <Glyph name="chev" size={12} className="sf-select-chev shrink-0 text-muted-foreground" />
          </>
        )}
      </button>
      {open && anchor !== null ? (
        <Popover
          anchor={anchor}
          onClose={(closeReason) => {
            if (closeReason === "escape") {
              if (!openRef.current) return;
              openRef.current = false;
              askOpen(false);
              surface?.send({ ev: "toggle", id: node.id, open: false });
              return;
            }
            closeOutside();
          }}
          id={listId}
          role="listbox"
          label={name}
          style={popoverStyle}
          className={cn(
            "min-w-40 max-w-[calc(100vw-1rem)] rounded-lg border border-border bg-popover p-1 text-[13px] text-popover-foreground shadow-lg",
            tabbed && compact ? "w-[calc(100vw-1rem)]" : "w-max",
          )}
        >
          <div ref={contentRef} className={cn("min-w-0", tabbed && !compact && "flex items-start gap-1")}>
            {tabbed && !compact ? (
              <div
                role="tablist"
                aria-orientation="vertical"
                aria-label={name}
                className="sf-select-tabs flex w-44 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-border pr-1"
                style={{ maxHeight: `${rowHeight * 10}px` }}
              >
                {[
                  { id: null, label: allLabel, count: options.length, icon: undefined },
                  ...groups.map((group) => ({
                    id: group.id,
                    label: group.label,
                    count: group.count,
                    icon: str(groupIcons?.[group.id]),
                  })),
                ].map((entry) => (
                  <button
                    key={entry.id ?? ""}
                    type="button"
                    role="tab"
                    aria-selected={tab === entry.id}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => pickTab(entry.id)}
                    className={cn(
                      "sf-select-tab flex min-w-0 items-center gap-2 rounded-md px-2 text-left",
                      small ? "min-h-[26px] text-[12.5px]" : "min-h-[30px] text-[13px]",
                      tab === entry.id ? "bg-muted font-medium" : "text-muted-foreground hover:bg-muted",
                    )}
                  >
                    {entry.icon !== undefined && hasGlyph(entry.icon) ? (
                      <Glyph name={entry.icon} size={small ? 12 : 14} />
                    ) : null}
                    <span className="min-w-0 flex-1 truncate">{entry.label}</span>
                    <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{entry.count}</span>
                  </button>
                ))}
              </div>
            ) : null}
            <div className="min-w-0 flex-1">
              {search && quiet ? (
                <div
                  className="sf-select-find mb-1 flex h-7 items-center gap-1.5 rounded-md bg-muted px-2 text-[12.5px]"
                  onMouseDown={(event) => event.preventDefault()}
                >
                  <SelectSearchLine query={query} cursor={cursor} count={countLabel} placeholder={searchPlaceholder} />
                </div>
              ) : null}
              {choosingGroup ? (
                <div
                  className="sf-select-groups flex min-w-0 flex-col gap-0.5 overflow-y-auto"
                  style={{ maxHeight: `${rowHeight * 10}px` }}
                >
                  {groups.map((group) => {
                    const icon = str(groupIcons?.[group.id]);
                    return (
                      <button
                        key={group.id}
                        type="button"
                        aria-label={group.label}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => pickTab(group.id)}
                        className="sf-select-group flex min-h-11 min-w-0 items-center gap-3 rounded-md px-3 text-left text-[14px] hover:bg-muted"
                      >
                        <Glyph name={groupGlyphName(icon)} size={18} />
                        <span className="min-w-0 flex-1 truncate">{group.label}</span>
                        <span className="shrink-0 text-[12px] tabular-nums text-muted-foreground">{group.count}</span>
                        <Glyph name="chev-r" size={14} className="shrink-0 text-muted-foreground" />
                      </button>
                    );
                  })}
                </div>
              ) : (
                <>
                  {tabbed && compact && tab !== null ? (
                    <button
                      type="button"
                      aria-label="Back to providers"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => pickTab(undefined)}
                      className="sf-select-back mb-1 flex min-h-11 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-[14px] font-medium hover:bg-muted"
                    >
                      <Glyph name="back" size={16} />
                      <span className="min-w-0 flex-1 truncate">
                        {groups.find((group) => group.id === tab)?.label ?? tab}
                      </span>
                    </button>
                  ) : null}
                  <div
                    ref={rowsRef}
                    className={cn(
                      "sf-select-rows relative flex min-w-0 flex-col overflow-y-auto",
                      tabbed && !compact && "min-w-64",
                    )}
                    style={{ maxHeight: `${rowHeight * 10}px` }}
                  >
                    {visible.length === 0 ? (
                      <div className="sf-select-empty px-2 py-1.5 text-muted-foreground">{emptyText}</div>
                    ) : (
                      rows
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </Popover>
      ) : null}
    </div>
  );
}
