import { useMemo, useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import type { TextInputProps } from "react-native";
import { Eye, EyeOff } from "lucide-react-native";
import { useThemeColors } from "@/src/theme/useThemeColors";
import { INITIAL_PASSWORD_VISIBLE, nextVisibility, toggleLabel } from "../passwordVisibility";

// FP-301: one password field with a show/hide eye button inside it, used by
// every password field in the app. Takes every TextInput prop except
// secureTextEntry, which this component owns. The caller passes the same
// `style` it used for a plain TextInput (structure plus themed border/text
// colors); the box parts (border, radius, background, horizontal padding) go
// on the row, the text parts (color, font size, vertical padding) on the
// input, so the field looks like the other inputs. The value is never logged.
export type PasswordInputProps = Omit<TextInputProps, "secureTextEntry">;

const ICON_SIZE = 20;

export function PasswordInput({ style, editable, testID, ...inputProps }: PasswordInputProps) {
  const colors = useThemeColors();
  const [visible, setVisible] = useState(INITIAL_PASSWORD_VISIBLE);
  const isEditable = editable !== false;

  const { rowStyle, textStyle } = useMemo(() => {
    const flat = StyleSheet.flatten(style) ?? {};
    return {
      rowStyle: {
        borderWidth: flat.borderWidth,
        borderColor: flat.borderColor,
        borderRadius: flat.borderRadius,
        backgroundColor: flat.backgroundColor,
        paddingLeft: flat.paddingHorizontal ?? flat.paddingLeft,
      },
      textStyle: {
        color: flat.color,
        fontSize: flat.fontSize,
        paddingVertical: flat.paddingVertical,
      },
    };
  }, [style]);

  return (
    <View style={[styles.row, rowStyle]}>
      <TextInput
        {...inputProps}
        style={[styles.input, textStyle]}
        editable={editable}
        secureTextEntry={!visible}
        testID={testID}
      />
      <Pressable
        style={styles.toggle}
        onPress={() => setVisible(nextVisibility)}
        disabled={!isEditable}
        accessibilityRole="button"
        accessibilityLabel={toggleLabel(visible)}
        accessibilityState={{ selected: visible, disabled: !isEditable }}
        testID={testID ? `${testID}-toggle` : undefined}
      >
        {visible ? (
          <EyeOff size={ICON_SIZE} color={colors.textMuted} />
        ) : (
          <Eye size={ICON_SIZE} color={colors.textMuted} />
        )}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
  },
  input: {
    flex: 1,
  },
  toggle: {
    minWidth: 44,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
});
