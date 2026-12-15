import { atLeast, filterConfig, type GitVersion, type ScopedEntry } from "./git-config-scopes.ts";
import { GIT_TIMED_OUT, type GitConfigOverride, type GitEnv, type RunGit } from "./git-run.ts";
import { populatedSubmodules } from "./git-submodules.ts";

/** How a read of one directory runs `git status` so that no program its repositories' own config names starts. */
export interface GitGuard {
  readonly overrides: readonly GitConfigOverride[];
  /** Leave changes inside submodules out (`--ignore-submodules=dirty`): too many to cover, or a git too old to. */
  readonly ignoreSubmodulesDirty: boolean;
  /** `--no-renames`: rename detection is what would need a partial clone's missing blobs. */
  readonly noRenames: boolean;
}

/** The first git whose submodule `status` children keep the parent's `-c` settings (checked against 2.17.1). */
export const SUBMODULE_C_PROPAGATES: GitVersion = [2, 17];
/** `status --no-renames` arrived in git 2.18. */
const NO_RENAMES: GitVersion = [2, 18];
/** GIT_CONFIG_COUNT, the only way to set a key `-c` cannot carry, arrived in git 2.31. */
const CONFIG_COUNT: GitVersion = [2, 31];

const COMMANDS = ["clean", "smudge", "process"] as const;

/** What `git lfs install` (with or without --local, --skip-smudge) writes: fixed verbs of git-lfs found on PATH. */
const GIT_LFS_FORMS: ReadonlySet<string> = new Set([
  "git-lfs clean -- %f",
  "git-lfs smudge -- %f",
  "git-lfs smudge --skip -- %f",
  "git-lfs filter-process",
  "git-lfs filter-process --skip",
]);

const GIT_CRYPT_FORM = /^"?(?:[^"]*[\\/])?git-crypt(?:\.exe)?"? (clean|smudge)$/;

/**
 * The command a repository-scope filter value is run as when it is a known tool's own form: git-lfs's as written, or
 * git-crypt's rewritten to the git-crypt this host finds on its PATH. Anything else is undefined, so it never runs.
 */
export function canonical(value: string, env: GitEnv): string | undefined {
  if (GIT_LFS_FORMS.has(value)) return value;
  const verb = GIT_CRYPT_FORM.exec(value)?.[1];
  if (verb === undefined) return undefined;
  const found = Bun.which("git-crypt", { PATH: env["PATH"] ?? "" });
  return found === null || found.includes('"') ? undefined : `"${found}" ${verb}`;
}

/** `filter.<driver>.<name>` split into its driver (which may hold dots) and name. */
function filterKey(key: string): { readonly driver: string; readonly name: string } | undefined {
  if (!key.startsWith("filter.")) return undefined;
  const last = key.lastIndexOf(".");
  return last <= "filter.".length
    ? undefined
    : { driver: key.slice("filter.".length, last), name: key.slice(last + 1) };
}

/** The overrides that leave every repository-scope filter command canonical, the user's own, or empty. */
export function overridesFor(entries: readonly ScopedEntry[], env: GitEnv): GitConfigOverride[] {
  const own = new Map<string, Map<string, Set<string>>>();
  const users = new Map<string, string>();
  let lfsExtension = false;
  for (const entry of entries) {
    if (!entry.protected && entry.key.startsWith("lfs.extension.")) lfsExtension = true;
    const parsed = filterKey(entry.key);
    if (parsed === undefined) continue;
    if (entry.protected) users.set(entry.key, entry.value);
    else if (["required", ...COMMANDS].includes(parsed.name)) {
      const names = own.get(parsed.driver) ?? new Map<string, Set<string>>();
      names.set(parsed.name, (names.get(parsed.name) ?? new Set()).add(entry.value));
      own.set(parsed.driver, names);
    }
  }
  // An extension git-lfs would run on `clean` is named by the repository: git-lfs itself does not run for it.
  if (lfsExtension) own.set("lfs", new Map(COMMANDS.map((name) => [name, new Set([""])])));
  const overrides: GitConfigOverride[] = [];
  for (const [driver, names] of own) {
    const silenced = lfsExtension && driver === "lfs";
    let emptied = false;
    for (const name of COMMANDS) {
      const values = names.get(name);
      if (values === undefined) continue;
      const key = `filter.${driver}.${name}`;
      // One form for every repository that sets it, or none: which repository set it never decides what runs.
      const forms = new Set([...values].map((value) => canonical(value, env)));
      const [form] = forms.size === 1 ? forms : [undefined];
      const value = silenced ? "" : (form ?? users.get(key) ?? "");
      overrides.push([key, value]);
      emptied ||= value === "";
    }
    if (emptied) overrides.push([`filter.${driver}.required`, "false"]);
  }
  return overrides;
}

const versions = new Map<string, Promise<GitVersion | undefined>>();

/** The git on `env`'s PATH, as `git version` names it; asked once per PATH. */
function gitVersion(run: RunGit, dir: string, env: GitEnv): Promise<GitVersion | undefined> {
  const path = env["PATH"] ?? "";
  const known = versions.get(path);
  if (known !== undefined) return known;
  const asked = run(dir, ["version"]).then((text) => {
    const found = typeof text === "string" ? /git version (\d+)\.(\d+)/.exec(text) : null;
    // An answer that names no version is asked again next time rather than kept.
    if (found === null) versions.delete(path);
    return found === null ? undefined : ([Number(found[1]), Number(found[2])] as const);
  });
  versions.set(path, asked);
  return asked;
}

/**
 * The guard for reading `dir`: overrides for its repository and every populated submodule below it, `GIT_TIMED_OUT`
 * when a read was too slow, or undefined when no override can reach git (a git too old to carry such a key).
 */
export async function guardFor(
  dir: string,
  run: RunGit,
  env: GitEnv,
): Promise<GitGuard | undefined | typeof GIT_TIMED_OUT> {
  const version = await gitVersion(run, dir, env);
  const noRenames = version === undefined || atLeast(version, NO_RENAMES);
  const top = await run(dir, ["rev-parse", "--show-toplevel"]);
  if (top === GIT_TIMED_OUT) return top;
  if (top === undefined || top.trim() === "") return { overrides: [], ignoreSubmodulesDirty: false, noRenames };
  const submodules = await populatedSubmodules(top.trim(), run);
  if (submodules === GIT_TIMED_OUT) return submodules;
  const entries: ScopedEntry[] = [];
  for (const repo of [top.trim(), ...submodules.repos]) {
    // oxlint-disable-next-line no-await-in-loop -- each repository's config is read on its own
    const config = await filterConfig(repo, run, version);
    if (config === GIT_TIMED_OUT) return config;
    entries.push(...config);
  }
  const overrides = overridesFor(entries, env);
  if (overrides.some(([key]) => key.includes("=")) && !atLeast(version, CONFIG_COUNT)) return undefined;
  const oldGit = !atLeast(version, SUBMODULE_C_PROPAGATES) && submodules.repos.length > 0;
  return { overrides, ignoreSubmodulesDirty: submodules.capped || oldGit, noRenames };
}
