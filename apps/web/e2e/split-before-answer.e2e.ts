import { expect, openNewTerminal, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { holdRunAnswer } from "./run-answer.ts";

test.use({ serviceWorkers: "block" });

test("a split shows its pane as soon as its terminal runs, before the computer's disk lets the start be answered (#5906)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const link = await routeHcSocket(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  const tabs = await page.getByRole("tab").count();
  const answer = holdRunAnswer(link);
  const panes = page.locator('[role="tabpanel"]:not([hidden]) [data-terminal]');
  await page.getByRole("button", { name: "Split right" }).click();
  await expect(panes).toHaveCount(2);
  await expect(page.getByRole("tab")).toHaveCount(tabs);
  // Typed while the start is still unanswered: it is the new terminal's.
  await page.keyboard.type("echo typed-$((40+2))");
  await page.keyboard.press("Enter");
  answer();
  await expect(panes.last()).toContainText("typed-42", { timeout: 15_000 });
  await expect(panes.first()).not.toContainText("typed-");
  // The answer places nothing again.
  await expect(panes).toHaveCount(2);
  await expect(page.getByRole("tab")).toHaveCount(tabs);
});
