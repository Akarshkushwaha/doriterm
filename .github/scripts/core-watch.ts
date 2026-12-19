#!/usr/bin/env bun
/**
 * Checks upstream herdr-core latest.json against .github/core-pins.json and appends verified pins (#4517).
 */
import { appendFileSync } from "node:fs";

const UPSTREAM_LATEST = "https://releases.herdr.dev/core/latest.json";
const PINS_PATH = ".github/core-pins.json";
const TARGETS = ["linux-x86_64", "linux-aarch64", "macos-x86_64", "macos-aarch64", "windows-x86_64"] as const;
const PLAIN_VERSION = /^\d+\.\d+\.\d+$/;
const SHA256 = /^[0-9a-f]{64}$/i;

function flagValue(flag: string): string {
  const index = process.argv.indexOf(flag);
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  if (value === undefined || value === "") throw new Error(`missing ${flag}`);
  return value;
}

const cmd = process.argv[2];

if (cmd === "check") {
  const response = await fetch(UPSTREAM_LATEST);
  if (!response.ok) throw new Error(`upstream latest.json answered HTTP ${response.status}`);
  const latest = (await response.json()) as { version?: unknown };
  const version = typeof latest.version === "string" ? latest.version : "";
  if (!PLAIN_VERSION.test(version)) throw new Error(`unexpected upstream version: ${version}`);
  const pins = (await Bun.file(PINS_PATH).json()) as Record<string, unknown>;
  const output = process.env["GITHUB_OUTPUT"];
  if (Object.hasOwn(pins, version)) {
    process.stdout.write(`Already pinned: ${version}\n`);
    if (output) appendFileSync(output, "new_version=\n");
    process.exit(0);
  }
  process.stdout.write(`New upstream herdr-core version detected: ${version}\n`);
  if (output) appendFileSync(output, `new_version=${version}\n`);
} else if (cmd === "pin") {
  const version = flagValue("--version");
  const manifestPath = flagValue("--manifest");
  if (!PLAIN_VERSION.test(version)) throw new Error(`invalid version: ${version}`);
  const manifest = (await Bun.file(manifestPath).json()) as { targets?: Record<string, { sha256?: unknown }> };
  const pins = (await Bun.file(PINS_PATH).json()) as Record<string, Record<string, string>>;
  const entry: Record<string, string> = {};
  for (const target of TARGETS) {
    const sha = manifest.targets?.[target]?.sha256;
    if (typeof sha !== "string" || !SHA256.test(sha)) {
      throw new Error(`missing or invalid sha256 for ${target}`);
    }
    entry[target] = sha.toLowerCase();
  }
  pins[version] = entry;
  await Bun.write(PINS_PATH, `${JSON.stringify(pins, null, 2)}\n`);
  process.stdout.write(`Pinned herdr-core ${version} in ${PINS_PATH}\n`);
} else {
  throw new Error(`usage: core-watch.ts <check|pin>`);
}
