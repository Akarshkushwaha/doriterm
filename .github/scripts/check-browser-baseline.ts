// The web app, its service worker and the packages they load, checked against the JavaScript library their oldest
// supported browsers have (apps/web/src/baseline.ts, #5922). The workspace's own type check allows every feature Bun has.
// What the DOM has is not dated in TypeScript's types: a newer one is named in .oxlintrc.json once it is known.

/** Where shared packages take a type from Bun or Node: a wider buffer type, and a proxy that only the host passes. */
const KNOWN: ReadonlySet<string> = new Set([
  "packages/crypto/src/cpace.ts TS2740",
  "packages/crypto/src/cpace.ts TS2769",
  "packages/relay-client/src/socket.ts TS2353",
  "packages/relay-client/src/socket.ts TS2591",
  "packages/relay-client/src/websocket-link.ts TS2769",
  "packages/sentry/src/reporter.ts TS2322",
  "packages/telemetry/src/http-transport.ts TS2322",
]);

const run = Bun.spawn(["bunx", "tsc", "-p", "apps/web/tsconfig.baseline.json", "--pretty", "false"], {
  stdout: "pipe",
  stderr: "inherit",
});
const output = await new Response(run.stdout).text();
const exitCode = await run.exited;
// An error's further lines are indented.
const errors = output.split("\n").filter((line) => /^\S.*error TS\d+: /.test(line));
const unknown = errors.filter((line) => {
  const [, file, code] = /^(.+?)\(\d+,\d+\): error (TS\d+): /.exec(line) ?? [];
  return !KNOWN.has(`${file} ${code}`);
});
if (unknown.length > 0 || (exitCode !== 0 && errors.length === 0)) {
  console.error(unknown.length > 0 ? unknown.join("\n") : output);
  console.error(
    "A feature the oldest supported browsers lack (apps/web/src/baseline.ts) has to be written another way.",
  );
  process.exit(1);
}
