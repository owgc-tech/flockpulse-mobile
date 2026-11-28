# DIP — FP-231 (Mobile): store-ready build settings and removal of the diagnostic login line

### Not covered — deliberately excluded
- **Setting the EAS production environment variables** (`EXPO_PUBLIC_API_BASE_URL`, `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`). Joseph does this in EAS before building. They are not in the repo, and Claude Code must not set them.
- **Running the iOS and Android production builds, and submitting them.** Joseph does these after this PR is merged.
- **Play code shrinking / obfuscation (R8).** It needs a new package (`expo-build-properties`) and changes native code, and it cannot be tested on a device before launch. Separate story after launch.
- **App icon, splash, adaptive icon, bundle identifier, package name, version, `runtimeVersion`, `updates` block, `eas.json`, `package.json`, `package-lock.json`.** Unchanged.
- **Any server, migration or web change.** Web repo untouched.
- **Screenshots, store listing text, reviewer notes.** Joseph, in the store consoles.

### Story Summary
FP-231 is the last mobile code change before the store builds. Three small things: (1) remove the temporary `Update: … | API: …` line from the login screen, because store reviewers and members must not see it; (2) change the app's display name from the repo slug `flockpulse-mobile` to `FlockPulse`, which is what appears under the icon on the phone; (3) tell Android not to request three permissions the app does not use (`SYSTEM_ALERT_WINDOW`, `READ_EXTERNAL_STORAGE`, `WRITE_EXTERNAL_STORAGE`), so the Play listing and the install prompt do not show them. The `fallbackToCacheTimeout` part of FP-231 is already done (PR #158, value 5000).

### Repo Target
Mobile (Expo, `owgc-tech/flockpulse-mobile`). No dependency on web. After this PR is merged, new native builds are required (the app name and permissions are native settings), so Joseph builds from `dev` after the merge.

### Grounding Check
Everything below was READ in `flockpulse-mobile` at `origin/dev` = `ee5992f` (PR #163 merge) in the planning session of 2026-11-28 and in Jira FP-231 (description and both comments). **Re-verify first on current `dev`; if anything is wrong, stop and report before coding.**
- `app/(auth)/login.tsx`: line 4 `import * as Updates from "expo-updates";`; lines 71-74 a `{/* TEMP DIAGNOSTIC — remove before release … */}` comment and a `<Text style={[styles.diagnostic, themed.poweredBy]}>` printing `Update: {Updates.updateId ?? "embedded"} | API: {process.env.EXPO_PUBLIC_API_BASE_URL}`; `styles.diagnostic` is defined at about line 104. `Updates` is used only at that line (grep for `Updates` returned lines 4 and 73 only). `themed.poweredBy` is still used by the "Powered by:" text, so it must stay.
- `app.json`: `expo.name` is `"flockpulse-mobile"` (same as `slug`, which must NOT change: it ties the app to the EAS project `2465cd50-…`). `orientation` is already `"portrait"`. `android.permissions` lists `USE_BIOMETRIC` and `USE_FINGERPRINT`; `android.blockedPermissions` is `["android.permission.SCHEDULE_EXACT_ALARM"]`. `updates.fallbackToCacheTimeout` is 5000.
- `eas.json`: profiles `development`, `preview` (channel preview), `production` (autoIncrement, channel production). Not changed.
- Permission sources: `node_modules/expo-file-system/android/src/main/AndroidManifest.xml` declares `WRITE_EXTERNAL_STORAGE` and `READ_EXTERNAL_STORAGE` with `maxSdkVersion="32"`. `expo-file-system` is not imported anywhere in `src/` or `app/` (grep), so the app code does not use it directly. `expo-dev-client` is a dependency in `package.json`.
- **Not verified:** where `SYSTEM_ALERT_WINDOW` comes from (it was not found in `node_modules/*/android/src/main/AndroidManifest.xml`; most likely `expo-dev-client` / dev-menu in the merged manifest). Verify in step 3 below with a throwaway prebuild; do not guess.
- **Not verified:** which update channel `deploy-android.bat` / `deploy-ios.bat` publish to (the `.bat` files are not in the repo). Say so in the PR; do not guess.
- Invariants: no tenant, attendance, RBAC, removal or formation rules involved. No secrets: the Supabase publishable key and API address are build-time config and are not written to any file by this DIP.

### Implementation Plan
1. **`app/(auth)/login.tsx`:** delete the `import * as Updates from "expo-updates";` line, the TEMP DIAGNOSTIC comment and `<Text>` block, and the now-unused `diagnostic` style. Keep `themed.poweredBy` and `styles.poweredBy`. Nothing else changes (layout, logo, `LoginForm`, notice text).
2. **`app.json`:** change only `expo.name` from `"flockpulse-mobile"` to `"FlockPulse"`. Keep `slug` and everything else as is. Add to `android.blockedPermissions` (keep the existing entry): `"android.permission.SYSTEM_ALERT_WINDOW"`, `"android.permission.READ_EXTERNAL_STORAGE"`, `"android.permission.WRITE_EXTERNAL_STORAGE"`.
3. **Check the merged manifest, without committing anything:** in a throwaway copy of the repo (a temp directory outside the working tree; `/ios` and `/android` are gitignored but still do not leave generated folders behind), run `npx expo prebuild --platform android --no-install` and read `android/app/src/main/AndroidManifest.xml`. Confirm: the three permissions appear only as `tools:node="remove"` entries (or are absent), `USE_BIOMETRIC`, `USE_FINGERPRINT`, `POST_NOTIFICATIONS`, `RECEIVE_BOOT_COMPLETED`, `VIBRATE` and `INTERNET` are still present, and the app label is `FlockPulse`. Report the full permission list in the PR. If prebuild cannot run in your environment, say so plainly and mark this check as not done; do not claim it passed.
4. **Test script `scripts/test-fp231-build-config.ts`** (plain `tsx`, `declare const require`, like `scripts/test-fp261-always-show.ts`): read `app.json` and assert `expo.name === "FlockPulse"`, `expo.slug === "flockpulse-mobile"`, `bundleIdentifier` and `package` unchanged, `fallbackToCacheTimeout === 5000`, `orientation === "portrait"`, the four blocked permissions present, `USE_BIOMETRIC`/`USE_FINGERPRINT` still in `permissions`; read `login.tsx` as text and assert it contains neither `expo-updates` nor `EXPO_PUBLIC_API_BASE_URL` nor `TEMP DIAGNOSTIC`. State what it cannot test (no device, no build).
5. Run `npx tsc --noEmit` (must be clean) and every existing `scripts/test-*.ts` (results must match `dev`).

### Files to Create/Modify
- Modify: `app/(auth)/login.tsx`, `app.json`
- Create: `scripts/test-fp231-build-config.ts` (scripts are gitignored: force-add it)
- Must stay untouched (show `git diff dev <branch> -- <file>` with zero output): `eas.json`, `package.json`, `package-lock.json`, `src/lib/api.ts`, `src/lib/supabase.ts`, `src/features/auth/services/auth.service.ts`, `src/features/auth/components/LoginForm.tsx`.

### Migration Files (if applicable)
None.

### Branch Name
feature/FP-231-mobile-store-build-settings

### Commit Message
FP-231: remove login diagnostic line, set app name, block unused Android permissions

### Pull Request Description
Plain GitHub markdown. Map behavior to the FP-231 criteria still open: the temporary Update/API line is gone from the login screen; the app shows as "FlockPulse"; the three unused Android permissions are blocked; `fallbackToCacheTimeout` stays 5000 (done in #158). List deviations with reasons. State what was NOT tested: a device run, a native build, the Play pre-launch report, the update channel used by the deploy scripts, and (if applicable) the prebuild manifest check. Include Joseph's steps after merge: (1) in EAS, set the production environment variables to the final values (Atlas gives them), (2) `npx eas-cli build --platform ios --profile production` then `eas submit`, (3) `npx eas-cli build --platform android --profile production`, (4) install and confirm the name under the icon, no diagnostic line, login works, (5) check the Play Console permissions list.

### Jira Linkage
- PDEEpicID: FP-170
- PDEStoryID: FP-231

### Stop Point
Save this DIP verbatim to documentation/dips/DIP-FP-231-mobile.md and do not append executor notes, observations, or any other content to that file after the initial save. Executor observations belong exclusively in the PR description. Branch off current dev and open the PR with gh pr create --base dev; quote the base in your report and do NOT stack it on any other branch. No migration, no EAS environment change, no build, no submit, and no merge: Joseph merges manually and runs the builds. Do not run git commands or deploy scripts in a folder Claude Code is using; wait for its report. Include full diffs for every file in your completion report per Section 5, rule 13, not a summary.
