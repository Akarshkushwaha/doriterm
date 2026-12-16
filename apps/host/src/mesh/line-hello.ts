import type { ByteLink } from "@doriface/crypto";
import { coreOf } from "./hc-core.ts";

/** A hello reply is a few hundred bytes: a line that sent this much without one carries none. */
const MAX_HELLO_BYTES = 64 * 1024;

/**
 * Reads the member's side of a mesh line until a reply names a core: the answer to herdr's hello probe, which herdr
 * compares with its list to answer `already_added` (#1735). Stops listening there, or past MAX_HELLO_BYTES.
 */
export function watchHelloCore(link: ByteLink, onCore: (coreId: string) => void): void {
  const decoder = new TextDecoder();
  let pending = "";
  let read = 0;
  const stop = link.onData((bytes) => {
    read += bytes.byteLength;
    pending += decoder.decode(bytes, { stream: true });
    const lines = pending.split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines) {
      const core = coreOf(line);
      if (core !== undefined) {
        stop();
        return onCore(core.id);
      }
    }
    if (read > MAX_HELLO_BYTES) stop();
  });
}
