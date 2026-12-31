// FP-336: pure helpers for the My Attendance view. No React Native imports.
import type { MyAttendanceItem } from "@/src/features/my-attendance/types";

/** Keeps only well-formed rows; anything that is not an array gives []. */
export function parseMyAttendance(data: unknown): MyAttendanceItem[] {
  if (!Array.isArray(data)) return [];
  const out: MyAttendanceItem[] = [];
  for (const raw of data) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    if (typeof r.event_id !== "string" || typeof r.event_name !== "string" || typeof r.start_datetime !== "string") {
      continue;
    }
    out.push({
      event_id: r.event_id,
      event_name: r.event_name,
      start_datetime: r.start_datetime,
      end_datetime: typeof r.end_datetime === "string" ? r.end_datetime : r.start_datetime,
      status: typeof r.status === "string" ? r.status : "",
      source: typeof r.source === "string" ? r.source : null,
    });
  }
  return out;
}

const STATUS_TEXT: Record<string, string> = {
  ATTENDED: "Attended",
  DID_NOT_ATTEND: "Did not attend",
  PENDING_CONFIRMATION: "Waiting for your Leader to confirm",
  NOT_CONFIRMED: "Not confirmed by your Leader",
};

const SOURCE_TEXT: Record<string, string> = {
  LEADER_CONFIRMED: "confirmed by your Leader",
  LEADER_RECORDED: "recorded by your Leader",
  SELF_REPORTED: "you reported",
  ADMIN_RECORDED: "recorded by an Admin",
  NO_REPORT: "no report was made",
};

/** The status line under an event, e.g. "Attended · confirmed by your Leader". Never a name. */
export function myAttendanceLine(status: string, source: string | null): string {
  const statusText = Object.prototype.hasOwnProperty.call(STATUS_TEXT, status) ? STATUS_TEXT[status] : "";
  if (status !== "ATTENDED" && status !== "DID_NOT_ATTEND") return statusText;
  const sourceText = source && Object.prototype.hasOwnProperty.call(SOURCE_TEXT, source) ? SOURCE_TEXT[source] : "";
  return sourceText ? `${statusText} · ${sourceText}` : statusText;
}
