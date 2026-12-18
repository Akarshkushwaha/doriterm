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

/** The `doriterm` skill: the one the MCP server attaches as resources. */
export const BUNDLED_SKILL: SkillBundle = BUNDLED_SKILLS[0] ?? bundle("doriterm", []);
