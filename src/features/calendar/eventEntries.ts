/**
 * FP-176 — pure helpers for phone calendar entries (no React Native imports,
 * so the test script can load them directly).
 */
import type { MyEvent, RsvpStatus } from "@/src/features/events/types";

export type CalendarEligibleFields = Pick<
  MyEvent,
  "is_attendee" | "effective_status" | "end_datetime" | "event_type"
>;

export function isCalendarEligible(event: CalendarEligibleFields, now: Date = new Date()): boolean {
  if (event.event_type?.system_key === "ANNOUNCEMENT") return false;
  if (!event.is_attendee) return false;
  if (event.effective_status === "CANCELLED") return false;
  const end = new Date(event.end_datetime).getTime();
  return Number.isFinite(end) && end > now.getTime();
}

export interface EventEntryDetails {
  title: string;
  startDate: Date;
  endDate: Date;
  location: string | null;
  notes: string;
  url?: string;
}

export function buildEventEntryDetails(
  event: Pick<
    MyEvent,
    | "name"
    | "start_datetime"
    | "end_datetime"
    | "location_name"
    | "location_address"
    | "online_meeting_url"
    | "online_meeting_platform_label"
  >,
): EventEntryDetails {
  const locationParts = [event.location_name, event.location_address]
    .map((part) => (part ?? "").trim())
    .filter((part) => part.length > 0);
  const meetingUrl = (event.online_meeting_url ?? "").trim();
  const notes: string[] = [];
  if (meetingUrl) {
    const label = (event.online_meeting_platform_label ?? "").trim();
    notes.push(`Online meeting${label ? ` (${label})` : ""}: ${meetingUrl}`);
  }
  notes.push("Added by FlockPulse");
  return {
    title: event.name,
    startDate: new Date(event.start_datetime),
    endDate: new Date(event.end_datetime),
    location: locationParts.length ? locationParts.join(", ") : null,
    notes: notes.join("\n"),
    ...(meetingUrl ? { url: meetingUrl } : {}),
  };
}

/** FP-343: what the app writes for this event, to tell later whether FlockPulse's data changed. */
export function eventSnapshot(details: EventEntryDetails): string {
  return JSON.stringify([
    details.title,
    details.startDate.toISOString(),
    details.endDate.toISOString(),
    details.location,
    details.notes,
    details.url ?? null,
  ]);
}

export type RsvpCalendarAction = "add" | "remove" | "none";

export function rsvpCalendarAction(status: RsvpStatus | null, hasEntry: boolean): RsvpCalendarAction {
  if (status === "YES") return hasEntry ? "none" : "add";
  return hasEntry ? "remove" : "none";
}

export interface CalendarChoice {
  id: string;
  allowsModifications: boolean;
  isPrimary?: boolean;
}

/** Android has no single default calendar: primary writable, else first writable. */
export function pickWritableCalendarId(calendars: CalendarChoice[]): string | null {
  const writable = calendars.filter((c) => c.allowsModifications);
  const primary = writable.find((c) => c.isPrimary);
  return (primary ?? writable[0])?.id ?? null;
}
