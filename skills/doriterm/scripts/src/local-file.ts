import { DoritermError } from "./errors.ts";

/** The text of a file on this machine; undefined when there is none. */
export const textOfFile = async (path: string): Promise<string | undefined> => {
  const file = Bun.file(path);
  if (!(await file.exists())) return undefined;
  return file.text().catch((error: unknown) => {
    throw new DoritermError(
      "file_unreadable",
      `${path} cannot be read (${String(error)})`,
      "make the file readable for this user, then call again",
    );
  });
};
