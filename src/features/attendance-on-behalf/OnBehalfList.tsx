import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  SectionList,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  listPendingOnBehalf,
  recordAttendanceOnBehalf,
} from "@/src/features/attendance-on-behalf/services/attendanceOnBehalf.service";
import {
  groupByEvent,
  isClosedErrorCode,
  onBehalfErrorMessage,
  REASON_MAX_LENGTH,
  rowKey,
  validateOnBehalfInput,
} from "@/src/features/attendance-on-behalf/onBehalf";
import type { OnBehalfStatus, PendingOnBehalfRow } from "@/src/features/attendance-on-behalf/types";
import { useThemeColors } from "@/src/theme/useThemeColors";
import type { ThemeColors } from "@/src/theme/colors";

// FP-334: the Confirm tab's "Not reported" view. Text on an accent fill uses
// `background`, which reads on the accent in both light and dark.
function getThemedStyles(colors: ThemeColors) {
  return StyleSheet.create({
    container: { backgroundColor: colors.background },
    secondary: { color: colors.textSecondary },
    text: { color: colors.text },
    card: { backgroundColor: colors.cardBackground },
    outlined: { backgroundColor: colors.background, borderColor: colors.border },
    filled: { backgroundColor: colors.accent, borderColor: colors.accent },
    filledText: { color: colors.background },
    input: { borderColor: colors.textSecondary, backgroundColor: colors.background, color: colors.text },
    error: { color: colors.danger },
  });
}

type Themed = ReturnType<typeof getThemedStyles>;

// Copied from the Confirm screen.
function formatEventRange(startIso: string, endIso: string): string {
  const start = new Date(startIso);
  const end = new Date(endIso);
  const dateLabel = start.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  const startTime = start.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const endTime = end.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return `${dateLabel}, ${startTime} – ${endTime}`;
}

export function OnBehalfList() {
  const colors = useThemeColors();
  const themed = useMemo(() => getThemedStyles(colors), [colors]);
  const [rows, setRows] = useState<PendingOnBehalfRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setIsRefreshing(true);
    else setIsLoading(true);
    setHasFailed(false);
    try {
      setRows(await listPendingOnBehalf());
    } catch {
      // Includes an older server without this endpoint. Never the raw error.
      setHasFailed(true);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const sections = useMemo(() => groupByEvent(rows), [rows]);

  const removeRow = useCallback((key: string) => {
    setRows((prev) => prev.filter((row) => rowKey(row) !== key));
  }, []);

  if (isLoading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator />
      </View>
    );
  }

  if (hasFailed) {
    return (
      <View style={styles.center}>
        <Text style={[styles.message, themed.error]}>Could not load the list.</Text>
        <Pressable
          style={[styles.retryButton, themed.filled]}
          onPress={() => load()}
          accessibilityRole="button"
          testID="on-behalf-retry"
        >
          <Text style={[styles.buttonText, themed.filledText]}>Try Again</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <SectionList
        style={themed.container}
        contentContainerStyle={styles.listContent}
        sections={sections}
        keyExtractor={rowKey}
        keyboardShouldPersistTaps="handled"
        stickySectionHeadersEnabled={false}
        refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={() => load(true)} />}
        ListHeaderComponent={
          <Text style={[styles.meta, themed.secondary]}>For members who could not report for themselves.</Text>
        }
        ListEmptyComponent={
          <View style={styles.center}>
            <Text style={[styles.message, themed.secondary]}>No members are waiting to be recorded.</Text>
          </View>
        }
        renderSectionHeader={({ section }) => (
          <View style={styles.sectionHeader}>
            <Text style={[styles.eventName, themed.text]}>{section.event_name}</Text>
            <Text style={[styles.meta, themed.secondary]}>
              {formatEventRange(section.event_start_datetime, section.event_end_datetime)}
            </Text>
            {section.event_location_name !== null ? (
              <Text style={[styles.meta, themed.secondary]}>{section.event_location_name}</Text>
            ) : null}
          </View>
        )}
        renderItem={({ item }) => <OnBehalfItem row={item} themed={themed} onRemove={removeRow} />}
      />
    </KeyboardAvoidingView>
  );
}

function OnBehalfItem({
  row,
  themed,
  onRemove,
}: {
  row: PendingOnBehalfRow;
  themed: Themed;
  onRemove: (key: string) => void;
}) {
  const colors = useThemeColors();
  const [choice, setChoice] = useState<OnBehalfStatus | null>(null);
  const [reason, setReason] = useState("");
  // Which button is saving, so the spinner shows on the one that was tapped.
  const [saving, setSaving] = useState<OnBehalfStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isClosed, setIsClosed] = useState(false);

  const key = rowKey(row);
  const name = `${row.member_first_name} ${row.member_last_name}`;
  const isSaving = saving !== null;
  const isConfirmingAbsent = choice === "DID_NOT_ATTEND";

  const save = async (status: OnBehalfStatus) => {
    setChoice(status);
    const invalid = validateOnBehalfInput(status, reason);
    if (invalid) {
      setError(invalid);
      return;
    }

    setError(null);
    setSaving(status);
    try {
      await recordAttendanceOnBehalf({ eventId: row.event_id, memberId: row.member_id, status, reason });
      onRemove(key);
    } catch (err) {
      setError(onBehalfErrorMessage(err));
      setIsClosed(typeof err === "object" && err !== null && "code" in err && isClosedErrorCode(err.code));
      setSaving(null);
    }
  };

  const handleAbsentPress = () => {
    if (isConfirmingAbsent) {
      save("DID_NOT_ATTEND");
      return;
    }
    setChoice("DID_NOT_ATTEND");
    setError(null);
  };

  const renderChoice = (
    value: OnBehalfStatus,
    label: string,
    a11yLabel: string,
    testID: string,
    onPress: () => void
  ) => {
    const selected = choice === value;
    return (
      <Pressable
        style={[styles.button, themed.outlined, selected && themed.filled]}
        onPress={onPress}
        disabled={isSaving}
        accessibilityRole="button"
        accessibilityLabel={a11yLabel}
        accessibilityState={{ selected }}
        testID={testID}
      >
        {saving === value ? (
          <ActivityIndicator color={colors.background} />
        ) : (
          <Text style={[styles.buttonText, themed.text, selected && themed.filledText]}>{label}</Text>
        )}
      </Pressable>
    );
  };

  return (
    <View style={[styles.card, themed.card]} testID={`on-behalf-item-${key}`}>
      <Text style={[styles.name, themed.text]}>{name}</Text>

      {isClosed ? null : (
        <View style={styles.row}>
          {renderChoice("ATTENDED", "Attended", `Record ${name} as attended`, `on-behalf-attended-${key}`, () =>
            save("ATTENDED")
          )}
          {renderChoice(
            "DID_NOT_ATTEND",
            isConfirmingAbsent ? "Confirm Did Not Attend" : "Did Not Attend",
            isConfirmingAbsent ? `Confirm ${name} as did not attend` : `Record ${name} as did not attend`,
            `on-behalf-absent-${key}`,
            handleAbsentPress
          )}
        </View>
      )}

      {!isClosed && choice === "DID_NOT_ATTEND" ? (
        <TextInput
          style={[styles.input, themed.input]}
          value={reason}
          onChangeText={setReason}
          multiline
          maxLength={REASON_MAX_LENGTH}
          editable={!isSaving}
          placeholder="Reason (required)"
          placeholderTextColor={colors.textSecondary}
          accessibilityLabel={`Reason for ${name}`}
        />
      ) : null}

      {error ? <Text style={[styles.errorText, themed.error]}>{error}</Text> : null}

      {isClosed ? (
        <Pressable
          style={[styles.wideButton, themed.outlined]}
          onPress={() => onRemove(key)}
          accessibilityRole="button"
          accessibilityLabel={`Dismiss ${name}`}
          testID={`on-behalf-dismiss-${key}`}
        >
          <Text style={[styles.buttonText, themed.text]}>Dismiss</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  listContent: {
    padding: 16,
    // Keyboard clearance for the last card's reason field, as on Check-In.
    paddingBottom: 300,
    flexGrow: 1,
  },
  center: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingTop: 48,
  },
  message: {
    fontSize: 15,
    textAlign: "center",
  },
  sectionHeader: {
    marginTop: 16,
    marginBottom: 8,
  },
  eventName: {
    fontSize: 15,
    fontWeight: "700",
  },
  meta: {
    fontSize: 14,
    marginTop: 2,
  },
  card: {
    padding: 16,
    borderRadius: 8,
    marginBottom: 12,
  },
  name: {
    fontSize: 16,
    fontWeight: "700",
  },
  row: {
    flexDirection: "row",
    gap: 12,
    marginTop: 12,
  },
  button: {
    flex: 1,
    borderRadius: 8,
    borderWidth: 1,
    paddingVertical: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  wideButton: {
    borderRadius: 8,
    borderWidth: 1,
    paddingVertical: 12,
    alignItems: "center",
    marginTop: 12,
  },
  buttonText: {
    fontSize: 14,
    fontWeight: "600",
    textAlign: "center",
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 12,
    fontSize: 15,
    minHeight: 80,
    textAlignVertical: "top",
  },
  errorText: {
    fontSize: 13,
    marginTop: 8,
  },
  retryButton: {
    marginTop: 16,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
  },
});
