import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";

test.use({ serviceWorkers: "block" });

const SETTING = "doriface.terminal.native-surfaces";
const HELLO = `printf '\\033_tsp;q;{"q":"hello","v":[1],"app":"omo"}\\033\\\\\\033[c'`;
const frame = (seq: number, ops: string): string => `printf '\\033_tsp;f;{"sf":"s1","s":${seq},"ops":${ops}}\\033\\\\'`;

/** Waits for a key without taking what the terminal sends back for the program's own queries as that key. */
const WAIT_FOR = `wait_for() { while IFS= read -rsn1 c; do [ "$c" = "$1" ] && return; done; }`;

/** A program that asks for TSP and says whether the terminal answered its hello. */
const REPORTS_ANSWERS = [
  "stty -echo -icanon min 1",
  HELLO,
  "echo asked",
  `buf=; while IFS= read -rsn1 c; do [ "$c" = Q ] && break; buf="$buf$c"; done`,
  `case "$buf" in *'tsp;r;'*doriterm*) echo hello-answered;; *$'\\033'\\[\\?*) echo no-hello;; *) echo nothing;; esac`,
];

/** A program that opens an inline session surface, changes it when told to, and closes it when told again. */
const DRAWS_A_SURFACE = [
  "stty -echo -icanon min 1",
  WAIT_FOR,
  HELLO,
  `printf '\\033_tsp;o;{"id":"s1","mode":"inline","title":"omo","role":"omo.session"}\\033\\\\'`,
  frame(
    1,
    `[["add","main","s1",null,{"id":"main","k":"col","c":[{"id":"ask","k":"col","p":{"chatPart":"prompt"},"c":[{"id":"hi","k":"text","p":{"text":"Hello native"}}]},{"id":"ans","k":"col","p":{"chatPart":"reply"},"c":[{"id":"ans.t","k":"md","p":{"text":"Plain reply"}}]}]}]]`,
  ),
  `wait_for A`,
  frame(2, `[["text","hi","append"," again"]]`),
  `wait_for B`,
  `printf '\\033_tsp;x;{"id":"s1","keep":true}\\033\\\\'`,
  `echo closed`,
  `wait_for C`,
];

/** A program that opens a surface, then announces itself with `adopt` once a second and sends it all again when told `gone`. */
const ANNOUNCES_ITSELF = [
  "stty -echo -icanon min 1",
  HELLO,
  `publish() { printf '\\033_tsp;o;{"id":"s1","mode":"inline","title":"omo","role":"omo.session"}\\033\\\\'; ${frame(
    1,
    `[["add","main","s1",null,{"id":"main","k":"col","c":[{"id":"ask","k":"col","p":{"chatPart":"prompt"},"c":[{"id":"hi","k":"text","p":{"text":"Hello native"}}]}]}]]`,
  )}; }`,
  "publish",
  `buf=; while true; do if IFS= read -rsn1 -t 1 c; then buf="$buf$c"; [ "\${#buf}" -gt 400 ] && buf="\${buf:200}"; case "$buf" in *'"gone"'*) publish; buf=;; esac; else printf '\\033_tsp;o;{"id":"s1","adopt":true}\\033\\\\'; fi; done`,
];

/** A program that draws a form, a clickable line and a tool, and says which events it heard back. */
const HEARS_THE_POINTER = [
  "stty -echo -icanon min 1",
  HELLO,
  `printf '\\033_tsp;o;{"id":"s1","mode":"inline","title":"omo","role":"omo.session"}\\033\\\\'`,
  frame(
    1,
    `[["add","main","s1",null,{"id":"main","k":"col","c":[{"id":"form","k":"el","p":{"tag":"form"},"c":[{"id":"r.s","k":"el","p":{"tag":"input","type":"radio","name":"size","value":"s"}},{"id":"r.l","k":"el","p":{"tag":"input","type":"radio","name":"size","value":"l"}},{"id":"cb","k":"el","p":{"tag":"input","type":"checkbox","name":"notify","checked":true}},{"id":"go","k":"button","p":{"text":"Go","actions":{"click":"submit"}}}]},{"id":"log","k":"text","p":{"text":"build.log","actions":{"click":"open-log=now"}}},{"id":"t","k":"tool","p":{"title":"fold-me","status":"done"},"c":[{"id":"t.o","k":"ansi","p":{"text":"output"}}]}]}]]`,
  ),
  `buf=; while IFS= read -rsn1 c; do buf="$buf$c"; [ "\${#buf}" -gt 600 ] && buf="\${buf:300}"; case "$buf" in *'"ev":"change"'*'"name":"size"'*'"value":"l"'*'"checked":true'*) echo change-ok; buf=;; *'"act":"submit"'*'"size":"l"'*'"notify":true'*) echo form-ok; buf=;; *'"act":"open-log"'*'"value":"now"'*) echo action-ok; buf=;; *'"ev":"toggle"'*'"id":"t"'*'"collapsed":true'*) echo toggle-ok; buf=;; esac; done`,
];

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const PNG_ID = createHash("sha256").update(Buffer.from(PNG, "base64")).digest("hex");

/** A program that draws an image whose blob it sends only when told to. */
const SENDS_AN_IMAGE_LATE = [
  "stty -echo -icanon min 1",
  WAIT_FOR,
  HELLO,
  `printf '\\033_tsp;o;{"id":"s1","mode":"inline","title":"omo","role":"omo.session"}\\033\\\\'`,
  frame(
    1,
    `[["add","main","s1",null,{"id":"main","k":"col","c":[{"id":"pic","k":"image","p":{"blob":"${PNG_ID}","alt":"red dot"}}]}]]`,
  ),
  "wait_for K",
  `printf '\\033_tsp;b;mime=image/png;${PNG}\\033\\\\'`,
  "wait_for Z",
];

/** A program that opens a flow surface on four rows it reserves between two lines of output, then prints more. */
const DRAWS_A_FLOW = [
  "stty -echo -icanon min 1",
  WAIT_FOR,
  HELLO,
  "echo BEFORE",
  `printf '\\033_tsp;o;{"id":"f1","mode":"flow","rows":4}\\033\\\\'`,
  `printf '\\033_tsp;f;{"sf":"f1","s":1,"ops":[["add","main","f1",null,{"id":"main","k":"col","c":[{"id":"t","k":"text","p":{"text":"Flow card"}}]}]]}\\033\\\\'`,
  "printf '\\n\\n\\n\\n'",
  "echo AFTER",
  "wait_for K",
  "printf 'one\\ntwo\\n'",
  "wait_for Z",
];

/** Another program's document: a card, a key/value list, stats, a table, a tree, a diff and the small kinds. */
const DRAWS_THE_VOCABULARY = [
  "stty -echo -icanon min 1",
  HELLO,
  `printf '\\033_tsp;o;{"id":"s1","mode":"inline","title":"demo","role":"demo.page"}\\033\\\\'`,
  frame(
    1,
    `[["add","main","s1",null,{"id":"main","k":"col","c":[{"id":"c","k":"card","p":{"head":"Build","meta":"12s","status":"done"},"c":[{"id":"kv","k":"kv","p":{"items":[{"k":"branch","v":"main"},{"k":"commit","v":"abc123"}]}}]},{"id":"st","k":"stats","p":{"items":[{"label":"Errors","value":"0.4%%","sub":"last 15 min"}]}},{"id":"tb","k":"table","p":{"selectable":true,"cols":[{"id":"n","head":"Name"},{"id":"s","head":"Size","align":"end"}],"rows":[{"id":"r1","cells":{"n":"Cargo.toml","s":"2.1K"}},{"id":"r2","cells":{"n":"README.md","s":"14K"}}]}},{"id":"tr","k":"tree","p":{"nodes":[{"id":"src","label":"src","children":[{"id":"main","label":"main.rs"}]}]}},{"id":"pg","k":"progress","p":{"value":0.5,"label":"half way"}},{"id":"df","k":"diff","p":{"text":"+added line"}},{"id":"bd","k":"badge","p":{"text":"stable","tone":"success"}},{"id":"kb","k":"kbd","p":{"keys":["Ctrl","K"]}},{"id":"sc","k":"section","p":{"head":"Details","collapsible":true},"c":[{"id":"sct","k":"text","p":{"text":"inside section"}}]}]}]]`,
  ),
  `buf=; while IFS= read -rsn1 c; do buf="$buf$c"; [ "\${#buf}" -gt 600 ] && buf="\${buf:300}"; case "$buf" in *'"ev":"select"'*'"item":"r2"'*) echo select-ok; buf=;; *'"ev":"toggle"'*'"key":"src"'*'"collapsed":false'*) echo tree-ok; buf=;; esac; done`,
];

/** A document of tabs, a list, an icon and a table that picks several rows, sorts and draws sparks and meters. */
const DRAWS_TABS_LISTS_AND_A_TABLE = [
  "stty -echo -icanon min 1",
  HELLO,
  'printf \'\\033_tsp;o;{"id":"s1","mode":"inline","title":"demo","role":"demo.page"}\\033\\\\\'',
  frame(
    1,
    '[["add","main","s1",null,{"id":"main","k":"col","c":[{"id":"tb1","k":"tabs","p":{"active":"files","items":[{"id":"files","label":"Files"},{"id":"commits","label":"Commits","badge":"3"}]}},{"id":"ls","k":"list","c":[{"id":"i1","k":"item","p":{"label":"alpha","icon":"folder"}},{"id":"i2","k":"item","p":{"label":"beta","detail":"second"}}]},{"id":"ic","k":"icon","p":{"name":"check","aria":"done icon"}},{"id":"tt","k":"table","p":{"multi":true,"cols":[{"id":"n","head":"Name","sortable":true},{"id":"t","head":"Trend"},{"id":"u","head":"Use"}],"rows":[{"id":"r1","cells":{"n":"api","t":{"spark":{"values":[1,3,2,5]}},"u":{"meter":{"value":0.5}}}},{"id":"r2","cells":{"n":"web","t":{"spark":{"values":[4,2,3,1]}},"u":{"meter":{"parts":[{"value":0.2,"token":"success","label":"used"}]}}}}],"bar":[{"act":"restart","text":"Restart"}]}}]}]]',
  ),
  'buf=; while IFS= read -rsn1 c; do buf="$buf$c"; [ "${#buf}" -gt 600 ] && buf="${buf:300}"; case "$buf" in *\'"ev":"select"\'*\'"item":"commits"\'*) echo tab-ok; buf=;; *\'"ev":"select"\'*\'"item":"i2"\'*) echo list-ok; buf=;; *\'"act":"sort"\'*\'"col":"n"\'*) echo sort-ok; buf=;; *\'"act":"restart"\'*\'"value":["r1","r2"]\'*) echo bar-ok; buf=;; *\'"ev":"change"\'*\'"value":["r1","r2"]\'*) echo picks-ok; buf=;; esac; done',
];

const DRAWS_LAYOUT_AND_MOTION = [
  "stty -echo -icanon min 1",
  WAIT_FOR,
  HELLO,
  `printf '\\033_tsp;o;{"id":"s1","mode":"inline","title":"demo","role":"demo.page"}\\033\\\\'`,
  frame(
    1,
    `[["add","main","s1",null,{"id":"main","k":"col","c":[
      {"id":"split","k":"split","p":{"variant":"gutter"},"c":[{"id":"left","k":"text","p":{"text":"left-pane"}},{"id":"right","k":"text","p":{"text":"right-pane"}}]},
      {"id":"scroll","k":"scroll","p":{"max":{"h":"3lines"},"stick":"end","pinned":false,"bar":"always","gap":"sm"},"c":[
        {"id":"line-1","k":"text","p":{"text":"scroll-line-1"}},{"id":"line-2","k":"text","p":{"text":"scroll-line-2"}},
        {"id":"line-3","k":"text","p":{"text":"scroll-line-3"}},{"id":"line-4","k":"text","p":{"text":"scroll-line-4"}},
        {"id":"line-5","k":"text","p":{"text":"scroll-line-5"}}
      ]},
      {"id":"empty","k":"empty","p":{"title":"nothing here","variant":"inline","frame":true}},
      {"id":"shimmer","k":"shimmer","p":{"text":"Deploying updates"}},
      {"id":"skeleton","k":"skeleton","p":{"aria":"Loading results","lines":3}},
      {"id":"elapsed","k":"elapsed","p":{"stopped":12300}},
      {"id":"meter","k":"meter","p":{"value":0.42,"label":"42%%","size":"md"}}
    ]}]]`,
  ),
  "echo layout-ok",
  "wait_for Z",
];

const DRAWS_TABLE_PRIORITY = [
  "stty -echo -icanon min 1",
  WAIT_FOR,
  HELLO,
  `printf '\\033_tsp;o;{"id":"s1","mode":"inline","title":"demo","role":"demo.page"}\\033\\\\'`,
  frame(
    1,
    `[["add","main","s1",null,{"id":"main","k":"col","c":[{"id":"services","k":"table","p":{
      "cols":[{"id":"name","head":"Service","grow":1,"priority":3,"truncate":"middle"},{"id":"state","head":"State","priority":2},{"id":"notes","head":"Notes","priority":0}],
      "rows":[{"id":"r1","menu":["restart"],"cells":{
        "name":"release-gateway-production-south-america-primary-blue-replica-rollout-canary-deployment-final",
        "state":"Running",
        "notes":"Scheduled for a rolling restart after the current deploy"
      }}]
    }}]}]]`,
  ),
  `buf=; while IFS= read -rsn1 c; do buf="$buf$c"; [ "\${#buf}" -gt 600 ] && buf="\${buf:300}"; case "$buf" in *'"ev":"action"'*'"act":"restart"'*'"item":"r1"'*) echo menu-ok; break;; esac; done`,
  "wait_for Z",
];

async function start(page: Page, program: readonly string[], on: boolean, name: string): Promise<Locator> {
  if (on) await page.addInitScript((key) => localStorage.setItem(key, "on"), SETTING);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const path = test.info().outputPath(`${name}.sh`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${program.join("\n")}\n`);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`bash ${path}`);
  await page.keyboard.press("Enter");
  return terminal;
}

test("a program's hello goes unanswered until native surfaces are turned on", async ({ page }) => {
  const terminal = await start(page, REPORTS_ANSWERS, false, "off");
  await expect(terminal).toContainText("asked", { timeout: 20_000 });
  await page.keyboard.press("Shift+Q");
  await expect(terminal, "only the terminal's own DA1 answer came back").toContainText("no-hello", { timeout: 20_000 });
});

test("with native surfaces on, a program's hello is answered", async ({ page }) => {
  const terminal = await start(page, REPORTS_ANSWERS, true, "on");
  await expect(terminal).toContainText("asked", { timeout: 20_000 });
  await page.keyboard.press("Shift+Q");
  await expect(terminal).toContainText("hello-answered", { timeout: 20_000 });
});

test("a surface is drawn over the pane as it changes, and gone when the program closes it", async ({ page }) => {
  const terminal = await start(page, DRAWS_A_SURFACE, true, "surface");
  const surface = page.locator("[data-tsp-surface]");
  await expect(surface, "the prompt the frame added").toContainText("Hello native", { timeout: 20_000 });
  const prompt = await surface.getByText("Hello native").boundingBox();
  const reply = await surface.getByText("Plain reply").boundingBox();
  expect(prompt?.x ?? 0, "the prompt sits in a bubble on the right, the reply on the left").toBeGreaterThan(
    (reply?.x ?? Number.POSITIVE_INFINITY) + 300,
  );
  await expect(surface).toHaveAttribute("data-tsp-role", "omo.session");

  await page.keyboard.press("Shift+A");
  await expect(surface, "a later frame's text op").toContainText("Hello native again", { timeout: 20_000 });

  await page.keyboard.press("Shift+B");
  await expect(terminal, "the program's own output shows once it closes its surface").toContainText("closed", {
    timeout: 20_000,
  });
  await expect(surface).toHaveCount(0);
});

test("a surface comes back when the page reloads, because the program announces itself", async ({ page }) => {
  await start(page, ANNOUNCES_ITSELF, true, "restore");
  const surface = page.locator("[data-tsp-surface]");
  await expect(surface).toContainText("Hello native", { timeout: 20_000 });
  await page.reload();
  await expect(surface, "the reloaded pane told the program it holds nothing").toContainText("Hello native", {
    timeout: 20_000,
  });
});

test("clicks, form controls and folds reach the program as events", async ({ page }) => {
  const terminal = await start(page, HEARS_THE_POINTER, true, "pointer");
  const surface = page.locator("[data-tsp-surface]");
  await expect(surface.getByText("build.log")).toBeVisible({ timeout: 20_000 });

  await surface.locator('input[value="l"]').check();
  await expect(terminal, "a flipped radio is reported as a change").toContainText("change-ok", { timeout: 20_000 });

  await surface.getByRole("button", { name: "Go" }).click();
  await expect(terminal, "the button's action carries the form's values").toContainText("form-ok", { timeout: 20_000 });

  await surface.getByText("build.log").click();
  await expect(terminal, "a custom action splits its value").toContainText("action-ok", { timeout: 20_000 });

  await surface.getByText("fold-me").click();
  await expect(terminal, "folding a tool is reported").toContainText("toggle-ok", { timeout: 20_000 });
});

test("an image shows as a placeholder until its blob arrives, then draws and zooms", async ({ page }) => {
  await start(page, SENDS_AN_IMAGE_LATE, true, "image");
  const surface = page.locator("[data-tsp-surface]");
  await expect(surface.getByText("red dot"), "no blob yet, so the placeholder says what it is").toBeVisible({
    timeout: 20_000,
  });
  await expect(surface.locator("img")).toHaveCount(0);

  await page.keyboard.press("Shift+K");
  const picture = surface.locator("img[alt='red dot']");
  await expect(picture, "the blob landed and the image draws").toBeVisible({ timeout: 20_000 });
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);

  await picture.click();
  await expect(page.locator("img[alt='red dot']"), "a click opens it large").toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(page.locator("img[alt='red dot']"), "Escape closes the large view").toHaveCount(1);
});

test("a flow surface sits on the rows its program reserved and moves with the output around it", async ({ page }) => {
  const terminal = await start(page, DRAWS_A_FLOW, true, "flow");
  const flow = page.locator("[data-tsp-flow]");
  await expect(flow).toContainText("Flow card", { timeout: 20_000 });
  await expect(terminal).toContainText("AFTER");
  const gap = async (): Promise<number> => {
    const before = await terminal.getByText("BEFORE").boundingBox();
    const card = await flow.boundingBox();
    const after = await terminal.getByText("AFTER").boundingBox();
    if (before === null || card === null || after === null)
      throw new Error("the lines and the flow surface are on screen");
    expect(card.y, "it starts below the line printed before it").toBeGreaterThan(before.y);
    expect(card.y + card.height, "it ends where the line printed after it starts").toBeLessThanOrEqual(after.y + 2);
    return after.y - card.y;
  };
  const reserved = await gap();

  await page.keyboard.press("Shift+K");
  await expect(terminal).toContainText("two");
  expect(await gap(), "output that scrolls the grid moves it along").toBeCloseTo(reserved, 0);
});

test("a document of the wider vocabulary draws, and a table pick and a tree fold come back as events", async ({
  page,
}) => {
  const terminal = await start(page, DRAWS_THE_VOCABULARY, true, "vocabulary");
  const surface = page.locator("[data-tsp-surface]");
  const shown = [
    "Build",
    "branch",
    "abc123",
    "Errors",
    "0.4%",
    "Cargo.toml",
    "half way",
    "added line",
    "stable",
    "Ctrl",
    "Details",
  ];
  await Promise.all(shown.map((text) => expect(surface, `${text} is drawn`).toContainText(text, { timeout: 20_000 })));

  await surface.getByText("README.md").click();
  await expect(terminal, "a table row is picked").toContainText("select-ok", { timeout: 20_000 });

  await expect(surface.getByText("main.rs")).toHaveCount(0);
  await surface.getByRole("button", { name: "Expand" }).click();
  await expect(surface.getByText("main.rs"), "the tree opens at once").toBeVisible();
  await expect(terminal, "and says so").toContainText("tree-ok", { timeout: 20_000 });
});

test("tabs, a list, an icon and a multi-pick table draw and send their events", async ({ page }) => {
  const terminal = await start(page, DRAWS_TABS_LISTS_AND_A_TABLE, true, "lists");
  const surface = page.locator("[data-tsp-surface]");
  await expect(surface.getByRole("tab", { name: /Commits/ })).toBeVisible({ timeout: 20_000 });
  await expect(surface.locator("[aria-label='done icon'] svg"), "an icon draws").toBeVisible({ timeout: 20_000 });
  await expect(surface.locator("svg[role='img']"), "one spark per row").toHaveCount(2);
  await expect(surface.getByRole("meter"), "one meter per row").toHaveCount(2);

  await surface.getByRole("tab", { name: /Commits/ }).click();
  await expect(terminal, "a tab is chosen").toContainText("tab-ok", { timeout: 20_000 });
  await surface.getByRole("option", { name: /beta/ }).click();
  await expect(terminal, "a list item is chosen").toContainText("list-ok", { timeout: 20_000 });
  await surface.getByRole("columnheader", { name: /Name/ }).click();
  await expect(terminal, "a header asks for a sort").toContainText("sort-ok", { timeout: 20_000 });

  await surface.getByRole("row", { name: /api/ }).click();
  await surface.getByRole("row", { name: /web/ }).click();
  await expect(surface.getByText("2 selected"), "the selection bar counts the picks").toBeVisible();
  await expect(terminal, "the picks come back in order").toContainText("picks-ok", { timeout: 20_000 });
  await surface.getByRole("button", { name: "Restart" }).click();
  await expect(terminal, "a bar button acts on the picks").toContainText("bar-ok", { timeout: 20_000 });
});

test("layout and motion kinds draw in a native surface", async ({ page }) => {
  const terminal = await start(page, DRAWS_LAYOUT_AND_MOTION, true, "layout-motion");
  const surface = page.locator("[data-tsp-surface]");
  await expect(surface.getByRole("separator", { name: "Resize panes" })).toBeVisible({ timeout: 20_000 });
  await expect(surface.getByText("left-pane", { exact: true })).toBeVisible();
  await expect(surface.getByText("right-pane", { exact: true })).toBeVisible();

  const scroll = surface.getByRole("log");
  await expect(scroll).toBeVisible();
  await expect(scroll).toContainText("scroll-line-1");
  await expect.poll(() => scroll.evaluate((view) => view.scrollHeight > view.clientHeight)).toBe(true);
  await expect(surface.getByRole("status").getByText("nothing here", { exact: true })).toBeVisible();
  await expect(surface.getByText("Deploying updates", { exact: true })).toBeVisible();
  await expect(surface.getByRole("status", { name: "Loading results" })).toBeVisible();

  const timer = surface.getByRole("timer");
  await expect(timer).toBeVisible();
  await expect(timer).toHaveText("12.3s");
  const meter = surface.getByRole("meter");
  await expect(meter).toBeVisible();
  await expect(meter).toHaveAttribute("aria-valuenow", "42");
  await expect(meter).toContainText("42%");
  await expect(terminal).toContainText("layout-ok", { timeout: 20_000 });
});

test("table priority hides a column at narrow widths and a row menu sends its action", async ({ page }) => {
  const terminal = await start(page, DRAWS_TABLE_PRIORITY, true, "table-priority");
  const surface = page.locator("[data-tsp-surface]");
  const table = surface.getByRole("table");
  const notes = table.getByRole("columnheader", { name: "Notes", exact: true });
  await expect(notes).toBeVisible({ timeout: 20_000 });

  await page.setViewportSize({ width: 600, height: 720 });
  await expect(notes).not.toBeVisible();
  await expect(table.getByRole("columnheader", { name: "Service", exact: true })).toBeVisible();
  await expect(table.getByRole("columnheader", { name: "State", exact: true })).toBeVisible();
  const row = table.getByRole("row", { name: /Running/ });
  await expect(row.getByRole("cell", { name: /^release-.+….+-final$/ })).toBeVisible();

  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(notes).toBeVisible();

  await row.click({ button: "right" });
  const menu = surface.getByRole("menu");
  await expect(menu).toBeVisible();
  await menu.getByRole("menuitem", { name: "Restart", exact: true }).click();
  await expect(terminal, "the row menu action names the row").toContainText("menu-ok", { timeout: 20_000 });
});
