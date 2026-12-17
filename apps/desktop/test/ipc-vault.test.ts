import { describe, expect, test } from "bun:test";
import { meshIdOf } from "@doriface/mesh";
import { EMPTY_VAULT, localKeyholder, maintain, serveKeyholder, type VaultDoc } from "@doriface/vault";
import { ed25519 } from "@noble/curves/ed25519.js";
import { admit, found, revoke, withChainNumbers } from "../../../packages/mesh/test/fixtures/records.ts";
import { keyOf, signScenario } from "../../../packages/mesh/test/fixtures/signed.ts";
import { contextOf, type TestDevice, testDevice } from "../../../packages/vault/src/testing.ts";
import { vaultHandlers } from "../src/main/ipc-vault-handlers.ts";
import { type VaultPin, vaultPolicy } from "../src/main/vault-policy.ts";

const ORIGIN = "app://doriface";
const app = { senderFrame: { url: `${ORIGIN}/settings` } };
const foreign = { senderFrame: { url: "https://evil.example/" } };

/** A two-member mesh (this computer's member "laptop" and "phone") as real signed records. */
function mesh() {
  const { records } = signScenario(withChainNumbers([found("f", "laptop"), admit("a", "laptop", "phone", ["f"])]));
  const [first] = records;
  if (first === undefined) throw new Error("no found record");
  return { records, id: meshIdOf(first) };
}

const signerOf = (name: string) => {
  const key = keyOf(name);
  return { signPub: key.pub, sign: async (message: Uint8Array) => ed25519.sign(message, key.secret) };
};

/** `device` announcing its vault key for member `name` in mesh `id`. */
async function announced(doc: VaultDoc, device: TestDevice, name: string, id: string, members: readonly string[]) {
  const ctx = { ...contextOf(device, []), mesh: id, members: new Set(members), self: signerOf(name) };
  return maintain(doc, ctx);
}

async function rig() {
  const computer = await testDevice();
  const served = serveKeyholder(localKeyholder(computer.deviceKey));
  let pin: VaultPin | undefined;
  const policy = vaultPolicy({
    pins: {
      load: async () => pin,
      save: async (next) => {
        pin = next;
      },
    },
    ownRecipient: async () => computer.deviceKey.recipient,
  });
  const handlers = vaultHandlers({ origin: ORIGIN, serve: async () => served, policy });
  const tier = Object(await handlers.keyholder(app, { op: "generate", gen: 1 }));
  return { computer, handlers, tierId: String(tier.id) };
}

describe("the vault keyholder over IPC", () => {
  test("answers the app's own page with handles, never a key", async () => {
    const { computer, handlers } = await rig();
    expect(await handlers.keyholder(app, { op: "info" })).toEqual({
      recipient: computer.deviceKey.recipient,
      protection: "non-extractable",
    });
    const created = await handlers.keyholder(app, { op: "generate", gen: 1 });
    expect(Object.keys(Object(created)).toSorted()).toEqual(["gen", "id", "publicKey"]);
    expect(JSON.stringify(created)).not.toContain("AGE-SECRET-KEY");
  });

  test("refuses another origin or a detached frame before touching the key", async () => {
    const { handlers } = await rig();
    await expect(handlers.keyholder(foreign, { op: "info" })).rejects.toThrow("refused IPC");
    await expect(handlers.keyholder({ senderFrame: null }, { op: "info" })).rejects.toThrow("refused IPC");
    await expect(handlers.context(foreign, {})).rejects.toThrow("refused IPC");
  });

  test("has no raw unseal: a request to open arbitrary ciphertext is refused", async () => {
    const { handlers } = await rig();
    await expect(handlers.keyholder(app, { op: "unseal", sealed: new Uint8Array(9) })).rejects.toThrow(
      "not a keyholder request",
    );
  });
});

describe("recipient choice (#2828)", () => {
  test("the page cannot have the tier key wrapped to a recipient that is not a mesh member", async () => {
    const { handlers, tierId } = await rig();
    const outsider = await testDevice();
    await expect(
      handlers.keyholder(app, { op: "wrap", id: tierId, recipient: outsider.deviceKey.recipient }),
    ).rejects.toThrow("not a member");
    const { records, id } = mesh();
    await handlers.context(app, { mesh: id, self: keyOf("laptop").pub, records, doc: EMPTY_VAULT });
    await expect(
      handlers.keyholder(app, { op: "wrap", id: tierId, recipient: outsider.deviceKey.recipient }),
    ).rejects.toThrow("not a member");
  });

  test("a member's announced vault key and this computer's own key get their wraps", async () => {
    const { computer, handlers, tierId } = await rig();
    const { records, id } = mesh();
    const members = [keyOf("laptop").pub, keyOf("phone").pub];
    const phone = await testDevice();
    const doc = await announced(EMPTY_VAULT, phone, "phone", id, members);
    await handlers.context(app, { mesh: id, self: keyOf("laptop").pub, records, doc });
    const sealed = await Promise.all(
      [phone.deviceKey.recipient, computer.deviceKey.recipient].map((recipient) =>
        handlers.keyholder(app, { op: "wrap", id: tierId, recipient }),
      ),
    );
    for (const wrap of sealed) expect(wrap).toBeInstanceOf(Uint8Array);
  });

  test("a new recipient the page announces for this member, signed with its card key, gets no wrap", async () => {
    const { handlers, tierId } = await rig();
    const { records, id } = mesh();
    const members = [keyOf("laptop").pub, keyOf("phone").pub];
    const pageKey = await testDevice();
    const doc = await announced(EMPTY_VAULT, pageKey, "laptop", id, members);
    expect(Object.keys(doc.devices)).toContain(keyOf("laptop").pub);
    await handlers.context(app, { mesh: id, self: keyOf("laptop").pub, records, doc });
    await expect(
      handlers.keyholder(app, { op: "wrap", id: tierId, recipient: pageKey.deviceKey.recipient }),
    ).rejects.toThrow("not a member");
  });

  test("a device record signed by a key outside the mesh records gets no wrap", async () => {
    const { handlers, tierId } = await rig();
    const { records, id } = mesh();
    const stranger = await testDevice();
    const doc = await announced(EMPTY_VAULT, stranger, "mallory", id, [keyOf("mallory").pub]);
    await handlers.context(app, { mesh: id, self: keyOf("laptop").pub, records, doc });
    await expect(
      handlers.keyholder(app, { op: "wrap", id: tierId, recipient: stranger.deviceKey.recipient }),
    ).rejects.toThrow("not a member");
  });

  test("after the first context, one naming another mesh or member is refused and allows nothing", async () => {
    const { handlers, tierId } = await rig();
    const { records, id } = mesh();
    const members = [keyOf("laptop").pub, keyOf("phone").pub];
    const phone = await testDevice();
    const doc = await announced(EMPTY_VAULT, phone, "phone", id, members);
    await handlers.context(app, { mesh: id, self: keyOf("laptop").pub, records, doc });
    await expect(handlers.context(app, { mesh: id, self: keyOf("phone").pub, records, doc })).rejects.toThrow(
      "another mesh or member",
    );
    await expect(
      handlers.keyholder(app, { op: "wrap", id: tierId, recipient: phone.deviceKey.recipient }),
    ).rejects.toThrow("not a member");
  });

  test("records that do not found the pinned mesh are refused", async () => {
    const { handlers } = await rig();
    const { records } = mesh();
    await expect(
      handlers.context(app, { mesh: "another-mesh", self: keyOf("laptop").pub, records, doc: EMPTY_VAULT }),
    ).rejects.toThrow("do not found");
  });

  test("a revoke seen once stays: a later context that leaves it out does not bring the removed member back", async () => {
    const { handlers, tierId } = await rig();
    const scenario = signScenario(
      withChainNumbers([
        found("f", "laptop"),
        admit("a", "laptop", "phone", ["f"]),
        revoke("r", "laptop", ["phone"], ["a"]),
      ]),
    );
    const [first] = scenario.records;
    if (first === undefined) throw new Error("no found record");
    const id = meshIdOf(first);
    const phone = await testDevice();
    const doc = await announced(EMPTY_VAULT, phone, "phone", id, [keyOf("laptop").pub, keyOf("phone").pub]);
    await handlers.context(app, { mesh: id, self: keyOf("laptop").pub, records: scenario.records, doc });
    await expect(
      handlers.keyholder(app, { op: "wrap", id: tierId, recipient: phone.deviceKey.recipient }),
    ).rejects.toThrow("not a member");
    const withoutRevoke = scenario.records.slice(0, 2);
    await handlers.context(app, { mesh: id, self: keyOf("laptop").pub, records: withoutRevoke, doc });
    await expect(
      handlers.keyholder(app, { op: "wrap", id: tierId, recipient: phone.deviceKey.recipient }),
    ).rejects.toThrow("not a member");
  });
});
