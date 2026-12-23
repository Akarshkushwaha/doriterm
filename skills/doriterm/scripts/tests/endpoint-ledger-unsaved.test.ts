// A store that cannot take an outcome, as on a full disk: a trigger refuses the write until dropped.
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { WIRE_VERSION } from "../src/bunshin/wire.ts";
import { invokeRequest, line, rig, table } from "./support/endpoint-rig.ts";

const full = (path: string) => {
  const db = new Database(path);
  db.run(
    "CREATE TRIGGER full BEFORE UPDATE ON ops BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END",
  );
  return () => {
    db.run("DROP TRIGGER full");
    db.close();
  };
};

test("an outcome the store cannot take is answered as it is and saved once it can", async () => {
  let ran = 0;
  const parts = rig(table({ work: async () => `run ${++ran}` }));
  const free = full(parts.paths.store);
  const request = invokeRequest({ waitMs: 1000 });
  const settled = { state: "terminal", settled: { ok: true, result: "run 1" } };
  const look = line({
    kind: "result",
    wire: WIRE_VERSION,
    requestId: request.requestId,
    waitMs: 1000,
  });

  const first = await parts.dispatch(line(request));
  const again = await parts.dispatch(look);
  const busy = parts.ledger.running();
  const held = parts.store.op(request.opId)?.state;
  free();
  parts.time.advance(60_000);

  expect([first.reply, again.reply]).toMatchObject([{ outcome: settled }, { outcome: settled }]);
  expect([busy, held]).toEqual([1, "running"]);
  expect([parts.ledger.running(), parts.store.op(request.opId)?.state]).toEqual([0, "done"]);
  expect(ran).toBe(1);
});
