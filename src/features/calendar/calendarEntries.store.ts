import AsyncStorage from "@react-native-async-storage/async-storage";

// FP-176/FP-342: which phone entry the app made for which event or task
// assignment, so the app only ever changes or deletes entries it made
// itself. Kept on the phone only; nothing is sent to the server. Events and
// tasks use separate keys so a task action can never reach an event entry.
const EVENT_ENTRIES_KEY = "calendar_event_entries";
const TASK_ENTRIES_KEY = "calendar_task_entries";
// iPhone only: the "Task: …" calendar entry added next to the Reminder, so
// committed tasks also reach Google Calendar. Its own key keeps the
// existing Reminders links exactly as they are.
const TASK_CALENDAR_ENTRIES_KEY = "calendar_task_calendar_entries";

// FP-343: optional fields shared by event and task links.
interface LinkTracking {
  /** What the app last wrote (see eventSnapshot / taskSnapshot). */
  snapshot?: string;
  /** Event end (ISO) when last written: past events that drop off a list are forgotten, not deleted. */
  end?: string;
  /** The entry was deleted by hand: never recreate or update it. */
  gone?: true;
  /** Signed-in user (auth id) who made it; another account's links are left alone. */
  ownerId?: string;
}

export interface CalendarEntryLink extends LinkTracking {
  entryId: string;
  calendarId: string;
}

export interface TaskEntryLink extends LinkTracking {
  entryId: string;
  /** "reminder" = iPhone Reminders; "event" = Android calendar entry. */
  kind: "reminder" | "event";
  calendarId: string | null;
  eventId: string;
}

function createEntryStore<T extends { entryId: string }>(key: string) {
  async function readMap(): Promise<Record<string, T>> {
    try {
      const raw = await AsyncStorage.getItem(key);
      const parsed: unknown = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, T>) : {};
    } catch {
      return {};
    }
  }
  async function writeMap(map: Record<string, T>): Promise<void> {
    await AsyncStorage.setItem(key, JSON.stringify(map));
  }
  return {
    list: readMap,
    async get(id: string): Promise<T | null> {
      const link = (await readMap())[id];
      return link && typeof link.entryId === "string" ? link : null;
    },
    async set(id: string, link: T): Promise<void> {
      const map = await readMap();
      map[id] = link;
      await writeMap(map);
    },
    async remove(id: string): Promise<void> {
      const map = await readMap();
      if (!(id in map)) return;
      delete map[id];
      await writeMap(map);
    },
  };
}

const eventStore = createEntryStore<CalendarEntryLink>(EVENT_ENTRIES_KEY);
const taskStore = createEntryStore<TaskEntryLink>(TASK_ENTRIES_KEY);

export const listEventEntries = eventStore.list;
export const getEventEntry = eventStore.get;
export const setEventEntry = eventStore.set;
export const removeEventEntry = eventStore.remove;

export const listTaskEntries = taskStore.list;
export const getTaskEntry = taskStore.get;
export const setTaskEntry = taskStore.set;
export const removeTaskEntry = taskStore.remove;

const taskCalendarStore = createEntryStore<TaskEntryLink>(TASK_CALENDAR_ENTRIES_KEY);

export type TaskEntryStore = typeof taskStore;

/**
 * Where a committed task goes on this platform, one store per place.
 * iPhone: the Reminder (main task store) and a "Task: …" calendar entry.
 * Android: the "Task: …" calendar entry only (main task store).
 */
export function taskTargets(platformOS: string): { store: TaskEntryStore; kind: TaskEntryLink["kind"] }[] {
  return platformOS === "ios"
    ? [
        { store: taskStore, kind: "reminder" },
        { store: taskCalendarStore, kind: "event" },
      ]
    : [{ store: taskStore, kind: "event" }];
}
