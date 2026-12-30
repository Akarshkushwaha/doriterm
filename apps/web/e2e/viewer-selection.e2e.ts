import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setCoreDoc } from "./core-doc.ts";
import { expect, test } from "./fixtures.ts";

test.use({ serviceWorkers: "block" });

const layout = (props: Record<string, unknown>) => ({
  spaces: [
    {
      id: "spc-code",
      name: "code",
      folder: "",
      tabs: [
        {
          id: "tb-code",
          name: "big.ts",
          root: {
            id: "s-code",
            type: "row",
            children: [{ id: "p-code", type: "block", content: { mod: "doriterm.file", props } }],
          },
        },
      ],
    },
  ],
});

// #5172: `dt.viewer.select` writes the pane's selection; the text viewer marks those lines until it is cleared.
test("a text viewer marks the selected lines until the selection is cleared, and clips a range past the end", async ({
  page,
}) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "viewer-selection-")));
  const path = join(dir, "big.ts");
  const lines = Array.from({ length: 400 }, (_, at) => `export const step${at + 1} = ${at + 1};`);
  writeFileSync(path, lines.join("\n"));
  setCoreDoc("herdr-app", layout({ path }));

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const viewer = page.getByRole("region", { name: "big.ts viewer" });
  await expect(viewer.locator('[data-column-number="1"]')).toBeVisible({ timeout: 15_000 });
  await expect(viewer.locator("[data-selected-line]")).toHaveCount(0);

  const marked = viewer.locator("[data-line][data-selected-line]");
  setCoreDoc("herdr-app", layout({ path, selection: { startLine: 120, endLine: 122 } }));
  await expect(viewer.locator('[data-line="120"][data-selected-line="first"]')).toBeAttached({ timeout: 10_000 });
  await expect(viewer.locator('[data-line="122"][data-selected-line="last"]')).toBeAttached();
  await expect(marked).toHaveCount(3);
  // The mark outlasts the reveal's timeout, unlike a `scroll.line` mark.
  await page.waitForTimeout(2_000);
  await expect(marked).toHaveCount(3);

  // A range past the end marks only the lines that exist.
  setCoreDoc("herdr-app", layout({ path, selection: { startLine: 398, endLine: 100_000 } }));
  await expect(viewer.locator('[data-line="398"][data-selected-line="first"]')).toBeAttached({ timeout: 10_000 });
  await expect(viewer.locator('[data-line="400"][data-selected-line="last"]')).toBeAttached();
  await expect(marked).toHaveCount(3);

  setCoreDoc("herdr-app", layout({ path }));
  await expect(marked).toHaveCount(0, { timeout: 10_000 });
});
