import { cn } from "@doriface/ui";
import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";

export interface PopoverRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export type PopoverAnchor =
  | {
      readonly rect: PopoverRect;
      readonly align?: "start" | "end" | undefined;
      readonly trigger?: Element | null | undefined;
    }
  | {
      readonly x: number;
      readonly y: number;
      readonly trigger?: Element | null | undefined;
    };

export type PopoverCloseReason = "escape" | "outside";

const GAP_PX = 4;
const CLICK_AFTER_PRESS_MS = 400;

function positionStyle(anchor: PopoverAnchor): CSSProperties {
  if ("rect" in anchor) {
    const style: CSSProperties = { position: "fixed", top: anchor.rect.bottom + GAP_PX, zIndex: 50 };
    if (anchor.align === "end") {
      const viewport = typeof window === "undefined" ? anchor.rect.right : window.innerWidth;
      style.right = Math.max(0, viewport - anchor.rect.right);
    } else {
      style.left = anchor.rect.left;
    }
    return style;
  }
  return { position: "fixed", left: anchor.x, top: anchor.y, zIndex: 50 };
}

/** A fixed panel anchored to an element rect or a point; Escape and an outside press close it. */
export function Popover({
  anchor,
  onClose,
  className,
  style,
  role,
  label,
  onContextMenu,
  children,
}: {
  readonly anchor: PopoverAnchor;
  readonly onClose: (reason: PopoverCloseReason) => void;
  readonly className?: string | undefined;
  readonly style?: CSSProperties | undefined;
  readonly role?: string | undefined;
  readonly label?: string | undefined;
  readonly onContextMenu?: ((event: MouseEvent<HTMLDivElement>) => void) | undefined;
  readonly children: ReactNode;
}): ReactNode {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const pressedAt = useRef(0);
  const trigger = anchor.trigger ?? null;

  useEffect(() => {
    const inside = (target: EventTarget | null): boolean => {
      if (!(target instanceof Node)) return false;
      if (panelRef.current?.contains(target) === true) return true;
      return trigger !== null && trigger.contains(target);
    };
    const onPress = (event: Event): void => {
      if (inside(event.target)) return;
      pressedAt.current = Date.now();
      onClose("outside");
    };
    const onClick = (event: Event): void => {
      if (inside(event.target)) return;
      if (Date.now() - pressedAt.current < CLICK_AFTER_PRESS_MS) return;
      onClose("outside");
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onClose("escape");
    };
    document.addEventListener("pointerdown", onPress);
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPress);
      document.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose, trigger]);

  return (
    <div
      ref={panelRef}
      role={role}
      aria-label={label}
      onContextMenu={onContextMenu}
      className={cn(
        "fixed z-50 rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md",
        className,
      )}
      style={{ ...positionStyle(anchor), ...style }}
    >
      {children}
    </div>
  );
}

/** A local choice stands only while the program's own prop is what it was when the user chose. */
export function useAsked<T>(sent: unknown): readonly [T | undefined, (value: T) => void] {
  const key = JSON.stringify(sent ?? null);
  const [asked, setAsked] = useState<{ readonly value: T; readonly key: string } | null>(null);
  const [seen, setSeen] = useState(key);
  if (seen !== key) {
    setSeen(key);
    setAsked(null);
  }
  const valid = seen === key ? asked : null;
  return [valid !== null && valid.key === key ? valid.value : undefined, (value) => setAsked({ value, key })];
}
