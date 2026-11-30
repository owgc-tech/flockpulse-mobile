// FP-274 (mobile): same module-level singleton, single-subscriber pattern as
// notifications/pendingNotificationSignal.ts. api.ts calls notifyBillingLocked()
// when any request is refused with 403 BILLING_LOCKED (a community that became
// LOCKED while the app was open); app/(app)/_layout.tsx is the one subscriber
// and swaps the app for the paused screen.
let listener: (() => void) | null = null;

export function notifyBillingLocked(): void {
  listener?.();
}

// Single-subscriber by design: there is exactly one consumer, (app)/_layout.
// Returns an unsubscribe function.
export function subscribeToBillingLocked(fn: () => void): () => void {
  listener = fn;
  return () => {
    if (listener === fn) listener = null;
  };
}
