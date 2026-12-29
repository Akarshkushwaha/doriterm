import type { Terminal } from "./__generated__/hc-api.ts";

/**
 * Names that say a terminal is no agent's own: the app opens a person's as `opened-<hex>`, and one that goes on for
 * another (`restored-`, `moved-`, `mv-`) may go on for a person's.
 */
const NOT_AN_AGENTS = /^(?:opened|restored|moved|mv)-/;
/** The name Doriterm's own tools give a terminal an agent starts without one. */
const AN_AGENTS = /^spawned-/;
const SHELL = /(?:^|[\\/])(?:\w*sh|powershell|nu|ion|cmd)(?:\.exe)?$/i;
/** What makes a shell run one command instead of opening for a person: `-c`, `-lc`, `/c`, `-Command`. */
const ONE_COMMAND = /^(?:-[a-z]*c|\/c|-command)$/i;
/** The host's own command that starts a lost program again (apps/host/src/resume). */
const RESUMED = "resume-exec";

/**
 * Whether this may be what stands in for a terminal whose program was lost. The core puts the machine's bare shell in
 * its place and a host its own command, both under the old name, and what the start said is gone. `keep` does not tell
 * the two apart from a new one: any call may turn it off.
 */
const mayStandIn = ([program = "", ...rest]: Terminal["argv"]): boolean =>
  rest.includes(RESUMED) || program === "" || (SHELL.test(program) && !rest.some((word) => ONE_COMMAND.test(word)));

/** What the core fixes when a terminal starts, as far as it tells who started it. */
export type StartFacts = Pick<Terminal, "name" | "parent" | "template" | "argv">;

/**
 * Whether an agent, or a program, started this terminal. The core records nobody as its opener, so this goes by what it
 * fixes at the start and shows in `terminal.get`: another terminal started it (`parent`), or its starter gave it a name
 * of its own. An app before this one gave a person's template the template's name, which therefore says nothing. Labels
 * are no proof: any call may change them. What none of this tells is not an agent's.
 */
export function openedByAgent({ name, parent, template, argv }: StartFacts): boolean {
  const own = name ?? "";
  if (NOT_AN_AGENTS.test(own)) return false;
  if ((parent ?? "") !== "" || AN_AGENTS.test(own)) return true;
  return own !== "" && own !== template && !mayStandIn(argv);
}
