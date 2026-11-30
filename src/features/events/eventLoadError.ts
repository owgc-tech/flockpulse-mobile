/**
 * FP-244 (mobile): decides what the Event Detail screen shows when loading
 * the event fails. No React or Expo imports, so a plain tsx script can run it.
 *
 * Deliberately duck-typed on `status` and `code` rather than `instanceof
 * ApiError`: importing ApiError would pull in api.ts and the Supabase client.
 * A billing 403 (BILLING_READ_ONLY / BILLING_LOCKED) is matched by code, never
 * by status alone, so it can never be mistaken for "not available to you".
 */

export type EventLoadFailure = "forbidden" | "not-found" | "retry";

export const EVENT_FORBIDDEN_MESSAGE = "This event isn't available to you.";
export const EVENT_NOT_FOUND_MESSAGE = "This event no longer exists.";

export function classifyEventLoadError(err: unknown): EventLoadFailure {
  if (!(err instanceof Error)) return "retry";
  const { status, code } = err as Error & { status?: unknown; code?: unknown };
  if (status === 403 && code === "FORBIDDEN_SCOPE") return "forbidden";
  if (status === 404) return "not-found";
  return "retry";
}
