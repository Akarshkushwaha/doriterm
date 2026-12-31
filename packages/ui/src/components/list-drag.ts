import {
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useCommittedRef } from "../lib/use-committed-ref.ts";
import { type Settle, useSettle } from "./drag-settle.ts";
import { cancelNextTap, followPress } from "../lib/follow-press.ts";
import { useClickLatch } from "./tab-drag-helpers.ts";
import { type ListDragState, measureRows, type RowSlot, rowLandingIndex, rowLandingTop } from "./list-drop-geometry.ts";

interface Press {
  readonly id: string;
  readonly from: number;
  readonly touch: boolean;
  readonly startY: number;
  clientY: number;
  clientX: number;
  dragging: { readonly slots: readonly RowSlot[]; readonly gap: number; readonly listTop: number } | null;
}

export interface ListDrag {
  readonly drag: ListDragState | null;
  readonly settle: Settle | null;
  /** The row a held touch has lifted, before it moves. */
  readonly lifted: string | null;
  readonly onPointerDown: (event: ReactPointerEvent<HTMLElement>, id: string, index: number) => void;
  /** Whether a touch press is under way, so the list can keep the browser's own long-press menu out of it. */
  readonly touching: () => boolean;
  /** Swallows the click that ends a drag, so dropping a row never opens it. */
  readonly onClickCapture: (event: { stopPropagation(): void; preventDefault(): void }) => void;
}

export interface ListDragOptions {
  /** Gets the row and its new index; without it nothing drags. */
  readonly onMove: ((id: string, to: number) => void) | undefined;
  readonly onStart?: () => void;
  /** A held touch let go without moving: where the finger was, for the row's menu. */
  readonly onHoldRelease?: (id: string, x: number, y: number) => void;
  /**
   * Whether a release at this point may move the row. False drops it back where it came from, as a release the row's own
   * list did not take does: a row never lands in another list's rows.
   */
  readonly canDrop?: (point: { readonly clientX: number; readonly clientY: number }) => boolean;
}

/**
 * Pointer drag for a vertical list whose rows carry `data-drag-id`, the tab strip's drag on the other axis. The offset
 * follows the list's own box, so a list that scrolls under the pointer mid-drag still lands where the row is drawn.
 * A press on an element marked `data-drag-ignore` (a row's action button) never drags.
 */
export function useListDrag(
  list: RefObject<HTMLElement | null>,
  ids: readonly string[],
  options: ListDragOptions,
): ListDrag {
  const [drag, setDrag] = useState<ListDragState | null>(null);
  const [settle, setSettle] = useSettle();
  const [lifted, setLifted] = useState<string | null>(null);
  const press = useRef<Press | null>(null);
  const { arm: swallowNextClick, onClickCapture } = useClickLatch();
  const stop = useRef<() => void>(() => undefined);
  const latest = useCommittedRef(options);

  const end = useCallback(() => stop.current(), []);

  const update = useCallback(() => {
    const current = press.current;
    const element = list.current;
    if (current === null || current.dragging === null || element === null) return null;
    const { slots, gap, listTop } = current.dragging;
    const offset = current.clientY - current.startY - (element.getBoundingClientRect().top - listTop);
    const next: ListDragState = {
      id: current.id,
      from: current.from,
      to: rowLandingIndex(slots, current.from, offset),
      offset,
      slots,
      gap,
    };
    setDrag(next);
    return next;
  }, [list]);

  const finish = useCallback(
    (commit: boolean) => {
      const current = press.current;
      const last = update();
      if (current === null || last === null) return;
      const taken = commit && latest.current.canDrop?.(current) !== false;
      swallowNextClick();
      const to = taken ? last.to : last.from;
      const landed = taken ? rowLandingTop(last) : (last.slots[last.from]?.top ?? 0);
      const offset = (last.slots[last.from]?.top ?? 0) + last.offset - landed;
      setSettle({ id: last.id, offset, running: false });
      if (to !== last.from) latest.current.onMove?.(last.id, to);
    },
    [latest, setSettle, swallowNextClick, update],
  );

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>, id: string, index: number) => {
      if (event.button !== 0 || !event.isPrimary || press.current !== null || latest.current.onMove === undefined)
        return;
      if (event.target instanceof Element && event.target.closest("[data-drag-ignore]") !== null) return;
      const { clientX, clientY } = event;
      const touch = event.pointerType === "touch";
      const current: Press = { id, from: index, touch, startY: clientY, clientY, clientX, dragging: null };
      press.current = current;
      const at = (moved: PointerEvent): void => {
        current.clientY = moved.clientY;
        current.clientX = moved.clientX;
      };
      const onScroll = (): void => void update();
      window.addEventListener("scroll", onScroll, { capture: true, passive: true });
      stop.current = followPress(event, {
        hold: true,
        onLift: () => setLifted(id),
        onMove: (moved) => {
          at(moved);
          const element = list.current;
          if (current.dragging === null && element !== null) {
            current.dragging = { ...measureRows(element), listTop: element.getBoundingClientRect().top };
            window.getSelection()?.removeAllRanges();
            latest.current.onStart?.();
          }
          update();
        },
        onDrop: (up) => {
          at(up);
          finish(true);
        },
        // Its menu opens instead of a tap opening the row; the tap's mousedown would close the menu at once.
        onHoldRelease: (up) => {
          swallowNextClick();
          cancelNextTap();
          latest.current.onHoldRelease?.(id, up.clientX, up.clientY);
        },
        onCancel: () => finish(false),
        onEnd: () => {
          window.removeEventListener("scroll", onScroll, { capture: true });
          press.current = null;
          setDrag(null);
          setLifted(null);
        },
      });
    },
    [finish, latest, list, swallowNextClick, update],
  );

  // A row that comes or goes mid-drag changes every index, so the drag gives up.
  const order = ids.join("\n");
  useEffect(() => end, [order, end]);

  const touching = useCallback(() => press.current?.touch === true, []);

  return { drag, settle, lifted, touching, onPointerDown, onClickCapture };
}
