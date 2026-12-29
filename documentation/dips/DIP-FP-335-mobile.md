### DIP — FP-335 (Mobile): Feedback switch on the event screens, hide feedback fields when off, Board no longer crashes

### Not covered — deliberately excluded
- **Any web change.** The web half is merged and deployed (web PRs 309 and 310). This DIP only reads what the server already sends.
- **The community switch on the phone.** It stays on the web Admin > Community page. The phone only reads it.
- **Deleting or changing stored feedback.** Nothing is deleted.
- **Series events.** The phone has no series screens.
- **FP-336** (My Attendance page) and every other ticket.
- **Any change to who may create or edit an event on the phone.** Unchanged.

### Story Summary
FP-335 lets an Admin switch feedback off for the whole community, and lets the owner of an event (or an Admin) switch it off for one event. The web side is done. This mobile half does three things: (1) the create and edit event screens get an "Ask for feedback after this event" switch, shown only when the community switch is ON, the event is not an Announcement, and (on edit) the caller is the owner or Admin tier; (2) the Check-In card hides the star rating and comment box when the server says feedback is off for that event; (3) the Board stops assuming a rating card always exists, because the server now leaves the rating out for events with feedback off (the current Board code would crash on that). Existing feedback is never deleted.

### Repo Target
**Mobile (Expo)**, repo `owgc-tech/flockpulse-mobile`. JavaScript only, so it ships over the air (no native build). It depends on web PRs 309 and 310 being deployed (they are, on `preview.flockpulse.ca`; production gets them in a later web release). **The phone must tolerate an older server**: a missing value means "feedback on" for the Check-In card, and "do not show the switch" on the create and edit screens.

### Grounding Check
Everything below was READ on mobile `origin/dev` (de7d586) and web `origin/dev` (after PR 310) on 2026-12-29. **Re-verify each point first. If any is wrong, stop and report before coding.**

1. **What the server now sends (web, merged).**
   - `GET /api/self-reports/pending` rows have `feedback_enabled: boolean`, the EFFECTIVE value (community on and event on). Announcement rows carry `false`.
   - `POST /api/self-reports` with a rating or comment for an event with feedback off returns `VALIDATION_ERROR` with the message `Feedback is turned off for this event.` A Yes report with no rating and no comment still works.
   - `GET /api/events/:id` includes `feedback_enabled` (the event's own switch).
   - `GET /api/tenant/settings` now includes `feedback_enabled` for EVERY role (PR 310; before it only Admin tier got it).
   - `GET /api/reports/dashboard/stats` OMITS the whole `rating` key for a normal event with feedback off (attendance and rsvp are still there). Announcement events still return only `announcement`.
   - `POST /api/events` and `PATCH /api/events/:id` accept `feedbackEnabled` (strict boolean, else `VALIDATION_ERROR`). Only the event owner or Admin tier may send it (else `FORBIDDEN_SCOPE`, 403). On create the creator is the owner.
2. **Board crash (the reason for part 3).** `app/(app)/(tabs)/dashboard/index.tsx`: after the `if (stats.announcement)` early return, the code does `const rating = stats.rating!;` (about line 310) and then uses `rating.rounded` (line ~320), `rating.breakdown` (~330), and the whole Rating & Feedback card (`<View style={[styles.card, { borderColor: ratingColor + "44" }]}>` starting about line 383, through about line 455, using `rating.average`, `rating.rating_count`, `rating.feedback`). With the rating missing, this throws. `DashboardStats.rating` is already optional in `src/features/dashboard/types.ts`. All hooks in this component are called before the early return (lines ~255 to 259), so no hook is added or removed by this change.
3. **Check-In card.** `app/(app)/(tabs)/self-report/index.tsx`: the card component (about lines 176 to 340) has state `starRating` and `feedback`, shows the rating stars and the "Feedback (optional)" box inside `{attended === true ? ( ... )}` (about lines 280 to 310), and on Yes submits `{ feedback: feedback.trim() || undefined, starRating: starRating ?? undefined }`. `PendingSelfReportRow` is in `src/features/self-reports/types.ts` and has no `feedback_enabled` yet. Errors are caught as `ApiError` with `err.code` (the FP-334 branch checks `err.code === "SELF_REPORT_ALREADY_SUBMITTED"`).
4. **Create screen.** `app/(app)/events/create.tsx`: `guestsAllowed` state (line ~365), `isAnnouncement` derived from `eventTypes.find(...)?.system_key === "ANNOUNCEMENT"` (line ~430), two `createEvent({...})` calls (Announcement one, and normal one that passes `guestsAllowed`), the Guests Allowed `Switch` inside the `{!isAnnouncement && (...)}` block (about lines 790 to 820) using the `styles.switchRow`, `styles.switchLabel`, `themed.switchCaption` styles. The screen loads `listEventTypes()` and `listTasks()` in `useEffect`s with non-fatal `.catch`.
5. **Edit screen.** `app/(app)/events/[id]/edit.tsx`: `initialEvent = JSON.parse(params.event ?? "{}") as EventDetail` (line ~376). The detail screen passes `JSON.stringify(event)` (`events/[id].tsx` line ~543) and shows the edit button only when `canEdit` (owner or Admin tier, line ~534). `updateEvent(params.id, {...})` sends every field (full-form submission), with `guestsAllowed` last. The Guests Allowed `Switch` is at about lines 848 to 868, gated on `!isAnnouncement`.
6. **Types.** `src/features/events/types.ts`: `CreateEventInput` (line ~203, ends with `guestsAllowed?`), `UpdateEventInput` (line ~274, all fields required), `EventDetail` (line ~130, no `feedback_enabled`). `src/features/tenant/services/tenant.service.ts`: `TenantSettings` has `name, logo_url, tagline, rsvp_closure_days_default, rsvp_nudge_days_1/2/3`, and `fetchTenantSettings()` calls `GET /api/tenant/settings`.
7. **Leader confirm screen** shows no feedback or rating by design (FP-257), so it is untouched.
8. **NOT VERIFIED (verify first, report in the PR description):**
   a. That the `event` object passed to the edit screen really carries `feedback_enabled` from the fresh `GET /api/events/:id` response (the detail screen merges a list object with the fresh detail; confirm the fresh field survives the merge).
   b. How `ApiError` exposes `message` and `code`, and that the server's message for the feedback-off refusal arrives as `err.message`.
   c. Where else `fetchTenantSettings()` is called, so the new optional field changes nothing there.
9. **Invariant rules.** No conflict. No member data is added. Feedback stays anonymous (FP-257). Tenant comes from the token, never from the phone.

### Implementation Plan
**A. Pure helpers (testable)** in a new file `src/features/events/feedbackSwitch.ts` (no React, no imports from the app except types):
- `FEEDBACK_OFF_MESSAGE = "Feedback is turned off for this event."`
- `showFeedbackSwitch({ communityFeedbackEnabled, isAnnouncement })` returns true only when `communityFeedbackEnabled === true` (explicitly true; undefined or null means hide) and not an Announcement.
- `feedbackFieldForCreate({ show, value })` returns `{ feedbackEnabled: false }` only when `show` and `value === false`; otherwise `{}`.
- `feedbackFieldForEdit({ show, value, initial })` returns `{ feedbackEnabled: value }` only when `show` and `value !== initial`; otherwise `{}`. `initial` is `event.feedback_enabled ?? true`.
- `isFeedbackAsked(row)` returns `row.feedback_enabled !== false` (missing counts as on).
- `isFeedbackOffRefusal(err)` returns true when `err` is an `ApiError` with `code === "VALIDATION_ERROR"` and the message includes `Feedback is turned off`.
- `hasRatingCard(stats)` returns `stats.rating != null`.

**B. Types.**
- `TenantSettings`: add `feedback_enabled?: boolean` (optional: older server).
- `PendingSelfReportRow`: add `feedback_enabled?: boolean` (optional: older server).
- `EventDetail`: add `feedback_enabled?: boolean`.
- `CreateEventInput` and `UpdateEventInput`: add `feedbackEnabled?: boolean` (optional on both; for update it is sent only when changed).

**C. Create screen.** On mount, call `fetchTenantSettings()`; store `communityFeedbackEnabled` as `s.feedback_enabled === true`; on any failure keep it false (switch hidden, nothing sent). State `feedbackEnabled` defaults to true. Show a `Switch` labelled "Ask for feedback after this event" with the caption "(members can rate and comment after it)" when `showFeedbackSwitch(...)`. Place it next to the Guests Allowed switch, same styles and a `testID="create-event-feedback"`. On the normal (non-Announcement) `createEvent` call, spread `feedbackFieldForCreate(...)`. Do NOT send it for Announcements.

**D. Edit screen.** Same community fetch. State `feedbackEnabled` starts at `initialEvent.feedback_enabled ?? true`. Same switch (`testID="edit-event-feedback"`), shown by `showFeedbackSwitch(...)`. Spread `feedbackFieldForEdit({ show, value, initial })` into the `updateEvent` input, so saving other fields never touches the switch. The edit screen is only reachable by the owner or Admin tier, which matches the server rule; do not add a second permission check.

**E. Check-In card.** Compute `const asksFeedback = isFeedbackAsked(item) && !feedbackOffByServer;` with a new `useState` `feedbackOffByServer`. When Yes is selected and `asksFeedback` is false, render nothing for the rating and comment (no "Rating" label, no stars, no box). On submit with Yes, send `{ feedback, starRating }` only when `asksFeedback`; otherwise send neither. In the catch block, before the existing branches: if `isFeedbackOffRefusal(err)`, set `feedbackOffByServer` true, clear `starRating` and `feedback`, set the card's error to "Feedback was turned off for this event. Tap Submit again to send your attendance." and return (do not close the card). The existing `SELF_REPORT_ALREADY_SUBMITTED` handling stays as is.

**F. Board.** Change `const rating = stats.rating!;` to `const rating = stats.rating;` (possibly undefined). Compute `ratingColor`, `breakdownByStar` and `ratingMax` only when `rating` exists, and render the whole "Rating & Feedback" card only when `hasRatingCard(stats)`. The attendance and RSVP cards stay unchanged. Do not add or remove any hook (all hooks are above the early return; verify). The moderation row logic stays untouched inside the card.

**G. Tests.** New `scripts/test-fp335-mobile.ts` in the same style as `scripts/test-fp334-mobile.ts` (stubbed `apiFetch`, no screen rendering). Cover at least: every helper above (including missing, null, true and false inputs; community undefined hides the switch; Announcement hides it; create sends only when false; edit sends only when changed; the refusal matcher with the real message, a different `VALIDATION_ERROR`, and a non-`ApiError`); `fetchTenantSettings` returns the optional field untouched; `createEvent` and `updateEvent` forward `feedbackEnabled` in the body and omit it when not given; `hasRatingCard` with and without `rating`. Re-run `test-fp333-mobile.ts` and `test-fp334-mobile.ts` and report results. Run `npx tsc --noEmit`. State plainly that the screens were not rendered or tested on a device.

### Files to Create/Modify
Create:
- `src/features/events/feedbackSwitch.ts`
- `scripts/test-fp335-mobile.ts` (the scripts folder may be gitignored: force-add)
- `documentation/dips/DIP-FP-335-mobile.md` (verbatim DIP, saved FIRST)

Modify:
- `src/features/events/types.ts`
- `src/features/tenant/services/tenant.service.ts`
- `src/features/self-reports/types.ts`
- `app/(app)/events/create.tsx`
- `app/(app)/events/[id]/edit.tsx`
- `app/(app)/(tabs)/self-report/index.tsx`
- `app/(app)/(tabs)/dashboard/index.tsx`

Must stay untouched (show `git diff dev [branch] -- [file]` with zero output): `package.json`, `package-lock.json`, `app.json`, `tsconfig.json`, `src/lib/api.ts`, `app/(app)/(tabs)/confirmations/index.tsx`, `src/features/dashboard/feedbackModeration.ts`, and every file not listed above. If Expo changed `tsconfig.json` locally, restore it before committing.

### Migration Files (if applicable)
None. (The database part shipped with the web half.)

### Branch Name
feature/FP-335-feedback-switch-mobile

### Commit Message
FP-335: feedback switch on event screens, hide feedback fields when off, Board tolerates a missing rating (mobile)

### Pull Request Description
Plain GitHub markdown, no widgets. Map behavior to each point:
1. **Create and edit:** the switch shows only when the community switch is ON, the event is not an Announcement, and the server returned the setting; it is not shown on an older server. Create sends the value only when OFF; edit sends it only when changed.
2. **Check-In:** with feedback off for an event, Yes shows no rating and no comment, and the report still submits. A card left open while an Admin turns feedback off shows the explanation after the refusal and then submits without feedback.
3. **Board:** an event with feedback off shows the Attendance and RSVP cards and no Rating & Feedback card, with no crash. An event with feedback on is unchanged.
4. **Older server:** missing values behave as described in the Repo Target section.

State exactly what was NOT tested (device, iOS and Android, dark mode, the real server, keyboard behavior). List every deviation from this DIP with the reason, and answer NOT VERIFIED items 8a to 8c. Include the manual steps for Joseph:
- Deploy: from the mobile folder on `dev`: `deploy-ios.bat "FP-335 feedback switch"` and `deploy-android.bat "FP-335 feedback switch"`, then force-quit and reopen the app twice on every phone (the login-screen update ID line no longer exists; confirm the update by seeing the feature).
- Test with the web preview as the server: (1) community ON: create an event on the phone, the switch shows, turn it OFF, save; (2) the event's Board shows no Rating card; (3) as a member, the Check-In card for it shows no rating or comment; (4) turn the community OFF on the web: the switch disappears on the phone's create and edit screens; (5) turn it back ON.

### Jira Linkage
- PDEEpicID: none set on FP-335. Suggested FP-18 (EPIC-5 Self-Report). Joseph to confirm.
- PDEStoryID: FP-335

### Stop Point
Save this DIP verbatim to documentation/dips/DIP-FP-335-mobile.md and do not append executor notes, observations, or any other content to that file after the initial save. Executor observations belong exclusively in the PR description. Branch off current dev and open the PR with gh pr create --base dev; quote the base in your report and do NOT stack it on any other branch. This is JavaScript only: do not run any deploy script, do not apply anything to a database, and do not merge: Joseph tests and merges manually. Do not run git commands or deploy scripts in this folder beyond what this task needs, and tell Joseph to wait for your report.

Include full diffs for every file in your completion report per Section 5, rule 13, not a summary.
