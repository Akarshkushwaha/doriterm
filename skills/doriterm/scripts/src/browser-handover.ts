// An agent gives its browser pane to the person, for a sign-in or a last press that pays or publishes, and is told when
// it is the agent's again. The hold says so (pane-hold.ts):
//   with the person   { kind: "human", handover: { id, by, reason, at, cut? } }
//   given back        { kind: "agent", terminal: <by>, handover: { ..., returned } }
// A hold of kind "human" carries no grant, so the app closes every agent's connection to the page. The app writes `cut`
// once they are closed, and only then asks the person; `returned` is written when the person presses Give back. A hold
// given back carries no key: the agent connects again, with a new secret, before it sees the page.
import { checkOptions } from "./dialect/refusals.ts";
import { DoritermError, fail } from "./errors.ts";
import { count, isRaw, rawOf, text, type Raw } from "./json.ts";
import {
  addressOf,
  checkBrowserPane,
  editHold,
  holdOf,
  isBrowserPane,
  partsOf,
  signerOf,
  watchPane,
  type PaneDeps,
  type PaneParts,
} from "./pane-hold.ts";
import type { Rpc } from "./rpc.ts";
import { readUiDoc } from "./ui-doc.ts";

const CUT_MS = 10_000;
const WAIT_SECONDS = 180;
const REASON_LENGTH = 200;
// The person acts on this line: nothing in it may break it, hide in it or turn it around.
const UNFIT = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

type Handover = {
  readonly id: string;
  readonly by: string;
  readonly reason: string;
  readonly cut: boolean;
  readonly returned: boolean;
};

const handoverOf = (hold: Raw | undefined): Handover | undefined => {
  const raw = hold?.["handover"];
  if (!isRaw(raw)) return undefined;
  const [id, by] = [text(raw, "id"), text(raw, "by")];
  if (id === undefined || by === undefined) return undefined;
  return {
    id,
    by,
    reason: text(raw, "reason") ?? "",
    cut: raw["cut"] !== undefined,
    returned: count(raw, "returned") !== undefined,
  };
};

/** Refuses while the person has the page: no agent acts on it, reads it or takes it. */
export const refuseWithPerson = (address: string, hold: Raw | undefined): void => {
  const handover = handoverOf(hold);
  if (handover === undefined || handover.returned) return;
  throw new DoritermError(
    "with_person",
    `${address} is with the person: ${handover.reason}`,
    "dt.browser.waitForReturn(pane) says when they give it back; nothing was done",
    "wrong_state",
  );
};

/** The same refusal for a call that names a pane by its id alone. */
export const checkNotWithPerson = async (rpc: Rpc, on: string, pane: string): Promise<void> => {
  const holds = Object.entries(rawOf((await readUiDoc(rpc, on)).value["holds"]));
  for (const [key, hold] of holds) {
    if (key.endsWith(`/${pane}`) && isRaw(hold)) refuseWithPerson(pane, hold);
  }
};

const checkReason = (reason: string): string => {
  const said = reason.trim();
  if (said !== "" && said.length <= REASON_LENGTH && !UNFIT.test(said)) return said;
  throw new DoritermError(
    "usage",
    "the reason must be one line the person can act on",
    `say in 1 to ${REASON_LENGTH} characters what they should do, such as "Sign in to the registry"`,
  );
};

export type HandedOver = {
  readonly pane: string;
  /** Names this hand-over; keep it, and wait on it again after a restart. */
  readonly handover: string;
  readonly next: string;
};

export type Return = {
  readonly pane: string;
  /**
   * `returned`: the page is the agent's again. `closed`: the person closed the pane. `ended`: this
   * hand-over is over and something else came after it. `with_person`: the time ran out first.
   */
  readonly outcome: "returned" | "closed" | "ended" | "with_person";
  readonly next: string;
};

const NEXT: Readonly<Record<Return["outcome"], string>> = {
  returned: "dt.browser.connect(pane) drives it again; read the page anew, the person changed it",
  closed: "the page is gone: ask the person before you open it again",
  ended:
    "it was given back and used since, or its hold was removed: dt.panels.holds() says who has the pane",
  with_person:
    "the person still has the page: call waitForReturn again, nothing is lost in between",
};

/** `disconnect` ends this client's own connections to a pane. */
export const handoverApi = (deps: PaneDeps, disconnect: (parts: PaneParts) => void) => {
  const me = signerOf(deps);
  const give = async (parts: PaneParts, reason: string): Promise<string> => {
    let id = "";
    await editHold(deps.rpc, parts, (hold) => {
      const now = handoverOf(hold);
      // Asked again after a lost answer or a restart: the person is asked once.
      if (now !== undefined && !now.returned && now.by === me && now.reason === reason) {
        id = now.id;
        return null;
      }
      refuseWithPerson(addressOf(parts), hold);
      if (hold?.["kind"] === "agent" && hold["terminal"] !== me) {
        throw new DoritermError(
          "held",
          `${addressOf(parts)} is driven by ${String(hold["terminal"])}`,
          "only the agent that drives a page hands it over",
          "wrong_state",
        );
      }
      id = crypto.randomUUID();
      return { kind: "human", handover: { id, by: me, reason, at: Date.now() } };
    });
    return id;
  };
  return {
    /**
     * Gives the page to the person with a one-line reason; from then on no agent reads it or acts on it. Resolves once
     * a desktop app closed every connection and shows the reason; when none does, the page is not handed over.
     */
    handOver: async (
      pane: string,
      reason: string,
      options: { readonly answerMs?: number } = {},
    ): Promise<HandedOver> => {
      checkOptions(fail, "browser.handOver", options, ["answerMs"]);
      const said = checkReason(reason);
      const parts = partsOf(pane);
      await checkBrowserPane(deps.rpc, parts);
      const id = await give(parts, said);
      disconnect(parts);
      const shown = await watchPane(deps, parts, {
        ms: options.answerMs ?? CUT_MS,
        at: async () => {
          const now = handoverOf(await holdOf(deps.rpc, parts));
          return now?.id !== id || now.cut || now.returned ? true : undefined;
        },
      });
      // Without a window that has Give back nobody could end it. An app that answers at the last moment wins.
      const undone =
        shown !== true &&
        (await editHold(deps.rpc, parts, (hold) => {
          const now = handoverOf(hold);
          return now?.id === id && !now.cut && !now.returned ? undefined : null;
        }));
      if (undone) {
        throw new DoritermError(
          "not_shown",
          `no Doriterm desktop app showed the hand-over of ${addressOf(parts)}; the person was not asked`,
          "show the pane's tab in an up-to-date desktop app and hand over again, or tell the person yourself and stay off the page until they say they are done: nothing keeps agents from it",
          "unreachable",
        );
      }
      return {
        pane: addressOf(parts),
        handover: id,
        next: "dt.browser.waitForReturn(pane, { handover }) says when the person gives it back",
      };
    },
    /** Waits until the person gives the page back; a wait that was cut off can be made again. */
    waitForReturn: async (
      pane: string,
      options: { readonly handover?: string; readonly timeoutSeconds?: number } = {},
    ): Promise<Return> => {
      checkOptions(fail, "browser.waitForReturn", options, ["handover", "timeoutSeconds"]);
      const parts = partsOf(pane);
      let wanted = options.handover;
      const outcome = await watchPane<Return["outcome"]>(deps, parts, {
        ms: (options.timeoutSeconds ?? WAIT_SECONDS) * 1000,
        at: async () => {
          const now = handoverOf(await holdOf(deps.rpc, parts));
          wanted ??= now?.id;
          if (now === undefined || now.id !== wanted) return "ended";
          if (now.returned) return "returned";
          return (await isBrowserPane(deps.rpc, parts)) ? undefined : "closed";
        },
      });
      // The hold of a pane that is gone would stay in the document for good.
      if (outcome === "closed") {
        await editHold(deps.rpc, parts, (hold) =>
          handoverOf(hold)?.id === wanted ? undefined : null,
        );
      }
      const said = outcome ?? "with_person";
      return { pane: addressOf(parts), outcome: said, next: NEXT[said] };
    },
  };
};
