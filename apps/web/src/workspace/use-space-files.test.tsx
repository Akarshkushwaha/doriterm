import { afterAll, beforeAll, expect, test } from "bun:test";
import type { HcConnection } from "@doriface/client";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { filesGroup } from "./palette-files.ts";
import { useSpaceFiles } from "./use-space-files.ts";

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

test("another space never shows the files of the one before, not even in one drawing", async () => {
  const answers: ((done: { code: number; stdout: string }) => void)[] = [];
  const connection = {
    hello: { methods: ["machine.exec"] },
    call: () => new Promise((resolve) => answers.push(resolve)),
  } as unknown as HcConnection;
  const drawn: string[] = [];
  function Files({ dir }: { readonly dir: string }) {
    const root = { space: dir, machine: undefined, dir };
    drawn.push(filesGroup(root, useSpaceFiles(connection, root))[0]?.label ?? "");
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Files dir="/one" />));
  await act(async () => answers[0]?.({ code: 0, stdout: btoa("one.ts\n") }));
  expect(drawn.at(-1)).toBe("one.ts");
  drawn.length = 0;
  await act(async () => root.render(<Files dir="/two" />));
  expect(new Set(drawn)).toEqual(new Set(["Reading the space's files…"]));
  await act(async () => answers[1]?.({ code: 0, stdout: btoa("two.ts\n") }));
  expect(drawn.at(-1)).toBe("two.ts");
  await act(async () => root.unmount());
});
