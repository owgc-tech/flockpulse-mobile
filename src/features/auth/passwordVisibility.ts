/**
 * FP-301 (mobile): pure rules for the show/hide password button. No React or
 * Expo imports, so a plain tsx script can exercise it.
 */

/** Every password field starts hidden, on every mount. */
export const INITIAL_PASSWORD_VISIBLE = false;

export function nextVisibility(current: boolean): boolean {
  return !current;
}

/** What the button does when pressed, for screen readers. */
export function toggleLabel(visible: boolean): string {
  return visible ? "Hide password" : "Show password";
}
