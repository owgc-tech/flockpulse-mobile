import { supabase } from "@/src/lib/supabase";
import { notifyBillingLocked } from "@/src/features/billing/billingLockedSignal";
import {
  expireSession,
  isSessionExpiring,
  recoverSession,
} from "@/src/features/auth/services/sessionRecovery.service";

// The /api/... routes this hits live in the flockpulse-web Next.js app, a
// separate deployment from this mobile app — unlike EXPO_PUBLIC_SUPABASE_URL,
// there's no existing convention for this in the mobile repo yet (the auth
// DIP only ever talked to Supabase Auth directly). Added here since it's
// required for every call this DIP makes; not present in the DIP itself.
const apiBaseUrl = process.env.EXPO_PUBLIC_API_BASE_URL;

if (!apiBaseUrl) {
  throw new Error(
    "Missing EXPO_PUBLIC_API_BASE_URL. Copy .env.example to .env and fill in values."
  );
}

// MEETING_RESOURCE_CONFLICT's structured conflict payload (DIP-FP-120-mobile)
// — null only for the rare race-condition fallback path, where the server's
// own `message` is displayed as-is instead.
export interface MeetingResourceConflict {
  eventId: string;
  eventName: string;
  startDatetime: string;
  endDatetime: string;
  bookedByName: string;
}

// FP-187-mobile: DELETE /api/members/me's INVALID_STATE_TRANSITION carries
// exactly one of these three (confirmed live against the route handler) —
// mirrors the `conflict` field's own precedent for a different endpoint's
// structured 409 payload, rather than making callers regex-parse `message`.
export class ApiError extends Error {
  code: string;
  status: number;
  conflict: MeetingResourceConflict | null;
  assignedMemberCount: number | null;
  ownedGroupCount: number | null;
  ownedEventCount: number | null;
  // FP-258: true when the caller is the community's only Administrator.
  // False when the server doesn't send it (older server).
  lastAdmin: boolean;

  constructor(
    code: string,
    message: string,
    status: number,
    conflict: MeetingResourceConflict | null = null,
    assignedMemberCount: number | null = null,
    ownedGroupCount: number | null = null,
    ownedEventCount: number | null = null,
    lastAdmin: boolean = false
  ) {
    super(message);
    this.code = code;
    this.status = status;
    this.conflict = conflict;
    this.assignedMemberCount = assignedMemberCount;
    this.ownedGroupCount = ownedGroupCount;
    this.ownedEventCount = ownedEventCount;
    this.lastAdmin = lastAdmin;
  }
}

interface ApiEnvelope<T> {
  data?: T;
  error?: {
    code: string;
    message: string;
    conflict?: MeetingResourceConflict | null;
    assignedMemberCount?: number | null;
    ownedGroupCount?: number | null;
    ownedEventCount?: number | null;
    lastAdmin?: boolean;
  };
}

// FP-206: prevents a hung request (dead/degraded connection) from leaving a
// screen in an infinite loading state with no recourse.
const REQUEST_TIMEOUT_MS = 15000;

function timeoutError(): ApiError {
  return new ApiError(
    "TIMEOUT",
    "This is taking longer than expected. Check your connection and try again.",
    0
  );
}

// FP-206: getSession() takes no arguments — confirmed live against
// @supabase/auth-js's GoTrueClient (no AbortSignal param exists) — so unlike
// the fetch() call below, it can't be bounded via AbortController. It also
// isn't reliably bounded internally: when the stored session has expired,
// __loadSession triggers a token-refresh network call with no timeout of its
// own (confirmed: no AbortController/timeout logic anywhere in auth-js's
// GoTrueClient network path). Promise.race against a rejecting timer is the
// only way to bound it from the outside.
function withTimeout<T>(promise: Promise<T>): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => reject(timeoutError()), REQUEST_TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timeoutId));
}

function sessionEndedError(): ApiError {
  return new ApiError("AUTH_REQUIRED", "No active session.", 401);
}

// Mirrors flockpulse-web's own API shape exactly: Authorization: Bearer
// <access_token> (no cookies anywhere in this API surface), and every
// response is either { data } or { error: { code, message } }.
//
// FP-230: a 401 INVALID_TOKEN (the server uses it for an expired/invalid
// token, a missing tenant claim, and a removed/deactivated member alike —
// deliberately not told apart here) triggers one forced session refresh and
// one retry; if the session is dead, or the retry is rejected again, the user
// is signed out and the auth gate returns them to login.
export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  return request<T>(path, init, false);
}

async function request<T>(path: string, init: RequestInit | undefined, isRetry: boolean): Promise<T> {
  const {
    data: { session },
  } = await withTimeout(supabase.auth.getSession());

  if (!session) {
    throw sessionEndedError();
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
        ...init?.headers,
      },
      signal: controller.signal,
    });
  } catch (err) {
    // FP-206-adj-1: Expo's real fetch implementation throws a FetchError
    // (node_modules/expo/src/winter/fetch/FetchErrors.ts) that never sets
    // .name — confirmed by reading its source — so it inherits the generic
    // "Error" rather than "AbortError" and the previous err.name check never
    // matched. Checking controller.signal.aborted directly asks "did my own
    // timeout fire" instead of relying on a platform's fetch error shape.
    if (controller.signal.aborted) {
      throw timeoutError();
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }

  const body = (await response.json()) as ApiEnvelope<T>;

  if (!response.ok || body.error) {
    const {
      code = "UNKNOWN_ERROR",
      message = "Something went wrong.",
      conflict = null,
      assignedMemberCount = null,
      ownedGroupCount = null,
      ownedEventCount = null,
    } = body.error ?? {};

    if (response.status === 401 && code === "INVALID_TOKEN") {
      // Another request already gave up on this session: don't refresh or
      // sign out again, and don't flash the raw token error on screens that
      // are about to be redirected.
      if (isSessionExpiring()) {
        throw sessionEndedError();
      }

      if (isRetry) {
        await expireSession();
        throw sessionEndedError();
      }

      const outcome = await recoverSession();
      if (outcome === "refreshed") {
        return request<T>(path, init, true);
      }
      if (outcome === "dead") {
        await expireSession();
        throw sessionEndedError();
      }
      // "unknown": timeout / network / 5xx while refreshing — never sign
      // out; surface the same friendly message FP-206 uses (Try Again).
      throw timeoutError();
    }

    // FP-274: a community that became LOCKED while the app was open. Matched
    // by code (not status alone) and still thrown as the same ApiError below.
    if (response.status === 403 && code === "BILLING_LOCKED") notifyBillingLocked();

    throw new ApiError(
      code,
      message,
      response.status,
      conflict,
      assignedMemberCount,
      ownedGroupCount,
      ownedEventCount,
      body.error?.lastAdmin === true
    );
  }

  return body.data as T;
}
