/**
 * FP-176 — add accepted events to the phone's calendar.
 *
 * Nothing here throws: a calendar problem is logged and never blocks an
 * RSVP or the Preferences screen. Every calendar action runs one at a time
 * (runSerial), so a fast double "Yes", or an accept while the switch-on
 * backfill is running, cannot create two entries for one event.
 */
import { Platform } from "react-native";
import type { MyEvent, RsvpStatus } from "@/src/features/events/types";
import { listMyEvents } from "@/src/features/events/services/events.service";
import { getCalendarModule, type CalendarModule } from "./calendarModule";
import { runSerial } from "./calendarQueue";
import { getAddEventsEnabled, setAddEventsEnabled } from "./calendarSettings.service";
import { getEventEntry, removeEventEntry, setEventEntry } from "./calendarEntries.store";
import { getCurrentUserId, isOwnLink } from "./currentUser";
import {
  buildEventEntryDetails,
  eventSnapshot,
  isCalendarEligible,
  pickWritableCalendarId,
  rsvpCalendarAction,
} from "./eventEntries";

function warn(message: string, err?: unknown) {
  console.warn(`[calendar] ${message}`, err ?? "");
}

export async function hasCalendarPermission(Cal: CalendarModule): Promise<boolean> {
  try {
    return (await Cal.getCalendarPermissions()).granted;
  } catch (err) {
    warn("could not read calendar permission", err);
    return false;
  }
}

/** iPhone: the default calendar for new events. Android: primary writable, else first writable. */
export async function getTargetCalendar(Cal: CalendarModule) {
  try {
    if (Platform.OS === "ios") return Cal.getDefaultCalendarSync();
    const calendars = await Cal.getCalendars();
    const id = pickWritableCalendarId(calendars);
    if (!id) {
      warn("no writable calendar on this phone");
      return null;
    }
    return await Cal.ExpoCalendar.get(id);
  } catch (err) {
    warn("could not find a calendar to write to", err);
    return null;
  }
}

async function addEntry(Cal: CalendarModule, event: MyEvent): Promise<void> {
  const calendar = await getTargetCalendar(Cal);
  if (!calendar) return;
  const details = buildEventEntryDetails(event);
  const created = await calendar.createEvent(details);
  const ownerId = await getCurrentUserId();
  await setEventEntry(event.id, {
    entryId: created.id,
    calendarId: calendar.id,
    snapshot: eventSnapshot(details),
    end: event.end_datetime,
    ...(ownerId ? { ownerId } : {}),
  });
}

export async function removeEntry(Cal: CalendarModule, eventId: string, entryId: string): Promise<void> {
  try {
    const entry = await Cal.ExpoCalendarEvent.get(entryId);
    await entry.delete();
  } catch (err) {
    // Already gone (deleted by hand, or its calendar removed): nothing left to delete.
    warn("entry to delete was not found", err);
  }
  await removeEventEntry(eventId);
}

async function applyNow(event: MyEvent, status: RsvpStatus | null): Promise<void> {
  if (!(await getAddEventsEnabled())) return;
  const Cal = getCalendarModule();
  if (!Cal) return;
  if (!(await hasCalendarPermission(Cal))) return;

  const link = await getEventEntry(event.id);
  // FP-343: another account's entry on this phone is left alone.
  if (link && !isOwnLink(link, await getCurrentUserId())) return;
  const action = rsvpCalendarAction(status, link !== null);
  if (action === "add" && isCalendarEligible(event)) {
    await addEntry(Cal, event);
  } else if (action === "remove" && link) {
    await removeEntry(Cal, event.id, link.entryId);
  }
}

/** Called after an RSVP is saved. Never throws. */
export function applyRsvpToCalendar(event: MyEvent, status: RsvpStatus | null): Promise<void> {
  return runSerial(() => applyNow(event, status)).catch((err) => warn("RSVP calendar update failed", err));
}

/** Adds every upcoming accepted event that has no entry yet. Never throws. */
export async function addAcceptedEvents(): Promise<void> {
  try {
    const events = await listMyEvents();
    for (const event of events) {
      if (event.rsvp_status !== "YES" || !isCalendarEligible(event)) continue;
      await applyRsvpToCalendar(event, "YES");
    }
  } catch (err) {
    warn("adding accepted events failed", err);
  }
}

export type EnableAddEventsResult = "on" | "unavailable" | "denied";

/** Preferences switch turned on. Asks for calendar permission. */
export async function enableAddEvents(): Promise<EnableAddEventsResult> {
  const Cal = getCalendarModule();
  if (!Cal) return "unavailable";
  try {
    const permission = await Cal.requestCalendarPermissions();
    if (!permission.granted) return "denied";
  } catch (err) {
    warn("calendar permission request failed", err);
    return "denied";
  }
  await setAddEventsEnabled(true);
  // Default for Joseph to confirm: turning on also adds events already accepted.
  void addAcceptedEvents();
  return "on";
}

/** Preferences switch turned off. Existing entries and their links stay. */
export async function disableAddEvents(): Promise<void> {
  await setAddEventsEnabled(false);
}
