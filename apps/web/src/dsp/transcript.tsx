import { useLayoutEffect, useRef, useState } from "react";
import { JumpButton } from "../terminal/jump-button.tsx";
import type { DspNode } from "./document.ts";
import { Children } from "./kinds.tsx";

/** How near the end counts as at it. */
const END_PX = 24;

const isAtEnd = ({ scrollHeight, scrollTop, clientHeight }: HTMLElement): boolean =>
  scrollHeight - scrollTop - clientHeight < END_PX;

/** The session's transcript. It follows new output until the person scrolls up. */
export function Transcript({ main, refocus }: { readonly main: DspNode | undefined; readonly refocus: () => void }) {
  const scroller = useRef<HTMLDivElement | null>(null);
  /** What the transcript held when the person left its end; null while it is followed. */
  const [leftAt, setLeftAt] = useState<{ readonly main: DspNode | undefined } | null>(null);
  const following = leftAt === null;
  useLayoutEffect(() => {
    if (scroller.current !== null && following) scroller.current.scrollTop = scroller.current.scrollHeight;
  }, [main, following]);
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-y-auto"
        onScroll={({ currentTarget: view }) => {
          // In a hidden tab every size reads 0, which is no end to be at.
          if (view.clientHeight > 0) setLeftAt((was) => (isAtEnd(view) ? null : (was ?? { main })));
        }}
      >
        <div className="mx-auto flex w-full max-w-[880px] flex-col gap-5 px-4 pb-5 pt-6">
          {main === undefined ? null : <Children nodes={main.c} />}
        </div>
      </div>
      {/* The surface gives the terminal the keyboard on a mouse-up, which on a phone would raise the soft keyboard. */}
      <div className="contents" onMouseUp={(event) => event.stopPropagation()}>
        {leftAt === null ? null : (
          <JumpButton
            unread={leftAt.main !== main}
            className="right-4 bottom-2"
            onJump={() => setLeftAt(null)}
            refocus={refocus}
          />
        )}
      </div>
    </div>
  );
}
