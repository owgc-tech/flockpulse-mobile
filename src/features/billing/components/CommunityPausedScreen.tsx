import { useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Svg, { Circle, Rect } from "react-native-svg";
import { useThemeColors } from "@/src/theme/useThemeColors";
import type { ThemeColors } from "@/src/theme/colors";
import {
  LOCKED_BUTTON,
  PAUSED_BODY,
  PAUSED_TITLE,
  READ_ONLY_BUTTON_LINE_1,
  READ_ONLY_BUTTON_LINE_2,
  READ_ONLY_NOTE,
} from "../billingState";

// FP-274 (mobile): the "Your community is paused for now" screen. Nothing
// to buy and nothing to pass on: the member is told to ask their administrator.
// READ_ONLY can carry on into the app (read-only); LOCKED can only sign out.

interface CommunityPausedScreenProps {
  variant: "READ_ONLY" | "LOCKED";
  onContinue: () => void;
  onSignOut: () => Promise<void> | void;
}

const SIGN_OUT_FAILED_MESSAGE = "We couldn't sign you out. Please try again.";

// Only the color-bearing keys from `styles` below, recomputed from the
// current theme at render time (same pattern as AcceptanceScreen).
// The action button is outlined with accent-colored text: accent on the
// screen background is 5.2:1 (light) and 5.7:1 (dark), whereas white on the
// dark accent would only be 3.7:1.
function getThemedStyles(colors: ThemeColors) {
  return StyleSheet.create({
    container: { backgroundColor: colors.background },
    title: { color: colors.text },
    body: { color: colors.text },
    note: { backgroundColor: colors.cardBackground, borderColor: colors.divider },
    noteText: { color: colors.textSecondary },
    button: { borderColor: colors.accent },
    buttonText: { color: colors.accent },
    error: { color: colors.danger },
  });
}

function PauseIcon({ color }: { color: string }) {
  return (
    <Svg width={72} height={72} viewBox="0 0 72 72" accessibilityElementsHidden importantForAccessibility="no">
      <Circle cx={36} cy={36} r={33} stroke={color} strokeWidth={4} fill="none" />
      <Rect x={25} y={22} width={7} height={28} rx={2} fill={color} />
      <Rect x={40} y={22} width={7} height={28} rx={2} fill={color} />
    </Svg>
  );
}

export function CommunityPausedScreen({ variant, onContinue, onSignOut }: CommunityPausedScreenProps) {
  const colors = useThemeColors();
  const themed = useMemo(() => getThemedStyles(colors), [colors]);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSignOut = async () => {
    setError(null);
    setIsSigningOut(true);
    try {
      await onSignOut();
    } catch {
      setError(SIGN_OUT_FAILED_MESSAGE);
      setIsSigningOut(false);
    }
  };

  return (
    <ScrollView
      style={[styles.container, themed.container]}
      contentContainerStyle={styles.content}
      testID="community-paused-screen"
    >
      <View style={styles.icon}>
        <PauseIcon color={colors.accent} />
      </View>

      <Text accessibilityRole="header" style={[styles.title, themed.title]}>
        {PAUSED_TITLE}
      </Text>
      <Text style={[styles.body, themed.body]}>{PAUSED_BODY}</Text>

      {variant === "READ_ONLY" ? (
        <>
          <View style={[styles.note, themed.note]} testID="community-paused-note">
            <Text style={[styles.noteText, themed.noteText]}>{READ_ONLY_NOTE}</Text>
          </View>

          <Pressable
            style={[styles.button, themed.button]}
            onPress={onContinue}
            accessibilityRole="button"
            accessibilityLabel={`${READ_ONLY_BUTTON_LINE_1}, ${READ_ONLY_BUTTON_LINE_2}`}
            testID="community-paused-continue"
          >
            <Text style={[styles.buttonLine1, themed.buttonText]}>{READ_ONLY_BUTTON_LINE_1}</Text>
            <Text style={[styles.buttonLine2, themed.buttonText]}>{READ_ONLY_BUTTON_LINE_2}</Text>
          </Pressable>
        </>
      ) : (
        <Pressable
          style={[styles.button, themed.button]}
          onPress={handleSignOut}
          disabled={isSigningOut}
          accessibilityRole="button"
          accessibilityLabel={LOCKED_BUTTON}
          testID="community-paused-sign-out"
        >
          {isSigningOut ? (
            <ActivityIndicator />
          ) : (
            <Text style={[styles.buttonLine1, themed.buttonText]}>{LOCKED_BUTTON}</Text>
          )}
        </Pressable>
      )}

      {error ? (
        <Text style={[styles.error, themed.error]} testID="community-paused-error">
          {error}
        </Text>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#fff",
  },
  // flexGrow + centered: fits one screen at default text size, and scrolls
  // instead of clipping at larger text sizes.
  content: {
    flexGrow: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 24,
    paddingVertical: 32,
  },
  icon: {
    marginBottom: 24,
  },
  title: {
    fontSize: 24,
    fontWeight: "700",
    textAlign: "center",
    marginBottom: 12,
  },
  body: {
    fontSize: 16,
    lineHeight: 23,
    textAlign: "center",
    marginBottom: 20,
  },
  note: {
    width: "100%",
    borderWidth: 1,
    borderRadius: 12,
    padding: 16,
    marginBottom: 28,
  },
  noteText: {
    fontSize: 15,
    lineHeight: 21,
    textAlign: "center",
  },
  button: {
    width: "100%",
    minHeight: 52,
    borderWidth: 2,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 16,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 8,
  },
  buttonLine1: {
    fontSize: 17,
    fontWeight: "700",
  },
  buttonLine2: {
    fontSize: 13,
    marginTop: 2,
  },
  error: {
    marginTop: 12,
    textAlign: "center",
  },
});
