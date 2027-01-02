import type { Command } from "@doriface/ui";

/** The contract's interim cap: at most this many files of one space are listed. */
export const FILE_CAP = 5000;

const FILE = "file:";

/** Where the palette's files come from: the active space's folder on its machine. */
export interface FileRoot {
  readonly space: string;
  /** The machine name, or undefined for the one this window talks to. */
  readonly machine: string | undefined;
  readonly dir: string;
}

/**
 * The interim listing (contract-approved until R7): git's own file list in the space's folder, new files it does not
 * ignore included, else every file under it, never the .git folder, at most FILE_CAP paths. One shell line, run on the space's machine by machine.exec.
 */
export const listFilesLine = (): string =>
  `{ git ls-files --cached --others --exclude-standard 2>/dev/null || find . -type f -not -path './.git/*' | sed 's|^\\./||'; } | head -n ${FILE_CAP}`;

/** Paths from the listing's stdout (base64, one per line), empty lines dropped, capped. */
export function parseListing(stdoutBase64: string): readonly string[] {
  const text = new TextDecoder().decode(Uint8Array.from(atob(stdoutBase64), (char) => char.charCodeAt(0)));
  return text
    .split("\n")
    .filter((line) => line !== "")
    .slice(0, FILE_CAP);
}

/** What came of listing a space's files: none to list without a folder, and a core without machine.exec cannot be asked. */
export type FileListing =
  | { readonly kind: "no folder" | "needs core" | "reading" | "failed" }
  | { readonly kind: "read"; readonly files: readonly string[] };

const FIND = "Find files in this space";
/** The one row that stands for a listing that is not there, and why. */
const INSTEAD: Readonly<Record<Exclude<FileListing["kind"], "read">, Pick<Command, "label" | "hint">>> = {
  reading: { label: "Reading the space's files…" },
  failed: { label: FIND, hint: "Could not read the folder" },
  "no folder": { label: FIND, hint: "This space has no folder" },
  "needs core": { label: FIND, hint: "Needs a newer core" },
};

/** The Files group: the space's files, or one disabled row that says why there are none yet. */
export function filesGroup(root: FileRoot | null, listing: FileListing): readonly Command[] {
  if (listing.kind !== "read") return [{ id: "files:none", group: "Files", disabled: true, ...INSTEAD[listing.kind] }];
  const where = root === null ? "" : root.machine === undefined ? root.space : `${root.space} \u00b7 ${root.machine}`;
  return listing.files.map((path) => ({ id: `${FILE}${path}`, label: path, group: "Files", hint: where }));
}

/** The file a Files row opens, relative to its root; null for any other row. */
export const fileOfRow = (id: string): string | null => (id.startsWith(FILE) ? id.slice(FILE.length) : null);

/** The Files group's root: the listed space with this key, when it has a folder to list. */
export function fileRootOf(
  spaces: readonly { readonly id: string; readonly name: string; readonly machine?: string; readonly dir: string }[],
  key: string | undefined,
): FileRoot | null {
  const space = spaces.find((each) => each.id === key);
  if (space === undefined || space.dir === "") return null;
  return { space: space.name, machine: space.machine, dir: space.dir };
}
