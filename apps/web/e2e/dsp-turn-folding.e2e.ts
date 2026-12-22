import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { expect, openNewTerminal, test } from "./fixtures.ts";

// A finished turn (a user prompt and the assistant's full reply) folds to one line once it is no longer the live
// turn; the live turn stays fully expanded (2026-12-22 backlog: "끝난 턴 접기").
test.use({ serviceWorkers: "block" });

const SETTING = "doriface.terminal.native-surfaces";
const HELLO = `printf '\\033_dsp;q;{"q":"hello","v":[1],"app":"omo"}\\033\\\\\\033[c'`;
const WAIT_FOR = `wait_for() { while IFS= read -rsn1 c; do [ "$c" = "$1" ] && return; done; }`;
const frame = (seq: number, ops: string): string => `printf '\\033_dsp;f;{"sf":"s1","s":${seq},"ops":${ops}}\\033\\\\'`;

const TURN_1 =
  '{"id":"main/turn1","k":"turn","p":{"collapsed":false},"c":[{"id":"main/turn1/u","k":"col","p":{"chatPart":"prompt"},"c":[{"id":"main/turn1/u/t","k":"text","p":{"text":"What is the weather today"}}]},{"id":"main/turn1/a","k":"col","p":{"chatPart":"reply"},"c":[{"id":"main/turn1/a/t","k":"md","p":{"text":"Sunny and warm"}}]}]}';

const SCRIPT = [
  "stty -echo -icanon min 1",
  WAIT_FOR,
  HELLO,
  `printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"omo","role":"omo.session"}\\033\\\\'`,
  frame(1, `[["add","main","s1",null,{"id":"main","k":"col","c":[${TURN_1}]}]]`),
  "echo ready",
  "wait_for K",
  frame(
    2,
    `[["set","main/turn1",{"collapsed":true}],["add","main/turn2","main",null,{"id":"main/turn2","k":"turn","p":{"collapsed":false},"c":[{"id":"main/turn2/u","k":"col","p":{"chatPart":"prompt"},"c":[{"id":"main/turn2/u/t","k":"text","p":{"text":"And tomorrow"}}]},{"id":"main/turn2/a","k":"col","p":{"chatPart":"reply"},"c":[{"id":"main/turn2/a/t","k":"md","p":{"text":"Rain expected"}}]}]}]]`,
  ),
  "echo nextturn",
  "wait_for Z",
];

test("the previous turn folds to one line when a new turn starts, and the live one stays open", async ({ page }) => {
  await page.addInitScript((key) => localStorage.setItem(key, "on"), SETTING);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const path = test.info().outputPath("turn-folding.sh");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${SCRIPT.join("\n")}\n`);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`bash ${path}`);
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("ready", { timeout: 20_000 });

  const surface = page.locator("[data-dsp-surface]");
  await expect(surface).toContainText("What is the weather today", { timeout: 20_000 });
  await expect(surface).toContainText("Sunny and warm");

  await page.keyboard.press("Shift+K");
  await expect(terminal).toContainText("nextturn", { timeout: 20_000 });

  await expect(surface, "the finished turn's summary line still names it").toContainText("What is the weather today");
  await expect(surface.getByText("Sunny and warm"), "its reply is folded away").toBeHidden();
  await expect(surface, "the new, live turn is fully expanded").toContainText("Rain expected");

  const turn1Summary = surface.locator("summary").first();
  await turn1Summary.click();
  await expect(surface.getByText("Sunny and warm"), "expanding the folded turn reveals its reply again").toBeVisible();

  // The summary row (with its chevron) is the only fold control; it must stay visible while expanded, or there
  // would be nothing left to click to fold the turn back up.
  await expect(turn1Summary, "the toggle row stays visible once expanded").toBeVisible();
  await turn1Summary.click();
  await expect(surface.getByText("Sunny and warm"), "clicking it again folds the reply back away").toBeHidden();
  await expect(surface, "the summary line is back once re-collapsed").toContainText("What is the weather today");
});
