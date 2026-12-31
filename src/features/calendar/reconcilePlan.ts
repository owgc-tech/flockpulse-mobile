/**
 * FP-343 — pure decisions for keeping entries in step (no React Native
 * imports, so the test script can load them directly).
 *
 * "confirm" means the item is missing from a list. The lists can come back
 * incomplete without an error, so missing is never enough to delete: the
 * service asks the server about that one item first.
 */
import type { MyEvent } from "@/src/features/events/types";
import type { MyTaskAssignment } from "@/src/features/tasks/types";
import type { CalendarEntryLink, TaskEntryLink } from "./calendarEntries.store";
import { buildEventEntryDetails, eventSnapshot } from "./eventEntries";
import { buildTaskCalendarDetails, buildTaskReminderDetails, taskSnapshot } from "./taskEntries";

export type EntryPlan = "confirm" | "delete" | "forget" | "update" | "keep";

function isFuture(iso: string | undefined, now: Date): boolean {
  if (!iso) return true; // unknown end: be careful and confirm rather than forget
  const t = new Date(iso).getTime();
  return !Number.isFinite(t) || t > now.getTime();
}

export function planEventEntry(link: CalendarEntryLink, event: MyEvent | undefined, now: Date = new Date()): EntryPlan {
  if (!event) return isFuture(link.end, now) ? "confirm" : "forget";
  if (event.effective_status === "CANCELLED") return "delete";
  if (event.rsvp_status !== "YES") return "delete";
  if (link.gone) return "keep";
  return eventSnapshot(buildEventEntryDetails(event)) === link.snapshot ? "keep" : "update";
}

export function taskSnapshotFor(link: Pick<TaskEntryLink, "kind">, a: MyTaskAssignment): string {
  return taskSnapshot(link.kind === "reminder" ? buildTaskReminderDetails(a) : buildTaskCalendarDetails(a));
}

export function planTaskEntry(link: TaskEntryLink, a: MyTaskAssignment | undefined, now: Date = new Date()): EntryPlan {
  if (!a) return isFuture(link.end, now) ? "confirm" : "forget";
  if (a.my_response !== "COMMITTED" || a.effective_status === "CANCELLED") return "delete";
  if (link.gone) return "keep";
  return taskSnapshotFor(link, a) === link.snapshot ? "keep" : "update";
}

export type DetailCheck =
  | { ok: true; effectiveStatus: string }
  | { ok: false; code?: string; status?: number };

/**
 * Delete only when the server says the event is cancelled, gone (NOT_FOUND)
 * or no longer visible to this member (FORBIDDEN_SCOPE). Decided on the
 * error code only: other 403s and 404s (billing gate, a proxy, an old
 * server's page) are not "event gone".
 */
export function eventGoneFromDetail(check: DetailCheck): boolean {
  if (check.ok) return check.effectiveStatus === "CANCELLED";
  return check.code === "NOT_FOUND" || check.code === "FORBIDDEN_SCOPE";
}
