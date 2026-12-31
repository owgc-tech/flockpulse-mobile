import AsyncStorage from "@react-native-async-storage/async-storage";

// FP-176: which phone calendar entry the app made for which event, so the
// app only ever changes or deletes entries it made itself. Kept on the phone
// only; nothing is sent to the server.
const EVENT_ENTRIES_KEY = "calendar_event_entries";

export interface CalendarEntryLink {
  entryId: string;
  calendarId: string;
}

type EntryMap = Record<string, CalendarEntryLink>;

async function readMap(): Promise<EntryMap> {
  try {
    const raw = await AsyncStorage.getItem(EVENT_ENTRIES_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as EntryMap) : {};
  } catch {
    return {};
  }
}

async function writeMap(map: EntryMap): Promise<void> {
  await AsyncStorage.setItem(EVENT_ENTRIES_KEY, JSON.stringify(map));
}

export async function listEventEntries(): Promise<EntryMap> {
  return readMap();
}

export async function getEventEntry(eventId: string): Promise<CalendarEntryLink | null> {
  const link = (await readMap())[eventId];
  return link && typeof link.entryId === "string" ? link : null;
}

export async function setEventEntry(eventId: string, link: CalendarEntryLink): Promise<void> {
  const map = await readMap();
  map[eventId] = link;
  await writeMap(map);
}

export async function removeEventEntry(eventId: string): Promise<void> {
  const map = await readMap();
  if (!(eventId in map)) return;
  delete map[eventId];
  await writeMap(map);
}
