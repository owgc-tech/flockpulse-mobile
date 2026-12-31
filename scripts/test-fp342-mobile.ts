/**
 * FP-342 (mobile) — committed tasks in iPhone Reminders / Android calendar:
 * standalone checks
 *
 * No test runner exists in this repo, so this is a plain script. The real
 * calendar helpers and services are loaded; "expo", "expo-calendar",
 * "expo-calendar/legacy", "react-native", AsyncStorage, listMyEvents and
 * listMyTaskAssignments are stubbed. It cannot test a device or a build.
 *
 * Run:  npx tsx scripts/test-fp342-mobile.ts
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
let nextAvailable = true;
let legacyAvailable = true;
let calendarGranted = true;
let remindersGranted = true;
let requestGrants = true;
let noDefaultRemindersList = false;
let myAssignments: any[] = [];
let androidCalendars: any[] = [];

const reminders = new Map<string, any>();
const calEntries = new Map<string, any>();
let nextId = 1;
let reminderCreates = 0;
let reminderDeletes = 0;
let calCreates = 0;
let calDeletes = 0;
let lastReminderCalendarId: unknown = "unset";

function makeCalendar(id: string) {
  return {
    id,
    createEvent: async (details: any) => {
      calCreates++;
      await new Promise((r) => setTimeout(r, 5));
      const e = { id: `cal-${nextId++}`, calendarId: id, details };
      calEntries.set(e.id, e);
      return { id: e.id };
    },
  };
}
const fakeNext = {
  getCalendarPermissions: async () => ({ granted: calendarGranted }),
  requestCalendarPermissions: async () => { calendarGranted = requestGrants; return { granted: requestGrants }; },
  getRemindersPermissions: async () => ({ granted: remindersGranted }),
  requestRemindersPermissions: async () => { remindersGranted = requestGrants; return { granted: requestGrants }; },
  getDefaultCalendarSync: () => makeCalendar("ios-default"),
  getCalendars: async () => androidCalendars,
  ExpoCalendar: { get: async (id: string) => makeCalendar(id) },
  ExpoCalendarEvent: {
    get: async (id: string) => {
      if (!calEntries.has(id)) throw new Error("not found");
      return { delete: async () => { calDeletes++; calEntries.delete(id); } };
    },
  },
};
const fakeLegacy = {
  createReminderAsync: async (calendarId: string | null, details: any) => {
    reminderCreates++;
    lastReminderCalendarId = calendarId;
    await new Promise((r) => setTimeout(r, 5));
    if (noDefaultRemindersList) throw new Error("No default Reminders list");
    const id = `rem-${nextId++}`;
    reminders.set(id, details);
    return id;
  },
  deleteReminderAsync: async (id: string) => {
    if (!reminders.has(id)) throw new Error("not found");
    reminderDeletes++;
    reminders.delete(id);
  },
};

const stubs: Record<string, () => unknown> = {
  expo: () => ({
    isRunningInExpoGo: () => false,
    requireOptionalNativeModule: (name: string) =>
      (name === "CalendarNext" && nextAvailable) || (name === "ExpoCalendar" && legacyAvailable) ? {} : null,
  }),
  "expo-calendar": () => fakeNext,
  "expo-calendar/legacy": () => fakeLegacy,
  "react-native": () => ({ Platform: { get OS() { return platformOS; } } }),
  "@react-native-async-storage/async-storage": () => ({ default: asyncStorage, ...asyncStorage }),
  "@/src/lib/supabase": () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { user: { id: "u1" } } } }) } } }),
  "@/src/features/events/services/events.service": () => ({ listMyEvents: async () => [] }),
  "@/src/features/tasks/services/tasks.service": () => ({ listMyTaskAssignments: async () => myAssignments }),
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
const FILES = ["calendarModule.ts", "calendarQueue.ts", "calendarSettings.service.ts", "calendarEntries.store.ts", "eventCalendar.service.ts", "taskCalendar.service.ts"];
function fresh() {
  for (const f of FILES) {
    try { delete require.cache[require.resolve(path.join(calDir, f))]; } catch { /* not loaded */ }
  }
  return require(path.join(calDir, "taskCalendar.service.ts"));
}
function reset() {
  storage.clear(); reminders.clear(); calEntries.clear(); nextId = 1;
  reminderCreates = 0; reminderDeletes = 0; calCreates = 0; calDeletes = 0; lastReminderCalendarId = "unset";
  platformOS = "ios"; nextAvailable = true; legacyAvailable = true; calendarGranted = true; remindersGranted = true;
  requestGrants = true; noDefaultRemindersList = false; myAssignments = []; androidCalendars = [];
}
const tasks = () => JSON.parse(storage.get("calendar_task_entries") ?? "{}");
const helpers = require(path.join(calDir, "taskEntries.ts"));
const start = new Date(Date.now() + 86400000).toISOString();
const end = new Date(Date.now() + 90000000).toISOString();
const past = new Date(Date.now() - 86400000).toISOString();
function asg(over: Record<string, unknown> = {}): any {
  return {
    id: "a1", task_id: "t1", task_name: "Prayer Leader", event_id: "e1", event_name: "Community Assembly",
    start_datetime: start, end_datetime: end, location_name: "Parish Hall", effective_status: "SCHEDULED",
    my_response: null, ...over,
  };
}
const flush = () => new Promise((r) => setTimeout(r, 60));

(async () => {
  console.log("taskEntries.ts (pure)");
  check("title is '<task>: <event>'", helpers.taskEntryTitle(asg()) === "Prayer Leader: Community Assembly");
  const r = helpers.buildTaskReminderDetails(asg());
  check("reminder due at event start", r.dueDate instanceof Date && r.dueDate.toISOString() === start);
  check("reminder venue in notes", r.notes === "Venue: Parish Hall\nAdded by FlockPulse" && r.location === "Parish Hall");
  const r2 = helpers.buildTaskReminderDetails(asg({ location_name: "" }));
  check("reminder without venue", r2.notes === "Added by FlockPulse" && !("location" in r2));
  const c = helpers.buildTaskCalendarDetails(asg());
  check('android title starts with "Task: "', c.title === "Task: Prayer Leader: Community Assembly");
  check("android entry at the event's time", c.startDate.toISOString() === start && c.endDate.toISOString() === end);
  check("eligible: upcoming", helpers.isTaskCalendarEligible(asg()));
  check("not eligible: cancelled", !helpers.isTaskCalendarEligible(asg({ effective_status: "CANCELLED" })));
  check("not eligible: ended", !helpers.isTaskCalendarEligible(asg({ end_datetime: past })));
  check("COMMITTED/no entry = add", helpers.taskCalendarAction("COMMITTED", false) === "add");
  check("COMMITTED/entry = none", helpers.taskCalendarAction("COMMITTED", true) === "none");
  check("REFUSED/entry = remove", helpers.taskCalendarAction("REFUSED", true) === "remove");
  check("REFUSED/no entry = none", helpers.taskCalendarAction("REFUSED", false) === "none");

  console.log("taskCalendar.service.ts — iPhone");
  reset(); let s = fresh();
  await s.applyTaskResponseToCalendar(asg(), "COMMITTED");
  check("switch off: nothing created", reminderCreates === 0 && calCreates === 0);

  reset(); s = fresh(); storage.set("calendar_add_tasks_enabled", "1");
  await s.applyTaskResponseToCalendar(asg(), "COMMITTED");
  check("commit: one reminder", reminderCreates === 1 && reminders.size === 1);
  check("commit: default Reminders list (calendarId null)", lastReminderCalendarId === null);
  check("commit: link saved with kind reminder and eventId", tasks().a1?.kind === "reminder" && tasks().a1?.eventId === "e1");
  await s.applyTaskResponseToCalendar(asg(), "COMMITTED");
  check("commit again: no second reminder", reminderCreates === 1);
  await s.applyTaskResponseToCalendar(asg(), "REFUSED");
  check("commit -> refuse: reminder deleted", reminderDeletes === 1 && reminders.size === 0);
  check("commit -> refuse: link removed", !tasks().a1);

  reset(); s = fresh(); storage.set("calendar_add_tasks_enabled", "1");
  await Promise.all([s.applyTaskResponseToCalendar(asg(), "COMMITTED"), s.applyTaskResponseToCalendar(asg(), "COMMITTED")]);
  check("two commits at once: one reminder", reminderCreates === 1 && reminders.size === 1);

  reset(); s = fresh(); storage.set("calendar_add_tasks_enabled", "1");
  await s.applyTaskResponseToCalendar(asg({ effective_status: "CANCELLED" }), "COMMITTED");
  await s.applyTaskResponseToCalendar(asg({ end_datetime: past }), "COMMITTED");
  check("cancelled / ended: nothing created", reminderCreates === 0);

  reset(); s = fresh(); storage.set("calendar_add_tasks_enabled", "1"); noDefaultRemindersList = true;
  let threw = false;
  try { await s.applyTaskResponseToCalendar(asg(), "COMMITTED"); } catch { threw = true; }
  check("no default Reminders list: no throw, no link", !threw && !tasks().a1);

  reset(); s = fresh(); storage.set("calendar_add_tasks_enabled", "1");
  storage.set("calendar_task_entries", JSON.stringify({ a1: { entryId: "gone", kind: "reminder", calendarId: null, eventId: "e1" } }));
  threw = false;
  try { await s.applyTaskResponseToCalendar(asg(), "REFUSED"); } catch { threw = true; }
  check("missing reminder on refuse: no throw, link removed", !threw && !tasks().a1);

  reset(); legacyAvailable = false; s = fresh(); storage.set("calendar_add_tasks_enabled", "1");
  await s.applyTaskResponseToCalendar(asg(), "COMMITTED");
  check("legacy module missing on iPhone: nothing created", reminderCreates === 0);

  reset(); remindersGranted = false; s = fresh(); storage.set("calendar_add_tasks_enabled", "1");
  await s.applyTaskResponseToCalendar(asg(), "COMMITTED");
  check("Reminders permission gone: nothing created", reminderCreates === 0);

  reset(); s = fresh(); storage.set("calendar_add_tasks_enabled", "1");
  storage.set("calendar_event_entries", JSON.stringify({ e1: { entryId: "event-entry", calendarId: "x" } }));
  await s.applyTaskResponseToCalendar(asg(), "COMMITTED");
  await s.applyTaskResponseToCalendar(asg(), "REFUSED");
  check("event entry map untouched by task calls", JSON.parse(storage.get("calendar_event_entries")!).e1?.entryId === "event-entry");
  check("no calendar entry deleted by task calls (iPhone)", calDeletes === 0);

  console.log("taskCalendar.service.ts — Android");
  reset(); platformOS = "android"; s = fresh(); storage.set("calendar_add_tasks_enabled", "1");
  androidCalendars = [{ id: "ro", allowsModifications: false }, { id: "g", allowsModifications: true, isPrimary: true }];
  await s.applyTaskResponseToCalendar(asg(), "COMMITTED");
  const created = [...calEntries.values()][0];
  check('android: "Task: …" entry in the primary writable calendar', calCreates === 1 && created?.calendarId === "g" && created?.details.title.startsWith("Task: "));
  check("android: no reminder used", reminderCreates === 0 && tasks().a1?.kind === "event");
  await s.applyTaskResponseToCalendar(asg(), "REFUSED");
  check("android: refuse deletes the entry", calDeletes === 1 && calEntries.size === 0 && !tasks().a1);

  reset(); platformOS = "android"; calendarGranted = false; s = fresh(); storage.set("calendar_add_tasks_enabled", "1");
  androidCalendars = [{ id: "g", allowsModifications: true }];
  await s.applyTaskResponseToCalendar(asg(), "COMMITTED");
  check("android: calendar permission gone: nothing created", calCreates === 0);

  console.log("enable / disable");
  reset(); legacyAvailable = false; s = fresh();
  check("iPhone enable: unavailable without legacy module", (await s.enableAddTasks()) === "unavailable");
  reset(); nextAvailable = false; s = fresh();
  check("enable: unavailable without calendar module", (await s.enableAddTasks()) === "unavailable");
  reset(); requestGrants = false; remindersGranted = false; s = fresh();
  check("iPhone enable: denied when Reminders refused", (await s.enableAddTasks()) === "denied");
  check("denied: switch stays off", storage.get("calendar_add_tasks_enabled") !== "1");

  reset(); s = fresh();
  myAssignments = [
    asg({ id: "x", my_response: "COMMITTED" }),
    asg({ id: "y", my_response: "REFUSED" }),
    asg({ id: "z", my_response: null }),
    asg({ id: "w", my_response: "COMMITTED", end_datetime: past }),
  ];
  check("enable: on when granted", (await s.enableAddTasks()) === "on");
  await flush();
  check("backfill: only upcoming committed tasks", reminderCreates === 1 && !!tasks().x && !tasks().y && !tasks().w);
  await s.disableAddTasks();
  check("disable: switch off, entries and links stay", storage.get("calendar_add_tasks_enabled") === "0" && reminders.size === 1 && !!tasks().x);
  await s.applyTaskResponseToCalendar(asg({ id: "q" }), "COMMITTED");
  check("after disable: commit adds nothing", reminderCreates === 1);

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
})();
