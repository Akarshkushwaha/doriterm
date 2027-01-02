import { expect, test } from "./fixtures.ts";

// One that each of the oldest supported browsers' predecessors lacks: Chrome 118 and Safari 17.3, Chrome 119, Firefox 123.
for (const [name, remove] of [
  ["Promise.withResolvers", () => Reflect.deleteProperty(Promise, "withResolvers")],
  ["URL.canParse", () => Reflect.deleteProperty(URL, "canParse")],
  ["AbortSignal.any", () => Reflect.deleteProperty(AbortSignal, "any")],
] as const)
  test(`a browser without ${name} is told to update, with what is missing, and never connects`, async ({ page }) => {
    await page.addInitScript(remove);
    const sockets: string[] = [];
    page.on("websocket", (socket) => sockets.push(socket.url()));
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Update your browser" })).toBeVisible();
    await expect(page.getByText(name)).toBeVisible();
    await expect(page.getByText(/Chrome or Edge 120, Safari 17\.4, or Firefox 124/)).toBeVisible();
    await expect(page.getByText("Cannot reach your host")).toHaveCount(0);
    expect(sockets).toEqual([]);
  });

test("a current browser gets the app, not the update screen", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("[data-titlebar]").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("heading", { name: "Update your browser" })).toHaveCount(0);
});
