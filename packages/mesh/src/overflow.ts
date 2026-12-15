// The removal overflow (contract "Records"): past MAX_RECORDS, a record fits only if it removes members its own past
// admitted, and each signer has a share of these slots. The rule reads only the record and its past, so every host
// gives it the same verdict.

import { cardOf, hashOf, parseRecord, verifyCard } from "./records/codec.ts";
import { OVERFLOW_PER_SIGNER, type RecordBody, type Signed } from "./records/types.ts";

/** Whether `body` removes other members: the only record the slots from MAX_OPEN_RECORDS on take. */
export const isRemoval = (body: RecordBody): boolean =>
  body.type === "revoke" &&
  body.subject !== undefined &&
  "reason" in body.subject &&
  body.subject.reason !== "leave" &&
  body.subject.signPubs.some((key) => key !== body.by);

/** The key a found, admit or readmit lets sign: its card's subject, or the readmitted key. */
export function admittedBy(body: RecordBody): string | undefined {
  if (body.type === "readmit") return body.subject.signPub;
  if (body.type !== "found" && body.type !== "admit") return undefined;
  const raw = cardOf(body);
  return raw === undefined ? undefined : verifyCard(raw)?.signPub;
}

/** The keys of `keys` that no found, admit or readmit in the past of `prev` admits; the walk stops once none is left. */
function unadmitted(
  prev: readonly string[],
  byHash: ReadonlyMap<string, Signed>,
  keys: readonly string[],
): Set<string> {
  const missing = new Set(keys);
  const seen = new Set<string>();
  const stack = [...prev];
  while (missing.size > 0) {
    const hash = stack.pop();
    if (hash === undefined) break;
    if (seen.has(hash)) continue;
    seen.add(hash);
    const record = byHash.get(hash);
    const body = record === undefined ? undefined : parseRecord(record);
    if (body === undefined) continue;
    const admitted = admittedBy(body);
    if (admitted !== undefined) missing.delete(admitted);
    stack.push(...body.prev);
  }
  return missing;
}

const subjectsOf = (body: RecordBody): readonly string[] =>
  body.type === "revoke" && body.subject !== undefined && "signPubs" in body.subject ? body.subject.signPubs : [];

/** Whether `body` may take a slot past MAX_RECORDS, given how many such slots each signer already holds. */
export const admitsOverflow = (
  body: RecordBody,
  byHash: ReadonlyMap<string, Signed>,
  use: ReadonlyMap<string, number>,
): boolean =>
  isRemoval(body) &&
  (use.get(body.by) ?? 0) < OVERFLOW_PER_SIGNER &&
  unadmitted(body.prev, byHash, subjectsOf(body)).size === 0;

/**
 * The prev of a removal `self` signs past MAX_RECORDS: its own latest record, and an admission of each subject that
 * record's past lacks. It names no other record, so every host that stores the admissions stores the removal.
 */
export function overflowPrev(records: readonly Signed[], self: string, subjects: readonly string[]): string[] {
  const byHash = new Map(records.map((record) => [hashOf(record), record]));
  let own: Signed | undefined;
  let top = -1;
  const admissions = new Map<string, Signed>();
  for (const record of records) {
    const body = parseRecord(record);
    if (body === undefined) continue;
    if (body.by === self && body.n > top) [own, top] = [record, body.n];
    const admitted = admittedBy(body);
    if (admitted !== undefined) admissions.set(admitted, record);
  }
  const prev = own === undefined ? [] : [hashOf(own)];
  for (const key of unadmitted(prev, byHash, subjects)) {
    const admission = admissions.get(key);
    if (admission !== undefined) prev.push(hashOf(admission));
  }
  return prev;
}
