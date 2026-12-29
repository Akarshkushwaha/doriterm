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

/** Long enough that only the ticks the test asks for run, besides those a doc event asks for. */
const NEVER = 3_600_000;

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

test("two hosts ticking on one core write the status once, and the second takes over once the first stops (#5583)", async () => {
  const session = createHcSession("dh-two-hosts");
  const target = { hc: session.hc, session: session.name, env: session.env };
  const start = (own: MeshStatus) =>
    publishMeshStatusOnCore(
      target,
      () => own,
      own.self,
      () => {},
      undefined,
      NEVER,
    );
  const first = start(status);
  await first.settled();
  const second = start(other);
  try {
    await second.settled();
    await first.tick();
    await second.tick();
    await first.tick();
    await second.tick();
    const settled = await read(session);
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
