import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { CDPSession, Locator, Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";

// The native omo composer's own cursor and live Hangul (IME) composing display (#4657): client-side features, not
// dependent on the omo extension, so a fake program that opens the composer node is enough to drive them.
test.use({ serviceWorkers: "block" });

const SETTING = "doriface.terminal.native-surfaces";
const HELLO = `printf '\\033_dsp;q;{"q":"hello","v":[1],"app":"omo"}\\033\\\\\\033[c'`;
const WAIT_FOR = `wait_for() { while IFS= read -rsn1 c; do [ "$c" = "$1" ] && return; done; }`;
const frame = (seq: number, ops: string): string => `printf '\\033_dsp;f;{"sf":"s1","s":${seq},"ops":${ops}}\\033\\\\'`;

const COMPOSER_JSON =
  '{"id":"dock/editor","k":"editor","p":{"role":"omo.composer","text":"","cursor":0,"placeholder":"Message omo"},"c":[]}';

/** A program that opens a surface with a dock holding the native composer node, then waits. */
const DRAWS_A_COMPOSER = [
  "stty -echo -icanon min 1",
  WAIT_FOR,
  HELLO,
  `printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"omo","role":"omo.session"}\\033\\\\'`,
  frame(
    1,
    `[["add","main","s1",null,{"id":"main","k":"col","c":[]}],["add","dock","s1",null,{"id":"dock","k":"col","c":[${COMPOSER_JSON}]}]]`,
  ),
  "echo ready",
  "wait_for K",
];

async function start(page: Page, program: readonly string[], name: string): Promise<Locator> {
  await page.addInitScript((key) => localStorage.setItem(key, "on"), SETTING);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const path = test.info().outputPath(`${name}.sh`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${program.join("\n")}\n`);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`bash ${path}`);
  await page.keyboard.press("Enter");
  return terminal;
}

test("composing Hangul in the native composer shows the syllable live, and it clears once committed (#4657)", async ({
  page,
}) => {
  const terminal = await start(page, DRAWS_A_COMPOSER, "composer-ime");
  await expect(terminal).toContainText("ready", { timeout: 20_000 });
  const composer = page.locator('[data-id="dock/editor"]');
  await expect(composer).toBeVisible({ timeout: 20_000 });

  const cdp = (await page.context().newCDPSession(page)) as CDPSession;
  for (const text of ["\u{314E}", "\u{D558}", "\u{D55C}"]) {
    // oxlint-disable-next-line no-await-in-loop -- each jamo changes the preedit the one before it left
    await cdp.send("Input.imeSetComposition", { text, selectionStart: 1, selectionEnd: 1 });
  }
  const composing = composer.locator("[data-dsp-composing]");
  await expect(composing, "the syllable being composed shows live, before it commits").toHaveText("\u{D55C}");

  await cdp.send("Input.insertText", { text: "\u{D55C}" });
  await expect(composing, "the composing indicator clears once the syllable commits").toHaveCount(0);
});
