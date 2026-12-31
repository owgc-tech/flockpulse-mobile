import AsyncStorage from "@react-native-async-storage/async-storage";

// FP-176: the Preferences switch "Add accepted events to my calendar".
// Unset (every existing install) means off.
const ADD_EVENTS_KEY = "calendar_add_events_enabled";

export async function getAddEventsEnabled(): Promise<boolean> {
  return (await AsyncStorage.getItem(ADD_EVENTS_KEY)) === "1";
}

export async function setAddEventsEnabled(on: boolean): Promise<void> {
  await AsyncStorage.setItem(ADD_EVENTS_KEY, on ? "1" : "0");
}

// FP-342: the separate switch "Add my committed tasks". Unset means off.
const ADD_TASKS_KEY = "calendar_add_tasks_enabled";

export async function getAddTasksEnabled(): Promise<boolean> {
  return (await AsyncStorage.getItem(ADD_TASKS_KEY)) === "1";
}

export async function setAddTasksEnabled(on: boolean): Promise<void> {
  await AsyncStorage.setItem(ADD_TASKS_KEY, on ? "1" : "0");
}
