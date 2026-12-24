import type { Locator, Page } from "@playwright/test";
import { expect, pressNewTab, test } from "./fixtures.ts";
import { pairAndOpenTerminal, type RelayHost, RelayLink, startRelayHost } from "./relay-terminal.ts";
import { PRIVATE_RELAY_SKIP } from "./private-relay.ts";

// A line that goes silent while the browser still reports a network (a laptop leaving its Wi-Fi) is found when a person
// types or asks for a terminal and nothing comes back, not only by the 45 s of missed heartbeats. A slow line is not one.
test.skip(process.env["DORIFACE_RELAY_DIR"] === undefined, PRIVATE_RELAY_SKIP);
test.use({ serviceWorkers: "block" });

test.setTimeout(300_000);

// Each test has a host of its own: on a shared one the next device finds the last test's terminals.
let host: RelayHost | undefined;
test.beforeEach(async () => {
  host = await startRelayHost();
});
test.afterEach(async () => {
  await host?.stop();
  host = undefined;
});

/** Well past the check (2 s of quiet, then at most 1.5 s for the answer at this round trip) and far below 45 s. */
const FOUND_MS = 12_000;

async function open(page: Page): Promise<{ readonly terminal: Locator; readonly link: RelayLink }> {
  if (host === undefined) throw new Error("no relayed host");
  const link = new RelayLink();
  const terminal = await pairAndOpenTerminal(page, host, { phone: false, rttMs: 60, link });
  await terminal.click();
  return { terminal, link };
}
const run = async (page: Page, command: string): Promise<void> => {
  await page.keyboard.type(command);
  await page.keyboard.press("Enter");
};
const times = async (terminal: Locator, text: string): Promise<number> =>
  (await terminal.innerText()).split(text).length - 1;

for (const stall of [false, true])
  test(`typing on a line that ${stall ? "stalls and then delivers everything late" : "went silent"} arrives once, soon, in the same terminal`, async ({
    page,
  }) => {
    const { terminal, link } = await open(page);
    await run(page, "MARK=same-shell");
    const release = link.silence({ stall });
    await run(page, "echo typed-$((20+3))-$MARK");
    await expect(terminal).toContainText("typed-23-same-shell", { timeout: FOUND_MS });
    release();
    await run(page, "echo after-$((40+2))");
    await expect(terminal).toContainText("after-42");
    expect(await times(terminal, "typed-23-same-shell")).toBe(1);
    await expect(page.getByText(/was not sent/)).toHaveCount(0);
  });

test("New tab pressed as the line goes silent opens one tab and reports no failure", async ({ page }) => {
  const { link } = await open(page);
  const tabs = page.getByRole("tablist").first().getByRole("tab");
  const before = await tabs.count();
  link.silence();
  await pressNewTab(page.getByRole("button", { name: "New tab", exact: true }));
  await expect(tabs).toHaveCount(before + 1, { timeout: FOUND_MS });
  await expect(page.locator('[data-focused="true"] [data-terminal]')).toContainText(/[$#]/);
  // The fixture puts its own local connection back on every load: this page's paired one goes in after it.
  const paired = await page.evaluate(() => localStorage.getItem("doriface.connection"));
  await page.addInitScript((saved) => localStorage.setItem("doriface.connection", saved ?? ""), paired);
  await page.reload();
  await expect(tabs).toHaveCount(before + 1, { timeout: 20_000 });
  await expect(page.getByRole("heading", { name: /Could not open/ })).toHaveCount(0);
});

test("a file sent whole over a slow uplink arrives whole, on the same socket, while a person types", async ({
  page,
}) => {
  const { terminal, link } = await open(page);
  const size = 5_000_000;
  const sockets = link.opened();
  link.uplink(2_000_000);
  await terminal.evaluate((element, bytes) => {
    const transfer = new DataTransfer();
    // Not compressible, so what goes over the line is what was dropped.
    const data = new Uint8Array(bytes);
    for (let at = 0; at < bytes; at += 65_536) crypto.getRandomValues(data.subarray(at, at + 65_536));
    transfer.items.add(new File([data], "slow.bin"));
    for (const step of ["dragenter", "dragover", "drop"])
      element.dispatchEvent(new DragEvent(step, { dataTransfer: transfer, bubbles: true, cancelable: true }));
  }, size);
  // The keys and their echo wait behind the file: for most of its way nothing at all comes back but credit.
  await page.keyboard.type("wc -c < ");
  await expect(terminal).toContainText("slow.bin", { timeout: 60_000 });
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText(String(size));
  expect(link.opened(), "the line was never given up").toBe(sockets);
});
