import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { act, startTransition, use } from "react";
import { createRoot } from "react-dom/client";
import type { DesktopBrowser } from "./browser-bridge.ts";
import { BrowserPane } from "./browser-pane.tsx";

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

function Pending({ wait }: { readonly wait: Promise<void> }) {
  use(wait);
  return null;
}

test("a discarded address never initializes the native view or receives native focus", async () => {
  const first = Promise.withResolvers<string>();
  const focus = new Set<(id: string) => void>();
  const focused: string[] = [];
  const browser: DesktopBrowser = {
    show: async (_id, url) => first.resolve(url),
    hide: async () => undefined,
    close: async () => undefined,
    command: async () => undefined,
    onState: () => () => undefined,
    onFocus: (receive) => {
      focus.add(receive);
      return () => void focus.delete(receive);
    },
  };
  const prior = Object.getOwnPropertyDescriptor(globalThis, "doriface");
  Object.defineProperty(globalThis, "doriface", { value: { browser }, configurable: true });
  const box = spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 640, 480));
  const root = createRoot(document.createElement("div"));
  const pane = (url: string, wait?: Promise<void>) => (
    <>
      <BrowserPane id="p1" url={url} shown via={null} onFocus={() => focused.push(url)} onNavigated={() => undefined} />
      {wait && <Pending wait={wait} />}
    </>
  );
  try {
    await act(async () => root.render(pane("")));
    const pending = Promise.withResolvers<void>();
    await act(async () => startTransition(() => root.render(pane("https://pending.test", pending.promise))));
    for (const notify of focus) notify("p1");
    await act(async () => root.render(pane("https://visible.test")));
    await act(async () => {
      expect(await first.promise).toBe("https://visible.test");
    });
    for (const notify of focus) notify("p1");
    expect(focused).toEqual(["", "https://visible.test"]);
  } finally {
    await act(async () => root.unmount());
    box.mockRestore();
    if (prior) Object.defineProperty(globalThis, "doriface", prior);
    else Reflect.deleteProperty(globalThis, "doriface");
  }
});
