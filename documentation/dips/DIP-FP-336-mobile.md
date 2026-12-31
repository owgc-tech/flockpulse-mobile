# DIP — FP-336 (Mobile): "Check-In | My Attendance" switcher on the Check-In tab

THIS IS A NEW DIP. It is the first and only version of this DIP.

### Not covered — deliberately excluded
- Any server change (the web route `GET /api/attendance/mine` is merged into `batch/fp-2027-01`, web PR #316).
- Tapping a row to open the event (read-only list for now).
- Any change to how Check-In itself works, its badge, reminders or the Confirm tab.
- Native packages: none. JavaScript only, ships by OTA.

### Story Summary
Members need to see their own attendance. The Check-In tab gets two buttons at the top, **Check-In | My Attendance** (same look as the Confirm tab's "To confirm | Not reported"). Check-In stays the default and behaves exactly as today. My Attendance lists the caller's own events of the last 12 months, newest first, with a status line such as "Attended · confirmed by your Leader". Jira FP-336, comments 10858, 10875, 10876.

### Repo Target
Mobile (`owgc-tech/flockpulse-mobile`). Branch off the mobile `batch/fp-2027-01`. Depends on web PR #316, already merged into the web `batch/fp-2027-01`. Production phones must not get this OTA before the web route is on `flockpulse.ca`.

### Grounding Check
Read on `origin/batch/fp-2027-01` (`a493a09`). Re-verify first.
1. `app/(app)/(tabs)/_layout.tsx` ~line 131: `self-report/index` tab, label "Check-In", no role gate (every role).
2. `app/(app)/(tabs)/self-report/index.tsx` (534 lines): `SelfReportTabScreen` returns `SwipeableTabScreen > KeyboardAvoidingView > View(container)` with loading / error+"Try Again" / `FlatList` of `SelfReportItem` and `AnnouncementCheckInItem`. Has its own `formatEventRange()` and `getThemedStyles(colors)`.
3. `app/(app)/(tabs)/confirmations/index.tsx` lines ~56–76 and ~121–180: the switcher to copy. `type ConfirmView`, `CONFIRM_VIEWS` with `testID`s, `segments`/`segment`/`segmentText` styles (~line 251), themed keys `segments`, `segmentSelected` (accent), `segmentText`, `segmentTextSelected` (background), `accessibilityRole="tab"` + `accessibilityState={{ selected }}`. Both views stay mounted (`styles.hidden` = `display: "none"`); the second view mounts on first selection (`hasOpenedNotReported`) so switching does not refetch.
4. `src/features/attendance-on-behalf/OnBehalfList.tsx`: the self-contained second-view component pattern (own load, refresh, themed styles).
5. `src/lib/api.ts` `apiFetch`: sends the Bearer token, parses `{ data }`, throws `ApiError` on error. On a non-JSON reply (an older server's 404 page) `response.json()` throws a raw parse error, so **never show `err.message` from this view**.
6. Web response (PR #316, `src/features/my-attendance/my-attendance.types.ts`): `{ data: Array<{ event_id, event_name, start_datetime, end_datetime, status, source }> }`; `status` ∈ `ATTENDED | DID_NOT_ATTEND | PENDING_CONFIRMATION | NOT_CONFIRMED`; `source` ∈ `LEADER_CONFIRMED | LEADER_RECORDED | SELF_REPORTED | ADMIN_RECORDED | NO_REPORT | null`. Already sorted newest first.
7. Theme tokens exist: `text`, `textSecondary`, `success`, `danger`, `accent`, `background`, `backgroundSecondary`, `cardBackground` (`src/theme/colors.ts`).

### Implementation Plan
1. `src/features/my-attendance/types.ts`: mirror the web item type (status and source as `string` unions, but accept unknown strings).
2. `src/features/my-attendance/myAttendance.ts` (pure, no imports from React Native):
   - `parseMyAttendance(data: unknown): MyAttendanceItem[]` — not an array → `[]`; keep only objects with string `event_id`, `event_name`, `start_datetime`.
   - `myAttendanceLine(status, source): string` with this wording (agreed defaults):
     - status: ATTENDED "Attended"; DID_NOT_ATTEND "Did not attend"; PENDING_CONFIRMATION "Waiting for your Leader to confirm"; NOT_CONFIRMED "Not confirmed by your Leader"; unknown → "".
     - source, added as " · …" only after ATTENDED or DID_NOT_ATTEND: LEADER_CONFIRMED "confirmed by your Leader"; LEADER_RECORDED "recorded by your Leader"; SELF_REPORTED "you reported"; ADMIN_RECORDED "recorded by an Admin"; NO_REPORT "no report was made"; null/unknown → nothing.
3. `src/features/my-attendance/services/myAttendance.service.ts`: `listMyAttendance()` = `parseMyAttendance(await apiFetch<unknown>("/api/attendance/mine"))`.
4. `src/features/my-attendance/MyAttendanceList.tsx`: `FlatList` with pull-to-refresh; a small header line "Last 12 months"; each card: event name, date and time (copy `formatEventRange`), status line (`success` color for Attended, `textSecondary` otherwise); empty text "No attendance in the last 12 months"; loading spinner; on any error the fixed text "Could not load your attendance. Please try again." plus a "Try Again" button (`testID="my-attendance-retry"`). Themed for light and dark; each card gets an `accessibilityLabel` of name, date and status line.
5. `self-report/index.tsx`: add `type CheckInView = "CHECK_IN" | "MY_ATTENDANCE"` and the switcher at the top (labels "Check-In", "My Attendance"; testIDs `checkin-view-check-in`, `checkin-view-my-attendance`), copying the Confirm tab's styles and themed keys. Wrap the existing content unchanged in a view hidden when My Attendance is selected; mount `MyAttendanceList` on first selection and keep it mounted. Default view: Check-In.
6. `scripts/test-fp336-mobile.ts` (mocked `apiFetch`, same pattern as `scripts/test-fp334-mobile.ts`): path is `/api/attendance/mine` with no body; non-array and junk rows → `[]`/filtered; every status × source line, including unknown codes and null source.
7. Run `npx tsc --noEmit` and the script.

### Files to Create/Modify
- Create `src/features/my-attendance/types.ts`, `myAttendance.ts`, `services/myAttendance.service.ts`, `MyAttendanceList.tsx`
- Modify `app/(app)/(tabs)/self-report/index.tsx`
- Create `scripts/test-fp336-mobile.ts`
- Create `documentation/dips/DIP-FP-336-mobile.md` (this DIP, first action)

### Migration Files
None.

### Branch Name
feature/FP-336-my-attendance-mobile

### Commit Message
FP-336: add My Attendance view to the Check-In tab (mobile)

### Pull Request Description
Plain markdown: behavior per acceptance criterion (switcher for every role, Check-In default and unchanged, status and how recorded, last 12 months newest first, loading/empty/error states, older server shows the fixed error and does not crash); deviations; not tested (devices, dark mode on Android, the real server).

**Device check for Joseph (real data, after the batch is merged into dev and `preview.flockpulse.ca` is Ready):**
1. On a phone that talks to preview (Expo Go on the tablet with the preview API, or the preview-channel build), sign in as yourself. Check-In opens on "Check-In" as before.
2. Tap "My Attendance". Expect "Last 12 months" and your own events, newest first, each with a status line. No names, no notes, no reasons.
3. Compare with preview web: Admin > Reports > Attendance for yourself over the same dates. Every absence there shows "Did not attend" on the phone, and every attended event shows "Attended".
4. Repeat as the test Leader account and as a Member: each sees only their own events.
5. Dark mode: text readable.
Production order: release web to `main` first; publish the phone OTA (iPhone `deploy-ios.bat`, Android Play manual `eas update --branch production --platform android --environment production`) only after `flockpulse.ca` has the route.

### Jira Linkage
- PDEEpicID: FP-18
- PDEStoryID: FP-336

### Stop Point
Save this DIP verbatim to `documentation/dips/DIP-FP-336-mobile.md` and do not append executor notes, observations, or any other content to that file after the initial save. Executor observations belong exclusively in the PR description. Branch off current `batch/fp-2027-01` and open the PR into `batch/fp-2027-01`; quote the base in your report and do NOT stack it on any other branch. No migration. Do not merge until the reviewer says OK. Do not run deploy scripts or `eas update`.
