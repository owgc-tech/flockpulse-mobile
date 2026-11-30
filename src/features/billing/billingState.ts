/**
 * FP-274 (mobile): pure helpers for the "Your community is paused for now"
 * screen. No React or Expo imports, so a plain tsx script can exercise them.
 *
 * The phone never shows prices and has no purchase path. It only reads the
 * community's billing state (GET /api/billing/status) and, when the community
 * is READ_ONLY or LOCKED, shows a friendly screen.
 */

export type BillingState = "FULL" | "GRACE" | "READ_ONLY" | "LOCKED";

export const BILLING_STATUS_PATH = "/api/billing/status";

export const PAUSED_TITLE = "Your community is paused for now";
export const PAUSED_BODY =
  "Your community's subscription needs attention. Please ask your administrator to take a look. Nothing has been lost.";
export const READ_ONLY_NOTE =
  "You can still see your events and your own history. Changes are off until it is sorted out.";
export const READ_ONLY_BUTTON_LINE_1 = "Continue to FlockPulse";
export const READ_ONLY_BUTTON_LINE_2 = "Read-Only";
export const LOCKED_BUTTON = "Sign out";

const KNOWN_STATES: BillingState[] = ["FULL", "GRACE", "READ_ONLY", "LOCKED"];

/**
 * Reads GET /api/billing/status's `{ data: { state } }` response. Accepts the
 * full envelope or the already-unwrapped `{ state }` that apiFetch returns.
 * Anything unknown or malformed counts as FULL, so a surprise never blocks
 * the app.
 */
export function parseBillingState(response: unknown): BillingState {
  if (typeof response !== "object" || response === null) return "FULL";
  const record = response as { state?: unknown; data?: unknown };
  const payload =
    typeof record.data === "object" && record.data !== null ? (record.data as { state?: unknown }) : record;
  const state = payload.state;
  return KNOWN_STATES.includes(state as BillingState) ? (state as BillingState) : "FULL";
}

/** Maps the server's billing refusal codes (403) to a state; anything else is null. */
export function stateFromErrorCode(code: string): "READ_ONLY" | "LOCKED" | null {
  if (code === "BILLING_READ_ONLY") return "READ_ONLY";
  if (code === "BILLING_LOCKED") return "LOCKED";
  return null;
}

// Same shape as apiFetch (which already unwraps the `{ data }` envelope).
export type BillingFetcher = (path: string, init?: RequestInit) => Promise<unknown>;

/**
 * The community's billing state. An older server has no such endpoint (404),
 * and a network problem is transient: both return FULL and never throw, so
 * the member is not blocked from the app.
 */
export async function loadBillingState(fetcher: BillingFetcher): Promise<BillingState> {
  try {
    return parseBillingState(await fetcher(BILLING_STATUS_PATH));
  } catch {
    return "FULL";
  }
}

export function needsPausedScreen(state: BillingState): boolean {
  return state === "READ_ONLY" || state === "LOCKED";
}
