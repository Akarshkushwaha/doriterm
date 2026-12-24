import { expect, test } from "bun:test";
import { BootState } from "./boot-state.ts";

test("a read that never ends does not hold the first screen back, and one that ends in time decides itself", async () => {
  const hung = new BootState();
  const settled = new Promise<void>((resolve) => hung.subscribe(resolve));
  void hung.within(new Promise(() => undefined), 0);
  await settled;
  expect(hung.settled).toBe(true);

  const read = new BootState();
  expect(await read.within(Promise.resolve("known"))).toBe("known");
  expect(read.settled).toBe(false);
});
