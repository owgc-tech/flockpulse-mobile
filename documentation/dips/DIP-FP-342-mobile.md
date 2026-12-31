# DIP — FP-342 (Mobile): committed tasks go to iPhone Reminders, or to the Android calendar as "Task:" entries

THIS IS A NEW DIP. It is the first and only version of this DIP.

### Not covered — deliberately excluded
- Updating or deleting task entries after the event moves or is cancelled, or the assignment is removed or reassigned on another device (FP-343).
- Any change to the event entries of FP-176, except moving the shared one-at-a-time queue into its own file.
- Google Tasks or any other task service. No web, API or database change. No new native package.

### Story Summary
A second Preferences switch, "Add my committed tasks", off by default and separate from the events switch (Joseph's default via the coordinator, 2026-12-31). When it is on and the member commits to a task on My Tasks: on iPhone a Reminder is added to the default Reminders list, titled "<task>: <event>", due at the event start, venue in the notes; on Android a calendar entry titled "Task: <task>: <event>" is added at the event's time in the same calendar FP-176 uses. Refusing (or changing Commit to Refuse) deletes the entry the app made. The event's own entry is never touched by a task response. Jira FP-342 (epic FP-31).

### Repo Target
Mobile (`owgc-tech/flockpulse-mobile`). Branch off `batch/fp-2027-02` after FP-176 (#192) is merged into it. PR into `batch/fp-2027-02`.

### Grounding Check
Re-verify on `batch/fp-2027-02` after #192.
1. `app/(app)/(tabs)/my-tasks/index.tsx` ~line 98 `handleRespond(item, status)`: `submitTaskAssignmentResponse(item.id, status)` → `TaskResponseResult { assignment_id, status, responded_at }`; only caller. `listMyTaskAssignments()` in `src/features/tasks/services/tasks.service.ts`.
2. `MyTaskAssignment` (`src/features/tasks/types.ts`): `id`, `task_name`, `event_id`, `event_name`, `start_datetime`, `end_datetime`, `location_name` (no address), `effective_status: string`, `my_response: "COMMITTED" | "REFUSED" | null`.
3. expo-calendar 57.0.7: the default (new) API has no way to reach the default Reminders list (`getCalendars(EntityTypes.REMINDER)` lists lists without a default flag). The legacy API (`expo-calendar/legacy`, native module `ExpoCalendar`, shipped in the same package and build) has `createReminderAsync(null, reminder)`, which uses EventKit's `defaultCalendarForNewReminders()` (checked in `ios/CalendarModule.swift`), plus `getReminderAsync(id)` and `deleteReminderAsync(id)`. Reminder fields: `title`, `location`, `notes`, `dueDate`, `startDate`. Permission: `requestRemindersPermissions()` / `getRemindersPermissions()` (new API).
4. FP-176 files: `calendarModule.ts`, `eventCalendar.service.ts` (`runSerial`, `getTargetCalendar`), `calendarEntries.store.ts`, `eventEntries.ts`, Preferences Calendar section.

### Implementation Plan
1. `calendarModule.ts`: add `getLegacyCalendarModule()` (same checks: not Expo Go, `requireOptionalNativeModule("ExpoCalendar")`, lazy `require("expo-calendar/legacy")` in `try/catch`, cached). Still the only file that imports expo-calendar (update the FP-341 test's import check to allow `expo-calendar/legacy` there only).
2. `src/features/calendar/calendarQueue.ts`: move `runSerial` here; both services use the same queue.
3. `calendarSettings.service.ts`: `getAddTasksEnabled()` / `setAddTasksEnabled()`, key `calendar_add_tasks_enabled`, unset = off.
4. `calendarEntries.store.ts`: generic entry map per key; add `calendar_task_entries`: `{ [assignmentId]: { entryId, kind: "reminder" | "event", calendarId: string | null, eventId } }` (`eventId` kept for FP-343). Event entry functions unchanged.
5. `taskEntries.ts` (pure): `isTaskCalendarEligible(a)` (`effective_status !== "CANCELLED"`, end in the future); `taskEntryTitle(a)` = "<task_name>: <event_name>"; `buildTaskReminderDetails(a)` = title, `dueDate` and `startDate` = event start, `location` = location name, `notes` = venue line (if any) + "Added by FlockPulse"; `buildTaskCalendarDetails(a)` = "Task: " + title, start/end, location, notes "Added by FlockPulse"; `taskCalendarAction(response, hasEntry)`: COMMITTED and no entry → add, COMMITTED with entry → none, REFUSED/null with entry → remove, else none.
6. `taskCalendar.service.ts` (never throws, uses the shared queue): `enableAddTasks()` → `"on" | "unavailable" | "denied"` (iPhone: legacy module + Reminders permission; Android: calendar module + calendar permission), saves the switch, then backfills committed eligible tasks from `listMyTaskAssignments()`; `disableAddTasks()` leaves entries and links; `applyTaskResponseToCalendar(assignment, response)`: switch off, module missing or permission gone → nothing. iPhone add: `createReminderAsync(null, details)`; remove: `deleteReminderAsync(id)`. Android add: FP-176's target calendar (export `getTargetCalendar` from `eventCalendar.service.ts` or move it to a shared helper), `createEvent`; remove: `ExpoCalendarEvent.get(id).delete()`. A missing entry on remove counts as gone; the link is removed either way.
7. `my-tasks/index.tsx` `handleRespond`: after `submitTaskAssignmentResponse` succeeds, `applyTaskResponseToCalendar({ ...item, my_response: result.status }, result.status)` fire-and-forget. Nothing else in the respond flow changes.
8. `preferences.tsx` Calendar section: second switch row "Add my committed tasks" (`testID="preferences-calendar-tasks"`) under the events switch, its own busy state and message; helper text iPhone "Committed tasks go to your Reminders.", Android "Committed tasks go to your calendar as \"Task:\" entries." Messages: unavailable (same text as FP-176), denied iPhone "FlockPulse needs Reminders access to add tasks. You can allow it in your phone's Settings.", denied Android "FlockPulse needs calendar access to add tasks. You can allow it in your phone's Settings."
9. `scripts/test-fp342-mobile.ts` (stubs like test-fp176): pure helpers; switch off → nothing; iPhone commit → one reminder in the default list (calendarId null) + link; commit again → none; commit → refuse → deleted + link removed; Android commit → "Task: …" entry in the primary writable calendar; two commits at once → one entry; cancelled/ended → nothing; missing entry on remove → no throw; legacy module missing on iPhone → nothing; enable unavailable / denied / on + backfill; event entries (FP-176 key) never touched by task calls. Re-run test-fp176 and test-fp341.
10. CI typecheck.

### Files to Create/Modify
- Create `src/features/calendar/calendarQueue.ts`, `taskEntries.ts`, `taskCalendar.service.ts`, `scripts/test-fp342-mobile.ts`
- Modify `calendarModule.ts`, `calendarSettings.service.ts`, `calendarEntries.store.ts`, `eventCalendar.service.ts` (queue import, export target-calendar helper), `app/(app)/(tabs)/my-tasks/index.tsx`, `app/(app)/preferences.tsx`, `scripts/test-fp341-mobile.ts` (import check)
- Create `documentation/dips/DIP-FP-342-mobile.md` (this DIP, first action)

### Migration Files
None.

### Branch Name
feature/FP-342-calendar-task-entries

### Commit Message
FP-342: add committed tasks to iPhone Reminders or the Android calendar (mobile)

### Pull Request Description
Plain markdown: behavior per acceptance criterion; why iPhone reminders use the legacy API (default Reminders list); the separate switch default; not tested (no device, no build).

Device check for Joseph (1.1.0 build only):
1. iPhone: Preferences → turn on "Add my committed tasks", allow Reminders. Already-committed upcoming tasks appear in Reminders.
2. Commit to a task: a reminder "Prayer Leader: Community Assembly" appears, due at the event start, venue in the notes.
3. Change it to Refuse: the reminder disappears. The event's calendar entry (if any) stays.
4. Android tablet (if a 1.1.0 build is installed there): commit adds "Task: …" to the calendar; refuse removes it.

### Jira Linkage
- PDEEpicID: FP-31
- PDEStoryID: FP-342

### Stop Point
Save this DIP verbatim to `documentation/dips/DIP-FP-342-mobile.md` and do not append to it. Executor notes go in the PR. Branch off `batch/fp-2027-02` (with #192 merged), PR into `batch/fp-2027-02`, no stacking. No migration. Do not merge until the reviewer says OK and CI is green. No `eas build`, `eas submit`, `eas update` or deploy scripts.
