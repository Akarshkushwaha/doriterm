import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import type { JsonValue } from "@doriface/protocol";
import { parseVaultDoc } from "@doriface/vault";
import { type Machine, type Page, RealMesh, until } from "./real-mesh.test-support.ts";

setDefaultTimeout(90_000);

const soniox = (apiKey: string) => ({ apiKey, model: "stt-rt-v6", baseUrl: "https://api.soniox.com" });
const FIRST = "sk-made-up-1";

/** Every device in turn, until each has seen what the others wrote. */
async function everyoneSyncs(pages: readonly Page[]): Promise<void> {
  for (const page of [...pages, ...pages, ...pages]) {
    // oxlint-disable-next-line no-await-in-loop -- one device after the other
    await page.vault.sync();
  }
}
const keysOn = (pages: readonly Page[]) =>
  Promise.all(pages.map(async (page) => (await page.vault.sonioxKey())?.apiKey));
const generations = (vault: JsonValue): readonly string[] => Object.keys(parseVaultDoc(vault).tiers);

/**
 * Three machines, a laptop and a phone, and one key that every core holds. A second phone was removed, so the vault is at
 * its second generation. Then one machine goes off, and the other two lose their vault.
 */
async function oneIsAway() {
  const mesh = new RealMesh();
  meshes.push(mesh);
  const one = await mesh.machine("one");
  const two = await mesh.machine("two");
  const away = await mesh.machine("away");
  await mesh.join(two, one);
  await mesh.join(away, one);
  const laptop = await mesh.page("laptop", one);
  const phone = await mesh.page("phone", one);
  const second = await mesh.page("second-phone", one);
  await laptop.refresh();
  await phone.refresh();
  await until("the first machine reaches both others", async () => (await one.lines()) === 2);
  await laptop.vault.saveSoniox(soniox(FIRST));
  await everyoneSyncs([laptop, phone, second]);
  await one.control({ op: "mesh-revoke", member: second.hostId, compromised: false, yes: true });
  second.close();
  await laptop.refresh();
  await phone.refresh();
  await everyoneSyncs([laptop, phone]);
  expect(await keysOn([laptop, phone])).toEqual([FIRST, FIRST]);
  await away.stop();
  await until("the first machine has lost its line to it", async () => (await one.lines()) === 1);
  await one.loseVault();
  await two.loseVault();
  const kept = await away.vault();
  expect(generations(kept)).toHaveLength(1);
  const comesBack = async (): Promise<void> => {
    await away.start();
    await until("the first machine reaches both others again", async () => (await one.lines()) === 2);
  };
  return { mesh, one, machines: [one, two, away] as readonly Machine[], laptop, phone, kept, comesBack };
}

const meshes: RealMesh[] = [];
afterAll(async () => {
  await Promise.all(meshes.map((mesh) => mesh.stop()));
});

describe("a machine that goes off between the read and the write", () => {
  test("leaves the key on every device, and the generation that follows a removal comes with the next round", async () => {
    const mesh = new RealMesh();
    meshes.push(mesh);
    const one = await mesh.machine("alone");
    const laptop = await mesh.page("laptop", one);
    const phone = await mesh.page("phone", one);
    const second = await mesh.page("second-phone", one);
    await laptop.refresh();
    await phone.refresh();
    await laptop.vault.saveSoniox(soniox(FIRST));
    await everyoneSyncs([laptop, phone, second]);
    await one.control({ op: "mesh-revoke", member: second.hostId, compromised: false, yes: true });
    second.close();
    await laptop.refresh();
    await phone.refresh();
    const before = await one.vault();
    laptop.betweenReadAndWrite = () => one.stop();
    await laptop.vault.sync();
    expect(await one.vault()).toEqual(before);

    await one.start();
    await laptop.goTo(one);
    await phone.goTo(one);
    await laptop.vault.sync();
    expect((await laptop.vault.sonioxKey())?.apiKey).toBe(FIRST);
    await everyoneSyncs([laptop, phone]);
    expect(await keysOn([laptop, phone])).toEqual([FIRST, FIRST]);
    expect(generations(await one.vault())).not.toEqual(generations(before));
  });
});

describe("a machine that comes back with the only vault that holds the key", () => {
  test("a key that only that machine holds is on every device and in every core again", async () => {
    const { machines, laptop, phone, comesBack } = await oneIsAway();
    // The devices only open the app while the machine is off.
    await everyoneSyncs([phone, laptop]);
    await comesBack();
    await everyoneSyncs([phone, laptop]);
    expect(await keysOn([laptop, phone])).toEqual([FIRST, FIRST]);
    const cores = await Promise.all(machines.map((machine) => machine.vault()));
    expect(cores).toEqual(machines.map(() => cores[0] ?? null));
  });
});
