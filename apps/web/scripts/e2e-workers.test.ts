import { expect, test } from "bun:test";
import { ciWorkers } from "./e2e-workers.ts";

test.each([
  [1, 2],
  [2, 2],
  [4, 2],
  [6, 3],
  [8, 4],
  [16, 8],
])("%i cores use %i CI workers", (cores, workers) => {
  expect(ciWorkers(cores)).toBe(workers);
});
