import type { HcConnection } from "@doriface/client";
import { useEffect, useState } from "react";
import { type FileListing, type FileRoot, listFilesLine, parseListing } from "./palette-files.ts";

const READING: FileListing = { kind: "reading" };
const FAILED: FileListing = { kind: "failed" };
const NO_FOLDER: FileListing = { kind: "no folder" };
const NEEDS_CORE: FileListing = { kind: "needs core" };

/**
 * The active space's files, listed once each time the palette opens: run on the space's own machine through hc, so a
 * remote space lists its remote files.
 */
export function useSpaceFiles(connection: HcConnection, root: FileRoot | null): FileListing {
  const [listed, setListed] = useState<{ readonly of: string; readonly listing: FileListing } | null>(null);
  const machine = root?.machine;
  const dir = root?.dir;
  const of = JSON.stringify([machine, dir]);
  const able = connection.hello.methods.includes("machine.exec");
  useEffect(() => {
    if (dir === undefined || !able) return;
    let live = true;
    setListed(null);
    connection
      .call("machine.exec", {
        line: listFilesLine(),
        cwd: dir,
        ...(machine === undefined ? {} : { on: machine }),
        timeout: 20,
      })
      .then((done): FileListing => (done.code === 0 ? { kind: "read", files: parseListing(done.stdout) } : FAILED))
      .catch(() => FAILED)
      .then((came) => live && setListed({ of, listing: came }));
    return () => {
      live = false;
    };
  }, [connection, machine, dir, of, able]);
  if (dir === undefined) return NO_FOLDER;
  if (!able) return NEEDS_CORE;
  // Never another folder's files, not even in the one drawing before the effect runs.
  return listed?.of === of ? listed.listing : READING;
}
