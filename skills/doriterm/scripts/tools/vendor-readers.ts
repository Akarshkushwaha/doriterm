// `bun tools/vendor-readers.ts` builds src/vendor/person-asked from the Doriterm app's readers of agents' questions
// (packages/protocol/src/person-asked.ts and what it imports), so this skill judges a screen as the app and its
// host do without needing either. With --check it writes nothing and fails when those sources changed since: the
// copy itself is checked by check-vendor.ts.
import { mkdir } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { isRaw, parseJson, rawOf, sameJson } from "../src/json.ts";

const SOURCES = join(import.meta.dir, "..", "..", "..", "..", "packages", "protocol", "src");
const ENTRY = join(SOURCES, "person-asked.ts");
const OUTPUT = join(import.meta.dir, "..", "src", "vendor", "person-asked");
const sha = (text: string): string => new Bun.CryptoHasher("sha256").update(text).digest("hex");

/** Every source the entry reaches by a relative import that is still there at run time, with its sha256. */
const reached = async (file: string, seen: Map<string, string>): Promise<void> => {
  const name = relative(SOURCES, file).split("\\").join("/");
  if (seen.has(name)) return;
  const text = await Bun.file(file).text();
  seen.set(name, sha(text));
  const imports = new Bun.Transpiler({ loader: "ts" }).scanImports(text);
  await Promise.all(
    imports
      .filter(({ path }) => path.startsWith("."))
      .map(({ path }) => reached(join(dirname(file), path), seen)),
  );
};

const seen = new Map<string, string>();
await reached(ENTRY, seen);
const sources = Object.fromEntries([...seen].toSorted(([a], [b]) => a.localeCompare(b)));

if (process.argv.includes("--check")) {
  const recorded = parseJson(await Bun.file(join(OUTPUT, "SOURCE.json")).text());
  if (!isRaw(recorded) || !sameJson(rawOf(recorded["sources"]), sources)) {
    console.error(
      "the app's readers changed: run `bun tools/vendor-readers.ts` and commit src/vendor/person-asked",
    );
    process.exit(1);
  }
  console.log("src/vendor/person-asked is built from the app's readers as they are");
} else {
  const built = await Bun.build({ entrypoints: [ENTRY], target: "bun", format: "esm" });
  const [output] = built.outputs;
  if (!built.success || output === undefined)
    throw new Error(built.logs.map((log) => log.message).join("\n"));
  const text = `// @ts-nocheck -- built from the Doriterm app's packages/protocol/src/person-asked.ts by tools/vendor-readers.ts. Do not edit.\n${await output.text()}`;
  await mkdir(OUTPUT, { recursive: true });
  await Bun.write(join(OUTPUT, "index.ts"), text);
  await Bun.write(
    join(OUTPUT, "SOURCE.json"),
    `${JSON.stringify({ from: "packages/protocol/src/person-asked.ts", files: { "index.ts": sha(text) }, sources }, null, 2)}\n`,
  );
  console.log(`src/vendor/person-asked built from ${seen.size} sources`);
}
