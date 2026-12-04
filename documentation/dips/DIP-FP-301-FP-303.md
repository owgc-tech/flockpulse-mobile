# DIP — FP-301 + FP-303 (Mobile): show/hide password button, and login screen that scrolls above the keyboard

## Not covered — deliberately excluded
- The web half of FP-301 (separate DIP for CC-web, no dependency either way).
- The two-step code screen app/(auth)/mfa-verify.tsx: it is short (title, one field, button, cancel link) and is left untouched. Joseph checks it on a device; if it also hides under the keyboard, it becomes a follow-up ticket.
- Screens that already have KeyboardAvoidingView + ScrollView (change-password, delete-account, mfa-enroll, profile edit, events) except for swapping their password inputs.
- Any change to authentication logic, MFA redirects, the session-expired notice, the logo size, or the forgot-password flow.
- New dependencies. lucide-react-native is already a dependency.

## Story Summary
Part A (FP-301): a small eye button inside every password field on the phone that switches between hidden and visible, using one shared component. Part B (FP-303): the login screen currently has no scrolling, so when the keyboard opens the email and password fields end up under it. Make the screen scrollable so the fields and Sign In can always be reached. Joseph accepts the logo scrolling out of view. They share one DIP because both change the login screen and ship in the same over-the-air update.

## Repo Target
Mobile (Expo): owgc-tech/flockpulse-mobile. No dependency on the web repo. JavaScript-only, so it ships by OTA (no new native build); confirm that the lucide icons you use are already bundled.

## Grounding Check
VERIFIED by Atlas on mobile dev 7435a95 (re-verify first; if anything is wrong, say so in the PR).
- app/(auth)/login.tsx: root is `KeyboardAvoidingView` (behavior "padding" on iOS, undefined on Android) with style flex 1, containing a plain `View` styled `flex: 1; justifyContent: 'center'; paddingHorizontal: 24; alignItems: 'center'`. Inside: a logo block (Image 350x350, marginBottom 32 on the block), an optional session-expired notice Text, and `<LoginForm>`. There is NO ScrollView. That is the cause of FP-303.
- src/features/auth/components/LoginForm.tsx: Email TextInput, then the password TextInput at line 87 with `secureTextEntry`, `autoComplete="password"`, testID "login-password-input", themed border/text colors from getThemedStyles, then error text, Sign In Pressable (testID login-submit), then the Forgot password Pressable (minHeight 44, testID login-forgot-password).
- Other password inputs with secureTextEntry: app/(app)/profile/change-password.tsx lines 99 and 111; app/(app)/profile/delete-account.tsx line 113. Those two screens already use KeyboardAvoidingView + ScrollView; change-password.tsx sets `paddingBottom: 300` and `flexGrow: 1` in its content style (comment FP-203-mobile-adj-1: extra runway so the last field can rise above the keyboard).
- Pattern for taps with keyboard open already exists: app/(app)/(tabs)/self-report/index.tsx:144 and src/features/legal/components/AcceptanceScreen.tsx:85 use `keyboardShouldPersistTaps="handled"`.
- app.json has no `softwareKeyboardLayoutMode` override (Atlas grep found none), so Android uses the Expo default; do not change app.json.
- lucide-react-native ^1.73.0 is in package.json and is imported in src/features/navigation/AnimatedTabBar.tsx and others. VERIFY that Eye and EyeOff exist in that version and copy the import style of an existing file. If they do not exist, stop and report.
- No UI test framework. Tests are standalone tsx scripts (see scripts/test-fp290-mfa-cancel.ts for the style).
- Invariants: passwords must never be logged, shown in errors, or stored anywhere beyond the existing form state.

## Implementation Plan
Bootstrap first: save this DIP verbatim to documentation/dips/DIP-FP-301-FP-303.md before any change; never append to it. `git fetch`, branch feature/FP-301-FP-303-password-eye-login-scroll off CURRENT origin/dev (quote the commit). Do NOT stack on any other branch.

Part A — show/hide password (FP-301)
1. Create src/features/auth/passwordVisibility.ts (pure, testable): `nextVisibility(current: boolean): boolean`, `toggleLabel(visible: boolean): string` returning "Show password" when hidden and "Hide password" when visible, and `INITIAL_PASSWORD_VISIBLE = false`.
2. Create src/features/auth/components/PasswordInput.tsx: a row `View` with the same border, radius, padding and font size as the existing inputs; a `TextInput` that takes all TextInputProps except `secureTextEntry`, with `secureTextEntry={!visible}` and `flex: 1`; and a Pressable eye button at the right with `Eye` / `EyeOff` from lucide-react-native (icon size about 20, color from useThemeColors textMuted). The button: minWidth and minHeight 44 (use hitSlop if the visual is smaller), `accessibilityRole="button"`, `accessibilityLabel={toggleLabel(visible)}`, `accessibilityState={{ selected: visible }}`, testID `${testID}-toggle` when a testID is given. Colors come from the theme (light and dark); no hard-coded colors except where the existing inputs already have fallbacks. State `visible` starts hidden on every mount. Disabled inputs (`editable={false}`) also disable the button. Never log the value. Keep `autoComplete`, `textContentType`, `value`, `onChangeText`, `editable`, `placeholderTextColor` and testID passing through unchanged.
3. Replace the 4 password inputs (LoginForm.tsx:87; change-password.tsx:99 and :111; delete-account.tsx:113) with PasswordInput, keeping every other prop, handler and style, so the themed border/text colors still apply. Do not change any label, validation or error text.
4. Known React Native quirk to handle and report: on iOS, switching a field back from visible to hidden and then typing can clear the existing text. Do not add workarounds you cannot test. Instead say in the PR that it is untested on a device and is a manual step for Joseph. If you know a safe, simple mitigation in RN 0.86, propose it in the PR text, do not implement it.

Part B — scrolling login screen (FP-303)
5. In app/(auth)/login.tsx keep the KeyboardAvoidingView (iOS padding, Android undefined) and put a `ScrollView` inside it in place of the content `View`:
   - `contentContainerStyle`: `flexGrow: 1`, `justifyContent: 'center'`, `alignItems: 'center'`, `paddingHorizontal: 24`, `paddingVertical: 24`, and a bottom runway of `paddingBottom: 120` so the Forgot password link can rise above the keyboard (same idea as the FP-203 runway on change-password, smaller because this form is longer).
   - `keyboardShouldPersistTaps="handled"` so Sign In and Forgot password work on the first tap with the keyboard open.
   - `showsVerticalScrollIndicator={false}`.
   - The logo block, session notice, and LoginForm stay exactly as they are (same order, size and spacing). With the keyboard closed the screen must look as before, centered, with no extra scrolling on a normal phone.
   - Do not change signInWithPassword, getAssuranceLevel, hasEnrolledTotpFactor, router.replace calls, or the isNavigating logic.
6. State in the PR what you could not verify without a device (keyboard behavior on Android vs iOS), and give Joseph the manual steps below.

Tests
7. Add scripts/test-fp301-password-toggle.ts (plain tsx; `git add -f` if scripts/ is ignored):
   - nextVisibility toggles true/false; INITIAL_PASSWORD_VISIBLE is false; toggleLabel returns the two exact strings.
   - Source scan: `secureTextEntry` appears in no file under app/ or src/ except src/features/auth/components/PasswordInput.tsx; `<PasswordInput` appears exactly 4 times across LoginForm.tsx, change-password.tsx and delete-account.tsx.
   - Source scan for login.tsx: it contains a `ScrollView` and `keyboardShouldPersistTaps="handled"`, and still contains `KeyboardAvoidingView`.
8. Run: `npx tsc --noEmit`; `npx tsx scripts/test-fp301-password-toggle.ts`; and every existing script under scripts/ that imports from src/features/auth (at least test-fp290-mfa-cancel.ts and test-fp218-mfa-enroll.ts) with the results listed. Say plainly what cannot be tested without a device.

## Files to Create/Modify
Create: documentation/dips/DIP-FP-301-FP-303.md (verbatim, frozen); src/features/auth/passwordVisibility.ts; src/features/auth/components/PasswordInput.tsx; scripts/test-fp301-password-toggle.ts.
Modify: app/(auth)/login.tsx; src/features/auth/components/LoginForm.tsx; app/(app)/profile/change-password.tsx; app/(app)/profile/delete-account.tsx.
Must stay untouched (show empty `git diff dev [branch] --` for each): app.json, eas.json, package.json, package-lock.json, app/(auth)/mfa-verify.tsx, app/(auth)/mfa-enroll.tsx, src/lib/, src/features/auth/services/.

## Migration Files
None.

## Branch Name
feature/FP-301-FP-303-password-eye-login-scroll

## Commit Message
FP-301 FP-303: add show/hide password to phone password fields and make the login screen scroll above the keyboard

## Pull Request Description
Plain GitHub markdown. Map behavior to acceptance criteria. FP-301: each password field has one eye button inside it; starts hidden; label "Show password"/"Hide password"; 44 pt tap target; typing and autofill unchanged. FP-303: with the keyboard open both fields and Sign In can be scrolled into view and tapped; the logo may scroll away; with the keyboard closed the screen looks as before; login and MFA redirects unchanged. State exactly what was NOT tested (no device, no keyboard, no iOS re-hide quirk, no Android). Manual steps for Joseph after the OTA (this works only after the web release, because the app points at prod): on an iPhone and on an Android phone, (1) open Login, tap Email, the keyboard opens, scroll down, both fields and Sign In are reachable and Sign In taps on the first try; (2) type a password, tap the eye, the text shows, tap again, it hides, and keep typing; (3) the same eye on Change password (two fields) and Delete account; (4) rotate or use a small phone if you have one; (5) Forgot password still opens the browser. Also open the two-step code screen with the keyboard open and tell me if the field is covered.

## Jira Linkage
- PDEEpicID: FP-5 (FP-301) and FP-170 (FP-303)
- PDEStoryID: FP-301, FP-303

## Stop Point
Save this DIP verbatim to documentation/dips/DIP-FP-301-FP-303.md and do not append executor notes, observations, or any other content to that file after the initial save. Executor observations belong exclusively in the PR description. Branch off current dev and open the PR with gh pr create --base dev; quote the base in your report and do NOT stack it on any other branch. There is no migration; do not apply anything to a database; do not merge: Joseph tests and merges manually.

Include full diffs for every file in your completion report per Section 5, rule 13, not a summary.
