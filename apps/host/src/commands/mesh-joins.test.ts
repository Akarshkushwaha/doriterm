import { MAX_MESH_NOTICES } from "@doriface/protocol";
import { fingerprintOf } from "@doriface/crypto";
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { IDLE_MESH_HOOKS } from "../mesh/host-hooks.ts";
import { storedMeshStatus } from "../mesh/status-store.ts";
import { formatMeshStatus } from "../mesh/status-text.ts";
import { machine, MeshFixture } from "../testing/mesh-history.ts";
import { meshCommand } from "./mesh.ts";

let dir = "";
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const scratch = (): string => (dir = mkdtempSync(join(tmpdir(), "dh-joins-")));

async function joins(): Promise<{ readonly code: number; readonly lines: readonly string[] }> {
  let text = "";
  const code = await meshCommand(["joins", "--state-dir", dir], (chunk) => void (text += chunk));
  return { code, lines: text.trimEnd().split("\n") };
}

test("mesh joins lists every join of the last 7 days, also those past the newest that status shows", async () => {
  const founder = machine("studio");
  const mesh = new MeshFixture(scratch(), founder);
  const joiners = Array.from({ length: MAX_MESH_NOTICES + 5 }, (_, index) => machine(`box-${index}`));
  mesh.admitAll(founder, joiners);
  const { code, lines } = await joins();
  expect(code).toBe(0);
  expect(lines).toHaveLength(joiners.length);
  for (const [index, joiner] of joiners.entries()) {
    expect(lines[index]).toContain(`new member: ${joiner.name} joined via studio, admitted by studio, `);
    expect(lines[index]).toContain(fingerprintOf(joiner.identity.noise.publicKey));
  }
  // The status leaves the oldest out, and says where every one is.
  const status = storedMeshStatus(mesh.store, founder.identity, IDLE_MESH_HOOKS);
  const shown = status === undefined ? "" : formatMeshStatus(status);
  expect(shown).not.toContain("new member: box-0 ");
  expect(shown).toContain("and 5 more new members in the last 7 days\nto see every one: doriface-host mesh joins\n");
});

test("mesh joins says when nobody joined, when joins may be missing, and when the host is in no mesh", async () => {
  scratch();
  expect(await joins()).toEqual({ code: 1, lines: ["this host is in no mesh"] });
  const founder = machine("studio");
  const mesh = new MeshFixture(dir, founder);
  expect(await joins()).toEqual({ code: 0, lines: ["nobody joined in the last 7 days"] });
  mesh.admit(founder, machine("laptop"));
  writeFileSync(join(dir, "mesh-joins.json"), "{not json");
  const { code, lines } = await joins();
  expect([code, lines]).toEqual([1, ["joins may be missing here: this host's record of new members was damaged"]]);
});
