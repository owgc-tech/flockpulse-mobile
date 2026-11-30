/**
 * FP-274 (mobile) — community-paused screen: standalone checks
 *
 * No test runner exists in this repo, so this is a plain script (run with
 * `npx tsx scripts/test-fp274-billing.ts`). It exercises the real pure helpers
 * and the real load logic with mocked fetchers (apiFetch itself pulls in the
 * Supabase client, so the service file is only bound to it), and greps the
 * signal, api.ts, layout and screen.
 *
 * NOT covered here: no device run, no rendering, no hosted server, no real
 * web gate (PR #263), so the screen layout, one-screen fit, dark mode and
 * large text sizes are untested.
 */
declare const require: (id: string) => any;
declare const process: { cwd(): string; exit(code: number): never };
const fs = require("fs");
const path = require("path");
const {
  parseBillingState,
  stateFromErrorCode,
  loadBillingState,
  needsPausedScreen,
  BILLING_STATUS_PATH,
  PAUSED_TITLE,
  PAUSED_BODY,
  READ_ONLY_NOTE,
  READ_ONLY_BUTTON_LINE_1,
  READ_ONLY_BUTTON_LINE_2,
  LOCKED_BUTTON,
} = require("../src/features/billing/billingState");
const { notifyBillingLocked, subscribeToBillingLocked } = require("../src/features/billing/billingLockedSignal");

let passed = 0;
let failed = 0;
function check(label: string, ok: boolean) {
  if (ok) {
    passed++;
    console.log(`  PASS  ${label}`);
  } else {
    failed++;
    console.log(`  FAIL  ${label}`);
  }
}
const read = (p: string): string => fs.readFileSync(path.join(process.cwd(), p), "utf8");

// Same fields as api.ts's ApiError (importing it would pull in the Supabase client).
class FakeApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

async function main() {
  console.log("parseBillingState");
  check("FULL (unwrapped)", parseBillingState({ state: "FULL" }) === "FULL");
  check("GRACE (unwrapped)", parseBillingState({ state: "GRACE" }) === "GRACE");
  check("READ_ONLY (unwrapped)", parseBillingState({ state: "READ_ONLY" }) === "READ_ONLY");
  check("LOCKED (unwrapped)", parseBillingState({ state: "LOCKED" }) === "LOCKED");
  check("READ_ONLY (envelope)", parseBillingState({ data: { state: "READ_ONLY" } }) === "READ_ONLY");
  check("LOCKED (envelope)", parseBillingState({ data: { state: "LOCKED" } }) === "LOCKED");
  check("unknown state -> FULL", parseBillingState({ state: "PAST_DUE" }) === "FULL");
  check("lowercase state -> FULL", parseBillingState({ state: "locked" }) === "FULL");
  check("state not a string -> FULL", parseBillingState({ state: 5 }) === "FULL");
  check("empty object -> FULL", parseBillingState({}) === "FULL");
  check("null -> FULL", parseBillingState(null) === "FULL");
  check("undefined -> FULL", parseBillingState(undefined) === "FULL");
  check("string -> FULL", parseBillingState("LOCKED") === "FULL");
  check("data is null -> FULL", parseBillingState({ data: null }) === "FULL");

  console.log("stateFromErrorCode");
  check("BILLING_READ_ONLY", stateFromErrorCode("BILLING_READ_ONLY") === "READ_ONLY");
  check("BILLING_LOCKED", stateFromErrorCode("BILLING_LOCKED") === "LOCKED");
  check("FORBIDDEN_SCOPE -> null", stateFromErrorCode("FORBIDDEN_SCOPE") === null);
  check("empty -> null", stateFromErrorCode("") === null);

  console.log("needsPausedScreen");
  check("FULL no", needsPausedScreen("FULL") === false);
  check("GRACE no", needsPausedScreen("GRACE") === false);
  check("READ_ONLY yes", needsPausedScreen("READ_ONLY") === true);
  check("LOCKED yes", needsPausedScreen("LOCKED") === true);

  console.log("loadBillingState");
  let askedPath = "";
  const ok = (value: unknown) => async (p: string) => {
    askedPath = p;
    return value;
  };
  check("asks the billing status path", (await loadBillingState(ok({ state: "FULL" })), askedPath === BILLING_STATUS_PATH));
  check("path is /api/billing/status", BILLING_STATUS_PATH === "/api/billing/status");
  check("unwrapped READ_ONLY", (await loadBillingState(ok({ state: "READ_ONLY" }))) === "READ_ONLY");
  check("envelope LOCKED", (await loadBillingState(ok({ data: { state: "LOCKED" } }))) === "LOCKED");
  check("unwrapped GRACE", (await loadBillingState(ok({ state: "GRACE" }))) === "GRACE");
  check("garbage -> FULL", (await loadBillingState(ok("<html>not json</html>"))) === "FULL");
  check("null -> FULL", (await loadBillingState(ok(null))) === "FULL");
  check(
    "404 (older server) -> FULL",
    (await loadBillingState(async () => {
      throw new FakeApiError("NOT_FOUND", "Not found", 404);
    })) === "FULL",
  );
  check(
    "500 -> FULL",
    (await loadBillingState(async () => {
      throw new FakeApiError("INTERNAL_ERROR", "boom", 500);
    })) === "FULL",
  );
  check(
    "TIMEOUT -> FULL",
    (await loadBillingState(async () => {
      throw new FakeApiError("TIMEOUT", "slow", 0);
    })) === "FULL",
  );
  check(
    "network error -> FULL",
    (await loadBillingState(async () => {
      throw new TypeError("Network request failed");
    })) === "FULL",
  );
  check(
    "thrown non-Error -> FULL",
    (await loadBillingState(async () => {
      throw "nope";
    })) === "FULL",
  );
  let threw = false;
  try {
    await loadBillingState(async () => {
      throw new Error("x");
    });
  } catch {
    threw = true;
  }
  check("never throws", threw === false);

  console.log("copy constants");
  check("title exact", PAUSED_TITLE === "Your community is paused for now");
  check(
    "body exact",
    PAUSED_BODY ===
      "Your community's subscription needs attention. Please ask your administrator to take a look. Nothing has been lost.",
  );
  check(
    "read-only note exact",
    READ_ONLY_NOTE === "You can still see your events and your own history. Changes are off until it is sorted out.",
  );
  check("button line 1 exact", READ_ONLY_BUTTON_LINE_1 === "Continue to FlockPulse");
  check("button line 2 exact", READ_ONLY_BUTTON_LINE_2 === "Read-Only");
  check("locked button exact", LOCKED_BUTTON === "Sign out");
  const forbidden = ["$", "price", "stripe", "subscribe", "plan", "share", "upgrade"];
  const all: Record<string, string> = {
    PAUSED_TITLE,
    PAUSED_BODY,
    READ_ONLY_NOTE,
    READ_ONLY_BUTTON_LINE_1,
    READ_ONLY_BUTTON_LINE_2,
    LOCKED_BUTTON,
  };
  for (const [name, text] of Object.entries(all)) {
    const lower = text.toLowerCase();
    check(`${name} has no forbidden word`, forbidden.every((w) => !lower.includes(w)));
  }

  console.log("billingLockedSignal");
  let calls = 0;
  const unsubscribe = subscribeToBillingLocked(() => {
    calls++;
  });
  notifyBillingLocked();
  check("subscriber is called", calls === 1);
  unsubscribe();
  notifyBillingLocked();
  check("unsubscribed: not called again", calls === 1);
  notifyBillingLocked();
  check("no subscriber: notify does not throw", true);
  const first = subscribeToBillingLocked(() => {
    calls += 10;
  });
  const second = subscribeToBillingLocked(() => {
    calls += 100;
  });
  notifyBillingLocked();
  check("single subscriber: the latest one wins", calls === 101);
  first();
  notifyBillingLocked();
  check("stale unsubscribe does not remove the current one", calls === 201);
  second();

  console.log("wiring (grep)");
  const api = read("src/lib/api.ts");
  check(
    "api.ts signals only on 403 + BILLING_LOCKED",
    /response\.status === 403 && code === "BILLING_LOCKED"\) notifyBillingLocked\(\)/.test(api),
  );
  check("api.ts imports the signal", api.includes('from "@/src/features/billing/billingLockedSignal"'));
  check("api.ts still throws ApiError after the signal", api.indexOf("notifyBillingLocked()") < api.search(/throw new ApiError\(\r?\n\s+code,/));
  const layout = read("app/(app)/_layout.tsx");
  check("layout fetches billing state", layout.includes("fetchBillingState()"));
  check("layout subscribes to the locked signal", layout.includes("subscribeToBillingLocked("));
  check("layout waits for both checks", layout.includes("billing?.userId !== readyUserId"));
  check("layout LOCKED variant signs out", /variant="LOCKED"[\s\S]*?onSignOut=\{signOut\}/.test(layout));
  check("layout READ_ONLY continues once per user", layout.includes("continuedUserId !== readyUserId"));
  check("layout resets billing on sign-out", layout.includes("setBilling(null)"));
  const service = read("src/features/billing/billing.service.ts");
  check("service binds apiFetch", service.includes("loadBillingState(apiFetch)"));
  const screen = read("src/features/billing/components/CommunityPausedScreen.tsx");
  check("screen has no price / Stripe / share / upgrade wording", !/price|stripe|share|upgrade|subscribe\b/i.test(screen));
  check("screen touch target is at least 52", /minHeight: 52/.test(screen));
  check("screen scrolls with flexGrow + centered content", /flexGrow: 1,\s*justifyContent: "center"/.test(screen));
  check("screen has accessible roles", screen.includes('accessibilityRole="button"'));

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main();
