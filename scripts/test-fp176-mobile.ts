/**
 * FP-176 (mobile) — accepted events in the phone calendar: standalone checks
 *
 * No test runner exists in this repo, so this is a plain script. The real
 * calendar helpers and service are loaded; "expo", "expo-calendar",
 * "react-native", AsyncStorage and listMyEvents are stubbed. It does NOT
 * render the Preferences screen and cannot test a device or a native build.
 *
 * Run:  npx tsx scripts/test-fp176-mobile.ts
 */

declare const require: { (id: string): any; resolve(id: string): string; cache: Record<string, unknown> };
declare const process: { cwd(): string; exit(code: number): never };
const Module = require("module");
const path = require("path");

// ---- stubs -------------------------------------------------------------
const storage = new Map<string, string>();
const asyncStorage = {
  getItem: async (k: string) => (storage.has(k) ? storage.get(k)! : null),
  setItem: async (k: string, v: string) => void storage.set(k, v),
};
let platformOS = "ios";
let moduleAvailable = true;
let permissionGranted = true;
let requestResult = true;
let myEvents: any[] = [];

type FakeEntry = { id: string; calendarId: string; details: any };
const entries = new Map<string, FakeEntry>();
let nextId = 1;
let createCalls = 0;
let deleteCalls = 0;
let androidCalendars: any[] = [];

function makeCalendar(id: string) {
  return {
    id,
    createEvent: async (details: any) => {
      createCalls++;
      await new Promise((r) => setTimeout(r, 5)); // let a racing call interleave
      const entry = { id: `entry-${nextId++}`, calendarId: id, details };
      entries.set(entry.id, entry);
      return { id: entry.id };
    },
  };
}
const fakeCal = {
  getCalendarPermissions: async () => ({ granted: permissionGranted }),
  requestCalendarPermissions: async () => {
    permissionGranted = requestResult;
    return { granted: requestResult };
  },
  getDefaultCalendarSync: () => makeCalendar("ios-default"),
  getCalendars: async () => androidCalendars,
  ExpoCalendar: { get: async (id: string) => makeCalendar(id) },
  ExpoCalendarEvent: {
    get: async (id: string) => {
      if (!entries.has(id)) throw new Error("not found");
      return { delete: async () => { deleteCalls++; entries.delete(id); } };
    },
  },
};

const stubs: Record<string, () => unknown> = {
  expo: () => ({
    isRunningInExpoGo: () => false,
    requireOptionalNativeModule: () => (moduleAvailable ? {} : null),
  }),
  "expo-calendar": () => fakeCal,
  "react-native": () => ({ Platform: { get OS() { return platformOS; } } }),
  "@react-native-async-storage/async-storage": () => ({ default: asyncStorage, ...asyncStorage }),
  "@/src/lib/supabase": () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { user: { id: "u1" } } } }) } } }),
  "@/src/features/events/services/events.service": () => ({ listMyEvents: async () => myEvents }),
};
const mod = Module as { _load: (request: string, ...rest: unknown[]) => unknown };
const originalLoad = mod._load;
mod._load = function (request: string, ...rest: unknown[]) {
  if (request in stubs) return stubs[request]();
  return originalLoad.call(this, request, ...rest);
};

let passed = 0;
let failed = 0;
function check(label: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log(`  PASS  ${label}`); }
  else { failed++; console.log(`  FAIL  ${label}${detail ? "  -> " + detail : ""}`); }
}
console.warn = () => {};

const calDir = path.join(process.cwd(), "src", "features", "calendar");
function fresh() {
  for (const f of ["calendarModule.ts", "eventCalendar.service.ts", "calendarSettings.service.ts", "calendarEntries.store.ts"]) {
    try { delete require.cache[require.resolve(path.join(calDir, f))]; } catch { /* not loaded yet */ }
  }
  return require(path.join(calDir, "eventCalendar.service.ts"));
}
function reset() {
  storage.clear(); entries.clear(); createCalls = 0; deleteCalls = 0; nextId = 1;
  platformOS = "ios"; moduleAvailable = true; permissionGranted = true; requestResult = true;
  myEvents = []; androidCalendars = [];
}
const helpers = require(path.join(calDir, "eventEntries.ts"));
const future = new Date(Date.now() + 86400000).toISOString();
const futureEnd = new Date(Date.now() + 90000000).toISOString();
const past = new Date(Date.now() - 86400000).toISOString();
function ev(over: Record<string, unknown> = {}): any {
  return {
    id: "e1", name: "Community Assembly", start_datetime: future, end_datetime: futureEnd,
    location_name: "Parish Hall", location_address: "1 Main St, Vaughan",
    online_meeting_url: null, online_meeting_platform_label: null,
    effective_status: "SCHEDULED", rsvp_status: null, is_attendee: true,
    event_type: { id: "t", name: "CA", system_key: null }, ...over,
  };
}
const flush = () => new Promise((r) => setTimeout(r, 50));

(async () => {
  console.log("eventEntries.ts (pure)");
  check("eligible: upcoming invited event", helpers.isCalendarEligible(ev()));
  check("not eligible: announcement", !helpers.isCalendarEligible(ev({ event_type: { system_key: "ANNOUNCEMENT" } })));
  check("not eligible: cancelled", !helpers.isCalendarEligible(ev({ effective_status: "CANCELLED" })));
  check("not eligible: already ended", !helpers.isCalendarEligible(ev({ end_datetime: past })));
  check("not eligible: not an attendee", !helpers.isCalendarEligible(ev({ is_attendee: false })));
  const d1 = helpers.buildEventEntryDetails(ev());
  check("title is the event name", d1.title === "Community Assembly");
  check("location joins name and address", d1.location === "Parish Hall, 1 Main St, Vaughan");
  check("start/end are Dates", d1.startDate instanceof Date && d1.startDate.toISOString() === future);
  check("notes without meeting link", d1.notes === "Added by FlockPulse" && d1.url === undefined);
  const d2 = helpers.buildEventEntryDetails(ev({ location_name: "", location_address: " ", online_meeting_url: "https://zoom.us/j/1", online_meeting_platform_label: "Zoom" }));
  check("empty location -> null", d2.location === null);
  check("notes with meeting link", d2.notes === "Online meeting (Zoom): https://zoom.us/j/1\nAdded by FlockPulse");
  check("url set to meeting link", d2.url === "https://zoom.us/j/1");
  check("action YES/no entry = add", helpers.rsvpCalendarAction("YES", false) === "add");
  check("action YES/entry = none", helpers.rsvpCalendarAction("YES", true) === "none");
  check("action NO/entry = remove", helpers.rsvpCalendarAction("NO", true) === "remove");
  check("action TENTATIVE/entry = remove", helpers.rsvpCalendarAction("TENTATIVE", true) === "remove");
  check("action TENTATIVE/no entry = none", helpers.rsvpCalendarAction("TENTATIVE", false) === "none");
  check("action NO/no entry = none", helpers.rsvpCalendarAction("NO", false) === "none");
  check("android pick: primary writable", helpers.pickWritableCalendarId([
    { id: "a", allowsModifications: false, isPrimary: true },
    { id: "b", allowsModifications: true },
    { id: "c", allowsModifications: true, isPrimary: true },
  ]) === "c");
  check("android pick: first writable", helpers.pickWritableCalendarId([{ id: "a", allowsModifications: false }, { id: "b", allowsModifications: true }]) === "b");
  check("android pick: none writable -> null", helpers.pickWritableCalendarId([{ id: "a", allowsModifications: false }]) === null);

  console.log("eventCalendar.service.ts");
  reset(); let s = fresh();
  await s.applyRsvpToCalendar(ev(), "YES");
  check("switch off: nothing created", createCalls === 0);

  reset(); s = fresh();
  storage.set("calendar_add_events_enabled", "1");
  await s.applyRsvpToCalendar(ev(), "YES");
  check("YES: one entry created", createCalls === 1 && entries.size === 1);
  const links = JSON.parse(storage.get("calendar_event_entries") ?? "{}");
  check("YES: link saved for the event", links.e1?.entryId === "entry-1" && links.e1?.calendarId === "ios-default");
  await s.applyRsvpToCalendar(ev(), "YES");
  check("YES again: no second entry", createCalls === 1);
  await s.applyRsvpToCalendar(ev(), "NO");
  check("YES -> NO: entry deleted", deleteCalls === 1 && entries.size === 0);
  check("YES -> NO: link removed", !JSON.parse(storage.get("calendar_event_entries") ?? "{}").e1);
  await s.applyRsvpToCalendar(ev(), "TENTATIVE");
  await s.applyRsvpToCalendar(ev(), "NO");
  check("NO and TENTATIVE never create", createCalls === 1);

  reset(); s = fresh();
  storage.set("calendar_add_events_enabled", "1");
  await Promise.all([s.applyRsvpToCalendar(ev(), "YES"), s.applyRsvpToCalendar(ev(), "YES")]);
  check("two YES at the same time: one entry", createCalls === 1 && entries.size === 1);

  reset(); s = fresh();
  storage.set("calendar_add_events_enabled", "1");
  storage.set("calendar_event_entries", JSON.stringify({ e1: { entryId: "gone", calendarId: "x" } }));
  let threw = false;
  try { await s.applyRsvpToCalendar(ev(), "NO"); } catch { threw = true; }
  check("missing entry on remove: no throw", !threw);
  check("missing entry on remove: link removed", !JSON.parse(storage.get("calendar_event_entries") ?? "{}").e1);

  reset(); s = fresh();
  storage.set("calendar_add_events_enabled", "1");
  await s.applyRsvpToCalendar(ev({ event_type: { system_key: "ANNOUNCEMENT" } }), "YES");
  await s.applyRsvpToCalendar(ev({ effective_status: "CANCELLED" }), "YES");
  check("announcement / cancelled: nothing created", createCalls === 0);

  reset(); moduleAvailable = false; s = fresh();
  storage.set("calendar_add_events_enabled", "1");
  await s.applyRsvpToCalendar(ev(), "YES");
  check("module missing: nothing created, no throw", createCalls === 0);

  reset(); permissionGranted = false; s = fresh();
  storage.set("calendar_add_events_enabled", "1");
  await s.applyRsvpToCalendar(ev(), "YES");
  check("permission revoked: nothing created", createCalls === 0);

  reset(); platformOS = "android"; s = fresh();
  storage.set("calendar_add_events_enabled", "1");
  androidCalendars = [{ id: "ro", allowsModifications: false }, { id: "g", allowsModifications: true, isPrimary: true }];
  await s.applyRsvpToCalendar(ev(), "YES");
  check("android: written to the primary writable calendar", [...entries.values()][0]?.calendarId === "g");

  reset(); platformOS = "android"; s = fresh();
  storage.set("calendar_add_events_enabled", "1");
  androidCalendars = [{ id: "ro", allowsModifications: false }];
  threw = false;
  try { await s.applyRsvpToCalendar(ev(), "YES"); } catch { threw = true; }
  check("android: no writable calendar -> no entry, no throw", !threw && createCalls === 0);

  console.log("enable / disable");
  reset(); moduleAvailable = false; s = fresh();
  check("enable: unavailable when module missing", (await s.enableAddEvents()) === "unavailable");
  check("enable unavailable: switch stays off", storage.get("calendar_add_events_enabled") !== "1");

  reset(); requestResult = false; permissionGranted = false; s = fresh();
  check("enable: denied when permission refused", (await s.enableAddEvents()) === "denied");
  check("enable denied: switch stays off", storage.get("calendar_add_events_enabled") !== "1");

  reset(); s = fresh();
  myEvents = [
    ev({ id: "a", rsvp_status: "YES" }),
    ev({ id: "b", rsvp_status: "TENTATIVE" }),
    ev({ id: "c", rsvp_status: "NO" }),
    ev({ id: "d", rsvp_status: "YES", end_datetime: past }),
    ev({ id: "e", rsvp_status: "YES" }),
  ];
  storage.set("calendar_event_entries", JSON.stringify({ e: { entryId: "kept", calendarId: "x" } }));
  check("enable: on when granted", (await s.enableAddEvents()) === "on");
  await flush();
  check("enable on: switch saved", storage.get("calendar_add_events_enabled") === "1");
  check("backfill: only upcoming YES without an entry (a)", createCalls === 1 && [...entries.values()][0]?.details.title === "Community Assembly"
    && !!JSON.parse(storage.get("calendar_event_entries") ?? "{}").a);

  await s.disableAddEvents();
  check("disable: switch off", storage.get("calendar_add_events_enabled") === "0");
  check("disable: existing entries and links stay", entries.size === 1 && !!JSON.parse(storage.get("calendar_event_entries") ?? "{}").a);
  await s.applyRsvpToCalendar(ev({ id: "z" }), "YES");
  check("after disable: accept adds nothing", createCalls === 1);

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
})();
