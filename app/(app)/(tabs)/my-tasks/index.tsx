import { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { SwipeableTabScreen } from "@/src/features/navigation/SwipeableTabScreen";
import { ApiError } from "@/src/lib/api";
import { listMyTaskAssignments, submitTaskAssignmentResponse } from "@/src/features/tasks/services/tasks.service";
import { TaskResponsePills } from "@/src/features/tasks/components/TaskResponsePills";
import { syncMyTasksBadge } from "@/src/features/notifications/services/myTasksBadge.service";
import type { MyTaskAssignment, TaskResponseStatus } from "@/src/features/tasks/types";
import { applyTaskResponseToCalendar } from "@/src/features/calendar/taskCalendar.service";
import { useThemeColors } from "@/src/theme/useThemeColors";
import type { ThemeColors } from "@/src/theme/colors";

// Only the color-bearing keys from `styles` below, recomputed from the
// current theme at render time — everything structural stays in the static
// StyleSheet.create() untouched. Merged on top via style arrays, same
// convention as ConfirmationsScreen.
function getThemedStyles(colors: ThemeColors) {
  return StyleSheet.create({
    container: { backgroundColor: colors.background },
    empty: { color: colors.textSecondary },
    card: { backgroundColor: colors.cardBackground },
    taskName: { color: colors.text },
    eventName: { color: colors.text },
    meta: { color: colors.textSecondary },
    error: { color: colors.danger },
    retryButton: { backgroundColor: colors.accent },
  });
}

function formatEventDateTime(iso: string): string {
  const date = new Date(iso);
  const dateLabel = date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  const timeLabel = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return `${dateLabel}, ${timeLabel}`;
}

// DIP-FP-161-5-my-tasks-tab: read-only and purely navigational — no
// accept/decline, no reassignment UI (per the DIP's explicit
// simplification; reassignment happens elsewhere, by an Admin/event
// Owner). Tapping a row navigates to that event's detail screen with only
// `id` (no `event` param) — this endpoint's rows aren't MyEvent-shaped, so
// [id].tsx's own fresh-fetch (see its DIP-FP-161-5 comments) populates the
// screen from scratch instead.
export default function MyTasksScreen() {
  const colors = useThemeColors();
  const themed = useMemo(() => getThemedStyles(colors), [colors]);
  const [items, setItems] = useState<MyTaskAssignment[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setIsRefreshing(true);
    setError(null);
    try {
      const data = await listMyTaskAssignments();
      setItems(data);
      // Gated on isRefresh, not every load — same precedent as Self-Report
      // (see self-report/index.tsx): the tab layout's own effect already
      // syncs the badge on mount and on every foreground transition, so
      // resyncing here too on every focus-triggered load (see
      // useFocusEffect below) would just be a redundant duplicate hit.
      if (isRefresh) {
        syncMyTasksBadge().catch((err) => {
          console.warn("Failed to sync My Tasks badge:", err);
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load your tasks.");
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  // DIP-FP-164: Confirmations/Self-Report were found to be mount-only
  // (plain useEffect, confirmed live — not focus-based, contrary to this
  // DIP's original grounding claim), so there's no existing focus-refetch
  // pattern to mirror. This is a deliberate, scoped addition to My Tasks
  // specifically, per Joseph's direction — Confirmations/Self-Report are
  // intentionally left as-is. Re-running on every focus (not just mount)
  // doesn't reset isLoading/flash a spinner on casual tab switches, since
  // that only happens on the very first call (isLoading starts true and
  // nothing sets it back to true afterward) — same "quiet unless pulled"
  // philosophy as My Events' own focus-driven refresh.
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  // FP-221: pills' submit handler. Success: take my_response from the server
  // reply and resync the badge right away. VALIDATION_ERROR / FORBIDDEN_SCOPE / NOT_FOUND
  // (event started/ended, or the person was replaced): reload so the card
  // reflects reality, then rethrow so the card still shows the server message.
  // Any other failure just rethrows — the card shows it and the previous
  // selection is untouched.
  const handleRespond = async (item: MyTaskAssignment, status: TaskResponseStatus) => {
    try {
      const result = await submitTaskAssignmentResponse(item.id, status);
      setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, my_response: result.status } : i)));
      // FP-342: Reminders / calendar task entry (only when its switch is on).
      // Fire-and-forget: the response never waits for or fails because of it.
      void applyTaskResponseToCalendar({ ...item, my_response: result.status }, result.status);
      syncMyTasksBadge().catch((err) => {
        console.warn("Failed to sync My Tasks badge:", err);
      });
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === "VALIDATION_ERROR" || err.code === "FORBIDDEN_SCOPE" || err.code === "NOT_FOUND")
      ) {
        await load();
      }
      throw err;
    }
  };

  const handlePress = (item: MyTaskAssignment) => {
    router.push({
      pathname: "/(app)/events/[id]",
      params: { id: item.event_id },
    });
  };

  return (
    <SwipeableTabScreen>
    <View style={[styles.container, themed.container]}>
      {isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator />
        </View>
      ) : error ? (
        <View style={styles.center}>
          <Text style={[styles.error, themed.error]}>{error}</Text>
          <Pressable style={[styles.retryButton, themed.retryButton]} onPress={() => load()} testID="my-tasks-retry">
            <Text style={styles.retryButtonText}>Try Again</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          contentContainerStyle={styles.listContent}
          data={items}
          keyExtractor={(item) => item.id}
          refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={() => load(true)} />}
          ListEmptyComponent={
            <View style={styles.center}>
              <Text style={[styles.empty, themed.empty]}>No tasks assigned to you right now</Text>
            </View>
          }
          renderItem={({ item }) => (
            <Pressable
              style={[styles.card, themed.card]}
              onPress={() => handlePress(item)}
              testID={`my-task-item-${item.id}`}
            >
              <Text style={[styles.taskName, themed.taskName]}>{item.task_name}</Text>
              <Text style={[styles.eventName, themed.eventName]}>{item.event_name}</Text>
              <Text style={[styles.meta, themed.meta]}>{formatEventDateTime(item.start_datetime)}</Text>
              <Text style={[styles.meta, themed.meta]}>{item.location_name}</Text>
              <TaskResponsePills
                assignmentId={item.id}
                currentResponse={item.my_response}
                onSubmit={(status) => handleRespond(item, status)}
              />
            </Pressable>
          )}
        />
      )}
    </View>
    </SwipeableTabScreen>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#fff",
  },
  listContent: {
    padding: 16,
    flexGrow: 1,
  },
  center: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingTop: 48,
  },
  empty: {
    fontSize: 15,
    color: "#555",
  },
  card: {
    padding: 16,
    borderRadius: 8,
    backgroundColor: "#f5f5f5",
    marginBottom: 12,
  },
  taskName: {
    fontSize: 13,
    fontWeight: "700",
    textTransform: "uppercase",
    color: "#555",
  },
  eventName: {
    fontSize: 16,
    fontWeight: "700",
    marginTop: 4,
    color: "#111",
  },
  meta: {
    fontSize: 14,
    color: "#555",
    marginTop: 2,
  },
  error: {
    color: "#c0392b",
    fontSize: 13,
    marginTop: 8,
  },
  retryButton: {
    marginTop: 16,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: "#2563eb",
  },
  retryButtonText: {
    color: "#fff",
    fontSize: 15,
    fontWeight: "600",
  },
});
