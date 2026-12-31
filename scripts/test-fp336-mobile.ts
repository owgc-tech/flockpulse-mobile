/**
 * FP-336 (mobile) — My Attendance: standalone checks
 *
 * No test runner exists in this repo, so this is a plain script. The real
 * helpers and service are imported; only "@/src/lib/api" is stubbed with a
 * recording mock (same pattern as test-fp334-mobile.ts). It does NOT render
 * any screen.
 *
 * Run:  npx tsx scripts/test-fp336-mobile.ts
 */

declare const require: (id: string) => any;
const Module = require("module");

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

const item = (id: string, status: string, source: string | null) => ({
  event_id: id,
  event_name: `Event ${id}`,
  start_datetime: "2026-12-20T18:00:00Z",
  end_datetime: "2026-12-20T20:00:00Z",
  status,
  source,
});

async function main() {
  const h = await import("../src/features/my-attendance/myAttendance");
  const service = await import("../src/features/my-attendance/services/myAttendance.service");

  console.log("\n=== service request");
  apiResult = [item("e2", "ATTENDED", "LEADER_CONFIRMED"), item("e1", "DID_NOT_ATTEND", "NO_REPORT")];
  const listed = await service.listMyAttendance();
  check("GET path", apiCalls[0].path === "/api/attendance/mine", apiCalls[0].path);
  check("GET sends no init (no body, no params)", apiCalls[0].init === undefined);
  check("returns the rows in server order", eq(listed, apiResult));

  console.log("\n=== parseMyAttendance");
  check("null -> []", eq(h.parseMyAttendance(null), []));
  check("object -> []", eq(h.parseMyAttendance({ data: [] }), []));
  check("string -> []", eq(h.parseMyAttendance("<html>404</html>"), []));
  const parsed = h.parseMyAttendance([
    item("ok", "ATTENDED", null),
    null,
    "x",
    { event_id: 1, event_name: "n", start_datetime: "s" },
    { event_id: "a", start_datetime: "s" },
    { event_id: "b", event_name: "n" },
    { event_id: "c", event_name: "n", start_datetime: "s", status: 7, source: 9 },
  ]);
  check("junk rows dropped, good rows kept", eq(parsed.map((r) => r.event_id), ["ok", "c"]));
  check("non-string status/source become '' and null", parsed[1].status === "" && parsed[1].source === null);
  check("missing end time falls back to start", parsed[1].end_datetime === "s");
  check("no extra keys are kept",
    eq(Object.keys(h.parseMyAttendance([{ ...item("k", "ATTENDED", null), leader_note: "secret" }])[0]).sort(),
      ["end_datetime", "event_id", "event_name", "source", "start_datetime", "status"]));

  console.log("\n=== myAttendanceLine");
  const L = h.myAttendanceLine;
  const cases: [string, string | null, string][] = [
    ["ATTENDED", "LEADER_CONFIRMED", "Attended · confirmed by your Leader"],
    ["DID_NOT_ATTEND", "LEADER_CONFIRMED", "Did not attend · confirmed by your Leader"],
    ["ATTENDED", "LEADER_RECORDED", "Attended · recorded by your Leader"],
    ["DID_NOT_ATTEND", "LEADER_RECORDED", "Did not attend · recorded by your Leader"],
    ["DID_NOT_ATTEND", "SELF_REPORTED", "Did not attend · you reported"],
    ["ATTENDED", "ADMIN_RECORDED", "Attended · recorded by an Admin"],
    ["DID_NOT_ATTEND", "ADMIN_RECORDED", "Did not attend · recorded by an Admin"],
    ["DID_NOT_ATTEND", "NO_REPORT", "Did not attend · no report was made"],
    ["ATTENDED", null, "Attended"],
    ["DID_NOT_ATTEND", "SOMETHING_NEW", "Did not attend"],
    ["PENDING_CONFIRMATION", "SELF_REPORTED", "Waiting for your Leader to confirm"],
    ["NOT_CONFIRMED", "SELF_REPORTED", "Not confirmed by your Leader"],
    ["PENDING_CONFIRMATION", null, "Waiting for your Leader to confirm"],
    ["SOMETHING_NEW", "LEADER_CONFIRMED", ""],
    ["", null, ""],
    ["toString", "constructor", ""],
  ];
  for (const [status, source, expected] of cases) {
    const got = L(status, source);
    check(`${status || "(empty)"} + ${source ?? "null"} -> "${expected}"`, got === expected, got);
  }

  console.log(`\n${passed}/${passed + failed} checks passed${failed ? "  (" + failed + " FAILED)" : ""}`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error("TEST SCRIPT ERROR", e); process.exit(1); });
