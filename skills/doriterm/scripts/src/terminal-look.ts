// Looking at a terminal the way the app does before anything is typed into it: the terminal row and its live screen
// (with history when a dialog was cut short), the prompt on it (the app's own readers), whether a person is asked
// there, and which option an exact label names with the keys that pick it.
import { DoritermError, hasCode } from "./errors.ts";
import { compact, rawOf, text, type Raw } from "./json.ts";
import { hcAddress, type Rpc } from "./rpc.ts";
import { parseTerminal, type Terminal } from "./terminals.ts";
import {
  cutShort,
  personAsked,
  readScreenPrompt,
  replyFits,
  replyKeys,
  signInShown,
  type PromptOption,
  type PromptReply,
  type ScreenPrompt,
} from "./vendor/person-asked/index.ts";

/** How many lines above the screen a dialog that runs past its top is looked for. */
export const DIALOG_HISTORY_LINES = 500;

/** What a look at a terminal found: its row, its screen, the prompt on it and whether a person is asked there. */
export type TerminalLook = {
  readonly raw: Raw;
  readonly terminal: Terminal;
  readonly app: string;
  readonly screen: string;
  readonly prompt: ScreenPrompt | undefined;
  readonly asked: boolean;
  readonly signIn: boolean;
};

export type Chosen = {
  readonly option: PromptOption;
  readonly keys: readonly string[];
  readonly reply: PromptReply;
};

const unread = (address: string, error: unknown): unknown =>
  hasCode(error, "not_found")
    ? error
    : new DoritermError(
        "screen_unread",
        `${address} could not be looked at first (${error instanceof Error ? error.message : String(error)}); nothing was typed`,
        "call it again: nothing is typed into a terminal that cannot be looked at",
      );

/** The terminal row and its live screen, the dialog read whole when Claude Code cut its top for want of rows. */
export const lookAtTerminal = async (
  rpc: Rpc,
  address: string,
  signal?: AbortSignal,
): Promise<TerminalLook> => {
  const at = hcAddress(address);
  const get = async (): Promise<Raw> => rawOf(await rpc("terminal.get", { terminal: at }, signal));
  const read = async (lines: number): Promise<string> => {
    const reply = rawOf(await rpc("terminal.read", compact({ terminal: at, lines }), signal));
    const shown = text(reply, "text");
    if (shown === undefined)
      throw new DoritermError(
        "screen_unread",
        `${address} could not be looked at first (the core gave no screen); nothing was typed`,
        "call it again: nothing is typed into a terminal that cannot be looked at",
      );
    return shown;
  };
  try {
    let raw = await get();
    let screen = await read(0);
    const appOf = (value: Raw) => text(rawOf(value["status"]), "app") ?? "";
    const waits = (value: Raw) =>
      text(value, "state") === "live" &&
      text(rawOf(value["status"]), "state") === "blocked" &&
      ["permission", "question"].includes(text(rawOf(value["status"]), "kind") ?? "");
    if (waits(raw) && cutShort(appOf(raw), screen)) {
      [raw, screen] = await Promise.all([get(), read(DIALOG_HISTORY_LINES)]);
    }
    const says = raw["status"];
    const status = typeof says === "object" && says !== null ? says : null;
    const app = appOf(raw);
    return {
      raw,
      terminal: parseTerminal(raw),
      app,
      screen,
      prompt: readScreenPrompt(app, screen),
      asked: personAsked({ status: status as never }, screen),
      signIn: signInShown(screen),
    };
  } catch (error) {
    throw unread(address, error);
  }
};

export const sameKeys = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((each, at) => each === b[at]);

/** The option an exact label names on this screen and the keys that pick it; a typed row is not chosen by a label. */
export const chooseOption = (prompt: ScreenPrompt, label: string): Chosen | undefined => {
  const wanted = label.trim();
  const option = prompt.options.find((each) => each.label === wanted && !each.typed);
  if (option === undefined) return undefined;
  const reply: PromptReply = { kind: "option", option: option.id };
  if (!replyFits(prompt, reply)) return undefined;
  const keys = replyKeys(prompt, reply);
  return keys === undefined ? undefined : { option, keys, reply };
};

/** The typed row an exact label names (Claude Code's "Type something else", Codex's own row) and the keys that open it. */
export const chooseTyped = (prompt: ScreenPrompt, label: string, text: string): Chosen | undefined => {
  const wanted = label.trim();
  const option = prompt.options.find((each) => each.label === wanted && each.typed);
  if (option === undefined) return undefined;
  const reply: PromptReply = { kind: "text", option: option.id, text };
  if (!replyFits(prompt, reply)) return undefined;
  const keys = replyKeys(prompt, reply);
  return keys === undefined ? undefined : { option, keys, reply };
};

export type Picked = {
  readonly chosen: Chosen;
  readonly textToSend: string | undefined;
};

/** The choice an exact label makes on this prompt: its option keys, or its typed row that takes the text. */
export const pickOption = (
  address: string,
  prompt: ScreenPrompt,
  label: string,
  request: { readonly text?: string; readonly send?: boolean },
): Picked => {
  const wanted = label.trim();
  const givenText = (request.text ?? "").trim();
  const typed = request.send === true && givenText !== "" ? chooseTyped(prompt, wanted, givenText) : undefined;
  if (typed !== undefined) return { chosen: typed, textToSend: givenText };
  const chosen = chooseOption(prompt, wanted);
  if (chosen === undefined) {
    const typedRow = prompt.options.some((each) => each.typed && each.label === wanted);
    if (typedRow)
      throw new DoritermError(
        "option_missing",
        `option "${wanted}" on ${address} takes typed text, not a key; nothing was pressed`,
        `answer it with text: term.send("<text>", { accept: "${wanted}" }) or dt.agents.answer(${JSON.stringify(address)}, "<text>")`,
      );
    throw new DoritermError(
      "option_missing",
      `the prompt on ${address} has no option "${wanted}"; nothing was pressed`,
      "read its screen and pass an option label exactly as drawn",
    );
  }
  if (givenText !== "")
    throw new DoritermError(
      "usage",
      `option "${wanted}" on ${address} is picked by its keys, not by text; nothing was pressed`,
      `send no text with it, or call term.accept("${wanted}")`,
    );
  return { chosen, textToSend: undefined };
};
