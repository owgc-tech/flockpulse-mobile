/**
 * FP-334 (mobile) — record attendance for a member: standalone checks
 *
 * No test runner exists in this repo, so this is a plain script. The real
 * helpers and service functions are imported; only "@/src/lib/api" is stubbed
 * with a recording mock (same pattern as test-fp333-mobile.ts).
 * It does NOT render any screen.
 *
 * Run:  npx tsx scripts/test-fp334-mobile.ts
 */

declare const require: (id: string) => any;
const Module = require("module");

// ---------------------------------------------------------------- stubs
type ApiCall = { path: string; init?: RequestInit };
const apiCalls: ApiCall[] = [];
let apiResult: unknown = undefined;

const stubs: Record<string, unknown> = {
  "@/src/lib/api": {
    apiFetch: async (path: string, init?: RequestInit) => {
      apiCalls.push({ path, init });
      return apiResult;
    },
  },
};
const mod = Module as { _load: (request: string, ...rest: unknown[]) => unknown };
const originalLoad = mod._load;
mod._load = function (request: string, ...rest: unknown[]) {
  if (request in stubs) return stubs[request];
  return originalLoad.call(this, request, ...rest);
};

let passed = 0;
let failed = 0;
function check(label: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log(`  PASS  ${label}`); }
  else { failed++; console.log(`  FAIL  ${label}${detail ? "  -> " + detail : ""}`); }
}
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const RECORDED = "Attendance for this event has already been recorded.";
const GENERIC = "Could not save. Please try again.";

const row = (eventId: string, memberId: string, last: string): any => ({
  event_id: eventId,
  event_name: `Event ${eventId}`,
  event_start_datetime: "2026-12-28T18:00:00Z",
  event_end_datetime: "2026-12-28T20:00:00Z",
  event_location_name: eventId === "e2" ? "Hall" : null,
  member_id: memberId,
  member_first_name: "A",
  member_last_name: last,
});

async function main() {
  const h = await import("../src/features/attendance-on-behalf/onBehalf");
  const service = await import("../src/features/attendance-on-behalf/services/attendanceOnBehalf.service");

  console.log("\n=== service requests");
  apiResult = [row("e1", "m1", "Z")];
  const listed = await service.listPendingOnBehalf();
  check("GET path", apiCalls[0].path === "/api/attendance/on-behalf/pending", apiCalls[0].path);
  check("GET sends no init", apiCalls[0].init === undefined);
  check("returns the parsed data", eq(listed, apiResult));

  apiResult = { attendance_id: "a1", version: 1, confirmed_at: "2026-12-29T00:00:00Z" };
  const result = await service.recordAttendanceOnBehalf({ eventId: "e1", memberId: "m1", status: "ATTENDED", reason: "typed earlier" });
  check("POST path", apiCalls[1].path === "/api/attendance/on-behalf", apiCalls[1].path);
  check("POST method", apiCalls[1].init?.method === "POST");
  check(
    "Attended body has no reason key",
    apiCalls[1].init?.body === '{"event_id":"e1","member_id":"m1","attendance_status":"ATTENDED"}',
    String(apiCalls[1].init?.body)
  );
  check("returns the parsed result", eq(result, apiResult));
  await service.recordAttendanceOnBehalf({ eventId: "e1", memberId: "m1", status: "DID_NOT_ATTEND", reason: "  Unwell \n" });
  check(
    "Did Not Attend body carries the trimmed reason",
    apiCalls[2].init?.body === '{"event_id":"e1","member_id":"m1","attendance_status":"DID_NOT_ATTEND","reason":"Unwell"}',
    String(apiCalls[2].init?.body)
  );

  console.log("\n=== validateOnBehalfInput");
  check("absent, blank -> reason required", h.validateOnBehalfInput("DID_NOT_ATTEND", "") === "Please give a reason.");
  check("absent, whitespace -> reason required", h.validateOnBehalfInput("DID_NOT_ATTEND", "  \n ") === "Please give a reason.");
  check("absent, 1000 characters -> ok", h.validateOnBehalfInput("DID_NOT_ATTEND", "x".repeat(1000)) === null);
  check("absent, 1001 characters -> too long", h.validateOnBehalfInput("DID_NOT_ATTEND", "x".repeat(1001)) === "The reason is too long.");
  check("attended, no reason -> ok", h.validateOnBehalfInput("ATTENDED", "") === null);
  check("constants", h.ALREADY_RECORDED_MESSAGE === RECORDED && h.REASON_MAX_LENGTH === 1000);

  console.log("\n=== isClosedErrorCode");
  for (const code of ["CONFIRMATION_NOT_ALLOWED", "ATTENDANCE_NOT_OPEN", "SELF_REPORT_NOT_OPEN", "FORBIDDEN_SCOPE", "NOT_FOUND"]) {
    check(`${code} -> true`, h.isClosedErrorCode(code) === true);
  }
  for (const code of ["VALIDATION_ERROR", "TIMEOUT", "UNKNOWN_ERROR", undefined]) {
    check(`${code} -> false`, h.isClosedErrorCode(code) === false);
  }

  console.log("\n=== onBehalfErrorMessage");
  check("closed code -> server message", h.onBehalfErrorMessage({ code: "CONFIRMATION_NOT_ALLOWED", message: RECORDED }) === RECORDED);
  check("TIMEOUT -> its own message", h.onBehalfErrorMessage({ code: "TIMEOUT", message: "Slow." }) === "Slow.");
  check("known code, empty message -> generic", h.onBehalfErrorMessage({ code: "NOT_FOUND", message: "" }) === GENERIC);
  check("unknown code -> generic", h.onBehalfErrorMessage({ code: "UNKNOWN_ERROR", message: "raw" }) === GENERIC);
  check("object with no code -> generic", h.onBehalfErrorMessage(new TypeError("Network request failed")) === GENERIC);
  check("plain string -> generic", h.onBehalfErrorMessage("boom") === GENERIC);
  check("null -> generic", h.onBehalfErrorMessage(null) === GENERIC);

  console.log("\n=== selfReportClosedMessage");
  check("server message", h.selfReportClosedMessage({ message: "Server says." }) === "Server says.");
  check("empty message -> already recorded", h.selfReportClosedMessage({ message: "" }) === RECORDED);
  check("missing message -> already recorded", h.selfReportClosedMessage({}) === RECORDED);

  console.log("\n=== groupByEvent / rowKey");
  const rows = [row("e2", "m2", "Zed"), row("e2", "m1", "Abe"), row("e1", "m1", "Abe")];
  const groups = h.groupByEvent(rows);
  check("two events, server order kept", eq(groups.map((g) => g.event_id), ["e2", "e1"]));
  check("members not re-sorted", eq(groups[0].data.map((r) => r.member_id), ["m2", "m1"]));
  check("header fields carried", groups[0].event_location_name === "Hall" && groups[0].event_name === "Event e2" && groups[1].event_location_name === null);
  check("same member in two events -> two rowKeys", h.rowKey(rows[1]) === "e2:m1" && h.rowKey(rows[2]) === "e1:m1");
  check("empty -> no groups", h.groupByEvent([]).length === 0);

  console.log(`\n${passed}/${passed + failed} checks passed${failed ? "  (" + failed + " FAILED)" : ""}`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error("TEST SCRIPT ERROR", e); process.exit(1); });
