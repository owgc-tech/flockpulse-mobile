# DIP — FP-185 (Mobile): Privacy Policy, Terms of Service and Help & Support links inside the app

### Not covered — deliberately excluded
- **The web admin half of FP-185** (footer links in the web admin). Separate web DIP, sent after this one is merged. This DIP touches the mobile repo only.
- **Links on the login screen** (before sign-in). Joseph's 2026-11-18 decision on the ticket places the links in the profile menu only. Open product question for Joseph, Atlas default: not now; add later only if a store reviewer asks.
- **The paused / locked screen** (FP-274). It has no profile menu, and a LOCKED member only sees "Sign out". Not changed here.
- **A link to the Delete account page.** Decided against (in-app deletion exists under Edit Profile).
- **Changing the one-time acceptance screen (FP-254).** It stays exactly as it is.
- **No web change, no migration, no new package.**
- **Do NOT publish an over-the-air update or run `deploy-ios.bat` / `deploy-android.bat`.** The Apple and Google reviews are still running. `deploy-ios.bat` publishes to the production channel, which the build under review uses. Merging to `dev` is safe; publishing is Joseph's later step.

### Story Summary
Apple's App Review Guidelines (5.1.1(i)) require every app to link to its privacy policy inside the app in an easily accessible way, and Google Play's policy requires a privacy policy link or text inside the app. Today the Terms and Privacy links exist in the mobile app only on the one-time acceptance screen (FP-254), so a member who has already accepted can never find them again. This adds three always-available links to the profile card (the popover that opens from the initials badge, top right): Privacy Policy, Terms of Service, Help & Support. They open the public flockpulse.ca pages in the device browser.

### Repo Target
**Mobile (Expo), `owgc-tech/flockpulse-mobile`.** JavaScript only (no native change, no new build needed). The pages already exist on the web and are public. No dependency on a new web change.

### Grounding Check
Everything below was READ by Atlas on 2026-11-30 (mobile `origin/dev` at b9a430e, web `origin/dev`, Jira FP-185). **Re-verify each before coding; if one is wrong, say so in the PR description.**

- **G1 Jira FP-185, comment of 2026-11-18 (Joseph's decisions):** links to Privacy Policy, Terms of Service and Help & Support; mobile placement is the profile menu (initials badge, top right); links open in the in-app or default browser; no separate Delete-account link. Comment of 2026-11-22: final public URLs `https://flockpulse.ca/privacy`, `/terms`, `/support` (live, verified by Joseph).
- **G2 `src/features/profile/components/Avatar.tsx` (255 lines):** `Avatar()` renders the initials `Pressable` (testID `avatar-button`) and a `Modal` containing the profile card (`View` testID `profile-card`, `styles.cardWrapper`, width 60%, `alignItems: "center"`). Inside it: `{!profile ? <Text>Loading…</Text> : (<> avatar, name, role, groups, Edit Profile button, a `secondaryActionsRow` with "Preferences" and "Sign Out" </>)}`. The card is rendered from `CommunityBanner`, so it exists on every screen of the app after sign-in. `fetchMyProfile()` failures are swallowed (`.catch` leaves `profile` null), so the card can sit on "Loading…" forever; **the links must therefore be rendered outside the `!profile` branch** so they are always reachable.
- **G3 `src/features/legal/acceptance.ts`:** `export type LegalPage = "terms" | "privacy";` and `getLegalPageUrl(baseUrl, page)` which uses only the origin of the base URL and returns null for missing or non-http(s) input. `AcceptanceScreen.tsx` calls `getLegalPageUrl(process.env.EXPO_PUBLIC_API_BASE_URL, page)` then `Linking.openURL(url)` and shows "We couldn't open that page. Please try again." on failure. These are the patterns to reuse. The only legal links in the app today are on `AcceptanceScreen` (Atlas grepped `app` and `src`; the login screen's `Linking.openURL` is the forgot-password link).
- **G4 `scripts/test-fp254-acceptance.ts`:** tests `getLegalPageUrl` for "terms" and "privacy" and asserts exact texts of `AcceptanceScreen.tsx`. It must pass unchanged.
- **G5 web `app/privacy/page.tsx`, `app/terms/page.tsx`, `app/support/page.tsx` exist;** `src/lib/site-gate.ts` has `GATE_PUBLIC_PATHS = ['/privacy','/terms','/support','/delete-account']`. The site is live (Joseph, 2026-11-30: `FP_PUBLIC_LAUNCH` true).
- **G6 theme:** `useThemeColors()` and `ThemeColors` (`src/theme/colors.ts`) have `accent`, `border`, `divider`, `textSecondary`. `getThemedStyles(colors)` merged over static styles is the house pattern (Avatar and AcceptanceScreen both do this).
- **G7 sources:** Apple guideline 5.1.1(i) ("a link to their privacy policy ... within the app in an easily accessible manner") and Google Play's User Data policy ("a privacy policy link or text within the app itself"). Atlas read both on 2026-11-30.
- **Invariants:** nothing here touches tenant data, attendance, RSVP, formation, removal, billing or any API call. No new endpoint. No prices, no Stripe.

### Implementation Plan
1. **Verify G1-G6 first** (read the files and lines above).
2. **`src/features/legal/acceptance.ts`:** widen the type only: `export type LegalPage = "terms" | "privacy" | "support";`. No other change in this file (the function already builds `${origin}/${page}`). `AcceptanceScreen.tsx` stays untouched.
3. **New pure module `src/features/legal/legalLinks.ts`** (no React or Expo imports):
   - `export const LEGAL_LINKS: ReadonlyArray<{ page: LegalPage; label: string; testID: string }>` in this exact order: `privacy` "Privacy Policy" (`legal-link-privacy`), `terms` "Terms of Service" (`legal-link-terms`), `support` "Help & Support" (`legal-link-support`).
   - `export const LEGAL_LINK_OPEN_FAILED_MESSAGE = "We couldn't open that page. Please try again.";`
   - `export function getLegalLinkUrl(baseUrl, page)` that simply returns `getLegalPageUrl(baseUrl, page)` (a named seam so the component and the test use one function).
4. **New component `src/features/profile/components/ProfileLegalLinks.tsx`:**
   - Renders `LEGAL_LINKS` as three stacked, centered text links. Each is a `Pressable` with `accessibilityRole="link"`, `accessibilityLabel` equal to its label, `minHeight: 44`, text in `colors.accent`, font size 14, weight "600".
   - A thin top divider (`borderTopWidth: StyleSheet.hairlineWidth`, `colors.divider`), `marginTop: 16`, `paddingTop: 4`, `alignSelf: "stretch"`.
   - On press: `const url = getLegalLinkUrl(process.env.EXPO_PUBLIC_API_BASE_URL, page)`; null or a thrown `Linking.openURL` shows `LEGAL_LINK_OPEN_FAILED_MESSAGE` as small `colors.danger` text under the links (testID `legal-link-error`), cleared on the next press. Never show a raw error. Does not close the card.
   - Themed via `useThemeColors()` + `getThemedStyles` (G6).
5. **`src/features/profile/components/Avatar.tsx`:** import `ProfileLegalLinks` and render `<ProfileLegalLinks />` as the LAST child of the `profile-card` `View`, **after** the `{!profile ? ... : ...}` expression (not inside it), so the links show even while the profile is loading or failed to load (G2). No other change to Avatar.
6. **Tests (standalone `tsx`, force-added with `git add -f` because `scripts/` is gitignored):** `scripts/test-fp185-legal-links.ts`:
   - `LEGAL_LINKS`: exactly 3 entries in the order above, with the exact labels and testIDs.
   - `getLegalLinkUrl`: all three pages with `https://app.flockpulse.ca`, with a trailing slash, with a path in the base (`https://x.test/api` gives `https://x.test/support`), `http://localhost:3000`, `undefined`, `null`, empty string, `ftp://x` (null), garbage (null).
   - Source checks (read the files as text, same style as `test-fp254-acceptance.ts`): `ProfileLegalLinks.tsx` contains `accessibilityRole="link"`, `minHeight: 44`, `useThemeColors()`, `Linking.openURL`, the failure message; `Avatar.tsx` imports and renders `<ProfileLegalLinks />`, and the `<ProfileLegalLinks />` tag appears AFTER the closing of the `!profile` conditional (check the text position is after `Sign Out` and after the `)}` that ends that expression).
   - `AcceptanceScreen.tsx` is byte-identical to `origin/dev` (state this from `git diff`).
7. **Run:** `npx tsc --noEmit`; every existing `scripts/test-*.ts` (baseline vs after, including `test-fp254-acceptance.ts`, `test-fp274-billing.ts`, `test-fp244-event-access.ts`); the new script; `npx expo-doctor` (must not get worse than 20 of 21).

### Files to Create/Modify
Create: `src/features/legal/legalLinks.ts`, `src/features/profile/components/ProfileLegalLinks.tsx`, `scripts/test-fp185-legal-links.ts`, `documentation/dips/DIP-FP-185-mobile.md`.
Modify: `src/features/legal/acceptance.ts` (one line, the type), `src/features/profile/components/Avatar.tsx`.
Must stay untouched (show `git diff dev <branch> -- <file>` with zero output): `src/features/legal/components/AcceptanceScreen.tsx`, `scripts/test-fp254-acceptance.ts`, `app.json`, `package.json`, `package-lock.json`, `eas.json`, every other screen.

### Migration Files (if applicable)
None.

### Branch Name
feature/FP-185-mobile-legal-links

### Commit Message
FP-185: add Privacy Policy, Terms and Help & Support links to the profile card

### Pull Request Description
Plain GitHub markdown, no widgets. Map each acceptance criterion to the behavior: stable public URLs used (`/privacy`, `/terms`, `/support` on the host of `EXPO_PUBLIC_API_BASE_URL`); links are visible from the profile card on every screen after sign-in, including when the profile fails to load; they open in the device browser; failures show a friendly line. List deviations (none expected) and state that the web admin half is excluded. State plainly what was NOT tested: a real device, how the card looks at 60% width with three links and at larger text sizes, dark mode on a device, what the production build's `EXPO_PUBLIC_API_BASE_URL` points to. **Device steps for Joseph (only after Apple and Google finish and an update can be published):** (1) sign in, tap the initials badge, confirm "Privacy Policy", "Terms of Service" and "Help & Support" appear under Sign Out; (2) tap each, expect the matching flockpulse.ca page in the browser, then come back to the app; (3) turn on airplane mode and tap one, expect the browser's own offline page or the friendly line, never a crash; (4) switch to dark mode and confirm the links are readable; (5) repeat on Android.

### Jira Linkage
- PDEEpicID: FP-170
- PDEStoryID: FP-185

### Stop Point
Save this DIP verbatim to documentation/dips/DIP-FP-185-mobile.md and do not append executor notes, observations, or any other content to that file after the initial save. Executor observations belong exclusively in the PR description. Branch off current dev and open the PR with gh pr create --base dev; quote the base in your report and do NOT stack it on any other branch. Do not apply any migration to a remote database and do not merge. Do NOT publish an over-the-air update or run the deploy scripts. Joseph merges manually.

Include full diffs for every file in your completion report per Section 5, rule 13, not a summary: the actual git diff or complete file for every file created or modified, including the new test script and both new source files, with nothing elided. If the terminal cannot hold a file in one reply, print it in several replies rather than skipping it.
