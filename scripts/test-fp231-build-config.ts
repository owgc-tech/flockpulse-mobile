/**
 * FP-231 (mobile) — store-ready build settings: standalone checks
 *
 * Plain script (run with `npx tsx scripts/test-fp231-build-config.ts`).
 * Reads app.json and login.tsx as files. It CANNOT test a device, a native
 * build, the merged Android manifest or the Play pre-launch report.
 */
declare const require: (id: string) => any;
declare const process: { cwd(): string; exit(code: number): never };
const fs = require("fs");
const path = require("path");

let passed = 0;
let failed = 0;
function check(label: string, ok: boolean) {
  if (ok) {
    passed++;
    console.log(`  PASS  ${label}`);
  } else {
    failed++;
    console.log(`  FAIL  ${label}`);
  }
}

const root = process.cwd();
const expo = JSON.parse(fs.readFileSync(path.join(root, "app.json"), "utf8")).expo;
const login = fs.readFileSync(path.join(root, "app", "(auth)", "login.tsx"), "utf8");

console.log("app.json");
check('name is "FlockPulse"', expo.name === "FlockPulse");
check('slug is still "flockpulse-mobile"', expo.slug === "flockpulse-mobile");
check("iOS bundleIdentifier unchanged", expo.ios.bundleIdentifier === "com.jwpunzalan.flockpulsemobile");
check("Android package unchanged", expo.android.package === "com.jwpunzalan.flockpulsemobile");
check("fallbackToCacheTimeout is 5000", expo.updates.fallbackToCacheTimeout === 5000);
check('orientation is "portrait"', expo.orientation === "portrait");

const blocked: string[] = expo.android.blockedPermissions;
for (const p of ["SCHEDULE_EXACT_ALARM", "SYSTEM_ALERT_WINDOW", "READ_EXTERNAL_STORAGE", "WRITE_EXTERNAL_STORAGE"]) {
  check(`blocked: ${p}`, blocked.includes(`android.permission.${p}`));
}
const perms: string[] = expo.android.permissions;
check("USE_BIOMETRIC still requested", perms.includes("android.permission.USE_BIOMETRIC"));
check("USE_FINGERPRINT still requested", perms.includes("android.permission.USE_FINGERPRINT"));
check("no blocked permission is also requested", !perms.some((p) => blocked.includes(p)));

console.log("login.tsx");
check("no expo-updates import", !login.includes("expo-updates"));
check("no EXPO_PUBLIC_API_BASE_URL", !login.includes("EXPO_PUBLIC_API_BASE_URL"));
check("no TEMP DIAGNOSTIC", !login.includes("TEMP DIAGNOSTIC"));
check("no diagnostic style", !login.includes("diagnostic"));
check('"Powered by:" text kept', login.includes("Powered by:"));
check("themed.poweredBy kept", login.includes("themed.poweredBy"));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
