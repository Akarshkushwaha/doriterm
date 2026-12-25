import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  processBootAtMs,
  processRunning,
  processStartedAtMs as readProcessStartedAtMs,
} from "../resume/process-facts.ts";
import { isRecord } from "../state/files.ts";

/** How far apart two boot instants may be and still be the same boot (omo's own tolerance). */
export const BOOT_TOLERANCE_MS = 120_000;
/** How far apart a recorded and an observed process start may be and still be the same process (omo's own tolerance). */
export const PROCESS_START_TOLERANCE_MS = 3_000;

/** The OS answers the holder check asks about a pid. Tests may replace one; the defaults use this host's process probes. */
export interface OmoSessionProbe {
  readonly bootAtMs: () => Promise<number>;
  readonly startedAtMs: (pid: number) => Promise<number | undefined>;
  readonly running: (pid: number) => Promise<boolean>;
}

const DEFAULT_PROBE: OmoSessionProbe = {
  bootAtMs: () => processBootAtMs(),
  startedAtMs: (pid) => readProcessStartedAtMs(pid),
  running: (pid) => processRunning(pid),
};

/** The identity fields an omo holder record carries; the rest of the record is the session's own. */
interface HolderRecord {
  readonly pid: number;
  readonly bootAtMs: number;
  readonly processStartedAtMs: number;
}

function holderRecord(text: string): HolderRecord | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(value)) return undefined;
  const { pid, bootAtMs, processStartedAtMs } = value;
  if (typeof pid !== "number" || !Number.isSafeInteger(pid) || pid <= 0) return undefined;
  if (typeof bootAtMs !== "number" || !Number.isFinite(bootAtMs)) return undefined;
  if (typeof processStartedAtMs !== "number" || !Number.isFinite(processStartedAtMs)) return undefined;
  return { pid, bootAtMs, processStartedAtMs };
}

/** Entry names of a directory, or none when it is absent or cannot be read. */
async function names(dir: string): Promise<readonly string[]> {
  try {
    return await readdir(dir);
  } catch {
    return [];
  }
}

async function readHolder(path: string): Promise<HolderRecord | undefined> {
  try {
    return holderRecord(await readFile(path, "utf8"));
  } catch {
    return undefined;
  }
}

/** Tests the items one after another and settles true on the first that does; stops there, never starting the rest. */
async function anySequential<T>(items: readonly T[], test: (item: T) => Promise<boolean>, index = 0): Promise<boolean> {
  const item = items[index];
  if (item === undefined) return false;
  if (await test(item)) return true;
  return anySequential(items, test, index + 1);
}

/**
 * Whether an omo session is open for the agent directory `agentDir`: a holder record under
 * `<agentDir>/sessions/<project>/session-holders/<session>/<pid>.json` names a process that is still running, on this
 * boot (120 s tolerance), that started when the record says (3 s tolerance). A living pid whose start time cannot be
 * read counts as open; an unreadable or malformed record does not. Read-only: nothing in omo's folders is changed.
 * Only sessions inside this agent directory are seen: `--no-session` and a session directory elsewhere are not.
 */
export async function omoSessionOpen(agentDir: string, probe: Partial<OmoSessionProbe> = {}): Promise<boolean> {
  const { bootAtMs, startedAtMs, running } = { ...DEFAULT_PROBE, ...probe };
  let boot: number | undefined;
  const bootInstant = async (): Promise<number> => (boot ??= await bootAtMs());
  const holds = async (path: string): Promise<boolean> => {
    const record = await readHolder(path);
    if (record === undefined) return false;
    if (!(await running(record.pid))) return false;
    if (Math.abs((await bootInstant()) - record.bootAtMs) > BOOT_TOLERANCE_MS) return false;
    const started = await startedAtMs(record.pid).catch(() => undefined);
    if (started !== undefined) return Math.abs(started - record.processStartedAtMs) <= PROCESS_START_TOLERANCE_MS;
    // A living pid whose start could not be read is taken as the same process, unless it ended meanwhile.
    return running(record.pid);
  };
  const projects = await names(join(agentDir, "sessions"));
  return anySequential(projects, async (project) => {
    const root = join(agentDir, "sessions", project, "session-holders");
    return anySequential(await names(root), async (session) => {
      const dir = join(root, session);
      const files = (await names(dir)).filter((name) => name.endsWith(".json"));
      return anySequential(files, (name) => holds(join(dir, name)));
    });
  });
}
