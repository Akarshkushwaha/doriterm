import { describe, expect, test } from "bun:test";
import { base64urlEncode } from "@doriface/crypto";
import { mergeAtDoor } from "../src/dangling.ts";
import { hashOf } from "../src/records/codec.ts";
import {
  MAX_OPEN_RECORDS,
  MAX_RECORDS,
  MAX_STORED_RECORDS,
  OVERFLOW_PER_SIGNER,
  type RevokeReason,
  type Signed,
} from "../src/records/types.ts";
import { viewOf } from "../src/view/engine.ts";
import { A, aB, B, F, reason, record } from "./fixtures/door-set.ts";

const base: readonly Signed[] = [F, aB];
const neverAdmitted = (i: number): string => base64urlEncode(new Uint8Array(32).fill(i % 251).map((b, j) => b ^ j));

/** B's chain of records on top of `base`: acks up to `acks`, then revokes naming keys never admitted up to `total`. */
function chainOfB(acks: number, total: number): Signed[] {
  const out: Signed[] = [];
  let prev = hashOf(aB);
  for (let i = base.length; i < total; i++) {
    const n = i - base.length + 1;
    const body =
      i < acks
        ? ({ type: "ack", by: B.pub, n, prev: [prev] } as const)
        : ({
            type: "revoke",
            by: B.pub,
            n,
            prev: [prev],
            subject: { signPubs: [neverAdmitted(i)], reason: "revoke" },
          } as const);
    const r = record(body, B);
    out.push(r);
    prev = hashOf(r);
  }
  return out;
}

const merged = (records: readonly Signed[]): readonly Signed[] => {
  const m = mergeAtDoor(base, [], records);
  expect(m.refused).toEqual([]);
  return m.stored;
};
const full = merged(chainOfB(MAX_OPEN_RECORDS, MAX_RECORDS));
const lastOfB = full.at(-1) as Signed;
const removal = (
  by: typeof A,
  n: number,
  prev: readonly string[],
  signPubs: readonly string[],
  why: RevokeReason = "compromised",
): Signed => record({ type: "revoke", by: by.pub, n, prev, subject: { signPubs, reason: why } }, by);
const revokeB = removal(A, 3, [hashOf(aB)], [B.pub]);

describe("removing an admitted member fits whatever the log already holds", () => {
  test("a log filled to the cap with removals of keys never admitted still takes the removal of a member", () => {
    expect(full).toHaveLength(MAX_RECORDS);
    expect(reason(revokeB, full)).toBeUndefined();
    const after = mergeAtDoor(full, [], [revokeB]).stored;
    expect(viewOf(after).members.has(B.pub)).toBe(false);
  });

  test("past the cap a revoke naming a key never admitted is refused", () => {
    for (let i = 0; i < 3; i++)
      expect(reason(removal(B, 4095 + i, [hashOf(lastOfB)], [neverAdmitted(1000 + i)], "revoke"), full)).toBe(
        "mesh log full",
      );
  });

  test("past the cap one signer stores at most its own share of removals", () => {
    const forks = Array.from({ length: OVERFLOW_PER_SIGNER + 1 }, (_, i) =>
      removal(B, 4095 + i, [hashOf(lastOfB)], [A.pub], "revoke"),
    );
    const m = mergeAtDoor(full, [], forks);
    expect(m.added).toEqual(forks.slice(0, OVERFLOW_PER_SIGNER));
    expect(m.refused).toEqual([{ record: forks.at(-1) as Signed, reason: "mesh log full" }]);
  });

  test("at the largest size a log holds, every record is refused", () => {
    const stuffed = [...full];
    for (let i = stuffed.length; i < MAX_STORED_RECORDS; i++) stuffed.push({ body: `filler ${i}`, sig: "" });
    expect(reason(revokeB, stuffed)).toBe("mesh log full");
  });

  test("removals past the cap land in the same set whatever order they arrive in", () => {
    const forks = Array.from({ length: 4 }, (_, i) => removal(B, 4095 + i, [hashOf(lastOfB)], [A.pub], "revoke"));
    const records = [revokeB, ...forks];
    const forward = mergeAtDoor(full, [], records).stored.map(hashOf).toSorted();
    const backward = mergeAtDoor(full, [], records.toReversed()).stored.map(hashOf).toSorted();
    expect(backward).toEqual(forward);
    expect(forward).toContain(hashOf(revokeB));
  });

  test("below the cap a revoke naming a key never admitted is stored, as before", () => {
    const short = full.slice(0, MAX_RECORDS - 1);
    const last = short.at(-1) as Signed;
    expect(reason(removal(B, 4094, [hashOf(last)], [neverAdmitted(2000)], "revoke"), short)).toBeUndefined();
  });
});
