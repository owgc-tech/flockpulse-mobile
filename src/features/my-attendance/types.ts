// FP-336: mirrors the web item from GET /api/attendance/mine (web PR #316).
// Codes are typed as known unions but unknown strings are accepted, so a newer
// server code shows a plain line instead of breaking the view.

export type MyAttendanceStatus =
  | "ATTENDED"
  | "DID_NOT_ATTEND"
  | "PENDING_CONFIRMATION"
  | "NOT_CONFIRMED"
  | (string & {});

export type MyAttendanceSource =
  | "LEADER_CONFIRMED"
  | "LEADER_RECORDED"
  | "SELF_REPORTED"
  | "ADMIN_RECORDED"
  | "NO_REPORT"
  | (string & {});

export interface MyAttendanceItem {
  event_id: string;
  event_name: string;
  start_datetime: string;
  end_datetime: string;
  status: MyAttendanceStatus;
  source: MyAttendanceSource | null;
}
