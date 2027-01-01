import type { JsonObject, MachineView, Terminal } from "@doriface/protocol";
import type { KeptDocs } from "./docs.ts";
import type { RosterSnapshot } from "./roster-snapshot.ts";
import type { TerminalMap } from "./terminals.ts";

/** A roster as an earlier page of this device last held it: what a reload draws until the core answers (#3232). */
export interface RememberedRoster {
  readonly terminals: readonly Terminal[];
  readonly machines: readonly MachineView[];
  /** The machine order, when one had been read. */
  readonly order?: JsonObject | null;
  readonly docs: KeptDocs;
  readonly pins: KeptDocs;
  readonly ui: KeptDocs;
}

export const knownOf = ({ terminals }: RememberedRoster): TerminalMap =>
  new Map(terminals.map((terminal) => [terminal.address, terminal]));

export const rememberedSnapshot = ({
  terminals,
  order,
}: RememberedRoster): Pick<RosterSnapshot, "terminals" | "order"> => ({
  terminals: { terminals, loaded: true, machines: 0, error: null, remembered: true },
  order: order === undefined ? { phase: "loading" } : { phase: "ready", doc: order, version: 0 },
});
