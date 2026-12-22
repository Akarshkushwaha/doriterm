/**
 * Where the composer's cursor landed between two polls of `ctx.ui.getEditorText()`. omo's extension API gives only the
 * resulting text, never a cursor offset (issue #4657), so this estimates the edit boundary from the common prefix and
 * suffix of the previous and next text: the cursor sits right after whatever changed (an insertion's end, or a
 * deletion's point), which is where typing, backspacing and a committed IME syllable actually land. A caller that
 * cannot tell the two strings apart (no edit happened) gets `next.length`, matching the prior always-at-end behavior.
 */
export function editCursor(previous: string, next: string): number {
  if (previous === next) return next.length;
  const prefix = commonPrefixLength(previous, next);
  const suffixBound = Math.min(previous.length - prefix, next.length - prefix);
  const suffix = commonSuffixLength(previous, next, suffixBound);
  return next.length - suffix;
}

function commonPrefixLength(a: string, b: string): number {
  const max = Math.min(a.length, b.length);
  let length = 0;
  while (length < max && a[length] === b[length]) length += 1;
  return length;
}

function commonSuffixLength(a: string, b: string, bound: number): number {
  let length = 0;
  while (length < bound && a[a.length - 1 - length] === b[b.length - 1 - length]) length += 1;
  return length;
}
