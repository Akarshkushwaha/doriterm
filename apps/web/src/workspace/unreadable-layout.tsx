import { EmptyState, Notice } from "@doriface/ui";
import { TriangleAlert } from "lucide-react";
import type { UnreadableLayout } from "./use-layout-docs.ts";

export type { UnreadableLayout };

export const unreadableTitle = (machine: string): string => `Could not read the tabs on ${machine}`;
export const unreadableDetail = (reason: string): string =>
  `${reason.replace(/\.$/, "")}. Its spaces and tabs are still on the machine; they come back as soon as the layout can be read.`;

/**
 * A connected machine's layout that parsed but this version cannot read: its row and the empty workspace say so, never
 * an empty list that reads as "no spaces" or "connected" (#5378).
 */
export function UnreadableLayoutNotice({
  unreadable,
  standalone = false,
}: {
  readonly unreadable: readonly UnreadableLayout[];
  /** No tab is on screen: the notice stands alone where the tabs would be, centred like the empty workspace. */
  readonly standalone?: boolean;
}) {
  if (unreadable.length === 0) return null;
  if (standalone && unreadable.length === 1) {
    const only = unreadable[0];
    if (only === undefined) return null;
    return (
      <EmptyState
        className="flex-1"
        icon={<TriangleAlert aria-hidden />}
        title={unreadableTitle(only.machine)}
        description={unreadableDetail(only.reason)}
      />
    );
  }
  return (
    <div className={standalone ? "flex shrink-0 flex-col gap-2 p-2" : "mx-2 mt-2 flex shrink-0 flex-col gap-2"}>
      {unreadable.map(({ machine, reason }, at) => (
        <Notice key={`${machine}:${at}`} tone="warning" title={unreadableTitle(machine)}>
          {unreadableDetail(reason)}
        </Notice>
      ))}
    </div>
  );
}

/** The notice under a machine's row in the sidebar: its name, and why its layout cannot be read (#5378). */
export function UnreadableRowNotice({ machine, reason }: UnreadableLayout) {
  return (
    <Notice tone="warning" className="mx-1 mt-1" title={unreadableTitle(machine)}>
      {unreadableDetail(reason)}
    </Notice>
  );
}
