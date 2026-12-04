import { useMemo, useState } from "react";
import { Image, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { LoginForm } from "@/src/features/auth/components/LoginForm";
import { consumeSessionExpiredNotice, SESSION_EXPIRED_MESSAGE } from "@/src/features/auth/sessionExpiredNotice";
import { getAssuranceLevel, hasEnrolledTotpFactor, signInWithPassword } from "@/src/features/auth/services/auth.service";
import { useThemeColors } from "@/src/theme/useThemeColors";
import type { ThemeColors } from "@/src/theme/colors";

// Only the color-bearing keys from `styles` below, recomputed from the
// current theme at render time — everything structural stays in the static
// StyleSheet.create() untouched. Merged on top via style arrays.
function getThemedStyles(colors: ThemeColors) {
  return StyleSheet.create({
    container: { backgroundColor: colors.background },
    poweredBy: { color: colors.textSecondary },
    notice: { color: colors.danger },
  });
}

export default function LoginScreen() {
  const colors = useThemeColors();
  const themed = useMemo(() => getThemedStyles(colors), [colors]);
  const [isNavigating, setIsNavigating] = useState(false);
  // FP-230: consumed once on mount so the message shows a single time.
  const [showSessionNotice] = useState(() => consumeSessionExpiredNotice());

  const handleSubmit = async (email: string, password: string) => {
    await signInWithPassword(email, password);
    setIsNavigating(true);

    // FP-89 AC: session alone doesn't grant app access — check assurance
    // level immediately so an aal2-required account never sees the app
    // shell before completing MFA (FP-91).
    const { currentLevel, nextLevel } = await getAssuranceLevel();

    if (nextLevel === "aal2" && currentLevel === "aal1") {
      router.replace("/(auth)/mfa-verify");
      return;
    }

    const hasFactor = await hasEnrolledTotpFactor();
    if (!hasFactor) {
      router.replace("/(auth)/mfa-enroll");
      return;
    }

    router.replace("/(app)");
  };

  return (
    <KeyboardAvoidingView
      style={[styles.container, themed.container]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      {/* FP-303: scrolls so the fields and Sign In can always be reached above
          the keyboard; "handled" lets Sign In and Forgot password work on the
          first tap with the keyboard open. */}
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.logoBlock}>
          <Text style={[styles.poweredBy, themed.poweredBy]}>Powered by:</Text>
          <Image
            source={require("@/assets/flockpulse-logo.png")}
            style={styles.logo}
            resizeMode="contain"
            accessibilityLabel="FlockPulse"
          />
        </View>
        {showSessionNotice && (
          <Text style={[styles.notice, themed.notice]}>{SESSION_EXPIRED_MESSAGE}</Text>
        )}
        <LoginForm onSubmit={isNavigating ? async () => {} : handleSubmit} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#fff",
  },
  content: {
    // FP-303: flexGrow keeps the content centered when it fits; the bottom
    // runway lets Forgot password rise above the keyboard (same idea as the
    // FP-203 runway on change-password, with a smaller value).
    flexGrow: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 24,
    paddingVertical: 24,
    paddingBottom: 120,
  },
  logoBlock: {
    alignItems: "flex-start",
    marginBottom: 32,
  },
  poweredBy: {
    fontSize: 13,
    marginBottom: 4,
  },
  notice: {
    fontSize: 14,
    textAlign: "center",
    marginBottom: 16,
  },
  logo: {
    // FlockPulseLogo2_AP5.png is a square/stacked mark (measured source: 2000x2000,
    // bundled at 640x640) — fixed width/height rather than a screen-width percentage
    // so it doesn't balloon into an oversized square on tablets. overflow: 'hidden'
    // is a hard backstop against oversized rendering on-device.
    width: 350,
    height: 350,
    overflow: "hidden",
  },
});
