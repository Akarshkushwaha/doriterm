import { cn, reducedMotion } from "@doriface/ui";
import { useLayoutEffect, useRef, type MouseEvent, type ReactNode } from "react";
import type { DspNode } from "../document.ts";
import { Glyph } from "../icons.tsx";
import { useSurface } from "../interaction.tsx";
import { partRole, records, Spans, spansText, TONE_FILL, TONES, TOKEN_BG, TOKEN_TEXT } from "../spans.tsx";
import { num, object, str } from "../props.ts";
import { type CssStyle, clamp01 } from "./tone.ts";
import { useReducedMotion } from "./reduced-motion.ts";
import {
  type MeterPart,
  meterStyle,
  meterSize,
  meterSteps,
  clampParts,
  parseMarks,
  meterTip,
  blockCounts,
  ringMark,
  gapMask,
  maskStyle,
  HATCH,
} from "./meter-parts.ts";
import { WaveBars } from "./meter-waves.tsx";

export function MeterBar({
  meter,
  onAct,
}: {
  readonly meter: Record<string, unknown>;
  readonly onAct?: ((act: string) => void) | undefined;
}): ReactNode {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const reduced = useReducedMotion();
  const value = num(meter["value"]);
  const parts = clampParts(records(meter["parts"]));
  const hasParts = parts.length > 0;
  const partsTotal = parts.reduce((sum, part) => sum + part.value, 0);
  const drawnParts: readonly MeterPart[] = hasParts
    ? parts
    : [
        {
          value: value === undefined ? 0 : clamp01(value),
          token: "",
          label: "",
          hatch: false,
          gap: false,
        },
      ];
  const shownValue = value !== undefined ? clamp01(value) : hasParts ? clamp01(partsTotal) : undefined;
  const unknown = value === undefined && !hasParts;
  const style = meterStyle(meter["style"]);
  const size = meterSize(meter["size"]);
  const steps = style === "blocks" ? meterSteps(meter["steps"]) : undefined;
  const marks = parseMarks(meter["marks"]);
  const thresholds = object(meter["thresholds"]);
  const warn = num(thresholds?.["warn"]);
  const bad = num(thresholds?.["bad"]);
  const level =
    value !== undefined && bad !== undefined && value >= bad
      ? "bad"
      : value !== undefined && warn !== undefined && value >= warn
        ? "warn"
        : undefined;
  const rawTone = str(meter["tone"]);
  const tone = rawTone !== undefined && Object.hasOwn(TONE_FILL, rawTone) ? rawTone : undefined;
  const fillTone =
    tone !== undefined && tone !== "neutral"
      ? tone
      : level === "bad"
        ? "error"
        : level === "warn"
          ? "warning"
          : "accent";
  const fillClass = TONE_FILL[fillTone] ?? "bg-primary";
  const textClass = TONES[fillTone] ?? "text-primary";
  const title = str(meter["title"]) ?? meterTip(parts);
  const ariaNow = shownValue === undefined ? undefined : Math.round(shownValue * 100);
  const fixedWidth = num(meter["width"]);
  const rootStyle: CssStyle = {
    ...(shownValue === undefined ? {} : { "--sf-meter": String(shownValue) }),
    ...(fixedWidth === undefined ? {} : { width: fixedWidth }),
  };

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (root === null || reducedMotion()) return undefined;
    const animations: Animation[] = [];
    for (const el of root.querySelectorAll<HTMLElement>("[data-meter-grow='bar']")) {
      const width = el.style.width;
      if (width === "" || width === "0%") continue;
      animations.push(
        el.animate([{ width: "0%" }, { width }], {
          duration: 600,
          easing: "cubic-bezier(0.23, 1, 0.32, 1)",
        }),
      );
    }
    for (const el of root.querySelectorAll<SVGCircleElement>("[data-meter-grow='ring']")) {
      const dash = el.style.getPropertyValue("stroke-dasharray");
      if (dash === "" || dash.startsWith("0 ")) continue;
      animations.push(
        el.animate([{ strokeDasharray: "0 1" }, { strokeDasharray: dash }], {
          duration: 600,
          easing: "cubic-bezier(0.23, 1, 0.32, 1)",
        }),
      );
    }
    return () => {
      for (const animation of animations) animation.cancel();
    };
  }, []);

  const placed: { readonly part: MeterPart; readonly start: number }[] = [];
  let cursor = 0;
  for (const part of drawnParts) {
    placed.push({ part, start: cursor });
    cursor += part.value;
  }

  const barIcons = marks.filter((mark) => mark.icon !== undefined);
  const barTracks = barIcons.length === 0 ? undefined : gapMask(barIcons, 0, 1);

  const bar = (
    <div
      className={cn(
        "relative min-w-10 flex-1 rounded-full",
        size === "lg" ? "h-2.5" : size === "md" ? "h-1.5" : "h-1",
        barIcons.length === 0 && !unknown && "bg-muted",
      )}
      style={
        unknown
          ? { backgroundImage: "repeating-linear-gradient(90deg, var(--border) 0 4px, transparent 4px 7px)" }
          : undefined
      }
    >
      {barTracks === undefined ? null : (
        <div className="absolute inset-0 rounded-full bg-muted" style={maskStyle(barTracks)} />
      )}
      {placed.map(({ part, start }, index) => {
        const role = part.gap ? undefined : partRole(part.token);
        const color = part.gap ? undefined : role === undefined ? fillClass : (TOKEN_BG[role] ?? fillClass);
        const mask = barIcons.length === 0 ? undefined : gapMask(barIcons, start, part.value);
        const radius =
          drawnParts.length === 1
            ? "rounded-full"
            : index === 0
              ? "rounded-l-full"
              : index === drawnParts.length - 1
                ? "rounded-r-full"
                : undefined;
        const partStyle: CssStyle = {
          left: `${start * 100}%`,
          width: `${part.value * 100}%`,
          ...(part.hatch && !part.gap ? { backgroundImage: HATCH } : {}),
          ...(mask === undefined ? {} : { maskImage: mask, WebkitMaskImage: mask }),
        };
        return (
          <div
            key={index}
            data-meter-grow="bar"
            title={part.label === "" ? undefined : part.label}
            className={cn(
              "absolute inset-y-0 transition-[width,left,background-color] duration-[400ms] ease-out",
              radius,
              color,
            )}
            style={partStyle}
          />
        );
      })}
      {marks.map((mark, index) => {
        const act = mark.act;
        const click =
          act === undefined
            ? undefined
            : (event: MouseEvent<HTMLDivElement>) => {
                event.stopPropagation();
                onAct?.(act);
              };
        if (mark.icon !== undefined) {
          return (
            <div
              key={index}
              role={act === undefined ? undefined : "button"}
              title={mark.title === "" ? undefined : mark.title}
              onClick={click}
              style={{ left: `${mark.at * 100}%` }}
              className={cn(
                "absolute top-0 bottom-0 w-px",
                act !== undefined && "cursor-pointer",
                TONES[mark.tone] ?? "text-muted-foreground",
              )}
            >
              <Glyph
                name={mark.icon}
                size={11}
                className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2"
              />
            </div>
          );
        }
        return (
          <div
            key={index}
            role={act === undefined ? undefined : "button"}
            title={mark.title === "" ? undefined : mark.title}
            onClick={click}
            style={{ left: `${mark.at * 100}%` }}
            className={cn(
              "absolute top-[-3px] bottom-[-3px] -ml-px w-0.5 rounded-sm",
              act !== undefined && "cursor-pointer",
              TONE_FILL[mark.tone] ?? "bg-muted-foreground",
            )}
          />
        );
      })}
    </div>
  );

  const ringSize = size === "lg" ? "size-6" : size === "md" ? "size-4" : "size-3";
  const ringStroke = size === "lg" ? 1.4 : size === "md" ? 2 : 2.6;
  const ring = (
    <svg viewBox="0 0 16 16" aria-hidden="true" className={cn("flex-none", ringSize)}>
      <circle cx={8} cy={8} r={6.5} fill="none" stroke="var(--border)" strokeWidth={ringStroke} />
      {placed.map(({ part, start }, index) => {
        const role = part.gap ? undefined : partRole(part.token);
        const color = role === undefined ? textClass : (TOKEN_TEXT[role] ?? textClass);
        return (
          <circle
            key={index}
            cx={8}
            cy={8}
            r={6.5}
            fill="none"
            stroke="currentColor"
            strokeWidth={ringStroke}
            pathLength={1}
            transform="rotate(-90 8 8)"
            data-meter-grow="ring"
            strokeOpacity={part.value <= 0 || part.gap ? 0 : 1}
            className={cn("transition-[stroke-dasharray,stroke-dashoffset] duration-[400ms] ease-out", color)}
            style={{ strokeDasharray: `${part.value} 1`, strokeDashoffset: -start }}
          />
        );
      })}
      {marks.map((mark, index) => {
        const line = ringMark(mark.at);
        return (
          <line
            key={index}
            x1={line.x1}
            y1={line.y1}
            x2={line.x2}
            y2={line.y2}
            stroke="currentColor"
            strokeWidth={1.3}
            strokeLinecap="round"
            className={TONES[mark.tone] ?? "text-muted-foreground"}
          />
        );
      })}
    </svg>
  );

  const cellCount = steps ?? (size === "lg" ? 100 : size === "md" ? 50 : 20);
  const owners: number[] = [];
  if (style === "blocks") {
    blockCounts(drawnParts, cellCount).forEach((count, partIndex) => {
      for (let i = 0; i < count; i += 1) owners.push(partIndex);
    });
  }
  const blocks = (
    <div className={cn("flex flex-none", steps === undefined ? "w-[98px] flex-wrap gap-0.5" : "flex-nowrap gap-0.5")}>
      {Array.from({ length: cellCount }, (_, index) => {
        const owner = owners[index];
        const part = owner === undefined ? undefined : drawnParts[owner];
        const on = part !== undefined && !part.gap;
        const role = on && part !== undefined ? partRole(part.token) : undefined;
        const color = role === undefined ? fillClass : (TOKEN_BG[role] ?? fillClass);
        return (
          <i
            key={index}
            title={part === undefined || part.label === "" ? undefined : part.label}
            className={cn(
              "block transition-colors duration-300 motion-reduce:duration-150",
              steps === undefined ? "size-2 rounded-[2px]" : "h-2.5 w-[3px] rounded-[1.5px]",
              on ? color : "bg-muted",
            )}
            style={on && part !== undefined && part.hatch ? { backgroundImage: HATCH } : undefined}
          />
        );
      })}
    </div>
  );

  const wave = (
    <WaveBars
      size={size}
      level={hasParts ? clamp01(partsTotal) : value === undefined ? 0 : clamp01(value)}
      reduced={reduced}
      colorClass={textClass}
    />
  );

  const shape = style === "ring" ? ring : style === "blocks" ? blocks : style === "wave" ? wave : bar;
  const label = meter["label"];
  const total = meter["total"];
  return (
    <div
      ref={rootRef}
      role="meter"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={ariaNow}
      aria-label={str(meter["aria"])}
      title={title === "" ? undefined : title}
      data-style={style}
      data-size={size}
      data-level={level}
      data-tone={tone}
      data-steps={steps}
      className={cn(
        "min-w-0 items-center gap-2",
        style === "bar" || style === "wave"
          ? fixedWidth === undefined
            ? "flex min-w-[60px] flex-1"
            : "flex flex-none"
          : "inline-flex flex-none",
        unknown && "unknown",
      )}
      style={rootStyle}
    >
      {shape}
      {spansText(label) === "" ? null : (
        <span className="flex-none text-xs tabular-nums text-muted-foreground">
          <Spans value={label} />
        </span>
      )}
      {spansText(total) === "" ? null : (
        <span className="flex-none text-xs tabular-nums text-dim">
          <Spans value={total} />
        </span>
      )}
    </div>
  );
}

export function Meter({ node }: { readonly node: DspNode }): ReactNode {
  const surface = useSurface();
  const onAct =
    surface === null
      ? undefined
      : (act: string): void => {
          surface.send({ ev: "action", id: node.id, act });
        };
  return <MeterBar meter={node.p} onAct={onAct} />;
}
