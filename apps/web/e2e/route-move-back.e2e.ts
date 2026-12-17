// A phone that goes through one machine, moves to the other in Settings and goes Back: the entry it lands on opens the
// same terminal, and the marks it saved through the first route are not read as another terminal's (#2588).
import { devices, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { endAgent, startAgent } from "./agents.ts";
import { E2E_HOST_PORT, E2E_TOKEN } from "./config.ts";
import { expect, test } from "./fixtures.ts";
import { MACHINE_HOST_URL, MACHINE_NAME } from "./machine.ts";
import { pressShortcut } from "./platform-keys.ts";
import { openSettingsSection } from "./settings-sections.ts";

const { defaultBrowserType: _browser, ...phone } = devices["iPhone 14"];
test.use({ ...phone, serviceWorkers: "block" });

const VIA_HOST = `ws://127.0.0.1:${E2E_HOST_PORT}/v1/hc`;

/** Each core's saved view on this device, by the core's id (`doriface.view.<core id>`). */
const savedViews = (page: Page): Promise<Record<string, { active: string | null; seen: Record<string, string> }>> =>
  page.evaluate(() =>
    Object.fromEntries(
      Object.keys(localStorage)
        .filter((key) => key.startsWith("doriface.view."))
        .map((key) => [key.slice("doriface.view.".length), JSON.parse(localStorage.getItem(key) ?? "{}")]),
    ),
  );

test("Back after a move to the other machine opens the same terminal, and that route's marks stay its own", async ({
  page,
}) => {
  const viaMachine = readFileSync(MACHINE_HOST_URL, "utf8");
  const connection = { mode: "loopback", relayUrl: "wss://relay-doriface.omo.dev", directUrl: "", hostId: "" };
  // The page first goes through the added machine's own core: its terminals are this route's own, keyed bare.
  await page.addInitScript(
    (value) => localStorage.setItem("doriface.connection", value),
    JSON.stringify({ ...connection, loopbackUrl: viaMachine, token: E2E_TOKEN }),
  );
  const address = startAgent("machine", "rtmove", "done");
  try {
    await page.goto("/");
    const row = page.getByRole("button", { name: /rtmove/ }).first();
    await expect(row).toBeVisible({ timeout: 20_000 });
    await row.click();
    await expect(page.locator(`[data-terminal="${address}"]`)).toBeVisible({ timeout: 20_000 });
    expect(new URL(page.url()).searchParams.get("t")).toBe(`local:${address}`);
    // The finish shown here is noted in the machine's own view, by its address there.
    await expect
      .poll(async () => Object.values(await savedViews(page)).map((view) => view.seen[address] !== undefined))
      .toEqual([true]);
    const [machineId] = Object.keys(await savedViews(page));

    // Settings, over the open terminal: the gateway moves to this worker's core, which reaches the machine by name.
    await pressShortcut(page, "app.settings");
    await openSettingsSection(page, "This device");
    const gateway = page.getByRole("textbox", { name: "Gateway", exact: true });
    await gateway.fill(VIA_HOST);
    await gateway.press("Enter");
    await expect.poll(async () => Object.keys(await savedViews(page)).length, { timeout: 20_000 }).toBe(2);

    await page.goBack();
    await expect(page.locator(`[data-terminal="${MACHINE_NAME}/${address}"]`)).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => new URL(page.url()).searchParams.get("t")).toBe(`id:${machineId}/${address}`);
    // Through this core a bare address is one of its own terminals: the machine's mark is not kept under it.
    const views = await savedViews(page);
    const hostView = Object.entries(views).find(([core]) => core !== machineId)?.[1];
    expect(hostView?.seen[address]).toBeUndefined();
    expect(views[machineId ?? ""]?.seen[address]).toBeDefined();
  } finally {
    endAgent("machine", address);
  }
});
