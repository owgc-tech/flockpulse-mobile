/**
 * FP-185 (mobile): the always-available legal and support links shown in the
 * profile card. No React or Expo imports, so a plain tsx script can exercise it.
 */
import { getLegalPageUrl, type LegalPage } from "./acceptance";

export const LEGAL_LINKS: ReadonlyArray<{ page: LegalPage; label: string; testID: string }> = [
  { page: "privacy", label: "Privacy Policy", testID: "legal-link-privacy" },
  { page: "terms", label: "Terms of Service", testID: "legal-link-terms" },
  { page: "support", label: "Help & Support", testID: "legal-link-support" },
];

export const LEGAL_LINK_OPEN_FAILED_MESSAGE = "We couldn't open that page. Please try again.";

/** Address of a public page on the web host the build talks to; null if the base is unusable. */
export function getLegalLinkUrl(baseUrl: string | undefined | null, page: LegalPage): string | null {
  return getLegalPageUrl(baseUrl, page);
}
