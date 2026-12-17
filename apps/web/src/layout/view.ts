import { isJsonObject } from "@doriface/protocol";
import { browserStorage, guardedLocalStorage } from "../storage/guarded.ts";

/** A terminal's address to the moment of a finish this screen has shown: herdr-app's seen attention (`view.json`). */
export type Seen = Readonly<Record<string, string>>;

/**
 * What this screen looks at, kept out of the shared document as herdr-app keeps its `view.json` (`src/mirror.rs`
 * `View`): the selected tab, the tab each space last showed (`spaces`, keyed by `spaceKey`) so picking a space brings its
 * tab back, per tab the focused and zoomed pane, and the finishes it has already looked at (`seen`, #611). Tabs are keyed
 * by tab key (`tabKey`), per core. The tabs' order is the documents' own, so every device shows it the same.
 */
export interface View {
  readonly active: string | null;
  readonly focused: Readonly<Record<string, string>>;
  readonly zoomed: Readonly<Record<string, string>>;
  readonly spaces: Readonly<Record<string, string>>;
  readonly seen: Seen;
}

export const NO_VIEW: View = { active: null, focused: {}, zoomed: {}, spaces: {}, seen: {} };

const storageKey = (core: string): string => `doriface.view.${core}`;

function strings(value: unknown): Record<string, string> {
  if (!isJsonObject(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  );
}

export function loadView(core: string, storage: Pick<Storage, "getItem"> = guardedLocalStorage()): View {
  let parsed: unknown;
  try {
    parsed = JSON.parse(storage.getItem(storageKey(core)) ?? "null");
  } catch {
    return NO_VIEW;
  }
  if (!isJsonObject(parsed)) return NO_VIEW;
  const active = parsed["active"];
  return {
    active: typeof active === "string" ? active : null,
    focused: strings(parsed["focused"]),
    zoomed: strings(parsed["zoomed"]),
    spaces: strings(parsed["spaces"]),
    seen: strings(parsed["seen"]),
  };
}

/**
 * Saves this screen's view; null once it is saved, else why the storage refused it (full or denied). A refusal never
 * throws: the view lives on in memory, and only the next reload loses the selection and focus.
 */
export function saveView(
  core: string,
  view: View,
  storage: Pick<Storage, "setItem"> = browserStorage("localStorage"),
): string | null {
  try {
    storage.setItem(storageKey(core), JSON.stringify(view));
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** A tab's key: its id in the document, behind its machine's permanent id when it is not this core's. */
export const tabKey = (machineId: string | null, tabId: string): string =>
  machineId === null ? tabId : `${machineId}/${tabId}`;

/** A space's key: its id in the document, behind its machine's permanent id when it is not this core's, as tabKey. */
export const spaceKey = (machineId: string | null, spaceId: string): string => `space:${tabKey(machineId, spaceId)}`;

/** A tab key made through core `from` as the page keys it through core `to`: bare for that core's own tabs (#2588). */
export function reroutedTabKey(key: string, from: string, to: string): string {
  if (from === to) return key;
  const slash = key.indexOf("/");
  if (slash === -1) return `${from}/${key}`;
  return key.slice(0, slash) === to ? key.slice(slash + 1) : key;
}

const SPACE = "space:";

/** A space key made through core `from` as the page keys it through core `to`, as reroutedTabKey. */
export const reroutedSpaceKey = (key: string, from: string, to: string): string =>
  key.startsWith(SPACE) ? SPACE + reroutedTabKey(key.slice(SPACE.length), from, to) : key;

/**
 * This screen's view, kept while the page went through core `from`, as it reads through core `to` (#2588): the selected
 * tab, its panes and each space's tab follow the move, over what `there` (the view kept for `to`) had. Seen marks are
 * kept by terminal address, which names machines as the core the page goes through names them, so `from`'s would name
 * other terminals here: `there`'s own marks are read instead.
 */
export function reroutedView(view: View, from: string, to: string, there: View): View {
  const tab = (key: string): string => reroutedTabKey(key, from, to);
  const byTab = (record: Readonly<Record<string, string>>): Record<string, string> =>
    Object.fromEntries(Object.entries(record).map(([key, pane]) => [tab(key), pane]));
  const spaces = Object.entries(view.spaces).map(([key, shown]) => [reroutedSpaceKey(key, from, to), tab(shown)]);
  return {
    active: view.active === null ? there.active : tab(view.active),
    focused: { ...there.focused, ...byTab(view.focused) },
    zoomed: { ...there.zoomed, ...byTab(view.zoomed) },
    spaces: { ...there.spaces, ...Object.fromEntries(spaces) },
    seen: there.seen,
  };
}

/** The space's id in its document, back from its key: what the space's inspector state is filed under. */
export const spaceIdOfKey = (key: string): string => key.slice(key.lastIndexOf("/") + 1).replace(/^space:/, "");

/**
 * The view with the finishes this screen has shown noted (#611); a finish already noted is not written again, so a screen
 * that has already looked at an agent does not change and save its view on every render.
 */
export function rememberSeen(view: View, marks: Seen): View {
  const added = Object.entries(marks).filter(([address, mark]) => view.seen[address] !== mark);
  return added.length === 0 ? view : { ...view, seen: { ...view.seen, ...Object.fromEntries(added) } };
}
