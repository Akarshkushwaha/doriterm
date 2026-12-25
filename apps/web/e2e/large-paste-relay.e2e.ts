import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "./fixtures.ts";
import { relayLine } from "./relay-line.ts";
import { type FakeRelayHost, startFakeRelayHost } from "./relay-route.ts";

// A line can stand still for a while and then deliver all it held (a phone between two cells). A page that gives such a
// line up loses what still waits in it: #5221 did, and most of a large paste never arrived (#5183).
test.use({ serviceWorkers: "block" });
test.setTimeout(120_000);

/** Longer than a page may wait before it calls a line dead, shorter than the 45 s of missed heartbeats. */
const STANDS_MS = 15_000;
/** More than the 1 MiB a page keeps to send again: a new line cannot bring all of it. No line breaks, so nobody is asked. */
const PASTE = Array.from({ length: 62_500 }, (_, at) => `${String(at).padStart(8, "0")}:${"x".repeat(55)}`).join("");
/** So much has left the page when the line stops: the paste is under way, and most of it is not. */
const LEFT_BYTES = 200_000;

let host: FakeRelayHost | undefined;
let folder = "";
test.beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), "large-paste-"));
  host = await startFakeRelayHost({ terminal: true });
});
test.afterEach(async () => {
  await host?.stop();
  host = undefined;
  rmSync(folder, { recursive: true });
});

test("a large paste arrives whole over a line that stands still and goes on, and the page says what becomes of a key behind it", async ({
  page,
}) => {
  if (host === undefined) throw new Error("no host");
  const wire = relayLine();
  let left = Number.NEGATIVE_INFINITY;
  const stopped = Promise.withResolvers<void>();
  await host.route(page, {
    ...wire.observer,
    toRelay: (bytes) => {
      left += bytes;
      if (left < LEFT_BYTES) return;
      left = Number.NEGATIVE_INFINITY;
      wire.pause();
      stopped.resolve();
    },
  });
  await page.goto(await host.pairingLink());
  await page.getByRole("button", { name: "They match" }).click({ timeout: 30_000 });
  await page
    .getByRole("link", { name: "Open terminals" })
    .or(page.getByRole("button", { name: "Open terminals" }))
    .click({ timeout: 30_000 });
  const terminal = page.locator("[data-terminal]").first();
  await expect(terminal).toContainText("$", { timeout: 30_000 });
  await terminal.getByRole("textbox").focus();
  const file = join(folder, "received");
  await page.keyboard.type(`stty raw -echo; echo ready-$((40+2)); cat > ${file}`);
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("ready-42");
  const received = (): string => (existsSync(file) ? readFileSync(file, "latin1") : "");

  left = 0;
  await terminal.getByRole("textbox").evaluate((field, text) => {
    const clipboard = new DataTransfer();
    clipboard.setData("text/plain", text);
    field.dispatchEvent(new ClipboardEvent("paste", { clipboardData: clipboard, bubbles: true, cancelable: true }));
  }, PASTE);
  await stopped.promise;
  await page.keyboard.press("k");
  // How long the line stands still is what is tested.
  await page.waitForTimeout(STANDS_MS);
  wire.goOn();

  // The line lost nothing, so nothing of the paste may be missing, whatever the page says of it.
  await expect.poll(() => received().length, { timeout: 30_000 }).toBeGreaterThanOrEqual(PASTE.length);
  // The key is older than 10 s by now: it arrives behind the paste, or the page says that it did not (#5286).
  const told = page.locator("[data-held-input], [data-unsent-input]").filter({ visible: true });
  await expect.poll(async () => received() === `${PASTE}k` || (await told.count()) > 0).toBe(true);
  expect(`${PASTE}k`.startsWith(received()), "what arrived is what was sent, in its order").toBe(true);
});
