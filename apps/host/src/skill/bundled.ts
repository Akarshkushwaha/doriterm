import { HOST_VERSION } from "../host-types.ts";
import type { SkillBundle } from "./agent-skill.ts";
import { readSkillSource } from "./bundle-macro.ts" with { type: "macro" };
import { stampSkill } from "./skill-version.ts";

const bundle = (name: string, files: ReturnType<typeof readSkillSource>): SkillBundle => ({
  name,
  version: HOST_VERSION,
  files: stampSkill(files, HOST_VERSION),
});

/**
 * The skills this host build carries, as they were when it was built, each stamped with the host's version:
 * `skills/doriterm`, the hc command line and the Doriterm SDK in one skill.
 */
export const BUNDLED_SKILLS: readonly SkillBundle[] = [bundle("doriterm", readSkillSource("doriterm"))];

/**
 * Skills an older host carried and this one no longer does, because another bundled skill now holds their content:
 * `doriterm-ultimate` (the SDK) lives in `doriterm` since #4339. A copy an older host wrote is removed on install.
 */
export const RETIRED_SKILLS: readonly string[] = ["doriterm-ultimate"];

/** The `doriterm` skill: the one the MCP server attaches as resources. */
export const BUNDLED_SKILL: SkillBundle = BUNDLED_SKILLS[0] ?? bundle("doriterm", []);
