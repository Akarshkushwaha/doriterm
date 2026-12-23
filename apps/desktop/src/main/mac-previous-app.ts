import { execFile } from "node:child_process";
import { macBundles, partOf, type BundleFiles } from "./mac-bundles.ts";
import type { Log } from "./window-state.ts";

const LOOK_MS = 500;
const GIVE_UP_MS = 60_000;

export interface PreviousAppOptions {
  /** This copy, and the app it was made from. */
  readonly copy: string;
  readonly original: string;
  readonly log: Log;
  /** Opens the app; whether macOS took it. */
  readonly open: (app: string) => Promise<boolean>;
  /** Whether Squirrel's installer runs: what it has moved half may still become whole. */
  readonly installing: () => Promise<boolean>;
  /** Takes an app away so that the person can still get it back. */
  readonly trash: (app: string) => Promise<void>;
  readonly files?: BundleFiles;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
}

/**
 * A kept version (mac-app-keeper.ts) that was started, by a person or by a link macOS gave it. It never runs beside the
 * app it was made from: it opens that one, and puts it back first when an update that stopped half way took it. The copy
 * itself stays until the app has shown its page. Resolves to false when there is still no app to open: then the person
 * is better off with this one.
 */
export async function openOriginal({
  copy,
  original,
  log,
  open,
  installing,
  trash,
  files = macBundles,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = Date.now,
}: PreviousAppOptions): Promise<boolean> {
  const deadline = now() + GIVE_UP_MS;
  let broken = false;
  // Each look does one step, on what is there now, and none while Squirrel's installer works: on another disk that would
  // copy over an app we had put back and started.
  const look = async (): Promise<boolean> => {
    if (files.whole(original)) return open(original);
    if (await installing()) broken = false;
    else if (!files.exists(original)) {
      const start = now();
      putBack(copy, original, files);
      log(`previous version: put ${original} back in ${now() - start} ms`);
      return open(original);
    } else if (broken) await trash(original);
    else broken = true;
    return false;
  };
  log(`previous version: opens ${original}`);
  while (now() < deadline) {
    // oxlint-disable-next-line no-await-in-loop -- one look after the other, each on what the last one left
    const opened = await look().catch((error: unknown) => {
      log(`previous version: ${String(error)}`);
      return false;
    });
    if (opened) return true;
    // oxlint-disable-next-line no-await-in-loop -- as above
    await sleep(LOOK_MS);
  }
  return false;
}

/** Whoever puts an app there first wins: the rename fails when there is one, and the next look finds it. */
function putBack(copy: string, original: string, files: BundleFiles): void {
  const part = partOf(original);
  files.remove(part);
  try {
    files.copy(copy, part);
    files.rename(part, original);
  } finally {
    files.remove(part);
  }
}

const succeeds = (program: string, args: readonly string[]): Promise<boolean> =>
  new Promise((resolve) => execFile(program, args, (error) => resolve(error === null)));

export const openWithMacOS = (app: string): Promise<boolean> => succeeds("/usr/bin/open", [app]);
export const installerRuns = (bundleId: string): Promise<boolean> =>
  succeeds("/usr/bin/pgrep", ["-f", `${bundleId}.ShipIt`]);
