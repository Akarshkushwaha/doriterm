/** Why an action cannot run now although it will again by itself: its line is down (#5085). */
export interface Waiting {
  /** The reason in one short line, e.g. "build-box is offline". */
  readonly why: string;
  /** Drawn as unavailable. False for the first moment of a drop, so one that is over at once changes nothing on screen. */
  readonly looksOff: boolean;
}

/**
 * What a control that waits carries. It stays pressable and focusable, unlike a disabled one: a finger has no tooltip, so
 * the press is what says why, and a screen reader hears the reason with the control. Its handler starts nothing.
 */
export const waitingProps = (waiting: Waiting | null | undefined) =>
  waiting == null
    ? {}
    : {
        "aria-disabled": true,
        "aria-description": waiting.why,
        ...(waiting.looksOff ? { "data-disabled": "" } : {}),
      };
