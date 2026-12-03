import { useEffect, useMemo, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { MfaVerifyForm } from "@/src/features/auth/components/MfaVerifyForm";
import {
  forceLocalSignOut,
  getAssuranceLevel,
  getTotpFactorId,
  hasEnrolledTotpFactor,
  verifyTotpChallenge,
} from "@/src/features/auth/services/auth.service";
import {
  isBiometricHardwareAvailable,
  markDeviceTrusted,
  markJustAuthenticated,
} from "@/src/features/auth/services/biometricTrust.service";
import { cancelMfaAndLeave, decideMfaScreen } from "@/src/features/auth/services/mfaCancel";
import { supabase } from "@/src/lib/supabase";
import { useThemeColors } from "@/src/theme/useThemeColors";
import type { ThemeColors } from "@/src/theme/colors";

// Only the color-bearing keys from `styles` below, recomputed from the
// current theme at render time — everything structural stays in the static
// StyleSheet.create() untouched. Merged on top via style arrays.
function getThemedStyles(colors: ThemeColors) {
  return StyleSheet.create({
    container: { backgroundColor: colors.background },
    title: { color: colors.text },
    cancelText: { color: colors.accent },
  });
}

export default function MfaVerifyScreen() {
  const colors = useThemeColors();
  const themed = useMemo(() => getThemedStyles(colors), [colors]);
  const [isLeaving, setIsLeaving] = useState(false);

  // FP-290: re-check the account's factors once when this screen opens, so a
  // factor removed on the server sends the member to setup instead of asking
  // for a code that no longer exists. Never shows an error: any failure just
  // leaves the member on this screen.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const decision = await decideMfaScreen({
          refreshSession: async () => {
            await supabase.auth.refreshSession();
          },
          getAssuranceLevel,
          hasEnrolledTotpFactor,
        });
        if (cancelled) return;
        if (decision === "enroll") router.replace("/(auth)/mfa-enroll");
        else if (decision === "app") router.replace("/(app)");
      } catch {
        // stay on this screen
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // FP-290: leave without a code. forceLocalSignOut never throws; the helper
  // goes to login even if it somehow did.
  const handleCancel = async () => {
    if (isLeaving) return;
    setIsLeaving(true);
    await cancelMfaAndLeave({
      signOut: forceLocalSignOut,
      goToLogin: () => router.replace("/(auth)/login"),
    });
    setIsLeaving(false);
  };

  const handleVerify = async (code: string) => {
    const factorId = await getTotpFactorId();
    if (!factorId) {
      throw new Error("No verified authenticator found for this account.");
    }

    // Session is not established at aal2 — and the app shell is not
    // reachable — until this challengeAndVerify call succeeds (FP-91 AC).
    await verifyTotpChallenge(factorId, code);

    // FP-91 item 14 / FP-92 item 15: mark the device trusted for future
    // biometric-gated reopens once aal2 is established.
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (session) {
      const hardwareAvailable = await isBiometricHardwareAvailable();
      if (hardwareAvailable) {
        await markDeviceTrusted(session.user.id);
        markJustAuthenticated();
      }
    }

    router.replace("/(app)");
  };

  return (
    <KeyboardAvoidingView
      style={[styles.container, themed.container]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <Text style={[styles.title, themed.title]}>Verify It&apos;s You</Text>
      <MfaVerifyForm onSubmit={handleVerify} />
      <Pressable
        style={[styles.cancel, isLeaving && styles.cancelDisabled]}
        onPress={handleCancel}
        disabled={isLeaving}
        accessibilityRole="button"
        accessibilityLabel="Cancel and go back to the login screen"
        testID="mfa-verify-cancel"
      >
        <Text style={[styles.cancelText, themed.cancelText]}>Cancel and back to login</Text>
      </Pressable>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: "center",
    paddingHorizontal: 24,
    backgroundColor: "#fff",
  },
  title: {
    fontSize: 22,
    fontWeight: "700",
    textAlign: "center",
    marginBottom: 24,
  },
  cancel: {
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 16,
  },
  cancelDisabled: {
    opacity: 0.5,
  },
  cancelText: {
    color: "#2563eb",
    fontSize: 15,
    fontWeight: "600",
  },
});
