# DIP — FP-343 (Mobile): keep phone calendar and Reminders entries up to date when events change elsewhere

THIS IS A NEW DIP. It is the first and only version of this DIP.

### Not covered — deliberately excluded
- Push notifications or background refresh: changes reach the phone only when the app loads its events (stated in the PR).
- New entries: this story only updates or deletes entries the app already made (adding stays with FP-176 / FP-342 and their switch-on backfill).
- Any web, API or database change. No new native package.

### Story Summary
Cancelling, moving or editing an event, removing someone from the invite list, changing an RSVP on another device, or un-committing, removing or reassigning a task happens on another device. On every events load the member's app now checks its own entries and fixes them: deletes entries of cancelled or removed events, of RSVPs that are no longer Yes, and of tasks that are no longer committed; updates title, time and place in place when they changed. Entries the member deleted by hand are not recreated. A failure here never blocks the events list. Jira FP-343 (epic FP-31).

### Repo Target
Mobile (`owgc-tech/flockpulse-mobile`). Branch off `batch/fp-2027-02` after FP-342 (#193) is merged. PR into `batch/fp-2027-02`.

### Grounding Check
Re-verify on `batch/fp-2027-02` after #193.
1. `app/(app)/(tabs)/index.tsx` ~line 250 `load`: `listMyEvents()` then fire-and-forget `reconcileEventReminders(data)` and four other reconcilers, each with `.catch(warn)`. This runs on mount, pull to refresh and focus (DIP-FP-96 "fresh as of the last time the user opened the app").
2. `GET /api/events/mine` leaves out CANCELLED, COMPLETED and LOCKED events entirely (web `listEventsForMember`, FP-166 comment at `src/features/events/service.ts` ~line 857), so a cancelled event shows up as missing. `rsvp_status` is the current answer from any device. Both list endpoints can come back incomplete without an error (events/mine: no date bound, ordered by start, under the 1000-row API cap; tasks/mine: no paging), so "missing from a list" is never enough to delete.
2a. `getEventById(id)` (`GET /api/events/:id`) returns `effective_status`; `apiFetch` throws `ApiError` with `code` (`NOT_FOUND`, `FORBIDDEN_SCOPE`) and `status`. `listEventTaskAssignments(eventId)` (`GET /api/event-tasks-assignments?event_id=`) lists the event's assignments by `id`.
2b. Signed-in user: `supabase.auth.getSession()` (`src/lib/supabase.ts`), `session.user.id`.
3. `listMyTaskAssignments()` (`GET /api/event-tasks-assignments/mine`): the caller's current assignments with `my_response`, `effective_status`, times and location name; a removed or reassigned assignment is no longer in the list.
4. Calendar files after FP-342: `calendarQueue.ts` (`runSerial`), `calendarEntries.store.ts` (event map `{ eventId: { entryId, calendarId } }`, task map `{ assignmentId: { entryId, kind, calendarId, eventId } }`), `eventEntries.ts` (`buildEventEntryDetails`), `taskEntries.ts` (`buildTaskReminderDetails`, `buildTaskCalendarDetails`), `eventCalendar.service.ts`, `taskCalendar.service.ts`, `calendarModule.ts` (`getCalendarModule`, `getLegacyCalendarModule`).
5. expo-calendar 57.0.7: `ExpoCalendarEvent.get(id)` then `update(details)` / `delete()`; legacy `updateReminderAsync(id, details)`, `deleteReminderAsync(id)`.

### Implementation Plan
1. Links get two optional fields: `snapshot` (a short string of exactly what the app last wrote: title, start, end, location, meeting link) and `end` (event end ISO), plus `gone?: true`. FP-176 and FP-342 save `snapshot` and `end` when they create an entry. A link without `snapshot` (none exist on real phones yet) gets one on the next check without an update.
2. Pure `src/features/calendar/reconcilePlan.ts`:
   - `planEventEntry(link, event | undefined, now)` → `"confirm" | "delete" | "forget" | "update" | "keep"`: event missing → `"confirm"` if `link.end` is in the future, else `"forget"` (past events dropping off the list keep their entry); `effective_status === "CANCELLED"` → delete; `rsvp_status !== "YES"` → delete; `link.gone` → keep; snapshot differs from the event's new details → update; else keep.
   - `planTaskEntry(link, assignment | undefined, now)`: assignment missing → `"confirm"` if future, else forget; `my_response !== "COMMITTED"` or `effective_status === "CANCELLED"` → delete; `gone` → keep; snapshot differs → update; else keep.
   - `eventGoneFromDetail(result)`: delete only when the detail call returned `effective_status === "CANCELLED"` or threw `ApiError` `NOT_FOUND` / `FORBIDDEN_SCOPE` (also by status 404 / 403); anything else (still scheduled, network error, other error) → keep.
3. `src/features/calendar/calendarReconcile.service.ts` `reconcileCalendarEntries(events: MyEvent[])`, one job on the shared queue, never throws:
   - Only the signed-in user's links: links carry `ownerId` (the auth user id, saved on create by FP-176/FP-342 code); links of another account are skipped, and `applyRsvpToCalendar` / `applyTaskResponseToCalendar` leave another account's link alone. A link without `ownerId` counts as the current user's.
   - Confirm calls: "confirm" plans call `getEventById(id)` (events) and, for tasks, `listEventTaskAssignments(link.eventId)` plus the event detail check: delete only if the assignment id is no longer in the event's list or the event is cancelled or gone; if the id is still there, keep the entry and warn. At most 20 confirm calls per run (counting each API call); the rest wait for the next load. Event detail results are cached within the run.
   - Events part, only when the events switch is on, the module is there and calendar permission is granted: apply each event link's plan. Update = `ExpoCalendarEvent.get(id)` + `update(buildEventEntryDetails(event))`, then save the new snapshot. If the entry is not found during an update, mark the link `gone` (never recreated, never retried); deleting still removes the link.
   - Tasks part, only when the tasks switch is on, there is at least one task link, and the platform's permission is granted: `listMyTaskAssignments()` once, then apply each task link's plan. A task whose event the events part found cancelled or gone is deleted too. Update = iPhone `updateReminderAsync(id, buildTaskReminderDetails(a))`, Android `ExpoCalendarEvent.get(id).update(buildTaskCalendarDetails(a))`.
   - Each link is handled in its own `try/catch`; a failure is logged and the link is left as it was, so the next load retries it. If `listMyTaskAssignments()` fails, the tasks part is skipped this time (nothing is deleted on a failed fetch).
4. `app/(app)/(tabs)/index.tsx` `load`: add `reconcileCalendarEntries(data).catch(warn)` next to the other reconcilers. No other call sites.
5. Hand edits: the app only writes when FlockPulse's own data changed since its last write (snapshot), so a member's own edits stay until the event itself changes; then FlockPulse's title, time and place win. Stated in the PR.
6. `scripts/test-fp343-mobile.ts` (stubs like test-fp342): plans for every branch (missing future/past, cancelled, RSVP not Yes, gone, changed, unchanged; task missing, refused, cancelled, moved); confirm: missing event whose detail says SCHEDULED is kept, detail fails (network) is kept, detail CANCELLED / 404 / 403 deletes; missing task whose id is still in the event's list is kept, gone from the list deletes; confirm cap of 20; another account's links untouched; service: switch off → no calls; cancelled → entry and its task entries deleted; moved → event entry and task entry updated with new times and snapshot saved; hand-deleted during update → `gone`, not recreated on the next run; a delete or update that throws leaves the link for the next run; `listMyTaskAssignments` failing deletes nothing; past event off the list → link forgotten, entry kept. Re-run the fp341/176/342 scripts.
7. CI typecheck.

### Files to Create/Modify
- Create `src/features/calendar/reconcilePlan.ts`, `calendarReconcile.service.ts`, `scripts/test-fp343-mobile.ts`
- Modify `calendarEntries.store.ts` (optional link fields), `eventEntries.ts` / `taskEntries.ts` (snapshot helpers), `eventCalendar.service.ts`, `taskCalendar.service.ts` (save snapshot and end on create), `app/(app)/(tabs)/index.tsx`
- Create `documentation/dips/DIP-FP-343-mobile.md` (this DIP, first action)

### Migration Files
None.

### Branch Name
feature/FP-343-calendar-reconcile

### Commit Message
FP-343: keep phone calendar and Reminders entries in step with event and task changes (mobile)

### Pull Request Description
Plain markdown: behavior per acceptance criterion; the limitation that changes reach the phone only when the app is opened; hand edits and hand deletes; not tested (no device, no build).

Device check for Joseph (1.1.0 build, both switches on, test Leader account on another device):
1. Accept an event and commit to one of its tasks on your phone. Entries appear.
2. On the other device, move the event by an hour. Open FlockPulse on your phone (or pull to refresh): both entries move.
3. Cancel the event on the other device. Open the app: both entries disappear.
4. Delete an entry by hand in the phone calendar, then refresh: it does not come back.

### Jira Linkage
- PDEEpicID: FP-31
- PDEStoryID: FP-343

### Stop Point
Save this DIP verbatim to `documentation/dips/DIP-FP-343-mobile.md` and do not append to it. Executor notes go in the PR. Branch off `batch/fp-2027-02` (with #193 merged), PR into `batch/fp-2027-02`, no stacking. No migration. Do not merge until the reviewer says OK and CI is green. No `eas build`, `eas submit`, `eas update` or deploy scripts.
