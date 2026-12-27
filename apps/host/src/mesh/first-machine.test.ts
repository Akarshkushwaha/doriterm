import { generateX25519 } from "@doriface/crypto";
import { afterEach, describe, expect, test } from "bun:test";
import { DeviceStore } from "../state/devices.ts";
import { SHORT_OFFER_TTL_MS } from "../state/first-device.ts";
import { failure, inviteDeps, joinerContext, removeSides, runJoin, type Side, side } from "../testing/join-harness.ts";
import { hostMesh, removeHostMeshes } from "../testing/host-mesh-harness.ts";
import { passOf } from "../testing/passes.ts";
import { PendingJoins } from "./pending-joins.ts";

afterEach(() => {
  removeSides();
  removeHostMeshes();
});

function opened() {
  const pending = new PendingJoins();
  pending.setAuto(passOf("one-line"), Date.now() + 60_000);
  return pending;
}
const joinOn = (deps: ReturnType<typeof inviteDeps>, inviter: Side, joiner: Side) =>
  runJoin(deps, joinerContext(joiner, inviter), joiner.m.identity.noise.publicKey);

describe("a machine's invite that asks nobody is decided on again as it is claimed", () => {
  test("of two machines at once one comes in without a question, and the other does not come in", async () => {
    const [a, b, c] = [side("alpha"), side("beta"), side("gamma")];
    const deps = inviteDeps(a, opened());
    const runs = [joinOn(deps, a, b), joinOn(deps, a, c)];
    const ended = await Promise.all(runs.map(({ joined }) => failure(joined)));
    expect(ended.filter((said) => said === "resolved")).toHaveLength(1);
    expect(ended.filter((said) => said.includes("another device was connected first"))).toHaveLength(1);
    expect(a.mesh.authorizeIndex()?.memberCount).toBe(2);
  });

  test.each<[string, (a: Side) => DeviceStore]>([
    [
      "a device that came since it was opened",
      ({ dir }) => {
        const devices = new DeviceStore(dir);
        devices.add(generateX25519().publicKey, "phone");
        return devices;
      },
    ],
    [
      "another process that writes the record now",
      ({ dir }) => Object.assign(new DeviceStore(dir), { whileFree: () => undefined }),
    ],
  ])("%s has the owner asked", async (_, devicesOf) => {
    const [a, b] = [side("alpha"), side("beta")];
    const pending = opened();
    const run = joinOn({ ...inviteDeps(a, pending), devices: devicesOf(a) }, a, b);
    const join = await pending.next();
    expect(join).toMatchObject({ kind: "machine", name: "beta" });
    expect(a.mesh.authorizeIndex()?.memberCount ?? 1).toBe(1);
    pending.decide(join.nonce, true, join.code);
    await run.joined;
    expect(a.logs).toContain("mesh: asking the owner about this machine: it is not certain to be the first");
  });

  test("it asks nobody for two minutes, and then asks for as long as the invite lives; a script's never asks", async () => {
    const host = hostMesh().create();
    const before = Date.now();
    const offer = await host.pair(passOf("one-line"));
    const at = (ms: number) => host.pending.auto(before + ms);
    expect([at(SHORT_OFFER_TTL_MS - 1), at(SHORT_OFFER_TTL_MS + 5_000)]).toEqual(["one-line", undefined]);
    expect(SHORT_OFFER_TTL_MS).toBe(120_000);
    expect(offer.expiresAt - before).toBeGreaterThan(SHORT_OFFER_TTL_MS + 5_000);
    const script = await host.pair(passOf("script-machine"));
    expect(host.pending.auto(script.expiresAt - 1)).toBe("script-machine");
  });
});
