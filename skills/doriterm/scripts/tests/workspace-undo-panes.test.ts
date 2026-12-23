import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { list, rawOf, type Raw } from "../src/json.ts";
import { terminalsIn } from "../src/doc.ts";
import { workspaceApi } from "../src/workspace.ts";
import { depsFor, fakeCore, space, tab, type FakeCore } from "./support/fake-core.ts";
import { scratchDir } from "./support/scratch.ts";

const NO_CONFIG = join(scratchDir(), "absent.json");

const pair = (id: string, terminals: readonly string[]): Raw => ({
  id,
  name: id,
  root: {
    id,
    type: "row",
    children: terminals.map((terminal) => ({
      id: `p-${terminal}`,
      type: "block",
      content: { terminal },
    })),
  },
});

const window = () =>
  fakeCore({
    spaces: [
      space("sp-home", "Home", [
        pair("tb-a", ["t1", "t3"]),
        tab("tb-b", "b", "t2"),
        tab("tb-q", "q", "t5"),
      ]),
    ],
    terminals: [
      { address: "t1", name: "a" },
      { address: "t2", name: "b" },
      { address: "t3", name: "c" },
      { address: "t5", name: "opened-5f" },
    ],
  });

const tabsOf = (core: FakeCore): readonly Raw[] =>
  list(core.value(), "spaces").flatMap((each) => list(rawOf(each), "tabs").map(rawOf));

const shown = (core: FakeCore) =>
  Object.fromEntries(tabsOf(core).map((each) => [each["id"], terminalsIn(each["root"])]));

/** What dragging a tab's divider in the app does: the same panes, another tree. */
const dragDivider = (core: FakeCore, id: string): void =>
  core.edit((value) => ({
    ...value,
    spaces: list(value, "spaces").map((each) => ({
      ...rawOf(each),
      tabs: list(rawOf(each), "tabs").map((entry) => {
        const one = rawOf(entry);
        return one["id"] === id
          ? { ...one, root: { ...rawOf(one["root"]), size: { weight: 0.3 } } }
          : one;
      }),
    })),
  }));

describe("undoing a pane change that wrote two tabs", () => {
  test.each([
    ["movePane", "tb-a"],
    ["movePane", "tb-b"],
    ["swapPanes", "tb-a"],
    ["swapPanes", "tb-b"],
  ] as const)("%s with %s changed since is left out whole and listed", async (call, changed) => {
    const core = window();
    const workspace = workspaceApi(depsFor(core), NO_CONFIG);
    await workspace[call]("t1", "t2");
    dragDivider(core, changed);
    const before = core.value();

    const change = await workspace.undo();

    expect(core.value()).toEqual(before);
    expect(change).toMatchObject({ written: false, ops: [] });
    expect(change.skipped).toEqual([expect.stringContaining(changed)]);
  });

  test("a move of the person's pane on their words is undone and redone whole", async () => {
    const core = window();
    const workspace = workspaceApi(depsFor(core), NO_CONFIG);
    const before = core.value();
    await workspace.movePane("t5", "t2", { asked: "put my shell beside b" });
    const moved = core.value();

    await workspace.undo();
    const undone = core.value();
    await workspace.redo();

    expect(undone).toEqual(before);
    expect(core.value()).toEqual(moved);
  });

  test("a terminal that became the person's since keeps both tabs of the move as they are", async () => {
    const core = window();
    const workspace = workspaceApi(depsFor(core), NO_CONFIG);
    await workspace.movePane("t1", "t2");
    const moved = shown(core);
    core.claim("t2");

    const change = await workspace.undo();

    expect(shown(core)).toEqual(moved);
    expect(change.notes).toEqual([
      expect.stringContaining("t2"),
      expect.stringContaining("passed over"),
    ]);
  });
});
