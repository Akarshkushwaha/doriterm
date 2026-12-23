import { afterEach, beforeEach, expect, test } from "bun:test";
import { Dictation } from "./dictation.ts";
import { Fake } from "./dictation-rig.ts";
import type { voiceStore } from "./voice-store.ts";
import { parseVoiceSettings, VOICE_KEY } from "./voice-settings.ts";

let tabs = 0;
/** One more tab of the same browser: its own copy of the page's module, over the shared localStorage. */
const openTab = async (): Promise<typeof voiceStore> =>
  (await import(`./voice-store.ts?tab=${(tabs += 1)}`)).voiceStore;
const saved = () => parseVoiceSettings(localStorage.getItem(VOICE_KEY));

const had = { window: Reflect.get(globalThis, "window"), localStorage: Reflect.get(globalThis, "localStorage") };

beforeEach(() => {
  const items = new Map([[VOICE_KEY, JSON.stringify({ engine: "service", language: "ko-KR" })]]);
  Reflect.set(globalThis, "window", new EventTarget());
  Reflect.set(globalThis, "localStorage", {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  });
});
afterEach(() => {
  for (const [name, value] of Object.entries(had)) {
    if (value === undefined) Reflect.deleteProperty(globalThis, name);
    else Reflect.set(globalThis, name, value);
  }
});

test("on-device only, chosen in one tab, outlives a language another tab picks", async () => {
  const [first, second] = [await openTab(), await openTab()];
  first.update({ engine: "device" });
  second.update({ languages: ["en-US"] });
  expect(saved()).toEqual({ engine: "device", languages: ["en-US"] });
  expect(second.value.engine).toBe("device");
});

test("a dictation under way keeps the engine it started with; the next one uses what another tab chose", async () => {
  const [first, second] = [await openTab(), await openTab()];
  const made: Fake[] = [];
  class Recognizer extends Fake {
    static readonly available = async () => "available" as const;
    constructor() {
      super();
      made.push(this);
    }
  }
  const dictation = new Dictation({
    support: { kind: "ok", recognizer: Recognizer },
    language: () => "ko-KR",
    engine: () => second.value.engine,
    remember: () => undefined,
  });
  await dictation.start();
  first.update({ engine: "device" });
  window.dispatchEvent(Object.assign(new Event("storage"), { key: VOICE_KEY }));
  expect(second.value.engine).toBe("device");
  expect(dictation.state.kind).toBe("listening");
  expect(made.map((each) => [each.processLocally, each.aborted])).toEqual([[false, false]]);
  dictation.close();
  await dictation.start();
  expect(made.map((each) => each.processLocally)).toEqual([false, true]);
});
