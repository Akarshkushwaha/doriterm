import { expect, test } from "bun:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SettingRow } from "./setting-row.tsx";

const row = (control: ReactNode): string => renderToStaticMarkup(<SettingRow title="Scrollback" control={control} />);

test("a row whose control renders nothing has no control slot, which would take its own line on a phone (#2570)", () => {
  for (const empty of [null, undefined, false, ""]) expect(row(empty)).not.toContain("data-setting-control");
});

test("a row with a control has the slot, holding that control", () => {
  const filled = row(<button type="button">Reset</button>);
  expect(filled).toContain("data-setting-control");
  expect(filled).toContain('<button type="button">Reset</button>');
  expect(row(0)).toContain("data-setting-control");
});
