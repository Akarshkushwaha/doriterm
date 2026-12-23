import { expect, test } from "bun:test";
import type { Raw } from "../src/json.ts";
import { contentOf, specOf } from "../src/pane-kinds.ts";
import { panelsApi } from "../src/panels.ts";
import { panesApi } from "../src/panes-api.ts";
import { depsFor, fakeCore } from "./support/fake-core.ts";

test("a diff the person reads beside their own terminal stays; another file gets a pane elsewhere", async () => {
  const pane = (id: string, content: Raw): Raw => ({ id, type: "block", content });
  const theirs = {
    id: "tb-own",
    name: "own",
    root: {
      id: "s-own",
      type: "row",
      children: [
        pane("p-own", { terminal: "t5" }),
        pane("p-diff", contentOf(specOf({ kind: "diff", folder: "/repo", path: "a.ts" }, "local"))),
      ],
    },
  };
  const core = fakeCore({
    spaces: [{ id: "sp", name: "Home", folder: "", tabs: [theirs] }],
    terminals: [{ address: "t5", name: "opened-aa" }],
  });
  const panes = panesApi(depsFor(core), panelsApi(core.rpc, "t9").focus);
  const shown = async () => (await panes.list()).filter((row) => row.kind === "diff");
  const open = (path: string, given: { readonly asked?: string } = {}) =>
    panes.open({ kind: "diff", folder: "/repo", path, ...given });

  const first = await open("b.ts");
  const second = await open("c.ts");

  expect(second.pane).toBe(first.pane);
  expect((await shown()).map((row) => row.target)).toEqual(["a.ts", "c.ts"]);
  await open("d.ts", { asked: "show me d.ts there" });
  expect((await shown()).map((row) => row.target)).toEqual(["d.ts", "c.ts"]);
});

test.each(["via", "core"])(
  "a page whose pane names another machine in %s is not the page here",
  async (key) => {
    const url = "http://localhost:5173/";
    const through = { mod: "doriterm.browser", props: { url, [key]: "build-box" } };
    const root = { id: "s", type: "row", children: [{ id: "p", type: "block", content: through }] };
    const tab = { id: "tb", name: "page", root };
    const core = fakeCore({ spaces: [{ id: "sp", name: "Home", folder: "", tabs: [tab] }] });
    const panes = panesApi(depsFor(core), panelsApi(core.rpc, "t9").focus);

    const opened = await panes.open({ kind: "browser", url });

    expect(opened).toMatchObject({ written: true });
    expect(await panes.list()).toHaveLength(2);
  },
);
