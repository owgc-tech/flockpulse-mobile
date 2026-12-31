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
export type LegacyCalendarModule = typeof import("expo-calendar/legacy");

/** Native module name registered by expo-calendar's default (non-legacy) API. */
export const CALENDAR_NATIVE_MODULE = "CalendarNext";
/** FP-342: native module name of expo-calendar's legacy API (iOS and Android). */
export const LEGACY_CALENDAR_NATIVE_MODULE = "ExpoCalendar";

let cached: CalendarModule | null | undefined;
let cachedLegacy: LegacyCalendarModule | null | undefined;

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

/**
 * FP-342: the legacy API is used only for iPhone Reminders, because only
 * createReminderAsync(null, …) reaches the default Reminders list.
 */
export function getLegacyCalendarModule(): LegacyCalendarModule | null {
  if (cachedLegacy !== undefined) return cachedLegacy;
  try {
    if (isRunningInExpoGo() || !requireOptionalNativeModule(LEGACY_CALENDAR_NATIVE_MODULE)) {
      cachedLegacy = null;
    } else {
      cachedLegacy = require("expo-calendar/legacy") as LegacyCalendarModule;
    }
  } catch (err) {
    console.warn("[calendar] legacy module not available", err);
    cachedLegacy = null;
  }
  return cachedLegacy;
}
