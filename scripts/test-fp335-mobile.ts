/**
 * FP-335 (mobile) — feedback on/off switch: standalone checks
 *
 * No test runner exists in this repo, so this is a plain script. The real
 * helpers and service functions are imported; "@/src/lib/api" is stubbed with a
 * recording mock (same pattern as test-fp334-mobile.ts), and "react-native" is
 * stubbed because events.service reaches it through events/utils.
 * It does NOT render any screen.
 *
 * Run:  npx tsx scripts/test-fp335-mobile.ts
 */

declare const require: (id: string) => any;
const Module = require("module");

// ---------------------------------------------------------------- stubs
type ApiCall = { path: string; init?: RequestInit };
const apiCalls: ApiCall[] = [];
let apiResult: unknown = undefined;

class ApiError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

const stubs: Record<string, unknown> = {
  "react-native": { Linking: {}, Platform: { OS: "ios" } },
  "@/src/lib/api": {
    ApiError,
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

async function main() {
  const h = await import("../src/features/events/feedbackSwitch");
  const tenant = await import("../src/features/tenant/services/tenant.service");
  const events = await import("../src/features/events/services/events.service");

  console.log("\n=== showFeedbackSwitch");
  const show = (communityFeedbackEnabled: any, isAnnouncement: boolean) =>
    h.showFeedbackSwitch({ communityFeedbackEnabled, isAnnouncement });
  check("community on -> shown", show(true, false) === true);
  check("community off -> hidden", show(false, false) === false);
  check("community undefined (older server) -> hidden", show(undefined, false) === false);
  check("community null -> hidden", show(null, false) === false);
  check("Announcement -> hidden", show(true, true) === false);

  console.log("\n=== feedbackFieldForCreate");
  check("shown and off -> sends false", eq(h.feedbackFieldForCreate({ show: true, value: false }), { feedbackEnabled: false }));
  check("shown and on -> sends nothing", eq(h.feedbackFieldForCreate({ show: true, value: true }), {}));
  check("hidden and off -> sends nothing", eq(h.feedbackFieldForCreate({ show: false, value: false }), {}));

  console.log("\n=== feedbackFieldForEdit");
  const edit = (s: boolean, value: boolean, initial: boolean) => h.feedbackFieldForEdit({ show: s, value, initial });
  check("turned off -> sends false", eq(edit(true, false, true), { feedbackEnabled: false }));
  check("turned on -> sends true", eq(edit(true, true, false), { feedbackEnabled: true }));
  check("unchanged on -> nothing", eq(edit(true, true, true), {}));
  check("unchanged off -> nothing", eq(edit(true, false, false), {}));
  check("hidden, changed -> nothing", eq(edit(false, false, true), {}));

  console.log("\n=== isFeedbackAsked");
  check("missing -> asked", h.isFeedbackAsked({}) === true);
  check("null -> asked", h.isFeedbackAsked({ feedback_enabled: null as any }) === true);
  check("true -> asked", h.isFeedbackAsked({ feedback_enabled: true }) === true);
  check("false -> not asked", h.isFeedbackAsked({ feedback_enabled: false }) === false);

  console.log("\n=== isFeedbackOffRefusal");
  check("message constant", h.FEEDBACK_OFF_MESSAGE === "Feedback is turned off for this event.");
  check("the real refusal", h.isFeedbackOffRefusal(new ApiError("VALIDATION_ERROR", h.FEEDBACK_OFF_MESSAGE)) === true);
  check("another VALIDATION_ERROR", h.isFeedbackOffRefusal(new ApiError("VALIDATION_ERROR", "reason is required")) === false);
  check("same message, other code", h.isFeedbackOffRefusal(new ApiError("NOT_FOUND", h.FEEDBACK_OFF_MESSAGE)) === false);
  check("plain Error (no code)", h.isFeedbackOffRefusal(new Error(h.FEEDBACK_OFF_MESSAGE)) === false);
  check("string and null", h.isFeedbackOffRefusal("Feedback is turned off") === false && h.isFeedbackOffRefusal(null) === false);

  console.log("\n=== hasRatingCard");
  const rating = { average: null, rounded: null, rating_count: 0, breakdown: [], feedback: [] };
  check("with rating", h.hasRatingCard({ rating }) === true);
  check("without rating", h.hasRatingCard({}) === false);

  console.log("\n=== services");
  apiResult = { name: "C", feedback_enabled: false };
  const off = await tenant.fetchTenantSettings();
  check("settings path", apiCalls[0].path === "/api/tenant/settings", apiCalls[0].path);
  check("feedback_enabled passed through", off.feedback_enabled === false);
  apiResult = { name: "C" };
  check("older server: field stays absent", !("feedback_enabled" in (await tenant.fetchTenantSettings())));

  apiResult = { id: "ev1" };
  const last = () => JSON.parse(String(apiCalls[apiCalls.length - 1].init?.body));
  const createInput = { eventTypeId: "t1", name: "N", startDatetime: "2027-01-01T00:00:00Z" };
  await events.createEvent({ ...createInput, ...h.feedbackFieldForCreate({ show: true, value: false }) });
  check("createEvent forwards feedbackEnabled false", last().feedbackEnabled === false);
  await events.createEvent(createInput);
  check("createEvent omits it when not given", !("feedbackEnabled" in last()));

  const updateInput: any = { name: "N", guestsAllowed: false };
  await events.updateEvent("ev1", { ...updateInput, ...edit(true, true, false) });
  check("updateEvent forwards feedbackEnabled true", last().feedbackEnabled === true);
  check("updateEvent method", apiCalls[apiCalls.length - 1].init?.method === "PATCH");
  await events.updateEvent("ev1", { ...updateInput, ...edit(true, true, true) });
  check("updateEvent omits it when unchanged", !("feedbackEnabled" in last()));

  console.log(`\n${passed}/${passed + failed} checks passed${failed ? "  (" + failed + " FAILED)" : ""}`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error("TEST SCRIPT ERROR", e); process.exit(1); });
