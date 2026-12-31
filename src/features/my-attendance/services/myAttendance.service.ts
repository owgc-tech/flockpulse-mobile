import { apiFetch } from "@/src/lib/api";
import { parseMyAttendance } from "@/src/features/my-attendance/myAttendance";
import type { MyAttendanceItem } from "@/src/features/my-attendance/types";

// FP-336: the caller's own attendance, last 12 months, newest first (sorted by the server).
// The server takes the member from the token; nothing is sent.
export async function listMyAttendance(): Promise<MyAttendanceItem[]> {
  return parseMyAttendance(await apiFetch<unknown>("/api/attendance/mine"));
}
