/**
 * FP-342 — committed tasks go to iPhone Reminders (default list) or, on
 * Android, to the calendar as "Task: …" entries. Correction (Dec 31): on
 * iPhone they also go to the default calendar as "Task: …" entries, so
 * they reach Google Calendar too.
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
import {
  getAddTasksEnabled,
  getTaskCalendarBackfillDone,
  setAddTasksEnabled,
  setTaskCalendarBackfillDone,
} from "./calendarSettings.service";
import { taskTargets, type TaskEntryLink, type TaskEntryStore } from "./calendarEntries.store";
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

export type TaskTarget = ReturnType<typeof taskTargets>[number];

/** The places a committed task goes on this phone (see taskTargets). */
export function currentTaskTargets(): TaskTarget[] {
  return taskTargets(Platform.OS);
}

/** Whether the app may write to this target now (module present, permission granted). */
export async function canWriteTarget(kind: TaskEntryLink["kind"]): Promise<boolean> {
  if (kind === "reminder") return getLegacyCalendarModule() !== null && (await hasRemindersPermission());
  const Cal = getCalendarModule();
  return Cal !== null && (await hasCalendarPermission(Cal));
}

async function addToTarget(a: MyTaskAssignment, target: TaskTarget): Promise<void> {
  const ownerId = await getCurrentUserId();
  const tracking = { end: a.end_datetime, ...(ownerId ? { ownerId } : {}) };
  if (target.kind === "reminder") {
    const Legacy = getLegacyCalendarModule();
    if (!Legacy) return;
    try {
      // null = the phone's default Reminders list.
      const details = buildTaskReminderDetails(a);
      const id = await Legacy.createReminderAsync(null, details);
      await target.store.set(a.id, {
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
    await target.store.set(a.id, {
      entryId: created.id, kind: "event", calendarId: calendar.id, eventId: a.event_id, snapshot: taskSnapshot(details), ...tracking,
    });
  } catch (err) {
    warn("could not add the task entry", err);
  }
}

export async function removeTaskEntryFromPhone(
  store: TaskEntryStore,
  assignmentId: string,
  link: TaskEntryLink,
): Promise<void> {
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
  await store.remove(assignmentId);
}

async function applyNow(a: MyTaskAssignment, response: TaskResponseStatus | null): Promise<void> {
  if (!(await getAddTasksEnabled())) return;
  const userId = await getCurrentUserId();
  // Each place (Reminder, calendar entry) is handled on its own: one that
  // can't be written (permission not granted) never blocks the other.
  for (const target of currentTaskTargets()) {
    if (!(await canWriteTarget(target.kind))) continue;
    const link = await target.store.get(a.id);
    // FP-343: another account's entry on this phone is left alone.
    if (link && !isOwnLink(link, userId)) continue;
    const action = taskCalendarAction(response, link !== null);
    if (action === "add" && isTaskCalendarEligible(a)) {
      await addToTarget(a, target);
    } else if (action === "remove" && link) {
      await removeTaskEntryFromPhone(target.store, a.id, link);
    }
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

/**
 * Preferences switch turned on. iPhone asks for Reminders (needed) and then
 * calendar access (if refused, tasks still go to Reminders); Android asks
 * for calendar access.
 */
export async function enableAddTasks(): Promise<EnableAddTasksResult> {
  const Cal = getCalendarModule();
  if (!Cal || (isIos() && !getLegacyCalendarModule())) return "unavailable";
  try {
    const permission = isIos() ? await Cal.requestRemindersPermissions() : await Cal.requestCalendarPermissions();
    if (!permission.granted) return "denied";
    if (isIos()) {
      try {
        await Cal.requestCalendarPermissions();
      } catch (err) {
        warn("calendar permission request failed; tasks go to Reminders only", err);
      }
    }
  } catch (err) {
    warn("permission request failed", err);
    return "denied";
  }
  await setAddTasksEnabled(true);
  await setTaskCalendarBackfillDone();
  // Same default as events: turning on also adds tasks already committed.
  void addCommittedTasks();
  return "on";
}

/** Preferences switch turned off. Existing entries and their links stay. */
export async function disableAddTasks(): Promise<void> {
  await setAddTasksEnabled(false);
}

/**
 * Correction (Dec 31): iPhones that already had the tasks switch on before
 * "Task: …" calendar entries existed get them once for their upcoming
 * committed tasks. Places that already have an entry are skipped, and an
 * entry deleted by hand stays deleted. Runs once per phone. Never throws.
 * Must be called outside the shared queue (addCommittedTasks queues work).
 */
export async function backfillTaskCalendarEntriesOnce(): Promise<void> {
  try {
    if (!isIos() || !(await getAddTasksEnabled()) || (await getTaskCalendarBackfillDone())) return;
    if (!(await canWriteTarget("event"))) return; // try again once calendar access is granted
    await setTaskCalendarBackfillDone();
    await addCommittedTasks();
  } catch (err) {
    warn("task calendar backfill failed", err);
  }
}
