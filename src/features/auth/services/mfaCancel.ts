/**
 * FP-290 (mobile): pure logic for the two-step code screen's "Cancel and back
 * to login" button and its one-time factor re-check. No React, and no import
 * of the Supabase client, so a plain tsx script can exercise it with fakes.
 */

/**
 * Signs out, then ALWAYS shows the login screen. A failed sign-out is
 * swallowed: the member must never stay stuck on the code screen.
 */
export async function cancelMfaAndLeave(deps: {
  signOut: () => Promise<void>;
  goToLogin: () => void;
}): Promise<void> {
  try {
    await deps.signOut();
  } catch {
    // swallowed on purpose; the finally below still leaves the screen
  } finally {
    deps.goToLogin();
  }
}

export type MfaScreenDecision = "stay" | "app" | "enroll";

/**
 * One check when the code screen opens. Mirrors the gate in
 * app/(app)/_layout.tsx:
 * - already aal2 -> "app"
 * - a factor can still be verified (nextLevel aal2) -> "stay"
 * - otherwise a verified factor exists -> "stay", none -> "enroll"
 * Any failure to find out answers "stay", so a flaky network never moves the
 * member off the screen. A failed refresh is ignored for the same reason.
 */
export async function decideMfaScreen(deps: {
  refreshSession: () => Promise<void>;
  getAssuranceLevel: () => Promise<{ currentLevel: string | null; nextLevel: string | null }>;
  hasEnrolledTotpFactor: () => Promise<boolean>;
}): Promise<MfaScreenDecision> {
  try {
    await deps.refreshSession();
  } catch {
    // offline must not break the screen
  }

  let level: { currentLevel: string | null; nextLevel: string | null };
  try {
    level = await deps.getAssuranceLevel();
  } catch {
    return "stay";
  }

  if (level.currentLevel === "aal2") return "app";
  if (level.nextLevel === "aal2") return "stay";

  try {
    return (await deps.hasEnrolledTotpFactor()) ? "stay" : "enroll";
  } catch {
    return "stay";
  }
}
