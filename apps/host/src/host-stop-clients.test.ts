import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateToken } from "./auth.ts";
import { startHost } from "./host.ts";
import { openWsClient } from "./testing/ws-client.ts";

test("a client that reconnects while the host stops is refused, and starts no hc connect", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dh-stop-clients-"));
  const hc = join(dir, "hc");
  const pids = join(dir, "pids");
  // Each connect takes a while to go once its stdin ends, so the host is still stopping when the client comes back.
  writeFileSync(
    hc,
    `#!/bin/sh\n[ "$1" = "--version" ] && echo "hc 0.1.99" && exit 0\necho $$ >> "${pids}"\nwhile read -r line; do :; done\nsleep 1\n`,
    { mode: 0o755 },
  );
  writeFileSync(pids, "");
  const token = generateToken();
  const host = await startHost({ listen: { hostname: "127.0.0.1", port: 0 }, token, hc, log: () => undefined });
  try {
    const { socket } = await openWsClient(host.url, token);
    const closed = new Promise<void>((resolve) => {
      socket.addEventListener("close", () => resolve(), { once: true });
    });
    let stopped = false;
    const stopping = host.stop().then(() => (stopped = true));
    await closed;
    const connects = readFileSync(pids, "utf8");
    await expect(openWsClient(host.url, token)).rejects.toThrow("failed");
    expect(stopped).toBe(false);
    await stopping;
    expect(readFileSync(pids, "utf8")).toBe(connects);
  } finally {
    await host.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
