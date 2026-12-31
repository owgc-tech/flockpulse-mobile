/**
 * FP-343 — keep the app's own calendar and Reminders entries in step with
 * changes made on other devices (cancel, move, edit, invite removal, RSVP or
 * task changes). Runs on every events load; changes reach the phone only
 * when the app loads its events.
 *
 * Never throws. Each link is handled on its own: a failure is logged and the
 * link is left as it was, so the next load retries it. Nothing is deleted
 * just because it is missing from a list; the server is asked about that
 * item first (at most MAX_CONFIRM_CALLS calls per run).
 */
import type { MyEvent } from "@/src/features/events/types";
import type { MyTaskAssignment } from "@/src/features/tasks/types";
import { getEventById } from "@/src/features/events/services/events.service";
import { listEventTaskAssignments, listMyTaskAssignments } from "@/src/features/tasks/services/tasks.service";
import { getCalendarModule, getLegacyCalendarModule, type CalendarModule } from "./calendarModule";
import { runSerial } from "./calendarQueue";
import { getAddEventsEnabled, getAddTasksEnabled } from "./calendarSettings.service";
import {
  listEventEntries,
  removeEventEntry,
  setEventEntry,
  type CalendarEntryLink,
  type TaskEntryLink,
  type TaskEntryStore,
} from "./calendarEntries.store";
import { getCurrentUserId, isOwnLink } from "./currentUser";
import { hasCalendarPermission, removeEntry } from "./eventCalendar.service";
import {
  backfillTaskCalendarEntriesOnce,
  canWriteTarget,
  currentTaskTargets,
  removeTaskEntryFromPhone,
  type TaskTarget,
} from "./taskCalendar.service";
import { buildEventEntryDetails, eventSnapshot } from "./eventEntries";
import { buildTaskCalendarDetails, buildTaskReminderDetails } from "./taskEntries";
import { eventGoneFromDetail, planEventEntry, planTaskEntry, taskSnapshotFor, type DetailCheck } from "./reconcilePlan";

export const MAX_CONFIRM_CALLS = 20;

function warn(message: string, err?: unknown) {
  console.warn(`[calendar] ${message}`, err ?? "");
}

function errorInfo(err: unknown): { code?: string; status?: number } {
  const e = err as { code?: unknown; status?: unknown } | null;
  return {
    code: typeof e?.code === "string" ? e.code : undefined,
    status: typeof e?.status === "number" ? e.status : undefined,
  };
}

class Run {
  confirmCalls = 0;
  private details = new Map<string, DetailCheck>();
  /** Events this run found cancelled or gone; their task entries go too. */
  goneEvents = new Set<string>();
  /** Missing-task answers, shared by a task's Reminder and calendar entry. */
  taskConfirmations = new Map<string, boolean>();

  canConfirm(): boolean {
    return this.confirmCalls < MAX_CONFIRM_CALLS;
  }

  /** null = over the cap this run; try again next load. */
  async eventDetail(eventId: string): Promise<DetailCheck | null> {
    const cached = this.details.get(eventId);
    if (cached) return cached;
    if (!this.canConfirm()) return null;
    this.confirmCalls++;
    let check: DetailCheck;
    try {
      const detail = await getEventById(eventId);
      check = { ok: true, effectiveStatus: String(detail.effective_status) };
    } catch (err) {
      check = { ok: false, ...errorInfo(err) };
    }
    this.details.set(eventId, check);
    return check;
  }
}

async function updateEventEntry(Cal: CalendarModule, eventId: string, link: CalendarEntryLink, event: MyEvent) {
  const details = buildEventEntryDetails(event);
  let entry;
  try {
    entry = await Cal.ExpoCalendarEvent.get(link.entryId);
  } catch {
    // Deleted by hand: never recreate or update it.
    await setEventEntry(eventId, { ...link, gone: true });
    return;
  }
  await entry.update(details);
  await setEventEntry(eventId, { ...link, snapshot: eventSnapshot(details), end: event.end_datetime });
}

async function reconcileEvents(events: MyEvent[], userId: string | null, run: Run): Promise<void> {
  if (!(await getAddEventsEnabled())) return;
  const Cal = getCalendarModule();
  if (!Cal || !(await hasCalendarPermission(Cal))) return;

  const byId = new Map(events.map((e) => [e.id, e]));
  const links = await listEventEntries();
  for (const [eventId, link] of Object.entries(links)) {
    if (!link || typeof link.entryId !== "string" || !isOwnLink(link, userId)) continue;
    try {
      const event = byId.get(eventId);
      const plan = planEventEntry(link, event);
      if (plan === "forget") {
        await removeEventEntry(eventId);
      } else if (plan === "delete") {
        if (event?.effective_status === "CANCELLED") run.goneEvents.add(eventId);
        await removeEntry(Cal, eventId, link.entryId);
      } else if (plan === "update" && event) {
        await updateEventEntry(Cal, eventId, link, event);
      } else if (plan === "confirm") {
        const check = await run.eventDetail(eventId);
        if (check && eventGoneFromDetail(check)) {
          run.goneEvents.add(eventId);
          await removeEntry(Cal, eventId, link.entryId);
        } else if (check) {
          warn("event missing from the list but still there; entry kept");
        }
      }
    } catch (err) {
      warn("could not check an event entry; will retry", err);
    }
  }
}

async function updateTaskEntry(store: TaskEntryStore, assignmentId: string, link: TaskEntryLink, a: MyTaskAssignment) {
  if (link.kind === "reminder") {
    const Legacy = getLegacyCalendarModule();
    if (!Legacy) return;
    try {
      await Legacy.getReminderAsync(link.entryId);
    } catch {
      await store.set(assignmentId, { ...link, gone: true });
      return;
    }
    await Legacy.updateReminderAsync(link.entryId, buildTaskReminderDetails(a));
  } else {
    const Cal = getCalendarModule();
    if (!Cal) return;
    let entry;
    try {
      entry = await Cal.ExpoCalendarEvent.get(link.entryId);
    } catch {
      await store.set(assignmentId, { ...link, gone: true });
      return;
    }
    await entry.update(buildTaskCalendarDetails(a));
  }
  await store.set(assignmentId, { ...link, snapshot: taskSnapshotFor(link, a), end: a.end_datetime });
}

/** For a task missing from tasks/mine: true = delete, false = keep, null = over the cap. */
async function confirmTaskGone(link: TaskEntryLink, assignmentId: string, run: Run): Promise<boolean | null> {
  if (run.goneEvents.has(link.eventId)) return true;
  const cached = run.taskConfirmations.get(assignmentId);
  if (cached !== undefined) return cached;
  const detail = await run.eventDetail(link.eventId);
  if (detail === null) return null;
  if (eventGoneFromDetail(detail)) {
    run.goneEvents.add(link.eventId);
    return true;
  }
  if (!run.canConfirm()) return null;
  run.confirmCalls++;
  let result: boolean;
  try {
    const rows = await listEventTaskAssignments(link.eventId);
    result = !rows.some((r) => r.id === assignmentId);
    if (!result) warn("task missing from My Tasks but still on the event; entry kept");
  } catch (err) {
    warn("could not confirm a missing task; will retry", err);
    return false;
  }
  run.taskConfirmations.set(assignmentId, result);
  return result;
}

async function reconcileTasks(userId: string | null, run: Run): Promise<void> {
  if (!(await getAddTasksEnabled())) return;

  // Each place a task goes (iPhone: Reminder + calendar entry; Android:
  // calendar entry) has its own links and is checked on its own.
  const work: { target: TaskTarget; own: [string, TaskEntryLink][] }[] = [];
  for (const target of currentTaskTargets()) {
    const links = await target.store.list();
    const own = Object.entries(links).filter(([, l]) => l && typeof l.entryId === "string" && isOwnLink(l, userId));
    if (own.length === 0) continue;
    if (!(await canWriteTarget(target.kind))) continue;
    work.push({ target, own });
  }
  if (work.length === 0) return;

  let assignments: MyTaskAssignment[];
  try {
    assignments = await listMyTaskAssignments();
  } catch (err) {
    warn("could not load My Tasks; task entries checked next time", err);
    return; // nothing is deleted on a failed fetch
  }
  const byId = new Map(assignments.map((a) => [a.id, a]));

  for (const { target, own } of work) {
    for (const [assignmentId, link] of own) {
      try {
        const a = byId.get(assignmentId);
        let plan = planTaskEntry(link, a);
        if (run.goneEvents.has(link.eventId) && plan !== "forget") plan = "delete";
        if (plan === "forget") {
          await target.store.remove(assignmentId);
        } else if (plan === "delete") {
          await removeTaskEntryFromPhone(target.store, assignmentId, link);
        } else if (plan === "update" && a) {
          await updateTaskEntry(target.store, assignmentId, link, a);
        } else if (plan === "confirm") {
          const gone = await confirmTaskGone(link, assignmentId, run);
          if (gone) await removeTaskEntryFromPhone(target.store, assignmentId, link);
        }
      } catch (err) {
        warn("could not check a task entry; will retry", err);
      }
    }
  }
}

/** Called on every events load. Never throws. */
export function reconcileCalendarEntries(events: MyEvent[]): Promise<void> {
  return runSerial(async () => {
    const userId = await getCurrentUserId();
    const run = new Run();
    await reconcileEvents(events, userId, run);
    await reconcileTasks(userId, run);
  })
    .catch((err) => warn("calendar check failed", err))
    // Outside the queue: it queues its own work.
    .then(() => backfillTaskCalendarEntriesOnce());
}
