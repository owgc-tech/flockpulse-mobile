import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { listMyAttendance } from "@/src/features/my-attendance/services/myAttendance.service";
import { myAttendanceLine } from "@/src/features/my-attendance/myAttendance";
import type { MyAttendanceItem } from "@/src/features/my-attendance/types";
import { useThemeColors } from "@/src/theme/useThemeColors";
import type { ThemeColors } from "@/src/theme/colors";

// FP-336: the Check-In tab's "My Attendance" view. Read-only list of the
// caller's own events of the last 12 months. Text on an accent fill uses
// `background`, which reads on the accent in both light and dark.
function getThemedStyles(colors: ThemeColors) {
  return StyleSheet.create({
    container: { backgroundColor: colors.background },
    secondary: { color: colors.textSecondary },
    text: { color: colors.text },
    attended: { color: colors.success },
    card: { backgroundColor: colors.cardBackground },
    error: { color: colors.danger },
    retryButton: { backgroundColor: colors.accent },
    retryButtonText: { color: colors.background },
  });
}

type Themed = ReturnType<typeof getThemedStyles>;

const LOAD_ERROR = "Could not load your attendance. Please try again.";

// Copied from the Check-In screen.
function formatEventRange(startIso: string, endIso: string): string {
  const start = new Date(startIso);
  const end = new Date(endIso);
  const dateLabel = start.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  const startTime = start.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const endTime = end.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return `${dateLabel}, ${startTime} – ${endTime}`;
}

export function MyAttendanceList() {
  const colors = useThemeColors();
  const themed = useMemo(() => getThemedStyles(colors), [colors]);
  const [items, setItems] = useState<MyAttendanceItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setIsRefreshing(true);
    else setIsLoading(true);
    setHasFailed(false);
    try {
      setItems(await listMyAttendance());
    } catch {
      // Includes an older server without this endpoint (non-JSON 404). Never the raw error.
      setHasFailed(true);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (isLoading) {
    return (
      <View style={[styles.container, themed.container, styles.center]}>
        <ActivityIndicator />
      </View>
    );
  }

  if (hasFailed) {
    return (
      <View style={[styles.container, themed.container, styles.center]}>
        <Text style={[styles.message, themed.error]}>{LOAD_ERROR}</Text>
        <Pressable
          style={[styles.retryButton, themed.retryButton]}
          onPress={() => load()}
          accessibilityRole="button"
          testID="my-attendance-retry"
        >
          <Text style={[styles.retryButtonText, themed.retryButtonText]}>Try Again</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={[styles.container, themed.container]}>
      <FlatList
        contentContainerStyle={styles.listContent}
        data={items}
        keyExtractor={(item) => item.event_id}
        refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={() => load(true)} />}
        ListHeaderComponent={<Text style={[styles.header, themed.secondary]}>Last 12 months</Text>}
        ListEmptyComponent={
          <View style={styles.center}>
            <Text style={[styles.message, themed.secondary]}>No attendance in the last 12 months</Text>
          </View>
        }
        renderItem={({ item }) => <MyAttendanceCard item={item} themed={themed} />}
      />
    </View>
  );
}

function MyAttendanceCard({ item, themed }: { item: MyAttendanceItem; themed: Themed }) {
  const when = formatEventRange(item.start_datetime, item.end_datetime);
  const line = myAttendanceLine(item.status, item.source);
  return (
    <View
      style={[styles.card, themed.card]}
      accessible
      accessibilityLabel={[item.event_name, when, line].filter(Boolean).join(", ")}
      testID={`my-attendance-row-${item.event_id}`}
    >
      <Text style={[styles.eventName, themed.text]}>{item.event_name}</Text>
      <Text style={[styles.meta, themed.secondary]}>{when}</Text>
      {line ? (
        <Text style={[styles.status, item.status === "ATTENDED" ? themed.attended : themed.secondary]}>{line}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  center: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingTop: 48,
    paddingHorizontal: 24,
  },
  listContent: {
    padding: 16,
    flexGrow: 1,
  },
  header: {
    fontSize: 13,
    marginBottom: 8,
  },
  message: {
    fontSize: 15,
    textAlign: "center",
  },
  card: {
    padding: 16,
    borderRadius: 8,
    marginBottom: 12,
  },
  eventName: {
    fontSize: 15,
    fontWeight: "700",
  },
  meta: {
    fontSize: 13,
    marginTop: 4,
  },
  status: {
    fontSize: 14,
    fontWeight: "600",
    marginTop: 8,
  },
  retryButton: {
    marginTop: 16,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
  },
  retryButtonText: {
    fontSize: 15,
    fontWeight: "600",
  },
});
