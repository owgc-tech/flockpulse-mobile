# DIP — FP-274, FP-244 (Mobile): friendly screens when the server says no

### Not covered — deliberately excluded
- **Stripe, seat limits, Owner billing screen, pricing page (web):** FP-272 and FP-273. The phone never shows prices and has no purchase path (Apple).
- **A permanent "Read-Only" banner inside the app** after the member taps Continue. Not in the approved design. Write refusals already show the server's own friendly message (see Grounding G8).
- **Account deletion from the LOCKED screen.** The server allows it (DELETE /api/members/me is allowlisted) but the delete screen lives inside the app shell, which a LOCKED member does not enter. Decision for Joseph, default: LOCKED shows only "Sign out" for now; ticket to follow if he wants more.
- **FP-217 / FP-267 (notification tap)** and **FP-185 (Terms/Privacy link after login)**: separate DIPs.
- **No web change, no migration.** The web gate (PR #263) is already on `dev`.
- **Do NOT publish an over-the-air update or run `deploy-ios.bat` / `deploy-android.bat`.** Apple and Google reviews are still running. Merging to `dev` is safe; publishing is Joseph's later step.

### Story Summary
Two "the server said no" cases get a friendly screen instead of a raw error or an endless spinner. FP-274: when a community is READ_ONLY or LOCKED (billing gate, web PR #263), the phone shows the approved "Your community is paused for now" screen. No prices, no sharing. READ_ONLY has a "Continue to FlockPulse" button with a smaller second line "Read-Only"; LOCKED has "Sign out". FP-244: when the Event Detail screen is refused (403 FORBIDDEN_SCOPE) or the event is gone (404 NOT_FOUND), it shows a friendly message with Back, instead of "Loading…" forever. They belong together: same job, same files (apiFetch error handling and the screens around it), and a billing 403 must never be mistaken for "this event isn't available to you".

### Repo Target
**Mobile (Expo), `owgc-tech/flockpulse-mobile`.** Depends on web PR #263 (billing gate), merged to `dev` and device-tested by Joseph on 2026-11-30. The phone must tolerate an older server: a missing or failing `/api/billing/status` means FULL (nothing shown).

### Grounding Check
Everything below was READ by Atlas on 2026-11-30 in flockpulse-mobile `origin/dev` at 7d07695 and flockpulse-web `origin/dev`. **Re-verify each before coding; if one is wrong, say so in the PR description.**

- **G1 `src/lib/api.ts`:** `ApiError` has `code`, `message`, `status`. `request()` throws `ApiError(code, message, status, …)` for any non-OK or `{error}` response (about line 177). `REQUEST_TIMEOUT_MS = 15000`; a timeout throws `ApiError("TIMEOUT", …, 0)`. 401 INVALID_TOKEN is handled separately (refresh, retry, sign out). `apiFetch` returns the unwrapped `data`.
- **G2 `app/(app)/_layout.tsx` (376 lines):** the gate has phases loading / redirect / biometric-lock / ready. After "ready", FP-254 runs a one-time acceptance check keyed on `readyUserId` (effect at about lines 213-226): `fetchAcceptanceRequired()` never throws, and a failed check means "not required". While it is in flight the layout shows a spinner (about lines 262-269); then `AcceptanceScreen` or the `Stack` with `CommunityBanner`. The billing check copies this exact pattern.
- **G3 `app/(app)/events/[id].tsx` (1153 lines):** the fresh-fetch in `useFocusEffect` (about lines 338-364) has `.catch((err) => console.warn("Failed to fresh-fetch event:", err))` and nothing else. `handleRefresh` (about lines 423-441) also only warns. The render at about line 439 is `if (parseError || !event)` and shows "Loading…" whenever `event` is null; My Tasks opens this screen with only an id (about line 297 comment), so `event` stays null on failure. This is FP-244 exactly. `recordViewFireAndForget` already swallows failures (line ~150).
- **G4 web `app/api/events/[id]/route.ts` (lines 29-30):** GET returns `404 NOT_FOUND "Event not found"` and `403 FORBIDDEN_SCOPE`. Both are canonical codes (Engineering Spec §6; Atlas could not re-read §6 in this repo, so use the codes exactly as the route sends them).
- **G5 web PR #263:** the gate returns `403` with codes `BILLING_READ_ONLY` or `BILLING_LOCKED`. `GET /api/billing/status` returns `{ data: { state } }` with state FULL | GRACE | READ_ONLY | LOCKED, for every role. READ_ONLY refuses every non-GET/HEAD/OPTIONS request; LOCKED refuses everything, including GET. Always allowed: `/api/billing/*`, `DELETE /api/members/me`, `POST /api/members/me/acceptance`. These two codes are new additions to Engineering Spec §6 (Atlas records that; mobile just reads them).
- **G6 `src/features/notifications/pendingNotificationSignal.ts`:** the module-level singleton with a single-subscriber callback is the pattern to copy for the "locked" signal.
- **G7 tests:** `scripts/test-fp254-acceptance.ts` and `src/features/legal/acceptance.ts` show the house pattern: pure helpers with no React or Expo imports, a `Fetcher` argument, and a standalone `tsx` script with a mocked fetcher. `scripts/` is gitignored, so new scripts are force-added (`git add -f`).
- **G8 tab screens** (e.g. `(tabs)/index.tsx` about lines 283-284 and 442) show `err.message` with a "Try Again" button. So a write refused with BILLING_READ_ONLY already shows the server's friendly text ("This community is read-only right now. Please ask your administrator."). **Not verified:** that every single screen does this. Check the screens that save data and list any that show something else in the PR description; do not fix them in this DIP.
- **Invariants:** no tenant id from the client (not used); no prices, no Stripe, no "share" wording anywhere on the phone; nothing here touches attendance, RSVP, formation or removal. A billing 403 must never be classified as FORBIDDEN_SCOPE (it is matched by `code`, not by status alone).

### Implementation Plan
1. **Verify G1-G8 first** (read the files and lines above).
2. **Pure module `src/features/billing/billingState.ts`** (no React/Expo imports): `type BillingState = "FULL" | "GRACE" | "READ_ONLY" | "LOCKED"`; `BILLING_STATUS_PATH = "/api/billing/status"`; `parseBillingState(response: unknown): BillingState` (accepts the full envelope or the unwrapped object; anything unknown returns "FULL"); `stateFromErrorCode(code: string): "READ_ONLY" | "LOCKED" | null`; `loadBillingState(fetcher): Promise<BillingState>` that never throws (any error, 404 or old server returns "FULL"); `needsPausedScreen(state)` true for READ_ONLY and LOCKED; and the exact copy constants below.
3. **Copy constants (in the same module, so a test can check them):**
   - Title: `Your community is paused for now`
   - Body: `Your community's subscription needs attention. Please ask your administrator to take a look. Nothing has been lost.`
   - READ_ONLY note: `You can still see your events and your own history. Changes are off until it is sorted out.`
   - READ_ONLY button: line 1 `Continue to FlockPulse`, line 2 (smaller, `Read-Only`).
   - LOCKED button: `Sign out`.
   - None of these may contain "$", "price", "Stripe", "subscribe", "plan", "share" or "upgrade" (the word "subscription" in the body is allowed; keep it exactly as written). A test enforces it.
4. **Service `src/features/billing/billing.service.ts`:** `fetchBillingState()` = `loadBillingState(apiFetch)`.
5. **Signal `src/features/billing/billingLockedSignal.ts`:** copy of the G6 pattern: `notifyBillingLocked()`, `subscribeToBillingLocked(fn)` (single subscriber, returns an unsubscribe).
6. **`src/lib/api.ts`:** in `request()`, right before building the final `ApiError` for a non-OK response, add: `if (response.status === 403 && code === "BILLING_LOCKED") notifyBillingLocked();` and still throw the same `ApiError` as today. No other change to timeout, 401 recovery or the envelope.
7. **Component `src/features/billing/components/CommunityPausedScreen.tsx`:** props `variant: "READ_ONLY" | "LOCKED"`, `onContinue`, `onSignOut`. Layout from the approved design (artifact "FlockPulse pricing and paywall", screen 3): centered pause icon (inline SVG or View shapes, no emoji), title, body, a bordered note card (READ_ONLY only), then the button. READ_ONLY button is a two-line `Pressable` (line 1 17 pt bold, line 2 13 pt, theme accent color); LOCKED shows the "Sign out" button. Minimum touch target 52 pt, accessible labels and roles, text contrast 4.5:1 using the existing theme tokens in `src/theme/colors.ts` (follow how `AcceptanceScreen` themes itself; the mobile app keeps its own theme, the design's layout and wording are the spec). Must fit one iPhone screen without scrolling at default text size (390 x 844); wrap content in a `ScrollView` with `contentContainerStyle={{ flexGrow: 1, justifyContent: "center" }}` so larger text sizes scroll instead of clipping.
8. **`app/(app)/_layout.tsx`:**
   - State `billing: { userId: string; state: BillingState } | null` and `continuedUserId: string | null`.
   - An effect keyed on `readyUserId`, mirroring the FP-254 effect, runs `fetchBillingState()` **in parallel** with the acceptance check (so launch is not slower).
   - Render order after the biometric gate: spinner until BOTH checks have answered for this user; then `AcceptanceScreen` if required; then, if `billing.state` is LOCKED, `CommunityPausedScreen variant="LOCKED"` with `onSignOut={signOut}`; if READ_ONLY and `continuedUserId !== readyUserId`, `CommunityPausedScreen variant="READ_ONLY"` with `onContinue={() => setContinuedUserId(readyUserId)}`; otherwise the normal `Stack`.
   - Subscribe to `subscribeToBillingLocked` (effect, unsubscribe on cleanup): on signal, set `billing` to LOCKED for the current user.
   - FULL and GRACE show nothing new. A token refresh keeps the same user id, so the screen does not reappear. On sign-out everything resets with the existing `readyUserIdRef`/session logic.
9. **FP-244, pure helper `src/features/events/eventLoadError.ts`:** `classifyEventLoadError(err: unknown): "forbidden" | "not-found" | "retry"`. "forbidden" only when it is an `ApiError` with `status === 403 && code === "FORBIDDEN_SCOPE"`; "not-found" for `status === 404` (any 404 code); everything else, including BILLING_* 403s, TIMEOUT, network errors and non-Error values, is "retry". Plus exported message constants: `This event isn't available to you.` and `This event no longer exists.`
10. **`app/(app)/events/[id].tsx`:** add `const [loadFailure, setLoadFailure] = useState<"forbidden" | "not-found" | "retry" | null>(null)`. In the fresh-fetch `.catch` and in `handleRefresh`'s `.catch`: `const kind = classifyEventLoadError(err)`; if "forbidden" or "not-found", `setLoadFailure(kind)` and clear the shown event (`setEvent(null)`) so stale details never remain; if "retry" and no event is shown yet, `setLoadFailure("retry")`; if "retry" and an event is already shown, keep today's behavior (warn only). On a successful fetch, `setLoadFailure(null)`. Change the `if (parseError || !event)` branch: when `loadFailure` is set, show the friendly message with the existing "‹ Back" link; for "retry" also a "Try Again" button that re-runs the fresh-fetch (reuse the existing `useFocusEffect` callback by moving the fetch into a `useCallback` named `loadEvent`). Never show raw error text. Keep "Loading…" only while the first fetch is genuinely in flight. This is a small addition beyond the ticket text (the ticket says other failures "keep the existing Try Again behavior", but this screen had none for the empty case); list it as a deviation.
11. **Tests (standalone `tsx`, force-added):** `scripts/test-fp274-billing.ts` (parse, `stateFromErrorCode`, `loadBillingState` with mocked fetchers: full envelope, unwrapped, LOCKED, READ_ONLY, 404, 500, `ApiError` TIMEOUT, garbage, null; never throws; copy constants contain none of the forbidden words) and `scripts/test-fp244-event-access.ts` (403 FORBIDDEN_SCOPE, 404 NOT_FOUND, 403 BILLING_LOCKED is NOT forbidden, 403 BILLING_READ_ONLY is NOT forbidden, TIMEOUT, plain `Error`, string, undefined).
12. **Run:** `npx tsc --noEmit`, eslint on changed files, every existing `scripts/test-*.ts` (list baseline vs after), `npx expo-doctor` (must not get worse).

### Files to Create/Modify
Create: `src/features/billing/billingState.ts`, `src/features/billing/billing.service.ts`, `src/features/billing/billingLockedSignal.ts`, `src/features/billing/components/CommunityPausedScreen.tsx`, `src/features/events/eventLoadError.ts`, `scripts/test-fp274-billing.ts`, `scripts/test-fp244-event-access.ts`, `documentation/dips/DIP-FP-274-FP-244-mobile.md`.
Modify: `src/lib/api.ts`, `app/(app)/_layout.tsx`, `app/(app)/events/[id].tsx`.
Must stay untouched (show `git diff dev <branch> -- <file>` with zero output): `app.json`, `package.json`, `package-lock.json`, every other screen.

### Migration Files (if applicable)
None.

### Branch Name
feature/FP-274-FP-244-community-paused-and-refused-event

### Commit Message
FP-274, FP-244: add community-paused screen and friendly refused-event message

### Pull Request Description
Plain GitHub markdown, no widgets. Map each acceptance criterion to the behavior (FP-274: READ_ONLY screen with Continue, LOCKED screen with Sign out, no prices/sharing, fits one screen, tolerates an older server, FULL/GRACE unchanged; FP-244: 403 and 404 show a friendly message with Back, stale details never shown, other failures keep or gain Try Again). List deviations (the extra Try Again for the empty case) and any screen that does not show the server's friendly text for BILLING_READ_ONLY (G8). State plainly what was NOT tested: a real device, a real Apple or Google build, the hosted databases, dark mode on a device, large text sizes. **Device steps for Joseph (only after Apple and Google finish and a dev build can be published):** (1) in the Supabase SQL Editor on fpdb-dev run `SELECT public.set_tenant_billing_override('<riverside id>', 'READ_ONLY', NULL);`, open the app, expect the paused screen with Continue / Read-Only, tap Continue, browse works, saving something shows the server's message; (2) set LOCKED, reopen, expect the paused screen with Sign out only; (3) set FULL and confirm nothing shows; (4) open an event from a stale notification or an uninvited event and expect the friendly message with Back. Always reset to FULL afterwards.

### Jira Linkage
- PDEEpicID: FP-170 (FP-274), FP-11 (FP-244)
- PDEStoryID: FP-274, FP-244

### Stop Point
Save this DIP verbatim to documentation/dips/DIP-FP-274-FP-244-mobile.md and do not append executor notes, observations, or any other content to that file after the initial save. Executor observations belong exclusively in the PR description. Branch off current dev and open the PR with gh pr create --base dev; quote the base in your report and do NOT stack it on any other branch. Do not apply any migration to a remote database and do not merge. Do NOT publish an over-the-air update or run the deploy scripts. Joseph merges manually.

Include full diffs for every file in your completion report per Section 5, rule 13, not a summary: the actual git diff or complete file for every file created or modified, with nothing elided, including the two test scripts.
