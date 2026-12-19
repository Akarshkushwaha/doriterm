import type { Locator, Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { pagePlatform } from "./platform-keys.ts";
import { endOwnTerminals } from "./own-terminals.ts";
import { disableCopyTrim, enableCopyOnSelection, openTerminalSettings } from "./terminal-settings.ts";

endOwnTerminals();
test.use({ serviceWorkers: "block" });

const BEFORE = "clipboard-before-selection";
const SELECTED = "copy-42-selected ";
const ROW = `${SELECTED}end`;
/** The selection as Copy leaves it with clipboard-trim-trailing-spaces on (the default): no space after the last glyph. */
const TRIMMED = "copy-42-selected";
const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

test.beforeEach(async ({ page }) => {
  // As in the clipboard-refusal specs, replace only the browser clipboard API. Each page owns its clipboard.
  await page.addInitScript((initial) => {
    let text = initial;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: async () => text,
        writeText: async (next: string) => {
          text = next;
        },
      },
    });
  }, BEFORE);
});

async function terminalWithText(page: Page): Promise<Locator> {
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type("echo copy-$((6*7))-selected end");
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText(new RegExp(`${ROW}[\\s\\S]*\\$`), { timeout: 15_000 });
  return terminal;
}

async function textBounds(terminal: Locator) {
  return terminal.evaluate(
    (root, { row, selected }) => {
      const line = [...root.querySelectorAll(".term-row")].find((candidate) => candidate.textContent?.includes(row));
      if (line === undefined) throw new Error("the output line is not in the live terminal grid");
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const at = node.textContent?.indexOf(selected) ?? -1;
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + selected.length);
        const box = range.getBoundingClientRect();
        return { left: box.left + 1, right: box.right - 1, y: box.top + box.height / 2 };
      }
      throw new Error("the output line has no selectable text");
    },
    { row: ROW, selected: SELECTED },
  );
}

async function startSelection(page: Page, terminal: Locator): Promise<void> {
  const box = await textBounds(terminal);
  await page.mouse.move(box.left, box.y);
  await page.mouse.down();
  await page.mouse.move(box.right, box.y, { steps: 8 });
  await expect.poll(() => page.evaluate(() => getSelection()?.toString() ?? "")).toBe(SELECTED);
}

test("Terminal settings shows Copy on selection's plain label and its Ghostty key", async ({ page }) => {
  await page.goto("/");
  await openTerminalSettings(page);
  const row = page.locator("[data-setting-row]").filter({ hasText: "Copy on selection" });
  await expect(row).toContainText("Copy on selection");
  await expect(row).toContainText("copy-on-select");
});

test("Copy on selection is off by default: a drag leaves the seeded clipboard untouched", async ({ page }) => {
  const terminal = await terminalWithText(page);
  await startSelection(page, terminal);
  expect(await clipboard(page)).toBe(BEFORE);
  await page.mouse.up();
  expect(await clipboard(page)).toBe(BEFORE);
});

test("Copy on selection persists in Terminal settings and copies the mouseup selection trimmed as Copy does", async ({
  page,
}) => {
  await terminalWithText(page);
  await enableCopyOnSelection(page);
  await page.getByRole("link", { name: "Settings" }).click();
  await page.reload();
  await page.getByRole("button", { name: "Terminal", exact: true }).click();
  await expect(page.getByRole("switch", { name: "Copy on selection", exact: true })).toBeChecked();
  await page.getByRole("button", { name: "Close settings" }).first().click();
  const terminal = page.locator("[data-terminal]");
  await expect(terminal).toContainText(ROW, { timeout: 15_000 });
  await startSelection(page, terminal);
  expect(await clipboard(page)).toBe(BEFORE);
  await page.mouse.up();
  await expect.poll(() => clipboard(page)).toBe(TRIMMED);
});

test("with trim off, Copy on selection keeps the selection's trailing spaces", async ({ page }) => {
  const terminal = await terminalWithText(page);
  await enableCopyOnSelection(page);
  await disableCopyTrim(page);
  await startSelection(page, terminal);
  expect(await clipboard(page)).toBe(BEFORE);
  await page.mouse.up();
  await expect.poll(() => clipboard(page)).toBe(SELECTED);
});

test("with Copy on selection on, a plain click leaves the seeded clipboard untouched", async ({ page }) => {
  const terminal = await terminalWithText(page);
  await enableCopyOnSelection(page);
  const box = await textBounds(terminal);
  await page.mouse.click(box.left, box.y);
  expect(await clipboard(page)).toBe(BEFORE);
});

test("with Copy on selection on, clearing the selection before mouseup writes nothing", async ({ page }) => {
  const terminal = await terminalWithText(page);
  await enableCopyOnSelection(page);
  await startSelection(page, terminal);
  expect(await clipboard(page)).toBe(BEFORE);
  await page.evaluate(() => getSelection()?.removeAllRanges());
  await page.mouse.up();
  expect(await clipboard(page)).toBe(BEFORE);
});

test("only primary release finishes a Shift drag, at the release cell even outside the pane", async ({ page }) => {
  const terminal = await terminalWithText(page);
  await enableCopyOnSelection(page);
  const { left, right, y } = await textBounds(terminal);
  await page.keyboard.down("Shift");
  await page.mouse.move(left, y);
  await page.mouse.down();
  await page.mouse.move((left + right) / 2, y);
  const releaseOther = async (button: number) => {
    await terminal.locator(".term-grid").dispatchEvent("mouseup", { button, buttons: 1, clientX: left, clientY: y });
    expect(await clipboard(page)).toBe(BEFORE);
  };
  await releaseOther(1);
  await releaseOther(2);
  // No mousemove at the final coordinate. A release over another surface still belongs to the starting pane.
  await page.locator("body").dispatchEvent("mouseup", { button: 0, clientX: right, clientY: y });
  expect(await clipboard(page)).toBe(TRIMMED);
  await page.mouse.up();
  await page.keyboard.up("Shift");
});

test("keyboard copy after drag and a plain-text code drop use the same terminal", async ({ page }) => {
  const terminal = await terminalWithText(page);
  await startSelection(page, terminal);
  await page.mouse.up();
  await page.keyboard.press((await pagePlatform(page)) === "mac" ? "Meta+c" : "Control+Insert");
  expect(await clipboard(page)).toBe(TRIMMED);
  const dropped = await terminal.locator(".term-grid").evaluate((grid) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.setData("text/plain", "echo 한글-$((7*7))");
    return ["dragover", "drop"].map(
      (type) => !grid.dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true })),
    );
  });
  expect(dropped).toEqual([true, true]);
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("한글-49");
});

test("a trailing newline in dropped code asks before running", async ({ page }) => {
  const terminal = await terminalWithText(page);
  await terminal.locator(".term-grid").evaluate((grid) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.setData("text/plain", "echo dropped-$((3+5))\n");
    grid.dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true }));
  });
  const dialog = page.getByRole("dialog", { name: "Paste 2 lines?" });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(terminal.getByRole("textbox")).toBeFocused();
  await page.keyboard.type("echo ready-$((6+3))");
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("ready-9");
  await expect(terminal).not.toContainText("dropped-8");
});

test("a Kitty TUI receives Super+C when the terminal has no selection", async ({ page }) => {
  const terminal = await terminalWithText(page);
  await page.keyboard.type(
    "stty raw -echo; printf '\\033[>1uKITTY%s\\r\\n' -ON; dd bs=1 count=7 2>/dev/null | od -An -tx1; printf '\\033[<u'; stty sane",
  );
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("KITTY-ON");
  await page.keyboard.press("Meta+c");
  await expect(terminal).toContainText("1b 5b 39 39 3b 39 75");
  expect(await clipboard(page)).toBe(BEFORE);
});

test("a bracketed code drop is one paste, with no extra Enter", async ({ page }) => {
  const terminal = await terminalWithText(page);
  await page.keyboard.type(
    "stty raw -echo; printf '\\033[?2004hPASTE%s\\r\\n' -ON; dd bs=1 count=15 2>/dev/null | od -An -tx1; printf '\\033[?2004l'; stty sane",
  );
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("PASTE-ON");
  await terminal.locator(".term-grid").evaluate((grid) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.setData("text/plain", "a\nb");
    grid.dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true }));
  });
  await expect(terminal).toContainText("1b 5b 32 30 30 7e 61 0a 62 1b 5b 32 30 31 7e");
});
