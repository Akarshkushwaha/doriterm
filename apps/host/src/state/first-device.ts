import type { DeviceStore } from "./devices.ts";
import type { MeshStore } from "./mesh.ts";

/**
 * The ways an invite that asks nobody is opened: the app's own (its QR code and link), a computer added by one line or by
 * Add this computer, and the two commands of a script, `pair --auto` and `mesh pair --auto`.
 */
export const UNASKED_WAYS = ["app", "one-line", "script-device", "script-machine"] as const;
export type UnaskedWay = (typeof UNASKED_WAYS)[number];

/**
 * Lets one device or machine in without a question. Only {@link passFor} makes one: the class itself is not exported, and
 * everything that opens such an invite or stores who came in on it takes a pass, so a new way in cannot leave it out.
 */
class Pass {
  readonly #way: UnaskedWay;

  constructor(way: UnaskedWay) {
    this.#way = way;
  }

  get way(): UnaskedWay {
    return this.#way;
  }
}
export type { Pass as UnaskedPass };

/** Who is connected to this host for good: paired devices and the other members of its mesh. */
export type Connected = "nobody" | "somebody" | "unknown";

/** "unknown" for a list or a record that cannot be read, is damaged, or misses an entry another one tells of. */
export function connectedTo(devices: DeviceStore, mesh: MeshStore | undefined): Connected {
  try {
    const paired = devices.count();
    const members = mesh === undefined ? 0 : mesh.otherMembers();
    if ((paired ?? 0) + (members ?? 0) > 0) return "somebody";
    return paired === undefined || members === undefined ? "unknown" : "nobody";
  } catch {
    return "unknown";
  }
}

/**
 * The one decision on an invite that asks nobody, made as it is opened and again as it is claimed: only the first to connect
 * to a host comes in without a question, and only when it is certain to be the first. Undefined: the owner is asked.
 *
 * The one exception is `mesh pair --auto`. Its owner runs it for each machine of a mesh, and its link is in a file only
 * that user can read, so other members do not stand in its way.
 */
export function passFor(way: UnaskedWay, devices: DeviceStore, mesh: MeshStore | undefined): Pass | undefined {
  if (way === "script-machine") return new Pass(way);
  return connectedTo(devices, mesh) === "nobody" ? new Pass(way) : undefined;
}

/** How long an invite that asks nobody lives, and any the app shows: its device is at hand. */
export const SHORT_OFFER_TTL_MS = 2 * 60 * 1000;

const ASKS = "run doriface-host pair in a terminal, which asks you before anything connects";
export const PAIRED_ALREADY = `a device is paired with this host already: ${ASKS}`;
export const CANNOT_TELL = `this host cannot tell whether anything is paired with it, as its list of devices or the record of its mesh is missing or damaged: ${ASKS}`;

/** Why a script gets no pass now: something is connected, or nobody can tell. */
export const noPassReason = (devices: DeviceStore, mesh: MeshStore | undefined): string =>
  connectedTo(devices, mesh) === "somebody" ? PAIRED_ALREADY : CANNOT_TELL;
