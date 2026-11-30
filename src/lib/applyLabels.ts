import type { ApplicationStatus } from "@/lib/db/schema";
import { color } from "@/lib/tokens";

/** Statuses where Lookout is still working, so a page showing one should check back (#1662). */
export const APPLY_WORKING: readonly ApplicationStatus[] = ["queued", "scanning", "drafting", "submitting"];

/** Whether any find on the board has an application Lookout is still working on. */
export const anyApplying = (finds: { application: { status: ApplicationStatus } | null }[]) => finds.some((f) => !!f.application && APPLY_WORKING.includes(f.application.status));

/** Status words and colors for auto-apply, shared by the board and the Auto-apply page. */
export function applicationLabel(status: ApplicationStatus, queuedBy: "user" | "auto") {
  const S: Record<ApplicationStatus, [string, string, string]> = {
    queued: [queuedBy === "auto" ? "Auto-queued" : "Queued", color.surface, "#3B362C"],
    scanning: ["Reading the application", "#FDE7D3", "#7A3A10"],
    drafting: ["Drafting", "#FDE7D3", "#7A3A10"],
    needs_review: ["Ready for your review", "#FCEBD7", "#7A3A10"],
    approved: ["Approved, ready to send", "#E3EFDD", color.greenText],
    submitting: ["Sending", "#E3EFDD", color.greenText],
    submitted: ["Applied", "#E3EFDD", color.greenText],
    manual: ["Finish by hand", "#FBEDEA", "#99220F"],
    failed: ["Didn't work", "#FBEDEA", "#99220F"],
    canceled: ["Canceled", color.border, "#5E574D"],
  };
  const [label, bg, ink] = S[status];
  return { label, bg, ink };
}

/**
 * Where "View application" on a find goes (#1662): straight to the application once there is something to open,
 * as the Auto-apply list does; while it is queued, being drafted, failed or canceled, its row in the list.
 */
export const applicationHref = (a: { id: string; status: ApplicationStatus }) =>
  a.status === "needs_review" || a.status === "manual" || a.status === "approved" || a.status === "submitted" ? `/apply/${a.id}` : `/apply#app-${a.id}`;
