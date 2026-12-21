import type { ReactNode } from "react";

interface Span {
  readonly t: string;
  readonly s?: string;
}

const STYLES: Readonly<Record<string, string>> = {
  dim: "text-muted-foreground",
  mono: "font-mono",
  path: "font-mono",
  num: "font-mono tabular-nums",
  bold: "font-semibold",
  italic: "italic",
  info: "text-primary",
  success: "text-affirmative",
  warn: "text-brand",
  error: "text-destructive",
};

export const TONES: Readonly<Record<string, string>> = {
  dim: "text-muted-foreground",
  muted: "text-muted-foreground",
  neutral: "text-muted-foreground",
  pending: "text-muted-foreground",
  info: "text-primary",
  accent: "text-primary",
  user: "text-primary",
  success: "text-affirmative",
  ok: "text-affirmative",
  warn: "text-brand",
  warning: "text-brand",
  bad: "text-destructive",
  error: "text-destructive",
};

export const TONE_FILL: Readonly<Record<string, string>> = {
  neutral: "bg-muted-foreground",
  muted: "bg-muted-foreground",
  pending: "bg-muted-foreground",
  info: "bg-primary",
  accent: "bg-primary",
  user: "bg-primary",
  success: "bg-affirmative",
  warning: "bg-brand",
  error: "bg-destructive",
};

const isSpan = (value: unknown): value is Span =>
  typeof value === "object" && value !== null && typeof (value as Span).t === "string";

/** Spans: a string, or a list of runs that each carry a style token. */
export function Spans({ value }: { readonly value: unknown }): ReactNode {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return null;
  return value.filter(isSpan).map((span, index) => (
    <span key={index} className={span.s === undefined ? undefined : STYLES[span.s]}>
      {span.t}
    </span>
  ));
}

export const spansText = (value: unknown): string =>
  typeof value === "string"
    ? value
    : Array.isArray(value)
      ? value
          .filter(isSpan)
          .map((span) => span.t)
          .join("")
      : "";

export const records = (value: unknown): readonly Record<string, unknown>[] =>
  Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null)
    : [];
