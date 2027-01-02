// The web app and the packages it loads, checked against the JavaScript library its oldest supported browsers have
// (apps/web/src/baseline.ts, #5922). The workspace's own type check allows every feature Bun has. What the DOM has is not
// dated in TypeScript's types: a newer one is named in .oxlintrc.json once it is known.
const MISSING = /error TS(?:2339|2550|2551|2583|2304): /;

const run = Bun.spawn(["bunx", "tsc", "-p", "apps/web/tsconfig.baseline.json", "--pretty", "false"], {
  stdout: "pipe",
  stderr: "inherit",
});
const lines = (await new Response(run.stdout).text()).split("\n");
await run.exited;
// Other errors are types the shared packages take from Bun and Node; no browser runs without them.
const missing = lines.filter((line) => MISSING.test(line));
if (run.exitCode !== 0 && !lines.some((line) => line.includes("error TS"))) {
  console.error(lines.join("\n"));
  process.exit(1);
}
if (missing.length > 0) {
  console.error(missing.join("\n"));
  console.error("The oldest supported browsers do not have these (apps/web/src/baseline.ts). Write them another way.");
  process.exit(1);
}
