import { describe, expect, test } from "bun:test";
import { loadView, NO_VIEW, rememberSeen, reroutedView, saveView, spaceIdOfKey, spaceKey, type View } from "./view.ts";

/** A storage holding one raw value for core "c", as a page would have left it. */
const holding = (raw: string | null): Pick<Storage, "getItem"> => ({
  getItem: (key) => (key === "doriface.view.c" ? raw : null),
});
const loaded = (value: unknown): View => loadView("c", holding(JSON.stringify(value)));

describe("loadView", () => {
  test("reads the active tab, the focused and zoomed panes, each space's tab and the finishes it has seen", () => {
    const view: View = {
      active: "t2",
      focused: { t1: "p1", t2: "p4" },
      zoomed: { t2: "p4" },
      spaces: { "space:s1": "t2", "space:m/s2": "m/t1" },
      seen: { t1: "41", "m/t2": "77" },
    };
    const saved = new Map<string, string>();
    expect(saveView("c", view, { setItem: (key, value) => saved.set(key, value) })).toBeNull();
    expect(loadView("c", { getItem: (key) => saved.get(key) ?? null })).toEqual(view);
  });

  test("an older screen's strip order is not read: the tabs' order is the documents' own (#404)", () => {
    expect(loaded({ active: "a", focused: { a: "p1" }, order: ["b", "a"] })).toEqual({
      active: "a",
      focused: { a: "p1" },
      zoomed: {},
      spaces: {},
      seen: {},
    });
  });

  test("a screen saved before finishes were noted keeps none, and today's read back as saved (#611)", () => {
    expect(loaded({ active: "a", seen: undefined }).seen).toEqual({});
    expect(loaded({ seen: { t1: "41", "m/t2": "77" } }).seen).toEqual({ t1: "41", "m/t2": "77" });
  });

  test("fields of the wrong kind read as unset, one by one", () => {
    expect(
      loaded({ active: 4, focused: { a: 1, b: "p2" }, zoomed: ["p1"], spaces: { s: "a", t: 2 }, seen: { a: 41 } }),
    ).toEqual({
      active: null,
      focused: { b: "p2" },
      zoomed: {},
      spaces: { s: "a" },
      seen: {},
    });
  });

  test("nothing saved, unreadable JSON or a value that is not an object reads as no view", () => {
    expect(loadView("c", holding(null))).toEqual(NO_VIEW);
    expect(loadView("c", holding("{not json"))).toEqual(NO_VIEW);
    expect(loaded(["a"])).toEqual(NO_VIEW);
    expect(loaded("a")).toEqual(NO_VIEW);
  });
});

describe("rememberSeen", () => {
  test("notes a finish this screen showed, keeps the rest of the view, and writes nothing twice (#611)", () => {
    const view: View = { ...NO_VIEW, active: "t2" };
    const once = rememberSeen(view, { t1: "3" });
    expect(once).toEqual({ ...NO_VIEW, active: "t2", seen: { t1: "3" } });
    expect(rememberSeen(once, { t1: "3" })).toBe(once);
    expect(rememberSeen(once, {}).seen).toEqual({ t1: "3" });
    // A later finish of the same terminal takes its place; another terminal is added beside it.
    expect(rememberSeen(once, { t1: "4", t2: "7" }).seen).toEqual({ t1: "4", t2: "7" });
  });
});

describe("reroutedView (#2588)", () => {
  test("the open tab, its panes and each space's tab follow the move from core c to core m", () => {
    const live: View = {
      active: "t2",
      focused: { t2: "p4", "m/t5": "p1" },
      zoomed: { t2: "p4" },
      spaces: { "space:s1": "t2", "space:m/s2": "m/t5", "space:x/s3": "x/t9" },
      seen: {},
    };
    expect(reroutedView(live, "c", "m", NO_VIEW)).toEqual({
      active: "c/t2",
      focused: { "c/t2": "p4", t5: "p1" },
      zoomed: { "c/t2": "p4" },
      spaces: { "space:c/s1": "c/t2", "space:s2": "t5", "space:x/s3": "x/t9" },
      seen: {},
    });
  });

  test("marks made through c are not kept by an address that now names another terminal; m's own marks are read", () => {
    const live: View = { ...NO_VIEW, seen: { t1: "4", "box/t2": "5" } };
    const there: View = { ...NO_VIEW, active: "t8", focused: { t8: "p3" }, seen: { t3: "9" } };
    expect(reroutedView(live, "c", "m", there)).toEqual({ ...there, seen: { t3: "9" } });
  });
});

describe("saveView", () => {
  test("a storage that refuses the write (full or denied) says why, and saving does not throw", () => {
    const full: Pick<Storage, "setItem"> = {
      setItem: () => {
        throw new DOMException("the quota has been exceeded", "QuotaExceededError");
      },
    };
    expect(saveView("c", { ...NO_VIEW, active: "a" }, full)).toBe("the quota has been exceeded");
  });
});

test("a space's key gives back its id in the document, on this core and on a machine (#3197)", () => {
  expect(spaceIdOfKey(spaceKey(null, "spc-web"))).toBe("spc-web");
  expect(spaceIdOfKey(spaceKey("machine:build-box", "spc-web"))).toBe("spc-web");
});
