import { hashOf, viewOf } from "@doriface/mesh";
import { hostIdOfKey } from "../mesh/status.ts";
import { noticeLine } from "../mesh/status-text.ts";
import { MeshStore } from "../state/mesh.ts";
import { printable } from "./devices.ts";

/** `mesh joins`: every join this host's record tells of, oldest first, read from the state folder with or without a host. */
export function listJoins(stateDir: string, out: (text: string) => void): number {
  const say = (line: string): void => out(`${printable(line)}\n`);
  const store = new MeshStore(stateDir, { log: () => undefined });
  const file = store.read();
  if (file === undefined) {
    say(store.unreadable() ?? "this host is in no mesh");
    return 1;
  }
  const names = new Map([...viewOf(file.records).name].map(([key, name]) => [hostIdOfKey(key), name]));
  const { notices, problem } = store.joinsAt(new Date(), file, new Set(file.records.map(hashOf)));
  if (problem !== undefined)
    say(
      problem === "damaged"
        ? "joins may be missing here: this host's record of new members was damaged"
        : "this host cannot read its record of new members",
    );
  for (const notice of notices) say(noticeLine(notice, (hostId) => names.get(hostId) ?? hostId));
  if (notices.length === 0 && problem === undefined) say("nobody joined in the last 7 days");
  return problem === undefined ? 0 : 1;
}
