import { cn } from "@doriface/ui";
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import type { DspNode } from "../document.ts";
import { useSurface } from "../interaction.tsx";
import { useAsked } from "../popover.tsx";
import { str } from "../props.ts";
import {
  snapSliderValue,
  parseSliderValue,
  formatSliderValue,
  sliderValueText,
  sliderSpec,
  sliderWidestChars,
  sameSliderValues,
  sliderEventValue,
} from "./slider-values.ts";

interface SliderDrag {
  thumb: 0 | 1;
  readonly from: readonly [number, number];
}

export function Slider({ node }: { readonly node: DspNode }): ReactNode {
  const surface = useSurface();
  const { p } = node;
  const spec = sliderSpec(p);
  const parsed = parseSliderValue(p["value"], spec.min, spec.max, spec.step, spec.decimals);
  const [asked, ask] = useAsked<readonly [number, number]>({
    range: spec.range,
    values: parsed.values,
    disabled: spec.disabled,
  });
  const [dragging, setDragging] = useState<0 | 1 | null>(null);
  const dragRef = useRef<SliderDrag | null>(null);
  const localRef = useRef<readonly [number, number] | null>(null);
  const railRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!spec.disabled) return;
    dragRef.current = null;
    localRef.current = null;
    setDragging(null);
  }, [spec.disabled]);

  const raw = asked ?? parsed.values;
  const first = snapSliderValue(raw[0], spec.min, spec.max, spec.step, spec.decimals);
  const second = spec.range ? snapSliderValue(raw[1], spec.min, spec.max, spec.step, spec.decimals) : first;
  const shown: readonly [number, number] = first <= second ? [first, second] : [second, first];

  const valueAt = (clientX: number): number | null => {
    const rail = railRef.current;
    if (rail === null) return null;
    const rect = rail.getBoundingClientRect();
    const fraction = Math.min(Math.max((clientX - rect.left) / Math.max(rect.width, 1), 0), 1);
    return snapSliderValue(spec.min + fraction * (spec.max - spec.min), spec.min, spec.max, spec.step, spec.decimals);
  };

  const moveThumb = (values: readonly [number, number], thumb: 0 | 1, target: number): readonly [number, number] => {
    if (!spec.range) return [target, target];
    return thumb === 0 ? [Math.min(target, values[1]), values[1]] : [values[0], Math.max(target, values[0])];
  };

  const nearestThumb = (values: readonly [number, number], target: number): 0 | 1 => {
    const lowDistance = Math.abs(target - values[0]);
    const highDistance = Math.abs(target - values[1]);
    if (lowDistance < highDistance) return 0;
    return highDistance < lowDistance || target > values[1] || values[1] < spec.max ? 1 : 0;
  };

  const sendInput = (values: readonly [number, number]): void => {
    if (surface === null || spec.disabled || !spec.input) return;
    surface.send({ ev: "input", id: node.id, value: sliderEventValue(spec.range, values) });
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    if (surface === null || spec.disabled) return;
    const target = valueAt(event.clientX);
    if (target === null) return;
    const values = shown;
    const thumb: 0 | 1 = spec.range ? nearestThumb(values, target) : 0;
    dragRef.current = { thumb, from: values };
    const next = moveThumb(values, thumb, target);
    localRef.current = next;
    if (!sameSliderValues(next, values)) ask(next);
    setDragging(thumb);
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // A synthetic pointer id has no capture; the drag still works while the pointer stays over the track.
    }
    if (!sameSliderValues(next, values)) sendInput(next);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    if (spec.disabled) return;
    const drag = dragRef.current;
    if (drag === null) return;
    const target = valueAt(event.clientX);
    if (target === null) return;
    const values = localRef.current ?? shown;
    if (spec.range && values[0] === values[1] && target !== values[0]) {
      drag.thumb = target > values[1] ? 1 : 0;
    }
    const next = moveThumb(values, drag.thumb, target);
    if (sameSliderValues(next, values)) return;
    localRef.current = next;
    ask(next);
    sendInput(next);
  };

  const release = (): void => {
    const drag = dragRef.current;
    if (drag === null) return;
    dragRef.current = null;
    setDragging(null);
    const values = localRef.current ?? shown;
    localRef.current = null;
    if (surface === null || spec.disabled) return;
    if (!sameSliderValues(values, drag.from)) {
      surface.send({ ev: "change", id: node.id, value: sliderEventValue(spec.range, values) });
    }
  };

  const fraction = (value: number): number => {
    const span = spec.max - spec.min;
    if (!(span > 0)) return 0;
    return Math.min(Math.max((value - spec.min) / span, 0), 1);
  };
  const lowFraction = fraction(shown[0]);
  const highFraction = fraction(shown[1]);
  const fillLeft = spec.range ? lowFraction : 0;
  const fillWidth = spec.range ? highFraction - lowFraction : lowFraction;
  const valueText = sliderValueText(shown, spec.range, spec.decimals, spec.format, spec.unit);
  const widthEm = Math.max(sliderWidestChars(spec), 7) * 0.6;
  const label = str(p["label"]) ?? "";
  const thumbLabel = (thumb: 0 | 1): string | undefined => {
    if (!spec.range) return label === "" ? undefined : label;
    const side = thumb === 0 ? "minimum" : "maximum";
    return label === "" ? (thumb === 0 ? "Minimum" : "Maximum") : `${label}, ${side}`;
  };
  const tickFractions = spec.ticks;
  const labelNode =
    label === "" ? null : (
      <span
        className={cn(
          "sf-slider-label shrink-0 whitespace-nowrap",
          spec.accent ? "font-medium text-foreground" : "text-xs text-muted-foreground",
        )}
      >
        {label}
      </span>
    );

  const thumbNode = (thumb: 0 | 1, value: number, position: number, text: string): ReactNode => {
    const held = dragging === thumb;
    return (
      <span
        key={thumb}
        role="slider"
        aria-orientation="horizontal"
        aria-label={thumbLabel(thumb)}
        aria-valuemin={spec.min}
        aria-valuemax={spec.max}
        aria-valuenow={value}
        aria-valuetext={text}
        aria-disabled={spec.disabled}
        className={cn(
          "sf-slider-thumb absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full shadow-sm",
          thumb === 0 ? "lo" : "hi",
          spec.accent ? "size-4 border-[2.5px] border-primary bg-card" : "size-3.5 border border-border bg-white",
          held && (spec.accent ? "scale-[1.12]" : "scale-[1.14]"),
          dragging === null && "transition-all duration-150 motion-reduce:transition-none",
        )}
        style={{ left: `${position * 100}%` }}
      >
        {spec.accent ? (
          <span
            aria-hidden="true"
            className={cn(
              "sf-slider-bubble pointer-events-none absolute bottom-full left-1/2 mb-1.5 -translate-x-1/2 whitespace-nowrap rounded-md bg-foreground px-1.5 py-0.5 text-[11px] font-medium text-background shadow-sm transition-opacity duration-150 motion-reduce:transition-none",
              held ? "opacity-100" : "opacity-0 group-hover/track:opacity-100",
            )}
          >
            {text}
          </span>
        ) : null}
      </span>
    );
  };

  const track = (
    <div
      title={spec.reason}
      className={cn(
        "sf-slider-track group/track relative flex min-w-0 flex-1 touch-none flex-col",
        spec.disabled ? "cursor-default" : "cursor-pointer",
      )}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => event.stopPropagation()}
    >
      <div
        ref={railRef}
        className={cn(
          "sf-slider-rail relative w-full rounded-full",
          spec.accent ? "my-1.5 h-1.5 bg-muted" : "my-2 h-1 bg-border",
        )}
      >
        <div
          className={cn(
            "sf-slider-fill absolute inset-y-0 rounded-full",
            spec.accent ? "bg-primary" : "bg-muted-foreground/70",
            dragging === null && "transition-all duration-150 motion-reduce:transition-none",
          )}
          style={{ left: `${fillLeft * 100}%`, width: `${fillWidth * 100}%` }}
        />
        {tickFractions.length === 0 ? null : (
          <div className="sf-slider-ticks pointer-events-none absolute inset-0" aria-hidden="true">
            {tickFractions.map((tick, index) => (
              <i
                key={index}
                className="sf-slider-tick absolute top-full mt-0.5 h-1 w-px -translate-x-1/2 bg-muted-foreground/50"
                style={{ left: `${tick * 100}%` }}
              />
            ))}
          </div>
        )}
        {thumbNode(0, shown[0], lowFraction, formatSliderValue(shown[0], spec.decimals, spec.format, spec.unit))}
        {spec.range
          ? thumbNode(1, shown[1], highFraction, formatSliderValue(shown[1], spec.decimals, spec.format, spec.unit))
          : null}
      </div>
      {spec.accent ? (
        <div
          className={cn(
            "sf-slider-ends flex justify-between text-[11.5px] tabular-nums text-muted-foreground",
            tickFractions.length === 0 ? "mt-0.5" : "mt-2",
          )}
          aria-hidden="true"
        >
          <span className="lo">{formatSliderValue(spec.min, spec.decimals, spec.format, spec.unit)}</span>
          <span className="hi">{formatSliderValue(spec.max, spec.decimals, spec.format, spec.unit)}</span>
        </div>
      ) : null}
    </div>
  );

  return (
    <div
      data-id={node.id}
      data-variant={spec.accent ? "accent" : "default"}
      title={spec.reason ?? str(p["title"])}
      className={cn(
        "sf sf-slider flex min-w-0",
        spec.accent ? "flex-col gap-1" : "items-center gap-3",
        spec.range && "range",
        tickFractions.length > 0 && "ticked",
        spec.disabled && "disabled",
        dragging !== null && "drag",
        spec.disabled && "opacity-45",
      )}
    >
      {spec.accent ? (
        <>
          <div className="flex min-w-0 items-center justify-between gap-3 text-[12.5px]">
            {labelNode}
            <span
              className="sf-slider-value ml-auto shrink-0 whitespace-nowrap tabular-nums text-foreground"
              style={{ minWidth: `${widthEm}em` }}
              aria-hidden="true"
            >
              {valueText}
            </span>
          </div>
          {track}
        </>
      ) : (
        <>
          {labelNode}
          {track}
          <span
            className="sf-slider-value shrink-0 text-right text-xs tabular-nums text-muted-foreground"
            style={{ minWidth: `${widthEm}em` }}
            aria-hidden="true"
          >
            {valueText}
          </span>
        </>
      )}
    </div>
  );
}
