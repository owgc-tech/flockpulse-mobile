/**
 * FP-342 — pure helpers for task entries (no React Native imports, so the
 * test script can load them directly).
 */
import type { MyTaskAssignment, TaskResponseStatus } from "@/src/features/tasks/types";

type TaskFields = Pick<
  MyTaskAssignment,
  "task_name" | "event_name" | "start_datetime" | "end_datetime" | "location_name"
>;

export function isTaskCalendarEligible(
  a: Pick<MyTaskAssignment, "effective_status" | "end_datetime">,
  now: Date = new Date(),
): boolean {
  if (a.effective_status === "CANCELLED") return false;
  const end = new Date(a.end_datetime).getTime();
  return Number.isFinite(end) && end > now.getTime();
}

export function taskEntryTitle(a: Pick<MyTaskAssignment, "task_name" | "event_name">): string {
  return `${a.task_name}: ${a.event_name}`;
}

function venue(a: Pick<MyTaskAssignment, "location_name">): string {
  return (a.location_name ?? "").trim();
}

/** iPhone Reminder: due at the event start, venue in the notes. */
export function buildTaskReminderDetails(a: TaskFields) {
  const place = venue(a);
  const start = new Date(a.start_datetime);
  return {
    title: taskEntryTitle(a),
    startDate: start,
    dueDate: start,
    ...(place ? { location: place } : {}),
    notes: [place ? `Venue: ${place}` : null, "Added by FlockPulse"].filter(Boolean).join("\n"),
  };
}

/** Android calendar entry titled "Task: …" at the event's time. */
export function buildTaskCalendarDetails(a: TaskFields) {
  const place = venue(a);
  return {
    title: `Task: ${taskEntryTitle(a)}`,
    startDate: new Date(a.start_datetime),
    endDate: new Date(a.end_datetime),
    location: place || null,
    notes: "Added by FlockPulse",
  };
}

/** FP-343: what the app writes for this task entry, to tell later whether it changed. */
export function taskSnapshot(details: {
  title: string;
  startDate: Date;
  endDate?: Date;
  dueDate?: Date;
  location?: string | null;
  notes: string;
}): string {
  return JSON.stringify([
    details.title,
    details.startDate.toISOString(),
    details.endDate?.toISOString() ?? null,
    details.dueDate?.toISOString() ?? null,
    details.location ?? null,
    details.notes,
  ]);
}

export type TaskCalendarAction = "add" | "remove" | "none";

export function taskCalendarAction(response: TaskResponseStatus | null, hasEntry: boolean): TaskCalendarAction {
  if (response === "COMMITTED") return hasEntry ? "none" : "add";
  return hasEntry ? "remove" : "none";
}
