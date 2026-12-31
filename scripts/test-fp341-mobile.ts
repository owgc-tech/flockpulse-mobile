/**
 * FP-341 (mobile) — calendar module wrapper and build config: standalone checks
 *
 * No test runner exists in this repo, so this is a plain script. "expo" and
 * "expo-calendar" are stubbed, so it needs no device and no native module.
 * It CANNOT test a native build, Expo Go, or the real permission texts on a
 * phone.
 *
 * Run:  npx tsx scripts/test-fp341-mobile.ts
 */

declare const require: { (id: string): any; resolve(id: string): string; cache: Record<string, unknown> };
declare const process: { cwd(): string; exit(code: number): never };
const Module = require("module");
const fs = require("fs");
const path = require("path");

let inExpoGo = false;
let nativePresent = true;
let jsThrows = false;
let jsLoads = 0;
const fakeCalendar = { marker: "expo-calendar" };

const stubs: Record<string, () => unknown> = {
  expo: () => ({
    isRunningInExpoGo: () => inExpoGo,
    requireOptionalNativeModule: (name: string) => (nativePresent && name === "CalendarNext" ? {} : null),
  }),
  "expo-calendar": () => {
    jsLoads++;
    if (jsThrows) throw new Error("Cannot find native module 'CalendarNext'");
    return fakeCalendar;
  },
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

const wrapperPath = path.join(process.cwd(), "src", "features", "calendar", "calendarModule.ts");
function freshWrapper() {
  delete require.cache[require.resolve(wrapperPath)];
  return require(wrapperPath) as {
    getCalendarModule(): unknown;
    isCalendarAvailable(): boolean;
  };
}
const quietWarn = console.warn;
console.warn = () => {};

console.log("calendarModule.ts");
{
  inExpoGo = false; nativePresent = true; jsThrows = false; jsLoads = 0;
  const w = freshWrapper();
  check("returns the module when the native module is present", w.getCalendarModule() === fakeCalendar);
  check("isCalendarAvailable() is true", w.isCalendarAvailable() === true);
  w.getCalendarModule();
  check("caches: expo-calendar loaded once", jsLoads === 1);
}
{
  inExpoGo = false; nativePresent = false; jsThrows = false; jsLoads = 0;
  const w = freshWrapper();
  check("returns null when the native module is missing (old build)", w.getCalendarModule() === null);
  check("does not load expo-calendar JS when native is missing", jsLoads === 0);
  check("isCalendarAvailable() is false", w.isCalendarAvailable() === false);
}
{
  inExpoGo = false; nativePresent = true; jsThrows = true; jsLoads = 0;
  const w = freshWrapper();
  check("returns null when loading expo-calendar throws", w.getCalendarModule() === null);
  w.getCalendarModule();
  check("caches the null result", jsLoads === 1);
}
{
  inExpoGo = true; nativePresent = true; jsThrows = false; jsLoads = 0;
  const w = freshWrapper();
  check("returns null in Expo Go (stub only)", w.getCalendarModule() === null);
}
console.warn = quietWarn;

console.log("only the wrapper imports expo-calendar");
{
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      if (fs.statSync(full).isDirectory()) { walk(full); continue; }
      if (!/\.(ts|tsx)$/.test(name) || full === wrapperPath) continue;
      const src: string = fs.readFileSync(full, "utf8");
      if (/from\s+["']expo-calendar|require\(\s*["']expo-calendar/.test(src)) offenders.push(full);
    }
  };
  walk(path.join(process.cwd(), "src"));
  walk(path.join(process.cwd(), "app"));
  check(`no other file imports expo-calendar${offenders.length ? " (" + offenders.join(", ") + ")" : ""}`, offenders.length === 0);
}

console.log("app.json / package.json");
{
  const expo = JSON.parse(fs.readFileSync(path.join(process.cwd(), "app.json"), "utf8")).expo;
  const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), "package.json"), "utf8"));
  check('version is "1.1.0"', expo.version === "1.1.0");
  check('runtimeVersion policy is "appVersion"', expo.runtimeVersion?.policy === "appVersion");
  const plugin = expo.plugins.find((p: unknown) => Array.isArray(p) && p[0] === "expo-calendar");
  check("expo-calendar plugin present", !!plugin);
  check("calendarPermission text set", typeof plugin?.[1]?.calendarPermission === "string");
  check("remindersPermission text set", typeof plugin?.[1]?.remindersPermission === "string");
  check("writeOnlyAccess not turned on (full access needed to update/delete)", !plugin?.[1]?.writeOnlyAccess);
  const perms: string[] = expo.android.permissions;
  const blocked: string[] = expo.android.blockedPermissions;
  check("READ_CALENDAR requested", perms.includes("android.permission.READ_CALENDAR"));
  check("WRITE_CALENDAR requested", perms.includes("android.permission.WRITE_CALENDAR"));
  check("no requested permission is blocked", !perms.some((p) => blocked.includes(p)));
  check("expo-calendar ~57 in dependencies", /^~57\./.test(pkg.dependencies["expo-calendar"] ?? ""));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
