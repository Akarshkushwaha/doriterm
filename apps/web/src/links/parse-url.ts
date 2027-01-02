/** The URL `text` is, or null. Not URL.parse: Safari before 18 and Chrome before 126 lack it (baseline.ts, #5922). */
export function parseUrl(text: string): URL | null {
  try {
    return new URL(text);
  } catch {
    return null;
  }
}
