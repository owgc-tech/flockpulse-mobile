# DIP — FP-176 (Mobile): add accepted events to the phone's calendar (Preferences switch)

THIS IS A NEW DIP. It is the first and only version of this DIP.

### Not covered — deliberately excluded
- Task entries and the "Add my committed tasks" switch (FP-342).
- Updating or deleting entries after changes made elsewhere: cancel, move, edit, invite removal, RSVP changed on another device (FP-343).
- Any web, API or database change. No new native package (expo-calendar came with FP-341).
- Announcements: never added.

### Story Summary
Preferences gets a switch "Add accepted events to my calendar", off by default. When on, accepting an event (RSVP Yes) adds it to the phone's calendar; changing Yes to Tentative or No deletes the entry the app made. Tentative and No never add. The app remembers on the phone which entry belongs to which event and only touches its own entries. Jira FP-176 (epic FP-31); Joseph's decisions of 2026-12-30 in the ticket.

### Repo Target
Mobile (`owgc-tech/flockpulse-mobile`). Branch off `batch/fp-2027-02` (now includes FP-341, merge `9c1593a`). PR into `batch/fp-2027-02`.

### Grounding Check
Read on `batch/fp-2027-02` `9c1593a`. Re-verify first.
1. `src/features/calendar/calendarModule.ts` (FP-341): `getCalendarModule(): CalendarModule | null`, the only importer of `expo-calendar`.
2. expo-calendar 57.0.7 default API (`build/Calendar.d.ts`, `ExpoCalendar.types.d.ts`): `requestCalendarPermissions(writeOnly?)` / `getCalendarPermissions()` return `PermissionResponse` (`granted`); `getDefaultCalendarSync()` is iOS only; `getCalendars(entityType?)` returns `ExpoCalendar[]` with `id`, `allowsModifications`, `isPrimary?`; `calendar.createEvent({ title, startDate, endDate, location, notes, url })` returns `ExpoCalendarEvent` (`id`); `ExpoCalendarEvent.get(id)`, `event.delete()`. `getCalendars()` without an entity type on iOS also needs Reminders permission, so on iOS use `getDefaultCalendarSync()` only.
3. `app/(app)/preferences.tsx` (354 lines): hours fields + Save, divider, then "Appearance" segmented control that applies immediately (no Save). Themed styles via `getThemedStyles(colors)`.
4. `app/(app)/events/[id].tsx` ~line 733 `RsvpSection.handleSubmit`: `submitRsvp(event.id, status, reason, guestCount)` → `RsvpResponse` with `rsvp_status`; it is the only caller of `submitRsvp` in the app. `RsvpSection` renders only when not an announcement and `event.is_attendee`.
5. `MyEvent` (`src/features/events/types.ts`): `id`, `name`, `start_datetime`, `end_datetime` (exact ISO times), `location_name`, `location_address`, `online_meeting_url`, `online_meeting_platform_label`, `effective_status`, `rsvp_status`, `is_attendee`, `event_type.system_key` (`"ANNOUNCEMENT"` for announcements).
6. AsyncStorage key pattern: `reminderSettings.service.ts` (plain string keys, safe defaults when unset). `listMyEvents()` in `events.service.ts`.

### Implementation Plan
1. `src/features/calendar/calendarSettings.service.ts`: `getAddEventsEnabled()` / `setAddEventsEnabled(on)`, key `calendar_add_events_enabled`, value `"1"`/`"0"`, unset = off.
2. `src/features/calendar/calendarEntries.store.ts`: AsyncStorage key `calendar_event_entries`, JSON object `{ [eventId]: { entryId, calendarId } }`. `getEventEntry(id)`, `setEventEntry(id, link)`, `removeEventEntry(id)`, `listEventEntries()`. Bad JSON reads as `{}`. (FP-342 adds its own key for tasks.)
3. `src/features/calendar/eventEntries.ts` (pure, no React Native imports):
   - `isCalendarEligible(event)`: not an announcement, `is_attendee`, `effective_status !== "CANCELLED"`, end time in the future.
   - `buildEventEntryDetails(event)`: `title` = name; `startDate`/`endDate` = `new Date(iso)`; `location` = name and address joined with ", " (empty parts dropped, `null` if both empty); `notes` = "Online meeting: <url>" (with " (<platform label>)" when present) when there is a link, then a last line "Added by FlockPulse"; `url` = the meeting link when present.
   - `rsvpCalendarAction(status, hasEntry)`: `YES` and no entry → `"add"`; `YES` with entry → `"none"`; `TENTATIVE`/`NO`/null with entry → `"remove"`; else `"none"`.
   - `pickWritableCalendarId(calendars)` (Android): writable ones only; prefer `isPrimary`; else the first; `null` if none.
4. `src/features/calendar/eventCalendar.service.ts` (never throws; logs with `console.warn("[calendar] …")`):
   - `enableAddEvents(): Promise<"on" | "unavailable" | "denied">`: module null → `"unavailable"`; `requestCalendarPermissions()` not granted → `"denied"`; else save the switch on and run `addAcceptedEvents()` (below) without awaiting its result for the UI.
   - `disableAddEvents()`: save off. Existing entries and links stay.
   - `applyRsvpToCalendar(event, status)`: does nothing when the switch is off, the module is null, permission is no longer granted, or (for an add) the event is not eligible. "add": target calendar (iOS `getDefaultCalendarSync()`, Android `pickWritableCalendarId(await getCalendars())` then `ExpoCalendar.get`), `createEvent(buildEventEntryDetails(event))`, save the link. "remove": `ExpoCalendarEvent.get(entryId)` then `delete()`; a missing entry counts as already gone; remove the link either way.
   - `addAcceptedEvents()`: `listMyEvents()`, then `applyRsvpToCalendar(e, e.rsvp_status)` for each eligible event with `rsvp_status === "YES"` and no link. **Default for Joseph to confirm:** turning the switch on also adds the events already accepted (upcoming only), not just future accepts.
5. `RsvpSection.handleSubmit`: after `submitRsvp` succeeds, call `applyRsvpToCalendar({ ...event, rsvp_status: response.rsvp_status }, response.rsvp_status)` fire-and-forget (`.catch` warn). The RSVP flow never waits for or fails because of the calendar.
6. `preferences.tsx`: new section under Appearance, after another divider: title "Calendar", a `Switch` row "Add accepted events to my calendar" (`testID="preferences-calendar-events"`), helper text "Accepted events go to your phone's main calendar. Tentative and declined events are not added." Applies immediately (no Save), like Appearance. On turn-on: `"unavailable"` → back off, message "Your phone's calendar can't be used in this version of FlockPulse. Update the app from the App Store or Play Store."; `"denied"` → back off, message "FlockPulse needs calendar access to add events. You can allow it in your phone's Settings."; switch disabled while the request runs. Themed for light and dark.
7. `scripts/test-fp176-mobile.ts` (stubs for `expo`, `expo-calendar`, AsyncStorage, `react-native` Platform and `listMyEvents`, like test-fp341): eligibility (announcement, cancelled, ended, not attendee); entry details (location joins, notes with and without a meeting link); action table; Android calendar pick; switch off → nothing created; YES → one create + link saved; YES again → no second entry; YES→NO → delete + link removed; NO and TENTATIVE never create; missing entry on remove → link removed, no throw; module null → no calls; enable: unavailable / denied / on + backfill skips non-YES and already-linked events.
8. CI typecheck (no local `node_modules`); run the test script with `npx tsx`.

### Files to Create/Modify
- Create `src/features/calendar/calendarSettings.service.ts`, `calendarEntries.store.ts`, `eventEntries.ts`, `eventCalendar.service.ts`
- Modify `app/(app)/preferences.tsx`, `app/(app)/events/[id].tsx` (RsvpSection only)
- Create `scripts/test-fp176-mobile.ts`
- Create `documentation/dips/DIP-FP-176-mobile.md` (this DIP, first action)

### Migration Files
None.

### Branch Name
feature/FP-176-calendar-event-entries

### Commit Message
FP-176: add accepted events to the phone calendar behind a Preferences switch (mobile)

### Pull Request Description
Plain markdown: behavior per acceptance criterion; the backfill default; which calendar (iPhone default calendar; Android primary writable, else first writable); entries made with full access so later stories can update and delete; not tested (no device, no build; Expo Go cannot load the module).

Device check for Joseph (1.1.0 build only):
1. Preferences → Calendar: the switch is off. Turn it on; allow calendar access. Already-accepted upcoming events appear in the phone's calendar.
2. Accept another event: it appears with title, time, place, and the meeting link in the notes.
3. Change it to Tentative, then No: the entry disappears and is not re-added.
4. Turn the switch off, accept an event: nothing is added; earlier entries stay.
5. Refuse access on a fresh install: the switch goes back off with the message.

### Jira Linkage
- PDEEpicID: FP-31
- PDEStoryID: FP-176

### Stop Point
Save this DIP verbatim to `documentation/dips/DIP-FP-176-mobile.md` and do not append to it. Executor notes go in the PR. Branch off `batch/fp-2027-02`, PR into `batch/fp-2027-02`, no stacking. No migration. Do not merge until the reviewer says OK and CI is green. No `eas build`, `eas submit`, `eas update` or deploy scripts.
