import { useMemo, useState } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { useThemeColors } from "@/src/theme/useThemeColors";
import type { ThemeColors } from "@/src/theme/colors";
import type { LegalPage } from "@/src/features/legal/acceptance";
import {
  getLegalLinkUrl,
  LEGAL_LINK_OPEN_FAILED_MESSAGE,
  LEGAL_LINKS,
} from "@/src/features/legal/legalLinks";

// FP-185: Privacy Policy, Terms of Service and Help & Support, always
// reachable from the profile card (App Store 5.1.1(i), Google Play User Data
// policy). They open the public pages in the device browser.

// Only the color-bearing keys from `styles` below, recomputed from the
// current theme at render time (same pattern as Avatar and AcceptanceScreen).
function getThemedStyles(colors: ThemeColors) {
  return StyleSheet.create({
    container: { borderTopColor: colors.divider },
    linkText: { color: colors.accent },
    error: { color: colors.danger },
  });
}

export function ProfileLegalLinks() {
  const colors = useThemeColors();
  const themed = useMemo(() => getThemedStyles(colors), [colors]);
  const [error, setError] = useState<string | null>(null);

  const openPage = async (page: LegalPage) => {
    setError(null);
    const url = getLegalLinkUrl(process.env.EXPO_PUBLIC_API_BASE_URL, page);
    if (!url) {
      setError(LEGAL_LINK_OPEN_FAILED_MESSAGE);
      return;
    }
    try {
      await Linking.openURL(url);
    } catch {
      setError(LEGAL_LINK_OPEN_FAILED_MESSAGE);
    }
  };

  return (
    <View style={[styles.container, themed.container]} testID="profile-legal-links">
      {LEGAL_LINKS.map((link) => (
        <Pressable
          key={link.page}
          style={styles.link}
          onPress={() => openPage(link.page)}
          accessibilityRole="link"
          accessibilityLabel={link.label}
          testID={link.testID}
        >
          <Text style={[styles.linkText, themed.linkText]}>{link.label}</Text>
        </Pressable>
      ))}
      {error ? (
        <Text style={[styles.error, themed.error]} testID="legal-link-error">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignSelf: "stretch",
    alignItems: "center",
    marginTop: 16,
    paddingTop: 4,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "#ddd",
  },
  link: {
    minHeight: 44,
    justifyContent: "center",
    alignItems: "center",
  },
  linkText: {
    color: "#2563eb",
    fontSize: 14,
    fontWeight: "600",
  },
  error: {
    color: "#dc2626",
    fontSize: 12,
    textAlign: "center",
    marginTop: 4,
  },
});
