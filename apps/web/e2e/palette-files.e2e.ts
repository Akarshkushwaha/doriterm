// Design screen 6 on today's core (hc 0.1.22, no file.search): the palette lists the space's files itself (the
// contract's interim git ls-files / find, capped) and finds one by name without its folder being opened anywhere.
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";

test("typing part of a file name finds it in the Files group, folder unopened", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.click();
  await page.keyboard.type("mkdir -p src && echo x > src/deploy.ts && echo ma''de\r");
  await expect(terminal).toContainText("made", { timeout: 15_000 });
  await page.keyboard.press("Control+Shift+P");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await page.getByRole("combobox").fill("deploy");
  const files = palette.getByRole("group", { name: "Files" });
  await expect(files.getByRole("option", { name: /src\/deploy\.ts/ })).toBeVisible({ timeout: 15_000 });
});

test("while the space's files are read the palette says so, and a listing that failed says that (#5940)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const socket = await routeHcSocket(page);
  await page.goto("/");
  await openNewTerminal(page);
  const release = socket.hold("machine.exec");
  await page.keyboard.press("Control+Shift+P");
  const files = page.getByRole("dialog", { name: "Command palette" }).getByRole("group", { name: "Files" });
  await expect(files.getByRole("option")).toHaveText(["Reading the space's files…"]);
  await expect(files.getByRole("option")).toHaveAttribute("aria-disabled", "true");
  release(true);
  await expect(files.getByRole("option")).toHaveText([/Find files in this space.*Could not read the folder/]);
});
