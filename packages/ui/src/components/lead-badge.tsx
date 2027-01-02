import { cn } from "../lib/cn.ts";
import { Badge } from "./badge.tsx";

/** What the lead is called wherever a person picks a terminal; the palette and the sidebar's search find it by this word. */
export const LEAD_LABEL = "Lead";

/**
 * Marks the terminal that leads the others, beside its name: the word itself, so it reads without colour and aloud. It is
 * a role, not a state, so it takes the neutral tone, in the primary ink to stand out from muted names.
 */
export function LeadBadge({ className }: { readonly className?: string }) {
  return <Badge className={cn("text-foreground", className)}>{LEAD_LABEL}</Badge>;
}
