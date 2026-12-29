// FP-334: pure helpers for recording attendance on a member's behalf. No React
// and no ApiError import, so it runs under plain tsx; errors are duck-typed.
import type { OnBehalfStatus, PendingOnBehalfRow } from "@/src/features/attendance-on-behalf/types";

export const ALREADY_RECORDED_MESSAGE = "Attendance for this event has already been recorded.";
export const REASON_MAX_LENGTH = 1000;

const GENERIC_ERROR_MESSAGE = "Could not save. Please try again.";

// Retrying cannot help with these; the row should be dismissed.
const CLOSED_ERROR_CODES: readonly string[] = [
  "CONFIRMATION_NOT_ALLOWED",
  "ATTENDANCE_NOT_OPEN",
  "SELF_REPORT_NOT_OPEN",
  "FORBIDDEN_SCOPE",
  "NOT_FOUND",
];

export function validateOnBehalfInput(status: OnBehalfStatus, reason: string): string | null {
  const trimmed = reason.trim();
  if (status === "DID_NOT_ATTEND" && !trimmed) return "Please give a reason.";
  if (trimmed.length > REASON_MAX_LENGTH) return "The reason is too long.";
  return null;
}

export function buildOnBehalfBody({
  eventId,
  memberId,
  status,
  reason,
}: {
  eventId: string;
  memberId: string;
  status: OnBehalfStatus;
  reason?: string;
}): { event_id: string; member_id: string; attendance_status: OnBehalfStatus; reason?: string } {
  const body = { event_id: eventId, member_id: memberId, attendance_status: status };
  return status === "DID_NOT_ATTEND" ? { ...body, reason: (reason ?? "").trim() } : body;
}

export function isClosedErrorCode(code: unknown): boolean {
  return typeof code === "string" && CLOSED_ERROR_CODES.includes(code);
}

function errorField(err: unknown, field: "code" | "message"): string | null {
  if (typeof err !== "object" || err === null) return null;
  const value = (err as Record<string, unknown>)[field];
  return typeof value === "string" && value ? value : null;
}

// Passes the server's message through only for codes known to carry one meant
// for people. Never a raw error.
export function onBehalfErrorMessage(err: unknown): string {
  const code = errorField(err, "code");
  if (code !== "TIMEOUT" && !isClosedErrorCode(code)) return GENERIC_ERROR_MESSAGE;
  return errorField(err, "message") ?? GENERIC_ERROR_MESSAGE;
}

export function selfReportClosedMessage(err: unknown): string {
  return errorField(err, "message") ?? ALREADY_RECORDED_MESSAGE;
}

export interface OnBehalfEventGroup {
  event_id: string;
  event_name: string;
  event_start_datetime: string;
  event_end_datetime: string;
  event_location_name: string | null;
  data: PendingOnBehalfRow[];
}

// Keeps the server's order of events and members; does not re-sort.
export function groupByEvent(rows: PendingOnBehalfRow[]): OnBehalfEventGroup[] {
  const groups = new Map<string, OnBehalfEventGroup>();
  for (const row of rows) {
    let group = groups.get(row.event_id);
    if (!group) {
      group = {
        event_id: row.event_id,
        event_name: row.event_name,
        event_start_datetime: row.event_start_datetime,
        event_end_datetime: row.event_end_datetime,
        event_location_name: row.event_location_name,
        data: [],
      };
      groups.set(row.event_id, group);
    }
    group.data.push(row);
  }
  return [...groups.values()];
}

export function rowKey(row: { event_id: string; member_id: string }): string {
  return `${row.event_id}:${row.member_id}`;
}
