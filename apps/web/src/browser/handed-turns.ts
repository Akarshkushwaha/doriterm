import { withReturn } from "@doriface/protocol/panels";
import { ValueStore } from "../storage/value-store.ts";
import type { DesktopBrowser, HandedTurn, PageGiven } from "./browser-bridge.ts";
import type { EditHold } from "./page-handover.tsx";

interface Handed {
  /** The pages the person has not given back, as the desktop app keeps them. */
  readonly turns: readonly HandedTurn[];
  /** The one being given back now. */
  readonly giving: string | null;
  /** The browser panes there are, with a way to write into each one's hold: a closed pane's page is gone. */
  readonly panes: ReadonlyMap<string, EditHold>;
  /** The panes whose strip is in view. */
  readonly inView: ReadonlySet<string>;
}

/** The pages agents gave to the person (#5510), mirrored from the desktop app, which alone keeps and ends them. */
export const handedTurns = new ValueStore<Handed>({ turns: [], giving: null, panes: new Map(), inView: new Set() });

const change = (next: Partial<Handed>): void => handedTurns.set({ ...handedTurns.value, ...next });

/** The last hand-over the person ended in each pane: its hold may still name it for a moment. */
const ended = new Map<string, string>();
export const isEnded = (pane: string, id: unknown): boolean => ended.get(pane) === id;

export const loadTurns = async (browser: DesktopBrowser): Promise<void> => {
  if (browser.turns !== undefined) change({ turns: await browser.turns() });
};

export function pageOpened(pane: string, editHold: EditHold): () => void {
  change({ panes: new Map(handedTurns.value.panes).set(pane, editHold) });
  return () => change({ panes: new Map([...handedTurns.value.panes].filter(([id]) => id !== pane)) });
}

export function stripInView(pane: string, seen: boolean): void {
  if (handedTurns.value.inView.has(pane) === seen) return;
  const others = [...handedTurns.value.inView].filter((id) => id !== pane);
  change({ inView: new Set(seen ? [...others, pane] : others) });
}

/** Gives the page to the person; false when they gave it back already, as before the app started again. */
export const handOver = async (browser: DesktopBrowser, page: PageGiven): Promise<boolean> => {
  const turns = (await browser.handOver?.(page)) ?? [];
  const theirs = turns.some(({ pane }) => pane === page.pane);
  if (!theirs) ended.set(page.pane, page.id);
  change({ turns });
  return theirs;
};

/**
 * The person's press: the agent is told in the pane's hold, and the desktop app opens the panes again. A pane that is gone
 * has no hold; whoever asked has heard that its page went. While the pane's machine cannot be written to, nothing changes
 * and the page is still theirs: every agent there would go on reading that they have it.
 */
export async function giveBack(browser: DesktopBrowser, { pane, id }: PageGiven): Promise<void> {
  change({ giving: pane });
  try {
    const editHold = handedTurns.value.panes.get(pane);
    let reached = editHold === undefined;
    await editHold?.((ui, address) => {
      reached = true;
      return withReturn(ui, address, id, Date.now());
    });
    if (!reached) throw new Error("the pane's machine is away, so its agents cannot be told");
    const turns = await browser.giveBack?.(pane);
    ended.set(pane, id);
    change({ turns: turns ?? [] });
  } finally {
    change({ giving: null });
  }
}

/** Whether the desktop app opens no pane to an agent now. */
export const keptClosed = ({ turns, giving }: Handed): boolean => turns.some(({ pane }) => pane !== giving);
