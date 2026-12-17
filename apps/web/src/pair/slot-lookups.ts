import { codeCharacters, slotOf, typedSlot } from "./code.ts";
import type { PairingParse } from "./fragment.ts";
import { lookupSlot, offerFromSlot, type SlotAnswer } from "./lookup.ts";

type Lookup = (slot: string, relayUrl: string) => Promise<SlotAnswer>;

/**
 * Whether `text` can still be the start of a link typed by hand: `h`, `ht`, `htt`, `http` and `https` read as code
 * characters, so their slot is not asked for until a further character rules the link out (#1281).
 */
const linkPrefix = (text: string): boolean => {
  const typed = text.trim().toLowerCase();
  return ["http://", "https://"].some((scheme) => scheme.startsWith(typed));
};

interface Asked {
  readonly answer: Promise<SlotAnswer>;
  /** The answer once it has come, `null` while the lookup is in flight. */
  settled: SlotAnswer | null;
  /** Whether a Pair has taken this answer; a refusal is asked again only after a Pair has seen it. */
  offered: boolean;
}

/**
 * Whether Pair asks the relay again instead of taking `asked`'s answer: a lookup still in flight is awaited, and so is a
 * slot the relay refused until a Pair has seen that refusal (#1316); any other failure, such as a network drop while the
 * code was typed, is asked again by the first Pair, since it may have passed (#1795).
 */
const asksAgain = (asked: Asked): boolean => {
  const settled = asked.settled;
  if (settled === null || settled.ok) return false;
  return settled.refused !== true || asked.offered;
};

/**
 * The relay's answer for the slot being typed. A slot is the code's first 3 characters, so its lookup starts as soon as
 * they are typed and runs while the other 5 are (#1271): the relay's first answer for a slot takes most of a second
 * from far away, and Pair then finds it waiting. Typing never spends the relay's budgets faster than Pair alone did:
 * only typing forward asks (an edit inside the slot would ask for shifted slots that belong to other people), each slot
 * is asked once and its answer kept, and nothing in flight is cancelled. Pair takes that answer when it found the host or
 * the relay refused the slot, so a code the relay refused while typing costs one lookup until Pair is pressed again; that
 * second Pair, an explicit retry, asks once more, as a second Pair always did (#1316). Any other failure while typing (the
 * relay unreachable, another status) is asked again by the first Pair, so a network that came back is used (#1795).
 */
export class SlotLookups {
  readonly #relayUrl: string;
  readonly #lookup: Lookup;
  readonly #asked = new Map<string, Asked>();
  #previous = "";

  constructor(relayUrl: string, lookup: Lookup = lookupSlot) {
    this.#relayUrl = relayUrl;
    this.#lookup = lookup;
  }

  /**
   * The code field now reads `text`: typed forward to a complete slot, that slot is looked up unless it already was or
   * the text can still become a link.
   */
  typed(text: string): void {
    const characters = codeCharacters(text);
    const forward = characters.startsWith(this.#previous);
    this.#previous = characters;
    const slot = typedSlot(text);
    if (forward && slot !== null && !linkPrefix(text) && !this.#asked.has(slot)) this.#ask(slot);
  }

  /**
   * The offer for a whole code: its slot's answer, a refusal included, or a new lookup when that answer was a failure
   * that may have passed or a refusal a Pair has already seen.
   */
  async offer(code: string): Promise<PairingParse> {
    const slot = slotOf(code);
    const known = this.#asked.get(slot);
    const asked = known === undefined || asksAgain(known) ? this.#ask(slot) : known;
    asked.offered = true;
    return offerFromSlot(await asked.answer, code, this.#relayUrl);
  }

  #ask(slot: string): Asked {
    const asked: Asked = { answer: this.#lookup(slot, this.#relayUrl), settled: null, offered: false };
    this.#asked.set(slot, asked);
    void asked.answer.then((settled) => {
      asked.settled = settled;
      return settled;
    });
    return asked;
  }
}
