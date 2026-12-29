import type { Terminal } from "./__generated__/hc-api.ts";

/**
 * Names that say a terminal is no agent's own: the app opens a person's as `opened-<hex>`, and one that goes on for
 * another (`restored-`, `moved-`, `mv-`) may go on for a person's.
 */
const NOT_AN_AGENTS = /^(?:opened|restored|moved|mv)-/;
const SHELL = /(?:^|[\\/])(?:\w*sh|powershell|nu|ion|cmd)(?:\.exe)?$/i;

/**
 * Whether the core may have brought this terminal back in place: it does so for a kept one whose program was lost, as this
 * machine's bare shell under the old name, and drops the template. What the start said is then gone.
 */
const mayBeRecovered = ({ keep, argv: [program = "", ...rest] }: Pick<Terminal, "keep" | "argv">): boolean =>
  keep === true && SHELL.test(program) && rest.every((word) => word.startsWith("-"));

/** What the core fixes when a terminal starts, as far as it tells who started it. */
export type StartFacts = Pick<Terminal, "name" | "parent" | "template" | "keep" | "argv">;

/**
 * Whether an agent, or a program, started this terminal. The core records nobody as its opener, so this goes by three
 * facts it fixes at the start and shows in `terminal.get`: another terminal started it (`parent`), or its starter gave it
 * a name of its own. The app gives a template it starts the template's name, which therefore says nothing. Labels are no
 * proof: any call may change them. What none of this tells is not an agent's.
 */
export function openedByAgent(terminal: StartFacts): boolean {
  const { name, parent, template } = terminal;
  const own = name ?? "";
  if (NOT_AN_AGENTS.test(own)) return false;
  return (parent ?? "") !== "" || (own !== "" && own !== template && !mayBeRecovered(terminal));
}
