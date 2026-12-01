/**
 * FP-185 (mobile) — legal links in the profile card: standalone checks
 *
 * No test runner exists in this repo, so this is a plain script (run with
 * `npx tsx scripts/test-fp185-legal-links.ts`). It exercises the real pure
 * module and reads the component and Avatar as text.
 *
 * NOT covered here: no device run, no rendering, no real browser hand-off, so
 * the card layout at 60% width, larger text sizes and dark mode are untested.
 */
declare const require: (id: string) => any;
declare const process: { cwd(): string; exit(code: number): never };
const fs = require("fs");
const path = require("path");
const { LEGAL_LINKS, LEGAL_LINK_OPEN_FAILED_MESSAGE, getLegalLinkUrl } = require("../src/features/legal/legalLinks");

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

console.log("LEGAL_LINKS");
check("exactly 3 entries", LEGAL_LINKS.length === 3);
const expected = [
  { page: "privacy", label: "Privacy Policy", testID: "legal-link-privacy" },
  { page: "terms", label: "Terms of Service", testID: "legal-link-terms" },
  { page: "support", label: "Help & Support", testID: "legal-link-support" },
];
expected.forEach((e, i) => {
  const got = LEGAL_LINKS[i];
  check(
    `entry ${i + 1}: ${e.label}`,
    !!got && got.page === e.page && got.label === e.label && got.testID === e.testID,
  );
});
check("failure message exact", LEGAL_LINK_OPEN_FAILED_MESSAGE === "We couldn't open that page. Please try again.");

console.log("getLegalLinkUrl");
const base = "https://app.flockpulse.ca";
check("privacy", getLegalLinkUrl(base, "privacy") === `${base}/privacy`);
check("terms", getLegalLinkUrl(base, "terms") === `${base}/terms`);
check("support", getLegalLinkUrl(base, "support") === `${base}/support`);
check("trailing slash", getLegalLinkUrl(`${base}/`, "support") === `${base}/support`);
check("path in base", getLegalLinkUrl("https://x.test/api", "support") === "https://x.test/support");
check("http localhost", getLegalLinkUrl("http://localhost:3000", "privacy") === "http://localhost:3000/privacy");
check("undefined -> null", getLegalLinkUrl(undefined, "support") === null);
check("null -> null", getLegalLinkUrl(null, "support") === null);
check("empty -> null", getLegalLinkUrl("", "support") === null);
check("ftp -> null", getLegalLinkUrl("ftp://x", "support") === null);
check("garbage -> null", getLegalLinkUrl("not a url", "support") === null);

console.log("ProfileLegalLinks.tsx (source)");
const links = read("src/features/profile/components/ProfileLegalLinks.tsx");
check('accessibilityRole="link"', links.includes('accessibilityRole="link"'));
check("accessibilityLabel is the link label", links.includes("accessibilityLabel={link.label}"));
check("minHeight: 44", links.includes("minHeight: 44"));
check("useThemeColors()", links.includes("useThemeColors()"));
check("Linking.openURL", links.includes("Linking.openURL"));
check("uses the failure message constant", links.includes("LEGAL_LINK_OPEN_FAILED_MESSAGE"));
check("error testID", links.includes('testID="legal-link-error"'));
check("hairline top divider", links.includes("borderTopWidth: StyleSheet.hairlineWidth"));
check("text in accent colour", links.includes("linkText: { color: colors.accent }"));
check("never renders a raw error", !/err\.message|error\.message/.test(links));

console.log("Avatar.tsx (source)");
const avatar = read("src/features/profile/components/Avatar.tsx");
const tag = "<ProfileLegalLinks />";
check("imports ProfileLegalLinks", avatar.includes('import { ProfileLegalLinks } from "./ProfileLegalLinks";'));
check("renders the component exactly once", avatar.split(tag).length === 2);
const tagAt = avatar.indexOf(tag);
const signOutAt = avatar.indexOf("Sign Out</Text>");
const loadingAt = avatar.indexOf("{!profile ? (");
// the `)}` that closes the {!profile ? ... : ...} expression sits between Sign Out and the tag
const closeAt = avatar.indexOf(")}", signOutAt);
check("tag is after Sign Out", signOutAt > -1 && tagAt > signOutAt);
check("tag is after the end of the !profile conditional", closeAt > -1 && tagAt > closeAt);
check("tag is not inside the !profile conditional", loadingAt > -1 && loadingAt < closeAt && closeAt < tagAt);
const cardOpen = avatar.indexOf('testID="profile-card"');
const modalClose = avatar.indexOf("</Modal>");
const viewClose = avatar.lastIndexOf("</View>", modalClose);
check("tag is the last child of the profile-card View", cardOpen > -1 && tagAt < viewClose && avatar.slice(tagAt + tag.length, viewClose).trim() === "");

console.log("acceptance.ts (source)");
const acceptance = read("src/features/legal/acceptance.ts");
check('LegalPage widened to include "support"', acceptance.includes('export type LegalPage = "terms" | "privacy" | "support";'));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
