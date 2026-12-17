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
 * key, so it can sign records for its own member. Membership is therefore read here from signed mesh records under a mesh
 * id pinned on first use (the found record's hash), and this member's only recipient is this computer's own vault key.
 * Any other member counts only through a device record that member signed. Until a context passes, no wrap is allowed.
 */
export function vaultPolicy(deps: {
  readonly pins: VaultPinStore;
  readonly ownRecipient: () => Promise<string>;
}): VaultPolicy {
  let allowed: ReadonlySet<string> = new Set();
  // Every record a context brought, kept for the launch: a page that leaves a revoke out of a later context cannot
  // make a removed member's key a recipient again once this process has seen the revoke.
  const seen = new Map<string, Signed>();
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
      if (pinned === undefined) await deps.pins.save({ mesh, self });
      else if (pinned.mesh !== mesh || pinned.self !== self)
        throw new Error("refused: the vault context names another mesh or member than this computer's");
      for (const record of rawRecords.filter(isSigned)) seen.set(hashOf(record), record);
      const records = [...seen.values()];
      const founds = records.filter((record) => parseRecord(record)?.type === "found");
      const [found] = founds;
      if (founds.length !== 1 || found === undefined || meshIdOf(found) !== mesh)
        throw new Error("refused: the records do not found this computer's mesh");
      const view = viewOf(records);
      if (!view.members.has(self)) throw new Error("refused: this computer's member is not in the mesh records");
      const next = new Set([await deps.ownRecipient()]);
      for (const [signPub, record] of Object.entries(parseVaultDoc(rawDoc).devices)) {
        if (signPub === self || !view.members.has(signPub) || view.revoked.has(signPub)) continue;
        const body = readDevice(record, mesh);
        if (body !== undefined && body.signPub === signPub) next.add(body.recipient);
      }
      allowed = next;
    },
    allowWrap(recipient) {
      if (!allowed.has(recipient)) throw new Error("refused: the recipient is not a member's vault key");
    },
  };
}
