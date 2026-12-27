import type { HcConnection } from "@doriface/client";
import type { Terminal } from "@doriface/protocol";
import { PersonAskCard } from "../ask/person-ask-card.tsx";
import { markKind, terminalTitle } from "./model.ts";

const nameTerminal = (terminal: Terminal) => ({ name: terminalTitle(terminal), mark: markKind(terminal) });

/** An agent's question over the workspace, loaded once there is one: the card, given the shell's names for terminals. */
export default function PersonAsk({ connection }: { readonly connection: HcConnection }) {
  return <PersonAskCard connection={connection} nameTerminal={nameTerminal} />;
}
