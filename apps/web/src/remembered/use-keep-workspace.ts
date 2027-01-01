import type { HcConnection } from "@doriface/client";
import { useEffect } from "react";
import { connectionStore } from "../connection/store.ts";
import { rosterFor } from "../roster/rosters.ts";
import { screenCache, targetOf } from "./page-cache.ts";
import { Saver } from "./saver.ts";
import { keepWorkspace, workspaceOf } from "./workspace.ts";

/** Keeps the workspace on `connection` on this device, for the next page to draw before it has one (#3232). */
export function useKeepWorkspace(connection: HcConnection): void {
  useEffect(() => {
    if (connection.closed) return undefined;
    const roster = rosterFor(connection);
    let last = "";
    const saver = new Saver(() => {
      const { state, settings } = connectionStore;
      // Only what the chosen machine shows, over the link it shows it on: a page that left it keeps nothing of it.
      if (connection.closed || state.phase !== "open" || state.connection !== connection) return;
      const kept = workspaceOf(connection.hello, roster);
      if (kept === undefined) return;
      const now = JSON.stringify(kept);
      if (now === last) return;
      last = now;
      void keepWorkspace(screenCache, targetOf(settings), kept);
    });
    const stops = [roster.subscribe(saver.changedShape), roster.live.subscribe(saver.changed)];
    saver.changed();
    return () => {
      for (const stop of stops) stop();
      saver.stop();
    };
  }, [connection]);
}
