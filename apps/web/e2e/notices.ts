// The short notices at the corner of the page. Each goes by itself after a few seconds, so a check that waits for none to
// be there passes once an unwanted one has faded (#5173).
import type { Locator, Page } from "@playwright/test";

const REGION = '[role="region"][aria-label="Notifications"]';

/** Keeps what every notice of the pages opened from now on says, for shownNotices. */
export async function recordNotices(page: Page): Promise<void> {
  await page.addInitScript((notices) => {
    const shown: string[] = [];
    Object.assign(window, { __shownNotices: shown });
    const said = new WeakMap<Element, Set<string>>();
    new MutationObserver(() => {
      for (const notice of document.querySelectorAll(notices)) {
        const texts = said.get(notice) ?? new Set();
        said.set(notice, texts);
        const text = notice.textContent ?? "";
        if (text === "" || texts.has(text)) continue;
        texts.add(text);
        shown.push(text);
      }
    }).observe(document, { childList: true, subtree: true, characterData: true });
  }, `${REGION} [role="dialog"]`);
}

/** What the page's notices have said so far, the ones that have faded too. */
export const shownNotices = (page: Page): Promise<string[]> => page.evaluate<string[]>("window.__shownNotices");

/** The dialogs, sheets and questions on screen. A notice has the role too, and is none of them. */
export const openDialogs = (page: Page): Locator => page.getByRole("dialog").and(page.locator(`:not(${REGION} *)`));
