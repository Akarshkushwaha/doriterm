// `files.glob` and `files.grep` of the unified dialect (#24, section 4), one implementation for
// every SDK here: a POSIX sh script each, run by the SDK's own machine call, read the same way.
import type { Fail } from "./kinds.ts";
import { checkOptions } from "./refusals.ts";
import { pathArg, quote } from "./shell-words.ts";

const MAGIC = /[*?[{]/;

/** The most matches one glob or grep returns, as bunshin's fs ops. */
export const SEARCH_LIMIT = 10_000;

export type SearchOptions = { readonly limit?: number };

/** What one run of a search script gave back. */
export type Searched = {
  readonly code: number | undefined;
  readonly bytes: Uint8Array;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
  readonly truncated: boolean;
  readonly ms: number;
};

/** Runs a POSIX sh script on the machine with the longest limit its core allows. */
export type RunScript = (script: string) => Promise<Searched>;

export type GrepMatch = {
  readonly path: string;
  readonly byteOffset: number;
  readonly snippet: string;
  readonly utf8Lossy: boolean;
};

export type Globbed = {
  readonly pattern: string;
  readonly matches: readonly string[];
  readonly truncated: boolean;
};

/** A file or folder below the path that the search could not read, and why. */
export type Unread = { readonly path: string; readonly reason: string };

export type Grepped = {
  readonly path: string;
  readonly matches: readonly GrepMatch[];
  readonly truncated: boolean;
  /** What could not be searched (no permission, or gone meanwhile); absent when everything was. */
  readonly unread?: readonly Unread[];
};

const literalBase = (pattern: string): string => {
  const parts = pattern.split("/");
  const first = parts.findIndex((part) => MAGIC.test(part));
  const base = (first < 0 ? parts.slice(0, -1) : parts.slice(0, first)).join("/");
  return base === "" ? (pattern.startsWith("/") ? "/" : ".") : base;
};

/**
 * How deep below `base` a pattern can match, so a listing of `dir/*.ts` does not spend hc's output cap
 * on what lies below `dir`'s own folders. Undefined without a bound: `**`, or a negated pattern.
 */
const depthBelow = (base: string, pattern: string): number | undefined => {
  if (pattern.includes("**") || pattern.startsWith("!")) return undefined;
  const parts = (path: string): number =>
    path.split("/").filter((part) => part !== "" && part !== ".").length;
  // A slash inside braces counts too, which can only make the bound too large.
  return Math.max(1, parts(pattern) - parts(base));
};

/** The complete lines of a reply hc may have cut: a cut leaves its last line partial. */
const wholeLines = (output: string, cut: boolean, separator: string): readonly string[] => {
  const lines = output.split(separator);
  const complete = cut ? lines.slice(0, -1) : lines;
  return complete.filter((line) => line !== "");
};

export const glob = async (
  fail: Fail,
  run: RunScript,
  pattern: string,
  options: SearchOptions = {},
): Promise<Globbed> => {
  checkOptions(fail, "files.glob", options, ["limit"]);
  const limit = options.limit ?? SEARCH_LIMIT;
  // A trailing slash asks for folders, as in a shell; the folder part is what names the base.
  const foldersOnly = pattern.length > 1 && pattern.endsWith("/");
  const base = literalBase(foldersOnly ? pattern.replace(/\/+$/, "") : pattern);
  const depth = depthBelow(base, pattern);
  const bound = depth === undefined ? "" : ` -maxdepth ${depth}`;
  // Folders are listed with a trailing slash so a pattern can tell them from files. -H enters a base
  // that is a link, and no link below it.
  const found = await run(
    `find -H ${pathArg(base)} -mindepth 1${bound} \\( -type d -exec printf '%s/\\n' {} + \\) -o -print 2>/dev/null`,
  );
  if (found.timedOut) {
    throw fail(
      "timeout",
      "timed_out",
      `glob ${pattern} timed out after ${found.ms} ms before the listing finished`,
      "start the pattern from a narrower folder than the one it searched",
    );
  }
  // find names entries under "." as "./name"; a pattern without a folder part has no "./".
  const unprefixed = base === "." && !pattern.startsWith("./");
  const matcher = new Bun.Glob(pattern);
  const all = wholeLines(found.stdout, found.truncated, "\n")
    .map((path) => (unprefixed && path.startsWith("./") ? path.slice(2) : path))
    .filter((path) => !foldersOnly || path.endsWith("/"))
    .map((path) => (foldersOnly ? path : path.replace(/\/$/, "")))
    .filter((path) => matcher.match(path))
    .toSorted();
  return {
    pattern,
    matches: all.slice(0, limit),
    truncated: all.length > limit || found.truncated,
  };
};

const GREP_FAILED = 2;
/** grep said 2: some of what it searched could not be read, and it went on with the rest. */
const GREP_PARTLY = 3;
/** The most messages about unreadable files one grep sends back. */
const UNREAD_LIMIT = 1000;

/** `grep: <path>: <reason>` lines as what they say; a closed pipe is the line cap's own doing. */
const unreadIn = (stderr: string): readonly Unread[] =>
  stderr.split("\n").flatMap((line): Unread[] => {
    const said = /^\S*grep: (.+): (.+)$/.exec(line.trim());
    const [path, reason] = [said?.[1], said?.[2]];
    if (path === undefined || reason === undefined || path === "write error") return [];
    return [{ path, reason }];
  });

const grepFailure = (fail: Fail, path: string, ran: Searched): Error => {
  const said = ran.stderr.trim().split("\n").at(-1) || `grep exited ${ran.code ?? "by signal"}`;
  return /no such file/i.test(said)
    ? fail(
        "not_found",
        "not_found",
        `no such path: ${path}`,
        "files.list(folder) shows what is in its folder",
      )
    : fail(
        "failed",
        "grep_failed",
        said,
        "the message is what grep said; check the pattern is an extended regex",
      );
};

export const grep = async (
  fail: Fail,
  run: RunScript,
  path: string,
  pattern: string,
  options: SearchOptions = {},
): Promise<Grepped> => {
  checkOptions(fail, "files.grep", options, ["limit"]);
  const limit = options.limit ?? SEARCH_LIMIT;
  const [regex, where, most] = [quote(pattern), pathArg(path), limit + 1];
  // The pattern and the path given are tried first: they alone fail the call. grep's own status is
  // kept apart from the line cap: 0 found, 1 none, 2 something it could not read, 141 the cap closed
  // its pipe (2 with a write error where SIGPIPE is ignored). It writes each match at once and at most the cap's worth per file, so it ends there.
  const ran = await run(
    [
      `grep -E -e ${regex} </dev/null >/dev/null; [ $? -le 1 ] || exit ${GREP_FAILED}`,
      `ls -Ld -- ${where} >/dev/null || exit ${GREP_FAILED}`,
      "exec 4>&1",
      `rc=$( { { { grep -rIHb --null --line-buffered -m ${most} -E -e ${regex} -- ${where}; echo $? >&3; } | sed ${most}q >&4; } 2>&1 | sed -n '1,${UNREAD_LIMIT}p' >&2; } 3>&1 )`,
      `case "$rc" in 0|1|141) ;; 2) exit ${GREP_PARTLY} ;; *) exit ${GREP_FAILED} ;; esac`,
    ].join("\n"),
  );
  if (ran.timedOut)
    throw fail(
      "timeout",
      "timed_out",
      `grep timed out after ${ran.ms} ms`,
      "grep a narrower folder, or glob for the files first",
    );
  const unread = ran.code === GREP_PARTLY ? unreadIn(ran.stderr) : [];
  const strict = new TextDecoder("utf-8", { fatal: true });
  const lines = wholeLines(ran.stdout, ran.truncated, "\n");
  const readNothing = lines.length === 0 && unread.length === 1 && unread[0]?.path === path;
  const unexplained = unread.length === 0 && lines.length <= limit;
  if (ran.code !== 0 && (ran.code !== GREP_PARTLY || readNothing || unexplained))
    throw grepFailure(fail, path, ran);
  const raw = Buffer.from(ran.bytes).toString("latin1").split("\n");
  const matches = lines.slice(0, limit).flatMap((line, index): GrepMatch[] => {
    const hit = /^([^\0]*)\0(\d+):(.*)$/s.exec(line);
    if (hit === null) return [];
    const original = Buffer.from(raw[index] ?? "", "latin1");
    let utf8Lossy = false;
    try {
      strict.decode(original);
    } catch {
      utf8Lossy = true;
    }
    return [{ path: hit[1] ?? "", byteOffset: Number(hit[2]), snippet: hit[3] ?? "", utf8Lossy }];
  });
  return {
    path,
    matches,
    truncated: lines.length > limit || ran.truncated,
    ...(unread.length === 0 ? {} : { unread }),
  };
};
