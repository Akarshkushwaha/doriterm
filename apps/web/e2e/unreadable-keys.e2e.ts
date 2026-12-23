import { expect, test, type Page } from "@playwright/test";
import { phoneContext, routeOnlyRelay, savedMembership } from "./browser-mesh-page.ts";
import { startFakeRelayHost } from "./relay-route.ts";

const LOCKED = "e2e.keys-locked";

/** While the flag is set, a stored record that holds a CryptoKey reads as null, as WebKit answers one it cannot unwrap. */
async function lockableKeys(page: Page): Promise<void> {
  await page.addInitScript((flag) => {
    const result = Object.getOwnPropertyDescriptor(IDBRequest.prototype, "result");
    if (result?.get === undefined) throw new Error("IDBRequest has no result getter");
    const read = result.get;
    Object.defineProperty(IDBRequest.prototype, "result", {
      ...result,
      get(this: IDBRequest) {
        const value: unknown = Reflect.apply(read, this, []);
        const sealed = value instanceof CryptoKey || Reflect.get(Object(value), "privateKey") instanceof CryptoKey;
        return sealed && localStorage.getItem(flag) !== null ? null : value;
      },
    });
  }, LOCKED);
}

const lockKeys = (page: Page) => page.evaluate((flag) => localStorage.setItem(flag, "1"), LOCKED);
const unlockKeys = (page: Page) => page.evaluate((flag) => localStorage.removeItem(flag), LOCKED);

test("a joined phone that starts while its keys cannot be read keeps its mesh and opens it once they can (#4735)", async ({
  browser,
  baseURL,
}, info) => {
  const host = await startFakeRelayHost({ terminal: true, machine: true });
  const app = await phoneContext(browser, baseURL, "app");
  try {
    const page = await app.newPage();
    await lockableKeys(page);
    await routeOnlyRelay(page, host);
    await page.goto((await host.meshOffer()).link);
    await page.getByRole("button", { name: "Join", exact: true }).click();
    const pending = await host.pendingJoin();
    await page.getByRole("button", { name: "The codes match", exact: true }).click();
    await host.answerJoin(pending.nonce, pending.code, true);
    await expect(page).toHaveURL(/\/settings#machines$/);
    await expect(page.getByRole("list", { name: "Machines", exact: true })).toContainText("Online");
    await page.goto("/");
    await expect(page.getByText("existing", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
    const joined = await savedMembership(page);
    expect(joined).not.toBeNull();

    await lockKeys(page);
    await page.reload();
    await expect(page.getByText("Could not read this browser's membership")).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: info.outputPath("locked-launch.png"), fullPage: true });
    expect(await savedMembership(page)).toEqual(joined);

    await unlockKeys(page);
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(page.getByText("existing", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  } finally {
    await app.close();
    await host.stop();
  }
});
