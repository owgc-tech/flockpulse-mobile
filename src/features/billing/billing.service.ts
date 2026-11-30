import { apiFetch } from "@/src/lib/api";
import { loadBillingState, type BillingState } from "./billingState";

// FP-274 (mobile): thin binding of the pure billing logic to apiFetch.
// The never-throws / old-server-means-FULL behaviour lives in billingState.ts
// so it can be tested without the Supabase client.

export function fetchBillingState(): Promise<BillingState> {
  return loadBillingState(apiFetch);
}
