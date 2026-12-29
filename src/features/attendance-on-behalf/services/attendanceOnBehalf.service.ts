import { apiFetch } from "@/src/lib/api";
import { buildOnBehalfBody } from "@/src/features/attendance-on-behalf/onBehalf";
import type {
  OnBehalfResult,
  OnBehalfStatus,
  PendingOnBehalfRow,
} from "@/src/features/attendance-on-behalf/types";

// FP-334: members this Leader (assigned) or Admin-tier user (anyone) can still
// record. The server decides who is listed.
export async function listPendingOnBehalf(): Promise<PendingOnBehalfRow[]> {
  return apiFetch<PendingOnBehalfRow[]>("/api/attendance/on-behalf/pending");
}

export async function recordAttendanceOnBehalf(args: {
  eventId: string;
  memberId: string;
  status: OnBehalfStatus;
  reason?: string;
}): Promise<OnBehalfResult> {
  return apiFetch<OnBehalfResult>("/api/attendance/on-behalf", {
    method: "POST",
    body: JSON.stringify(buildOnBehalfBody(args)),
  });
}
