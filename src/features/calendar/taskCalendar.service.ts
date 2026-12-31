/**
 * FP-342 — committed tasks go to iPhone Reminders (default list) or, on
 * Android, to the calendar as "Task: …" entries.
 *
 * Nothing here throws: a problem is logged and never blocks My Tasks or
 * Preferences. Uses the same one-at-a-time queue as the event entries.
 * Task actions only read and write the task entry map, never event entries.
 */
import { Platform } from "react-native";
import type { MyTaskAssignment, TaskResponseStatus } from "@/src/features/tasks/types";
import { listMyTaskAssignments } from "@/src/features/tasks/services/tasks.service";
import { getCalendarModule, getLegacyCalendarModule } from "./calendarModule";
import { runSerial } from "./calendarQueue";
import { getAddTasksEnabled, setAddTasksEnabled } from "./calendarSettings.service";
import { getTaskEntry, removeTaskEntry, setTaskEntry, type TaskEntryLink } from "./calendarEntries.store";
import { getTargetCalendar, hasCalendarPermission } from "./eventCalendar.service";
import { getCurrentUserId, isOwnLink } from "./currentUser";
import {
  buildTaskCalendarDetails,
  buildTaskReminderDetails,
  isTaskCalendarEligible,
  taskCalendarAction,
  taskSnapshot,
} from "./taskEntries";

function warn(message: string, err?: unknown) {
  console.warn(`[calendar] ${message}`, err ?? "");
}

const isIos = () => Platform.OS === "ios";

async function hasRemindersPermission(): Promise<boolean> {
  const Cal = getCalendarModule();
  if (!Cal) return false;
  try {
    return (await Cal.getRemindersPermissions()).granted;
  } catch (err) {
    warn("could not read Reminders permission", err);
    return false;
  }
}

export async function canWrite(): Promise<boolean> {
  if (isIos()) return getLegacyCalendarModule() !== null && (await hasRemindersPermission());
  const Cal = getCalendarModule();
  return Cal !== null && (await hasCalendarPermission(Cal));
}

async function addTaskEntry(a: MyTaskAssignment): Promise<void> {
  const ownerId = await getCurrentUserId();
  const tracking = { end: a.end_datetime, ...(ownerId ? { ownerId } : {}) };
  if (isIos()) {
    const Legacy = getLegacyCalendarModule();
    if (!Legacy) return;
    try {
      // null = the phone's default Reminders list.
      const details = buildTaskReminderDetails(a);
      const id = await Legacy.createReminderAsync(null, details);
      await setTaskEntry(a.id, {
        entryId: id, kind: "reminder", calendarId: null, eventId: a.event_id, snapshot: taskSnapshot(details), ...tracking,
      });
    } catch (err) {
      // e.g. no default Reminders list on this iPhone.
      warn("could not add the reminder", err);
    }
    return;
  }
  const Cal = getCalendarModule();
  if (!Cal) return;
  const calendar = await getTargetCalendar(Cal);
  if (!calendar) return;
  try {
    const details = buildTaskCalendarDetails(a);
    const created = await calendar.createEvent(details);
    await setTaskEntry(a.id, {
      entryId: created.id, kind: "event", calendarId: calendar.id, eventId: a.event_id, snapshot: taskSnapshot(details), ...tracking,
    });
  } catch (err) {
    warn("could not add the task entry", err);
  }
}

export async function removeTaskEntryFromPhone(assignmentId: string, link: TaskEntryLink): Promise<void> {
  try {
    if (link.kind === "reminder") {
      const Legacy = getLegacyCalendarModule();
      if (Legacy) await Legacy.deleteReminderAsync(link.entryId);
    } else {
      const Cal = getCalendarModule();
      if (Cal) await (await Cal.ExpoCalendarEvent.get(link.entryId)).delete();
    }
  } catch (err) {
    // Already gone (deleted by hand): nothing left to delete.
    warn("task entry to delete was not found", err);
  }
  await removeTaskEntry(assignmentId);
}

async function applyNow(a: MyTaskAssignment, response: TaskResponseStatus | null): Promise<void> {
  if (!(await getAddTasksEnabled())) return;
  if (!(await canWrite())) return;
  const link = await getTaskEntry(a.id);
  // FP-343: another account's entry on this phone is left alone.
  if (link && !isOwnLink(link, await getCurrentUserId())) return;
  const action = taskCalendarAction(response, link !== null);
  if (action === "add" && isTaskCalendarEligible(a)) {
    await addTaskEntry(a);
  } else if (action === "remove" && link) {
    await removeTaskEntryFromPhone(a.id, link);
  }
}

/** Called after a task response is saved. Never throws. */
export function applyTaskResponseToCalendar(
  assignment: MyTaskAssignment,
  response: TaskResponseStatus | null,
): Promise<void> {
  return runSerial(() => applyNow(assignment, response)).catch((err) => warn("task calendar update failed", err));
}

/** Adds every upcoming committed task that has no entry yet. Never throws. */
export async function addCommittedTasks(): Promise<void> {
  try {
    const assignments = await listMyTaskAssignments();
    for (const a of assignments) {
      if (a.my_response !== "COMMITTED" || !isTaskCalendarEligible(a)) continue;
      await applyTaskResponseToCalendar(a, "COMMITTED");
    }
  } catch (err) {
    warn("adding committed tasks failed", err);
  }
}

export type EnableAddTasksResult = "on" | "unavailable" | "denied";

/** Preferences switch turned on. iPhone asks for Reminders; Android for calendar access. */
export async function enableAddTasks(): Promise<EnableAddTasksResult> {
  const Cal = getCalendarModule();
  if (!Cal || (isIos() && !getLegacyCalendarModule())) return "unavailable";
  try {
    const permission = isIos() ? await Cal.requestRemindersPermissions() : await Cal.requestCalendarPermissions();
    if (!permission.granted) return "denied";
  } catch (err) {
    warn("permission request failed", err);
    return "denied";
  }
  await setAddTasksEnabled(true);
  // Same default as events: turning on also adds tasks already committed.
  void addCommittedTasks();
  return "on";
}

/** Preferences switch turned off. Existing entries and their links stay. */
export async function disableAddTasks(): Promise<void> {
  await setAddTasksEnabled(false);
}
