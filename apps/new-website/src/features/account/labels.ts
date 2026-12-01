import type { MembershipRole, OrganizationStatus, OrganizationSummary } from "./types";

/** Display labels shared by the server-rendered list and the client setup watcher. */
export const ROLE_LABELS: Record<MembershipRole, string> = {
  owner: "Owner",
  admin: "Admin",
  qa_lead: "QA Lead",
  qa_tester: "QA Tester",
  viewer: "Viewer",
};

export const STATUS_LABELS: Record<OrganizationStatus, string> = {
  trial: "Trial",
  active: "Active",
  past_due: "Payment due",
  read_only: "Read-only",
  suspended: "Suspended",
  deleted: "Deleted",
};

export type ChipTone = "accent" | "ok" | "warn" | "bad" | "muted";

/** The status chip of an organization row: set-up state first, then the subscription state. */
export function organizationChip(org: Pick<OrganizationSummary, "status" | "trialDaysLeft" | "provisioningStatus">): { label: string; tone: ChipTone } {
  if (org.provisioningStatus === "failed") return { label: "Setup failed", tone: "bad" };
  if (org.provisioningStatus !== "ready") return { label: "Setting up…", tone: "accent" };
  if (org.status === "trial" && org.trialDaysLeft !== null) {
    return { label: `Trial · ${org.trialDaysLeft} day${org.trialDaysLeft === 1 ? "" : "s"} left`, tone: "accent" };
  }
  const tone: ChipTone =
    org.status === "active" ? "ok" : org.status === "read_only" || org.status === "past_due" ? "warn" : org.status === "trial" ? "accent" : "bad";
  return { label: STATUS_LABELS[org.status], tone };
}
