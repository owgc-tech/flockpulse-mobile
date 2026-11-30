/**
 * FP-244 (mobile) — refused / gone event on the Event Detail screen: standalone checks
 *
 * No test runner exists in this repo, so this is a plain script (run with
 * `npx tsx scripts/test-fp244-event-access.ts`). It exercises the real
 * classifier and greps the screen.
 *
 * NOT covered here: no device run and no rendering, so the on-screen message,
 * Back link and Try Again button are only checked by reading the source.
 */
declare const require: (id: string) => any;
declare const process: { cwd(): string; exit(code: number): never };
const fs = require("fs");
const path = require("path");
const {
  classifyEventLoadError,
  EVENT_FORBIDDEN_MESSAGE,
  EVENT_NOT_FOUND_MESSAGE,
} = require("../src/features/events/eventLoadError");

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

console.log("classifyEventLoadError");
check("403 FORBIDDEN_SCOPE -> forbidden", classifyEventLoadError(new FakeApiError("FORBIDDEN_SCOPE", "x", 403)) === "forbidden");
check("404 NOT_FOUND -> not-found", classifyEventLoadError(new FakeApiError("NOT_FOUND", "x", 404)) === "not-found");
check("404 with another code -> not-found", classifyEventLoadError(new FakeApiError("SOMETHING", "x", 404)) === "not-found");
check("403 BILLING_LOCKED is NOT forbidden", classifyEventLoadError(new FakeApiError("BILLING_LOCKED", "x", 403)) === "retry");
check("403 BILLING_READ_ONLY is NOT forbidden", classifyEventLoadError(new FakeApiError("BILLING_READ_ONLY", "x", 403)) === "retry");
check("403 with another code -> retry", classifyEventLoadError(new FakeApiError("FORBIDDEN_ROLE", "x", 403)) === "retry");
check("FORBIDDEN_SCOPE with a non-403 status -> retry", classifyEventLoadError(new FakeApiError("FORBIDDEN_SCOPE", "x", 500)) === "retry");
check("TIMEOUT -> retry", classifyEventLoadError(new FakeApiError("TIMEOUT", "x", 0)) === "retry");
check("500 -> retry", classifyEventLoadError(new FakeApiError("INTERNAL_ERROR", "x", 500)) === "retry");
check("AUTH_REQUIRED 401 -> retry", classifyEventLoadError(new FakeApiError("AUTH_REQUIRED", "x", 401)) === "retry");
check("plain Error -> retry", classifyEventLoadError(new Error("Network request failed")) === "retry");
check("string -> retry", classifyEventLoadError("403") === "retry");
check("undefined -> retry", classifyEventLoadError(undefined) === "retry");
check("null -> retry", classifyEventLoadError(null) === "retry");
check("plain object that looks like a 404 -> retry (not an Error)", classifyEventLoadError({ status: 404, code: "NOT_FOUND" }) === "retry");

console.log("messages");
check("forbidden message exact", EVENT_FORBIDDEN_MESSAGE === "This event isn't available to you.");
check("not-found message exact", EVENT_NOT_FOUND_MESSAGE === "This event no longer exists.");

console.log("screen wiring (grep)");
const screen = read("app/(app)/events/[id].tsx");
check("screen classifies load errors", screen.includes("classifyEventLoadError(err)"));
check("screen keeps loadFailure state", screen.includes("useState<EventLoadFailure | null>(null)"));
check("forbidden / not-found clear the shown event", /kind === "forbidden" \|\| kind === "not-found"\) \{\s*setEvent\(null\);/.test(screen));
check("success clears the failure (fetch and refresh)", (screen.match(/setLoadFailure\(null\)/g) ?? []).length >= 3);
check("fetch moved into loadEvent used by the focus effect", /const loadEvent = useCallback/.test(screen) && /loadEvent\(\);\s*\}, \[loadEvent\]\)/.test(screen));
check("handleRefresh also classifies failures", /Failed to refresh event:", err\);\s*handleEventLoadError\(err\)/.test(screen));
check("failure view has a Back link", /if \(loadFailure\) \{[\s\S]*?testID="back-link"/.test(screen));
check("failure view has Try Again only for retry", /loadFailure === "retry" \? \([\s\S]*?testID="event-load-retry"/.test(screen));
check("failure view shows both friendly messages", screen.includes("EVENT_FORBIDDEN_MESSAGE") && screen.includes("EVENT_NOT_FOUND_MESSAGE"));
check("failure view never renders err.message", !/loadFailure[\s\S]{0,600}err\.message/.test(screen));
check("Loading… still shown while the first fetch is in flight", screen.includes('"Loading…"'));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
