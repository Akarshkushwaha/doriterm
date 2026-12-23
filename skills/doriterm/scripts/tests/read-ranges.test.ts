import { expect, test } from "bun:test";
import { renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { connect } from "../sdk.ts";
import type { Rpc } from "../src/rpc.ts";
import { localCore } from "./support/local-core.ts";

test("readBytes refuses a file replaced by one of the same size between its ranges", async () => {
  const core = localCore([{ name: "box" }], { stdoutBytes: 64 });
  const path = join(core.home("box"), "log.bin");
  writeFileSync(path, "1".repeat(200));
  let ranges = 0;
  const rpc: Rpc = async (method, params) => {
    const reply = await core.rpc(method, params);
    if (JSON.stringify(params ?? {}).includes("tail -c") && ++ranges === 2) {
      writeFileSync(`${path}.new`, "2".repeat(200));
      renameSync(`${path}.new`, path);
    }
    return reply;
  };
  const box = await connect({ rpc }).machines.get("box");

  await expect(box.files.readBytes(path)).rejects.toMatchObject({ kind: "busy" });
  expect(new TextDecoder().decode(await box.files.readBytes(path))).toBe("2".repeat(200));
});
