import { readHandover, withCut, withReturn, type UiDoc } from "@doriface/protocol/panels";
import type { JsonObject } from "@doriface/protocol";
import { Button, Notice } from "@doriface/ui";
import { useEffect, useEffectEvent, useState } from "react";
import type { DesktopBrowser } from "./browser-bridge.ts";
import { guardedLocalStorage } from "../storage/guarded.ts";
import { TURN_NOTE } from "./browser-kind.ts";
import { APP_INSTANCE } from "./use-agent-grant.ts";

/**
 * The person's turn as this app keeps it for itself: the hold is in a document any program that reaches the core can
 * write over, and the desktop app's own block ends with its process. Read back when the pane is drawn again.
 */
const noteOf = (id: string): string => `${TURN_NOTE}${id}`;

/** Edits the pane's hold in its machine's `doriterm.ui`; settles once the write is saved or refused. */
export type EditHold = (edit: (ui: UiDoc, address: string) => JsonObject | null) => Promise<unknown>;

/**
 * A page an agent gave to the person (#5510): what to do there, and Give back. It is drawn only once the desktop app has
 * closed the page to every agent, so nobody is asked for a password while one still sees the page. Only the press here
 * opens the page again: whatever is written into the hold meanwhile, the app keeps it closed (pane-cdp.ts).
 */
export default function PageHandoverBar({
  browser,
  id,
  given,
  editHold,
  onOver,
}: {
  readonly browser: DesktopBrowser;
  readonly id: string;
  /** The hand-over as the hold first carried it. */
  readonly given: JsonObject;
  readonly editHold: EditHold;
  readonly onOver: () => void;
}) {
  const [closed, setClosed] = useState(false);
  const [failed, setFailed] = useState(false);
  const handover = readHandover(given);
  const key = handover?.id ?? null;
  const cut = useEffectEvent((hand: string) => editHold((ui, address) => withCut(ui, address, hand, APP_INSTANCE)));

  useEffect(() => guardedLocalStorage().setItem(noteOf(id), JSON.stringify(given)), [given, id]);

  useEffect(() => {
    if (key === null) return;
    let live = true;
    void closeToAgents(browser, id)
      .then(() => {
        if (!live) return undefined;
        setClosed(true);
        return cut(key);
      })
      .catch((error: unknown) => console.error(`browser pane ${id}: the page was not handed over: ${String(error)}`));
    return () => {
      live = false;
    };
  }, [browser, id, key]);

  if (handover === null || !closed) return null;
  const giveBack = async (): Promise<void> => {
    setFailed(false);
    // Opened before the hold says so: the agent connects as soon as it reads it.
    await browser.giveBack?.(id);
    try {
      await editHold((ui, address) => withReturn(ui, address, handover.id, Date.now()));
      guardedLocalStorage().removeItem(noteOf(id));
      onOver();
    } catch {
      await closeToAgents(browser, id);
      setFailed(true);
    }
  };
  return (
    <Notice
      title={`${handover.by} asks: “${handover.reason}”`}
      actions={
        <Button size="sm" variant="primary" onClick={() => void giveBack()}>
          Give back
        </Button>
      }
      // In a narrow pane the button goes under the words instead of squeezing them.
      className="mx-1.5 my-1 shrink-0 flex-wrap [&>div:nth-child(2)]:min-w-40"
    >
      {failed
        ? "This page could not be given back. Check the connection and try again."
        : "It can't see this page now. After Give back it sees the page as you leave it, still signed in."}
    </Notice>
  );
}

/** An older desktop app has no `handOver`; it still closes the agent's connection. */
const closeToAgents = async (browser: DesktopBrowser, id: string): Promise<void> =>
  (browser.handOver ?? browser.revoke)?.(id);
