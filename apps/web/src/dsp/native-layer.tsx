import type { TerminalStream } from "@doriface/client";
import type { WTerm } from "@wterm/react";
import { useEffect, type RefObject } from "react";
import type { ComposingStore } from "../terminal/composing-store.ts";
import type { TerminalScroll } from "../terminal/terminal-scroll.tsx";
import type { DspBridge } from "./bridge.ts";
import { DspSurfaceView, FlowLayer } from "./surface-view.tsx";
import { useDspSession } from "./use-dsp-session.ts";

/** Mounted only while native surfaces are on: keeps the surface modules and their renderer out of the default bundle. */
export function NativeSurfaceLayer({
  bridge,
  stream,
  wt,
  scroll,
  composing,
  onPointerEnd,
}: {
  readonly bridge: DspBridge;
  readonly stream: RefObject<TerminalStream | null>;
  readonly wt: WTerm | null;
  readonly scroll: TerminalScroll;
  readonly composing: ComposingStore;
  readonly onPointerEnd: () => void;
}) {
  const session = useDspSession(stream, wt);
  useEffect(() => bridge.attach(session), [bridge, session]);
  return (
    <>
      <FlowLayer session={session} scroll={scroll} />
      <DspSurfaceView session={session} composing={composing} onPointerEnd={onPointerEnd} />
    </>
  );
}
