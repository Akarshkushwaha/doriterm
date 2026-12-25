/** Every mark that reads as a quotation mark. */
const QUOTES = /["\u00AB\u00BB\u201C-\u201F\u2033\u2036\u2039\u203A\u301D-\u301F\uFF02]/gu;
/** Marks stacked on one letter beyond the two that any writing needs. */
const STACK = /(\p{M}{2})\p{M}+/gu;

/**
 * A name an assistant or a device chose freely, as our own quoted words may hold it: it cannot end the quotation, and its
 * marks cannot spill over the lines around it. For display only; the host and the device list keep the name as it is.
 */
export const shownName = (name: string): string =>
  name.normalize("NFC").replaceAll(QUOTES, "'").replaceAll(STACK, "$1");
