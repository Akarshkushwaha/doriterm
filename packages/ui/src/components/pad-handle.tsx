import { GripHorizontal, Lock, LockOpen } from "lucide-react";
import { type PointerEvent, type RefObject, useRef } from "react";
import { cn } from "../lib/cn.ts";
import { keepFocus } from "./extra-key-button.tsx";

/** How far the arrow pad sits from where it opens, in CSS px. */
export interface PadOffset {
  readonly x: number;
  readonly y: number;
}

export const NO_OFFSET: PadOffset = { x: 0, y: 0 };

/**
 * The offset that keeps `box` (the pad and its handle as drawn at `from`) wholly inside the viewport once moved to
 * `to`: a drag past an edge stops at it (#2616).
 */
export function clampOffset(
  box: DOMRect,
  from: PadOffset,
  to: PadOffset,
  viewport: { width: number; height: number },
): PadOffset {
  const left = box.left - from.x;
  const top = box.top - from.y;
  const x = Math.min(Math.max(to.x, -left), viewport.width - box.width - left);
  const y = Math.min(Math.max(to.y, -top), viewport.height - box.height - top);
  return { x: Math.round(x), y: Math.round(y) };
}

export interface PadHandleProps {
  /** The pad and its handle together: what the drag keeps on screen. */
  readonly moving: RefObject<HTMLElement | null>;
  readonly offset: PadOffset;
  readonly locked: boolean;
  /** Each step of a drag, to draw the pad there. */
  readonly onDrag: (offset: PadOffset) => void;
  /** Where a drag ended, to keep. */
  readonly onMove: (offset: PadOffset) => void;
  readonly onLock: (locked: boolean) => void;
}

/**
 * The bar over the arrow pad (#2616, the owner's reference): a grabber that drags the pad with one finger, and a padlock
 * that pins it. A drag sends no key and moves the focus nowhere, so the keyboard stays up.
 */
export function PadHandle({ moving, offset, locked, onDrag, onMove, onLock }: PadHandleProps) {
  const drag = useRef<{
    readonly pointer: number;
    readonly x: number;
    readonly y: number;
    readonly from: PadOffset;
    to: PadOffset;
  } | null>(null);
  const handle = useRef<HTMLDivElement | null>(null);
  const place = (event: PointerEvent<HTMLElement>): PadOffset | null => {
    const started = drag.current;
    const pad = moving.current?.getBoundingClientRect();
    const bar = handle.current?.getBoundingClientRect();
    if (started === null || started.pointer !== event.pointerId || pad === undefined || bar === undefined) return null;
    // The handle sits above the pad, outside its box: both stay on screen.
    const top = Math.min(pad.top, bar.top);
    const box = new DOMRect(pad.left, top, pad.width, pad.bottom - top);
    const to = { x: started.from.x + event.clientX - started.x, y: started.from.y + event.clientY - started.y };
    return clampOffset(box, offset, to, { width: window.innerWidth, height: window.innerHeight });
  };
  const end = (event: PointerEvent<HTMLElement>): void => {
    const started = drag.current;
    if (started === null || started.pointer !== event.pointerId) return;
    drag.current = null;
    onMove(started.to);
  };
  return (
    <div
      ref={handle}
      data-slot="pad-handle"
      onMouseDown={keepFocus}
      className="absolute inset-x-0 bottom-full mb-1 flex h-12 items-center gap-1 rounded-xl border border-border bg-popover px-1 shadow-lg"
    >
      <div
        role="button"
        tabIndex={-1}
        aria-label="Move arrow keys"
        aria-disabled={locked}
        onPointerDown={(event) => {
          if (locked) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, from: offset, to: offset };
        }}
        onPointerMove={(event) => {
          const to = place(event);
          if (to === null || drag.current === null) return;
          drag.current.to = to;
          onDrag(to);
        }}
        onPointerUp={end}
        onPointerCancel={end}
        className={cn(
          "flex h-full flex-1 touch-none items-center justify-center rounded-lg text-muted-foreground [&_svg]:size-5",
          locked ? "opacity-40" : "cursor-grab active:cursor-grabbing",
        )}
      >
        <GripHorizontal aria-hidden />
      </div>
      <button
        type="button"
        aria-label="Lock arrow keys in place"
        aria-pressed={locked}
        onClick={() => onLock(!locked)}
        className={cn(
          "flex size-11 shrink-0 items-center justify-center rounded-lg outline-none [&_svg]:size-4",
          "focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
          locked ? "bg-selected text-foreground" : "text-muted-foreground active:bg-selected",
        )}
      >
        {locked ? <Lock aria-hidden /> : <LockOpen aria-hidden />}
      </button>
    </div>
  );
}
