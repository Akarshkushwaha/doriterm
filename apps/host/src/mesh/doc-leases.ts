import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pidIsLive, processStart, withStateLock } from "../state/lock.ts";

/**
 * Which host writes each of a core's documents. Two hosts can run on one core (the desktop app's own beside an installed
 * service, #5583), and each document holds one host's view, so two writers answer each other without end. Each document
 * therefore has one writer: the host that claimed it first and still runs, unless another has more to show in it.
 */
export interface DocLeases {
  /**
   * Claims `doc` for this host and says whether it is this host's to write. `rank` is how much this host has to show
   * there: a higher rank takes the document over, an equal one leaves it with its writer.
   */
  claim(doc: string, rank: number): boolean;
  /** Whether `doc` is this host's to write as of the last claim made by anybody. */
  holds(doc: string): boolean;
  /** Gives `doc` up, for a host with nothing to show in it. */
  release(doc: string): void;
  releaseAll(): void;
}

type Holder = { readonly pid: number; readonly token: string; readonly start?: string; readonly rank: number };

/** Both hosts of one core read the same folder, whatever state folder each of them keeps. */
export function docLeaseDir(coreId: string, env: Readonly<Record<string, string | undefined>> = process.env): string {
  const xdg = env["XDG_STATE_HOME"];
  const root = xdg !== undefined && xdg !== "" ? xdg : join(env["HOME"] || homedir(), ".local", "state");
  return join(root, "doriface-core-writers", encodeURIComponent(coreId));
}

function read(path: string): Holder | undefined {
  try {
    const value: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (typeof value !== "object" || value === null) return undefined;
    const { pid, token, start, rank } = value as Partial<Holder>;
    if (typeof pid !== "number" || typeof token !== "string" || typeof rank !== "number") return undefined;
    return typeof start === "string" ? { pid, token, start, rank } : { pid, token, rank };
  } catch {
    return undefined;
  }
}

/** A dead host's claim is void, also once another process has its pid. */
const alive = (holder: Holder): boolean =>
  pidIsLive(holder.pid) && (holder.start === undefined || processStart(holder.pid) === holder.start);

/**
 * The leases kept in `dir`. Where the folder cannot be used, every document counts as this host's: it then writes as a
 * lone host does, rather than showing nothing.
 */
export function openDocLeases(dir: string, log: (line: string) => void): DocLeases {
  const token = crypto.randomUUID();
  const claimed = new Set<string>();
  let start: string | undefined;
  let logged = false;
  const failed = (error: unknown): void => {
    if (!logged) log(`host: cannot tell which host writes this core's documents: ${String(error)}`);
    logged = true;
  };
  const release = (doc: string): void => {
    if (!claimed.delete(doc)) return;
    try {
      withStateLock(dir, () => {
        if (read(join(dir, doc))?.token === token) rmSync(join(dir, doc), { force: true });
      });
    } catch (error) {
      failed(error);
    }
  };
  return {
    claim(doc, rank) {
      try {
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        start ??= processStart(process.pid);
        return withStateLock(dir, () => {
          const path = join(dir, doc);
          const holder = read(path);
          const mine = holder?.token === token;
          if (holder !== undefined && !mine && rank <= holder.rank && alive(holder)) return false;
          if (!mine || holder.rank !== rank) {
            writeFileSync(path, JSON.stringify({ pid: process.pid, token, start, rank }), { mode: 0o600 });
          }
          claimed.add(doc);
          return true;
        });
      } catch (error) {
        failed(error);
        return true;
      }
    },
    holds(doc) {
      const holder = read(join(dir, doc));
      return holder === undefined || holder.token === token || !alive(holder);
    },
    release,
    releaseAll() {
      for (const doc of claimed) release(doc);
    },
  };
}
