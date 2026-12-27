import type { FirstLink, SendWindowStalls, WebSocketLink } from "@doriface/relay-client";

/**
 * A test hook, as crash-probe is: the soak sets `window.__dorifaceRelayStalls` to an array before the page loads, and
 * every relay link dialed for a session adds a read-only reader for its credit stalls. Nothing in the app sets it.
 */
export function recordRelayLink(link: FirstLink | WebSocketLink): void {
  const readers: unknown = Reflect.get(globalThis, "__dorifaceRelayStalls");
  if (Array.isArray(readers)) readers.push((): SendWindowStalls => link.stalls);
}
