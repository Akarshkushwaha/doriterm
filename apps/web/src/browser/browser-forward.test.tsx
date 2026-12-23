import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, expect, type Mock, spyOn, test } from "bun:test";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { BrowserPane } from "./browser-pane.tsx";

type Answer = { readonly url: string; readonly localPort: number };

let asked: { readonly port: number; readonly reply: PromiseWithResolvers<Answer> }[] = [];
/** The address each native view was made at: the desktop app loads the first one it is given for a pane. */
let made: PromiseWithResolvers<string>;
let shows: string[] = [];
let box: Mock<() => DOMRect>;
let root: Root;
let host: HTMLElement;

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

beforeEach(() => {
  made = Promise.withResolvers();
  box = spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 640, 480));
  asked = [];
  shows = [];
  Reflect.set(globalThis, "doriface", {
    browser: {
      show: async (_id: string, url: string) => {
        shows.push(url);
        made.resolve(url);
      },
      hide: async () => undefined,
      close: async () => undefined,
      command: async () => undefined,
      onState: () => () => undefined,
    },
    forwardLoopback: (_machine: string, port: number) => {
      const reply = Promise.withResolvers<Answer>();
      asked.push({ port, reply });
      return reply.promise;
    },
    closeLoopback: async () => true,
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  box.mockRestore();
  Reflect.deleteProperty(globalThis, "doriface");
});

const paneAt = (url: string) => (
  <BrowserPane id="p1" url={url} shown via="build-box" onNavigated={(next) => root.render(paneAt(next))} />
);
const show = (url: string): Promise<void> => act(async () => root.render(paneAt(url)));
const offer = (): HTMLButtonElement | undefined =>
  [...host.querySelectorAll("button")].find((button) => button.textContent === "Open through mesh");
const press = (): Promise<void> => act(async () => offer()?.click());
const answer = (at: number, localPort: number): Promise<void> =>
  act(async () => asked[at]?.reply.resolve({ url: `http://127.0.0.1:${localPort}`, localPort }));

test("a forwarded page opens at its forward, never at this computer's own localhost", async () => {
  await show("http://localhost:5173/");
  await press();
  await answer(0, 49152);
  await act(async () => expect(await made.promise).toBe("http://127.0.0.1:49152/"));
});

test("an address an older version saved from its forward opens nothing on this computer", async () => {
  // Saved as the pane's address, that port of this computer may belong to another program by now.
  await show("http://127.0.0.1:49152/login");
  expect(offer()).toBeDefined();
  expect(host.querySelector('[data-slot="browser-view"]')).toBeNull();
  await press();
  await answer(0, 50001);
  await act(async () => expect(await made.promise).toBe("http://127.0.0.1:50001/login"));
  expect(shows).toEqual(["http://127.0.0.1:50001/login"]);
});
