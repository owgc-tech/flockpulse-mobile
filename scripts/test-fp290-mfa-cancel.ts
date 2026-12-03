/**
 * FP-290 (mobile) — Cancel and back to login on the two-step code screen: standalone checks
 *
 * No test runner exists in this repo, so this is a plain script (run with
 * `npx tsx scripts/test-fp290-mfa-cancel.ts`). It runs the real pure helpers
 * with mocked dependencies (no network) and greps the screen source.
 *
 * NOT covered here: no device, no real removed-factor case, no offline run,
 * no rendering, no VoiceOver/TalkBack.
 */
declare const require: (id: string) => any;
declare const process: { cwd(): string; exit(code: number): never };
const fs = require("fs");
const path = require("path");
const { cancelMfaAndLeave, decideMfaScreen } = require("../src/features/auth/services/mfaCancel");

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

type Level = { currentLevel: string | null; nextLevel: string | null };

function makeDeps(opts: {
  refreshThrows?: boolean;
  level?: Level;
  levelThrows?: boolean;
  factor?: boolean;
  factorThrows?: boolean;
}) {
  const calls = { refresh: 0, level: 0, factor: 0 };
  return {
    calls,
    deps: {
      refreshSession: async () => {
        calls.refresh++;
        if (opts.refreshThrows) throw new Error("offline");
      },
      getAssuranceLevel: async () => {
        calls.level++;
        if (opts.levelThrows) throw new Error("boom");
        return opts.level ?? { currentLevel: "aal1", nextLevel: "aal1" };
      },
      hasEnrolledTotpFactor: async () => {
        calls.factor++;
        if (opts.factorThrows) throw new Error("boom");
        return opts.factor ?? false;
      },
    },
  };
}

async function main() {
  console.log("cancelMfaAndLeave");
  {
    const order: string[] = [];
    await cancelMfaAndLeave({
      signOut: async () => {
        order.push("signOut");
      },
      goToLogin: () => {
        order.push("goToLogin");
      },
    });
    check("signOut then goToLogin, in that order", order.join(",") === "signOut,goToLogin");
  }
  {
    let went = 0;
    let threw = false;
    try {
      await cancelMfaAndLeave({
        signOut: async () => {
          throw new Error("sign-out failed");
        },
        goToLogin: () => {
          went++;
        },
      });
    } catch {
      threw = true;
    }
    check("signOut throws -> goToLogin still called once", went === 1);
    check("signOut throws -> no error escapes", !threw);
  }
  {
    let went = 0;
    await cancelMfaAndLeave({
      signOut: () => Promise.reject(new Error("rejected")),
      goToLogin: () => {
        went++;
      },
    });
    check("signOut rejects -> goToLogin still called", went === 1);
  }

  console.log("decideMfaScreen");
  {
    const { deps } = makeDeps({ refreshThrows: true, level: { currentLevel: "aal1", nextLevel: "aal2" }, factor: true });
    check("refresh throws + factor present + nextLevel aal2 -> stay", (await decideMfaScreen(deps)) === "stay");
  }
  {
    const { deps } = makeDeps({ level: { currentLevel: "aal2", nextLevel: "aal2" } });
    check("currentLevel aal2 -> app", (await decideMfaScreen(deps)) === "app");
  }
  {
    const { deps, calls } = makeDeps({ level: { currentLevel: "aal2", nextLevel: "aal2" } });
    await decideMfaScreen(deps);
    check("aal2 does not look up factors", calls.factor === 0);
  }
  {
    const { deps } = makeDeps({ level: { currentLevel: "aal1", nextLevel: "aal1" }, factor: false });
    check("nextLevel aal1 and no factor -> enroll", (await decideMfaScreen(deps)) === "enroll");
  }
  {
    const { deps } = makeDeps({ level: { currentLevel: "aal1", nextLevel: null }, factor: false });
    check("nextLevel null and no factor -> enroll", (await decideMfaScreen(deps)) === "enroll");
  }
  {
    const { deps } = makeDeps({ level: { currentLevel: "aal1", nextLevel: null }, factor: true });
    check("nextLevel null with factor -> stay", (await decideMfaScreen(deps)) === "stay");
  }
  {
    const { deps } = makeDeps({ level: { currentLevel: null, nextLevel: null }, factor: false });
    check("both levels null and no factor -> enroll", (await decideMfaScreen(deps)) === "enroll");
  }
  {
    const { deps, calls } = makeDeps({ level: { currentLevel: "aal1", nextLevel: "aal2" }, factor: false });
    check("nextLevel aal2 -> stay", (await decideMfaScreen(deps)) === "stay");
    check("nextLevel aal2 does not look up factors", calls.factor === 0);
  }
  {
    const { deps } = makeDeps({ levelThrows: true });
    check("getAssuranceLevel throws -> stay", (await decideMfaScreen(deps)) === "stay");
  }
  {
    const { deps } = makeDeps({ level: { currentLevel: "aal1", nextLevel: null }, factorThrows: true });
    check("factor lookup throws -> stay", (await decideMfaScreen(deps)) === "stay");
  }
  {
    const { deps, calls } = makeDeps({ level: { currentLevel: "aal1", nextLevel: null }, factor: false });
    await decideMfaScreen(deps);
    check("refresh attempted exactly once", calls.refresh === 1);
  }
  {
    const { deps, calls } = makeDeps({ refreshThrows: true, levelThrows: true });
    await decideMfaScreen(deps);
    check("refresh attempted exactly once even when it throws", calls.refresh === 1);
  }

  console.log("mfaCancel.ts (source)");
  const helper = read("src/features/auth/services/mfaCancel.ts");
  check("no React import", !/from "react/.test(helper));
  check("no supabase import", !/supabase/i.test(helper.replace(/\/\*[\s\S]*?\*\//g, "")));

  console.log("mfa-verify.tsx (source)");
  const screen = read("app/(auth)/mfa-verify.tsx");
  check('testID "mfa-verify-cancel"', screen.includes('testID="mfa-verify-cancel"'));
  check("uses forceLocalSignOut", screen.includes("signOut: forceLocalSignOut"));
  check('goes to login with router.replace("/(auth)/login")', screen.includes('router.replace("/(auth)/login")'));
  check('accessibilityRole="button"', screen.includes('accessibilityRole="button"'));
  check("accessibility label", screen.includes('accessibilityLabel="Cancel and go back to the login screen"'));
  check("minHeight: 44", screen.includes("minHeight: 44"));
  check("text in accent colour via theme", screen.includes("cancelText: { color: colors.accent }"));
  check("disabled while signing out", screen.includes("disabled={isLeaving}"));
  check("button text", screen.includes("Cancel and back to login"));
  check("uses cancelMfaAndLeave", screen.includes("cancelMfaAndLeave({"));
  check("uses decideMfaScreen once", screen.split("decideMfaScreen({").length === 2);
  check("mount effect has an empty dependency list", /\n  \}, \[\]\);/.test(screen));
  check("mount effect has a cancelled flag", screen.includes("let cancelled = false;") && screen.includes("if (cancelled) return;"));
  check('"enroll" goes to mfa-enroll', screen.includes('router.replace("/(auth)/mfa-enroll")'));
  check('"app" goes to (app)', /decision === "app"\) router\.replace\("\/\(app\)"\)/.test(screen));
  check("refresh is the supabase call", screen.includes("await supabase.auth.refreshSession();"));
  check("Verify handler still present", screen.includes("const handleVerify = async (code: string)"));
  check("Verify handler still verifies the challenge", screen.includes("await verifyTotpChallenge(factorId, code);"));
  check("Verify handler still replaces to (app)", screen.includes('    router.replace("/(app)");\n  };'.replace(/\n/g, screen.includes("\r\n") ? "\r\n" : "\n")));
  check("never shows a raw error (no err.message / error.message)", !/err\.message|error\.message/.test(screen));

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main();
