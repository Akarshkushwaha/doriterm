import type { HcConnection } from "@doriface/client";
import type { Terminal } from "@doriface/protocol";
import { type Ask, drawable, readAsks, withAnswer } from "@doriface/protocol/panels";
import { useEffect, useState } from "react";
import { thisAnswerer } from "../approval/answerer.ts";
import type { LayoutDocs } from "../roster/docs.ts";
import { useRoster } from "../roster/use-roster.ts";

/** How long the card says how a question ended before the next one may take its place, under the same finger. */
const ENDED_MS = 4000;
const OWN_ANSWER_MS = 1500;

/** One round of a question, and the machine whose document holds it: null for this core, else its permanent id. */
interface Placed {
  readonly machine: string | null;
  readonly ask: Ask;
}

/** `sending`: the write is on its way. `unsent`: it was not confirmed, and nothing sends it again but a press. */
interface Press {
  readonly id: string;
  readonly choice: string;
  readonly phase: "sending" | "unsent";
}

/** What the app calls a terminal, and its agent's mark: the shell names them, so it passes this in. */
export type NameTerminal = (terminal: Terminal) => { readonly name: string; readonly mark: string };

export interface PersonAskSource {
  readonly connection: HcConnection;
  /** Each machine's questions; whoever renders the card renders it again as one is read. */
  readonly asks: LayoutDocs;
  readonly nameTerminal: NameTerminal;
}

export type AskCardState =
  | { readonly kind: "open"; readonly press?: Press }
  | { readonly kind: "answered"; readonly shown: string; readonly by: string }
  | { readonly kind: "withdrawn" };

export interface PersonAsk {
  readonly ask: Ask;
  readonly state: AskCardState;
  /** Who asks, by its terminal, and where; `mark` is the agent's own mark. */
  readonly asker: { readonly name: string; readonly place: string; readonly mark: string | undefined };
  /** How many more questions wait behind this one. */
  readonly more: number;
  readonly answer: (choice: string) => void;
}

function stateOf(ask: Ask | undefined, press: Press | null): AskCardState {
  if (ask === undefined || ask.state === "withdrawn") return { kind: "withdrawn" };
  if (ask.state === "open") return press?.id === ask.id ? { kind: "open", press } : { kind: "open" };
  const shown = ask.choices.find((each) => each.label === ask.choice)?.shown ?? "";
  const own = ask.client === thisAnswerer().client;
  return { kind: "answered", shown, by: own ? "you" : (ask.device ?? "another device") };
}

/**
 * The question on this page's card: the oldest open one of every connected machine, kept until it is answered or taken
 * back, and a moment longer to say which. The page writes one answer per press, at the version it read, so the first of
 * two devices wins and the other reads whose answer stands.
 */
export function usePersonAsk({ connection, asks, nameTerminal }: PersonAskSource): PersonAsk | null {
  const { snapshot } = useRoster(connection);
  const [shown, setShown] = useState<Placed | null>(null);
  const [press, setPress] = useState<Press | null>(null);
  const views = snapshot.machines.views;
  const placed = [null, ...views.map((view) => view.id)].flatMap((machine) => {
    const state = asks.stateOf(machine);
    return state?.phase === "ready" ? readAsks(state.doc).map((ask) => ({ machine, ask })) : [];
  });
  const open = placed.filter(({ ask }) => ask.state === "open").toSorted((a, b) => a.ask.askedAt - b.ask.askedAt);
  const next = open[0];
  if (shown === null && next !== undefined) setShown(next);

  // A machine that dropped keeps the question it last had: a press then says that it did not get through.
  const now =
    shown === null ? undefined : readAsks(asks.kept(shown.machine) ?? null).find((ask) => ask.id === shown.ask.id);
  const state = stateOf(now, press);
  const ended = shown !== null && state.kind !== "open";
  const own = state.kind === "answered" && state.by === "you";
  useEffect(() => {
    if (!ended) return;
    const timer = setTimeout(() => setShown(null), own ? OWN_ANSWER_MS : ENDED_MS);
    return () => clearTimeout(timer);
  }, [ended, own]);

  if (shown === null) return null;
  const { machine, ask } = shown;
  const view = views.find((each) => each.id === machine);
  const address = ask.terminal === undefined || view === undefined ? ask.terminal : `${view.name}/${ask.terminal}`;
  const terminal = snapshot.terminals.terminals.find((each) => each.address === address);
  const named = terminal === undefined ? undefined : nameTerminal(terminal);
  const where = view?.name ?? connection.hello.core.name;
  return {
    ask: now ?? ask,
    state,
    asker: {
      name: named === undefined ? "A program" : drawable(named.name),
      place: ask.terminal === undefined ? `outside a terminal, on ${where}` : `${drawable(ask.terminal)} on ${where}`,
      mark: named?.mark,
    },
    more: open.filter((each) => each.ask.id !== ask.id).length,
    answer: (choice) => {
      if (state.kind !== "open" || state.press?.phase === "sending") return;
      const sent = { id: ask.id, choice };
      setPress({ ...sent, phase: "sending" });
      const { by, client } = thisAnswerer();
      const written = asks
        .live(machine)
        ?.edit((doc) => withAnswer(doc, ask.id, { choice, device: by, client, at: Date.now() }), "once saved");
      (written ?? Promise.reject(new Error("the machine is not connected"))).then(
        () => setPress(null),
        () => setPress({ ...sent, phase: "unsent" }),
      );
    },
  };
}
