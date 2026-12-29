// FP-335: pure helpers for the feedback on/off switch. No React and no runtime
// imports, so it runs under plain tsx; errors are duck-typed.
import type { DashboardStats } from "@/src/features/dashboard/types";
import type { PendingSelfReportRow } from "@/src/features/self-reports/types";

export const FEEDBACK_OFF_MESSAGE = "Feedback is turned off for this event.";

// Hidden unless the server explicitly says the community switch is on, so an
// older server (no value) shows nothing.
export function showFeedbackSwitch({
  communityFeedbackEnabled,
  isAnnouncement,
}: {
  communityFeedbackEnabled: boolean | null | undefined;
  isAnnouncement: boolean;
}): boolean {
  return communityFeedbackEnabled === true && !isAnnouncement;
}

// The server's default is on, so only "off" needs sending.
export function feedbackFieldForCreate({ show, value }: { show: boolean; value: boolean }): { feedbackEnabled?: false } {
  return show && value === false ? { feedbackEnabled: false } : {};
}

// Sent only when changed, so saving other fields never touches the switch.
export function feedbackFieldForEdit({
  show,
  value,
  initial,
}: {
  show: boolean;
  value: boolean;
  initial: boolean;
}): { feedbackEnabled?: boolean } {
  return show && value !== initial ? { feedbackEnabled: value } : {};
}

// A missing value (older server) counts as on.
export function isFeedbackAsked(row: Pick<PendingSelfReportRow, "feedback_enabled">): boolean {
  return row.feedback_enabled !== false;
}

export function isFeedbackOffRefusal(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const { code, message } = err as { code?: unknown; message?: unknown };
  return code === "VALIDATION_ERROR" && typeof message === "string" && message.includes("Feedback is turned off");
}

// The server leaves `rating` out for an event with feedback off.
export function hasRatingCard(stats: Pick<DashboardStats, "rating">): boolean {
  return stats.rating != null;
}
