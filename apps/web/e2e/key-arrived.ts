import { expect } from "./fixtures.ts";
import type { HcSocket } from "./hc-socket.ts";

/**
 * Runs `type` and waits until the page knows that its last key arrived: it asks the core something right behind every
 * key. A line cut before that leaves the key in doubt, which terminal-reconnect-input.e2e.ts tests by itself.
 */
export async function keyArrived(link: HcSocket, type: () => Promise<void>): Promise<void> {
  const before = link.sent().length;
  await type();
  await expect
    .poll(() => {
      const asked = link
        .sent()
        .slice(before)
        .findLast((frame) => frame.includes('"server.status"'));
      const id = /"id":\d+/.exec(asked ?? "")?.[0];
      return (
        id !== undefined && link.received().some((frame) => frame.includes(`${id},`) && frame.includes('"result"'))
      );
    })
    .toBe(true);
}
