# DIP — FP-290 (Mobile): Cancel and back to login on the two-step code screen

## Not covered — deliberately excluded
- Web: no change (Joseph, 2026-12-02: on the web the user can always go back to /login). Do not touch flockpulse-web.
- The authenticator SETUP screen (app/(auth)/mfa-enroll.tsx, MfaEnrollForm.tsx). It also has no exit, but it has its own "start over" and saved-setup logic (FP-218). Left out on purpose; report it in the PR if you see a risk, do not change it.
- Any server, database or Supabase setting. No migration.
- No change to MfaVerifyForm.tsx (its props, layout and tests stay as they are).

## Story Summary
On the phone, the "Verify It's You" screen asks for a 6-digit code and has only a Verify button. If the account's two-step factor was removed on the server (or the user simply does not want to continue), the user is stuck: no way to leave, and a reinstall does not help because iOS keeps the saved login. Joseph decided (2026-12-02): the user must be able to cancel and go back to the login screen. This job adds one clear "Cancel and back to login" button that signs the user out and shows the login screen, and (from the ticket) re-checks the account's factors once when the screen opens, so a removed factor sends the user to setup instead of asking for a code that no longer exists.

## Repo Target
Mobile (Expo): owgc-tech/flockpulse-mobile. JavaScript-only, so it ships over the air. No dependency on the web repo.

## Grounding Check
VERIFIED by Atlas on mobile origin/dev 0ee6e80. Re-verify first; if anything is wrong, say so in the PR.
- app/(auth)/mfa-verify.tsx: default export MfaVerifyScreen; renders `<Text>Verify It's You</Text>` and `<MfaVerifyForm onSubmit={handleVerify} />` inside a KeyboardAvoidingView. handleVerify gets the verified TOTP factor id, calls verifyTotpChallenge, marks the device trusted if biometrics exist, then `router.replace("/(app)")`. It has no sign-out and no navigation away. Colours come from `useThemeColors()` (keys seen in this screen and the form: background, text, textMuted, border, danger, accent) merged through a `getThemedStyles` + static StyleSheet pattern.
- src/features/auth/components/MfaVerifyForm.tsx: props `{ onSubmit }` only; one Verify Pressable (testID mfa-verify-submit), input testID mfa-verify-code-input.
- app/(auth)/_layout.tsx: Stack with login, mfa-enroll, mfa-verify.
- src/features/auth/services/auth.service.ts: `signOut()` throws on error; `forceLocalSignOut()` (FP-230) "never throws and guarantees the local session is gone" (it clears the pending enrollment, calls supabase.auth.signOut, and on error wipes AsyncStorage and SecureStore session keys). Use forceLocalSignOut for the cancel button. Also exports getAssuranceLevel(), hasEnrolledTotpFactor() (verified TOTP only), getTotpFactorId().
- src/features/auth/hooks/useSession.ts: on SIGNED_OUT it clears the device-trust flag for the last user. So no extra trust cleanup is needed here.
- app/(app)/_layout.tsx gate (read lines ~84-165): when currentLevel !== "aal2": if nextLevel === "aal2" -> mfa-verify; else hasEnrolledTotpFactor() ? mfa-verify : mfa-enroll. The gate comment says Avatar.tsx force-triggers supabase.auth.refreshSession(); read how Avatar.tsx calls it and copy that call style (verify first; I did not read Avatar.tsx).
- app/(auth)/login.tsx: after sign-in it routes with router.replace to mfa-verify / mfa-enroll / (app). With no session the login screen just shows the form.
- Tests: no UI test framework. Existing style: plain tsx scripts such as scripts/test-fp218-mfa-enroll.ts (declare require, a `check(label, ok)` helper, fakes, grep of source files).
- Invariants: nothing here touches attendance, formation, tenant data or RBAC. The change must not create any path into the app shell without aal2 (FP-91): cancelling only ever leads to login.

## Implementation Plan
Bootstrap first: save this DIP verbatim to documentation/dips/DIP-FP-290.md before any code; never append to it. Then `git fetch`, branch feature/FP-290-mfa-cancel off CURRENT dev (quote the commit). Do NOT stack on any other branch.
1. New pure helper src/features/auth/services/mfaCancel.ts (no React, no imports of the supabase client):
   - `cancelMfaAndLeave(deps: { signOut: () => Promise<void>; goToLogin: () => void }): Promise<void>`: await deps.signOut() inside try/catch (swallow any error), then ALWAYS call deps.goToLogin() (use finally). The user must never stay stuck because sign-out failed.
   - `decideMfaScreen(deps: { refreshSession: () => Promise<void>; getAssuranceLevel: () => Promise<{ currentLevel: string | null; nextLevel: string | null }>; hasEnrolledTotpFactor: () => Promise<boolean> }): Promise<"stay" | "app" | "enroll">`:
     a. try await deps.refreshSession(); on error ignore it (offline must not break the screen) and carry on.
     b. read getAssuranceLevel(); on error return "stay".
     c. currentLevel === "aal2" -> "app"; nextLevel === "aal2" -> "stay"; otherwise hasEnrolledTotpFactor() ? "stay" : "enroll" (on error "stay"). This mirrors the gate in app/(app)/_layout.tsx.
2. Edit app/(auth)/mfa-verify.tsx:
   - Add a secondary text button under the form: "Cancel and back to login". Pressable, accessibilityRole="button", accessibilityLabel "Cancel and go back to the login screen", testID "mfa-verify-cancel", minHeight 44, centered, text in colors.accent (themed through getThemedStyles like the rest), disabled while the sign-out runs. On press: `cancelMfaAndLeave({ signOut: forceLocalSignOut, goToLogin: () => router.replace("/(auth)/login") })`. Never show a raw error.
   - Add one useEffect on mount that runs once: `decideMfaScreen({ refreshSession: <same call style as Avatar.tsx>, getAssuranceLevel, hasEnrolledTotpFactor })`, with a cancelled flag for unmount. "enroll" -> router.replace("/(auth)/mfa-enroll"); "app" -> router.replace("/(app)"); "stay" -> do nothing. Wrap in try/catch; never show an error from it.
   - Do not change handleVerify.
3. New script scripts/test-fp290-mfa-cancel.ts (scripts/ is gitignored: `git add -f`). Mocked deps, no network. Cases: cancel calls signOut then goToLogin, in that order; signOut throws -> goToLogin still called and no throw escapes; decideMfaScreen: refresh throws + factor present + nextLevel aal2 -> "stay"; currentLevel aal2 -> "app"; nextLevel aal1/null and no factor -> "enroll"; nextLevel null with factor -> "stay"; getAssuranceLevel throws -> "stay"; refresh is attempted exactly once. Source greps: mfa-verify.tsx contains testID "mfa-verify-cancel", `forceLocalSignOut`, `router.replace("/(auth)/login")`, and still contains the Verify handler; MfaVerifyForm.tsx unchanged (`git diff dev [branch] -- src/features/auth/components/MfaVerifyForm.tsx` empty).
4. Run `npx tsc --noEmit` (and lint if the repo has a lint command). Fix only what you introduced.

## Files to Create/Modify
Create: documentation/dips/DIP-FP-290.md (verbatim, frozen), src/features/auth/services/mfaCancel.ts, scripts/test-fp290-mfa-cancel.ts. Modify: app/(auth)/mfa-verify.tsx.
Must stay untouched (show empty `git diff dev [branch] -- <file>`): src/features/auth/components/MfaVerifyForm.tsx, app/(app)/_layout.tsx, app/(auth)/login.tsx, app/(auth)/mfa-enroll.tsx, src/features/auth/services/auth.service.ts, app.json, package.json.

## Migration Files
None. Nothing touches a database.

## Branch Name
feature/FP-290-mfa-cancel

## Commit Message
FP-290: add Cancel and back to login to the two-step code screen and re-check factors once

## Pull Request Description
Plain GitHub markdown. Map behavior to each acceptance criterion: (1) Sign-out button on the code screen, no code needed, lands on login; (2) one-time refresh and factor re-check, removed factor goes to setup; (3) pure logic tested with mocks; (4) JavaScript-only. List any deviation from this DIP with the reason. State plainly what was NOT tested: a real device, a real removed-factor case, offline behaviour, VoiceOver/TalkBack. Manual steps for Joseph after the over-the-air update (compare the printed update ID with the `Update:` line on the login screen; force-quit and reopen twice on EVERY test phone): (1) log in with an account that has two-step on, reach the code screen; (2) tap "Cancel and back to login": the login screen shows; (3) log in again and verify normally: works; (4) optional stale case: with the phone sitting on the code screen, remove that test account's factor on the server, then force-quit and reopen: the app should open the setup screen, not the code screen.

## Jira Linkage
- PDEEpicID: FP-5
- PDEStoryID: FP-290

## Stop Point
Save this DIP verbatim to documentation/dips/DIP-FP-290.md and do not append executor notes, observations, or any other content to that file after the initial save. Executor observations belong exclusively in the PR description. Branch off current dev and open the PR with gh pr create --base dev; quote the base in your report and do NOT stack it on any other branch. There is no migration and no server change; do not merge and do not deploy: Joseph tests and merges manually.

Include full diffs for every file in your completion report per Section 5, rule 13, not a summary: every created or modified file in full, nothing shortened.
