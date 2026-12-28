// Accepting a prompt in a terminal an agent opened, by its exact option label (#5574): the screen is read first, the
// option is chosen by the label as drawn (never by position or a default), the keys that pick it come from the app's
// own readers, the same prompt must still be up when they go in, and the call reads back that it closed. A sign-in,
// a password, an account choice and a terminal a person opened without their words (`asked`) stay a person's.
import { DoritermError, hasCode, NEXT_STEP } from "./errors.ts";
import { compact, rawOf, text } from "./json.ts";
import { hcAddress, LOCAL, type Rpc } from "./rpc.ts";
import { openerOf } from "./terminals.ts";
import {
  chooseOption,
  chooseTyped,
  lookAtTerminal,
  pickOption,
  sameKeys,
  type TerminalLook,
} from "./terminal-look.ts";
import { checkApproval, markApproval, replyShown } from "./vendor/person-asked/index.ts";

/** How many times the closed question is read back after the keys went in. */
const READ_BACKS = 20;
/** Waits before each re-read while a typed row opens. */
const ENTRY_WAITS_MS = [50, 100, 200, 400, 800, 1600];

/** Where an agent is told how to accept a prompt, in every refusal it gets. */
export const ACCEPT_HINT =
  'a person answers it in the app or its terminal; in a terminal an agent opened, accept a listed option by its exact label: dt.agents.answer(target, "<label>") or term.accept("<label>")';

export type AcceptOutcome = {
  readonly accepted: true;
  readonly closed: true;
  readonly label: string;
  readonly option: string;
};

export type AcceptOptions = {
  /** The person's own words asking for this answer: the only way into a terminal they opened. */
  readonly asked?: string;
  readonly signal?: AbortSignal;
  readonly pause?: () => Promise<void>;
  readonly readBacks?: number;
  /** The rpc that presses the keys and sends text; the rpc that reads, by default. */
  readonly press?: Rpc;
  /** Keys the caller gave with `accept`: none, or exactly the option's own keys. */
  readonly keys?: readonly string[];
};

export type AcceptRequest = AcceptOptions & {
  /** Text sent into a typed row: only a call that says so (`terminal.send`) takes it. */
  readonly text?: string;
  /** A typed row may be opened and its text sent. */
  readonly send?: boolean;
};

const usage = (message: string, hint: string): DoritermError => new DoritermError("usage", message, hint);

const personSignIn = (address: string, sent: string): DoritermError =>
  new DoritermError(
    "person_only",
    `${address} waits for a sign-in; ${sent}`,
    "a person signs in in the app or its terminal; a sign-in is never accepted by an agent",
  );

/**
 * Reads the terminal, finds the option the label names, checks the same prompt is still up, presses its own keys (or
 * opens its typed row and sends the text), and reads back that the question closed. Nothing is typed on any refusal.
 */
export const acceptOption = async (
  rpc: Rpc,
  address: string,
  label: string,
  options: AcceptRequest = {},
): Promise<{ readonly outcome: AcceptOutcome; readonly reply: unknown }> => {
  const wanted = label.trim();
  if (wanted === "")
    throw usage("an option label is needed", "pass the exact option label as the screen draws it");
  const press = options.press ?? rpc;
  const first = await lookAtTerminal(rpc, address, options.signal);
  if (openerOf(first.terminal) === "person" && options.asked === undefined)
    throw new DoritermError(
      "protected",
      `${address} (${first.terminal.name ?? "unnamed"}) was opened by a person; refusing to accept an option in it`,
      `${NEXT_STEP.protected}; a person answers their own terminal's prompt`,
    );
  if (first.signIn) throw personSignIn(address, "nothing was typed");
  if (first.prompt === undefined) {
    if (first.asked)
      throw new DoritermError(
        "person_only",
        `${address} waits for a person (a prompt this SDK cannot read); nothing was typed`,
        ACCEPT_HINT,
      );
    throw new DoritermError(
      "not_open",
      `${address} shows no prompt to accept; nothing was typed`,
      "read its screen first: dt.agents.waiting() lists what waits",
    );
  }
  const { chosen, textToSend } = pickOption(address, first.prompt, wanted, options);
  if (options.keys !== undefined && options.keys.length > 0 && !sameKeys(options.keys, chosen.keys))
    throw usage(
      `the keys (${options.keys.join(", ")}) do not choose "${wanted}" on ${address}; nothing was pressed`,
      `the option's own keys are (${chosen.keys.join(", ")}); call term.accept("${wanted}") or pass those keys`,
    );
  const mark = markApproval(first.raw as never, first.screen);
  if (mark === undefined)
    throw new DoritermError(
      "not_open",
      `${address} no longer waits; nothing was pressed`,
      "list again with dt.agents.waiting()",
    );
  // Fence: the same prompt, with the same option words, must still be up right before the keys go in.
  const second = await lookAtTerminal(rpc, address, options.signal);
  const again =
    second.prompt === undefined
      ? undefined
      : textToSend !== undefined && options.send === true
        ? chooseTyped(second.prompt, wanted, textToSend)
        : chooseOption(second.prompt, wanted);
  if (
    second.prompt === undefined ||
    checkApproval(mark, second.raw as never, second.screen) !== "pending" ||
    again === undefined ||
    !replyShown(first.prompt, second.prompt, chosen.reply) ||
    !sameKeys(again.keys, chosen.keys)
  )
    throw new DoritermError(
      "not_open",
      `the prompt on ${address} changed before "${wanted}" could be pressed; nothing was pressed`,
      "read its screen and choose again",
    );
  const remote = first.terminal.machine !== LOCAL;
  const reply = await press(
    "terminal.keys",
    compact({
      terminal: hcAddress(address),
      keys: chosen.keys,
      ...(remote ? { accept: wanted } : {}),
    }),
    options.signal,
  );
  const pause = options.pause ?? (() => Bun.sleep(100));
  if (textToSend !== undefined) {
    let open = false;
    for (const ms of ENTRY_WAITS_MS) {
      // oxlint-disable-next-line no-await-in-loop -- the row takes a moment to open
      await (options.pause === undefined ? Bun.sleep(ms) : pause());
      // oxlint-disable-next-line no-await-in-loop -- as above
      const now = await lookAtTerminal(rpc, address, options.signal);
      if (now.prompt?.typing === true && now.prompt.cursor === chosen.option.id) {
        open = true;
        break;
      }
    }
    if (!open)
      throw new DoritermError(
        "not_closed",
        `the row for "${wanted}" did not open; its keys went in, the text was not sent`,
        "read its screen before anything else: never press the keys again blind",
      );
    await press(
      "terminal.send",
      compact({ terminal: hcAddress(address), text: textToSend, force: true }),
      options.signal,
    );
  }
  const reads = options.readBacks ?? READ_BACKS;
  for (let at = 0; at < reads; at += 1) {
    let now: TerminalLook;
    try {
      // oxlint-disable-next-line no-await-in-loop -- the program needs a moment to move on
      now = await lookAtTerminal(rpc, address, options.signal);
    } catch (error) {
      if (hasCode(error, "not_found")) break;
      throw error;
    }
    const blocked =
      text(now.raw, "state") === "live" && text(rawOf(now.raw["status"]), "state") === "blocked";
    const same = now.prompt !== undefined && checkApproval(mark, now.raw as never, now.screen) === "pending";
    if (!blocked || now.prompt === undefined || !same) break;
    if (at === reads - 1)
      throw new DoritermError(
        "not_closed",
        `the keys for "${wanted}" went in on ${address}, but the question still reads open`,
        "read its screen before anything else: never press the keys again blind",
      );
    // oxlint-disable-next-line no-await-in-loop -- as above
    await pause();
  }
  return {
    outcome: { accepted: true, closed: true, label: wanted, option: chosen.option.id },
    reply,
  };
};

/**
 * Answers a terminal row of dt.agents.answer from its live screen: the exact option label is chosen by its keys, free
 * text goes into a typed row, a sign-in is never accepted, and an unreadable prompt stays a person's.
 */
export const answerOnPrompt = async (
  rpc: Rpc,
  address: string,
  words: string,
  options: AcceptOptions = {},
): Promise<string> => {
  const press = options.press ?? rpc;
  const look = await lookAtTerminal(rpc, address, options.signal);
  if (look.signIn) throw personSignIn(address, "nothing was sent");
  if (openerOf(look.terminal) === "person" && options.asked === undefined)
    throw new DoritermError(
      "protected",
      `${address} (${look.terminal.name ?? "unnamed"}) was opened by a person; refusing to answer for them`,
      "answer its question only when the person asked: pass their words in { asked }",
    );
  if (look.prompt === undefined)
    throw look.asked
      ? new DoritermError(
          "person_only",
          `${address} waits for a person (a prompt this SDK cannot read); nothing was sent`,
          ACCEPT_HINT,
        )
      : new DoritermError(
          "not_open",
          `${address} shows no prompt this call can read; nothing was sent`,
          "read its screen: dt.agents.waiting() lists what waits",
        );
  const base: AcceptOptions = {
    press,
    ...(options.asked === undefined ? {} : { asked: options.asked }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
    ...(options.pause === undefined ? {} : { pause: options.pause }),
    ...(options.readBacks === undefined ? {} : { readBacks: options.readBacks }),
  };
  const wanted = words.trim();
  if (look.prompt.options.some((each) => each.label === wanted && !each.typed)) {
    await acceptOption(rpc, address, wanted, base);
    return wanted;
  }
  const typed = look.prompt.options.find((each) => each.typed);
  if (typed !== undefined) {
    await acceptOption(rpc, address, typed.label, { ...base, send: true, text: words });
    return words;
  }
  throw new DoritermError(
    "option_missing",
    `the prompt on ${address} has no option "${wanted}" or typed row; nothing was sent`,
    "read its screen and pass an option label exactly as drawn",
  );
};
