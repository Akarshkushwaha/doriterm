import { hashOf, meshIdOf, parseRecord, type Signed, viewOf } from "@doriface/mesh";
import { parseVaultDoc, readDevice } from "@doriface/vault";

/** The mesh and the member this computer's vault key serves, fixed the first time the app's page names them. */
export interface VaultPin {
  readonly mesh: string;
  readonly self: string;
}

export interface VaultPinStore {
  load(): Promise<VaultPin | undefined>;
  save(pin: VaultPin): Promise<void>;
}

export interface VaultPolicy {
  /** Takes the page's mesh records and vault document, checks them here, and keeps the recipients they vouch for. */
  context(input: unknown): Promise<void>;
  /** Refuses a wrap to any recipient that is neither this computer's vault key nor a current member's announced one. */
  allowWrap(recipient: string): void;
}

const isSigned = (value: unknown): value is Signed => typeof value === "object" && value !== null;
const text = (value: unknown): value is string => typeof value === "string" && value !== "";

/**
 * Recipient choice for the desktop vault (#2828). The page cannot be trusted to say who is a member: it holds the card
 * key, so it can sign records for its own member, and even found a mesh of its own. Membership is therefore read here
 * from signed mesh records under a pinned mesh id (the found record's hash), and this member's only recipient is this
 * computer's own vault key. Any other member counts only through a device record that member signed.
 *
 * The pin's trust root is a key the page cannot forge: the mesh is pinned only when this computer's own host signing key
 * (`anchor`, read by main from the host's state folder) is a current member in those records. A member card is signed by
 * its subject and names its mesh, so no record the page can sign puts this host into a mesh it never joined. With no host
 * key here, or a mesh the host is not in, the owner must confirm the pin in a dialog main shows (`confirm`). Until a
 * context passes, no wrap is allowed.
 */
export function vaultPolicy(deps: {
  readonly pins: VaultPinStore;
  readonly ownRecipient: () => Promise<string>;
  /** This computer's host signing key (public, base64url), or undefined when no host has one here. */
  readonly anchor: () => Promise<string | undefined>;
  /** Asks the owner, in a dialog main owns, to keep the vault for this mesh; only for a mesh the host is not in. */
  readonly confirm: (pin: VaultPin) => Promise<boolean>;
}): VaultPolicy {
  let allowed: ReadonlySet<string> = new Set();
  // Every record a context brought, kept for the launch: a page that leaves a revoke out of a later context cannot
  // make a removed member's key a recipient again once this process has seen the revoke.
  let seen: ReadonlyMap<string, Signed> = new Map();
  return {
    async context(input) {
      allowed = new Set();
      const mesh: unknown = typeof input === "object" && input !== null ? Reflect.get(input, "mesh") : undefined;
      const self: unknown = typeof input === "object" && input !== null ? Reflect.get(input, "self") : undefined;
      const rawRecords: unknown =
        typeof input === "object" && input !== null ? Reflect.get(input, "records") : undefined;
      const rawDoc: unknown = typeof input === "object" && input !== null ? Reflect.get(input, "doc") : undefined;
      if (!text(mesh) || !text(self) || !Array.isArray(rawRecords)) throw new Error("refused: not a vault context");
      const pinned = await deps.pins.load();
      if (pinned !== undefined && (pinned.mesh !== mesh || pinned.self !== self))
        throw new Error("refused: the vault context names another mesh or member than this computer's");
      const known = new Map(seen);
      for (const record of rawRecords.filter(isSigned)) known.set(hashOf(record), record);
      const records = [...known.values()];
      const founds = records.filter((record) => parseRecord(record)?.type === "found");
      const [found] = founds;
      if (founds.length !== 1 || found === undefined || meshIdOf(found) !== mesh)
        throw new Error("refused: the records do not found this computer's mesh");
      const view = viewOf(records);
      if (!view.members.has(self)) throw new Error("refused: this computer's member is not in the mesh records");
      if (pinned === undefined) {
        const host = await deps.anchor();
        const hosted = host !== undefined && view.members.has(host) && !view.revoked.has(host);
        if (!hosted && !(await deps.confirm({ mesh, self })))
          throw new Error("refused: this computer's host is not in that mesh, and the owner did not confirm it");
        await deps.pins.save({ mesh, self });
      }
      const next = new Set([await deps.ownRecipient()]);
      for (const [signPub, record] of Object.entries(parseVaultDoc(rawDoc).devices)) {
        if (signPub === self || !view.members.has(signPub) || view.revoked.has(signPub)) continue;
        const body = readDevice(record, mesh);
        if (body !== undefined && body.signPub === signPub) next.add(body.recipient);
      }
      // Only records of the pinned mesh that passed every check are kept for later contexts.
      seen = known;
      allowed = next;
    },
    allowWrap(recipient) {
      if (!allowed.has(recipient)) throw new Error("refused: the recipient is not a member's vault key");
    },
  };
}
