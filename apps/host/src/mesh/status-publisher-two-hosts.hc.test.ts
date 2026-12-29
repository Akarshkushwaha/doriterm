import { HcConnection } from "@doriface/client";
import { type JsonValue, MESH_STATUS_DOC, type MeshStatus } from "@doriface/protocol";
import { expect, test } from "bun:test";
import { createHcSession } from "../testing/hc-session.ts";
import { meshFixture } from "../testing/mesh-fixture.ts";
import { spawnHcLink } from "./hc-machines.ts";
import { publishMeshStatusOnCore } from "./status-publisher.ts";
import { meshStatus } from "./status.ts";

const NOW = new Date("2026-11-03T12:00:00.000Z");
const status = meshStatus(meshFixture(NOW).sources, NOW);
const other: MeshStatus = { ...status, self: "the-other-host" };

/** Short enough that several ticks of both hosts pass inside the quiet window. */
const TICK = 100;
const QUIET_MS = 1_000;

async function read(session: ReturnType<typeof createHcSession>): Promise<{ value: JsonValue; version: number }> {
  const link = spawnHcLink({ hc: session.hc, session: session.name, env: session.env });
  const core = await HcConnection.open(link);
  try {
    return await core.call("doc.get", { name: MESH_STATUS_DOC });
  } finally {
    core.close();
    link.close();
  }
}

test("two hosts left idle on one core stop writing, and the second takes over once the first stops (#5583)", async () => {
  const session = createHcSession("dh-two-hosts");
  const target = { hc: session.hc, session: session.name, env: session.env };
  const start = (own: MeshStatus) =>
    publishMeshStatusOnCore(
      target,
      () => own,
      own.self,
      () => {},
      undefined,
      TICK,
    );
  const first = start(status);
  await first.settled();
  const second = start(other);
  try {
    await second.settled();
    await Bun.sleep(QUIET_MS);
    const settled = await read(session);
    await Bun.sleep(QUIET_MS);
    expect(await read(session)).toEqual(settled);
    expect(settled.value).toMatchObject({ self: status.self });
    expect(settled.version).toBe(1);

    await first.stop();
    await second.tick();
    expect((await read(session)).value).toMatchObject({ self: other.self });
  } finally {
    await first.stop();
    await second.stop();
    await session.dispose();
  }
});

test("a writer that answers every restore, as a host without leases does, is answered three times (#5583)", async () => {
  const session = createHcSession("dh-old-host");
  const target = { hc: session.hc, session: session.name, env: session.env };
  const publisher = publishMeshStatusOnCore(
    target,
    () => status,
    status.self,
    () => {},
    undefined,
    3_600_000,
  );
  const link = spawnHcLink(target);
  const core = await HcConnection.open(link);
  try {
    await publisher.settled();
    await Bun.sleep(200);
    /** Writes over the host's status `rounds` times; how many of those it put back. */
    const overwrite = async (rounds: number): Promise<number> => {
      if (rounds === 0) return 0;
      const { version } = await core.call("doc.get", { name: MESH_STATUS_DOC });
      await core.call("doc.set", { name: MESH_STATUS_DOC, value: { self: other.self, rounds }, version });
      await Bun.sleep(200);
      const after = await core.call("doc.get", { name: MESH_STATUS_DOC });
      return (Bun.deepEquals(after.value, status) ? 1 : 0) + (await overwrite(rounds - 1));
    };
    expect(await overwrite(6)).toBe(3);
  } finally {
    core.close();
    link.close();
    await publisher.stop();
    await session.dispose();
  }
});
