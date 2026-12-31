/**
 * FP-341 — the only place in the app that loads `expo-calendar`.
 *
 * The calendar module is native. Phones on a build without it (the 1.0.0
 * store build, or Expo Go, where expo-calendar only ships a throwing stub)
 * must never crash because of calendar code. So every calendar call goes
 * through getCalendarModule(), which returns null when the module is not
 * available, and the callers treat null as "calendar not available".
 *
 * No permission is requested here.
 */
import { isRunningInExpoGo, requireOptionalNativeModule } from "expo";

export type CalendarModule = typeof import("expo-calendar");

/** Native module name registered by expo-calendar's default (non-legacy) API. */
export const CALENDAR_NATIVE_MODULE = "CalendarNext";

let cached: CalendarModule | null | undefined;

export function getCalendarModule(): CalendarModule | null {
  if (cached !== undefined) return cached;
  cached = loadCalendarModule();
  return cached;
}

export function isCalendarAvailable(): boolean {
  return getCalendarModule() !== null;
}

function loadCalendarModule(): CalendarModule | null {
  try {
    if (isRunningInExpoGo()) return null;
    if (!requireOptionalNativeModule(CALENDAR_NATIVE_MODULE)) return null;
    return require("expo-calendar") as CalendarModule;
  } catch (err) {
    console.warn("[calendar] module not available", err);
    return null;
  }
}
