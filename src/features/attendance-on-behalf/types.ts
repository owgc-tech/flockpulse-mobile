// FP-334: mirrors flockpulse-web's attendance-on-behalf.types.ts (web PR #307).

export type OnBehalfStatus = "ATTENDED" | "DID_NOT_ATTEND";

export interface PendingOnBehalfRow {
  event_id: string;
  event_name: string;
  event_start_datetime: string;
  event_end_datetime: string;
  event_location_name: string | null;
  member_id: string;
  member_first_name: string;
  member_last_name: string;
}

export interface OnBehalfResult {
  attendance_id: string;
  version: number;
  confirmed_at: string;
}
