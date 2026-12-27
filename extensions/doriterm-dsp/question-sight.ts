/** What the views tell of themselves. */
export interface Views {
  /** Whether a view that draws the surface answered lately; without one, people see omo's own widget. */
  readonly watched: () => boolean;
  /** Whether a view has ever drawn this card. */
  readonly drawn: (cardId: string) => boolean;
}

/**
 * Keys pressed while a line stands still arrive in one burst, before the view's answers to the frames it missed. So a
 * silent view does not mean that nobody looks: it may still answer for this long after the first key.
 */
const DOUBT_MS = 2_000;

/**
 * What the person who pressed a key looks at: the `card`; omo's own `widget`, when no view draws the card; or, in
 * `doubt`, perhaps the card on a line that stood still.
 */
export function cardSight(views: Views): (cardId: string) => "card" | "doubt" | "widget" {
  /** Since when keys come although no view answers. */
  let silentSince: number | undefined;
  return (cardId) => {
    if (views.watched()) {
      silentSince = undefined;
      return "card";
    }
    silentSince ??= Date.now();
    return views.drawn(cardId) && Date.now() - silentSince < DOUBT_MS ? "doubt" : "widget";
  };
}

/** After Enter answered, the next one is a held or doubled key, not a message: it would send the half-typed draft. */
const REPEAT_MS = 1_000;
/** A held key goes on repeating within this time. */
const HELD_MS = 250;

/** Tells a held or doubled Enter from the next one a person means. */
export function pressOnce(): { readonly given: () => void; readonly repeats: () => boolean } {
  let until = 0;
  return {
    given: () => {
      until = Date.now() + REPEAT_MS;
    },
    repeats: () => {
      const now = Date.now();
      if (now >= until) return false;
      until = Math.max(until, now + HELD_MS);
      return true;
    },
  };
}
