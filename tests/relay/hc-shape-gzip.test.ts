import { HcConnection } from "@doriface/client";
import { generateX25519, rawStaticKey, secureLink } from "@doriface/crypto";
import { connectRelayClient } from "@doriface/relay-client";
import { expect, test } from "bun:test";
import { startRelayedHost } from "./support/relayed-host.ts";

test("a negotiated relay response carries the same rows in fewer encrypted bytes than a legacy read", async () => {
  const host = await startRelayedHost("shape-gzip");
  try {
    const device = generateX25519();
    await host.pair(device, "test-client");
    const name = "test-shape-gzip";
    const value = Array.from({ length: 60 }, (_, id) => ({ id, title: "build", state: "ready", rows: 20, cols: 80 }));
    const read = async (shapeGzip: boolean) => {
      const { hostId, relayUrl, createSocket, hostKey } = host;
      const link = await connectRelayClient({ relayUrl, hostId, createSocket });
      let received = 0;
      const counted = {
        send: link.send.bind(link),
        close: link.close.bind(link),
        onClose: link.onClose.bind(link),
        onData: (listener: (bytes: Uint8Array) => void) =>
          link.onData((bytes) => {
            received += bytes.length;
            listener(bytes);
          }),
      };
      const secure = await secureLink(counted, {
        role: "initiator",
        hostId,
        staticKey: rawStaticKey(device),
        remoteStatic: hostKey,
        recordBatching: true,
        shapeGzip,
      });
      try {
        expect(secure.shapeGzip === true).toBe(shapeGzip);
        const client = await HcConnection.open(secure);
        if (!shapeGzip) await client.call("doc.set", { name, version: 0, value });
        received = 0;
        const result = await client.call("doc.get", { name });
        expect(result.value).toEqual(value);
        return received;
      } finally {
        secure.close();
      }
    };
    const legacy = await read(false);
    const compressed = await read(true);
    expect(compressed).toBeGreaterThan(0);
    expect(compressed).toBeLessThan(legacy);
  } finally {
    await host.stop();
  }
}, 90_000);
