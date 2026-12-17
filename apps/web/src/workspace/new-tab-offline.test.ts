import { describe, expect, test } from "bun:test";
import type { DocState } from "@doriface/protocol/layout";
import { buildTabs, type LayoutTab, newTabWait } from "./layout-model.ts";
import { availableActions } from "./shell-actions.ts";
import { LAYOUT_LOADING, layoutFreeze, type MachineLayout } from "./use-layout-docs.ts";

// New tab on a reachable machine whose layout takes no edits starts its terminal all the same: the terminal is kept on
// this screen (keepHere) until the layout takes it. Only a machine past its reconnect grace, or one whose link is down
// while its layout says why it takes no edits, holds New tab (#2455, #2569).

const WHY = "build-box is offline";
const loading: DocState = { phase: "loading" };
const unreadable: DocState = { phase: "unreadable", reason: "a newer format", version: 3 };
const unavailable: DocState = { phase: "unavailable", reason: "the read timed out" };
const ready: DocState = { phase: "ready", doc: { spaces: [] }, version: 1 };

describe("layoutFreeze: whether a machine is offline, apart from whether its layout takes edits", () => {
  test("a connected machine whose layout is loading or unreadable is frozen but not offline", () => {
    expect(layoutFreeze("connected", loading, WHY, true)).toEqual({ offline: false, readOnly: LAYOUT_LOADING });
    const frozen = layoutFreeze("connected", unreadable, WHY, true);
    expect(frozen.offline).toBe(false);
    expect(frozen.readOnly).toContain("a newer format");
  });

  test("a connected machine with a ready layout is neither", () => {
    expect(layoutFreeze("connected", ready, WHY, true)).toEqual({ offline: false, readOnly: null });
  });

  test("a machine reconnecting within its grace is not offline while its last read held up", () => {
    expect(layoutFreeze("reconnecting", ready, WHY, true)).toEqual({ offline: false, readOnly: null });
  });

  test("a machine reconnecting within its grace whose read failed over the dropped link is offline, with why", () => {
    expect(layoutFreeze("reconnecting", unavailable, WHY, true)).toEqual({
      offline: true,
      readOnly: unavailable.reason,
    });
  });

  test("while this screen's own link is down, a failed read holds the machine offline and a held one does not", () => {
    expect(layoutFreeze("connected", unavailable, WHY, false)).toEqual({ offline: true, readOnly: unavailable.reason });
    expect(layoutFreeze("connected", ready, WHY, false)).toEqual({ offline: false, readOnly: null });
  });

  test("a connected machine whose last read failed over a live link is not offline: the edit reads again (#2436)", () => {
    expect(layoutFreeze("connected", unavailable, WHY, true)).toEqual({ offline: false, readOnly: null });
  });

  test("this core, which has no machine row, is never offline, even while its layout loads", () => {
    expect(layoutFreeze(undefined, loading, LAYOUT_LOADING, true)).toEqual({
      offline: false,
      readOnly: LAYOUT_LOADING,
    });
  });

  test("a machine past its grace is offline whatever document it last held, with its row's reason", () => {
    for (const state of ["unreachable", "connecting", "needs_login"])
      for (const doc of [ready, loading, undefined])
        expect(layoutFreeze(state, doc, WHY, true)).toEqual({ offline: true, readOnly: WHY });
  });
});

const box = (fields: Partial<MachineLayout>): MachineLayout => ({
  machine: "build-box",
  machineId: "id-box",
  doc: {
    spaces: [
      { id: "s1", name: "s1", tabs: [{ id: "tb1", name: "one", root: { id: "r", type: "row", children: [] } }] },
    ],
  },
  loaded: true,
  readOnly: null,
  edit: () => Promise.resolve(true),
  ...fields,
});
const here: MachineLayout = { ...box({}), machine: null, machineId: null, doc: null };
const of = (layout: MachineLayout) => buildTabs([here, layout], []).map((tab) => tab.offline);
const loose = (layouts: MachineLayout[]) => buildTabs(layouts, [], ["build-box/t1"]).map((tab) => tab.offline);

describe("a tab carries its machine's offline state", () => {
  test("a document tab of a reachable frozen layout is not offline; one of a machine past its grace is", () => {
    expect(of(box({ readOnly: LAYOUT_LOADING, offline: false }))).toEqual([false]);
    expect(of(box({ readOnly: WHY, offline: true }))).toEqual([true]);
  });

  test("a loose tab follows its owner's offline state, and one with no owner is offline", () => {
    const empty = { doc: null };
    expect(loose([here, box({ ...empty, readOnly: LAYOUT_LOADING, offline: false })])).toEqual([false]);
    expect(loose([here, box({ ...empty, readOnly: WHY, offline: true })])).toEqual([true]);
    expect(loose([here])).toEqual([true]);
  });
});

const tab = (fields: Pick<LayoutTab, "readOnly" | "offline">) => fields;

describe("newTabWait: why New tab waits on the tab in view", () => {
  test("never for a reachable machine whose layout is loading, unreadable or reconnecting", () => {
    expect(newTabWait(tab({ readOnly: LAYOUT_LOADING, offline: false }))).toBeNull();
    expect(newTabWait(tab({ readOnly: "this layout has a newer format", offline: false }))).toBeNull();
    expect(newTabWait(tab({ readOnly: unavailable.reason, offline: false }))).toBeNull();
    expect(newTabWait(null)).toBeNull();
  });

  test("with its machine's reason while that machine is offline", () => {
    expect(newTabWait(tab({ readOnly: WHY, offline: true }))).toBe(WHY);
  });
});

const listed = (readOnly: string | null, newWait: string | null) =>
  availableActions("desktop", true, readOnly, undefined, false, false, newWait);

describe("the palette's New tab follows the same gate, while renames still follow the layout", () => {
  test("a reachable frozen layout offers New tab but not Rename tab", () => {
    const actions = listed(LAYOUT_LOADING, null);
    expect(actions.find(({ id }) => id === "tab.new")).toEqual({ id: "tab.new" });
    expect(actions.find(({ id }) => id === "tab.rename")?.unavailable).toBe(LAYOUT_LOADING);
  });

  test("an offline machine lists New tab as unavailable with why", () => {
    for (const shell of ["desktop", "phone"] as const) {
      const actions = availableActions(shell, true, WHY, undefined, false, false, WHY);
      expect(actions.find(({ id }) => id === "tab.new")?.unavailable).toBe(WHY);
    }
  });
});
