import { GIT_TIMED_OUT, type RunGit } from "./git-run.ts";

export type GitVersion = readonly [major: number, minor: number];

export const atLeast = (version: GitVersion | undefined, wanted: GitVersion): boolean =>
  version !== undefined && (version[0] > wanted[0] || (version[0] === wanted[0] && version[1] >= wanted[1]));

/** The keys a repository's filter drivers (and git-lfs's extensions) are configured under. */
const FILTER_KEYS = "^(filter|lfs\\.extension)\\.";

/** Git's protected configuration: what the user set, as opposed to what a repository carries in its own files. */
const PROTECTED_SCOPES: ReadonlySet<string> = new Set(["system", "global", "command"]);

export interface ScopedEntry {
  readonly key: string;
  readonly value: string;
  /** True for system, global and command-line config; false for the repository's own (local, worktree). */
  readonly protected: boolean;
}

/** `<key>\n<value>` (or a bare `<key>` for a valueless entry), as `git config --null` prints one entry. */
function entryOf(record: string, scope: string): ScopedEntry {
  const newline = record.indexOf("\n");
  return {
    key: newline === -1 ? record : record.slice(0, newline),
    value: newline === -1 ? "" : record.slice(newline + 1),
    protected: PROTECTED_SCOPES.has(scope),
  };
}

/** What `git config --null --show-scope --get-regexp` prints: `<scope>\0<key>\n<value>\0`, record after record. */
export function parseScopedConfig(text: string): ScopedEntry[] {
  const fields = text.split("\0");
  const entries: ScopedEntry[] = [];
  for (let at = 0; at + 1 < fields.length; at += 2) {
    const scope = fields[at] ?? "";
    const record = fields[at + 1] ?? "";
    if (scope === "" || record === "") continue;
    entries.push(entryOf(record, scope));
  }
  return entries;
}

/** `--show-scope` arrived in git 2.26; before it, each scope is read on its own. */
const SHOW_SCOPE: GitVersion = [2, 26];

/**
 * A repository's filter-related config with the scope each entry came from, following includes (`--local` alone
 * would not). Exit 1 (nothing matched) and an unreadable config are no entries: `status` fails on the latter by itself.
 */
export async function filterConfig(
  repo: string,
  run: RunGit,
  version: GitVersion | undefined,
): Promise<ScopedEntry[] | typeof GIT_TIMED_OUT> {
  if (atLeast(version, SHOW_SCOPE)) {
    const text = await run(repo, ["config", "--null", "--includes", "--show-scope", "--get-regexp", FILTER_KEYS]);
    if (text === GIT_TIMED_OUT) return text;
    return text === undefined ? [] : parseScopedConfig(text);
  }
  const entries: ScopedEntry[] = [];
  for (const scope of ["system", "global", "local", "worktree"]) {
    // oxlint-disable-next-line no-await-in-loop -- one scope after another keeps git's own order of precedence
    const text = await run(repo, ["config", "--null", "--includes", `--${scope}`, "--get-regexp", FILTER_KEYS]);
    if (text === GIT_TIMED_OUT) return text;
    for (const record of (text ?? "").split("\0")) if (record !== "") entries.push(entryOf(record, scope));
  }
  return entries;
}
