/**
 * FP-343 (mobile) — keeping calendar / Reminders entries in step: standalone checks
 *
 * No test runner exists in this repo, so this is a plain script. The real
 * calendar modules are loaded; "expo", "expo-calendar", "expo-calendar/legacy",
 * "react-native", AsyncStorage, supabase and the events / tasks services are
 * stubbed. It cannot test a device, a build or the real server.
 *
 * Run:  npx tsx scripts/test-fp343-mobile.ts
 */

declare const require: { (id: string): any; resolve(id: string): string; cache: Record<string, unknown> };
declare const process: { cwd(): string; exit(code: number): never };
const Module = require("module");
const path = require("path");

const storage = new Map<string, string>();
const asyncStorage = {
  getItem: async (k: string) => (storage.has(k) ? storage.get(k)! : null),
  setItem: async (k: string, v: string) => void storage.set(k, v),
};
let platformOS = "ios";
let userId: string | null = "u1";
let calendarGranted = true;
let remindersGranted = true;

const calEntries = new Map<string, any>(); // id -> details
const reminders = new Map<string, any>();
let calUpdates = 0;
let calDeletes = 0;
let remUpdates = 0;
let remDeletes = 0;
let detailCalls = 0;
let assignmentListCalls = 0;
let failDeleteOnce = false;

// server stubs
let detailResult: (id: string) => any = () => ({ effective_status: "SCHEDULED" });
let myTasksResult: () => any[] = () => [];
let eventTasksResult: (eventId: string) => any[] = () => [];

const fakeNext = {
  getCalendarPermissions: async () => ({ granted: calendarGranted }),
  getRemindersPermissions: async () => ({ granted: remindersGranted }),
  ExpoCalendarEvent: {
    get: async (id: string) => {
      if (!calEntries.has(id)) throw new Error("not found");
      return {
        update: async (d: any) => { calUpdates++; calEntries.set(id, d); },
        delete: async () => {
          if (failDeleteOnce) { failDeleteOnce = false; throw new Error("busy"); }
          calDeletes++; calEntries.delete(id);
        },
      };
    },
  },
};
const fakeLegacy = {
  getReminderAsync: async (id: string) => { if (!reminders.has(id)) throw new Error("not found"); return reminders.get(id); },
  updateReminderAsync: async (id: string, d: any) => { remUpdates++; reminders.set(id, d); return id; },
  deleteReminderAsync: async (id: string) => { if (!reminders.has(id)) throw new Error("not found"); remDeletes++; reminders.delete(id); },
};
class FakeApiError extends Error { constructor(public code: string, public status: number) { super(code); } }

const stubs: Record<string, () => unknown> = {
  expo: () => ({ isRunningInExpoGo: () => false, requireOptionalNativeModule: () => ({}) }),
  "expo-calendar": () => fakeNext,
  "expo-calendar/legacy": () => fakeLegacy,
  "react-native": () => ({ Platform: { get OS() { return platformOS; } } }),
  "@react-native-async-storage/async-storage": () => ({ default: asyncStorage, ...asyncStorage }),
  "@/src/lib/supabase": () => ({
    supabase: { auth: { getSession: async () => ({ data: { session: userId ? { user: { id: userId } } : null } }) } },
  }),
  "@/src/features/events/services/events.service": () => ({
    listMyEvents: async () => [],
    getEventById: async (id: string) => { detailCalls++; return detailResult(id); },
  }),
  "@/src/features/tasks/services/tasks.service": () => ({
    listMyTaskAssignments: async () => myTasksResult(),
    listEventTaskAssignments: async (eventId: string) => { assignmentListCalls++; return eventTasksResult(eventId); },
  }),
};
const mod = Module as { _load: (request: string, ...rest: unknown[]) => unknown };
const originalLoad = mod._load;
mod._load = function (request: string, ...rest: unknown[]) {
  if (request in stubs) return stubs[request]();
  return originalLoad.call(this, request, ...rest);
};

let passed = 0;
let failed = 0;
function check(label: string, ok: boolean) {
  if (ok) { passed++; console.log(`  PASS  ${label}`); }
  else { failed++; console.log(`  FAIL  ${label}`); }
}
console.warn = () => {};

const calDir = path.join(process.cwd(), "src", "features", "calendar");
const FILES = ["calendarModule.ts", "calendarQueue.ts", "calendarSettings.service.ts", "calendarEntries.store.ts",
  "currentUser.ts", "eventCalendar.service.ts", "taskCalendar.service.ts", "calendarReconcile.service.ts"];
function fresh() {
  for (const f of FILES) {
    try { delete require.cache[require.resolve(path.join(calDir, f))]; } catch { /* not loaded */ }
  }
  return require(path.join(calDir, "calendarReconcile.service.ts"));
}
function reset() {
  storage.clear(); calEntries.clear(); reminders.clear();
  calUpdates = 0; calDeletes = 0; remUpdates = 0; remDeletes = 0; detailCalls = 0; assignmentListCalls = 0;
  platformOS = "ios"; userId = "u1"; calendarGranted = true; remindersGranted = true; failDeleteOnce = false;
  detailResult = () => ({ effective_status: "SCHEDULED" });
  myTasksResult = () => []; eventTasksResult = () => [];
  storage.set("calendar_add_events_enabled", "1");
  storage.set("calendar_add_tasks_enabled", "1");
  storage.set("calendar_task_calendar_backfill_done", "1"); // one-time backfill tested in test-fp342
}
const plan = require(path.join(calDir, "reconcilePlan.ts"));
const entries = require(path.join(calDir, "eventEntries.ts"));
const taskEntries = require(path.join(calDir, "taskEntries.ts"));
const H = 3600000;
const iso = (ms: number) => new Date(Date.now() + ms).toISOString();
function ev(over: Record<string, unknown> = {}): any {
  return {
    id: "e1", name: "Community Assembly", start_datetime: iso(24 * H), end_datetime: iso(26 * H),
    location_name: "Parish Hall", location_address: "1 Main St", online_meeting_url: null, online_meeting_platform_label: null,
    effective_status: "SCHEDULED", rsvp_status: "YES", is_attendee: true,
    event_type: { id: "t", name: "CA", system_key: null }, ...over,
  };
}
function asg(over: Record<string, unknown> = {}): any {
  return {
    id: "a1", task_id: "t1", task_name: "Prayer Leader", event_id: "e1", event_name: "Community Assembly",
    start_datetime: iso(24 * H), end_datetime: iso(26 * H), location_name: "Parish Hall", effective_status: "SCHEDULED",
    my_response: "COMMITTED", ...over,
  };
}
const evSnap = (e: any) => entries.eventSnapshot(entries.buildEventEntryDetails(e));
const remSnap = (a: any) => taskEntries.taskSnapshot(taskEntries.buildTaskReminderDetails(a));
function seedEventLink(e: any, over: Record<string, unknown> = {}) {
  calEntries.set("cal-1", { title: e.name });
  const map = JSON.parse(storage.get("calendar_event_entries") ?? "{}");
  map[e.id] = { entryId: "cal-1", calendarId: "c", snapshot: evSnap(e), end: e.end_datetime, ownerId: "u1", ...over };
  storage.set("calendar_event_entries", JSON.stringify(map));
}
function seedTaskLink(a: any, over: Record<string, unknown> = {}) {
  reminders.set("rem-1", { title: a.task_name });
  const map = JSON.parse(storage.get("calendar_task_entries") ?? "{}");
  map[a.id] = { entryId: "rem-1", kind: "reminder", calendarId: null, eventId: a.event_id, snapshot: remSnap(a), end: a.end_datetime, ownerId: "u1", ...over };
  storage.set("calendar_task_entries", JSON.stringify(map));
}
const evLinks = () => JSON.parse(storage.get("calendar_event_entries") ?? "{}");
const taskLinks = () => JSON.parse(storage.get("calendar_task_entries") ?? "{}");

(async () => {
  console.log("reconcilePlan.ts (pure)");
  const base = ev();
  const link = { entryId: "x", calendarId: "c", snapshot: evSnap(base), end: base.end_datetime };
  check("event unchanged -> keep", plan.planEventEntry(link, base) === "keep");
  check("event moved -> update", plan.planEventEntry(link, ev({ start_datetime: iso(25 * H) })) === "update");
  check("event renamed -> update", plan.planEventEntry(link, ev({ name: "CA (new room)" })) === "update");
  check("event cancelled -> delete", plan.planEventEntry(link, ev({ effective_status: "CANCELLED" })) === "delete");
  check("RSVP no longer YES -> delete", plan.planEventEntry(link, ev({ rsvp_status: "TENTATIVE" })) === "delete");
  check("missing, future -> confirm", plan.planEventEntry(link, undefined) === "confirm");
  check("missing, past -> forget", plan.planEventEntry({ ...link, end: iso(-H) }, undefined) === "forget");
  check("gone + changed -> keep (not recreated)", plan.planEventEntry({ ...link, gone: true }, ev({ name: "X" })) === "keep");
  const baseTask = asg();
  const tl = { entryId: "r", kind: "reminder", calendarId: null, eventId: "e1", snapshot: remSnap(baseTask), end: baseTask.end_datetime };
  check("task unchanged -> keep", plan.planTaskEntry(tl, baseTask) === "keep");
  check("task moved -> update", plan.planTaskEntry(tl, asg({ start_datetime: iso(30 * H) })) === "update");
  check("task refused -> delete", plan.planTaskEntry(tl, asg({ my_response: "REFUSED" })) === "delete");
  check("task cancelled -> delete", plan.planTaskEntry(tl, asg({ effective_status: "CANCELLED" })) === "delete");
  check("task missing, future -> confirm", plan.planTaskEntry(tl, undefined) === "confirm");
  check("task missing, past -> forget", plan.planTaskEntry({ ...tl, end: iso(-H) }, undefined) === "forget");
  check("detail CANCELLED -> gone", plan.eventGoneFromDetail({ ok: true, effectiveStatus: "CANCELLED" }));
  check("detail SCHEDULED -> not gone", !plan.eventGoneFromDetail({ ok: true, effectiveStatus: "SCHEDULED" }));
  check("detail 404 -> gone", plan.eventGoneFromDetail({ ok: false, code: "NOT_FOUND", status: 404 }));
  check("detail 403 -> gone", plan.eventGoneFromDetail({ ok: false, code: "FORBIDDEN_SCOPE", status: 403 }));
  check("detail network error -> not gone", !plan.eventGoneFromDetail({ ok: false }));
  check("detail 500 -> not gone", !plan.eventGoneFromDetail({ ok: false, code: "INTERNAL", status: 500 }));
  check("detail 403 BILLING_LOCKED -> not gone", !plan.eventGoneFromDetail({ ok: false, code: "BILLING_LOCKED", status: 403 }));
  check("detail bare 404 without code -> not gone", !plan.eventGoneFromDetail({ ok: false, status: 404 }));

  console.log("calendarReconcile.service.ts");
  reset(); storage.set("calendar_add_events_enabled", "0"); storage.set("calendar_add_tasks_enabled", "0");
  seedEventLink(ev()); let s = fresh();
  await s.reconcileCalendarEntries([]);
  check("switches off: nothing touched", calDeletes === 0 && detailCalls === 0 && !!evLinks().e1);

  reset(); seedEventLink(ev()); s = fresh();
  const moved = ev({ start_datetime: iso(48 * H), end_datetime: iso(50 * H) });
  await s.reconcileCalendarEntries([moved]);
  check("moved: entry updated in place", calUpdates === 1 && calEntries.get("cal-1").startDate.toISOString() === moved.start_datetime);
  check("moved: snapshot saved", evLinks().e1.snapshot === evSnap(moved) && evLinks().e1.end === moved.end_datetime);
  await s.reconcileCalendarEntries([moved]);
  check("unchanged next run: no second update", calUpdates === 1);

  reset(); seedEventLink(ev()); s = fresh();
  await s.reconcileCalendarEntries([ev({ rsvp_status: "NO" })]);
  check("RSVP changed elsewhere: entry deleted, link removed", calDeletes === 1 && !evLinks().e1);

  reset(); seedEventLink(ev()); seedTaskLink(asg()); s = fresh();
  detailResult = () => ({ effective_status: "CANCELLED" });
  myTasksResult = () => [];
  await s.reconcileCalendarEntries([]); // cancelled events are left out of events/mine
  check("cancelled (missing + detail CANCELLED): event entry deleted", calDeletes === 1 && !evLinks().e1);
  check("cancelled: its task entry deleted too", remDeletes === 1 && !taskLinks().a1);

  reset(); seedEventLink(ev()); s = fresh();
  detailResult = () => ({ effective_status: "SCHEDULED" });
  await s.reconcileCalendarEntries([]);
  check("missing but detail SCHEDULED: entry kept", calDeletes === 0 && !!evLinks().e1);

  reset(); seedEventLink(ev()); s = fresh();
  detailResult = () => { throw new Error("Network request failed"); };
  await s.reconcileCalendarEntries([]);
  check("missing and detail fails (network): entry kept", calDeletes === 0 && !!evLinks().e1);

  reset(); seedEventLink(ev()); s = fresh();
  detailResult = () => { throw new FakeApiError("NOT_FOUND", 404); };
  await s.reconcileCalendarEntries([]);
  check("missing and detail 404: entry deleted", calDeletes === 1 && !evLinks().e1);

  reset(); seedEventLink(ev()); s = fresh();
  detailResult = () => { throw new FakeApiError("FORBIDDEN_SCOPE", 403); };
  await s.reconcileCalendarEntries([]);
  check("missing and detail 403 (removed from invite list): entry deleted", calDeletes === 1);

  reset(); seedEventLink(ev()); s = fresh();
  detailResult = () => { throw new FakeApiError("BILLING_LOCKED", 403); };
  await s.reconcileCalendarEntries([]);
  check("missing and detail 403 BILLING_LOCKED: entry kept", calDeletes === 0 && !!evLinks().e1);

  reset(); seedEventLink(ev({ end_datetime: iso(-2 * H) })); s = fresh();
  await s.reconcileCalendarEntries([]);
  check("past event off the list: link forgotten, entry kept, no server call", !evLinks().e1 && calEntries.size === 1 && detailCalls === 0);

  reset(); seedEventLink(ev()); calEntries.clear(); s = fresh();
  await s.reconcileCalendarEntries([ev({ name: "Renamed" })]);
  check("hand-deleted entry: marked gone, not recreated", evLinks().e1?.gone === true && calEntries.size === 0);
  await s.reconcileCalendarEntries([ev({ name: "Renamed again" })]);
  check("gone entry: no update attempt next run", calUpdates === 0 && calEntries.size === 0);

  reset(); seedEventLink(ev()); failDeleteOnce = true; s = fresh();
  await s.reconcileCalendarEntries([ev({ rsvp_status: "NO" })]);
  check("delete failure never throws (link handled like FP-176)", true);

  reset(); s = fresh();
  const map: any = {};
  for (let i = 0; i < 25; i++) map[`m${i}`] = { entryId: `cal-m${i}`, calendarId: "c", end: iso(10 * H), ownerId: "u1" };
  storage.set("calendar_event_entries", JSON.stringify(map));
  await s.reconcileCalendarEntries([]);
  check("confirm calls capped at 20 per run", detailCalls === 20);
  check("over-cap links kept for next load", Object.keys(evLinks()).length === 25);

  reset(); seedEventLink(ev(), { ownerId: "someone-else" }); s = fresh();
  await s.reconcileCalendarEntries([ev({ rsvp_status: "NO" })]);
  check("another account's link untouched", calDeletes === 0 && !!evLinks().e1);

  console.log("tasks");
  reset(); seedTaskLink(asg()); s = fresh();
  const movedTask = asg({ start_datetime: iso(48 * H), end_datetime: iso(50 * H) });
  myTasksResult = () => [movedTask];
  await s.reconcileCalendarEntries([ev()]);
  check("task on a moved event: reminder gets the new time", remUpdates === 1 && reminders.get("rem-1").dueDate.toISOString() === movedTask.start_datetime);
  check("task snapshot saved", taskLinks().a1.snapshot === remSnap(movedTask));

  reset(); seedTaskLink(asg()); s = fresh();
  myTasksResult = () => [asg({ my_response: "REFUSED" })];
  await s.reconcileCalendarEntries([ev()]);
  check("task refused elsewhere: reminder deleted", remDeletes === 1 && !taskLinks().a1);

  reset(); seedTaskLink(asg()); s = fresh();
  myTasksResult = () => [];
  eventTasksResult = () => [{ id: "a1" }];
  await s.reconcileCalendarEntries([ev()]);
  check("task missing but still on the event: kept", remDeletes === 0 && !!taskLinks().a1 && assignmentListCalls === 1);

  reset(); seedTaskLink(asg()); s = fresh();
  myTasksResult = () => [];
  eventTasksResult = () => [{ id: "other" }];
  await s.reconcileCalendarEntries([ev()]);
  check("task removed/reassigned (gone from event list): deleted", remDeletes === 1 && !taskLinks().a1);

  reset(); seedTaskLink(asg()); s = fresh();
  myTasksResult = () => { throw new Error("offline"); };
  await s.reconcileCalendarEntries([ev()]);
  check("My Tasks fetch fails: nothing deleted", remDeletes === 0 && !!taskLinks().a1);

  reset(); seedTaskLink(asg()); s = fresh();
  myTasksResult = () => [];
  eventTasksResult = () => { throw new Error("offline"); };
  await s.reconcileCalendarEntries([ev()]);
  check("task confirm fails: kept", remDeletes === 0 && !!taskLinks().a1);

  reset(); seedTaskLink(asg()); reminders.clear(); s = fresh();
  myTasksResult = () => [asg({ start_datetime: iso(40 * H) })];
  await s.reconcileCalendarEntries([ev()]);
  check("hand-deleted reminder: marked gone, not recreated", taskLinks().a1?.gone === true && reminders.size === 0);

  console.log('iPhone Reminder + "Task: …" calendar entry (Dec 31 correction)');
  const calLinks = () => JSON.parse(storage.get("calendar_task_calendar_entries") ?? "{}");
  function seedIosCalLink(a: any) {
    calEntries.set("cal-ios", { title: "Task: …" });
    storage.set("calendar_task_calendar_entries", JSON.stringify({ [a.id]: { entryId: "cal-ios", kind: "event", calendarId: "ios-default", eventId: a.event_id,
      snapshot: taskEntries.taskSnapshot(taskEntries.buildTaskCalendarDetails(a)), end: a.end_datetime, ownerId: "u1" } }));
  }
  reset(); seedTaskLink(asg()); seedIosCalLink(asg()); s = fresh();
  const mi = asg({ start_datetime: iso(60 * H), end_datetime: iso(61 * H) });
  myTasksResult = () => [mi];
  await s.reconcileCalendarEntries([ev()]);
  check("iPhone moved task: Reminder and calendar entry both updated", remUpdates === 1 && calUpdates === 1
    && calEntries.get("cal-ios").startDate.toISOString() === mi.start_datetime && calEntries.get("cal-ios").title.startsWith("Task: "));

  reset(); seedTaskLink(asg()); seedIosCalLink(asg()); s = fresh();
  myTasksResult = () => [asg({ my_response: "REFUSED" })];
  await s.reconcileCalendarEntries([ev()]);
  check("iPhone refused elsewhere: both deleted", remDeletes === 1 && calDeletes === 1 && !taskLinks().a1 && !calLinks().a1);

  reset(); seedTaskLink(asg()); seedIosCalLink(asg()); s = fresh();
  myTasksResult = () => [];
  eventTasksResult = () => [{ id: "other" }];
  await s.reconcileCalendarEntries([ev()]);
  check("iPhone removed task: both deleted after one confirm call", remDeletes === 1 && calDeletes === 1 && assignmentListCalls === 1);

  reset(); seedTaskLink(asg()); seedIosCalLink(asg()); calendarGranted = false; s = fresh();
  myTasksResult = () => [asg({ my_response: "REFUSED" })];
  await s.reconcileCalendarEntries([ev()]);
  check("iPhone without calendar access: Reminder handled, calendar link kept for later", remDeletes === 1 && !!calLinks().a1);

  reset(); platformOS = "android"; s = fresh();
  calEntries.set("cal-t", { title: "Task: …" });
  storage.set("calendar_task_entries", JSON.stringify({ a1: { entryId: "cal-t", kind: "event", calendarId: "g", eventId: "e1",
    snapshot: taskEntries.taskSnapshot(taskEntries.buildTaskCalendarDetails(asg())), end: asg().end_datetime, ownerId: "u1" } }));
  const mt = asg({ start_datetime: iso(30 * H), end_datetime: iso(31 * H) });
  myTasksResult = () => [mt];
  await s.reconcileCalendarEntries([ev()]);
  check("android task entry updated in place", calUpdates === 1 && calEntries.get("cal-t").title.startsWith("Task: ")
    && calEntries.get("cal-t").startDate.toISOString() === mt.start_datetime);

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
})();
