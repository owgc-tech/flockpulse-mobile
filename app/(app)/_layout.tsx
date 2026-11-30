import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { Redirect, Stack, router } from "expo-router";
import type { NotificationResponse } from "expo-notifications";
import { useSession } from "@/src/features/auth/hooks/useSession";
import { getAssuranceLevel, hasEnrolledTotpFactor, signOut } from "@/src/features/auth/services/auth.service";
import {
  authenticateWithBiometrics,
  clearDeviceTrust,
  consumeJustAuthenticated,
  isBiometricHardwareAvailable,
  isDeviceTrusted,
} from "@/src/features/auth/services/biometricTrust.service";
import { AcceptanceScreen } from "@/src/features/legal/components/AcceptanceScreen";
import { fetchAcceptanceRequired } from "@/src/features/legal/acceptance.service";
import { CommunityPausedScreen } from "@/src/features/billing/components/CommunityPausedScreen";
import { fetchBillingState } from "@/src/features/billing/billing.service";
import { subscribeToBillingLocked } from "@/src/features/billing/billingLockedSignal";
import type { BillingState } from "@/src/features/billing/billingState";
import { CommunityBanner } from "@/src/features/tenant/components/CommunityBanner";
import {
  consumePendingNotificationResponse,
  subscribeToPendingNotification,
} from "@/src/features/notifications/pendingNotificationSignal";
import type { NotificationDataPayload, NotificationType } from "@/src/features/notifications/types";
import { useThemeColors } from "@/src/theme/useThemeColors";
import type { ThemeColors } from "@/src/theme/colors";

// Only the color-bearing keys from `styles` below, recomputed from the
// current theme at render time — everything structural stays in the static
// StyleSheet.create() untouched. Merged on top via style arrays. `center` is
// shared by the loading spinner and the biometric-lock screen, both of which
// are the first thing a user sees on a cold app open — worth getting right.
function getThemedStyles(colors: ThemeColors) {
  return StyleSheet.create({
    center: { backgroundColor: colors.background },
    title: { color: colors.text },
    button: { backgroundColor: colors.accent },
    linkText: { color: colors.accent },
  });
}

// DIP-FP-217-mobile: moved here verbatim from app/_layout.tsx's
// navigateFromNotification(). Route targets and type-dispatch logic are
// unchanged — the only difference is *where* this runs: the drain effect
// below calls it only once this group's gate is "ready", so a push never
// races the gate's redirect logic.
function navigateFromNotification(response: NotificationResponse) {
  const data = response.notification.request.content.data as Partial<NotificationDataPayload> | undefined;
  if (!data) return;

  // Backward compat: notifications scheduled by pre-FP-97/98 code never had
  // a `type` field at all — treat a missing type as the original "reminder"
  // behavior rather than dropping an already-scheduled notification's tap
  // silently once this update lands.
  const type: NotificationType = data.type ?? "reminder";

  if (type === "confirmation") {
    // No event-specific data in this payload by design (Grounding Check) —
    // the confirmations list screen queries GET /api/confirmations/pending
    // fresh itself.
    router.push("/(app)/confirmations");
    return;
  }

  if (type === "self-report") {
    // DIP-FP-152: mirrors the confirmation handler above exactly — the
    // standalone events/[id]/self-report screen this used to deep-link into
    // is retired, so this routes to the Self-Report tab instead, which
    // queries GET /api/self-reports/pending fresh itself. No event-specific
    // params needed.
    router.push("/(app)/(tabs)/self-report");
    return;
  }

  if (!data.eventId || !data.event) return;

  router.push({
    pathname: "/(app)/events/[id]",
    params: { id: data.eventId, event: data.event },
  });
}

type Gate =
  | { phase: "loading" }
  | { phase: "redirect"; href: "/(auth)/login" | "/(auth)/mfa-verify" | "/(auth)/mfa-enroll" }
  | { phase: "biometric-lock" }
  | { phase: "ready" };

export default function AppLayout() {
  const { session, isLoading } = useSession();
  const colors = useThemeColors();
  const themed = useMemo(() => getThemedStyles(colors), [colors]);
  const [gate, setGate] = useState<Gate>({ phase: "loading" });
  // FP-96-FP-97-adj-1: session?.access_token is a dependency below (needed
  // to notice an aal-level change after mfa-verify/mfa-enroll), but
  // access_token also changes on every routine token refresh — including
  // the one Avatar.tsx's Profile Card now force-triggers on open. Without
  // this, every one of those refreshes re-ran the full gate from scratch and
  // re-prompted Face ID/passcode for a user who was already sitting in the
  // app. Tracks which user id the gate last reached "ready" for so a token
  // refresh for that same user can skip straight back to ready instead of
  // re-running the trust/hardware/biometric checks; cleared on sign-out so
  // a genuine new sign-in always re-checks.
  const readyUserIdRef = useRef<string | null>(null);
  // FP-254: result of the one-time Terms/Privacy acceptance check, tagged
  // with the user it was made for. Checked once per app session per user
  // (a token refresh keeps the same user id, so it never re-runs).
  const [acceptance, setAcceptance] = useState<{ userId: string; status: "required" | "clear" } | null>(null);
  // FP-274: the community's billing state for this user (checked in parallel
  // with the acceptance check), and which user already tapped "Continue to
  // FlockPulse" on the READ_ONLY paused screen this app session.
  const [billing, setBilling] = useState<{ userId: string; state: BillingState } | null>(null);
  const [continuedUserId, setContinuedUserId] = useState<string | null>(null);

  useEffect(() => {
    if (isLoading) {
      setGate({ phase: "loading" });
      return;
    }

    if (!session) {
      readyUserIdRef.current = null;
      // FP-274: a new sign-in must re-check billing and show the paused
      // screen again, rather than reuse the previous session's answer.
      setBilling(null);
      setContinuedUserId(null);
      setGate({ phase: "redirect", href: "/(auth)/login" });
      return;
    }

    let cancelled = false;

    (async () => {
      // The access token's aal claim reflects whether MFA was completed,
      // even after an app restart restores a persisted session — so this
      // check alone is enough to keep an aal1-only session out of the app
      // shell (FP-91 AC), without needing a fresh network round trip beyond
      // reading the current session.
      const { currentLevel, nextLevel } = await getAssuranceLevel();
      if (cancelled) return;

      if (currentLevel !== "aal2") {
        if (nextLevel === "aal2") {
          setGate({ phase: "redirect", href: "/(auth)/mfa-verify" });
        } else {
          const hasFactor = await hasEnrolledTotpFactor();
          if (cancelled) return;
          setGate({ phase: "redirect", href: hasFactor ? "/(auth)/mfa-verify" : "/(auth)/mfa-enroll" });
        }
        return;
      }

      // Already gated to "ready" for this exact user earlier in this app
      // session — a token refresh (routine auto-refresh, or Avatar.tsx's
      // forced refreshSession()) isn't a new app open, so it shouldn't
      // re-trigger Face ID/passcode every time one fires.
      if (readyUserIdRef.current === session.user.id) {
        setGate({ phase: "ready" });
        return;
      }

      const trusted = await isDeviceTrusted(session.user.id);
      if (cancelled) return;
      if (!trusted) {
        readyUserIdRef.current = session.user.id;
        setGate({ phase: "ready" });
        return;
      }

      // This layout re-mounts and this effect re-runs on the router.replace()
      // that follows mfa-verify/mfa-enroll marking the device trusted — the
      // trust flag it just wrote is already there, which would otherwise
      // fire a redundant biometric prompt one breath after the user finished
      // password + TOTP. Skip once for that specific transition; a genuine
      // reopen runs in a fresh JS instance where this is never set.
      if (consumeJustAuthenticated()) {
        readyUserIdRef.current = session.user.id;
        setGate({ phase: "ready" });
        return;
      }

      const hardwareAvailable = await isBiometricHardwareAvailable();
      if (cancelled) return;
      if (!hardwareAvailable) {
        readyUserIdRef.current = session.user.id;
        setGate({ phase: "ready" });
        return;
      }

      setGate({ phase: "biometric-lock" });
      const success = await authenticateWithBiometrics();
      if (cancelled) return;
      if (success) readyUserIdRef.current = session.user.id;
      setGate(success ? { phase: "ready" } : { phase: "biometric-lock" });
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoading, session?.access_token, session?.user.id]);

  // DIP-FP-217-mobile: drain the parked notification-tap response (see
  // pendingNotificationSignal.ts) only once this group's gate is "ready", so
  // navigateFromNotification's router.push lands after the gate can no
  // longer redirect it away. The immediate drain() covers a cold launch
  // (response parked before the gate resolved); the subscription covers a
  // live tap that arrives while we're already "ready" (gate.phase wouldn't
  // change, so this effect wouldn't otherwise re-run).
  useEffect(() => {
    if (gate.phase !== "ready") return;
    const drain = () => {
      const response = consumePendingNotificationResponse();
      if (response) navigateFromNotification(response);
    };
    drain();
    return subscribeToPendingNotification(drain);
  }, [gate.phase]);

  // FP-254: once the gate is "ready" (after MFA and biometric), ask the server
  // whether this member still has to accept the Terms/Privacy Policy. The
  // service never throws (older server or a network problem means "not
  // required"), so a failed check can never lock anyone out.
  const readyUserId = gate.phase === "ready" ? (session?.user.id ?? null) : null;
  useEffect(() => {
    if (!readyUserId) return;
    if (acceptance?.userId === readyUserId) return;
    let cancelled = false;
    fetchAcceptanceRequired().then((required) => {
      if (!cancelled) setAcceptance({ userId: readyUserId, status: required ? "required" : "clear" });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readyUserId]);

  // FP-274: same pattern, run in parallel with the acceptance check so launch
  // is no slower. The service never throws (an older server or a network
  // problem means FULL), so a failed check can never lock anyone out. A
  // LOCKED answer already received (from the signal below) is never
  // downgraded by a slower status response.
  useEffect(() => {
    if (!readyUserId) return;
    if (billing?.userId === readyUserId) return;
    let cancelled = false;
    fetchBillingState().then((state) => {
      if (cancelled) return;
      setBilling((prev) =>
        prev?.userId === readyUserId && prev.state === "LOCKED" ? prev : { userId: readyUserId, state },
      );
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readyUserId]);

  // FP-274: any request refused with 403 BILLING_LOCKED (api.ts) means the
  // community became LOCKED while the app was open.
  useEffect(() => {
    if (!readyUserId) return;
    return subscribeToBillingLocked(() => setBilling({ userId: readyUserId, state: "LOCKED" }));
  }, [readyUserId]);

  if (gate.phase === "loading") {
    return (
      <View style={[styles.center, themed.center]}>
        <ActivityIndicator />
      </View>
    );
  }

  if (gate.phase === "redirect") {
    return <Redirect href={gate.href} />;
  }

  if (gate.phase === "biometric-lock") {
    return (
      <BiometricLockScreen
        themed={themed}
        onRetry={async () => {
          const success = await authenticateWithBiometrics();
          if (success) {
            if (session) readyUserIdRef.current = session.user.id;
            setGate({ phase: "ready" });
          }
        }}
        onUsePasswordInstead={async () => {
          // FP-92 guard: never let a failed/declined biometric prompt fall
          // back into the app shell on its own — force a full password +
          // MFA re-authentication instead.
          if (session) await clearDeviceTrust(session.user.id);
          await signOut();
        }}
      />
    );
  }

  // FP-254: keep the existing loading state while the acceptance check is in
  // flight, then show the one-time screen instead of the app if required.
  // Client-side gate only; the server does not block API calls.
  // FP-274: the spinner now waits for BOTH the acceptance and billing answers
  // for this user.
  if (!readyUserId || acceptance?.userId !== readyUserId || billing?.userId !== readyUserId) {
    return (
      <View style={[styles.center, themed.center]}>
        <ActivityIndicator />
      </View>
    );
  }

  if (acceptance.status === "required") {
    return <AcceptanceScreen onAccepted={() => setAcceptance({ userId: readyUserId, status: "clear" })} />;
  }

  // FP-274: paused community. LOCKED can only sign out; READ_ONLY continues
  // into the app once per app session. FULL and GRACE show nothing new.
  if (billing.state === "LOCKED") {
    return <CommunityPausedScreen variant="LOCKED" onContinue={() => {}} onSignOut={signOut} />;
  }

  if (billing.state === "READ_ONLY" && continuedUserId !== readyUserId) {
    return (
      <CommunityPausedScreen
        variant="READ_ONLY"
        onContinue={() => setContinuedUserId(readyUserId)}
        onSignOut={signOut}
      />
    );
  }

  // A Stack wrapping the (tabs) group (My Events / Confirmations) plus
  // every screen that should push over the tab bar and hide it: event
  // detail, edit event, create event, and the profile edit form. The
  // standalone self-report screen used to be registered here too —
  // retired under DIP-FP-152 in favor of inline cards on the Self-Report
  // tab itself. The Profile Card itself is no longer a route — Avatar.tsx now
  // renders it as a positioned popover (a Modal) owned by the avatar
  // component, not something registered here. Not a change to the gate
  // above — only what renders once it says "ready".
  //
  // FP-118: CommunityBanner renders once here, above the Stack, so it's
  // present on every (app)-group screen without any individual screen
  // having to render it itself — Avatar now lives inside the banner too
  // (a global control, not tied to any one screen's subject matter),
  // rather than per-screen headerRight.
  //
  // FP-118 round 2 Grounding Check: an earlier version of this DIP blanked
  // `title`/`headerBackButtonDisplayMode` instead of hiding the header
  // outright, but omitting `title` isn't the same as guaranteeing React
  // Navigation won't fall back to the raw route segment name for it — the
  // exact "(tabs)"-as-literal-text bug from the FP-115 round resurfaced on
  // these five screens despite that fix. headerShown: false removes the
  // whole category of that bug rather than chasing it screen by screen:
  // there's no header left for React Navigation to fall back to a route
  // name for. Each of the five pushed screens now renders its own "‹ Back"
  // link in its own body instead (Event Detail also relocates its Edit
  // button there, in the same row) — matching the same "subject matter
  // owns its own controls" convention web's MemberEditForm already uses
  // for its own "← Back to Members" link.
  return (
    <View style={styles.appShell}>
      <CommunityBanner />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="events/[id]" />
        <Stack.Screen name="events/[id]/edit" />
        <Stack.Screen name="events/create" />
        <Stack.Screen name="profile/edit" />
        <Stack.Screen name="preferences" />
      </Stack>
    </View>
  );
}

function BiometricLockScreen({
  onRetry,
  onUsePasswordInstead,
  themed,
}: {
  onRetry: () => void;
  onUsePasswordInstead: () => void;
  themed: ReturnType<typeof getThemedStyles>;
}) {
  return (
    <View style={[styles.center, themed.center]}>
      <Text style={[styles.title, themed.title]}>Unlock FlockPulse</Text>
      <Pressable style={[styles.button, themed.button]} onPress={onRetry} testID="biometric-retry">
        <Text style={styles.buttonText}>Try Again</Text>
      </Pressable>
      <Pressable style={styles.linkButton} onPress={onUsePasswordInstead} testID="biometric-use-password">
        <Text style={[styles.linkText, themed.linkText]}>Use password instead</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  appShell: {
    flex: 1,
  },
  center: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#fff",
    paddingHorizontal: 24,
  },
  title: {
    fontSize: 20,
    fontWeight: "700",
    marginBottom: 24,
  },
  button: {
    backgroundColor: "#2563eb",
    borderRadius: 8,
    paddingVertical: 14,
    paddingHorizontal: 32,
    alignItems: "center",
  },
  buttonText: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "600",
  },
  linkButton: {
    marginTop: 16,
  },
  linkText: {
    color: "#2563eb",
    fontSize: 14,
  },
});
