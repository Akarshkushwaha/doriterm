import { cn } from "@doriface/ui";
import { useState, type MouseEvent, type ReactNode } from "react";
import type { TspNode } from "./document.ts";
import { Glyph } from "./icons.tsx";
import { useSurface } from "./interaction.tsx";
import { records, Spans, spansText, TONE_FILL, TONES } from "./spans.tsx";

type Json = Record<string, unknown>;

const str = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
const num = (value: unknown): number | undefined => (typeof value === "number" ? value : undefined);
const strings = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
const object = (value: unknown): Json | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : undefined;
const ALIGN: Readonly<Record<string, string>> = { center: "text-center", end: "text-right" };

interface Sort {
  readonly col: string;
  readonly dir: "asc" | "desc";
}

/** What the user chose stands only while the program's own prop is what it was then. */
function useAsked<T>(sent: unknown): readonly [T | undefined, (value: T) => void] {
  const key = JSON.stringify(sent ?? null);
  const [asked, setAsked] = useState<{ readonly value: T; readonly key: string } | null>(null);
  return [asked !== null && asked.key === key ? asked.value : undefined, (value) => setAsked({ value, key })];
}

function sortOf(value: unknown): Sort | undefined {
  const json = object(value);
  const col = str(json?.["col"]);
  return col === undefined ? undefined : { col, dir: json?.["dir"] === "desc" ? "desc" : "asc" };
}

function Spark({ spark }: { readonly spark: Json }): ReactNode {
  const values = Array.isArray(spark["values"])
    ? spark["values"].filter((v): v is number => typeof v === "number")
    : [];
  const low = num(spark["min"]) ?? Math.min(...values);
  const high = num(spark["max"]) ?? Math.max(...values);
  const span = high - low === 0 ? 1 : high - low;
  const points = values
    .map(
      (value, at) => `${values.length < 2 ? 0 : (at / (values.length - 1)) * 64},${15 - ((value - low) / span) * 14}`,
    )
    .join(" ");
  return (
    <svg
      width="64"
      height="16"
      viewBox="0 0 64 16"
      role="img"
      aria-label={str(spark["title"])}
      className={TONES[str(spark["tone"]) ?? "accent"]}
    >
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}

function Meter({ meter }: { readonly meter: Json }): ReactNode {
  const clamp = (value: unknown): number => Math.min(Math.max(num(value) ?? 0, 0), 1);
  const parts = records(meter["parts"]);
  let room = 1;
  const fills = parts.map((part) => {
    const width = Math.min(clamp(part["value"]), room);
    room -= width;
    return { width, token: str(part["token"]) ?? "accent", label: str(part["label"]) };
  });
  const total = parts.length > 0 ? fills.reduce((sum, fill) => sum + fill.width, 0) : clamp(meter["value"]);
  const limits = object(meter["thresholds"]);
  const level =
    total >= (num(limits?.["bad"]) ?? Infinity)
      ? "error"
      : total >= (num(limits?.["warn"]) ?? Infinity)
        ? "warning"
        : undefined;
  const tone = level ?? str(meter["tone"]) ?? "accent";
  const unknown = parts.length === 0 && meter["value"] === undefined;
  const title =
    str(meter["title"]) ??
    fills
      .filter((fill) => fill.label !== undefined)
      .map((fill) => `${fill.label} ${Math.round(fill.width * 100)}%`)
      .join(" · ");
  return (
    <div
      role="meter"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(total * 100)}
      title={title === "" ? undefined : title}
      className={cn("flex h-1.5 w-16 overflow-hidden rounded bg-muted", unknown && "opacity-50")}
    >
      {parts.length === 0 ? (
        <div className={cn("h-full", TONE_FILL[tone])} style={{ width: `${total * 100}%` }} />
      ) : (
        fills.map((fill, at) => (
          <div
            key={at}
            className={cn("h-full", TONE_FILL[level ?? fill.token] ?? "bg-primary")}
            style={{ width: `${fill.width * 100}%` }}
          />
        ))
      )}
    </div>
  );
}

function CellButton({ button, onAct }: { readonly button: Json; readonly onAct: (act: string) => void }): ReactNode {
  return (
    <button
      type="button"
      disabled={button["disabled"] === true}
      onClick={(event) => {
        event.stopPropagation();
        onAct(str(button["act"]) ?? "click");
      }}
      className={cn(
        "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium disabled:opacity-50",
        button["variant"] === "primary" ? "bg-primary text-primary-foreground" : "border border-border bg-card",
      )}
    >
      {str(button["icon"]) === undefined ? null : <Glyph name={str(button["icon"])} size={12} />}
      {str(button["text"])}
    </button>
  );
}

function Cell({ value, onAct }: { readonly value: unknown; readonly onAct: (act: string) => void }): ReactNode {
  const cell = object(value);
  if (cell === undefined)
    return Array.isArray(value) ? <Spans value={value} /> : value === undefined ? null : String(value);
  const badge = object(cell["badge"]);
  const button = object(cell["button"]);
  const spark = object(cell["spark"]);
  const meter = object(cell["meter"]);
  if (badge !== undefined) {
    return (
      <span
        title={str(badge["title"])}
        className={cn("inline-block rounded-full border border-border px-2 text-xs", TONES[str(badge["tone"]) ?? ""])}
      >
        {str(badge["text"])}
      </span>
    );
  }
  if (button !== undefined) return <CellButton button={button} onAct={onAct} />;
  if (spark !== undefined) return <Spark spark={spark} />;
  if (meter !== undefined) return <Meter meter={meter} />;
  const dot = str(cell["dot"]);
  const icon = str(cell["icon"]);
  return (
    <span title={str(cell["title"])} className="inline-flex items-center gap-1.5">
      {dot === undefined ? null : <span className={cn("size-1.5 shrink-0 rounded-full", TONE_FILL[dot])} />}
      {dot === undefined && icon !== undefined ? (
        <Glyph name={icon} size={12} className={TONES[str(cell["tone"]) ?? ""]} />
      ) : null}
      <Spans value={cell["text"]} />
    </span>
  );
}

function Check({
  checked,
  mixed,
  label,
  onChange,
}: {
  readonly checked: boolean;
  readonly mixed?: boolean;
  readonly label: string;
  readonly onChange: () => void;
}): ReactNode {
  return (
    <input
      type="checkbox"
      aria-label={label}
      checked={checked}
      ref={(box) => {
        if (box !== null) box.indeterminate = mixed === true;
      }}
      onClick={(event) => event.stopPropagation()}
      onChange={onChange}
      className="size-3.5 accent-primary"
    />
  );
}

export function Table({ node }: { readonly node: TspNode }): ReactNode {
  const surface = useSurface();
  const { p } = node;
  const cols = records(p["cols"]);
  const rows = records(p["rows"]);
  const rowIds = rows.map((row, at) => str(row["id"]) ?? String(at));
  const selectable = p["selectable"] === true;
  const multi = p["multi"] === true;
  const checks = multi && p["variant"] !== "bar";
  const [askedPicks, askPicks] = useAsked<readonly string[]>(p["picked"]);
  const picked = askedPicks ?? strings(p["picked"]);
  const [askedSort, askSort] = useAsked<Sort>(p["sort"]);
  const sort = askedSort ?? sortOf(p["sort"]);
  const [anchor, setAnchor] = useState<string | null>(null);
  const send = (event: Json): void => surface?.send({ id: node.id, ...event });
  const change = (next: readonly string[]): void => {
    askPicks(next);
    send({ ev: "change", value: next });
  };
  const rowClick = (row: string, event: MouseEvent): void => {
    if (multi) {
      const from = anchor === null ? -1 : rowIds.indexOf(anchor);
      const to = rowIds.indexOf(row);
      const range = event.shiftKey && from >= 0 ? rowIds.slice(Math.min(from, to), Math.max(from, to) + 1) : [row];
      const next =
        event.shiftKey && from >= 0
          ? [...picked, ...range.filter((id) => !picked.includes(id))]
          : picked.includes(row)
            ? picked.filter((id) => id !== row)
            : [...picked, row];
      setAnchor(row);
      change(next);
    }
    if (selectable) send({ ev: "select", item: row });
  };
  const sortBy = (col: string): void => {
    const dir = sort?.col === col && sort.dir === "asc" ? "desc" : "asc";
    askSort({ col, dir });
    send({ ev: "action", act: "sort", value: { col, dir } });
  };
  if (rows.length === 0)
    return (
      <p className="text-center text-muted-foreground">
        <Spans value={p["empty"]} />
      </p>
    );
  const allPicked = rowIds.length > 0 && rowIds.every((id) => picked.includes(id));
  const hasHead = cols.some((col) => spansText(col["head"]) !== "");
  return (
    <div className="min-w-0">
      {multi && picked.length > 0 ? (
        <div className="mb-1 flex flex-wrap items-center gap-2 rounded-md bg-muted px-3 py-1 text-xs">
          <span>{picked.length} selected</span>
          <button type="button" onClick={() => change([])} className="text-primary">
            Clear
          </button>
          {records(p["bar"]).map((action, at) => (
            <CellButton
              key={at}
              button={{ ...action, text: action["text"] ?? action["title"] }}
              onAct={(act) => send({ ev: "action", act, value: picked })}
            />
          ))}
          <span className="text-muted-foreground">
            <Spans value={p["hint"]} />
          </span>
        </div>
      ) : null}
      <table role="table" className="w-full min-w-0 border-collapse text-[13px]">
        {hasHead ? (
          <thead>
            <tr className="border-b border-border text-muted-foreground">
              {checks ? (
                <th className="w-8 px-3 py-1">
                  <Check
                    checked={allPicked}
                    mixed={!allPicked && picked.length > 0}
                    label="Select all"
                    onChange={() => change(allPicked ? [] : rowIds)}
                  />
                </th>
              ) : null}
              {cols.map((col, index) => {
                const id = str(col["id"]) ?? "";
                const sorted = sort?.col === id;
                return (
                  <th
                    key={index}
                    aria-sort={sorted ? (sort.dir === "desc" ? "descending" : "ascending") : undefined}
                    onClick={col["sortable"] === true ? () => sortBy(id) : undefined}
                    className={cn(
                      "px-3 py-1 text-left text-xs font-medium",
                      ALIGN[str(col["align"]) ?? ""],
                      col["sortable"] === true && "cursor-pointer select-none",
                      sorted && "text-foreground",
                    )}
                  >
                    <Spans value={col["head"]} />
                    {sorted ? (sort.dir === "desc" ? " ↓" : " ↑") : null}
                  </th>
                );
              })}
            </tr>
          </thead>
        ) : null}
        <tbody>
          {rows.map((row, at) => {
            const id = rowIds[at] ?? String(at);
            const cells = object(row["cells"]) ?? {};
            const off = row["disabled"] === true || typeof row["disabled"] === "string";
            const on = picked.includes(id) || p["selected"] === id;
            return (
              <tr
                key={id}
                aria-selected={on}
                aria-disabled={off || undefined}
                title={str(row["disabled"]) ?? str(row["title"])}
                onClick={!off && (selectable || multi) ? (event) => rowClick(id, event) : undefined}
                onDoubleClick={!off && selectable ? () => send({ ev: "activate", item: id }) : undefined}
                className={cn(
                  "border-b border-border/60",
                  off && "opacity-50",
                  !off && (selectable || multi) && "cursor-pointer hover:bg-muted",
                  on && "bg-muted",
                )}
              >
                {checks ? (
                  <td className="w-8 px-3 py-1">
                    <Check
                      checked={picked.includes(id)}
                      label={`Select ${id}`}
                      onChange={() => rowClick(id, { shiftKey: false } as MouseEvent)}
                    />
                  </td>
                ) : null}
                {cols.map((col, index) => (
                  <td
                    key={index}
                    className={cn(
                      "max-w-[32ch] truncate whitespace-nowrap px-3 py-1",
                      ALIGN[str(col["align"]) ?? ""],
                      col["mono"] === true && "font-mono tabular-nums",
                    )}
                  >
                    <Cell
                      value={cells[str(col["id"]) ?? ""]}
                      onAct={(act) => !off && send({ ev: "action", act, item: id })}
                    />
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
