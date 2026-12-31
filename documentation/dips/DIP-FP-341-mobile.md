# DIP — FP-341 (Mobile): add expo-calendar and a new runtime version, ready for a new iPhone and Play build

THIS IS A NEW DIP. It is the first and only version of this DIP.

### Not covered — deliberately excluded
- Any calendar behavior: no switch, no permission request, no entries (FP-176, FP-342, FP-343).
- Running `eas build`, `eas submit` or `eas update`. Joseph does builds, store submissions and phone updates.
- Any other package bump or SDK upgrade.

### Story Summary
The calendar stories need the native `expo-calendar` module, which the app does not have. A native module cannot ship over the air, so this story adds the module, its permission texts, and a new runtime version, so that phone updates containing calendar code can reach only the new build and never crash phones on the old build. Jira FP-341 (epic FP-31).

### Repo Target
Mobile (`owgc-tech/flockpulse-mobile`). Branch off the mobile `batch/fp-2027-02` (create it off current `dev` if it does not exist yet). No web change.

### Grounding Check
Read on mobile `origin/dev` `be62e3b`. Re-verify first.
1. `package.json`: `expo ~57.0.33`, `expo-updates ~57.0.28`, `react-native 0.86.3`, app `version 1.0.0`; `expo-calendar` not installed.
2. `app.json`: `"version": "1.0.0"`; `runtimeVersion: { "policy": "sdkVersion" }` (so today every build and every update share `exposdk:57.0.0`); `android.permissions` = `USE_BIOMETRIC`, `USE_FINGERPRINT`; `blockedPermissions` = `SCHEDULE_EXACT_ALARM`, `SYSTEM_ALERT_WINDOW`, `READ_EXTERNAL_STORAGE`, `WRITE_EXTERNAL_STORAGE`; plugins list includes `expo-notifications`, `expo-local-authentication` with a `faceIDPermission` text.
3. `eas.json`: `appVersionSource: "remote"`, production `autoIncrement: true`, channel `production`. Remote app version covers build numbers only; the version string comes from `app.json`.
4. Expo SDK 57 calendar docs (https://docs.expo.dev/versions/v57.0.0/sdk/calendar/): install with `npx expo install expo-calendar`; config plugin `expo-calendar` with iOS options `calendarPermission`, `remindersPermission`, `writeOnlyAccess` (default false); Android needs `READ_CALENDAR` and `WRITE_CALENDAR` in `android.permissions`; **not supported in Expo Go** (needs a development or store build); the new object API is `Calendar.getDefaultCalendarSync()` (iOS), `getCalendars()` (`allowsModifications`, `isPrimary`), `calendar.createEvent()`, `event.delete()`, `calendar.createReminder()` (iOS only); the old `createEventAsync` / `deleteEventAsync` throw unless imported from `expo-calendar/legacy`. Write-only access cannot list, update or delete events, and FP-176 and FP-343 must delete and update entries the app made, so **full access** (`writeOnlyAccess` left false).

### Implementation Plan
1. `npx expo install expo-calendar` (SDK 57 matching version). Confirm in the diff that no other dependency changed.
2. `app.json`:
   - Add the plugin: `["expo-calendar", { "calendarPermission": "Allow $(PRODUCT_NAME) to add the events you accept to your calendar and keep them up to date.", "remindersPermission": "Allow $(PRODUCT_NAME) to add the tasks you commit to as reminders." }]`.
   - Add `android.permission.READ_CALENDAR` and `android.permission.WRITE_CALENDAR` to `android.permissions`; leave `blockedPermissions` as is.
   - Change `runtimeVersion` to `{ "policy": "appVersion" }` and `version` to `"1.1.0"`. Reason for the PR: a new store version is needed anyway (1.0.0 is released), and the runtime becomes `1.1.0`, readable in `eas update:list`.
3. `src/features/calendar/calendarModule.ts`: the only place that imports `expo-calendar`. Export `getCalendarModule(): typeof import("expo-calendar") | null`, which first checks the native module with `requireOptionalNativeModule` (from `expo-modules-core` or `expo`, whichever this SDK exports; verify the native module's real name in `node_modules/expo-calendar`), then loads the JS module lazily inside `try/catch`, caching the result. Returns `null` when missing. Export `isCalendarAvailable(): boolean`. No permission calls here.
4. `scripts/test-fp341-mobile.ts` (stubs, like `test-fp336-mobile.ts`): `getCalendarModule()` returns `null` when the native module is missing or the require throws, returns the module when present, and caches.
5. `npx tsc --noEmit` and the script. Check with `npx expo config --type public` that the plugin, permissions, `version` and `runtimeVersion` resolve as intended, and paste that part of the output in the PR.

### Files to Create/Modify
- Modify `package.json`, `package-lock.json` (by `npx expo install` only), `app.json`
- Create `src/features/calendar/calendarModule.ts`, `scripts/test-fp341-mobile.ts`
- Create `documentation/dips/DIP-FP-341-mobile.md` (this DIP, first action)

### Migration Files
None.

### Branch Name
feature/FP-341-calendar-module

### Commit Message
FP-341: add expo-calendar and switch to appVersion runtime 1.1.0 (mobile)

### Pull Request Description
Plain markdown. Include the runtime choice and reason, the `expo config` excerpt, what was not tested (no device, no build, Expo Go cannot load the module), and this release note for Joseph:

- **After this reaches `dev`, `deploy-ios.bat` and the Android `eas update` publish for runtime `1.1.0`.** Phones on the current 1.0.0 build (runtime `exposdk:57.0.0`) stop receiving updates. So: publish any fix meant for current phones before the calendar batch is merged into `dev`.
- **Build and release order:** `eas build --platform all --profile production`, then `eas submit` to TestFlight and the Play testing track, test, then release 1.1.0 to the App Store and Play production. Calendar updates reach people only after they install 1.1.0.
- The PHONE-UPDATES notes need one line: production runtime is now `1.1.0` (appVersion policy); raise `version` on every future native change.
- Device checks wait for FP-176 (nothing visible changes in this story). On the 1.1.0 build: the app opens and works as before; no calendar permission prompt appears.

### Jira Linkage
- PDEEpicID: FP-31
- PDEStoryID: FP-341

### Stop Point
Save this DIP verbatim to `documentation/dips/DIP-FP-341-mobile.md` and do not append executor notes, observations, or any other content to that file after the initial save. Executor observations belong exclusively in the PR description. Branch off current `batch/fp-2027-02` and open the PR into `batch/fp-2027-02`; quote the base in your report and do NOT stack it on any other branch. No migration. Do not merge until the reviewer says OK. Do not run `eas build`, `eas submit`, `eas update` or deploy scripts.
