import type { Plan, Snapshot } from "./commit.ts";
import { idOf, terminalsIn } from "./doc.ts";
import { assertNever } from "./errors.ts";
import type { Op } from "./ops.ts";
import { notOurs } from "./targets.ts";

const changesPanes = (op: Op): boolean =>
  op.kind === "tab.root" || op.kind === "tab.add" || op.kind === "tab.remove";

/**
 * The parts of a change that are replayed whole or not at all. The ops that change pane trees are
 * one part: a pane moved or swapped between two tabs wrote both, and half of that shows it twice
 * or nowhere.
 */
export const stepsOf = (ops: readonly Op[]): readonly (readonly Op[])[] => {
  const panes = ops.filter(changesPanes);
  return ops.flatMap((op) => {
    if (!changesPanes(op)) return [[op]];
    return op === panes[0] ? [panes] : [];
  });
};

/**
 * The steps that may be replayed now. Steps on the person's tabs are left out, except in a change
 * they asked for (`asked`), whose terminals hc must still know.
 */
export const replayable = (snap: Snapshot, ops: readonly Op[], asked = false): Plan => {
  const shown = new Map(
    snap.spaces.flatMap((space) => space.tabs.map((tab) => [tab.id, tab.terminals])),
  );
  const inSpace = (id: string): readonly string[] =>
    snap.spaces
      .filter((space) => space.id === id)
      .flatMap((space) => space.tabs.flatMap((tab) => tab.terminals));
  const terminalsOf = (op: Op): readonly string[] => {
    switch (op.kind) {
      case "tab.move":
      case "tab.rename":
        return shown.get(op.tab) ?? [];
      case "tab.add":
      case "tab.remove":
        return shown.get(idOf(op.tab)) ?? terminalsIn(op.tab["root"]);
      case "tab.root":
        return [...new Set([...(shown.get(op.tab) ?? []), ...terminalsIn(op.to)])];
      case "space.rename":
        return inSpace(op.space);
      case "space.add":
      case "space.remove":
      case "space.move":
        return [];
      default:
        return assertNever(op);
    }
  };
  const judge = (op: Op): string | undefined => {
    const terminals = terminalsOf(op);
    const lifted = asked && terminals.every((each) => snap.terminals.has(each));
    return lifted ? undefined : notOurs(snap, terminals);
  };
  const judged = stepsOf(ops).map((step) => ({
    step,
    why: step.map(judge).find((each) => each !== undefined),
  }));
  return {
    ops: judged.flatMap(({ step, why }) => (why === undefined ? step : [])),
    notes: judged.flatMap(({ step, why }) =>
      why === undefined ? [] : [`left ${step.map((op) => op.kind).join(" and ")} alone: ${why}`],
    ),
  };
};
