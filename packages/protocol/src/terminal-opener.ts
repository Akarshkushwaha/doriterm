import type { Terminal } from "./__generated__/hc-api.ts";

/**
 * Names that say a terminal is no agent's own: the app opens a person's as `opened-<hex>`, and one that goes on for
 * another (`restored-`, `moved-`, `mv-`) may go on for a person's.
 */
const NOT_AN_AGENTS = /^(?:opened|restored|moved|mv)-/;

/**
 * Whether an agent, or a program, started this terminal. The core records nobody as its opener, so this goes by three
 * facts it fixes at the start and shows in `terminal.get`: another terminal started it (`parent`), or its starter gave it
 * a name of its own. The app gives a template it starts the template's name, which therefore says nothing. Labels are no
 * proof: any call may change them. What none of this tells is not an agent's.
 */
export function openedByAgent({ name, parent, template }: Pick<Terminal, "name" | "parent" | "template">): boolean {
  const own = name ?? "";
  if (NOT_AN_AGENTS.test(own)) return false;
  return (parent ?? "") !== "" || (own !== "" && own !== template);
}
