import type { ConnectionSettings } from "../connection/settings.ts";
import { ScreenCache } from "../storage/screen-cache.ts";

/** One for the page (see ScreenCache). */
export const screenCache = new ScreenCache();

/** The machine these settings dial, by its id; this computer's host by its address until its id is known. */
export const targetOf = ({ hostId, loopbackUrl }: Pick<ConnectionSettings, "hostId" | "loopbackUrl">): string =>
  hostId === "" ? loopbackUrl : hostId;
