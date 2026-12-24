import { base64urlDecode, hostIdOf } from "@doriface/crypto";
import type { LocalHostEndpoint } from "../shared/bridge.ts";
import { localHostSignPub } from "./local-host-key.ts";
import { type LocalHost, LocalHostStartError } from "./local-host.ts";
import { requestRunningHost } from "./running-host.ts";

/**
 * Starts this computer's own host for an app that reaches it as a paired device, when `hostId` names it and it does not
 * run (#5208). Undefined when there is nothing to start: `hostId` is another machine's, this computer's identity cannot
 * be read, or its host runs already or is a service's to run (#2805), and the app stays that host's device.
 */
export async function startOwnHost(
  hostId: string,
  host: Pick<LocalHost, "stateDir" | "startWithoutOffer">,
  runByService: (stateDir: string) => boolean,
  log: (line: string) => void,
): Promise<LocalHostEndpoint | undefined> {
  const dir = host.stateDir();
  if (dir === undefined) return undefined;
  const signPub = await localHostSignPub(dir).catch((error: unknown) => {
    log(`this computer's host identity cannot be read: ${String(error)}`);
    return undefined;
  });
  if (signPub === undefined || hostIdOf(base64urlDecode(signPub)) !== hostId) return undefined;
  if (runByService(dir)) return undefined;
  if ((await requestRunningHost(dir, { op: "pair-state" })).kind !== "no-host") return undefined;
  try {
    return await host.startWithoutOffer();
  } catch (error) {
    if (error instanceof LocalHostStartError && error.failure.code === "already-running") return undefined;
    throw error;
  }
}
