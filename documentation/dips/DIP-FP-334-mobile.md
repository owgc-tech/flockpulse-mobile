### DIP — FP-334 (Mobile): Leader or Admin records attendance for a member; clear "already recorded" message

### Not covered — deliberately excluded
- **The web half.** Already merged (web PR #307, merge commit 3d7553f) and deployed to the `dev` preview. Do not touch the web repo.
- **A screen where a member sees their own attendance result** ("recorded by your Leader"). No such screen exists in the app today, and there is no web endpoint that returns it. The only member-facing message in this DIP is the refusal text. This is a separate story, to be filed by Atlas.
- **Badges.** The Confirm tab badge stays "to confirm" only. The new list gets no badge and no OS app icon badge count.
- **Reminders.** No change (see Grounding Check, item 7).
- **Search, filter or "record all" for the new list.** v1 is a plain list grouped by event.
- **Admin override** and the audit-payload follow-up (leader_note in old audit entries): separate tickets.
- No migration, no change to `package.json` or lock files, no Expo SDK package bumps.

### Story Summary
Some members cannot report for themselves (no phone, no data, they need help). The web API now lets a Leader (for assigned members) or an Admin-tier user (for anyone) record official attendance for them. This DIP adds the phone side: (1) on the Confirm tab, a second view called "Not reported" that lists the members who can still be recorded, with Attended / Did Not Attend and a required reason for Did Not Attend; (2) on the member's Check-In card, a visible message when the attendance was already recorded, instead of the card silently vanishing. The message is exactly: "Attendance for this event has already been recorded." It is the same text the server sends in both directions.

### Repo Target
**Mobile (Expo)**, repo `owgc-tech/flockpulse-mobile`. Depends on web PR #307 (merged, deployed to `preview.flockpulse.ca`). The phone must tolerate an older server: if `GET /api/attendance/on-behalf/pending` fails (for example 404 because production has not been released yet), the "Not reported" view shows a normal "Try Again" error state and the rest of the app is unaffected. Note for Joseph, not for Claude Code: the app calls PRODUCTION, so for a real device test the migration `20261229000097` must be applied on `fpdb-prod` and the web release (`dev` to `main`) must be done first.

### Grounding Check
Everything below was READ in `origin/dev` of the mobile repo (47a694f) and in web `origin/dev` (3d7553f) on 2026-12-29. **Re-verify each point first. If any is wrong, stop and report before coding.**

1. **Who sees the Confirm tab.** `app/(app)/(tabs)/_layout.tsx`: `showConfirmations = role !== undefined && role !== "MEMBER"`, and the screen `confirmations/index.tsx` has `href: showConfirmations ? undefined : null`. So LEADER, PASTORAL_LEADER and the four Admin-tier roles see it. The web routes use `requireRole('LEADER')`, which is rank based, so the same roles pass. No new role check is needed on the phone; the server decides who is listed.
2. **Confirm screen structure.** `app/(app)/(tabs)/confirmations/index.tsx` (280 lines): `ConfirmationsScreen` with `load()`, a `FlatList`, `ConfirmationItem`, `getThemedStyles(colors)` merged over a static `StyleSheet`, `useThemeColors`, `SwipeableTabScreen` wrapper, `syncConfirmationBadge` calls. The existing "to confirm" behavior must stay exactly as it is.
3. **Self-report card today.** `app/(app)/(tabs)/self-report/index.tsx` (499 lines), `SelfReportItem` `handleSubmit` catch block (near line 213): on `ApiError` with `code === "SELF_REPORT_ALREADY_SUBMITTED"` it calls `onSubmitted()` and returns, so the card disappears and the member sees NOTHING. That is the behavior to change.
4. **Server contract (web PR #307, read in `app/api/attendance/on-behalf/route.ts`, `.../pending/route.ts` and `attendance-on-behalf.types.ts`).**
   - `GET /api/attendance/on-behalf/pending` returns `{ data: PendingOnBehalfRow[] }` where a row is `{ event_id, event_name, event_start_datetime, event_end_datetime, event_location_name: string | null, member_id, member_first_name, member_last_name }`. Already ordered by event end (newest first), then last name, first name. Already excludes the caller, members not assigned to a Leader caller, removed members, and members with a report or attendance row. Rows exist only while the event is COMPLETED.
   - `POST /api/attendance/on-behalf` body `{ event_id, member_id, attendance_status: "ATTENDED" | "DID_NOT_ATTEND", reason? }`. Success `{ data: { attendance_id, version, confirmed_at } }` with status 200 (a JSON envelope, so `apiFetch` works). `reason` is REQUIRED (non-blank after trimming) for DID_NOT_ATTEND, optional for ATTENDED, at most 1000 characters.
   - Error codes the route can return: `VALIDATION_ERROR` 400, `NOT_FOUND` 404, `FORBIDDEN_SCOPE` 403, `ATTENDANCE_NOT_OPEN` 422, `SELF_REPORT_NOT_OPEN` 422, `CONFIRMATION_NOT_ALLOWED` 422. `CONFIRMATION_NOT_ALLOWED` carries the exact message "Attendance for this event has already been recorded."
   - Member self-report (`POST /api/self-reports`), when attendance already exists, returns code `SELF_REPORT_ALREADY_SUBMITTED` with the same exact message (web `self-report.service.ts` and `self-report.repository.ts`, `mapAttendanceRecordedError`).
5. **`src/lib/api.ts`**: `apiFetch` always parses `{ data }` / `{ error: { code, message } }` and throws `ApiError` (`code`, `status`, `message`). It has a 15 second timeout that throws `ApiError("TIMEOUT", ...)` with a user-friendly message.
6. **Badge.** `src/features/notifications/services/selfReportBadge.service.ts`: `syncSelfReportBadge()` counts `listPendingSelfReports()`; it runs on mount and on every foreground transition (`_layout.tsx`) and after a submit or pull-to-refresh. The server list now drops recorded events (web PR #307), so the member's badge corrects itself on the next foreground. Not instant. No change needed.
7. **Local reminders.** `src/features/notifications/services/selfReportReminders.service.ts`: schedules ONE DATE notification per event at `end_datetime`, only for SCHEDULED/ACTIVE events. Recording is only possible after the event ends (COMPLETED), so a reminder can never be pending for an event that has been recorded. After it fires there is nothing local to cancel. **Not verified:** what tapping that reminder does later, when the event is no longer in the member's pending list. Do NOT change it; just report what you find in the PR description.
8. **Pattern references.** Pure-helper plus mocked-`apiFetch` script pattern: `src/features/dashboard/feedbackModeration.ts` and `scripts/test-fp333-mobile.ts` (stubs `"@/src/lib/api"` through `Module._load`; the stub provides only `apiFetch`). Therefore new pure helpers must NOT import `ApiError`; detect errors by duck typing (`typeof err === "object" && err !== null && "code" in err`). The `scripts/` folder is tracked in this repo (not gitignored). No test for `documentation/dips/DIP-FP-334-mobile.md` exists yet, and no `src/features/attendance-on-behalf/` folder exists.
9. **Invariant rules.** No conflict. Tenant and actor come from the token (the phone sends only ids). RSVP is not involved. Formation credit stays server-side. This story rests on the recorded Jira decision FP-334 comments 10850, 10854 and 10855 (the supersession of Invariant rule 1).

### Implementation Plan
1. **Types.** `src/features/attendance-on-behalf/types.ts`: `OnBehalfStatus = "ATTENDED" | "DID_NOT_ATTEND"`, `PendingOnBehalfRow` and `OnBehalfResult` exactly as in Grounding Check item 4. Declare no other fields.
2. **Service.** `src/features/attendance-on-behalf/services/attendanceOnBehalf.service.ts`:
   - `listPendingOnBehalf(): Promise<PendingOnBehalfRow[]>` calls `apiFetch("/api/attendance/on-behalf/pending")`.
   - `recordAttendanceOnBehalf(args: { eventId, memberId, status, reason? }): Promise<OnBehalfResult>` calls `POST /api/attendance/on-behalf` with `buildOnBehalfBody(...)`.
3. **Pure helpers (testable, no React, no `ApiError` import).** `src/features/attendance-on-behalf/onBehalf.ts`:
   - `ALREADY_RECORDED_MESSAGE = "Attendance for this event has already been recorded."`, `REASON_MAX_LENGTH = 1000`.
   - `validateOnBehalfInput(status, reason): string | null`. DID_NOT_ATTEND with a blank reason gives "Please give a reason."; a reason longer than 1000 characters gives "The reason is too long."; otherwise `null`.
   - `buildOnBehalfBody({ eventId, memberId, status, reason })`: keys `event_id`, `member_id`, `attendance_status`; includes `reason` (trimmed) only for DID_NOT_ATTEND; never sends `reason` for ATTENDED.
   - `isClosedErrorCode(code)`: true for `CONFIRMATION_NOT_ALLOWED`, `ATTENDANCE_NOT_OPEN`, `SELF_REPORT_NOT_OPEN`, `FORBIDDEN_SCOPE`, `NOT_FOUND` (retrying cannot help; the row should be dismissed).
   - `onBehalfErrorMessage(err): string`: for an error object with a string `code` in the known set above, or `TIMEOUT`, return its `message` when it is a non-empty string; for anything else return "Could not save. Please try again." Never show a raw error.
   - `selfReportClosedMessage(err): string`: the error's `message` when it is a non-empty string, otherwise `ALREADY_RECORDED_MESSAGE`.
   - `groupByEvent(rows): { event_id, event_name, event_start_datetime, event_end_datetime, event_location_name, data: PendingOnBehalfRow[] }[]` preserving the server order of both events and members (do not re-sort).
   - `rowKey(row) = `${row.event_id}:${row.member_id}``.
4. **New list component.** `src/features/attendance-on-behalf/OnBehalfList.tsx` (own file, so `confirmations/index.tsx` stays small):
   - Fetches `listPendingOnBehalf()` when it first mounts, supports pull-to-refresh, has a loading state, an error state with a "Try Again" button (testID `on-behalf-retry`), and an empty state: "No members are waiting to be recorded."
   - Uses `SectionList` grouped with `groupByEvent`. Section header: event name, date range (same `formatEventRange` logic as the Confirm screen, copied locally), and location when not null.
   - One card per member: full name; two toggle buttons "Attended" and "Did Not Attend" (selection only, no network call); choosing "Did Not Attend" reveals a multiline `TextInput` (placeholder "Reason (required)", `maxLength={REASON_MAX_LENGTH}`); a "Save" button, disabled until a choice is made and while saving, with a spinner.
   - On Save: `validateOnBehalfInput`; if it returns a message, show it on the card and do not call the server. Otherwise call `recordAttendanceOnBehalf`. On success remove the row from local state (no refetch).
   - On error: show `onBehalfErrorMessage(err)` on the card. If the error has a code where `isClosedErrorCode` is true, hide the choice buttons and Save and show a single "Dismiss" button that removes the row. For other errors keep the controls so the Leader can retry.
   - A one-line explainer above the list: "For members who could not report for themselves."
   - Theming only through `useThemeColors()` tokens already in `src/theme/colors.ts` (`background`, `cardBackground`, `text`, `textSecondary`, `border`, `accent`, `success`, `danger`, `backgroundSecondary`). Do not add or change theme tokens. Must look right in light and dark mode.
   - Accessibility: every button has `accessibilityRole="button"` and a label that includes the member name (for example "Record Jane Doe as attended"); the toggle buttons set `accessibilityState={{ selected }}`; testIDs `on-behalf-item-${rowKey}`, `on-behalf-attended-${rowKey}`, `on-behalf-absent-${rowKey}`, `on-behalf-save-${rowKey}`, `on-behalf-dismiss-${rowKey}`.
5. **Confirm screen.** `app/(app)/(tabs)/confirmations/index.tsx`: add a two-option switch at the top of the screen, "To confirm" (default) and "Not reported", with `accessibilityRole="tab"`/`accessibilityState={{ selected }}` and testIDs `confirm-view-to-confirm` and `confirm-view-not-reported`. "To confirm" renders exactly what exists today. "Not reported" renders `<OnBehalfList />`. Keep the "To confirm" screen's data, badge sync and pull-to-refresh behavior unchanged. Mount `OnBehalfList` only when its option is first selected, and keep it mounted afterwards so switching back and forth does not refetch.
6. **Member's Check-In card.** `app/(app)/(tabs)/self-report/index.tsx`, `SelfReportItem`: in the catch block, replace the silent soft-success for `SELF_REPORT_ALREADY_SUBMITTED` with a closed state: store `closedMessage = selfReportClosedMessage(err)`; when set, hide the Yes/No choices, rating, feedback, reason and Submit, show the message in the card (theme `meta`/`text` color, not red) and one "OK" button (testID `self-report-closed-ok-${item.event_id}`, label "OK") that calls `onSubmitted()` (this already removes the card and resyncs the badge). All other errors keep the existing behavior. Do not change the Announcement card.
7. **Tests.** `scripts/test-fp334-mobile.ts`, same pattern as `test-fp333-mobile.ts`. Cover at least: the GET path; the POST path, method and exact body for Attended (no `reason` key) and for Did Not Attend (reason trimmed); validation (blank, whitespace only, 1000 ok, 1001 refused; Attended with no reason ok); `isClosedErrorCode` for all five closed codes and for `VALIDATION_ERROR`/`TIMEOUT`/unknown (false); `onBehalfErrorMessage` (known code passes the server message through; unknown object, plain string and `null` give the generic text, never a raw error); `selfReportClosedMessage` (server message, empty message, missing message); `groupByEvent` (server order kept, two events, same member in two events gives two rows with different `rowKey`s). Run `npx tsc --noEmit` and the new script; also re-run `scripts/test-fp333-mobile.ts`. Say plainly what could NOT be tested (device, dark mode, Android, real server).

### Files to Create/Modify
Create:
- `src/features/attendance-on-behalf/types.ts`
- `src/features/attendance-on-behalf/onBehalf.ts`
- `src/features/attendance-on-behalf/services/attendanceOnBehalf.service.ts`
- `src/features/attendance-on-behalf/OnBehalfList.tsx`
- `scripts/test-fp334-mobile.ts` (tracked; force-add if needed)
- `documentation/dips/DIP-FP-334-mobile.md` (the verbatim DIP, saved FIRST)

Modify:
- `app/(app)/(tabs)/confirmations/index.tsx`
- `app/(app)/(tabs)/self-report/index.tsx`

Must stay untouched (show `git diff dev [branch] -- [file]` with zero output): `app/(app)/(tabs)/_layout.tsx`, `src/lib/api.ts`, `src/theme/colors.ts`, `src/features/notifications/**`, `src/features/confirmations/**`, `src/features/self-reports/**`, `package.json`, `package-lock.json`, `tsconfig.json`, `app.json`/`app.config.*`.

### Migration Files (if applicable)
None. (The web migration `20261229000097_leader_on_behalf_attendance.sql` is already merged in the web repo and is not part of this PR.)

### Branch Name
feature/FP-334-leader-records-attendance-mobile

### Commit Message
FP-334: Leader records attendance for a member; clear message when already recorded (mobile)

### Pull Request Description
Plain GitHub markdown, no widgets. Map behavior to these acceptance criteria:
1. **AC1 Leader or Admin can record.** Confirm tab, "Not reported": members grouped by event; Attended saves with no reason; Did Not Attend requires a reason; the row disappears on success.
2. **AC2 Only who can still be recorded is listed.** The list is the server list as-is (no client filtering of scope).
3. **AC3 Same message both ways.** Member Check-In card shows "Attendance for this event has already been recorded." with an OK button; the Leader card shows the same server message with a Dismiss button.
4. **AC4 Records leave the phones.** Rows disappear on success or Dismiss; on the next foreground the member badge and the lists come from the server, which already drops recorded and locked events.
5. **AC5 Tolerates an older server.** A failed pending call shows Try Again, nothing else breaks.

State exactly what was NOT tested (device, dark mode, Android, real server, concurrency). List deviations from this DIP with reasons. Report what tapping a self-report reminder does after an event is recorded or locked (Grounding Check item 7; not changed).

Manual device steps for Joseph (needs the web release on production first; use one Admin or Leader account and one Member account on two phones or one after the other):
1. Admin or Leader: Confirm tab, switch to "Not reported". You should see members of ended events, grouped by event.
2. Pick a member, tap Attended, Save. The row disappears. On the web, the member's attendance should show as attended.
3. Pick another member, tap Did Not Attend, Save with no reason: you should see "Please give a reason." Add a reason, Save: the row disappears.
4. Member account: open Check-In and leave a card open BEFORE step 5. Then (Leader) record that same member. Back on the member phone submit Yes or No: the card should show "Attendance for this event has already been recorded." and an OK button; OK removes the card.
5. Reverse: the member self-reports first, then the Leader (with the list opened earlier, no refresh) taps Save for that member. The Leader card should show the same message and a Dismiss button.
6. Check light and dark mode, and that no raw error text ever appears.

### Jira Linkage
- PDEEpicID: not found on FP-334 (no parent set). Suggested: FP-18 (EPIC-5 Self-Report). Joseph to confirm.
- PDEStoryID: FP-334

### Stop Point
Save this DIP verbatim to documentation/dips/DIP-FP-334-mobile.md and do not append executor notes, observations, or any other content to that file after the initial save. Executor observations belong exclusively in the PR description. Branch off current dev and open the PR with gh pr create --base dev; quote the base in your report and do NOT stack it on any other branch. This DIP touches the mobile repo only: do not touch the web repo, do not apply any migration anywhere, and do not merge: Joseph tests and merges manually. Do not run deploy scripts or git commands that change other branches in this folder; Joseph will wait for your report.

Include full diffs for every file in your completion report per Section 5, rule 13, not a summary.
