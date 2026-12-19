#!/usr/bin/env bun
/**
 * Installs the newest herdr-core version pinned in .github/core-pins.json for CI jobs (#4517).
 * Verifies the archive SHA-256 against .github/core-pins.json before unpacking so CI automatically
 * tracks the latest pinned herdr-core release without duplicating URLs and hashes across workflows.
 */
import { appendFileSync, chmodSync, existsSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type CoreTarget = "linux-x86_64" | "linux-aarch64" | "macos-x86_64" | "macos-aarch64" | "windows-x86_64";
export type CorePins = Record<string, Record<CoreTarget, string>>;

function parseParts(version: string): [number, number, number] {
  const [a = 0, b = 0, c = 0] = version.split(".").map((n) => Number.parseInt(n, 10) || 0);
  return [a, b, c];
}

export function compareVersions(a: string, b: string): number {
  const left = parseParts(a);
  const right = parseParts(b);
  for (let i = 0; i < 3; i += 1) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function latestPinnedVersion(pins: CorePins): string {
  const versions = Object.keys(pins).filter((v) => /^\d+\.\d+\.\d+$/.test(v));
  if (versions.length === 0) throw new Error(".github/core-pins.json holds no versions");
  versions.sort(compareVersions);
  const latest = versions.at(-1);
  if (latest === undefined) throw new Error(".github/core-pins.json holds no versions");
  return latest;
}

export function resolveTarget(platform: NodeJS.Platform = process.platform, arch: string = process.arch): CoreTarget {
  const cpu = arch === "x64" ? "x86_64" : arch === "arm64" ? "aarch64" : undefined;
  if (cpu === undefined) throw new Error(`unsupported arch: ${arch}`);
  if (platform === "linux") return `linux-${cpu}`;
  if (platform === "darwin") return `macos-${cpu}`;
  if (platform === "win32" && cpu === "x86_64") return "windows-x86_64";
  throw new Error(`unsupported target: ${platform} ${arch}`);
}

export function archiveNameFor(target: CoreTarget): string {
  return target.startsWith("windows-") ? `herdr-core-${target}.zip` : `herdr-core-${target}.tar.gz`;
}

function flagValue(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

if (import.meta.main) {
  const pins = (await Bun.file(".github/core-pins.json").json()) as CorePins;
  const version = flagValue("--version") ?? latestPinnedVersion(pins);
  const target = (flagValue("--target") as CoreTarget | undefined) ?? resolveTarget();
  const origin = (flagValue("--origin") ?? "https://releases.herdr.dev").replace(/\/+$/, "");
  const expected = pins[version]?.[target];
  if (typeof expected !== "string" || !/^[0-9a-f]{64}$/i.test(expected)) {
    throw new Error(`no sha256 pin for herdr-core ${version} (${target}) in .github/core-pins.json`);
  }

  const archiveName = archiveNameFor(target);
  const url = `${origin}/core/${version}/${archiveName}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`downloading ${url} failed: HTTP ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const actual = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
  if (actual !== expected.toLowerCase()) {
    throw new Error(`sha256 mismatch for ${archiveName}: expected ${expected}, got ${actual}`);
  }

  const runnerTemp = process.env["RUNNER_TEMP"] ?? tmpdir();
  const outDir = flagValue("--dir") ?? join(runnerTemp, "hc");
  mkdirSync(outDir, { recursive: true });
  const archivePath = join(runnerTemp, archiveName);
  writeFileSync(archivePath, bytes);

  const isWin = target.startsWith("windows-");
  const extractProc = isWin
    ? Bun.spawn(
        [
          "powershell.exe",
          "-NoProfile",
          "-Command",
          `Expand-Archive -LiteralPath '${archivePath}' -DestinationPath '${outDir}' -Force`,
        ],
        {
          stdout: "inherit",
          stderr: "inherit",
        },
      )
    : Bun.spawn(["tar", "-xzf", archivePath, "-C", outDir, "herdr-core"], {
        stdout: "inherit",
        stderr: "inherit",
      });
  if ((await extractProc.exited) !== 0) throw new Error(`failed to extract ${archiveName}`);

  const binPath = join(outDir, isWin ? "herdr-core.exe" : "herdr-core");
  const hcPath = join(outDir, isWin ? "hc.exe" : "hc");
  if (!isWin) {
    chmodSync(binPath, 0o755);
    if (!existsSync(hcPath)) symlinkSync("herdr-core", hcPath);
  } else if (!existsSync(hcPath)) {
    Bun.write(hcPath, Bun.file(binPath));
  }

  const ghPath = process.env["GITHUB_PATH"];
  if (ghPath) appendFileSync(ghPath, `${outDir}\n`);
  const ghEnv = process.env["GITHUB_ENV"];
  if (ghEnv) appendFileSync(ghEnv, `HC_BIN=${hcPath}\n`);

  const verProc = Bun.spawn([hcPath, "--version"], { stdout: "pipe", stderr: "pipe" });
  const verOut = (await new Response(verProc.stdout).text()).trim();
  if ((await verProc.exited) !== 0) throw new Error(`${hcPath} --version failed`);
  process.stdout.write(`Installed ${verOut} (${target}) at ${hcPath}\n`);
}
