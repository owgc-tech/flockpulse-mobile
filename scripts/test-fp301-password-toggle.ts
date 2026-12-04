/**
 * FP-301 + FP-303 (mobile) — show/hide password and the scrolling login screen: standalone checks
 *
 * No test runner exists in this repo, so this is a plain script (run with
 * `npx tsx scripts/test-fp301-password-toggle.ts`). It runs the real pure
 * module and reads the screens as text.
 *
 * NOT covered here: no device, no keyboard, no rendering, no iOS re-hide
 * quirk, no Android, no dark-mode look, no screen reader.
 */
declare const require: (id: string) => any;
declare const process: { cwd(): string; exit(code: number): never };
const fs = require("fs");
const path = require("path");
const {
  INITIAL_PASSWORD_VISIBLE,
  nextVisibility,
  toggleLabel,
} = require("../src/features/auth/passwordVisibility");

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
const root = process.cwd();
const read = (p: string): string => fs.readFileSync(path.join(root, p), "utf8");
const countOf = (text: string, needle: string): number => text.split(needle).length - 1;

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) walk(rel, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(rel);
  }
  return out;
}

console.log("passwordVisibility");
check("INITIAL_PASSWORD_VISIBLE is false", INITIAL_PASSWORD_VISIBLE === false);
check("nextVisibility(false) -> true", nextVisibility(false) === true);
check("nextVisibility(true) -> false", nextVisibility(true) === false);
check("toggle twice returns to the start", nextVisibility(nextVisibility(INITIAL_PASSWORD_VISIBLE)) === INITIAL_PASSWORD_VISIBLE);
check('toggleLabel(false) is "Show password"', toggleLabel(false) === "Show password");
check('toggleLabel(true) is "Hide password"', toggleLabel(true) === "Hide password");

console.log("secureTextEntry / PasswordInput usage (source)");
const files = [...walk("app"), ...walk("src")];
const withSecure = files.filter((f) => read(f).includes("secureTextEntry"));
check(
  "secureTextEntry appears only in PasswordInput.tsx",
  withSecure.length === 1 && withSecure[0] === "src/features/auth/components/PasswordInput.tsx",
);
const users = [
  "src/features/auth/components/LoginForm.tsx",
  "app/(app)/profile/change-password.tsx",
  "app/(app)/profile/delete-account.tsx",
];
const total = users.reduce((n, f) => n + countOf(read(f), "<PasswordInput"), 0);
check("<PasswordInput appears exactly 4 times across the three files", total === 4);
check("LoginForm uses it once", countOf(read(users[0]), "<PasswordInput") === 1);
check("change-password uses it twice", countOf(read(users[1]), "<PasswordInput") === 2);
check("delete-account uses it once", countOf(read(users[2]), "<PasswordInput") === 1);
check(
  "no <PasswordInput outside those three files",
  files.filter((f) => !users.includes(f) && read(f).includes("<PasswordInput")).length === 0,
);

console.log("PasswordInput.tsx (source)");
const input = read("src/features/auth/components/PasswordInput.tsx");
check("secureTextEntry={!visible}", input.includes("secureTextEntry={!visible}"));
check("secureTextEntry is omitted from the accepted props", input.includes('Omit<TextInputProps, "secureTextEntry">'));
check("starts from INITIAL_PASSWORD_VISIBLE", input.includes("useState(INITIAL_PASSWORD_VISIBLE)"));
check('accessibilityRole="button"', input.includes('accessibilityRole="button"'));
check("accessibilityLabel from toggleLabel(visible)", input.includes("accessibilityLabel={toggleLabel(visible)}"));
check("accessibilityState selected: visible", input.includes("selected: visible"));
check("toggle testID is `${testID}-toggle`", input.includes("`${testID}-toggle`"));
check("minWidth: 44 and minHeight: 44", input.includes("minWidth: 44") && input.includes("minHeight: 44"));
check("Eye and EyeOff from lucide-react-native", input.includes('import { Eye, EyeOff } from "lucide-react-native";'));
check("icon colour from the theme (textMuted)", input.includes("colors.textMuted"));
check("button disabled when the input is not editable", input.includes("disabled={!isEditable}"));
check("editable passes through to the input", input.includes("editable={editable}"));
check("testID passes through to the input", input.includes("testID={testID}"));
check("never logs", !/console\./.test(input));

console.log("login.tsx (source)");
const login = read("app/(auth)/login.tsx");
check("contains a ScrollView", login.includes("<ScrollView"));
check('keyboardShouldPersistTaps="handled"', login.includes('keyboardShouldPersistTaps="handled"'));
check("showsVerticalScrollIndicator={false}", login.includes("showsVerticalScrollIndicator={false}"));
check("still has KeyboardAvoidingView", login.includes("<KeyboardAvoidingView"));
check('iOS padding / Android undefined unchanged', login.includes('behavior={Platform.OS === "ios" ? "padding" : undefined}'));
check("ScrollView is inside KeyboardAvoidingView", login.indexOf("<KeyboardAvoidingView") < login.indexOf("<ScrollView") && login.indexOf("</ScrollView>") < login.indexOf("</KeyboardAvoidingView>"));
const contentBlock = login.slice(login.indexOf("  content: {"), login.indexOf("  logoBlock: {"));
check("content style: flexGrow 1, centered, 24 padding, 120 bottom runway",
  /flexGrow: 1/.test(contentBlock) &&
  /justifyContent: "center"/.test(contentBlock) &&
  /alignItems: "center"/.test(contentBlock) &&
  /paddingHorizontal: 24/.test(contentBlock) &&
  /paddingVertical: 24/.test(contentBlock) &&
  /paddingBottom: 120/.test(contentBlock));
check("content style no longer uses flex: 1", !/\n\s+flex: 1,/.test(contentBlock));
const iLogo = login.indexOf("styles.logoBlock");
const iNotice = login.indexOf("showSessionNotice &&");
const iForm = login.indexOf("<LoginForm");
check("logo, session notice, LoginForm keep their order", iLogo > -1 && iLogo < iNotice && iNotice < iForm);
check("logo is still 350x350", /width: 350,\s+height: 350/.test(login));
check("logo block margin unchanged (32)", /logoBlock: \{[^}]*marginBottom: 32/.test(login));
check("login logic unchanged: signInWithPassword", login.includes("await signInWithPassword(email, password);"));
check("login logic unchanged: isNavigating guard", login.includes("onSubmit={isNavigating ? async () => {} : handleSubmit}"));
check("login logic unchanged: redirects", login.includes('router.replace("/(auth)/mfa-verify")') && login.includes('router.replace("/(auth)/mfa-enroll")') && login.includes('router.replace("/(app)")'));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
