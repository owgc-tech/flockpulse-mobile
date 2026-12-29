/**
 * FP-333 (mobile) — hide/unhide feedback comments: standalone checks
 *
 * No test runner exists in this repo, so this is a plain script. The real
 * helpers and service functions are imported; only "@/src/lib/api" is stubbed
 * with a recording mock (same pattern as test-fp222-mobile-indicators.ts).
 * It does NOT render the Board screen.
 *
 * Run:  npx tsx scripts/test-fp333-mobile.ts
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

// ---------------------------------------------------------------- fixtures
const makeStats = (): any => ({
  attendance: { expected_count: 5, attended_count: 3, did_not_attend_count: 1, did_not_self_report_count: 1, percent: 60 },
  rsvp: { yes_count: 3, no_count: 1, tentative_count: 0, no_response_count: 1 },
  rating: {
    average: 4,
    rounded: 4,
    rating_count: 3,
    breakdown: [{ star: 5, count: 1 }, { star: 4, count: 1 }, { star: 3, count: 1 }],
    feedback: [
      { id: "f1", star_rating: 5, feedback: "a", hidden: false },
      { id: "f2", star_rating: 4, feedback: "b", hidden: false },
      { id: "f3", star_rating: 3, feedback: "c", hidden: true },
    ],
  },
});

async function main() {
  const {
    isAdminTierRole,
    canModerateEntry,
    setEntryHidden,
    moderationErrorMessage,
  } = await import("../src/features/dashboard/feedbackModeration");
  const service = await import("../src/features/dashboard/services/dashboard.service");

  console.log("\n=== isAdminTierRole");
  for (const role of ["ADMIN", "SR_COORDINATOR", "COORDINATOR", "COMMUNITY_SERVANT"]) {
    check(`${role} -> true`, isAdminTierRole(role) === true);
  }
  for (const role of ["LEADER", "PASTORAL_LEADER", "MEMBER", undefined, null, ""]) {
    check(`${JSON.stringify(role) ?? "undefined"} -> false`, isAdminTierRole(role) === false);
  }

  console.log("\n=== canModerateEntry");
  check("Admin tier, entry with id -> true", canModerateEntry("COORDINATOR", { id: "f1" }) === true);
  check("Admin tier, entry without id -> false", canModerateEntry("ADMIN", {}) === false);
  check("Leader, entry with id -> false", canModerateEntry("LEADER", { id: "f1" }) === false);
  check("Member, entry with id -> false", canModerateEntry("MEMBER", { id: "f1" }) === false);

  console.log("\n=== setEntryHidden");
  const input = makeStats();
  const snapshot = JSON.stringify(input);
  const hidden = setEntryHidden(input, "f2", true);
  const expected = makeStats();
  expected.rating.feedback[1].hidden = true;
  check("only the matching entry flips; order and every number unchanged", eq(hidden, expected));
  check("returns a new object", hidden !== input && hidden.rating !== input.rating);
  check("input not mutated", JSON.stringify(input) === snapshot);
  check("unhide flips back", eq(setEntryHidden(input, "f3", false).rating.feedback.map((e: any) => e.hidden), [false, false, false]));
  check("unknown id -> the input itself", setEntryHidden(input, "nope", true) === input);
  const announcement: any = { announcement: { acknowledged_count: 1 } };
  check("stats with no rating (announcement) -> the input itself", setEntryHidden(announcement, "f1", true) === announcement);

  console.log("\n=== moderationErrorMessage");
  check(
    "NOT_FOUND_IN_TENANT -> gone message",
    moderationErrorMessage({ code: "NOT_FOUND_IN_TENANT", message: "Feedback not found" }) === "That comment no longer exists."
  );
  for (const err of [{ code: "FORBIDDEN_ROLE", message: "Requires ADMIN or higher" }, new TypeError("Network request failed"), null]) {
    check(
      `${(err as any)?.message ?? "null"} -> friendly line, no raw text`,
      moderationErrorMessage(err) === "Could not update that comment. Please try again."
    );
  }

  console.log("\n=== service requests");
  await service.getDashboardStats("e1");
  check("default URL unchanged", apiCalls[0].path === "/api/reports/dashboard/stats?event_id=e1", apiCalls[0].path);
  await service.getDashboardStats("e1", { includeHidden: false });
  check("includeHidden false -> URL unchanged", apiCalls[1].path === "/api/reports/dashboard/stats?event_id=e1", apiCalls[1].path);
  await service.getDashboardStats("e1", { includeHidden: true });
  check(
    "includeHidden true -> &include_hidden=true",
    apiCalls[2].path === "/api/reports/dashboard/stats?event_id=e1&include_hidden=true",
    apiCalls[2].path
  );
  apiResult = { id: "f1", hidden: true, changed: true };
  const result = await service.setFeedbackHidden("f1", true);
  const call = apiCalls[3];
  check("PATCH path", call.path === "/api/event-feedback/f1", call.path);
  check("PATCH method", call.init?.method === "PATCH");
  check('PATCH body is {"hidden":true}', call.init?.body === '{"hidden":true}', String(call.init?.body));
  check("returns the parsed data", eq(result, { id: "f1", hidden: true, changed: true }));

  console.log("\n=== older server");
  const old: { id?: string; feedback: string }[] = [{ feedback: "a" }, { feedback: "b" }];
  check("entries without id get no controls, even for Admin", old.every((e) => !canModerateEntry("ADMIN", e)));

  console.log(`\n${passed}/${passed + failed} checks passed${failed ? "  (" + failed + " FAILED)" : ""}`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error("TEST SCRIPT ERROR", e); process.exit(1); });
