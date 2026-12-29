# DIP — FP-333 (Mobile): Hide and unhide feedback comments on the Board

THIS IS A NEW DIP. It does not replace any earlier DIP.

### Not covered — deliberately excluded
- The server half. It is already merged and deployed (web PR #305: PATCH /api/event-feedback/:feedbackId and the include_hidden option on GET /api/reports/dashboard/stats). Do not touch the web repo.
- The anonymity change (named feedback). No author is ever shown; this DIP must not add one.
- Leaders and members get NO new controls. Their Board looks exactly as today.
- FP-334 (Leader records attendance) and FP-335 (feedback on/off).
- No new native code and no new dependency: JavaScript only, shipped over the air.

### Story Summary
Joseph (2026-12-29): only Admin tier can hide and unhide a feedback comment ("hide", not "take down"). On the Board tab, the Rating & Feedback card shows each comment. For an Admin-tier user, each comment gets a Hide button; a hidden comment stays visible to Admin tier only, greyed with a "Hidden" label and an Unhide button. Everyone else never sees hidden comments (the server already removes them). Star ratings still count in the numbers whether a comment is hidden or not.

### Repo Target
Mobile (owgc-tech/flockpulse-mobile, Expo). It depends on web PR #305 being deployed (it is: merged into dev, migration applied on fpdb-dev, Vercel green; preview.flockpulse.ca serves it). The phone must still work with an older server: if the server sends entries without an `id`, show no controls.

### Grounding Check
Read by Atlas on mobile origin/dev 3af8315. Re-verify all of it first; if anything does not match, stop and report.
- The tab is labelled "Board" (tabBarLabel in app/(app)/(tabs)/_layout.tsx); the file is app/(app)/(tabs)/dashboard/index.tsx (778 lines).
- That file's header comment says it has "no role/visibility branching"; this DIP adds the first one, only to show the Hide/Unhide controls. Update that comment accordingly.
- `StatsCards({ stats, themed })` (~line 222) renders the "Rating & Feedback" card. The comments are rendered at ~lines 378-397 from `rating.feedback`, as `{ star_rating, feedback }` entries with `key={index}`; the empty state is "No feedback submitted yet.". Styles `feedbackList`, `feedbackRow`, `feedbackText`, `feedbackEmpty` are at the bottom of the file.
- `getDashboardStats(eventId)` in src/features/dashboard/services/dashboard.service.ts calls `/api/reports/dashboard/stats?event_id=${eventId}`. It is called from three places in the screen: the first load (`loadDashboard`, ~line 458), `handleSelectEventType` (~487) and `handleSelectEvent` (~503).
- `DashboardFeedbackEntry` in src/features/dashboard/types.ts is `{ star_rating: number | null; feedback: string }` and its comment says feedback is anonymized server-side.
- `apiFetch<T>(path, init?)` in src/lib/api.ts passes `init` to fetch (so `method: "PATCH"` and `body` work), adds the bearer token and `Content-Type: application/json`, and parses a JSON envelope `{ data }`. Errors become `ApiError` with `code`, `message`, `status`.
- Role: other screens read it with `const { session } = useSession()` (from "@/src/features/auth/hooks/useSession") and `session?.user.app_metadata?.role`. Warning: app/(app)/events/[id].tsx line ~533 uses `role === "ADMIN"` only. That is NOT enough here. Admin tier means ADMIN, SR_COORDINATOR, COORDINATOR and COMMUNITY_SERVANT (web src/lib/auth/middleware.ts). The server is the real gate; the phone check only decides whether to show the buttons.
- No `Alert.alert` anywhere in the app (a comment in profile/change-password.tsx says so). Do not introduce native alerts or any new dependency.
- Server contract (web PR #305, read by Atlas):
  - GET .../stats?event_id=...&include_hidden=true: only for Admin tier does this change the answer. Then EVERY entry in `rating.feedback` is `{ id, star_rating, feedback, hidden }` (hidden comments included). For everyone else, and without the option, entries are exactly `{ star_rating, feedback }` and hidden comments are absent.
  - PATCH /api/event-feedback/:id with body `{ "hidden": true | false }` returns `{ "data": { "id", "hidden", "changed" } }` with status 200. Errors use the standard envelope: VALIDATION_ERROR 400, NOT_FOUND_IN_TENANT 404, FORBIDDEN_ROLE or FORBIDDEN_SCOPE 403.
  - The server shuffles the order of comments on every fetch, so refetching after a hide would reorder the list. This is why the DIP updates the local list in place.
- NOT verified: the theme colour names available in src/theme/colors.ts (confirm `textMuted`, `textSecondary`, `danger` and a border or surface colour exist before using them); how existing scripts in scripts/ mock `apiFetch` (follow scripts/test-fp240-mobile.ts or another existing one).

### Implementation Plan
1. Bootstrap: save this DIP verbatim to documentation/dips/DIP-FP-333-mobile.md FIRST. Create the branch off current dev.
2. New pure file `src/features/dashboard/feedbackModeration.ts` (no React, no imports of the app, testable with tsx):
   - `isAdminTierRole(role: unknown): boolean` true only for the four Admin-tier role strings above.
   - `canModerateEntry(role, entry): boolean` true only if `isAdminTierRole(role)` AND the entry has a string `id` (an older server sends none).
   - `setEntryHidden(stats, feedbackId, hidden)` returns a NEW stats object with only that entry's `hidden` changed; the order and every number stay the same; unknown id returns the input unchanged. It must not mutate its input.
3. `types.ts`: `DashboardFeedbackEntry` gains optional `id?: string` and `hidden?: boolean`. Update its comment: still no author; id and hidden are present only for Admin tier.
4. `dashboard.service.ts`: `getDashboardStats(eventId, options?: { includeHidden?: boolean })`. Append `&include_hidden=true` only when `includeHidden === true`; otherwise the URL is exactly what it is today. Add `setFeedbackHidden(feedbackId, hidden)` that does `apiFetch<{ id: string; hidden: boolean; changed: boolean }>(`/api/event-feedback/${feedbackId}`, { method: "PATCH", body: JSON.stringify({ hidden }) })`.
5. Board screen (`dashboard/index.tsx`):
   - Read the role with `useSession()` and compute `canModerate = isAdminTierRole(role)` once.
   - Pass `{ includeHidden: canModerate }` at all three `getDashboardStats` call sites.
   - In `StatsCards`, for each entry where `canModerateEntry(role, entry)`:
     - Show a small text button: "Hide" for a visible comment, "Unhide" for a hidden one. Minimum touch height 44, `accessibilityRole="button"`, `accessibilityLabel` "Hide this comment" or "Unhide this comment".
     - A hidden comment is dimmed (reduced opacity) AND has a visible "Hidden" text label, so it is not colour alone.
     - While that one request is in flight, disable that entry's button (track the busy id in screen state).
     - On success, update the screen's `stats` with `setEntryHidden`, with no refetch, so the list does not reorder. The rating numbers stay as they are.
     - On any failure, show one short friendly line under the comments, for example "Could not update that comment. Please try again.", and leave the list unchanged. NEVER show `err.message` or any raw error. For `NOT_FOUND_IN_TENANT`, say "That comment no longer exists." and leave the list as it is.
   - Entries without controls (Leaders, members, older server) render exactly as today. Use `entry.id ?? index` for the React key.
   - Colours only from the theme (useThemeColors); check light and dark.
   - Update the header comment about "no role/visibility branching".
6. Test script `scripts/test-fp333-mobile.ts` (standalone tsx; follow an existing script's way of mocking `apiFetch`):
   - `isAdminTierRole`: true for ADMIN, SR_COORDINATOR, COORDINATOR, COMMUNITY_SERVANT; false for LEADER, PASTORAL_LEADER, MEMBER, undefined, null, "".
   - `canModerateEntry`: Admin tier with id true; Admin tier without id false; Leader or Member with id false.
   - `setEntryHidden`: flips only the matching entry; keeps order and every number; does not mutate the input; unknown id returns the same data.
   - Service: `getDashboardStats("e1")` requests exactly `/api/reports/dashboard/stats?event_id=e1`; with `{ includeHidden: true }` it requests `...&include_hidden=true`; `setFeedbackHidden("f1", true)` calls `/api/event-feedback/f1` with method PATCH and body `{"hidden":true}`, and returns the parsed data.
   - Old-server tolerance: entries without id produce no moderation controls.
7. Run `npx tsc --noEmit`, lint if the repo has it, the new script, and every existing script in scripts/ that does not need a device. Report the counts.
8. Do not change app.json, eas.json, package.json or any native config. Do not bump any dependency.

### Files to Create/Modify
Create:
- src/features/dashboard/feedbackModeration.ts
- scripts/test-fp333-mobile.ts
- documentation/dips/DIP-FP-333-mobile.md
Modify:
- src/features/dashboard/types.ts
- src/features/dashboard/services/dashboard.service.ts
- app/(app)/(tabs)/dashboard/index.tsx
Must stay untouched (show `git diff origin/dev HEAD -- <file>` with zero output): src/lib/api.ts, app.json, eas.json, package.json, package-lock.json, every other file under app/ and src/.

### Migration Files
None (the web repo already has its migration). Do not touch the web repo or any database.

### Branch Name
feature/FP-333-hide-feedback-mobile

### Commit Message
FP-333: Admin can hide and unhide feedback comments on the Board (mobile)

### Pull Request Description
Plain GitHub markdown. Map behaviour to each acceptance criterion:
- AC1 Admin tier sees Hide/Unhide; Leaders and members see no new control and no hidden comment.
- AC2 A hidden comment is dimmed with a "Hidden" label, only for Admin tier; ratings and numbers stay the same.
- AC3 No author is ever shown or added.
- AC4 Works with an older server (no controls when entries have no id).
- AC5 Failures show a friendly line, never a raw error.
List deviations from this DIP with reasons. State exactly what was NOT tested (a real device, iOS and Android, dark mode, a real server). Manual steps for Joseph (after the OTA update is on every test phone):
1. As an Admin: Board tab, an event with at least one comment. Each comment has a Hide button. Tap Hide: the comment greys out with "Hidden" and the button says Unhide; the order does not change; the rating numbers do not change.
2. Log in as a Leader or Member on another phone (or sign out and in): the hidden comment is gone; no buttons.
3. Back as Admin: tap Unhide; the comment is normal again; the Leader or Member sees it again.
4. Turn on airplane mode, tap Hide: a short friendly message, no raw text, the list unchanged.
5. Light and dark mode: text readable, the Hidden label visible.
Also give Joseph the OTA commands (JavaScript only): `deploy-ios.bat "FP-333 hide feedback"` and `deploy-android.bat "FP-333 hide feedback"` from the mobile folder on dev, then compare the printed update ID with the `Update:` line on the login screen, and force-quit and reopen twice on EVERY test phone.

### Jira Linkage
- PDEEpicID: not checked by Atlas; use the epic shown on FP-333.
- PDEStoryID: FP-333

### Stop Point
Save this DIP verbatim to documentation/dips/DIP-FP-333-mobile.md as your FIRST action, before any code, and do not append executor notes or anything else to that file afterwards. Executor observations (deviations, omissions, assumptions) go only in the PR description. Branch off current dev; open the PR with `gh pr create --base dev`; quote the base in your report. Do NOT stack on any other branch. Do not merge and do not deploy: Joseph merges, then deploys the OTA update by hand. The shared folder rule applies: Joseph will not run git or deploy scripts in the mobile folder until you report.
Include full git diffs for every file in your completion report (nothing elided), and for the files that must stay untouched show `git diff origin/dev HEAD -- <file>` with zero output.
