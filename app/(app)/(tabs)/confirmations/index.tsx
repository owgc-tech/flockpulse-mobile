import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { SwipeableTabScreen } from "@/src/features/navigation/SwipeableTabScreen";
import {
  listPendingConfirmations,
  submitConfirmation,
} from "@/src/features/confirmations/services/confirmations.service";
import { syncConfirmationBadge } from "@/src/features/notifications/services/confirmationBadge.service";
import type { ConfirmationDecision, PendingConfirmationRow } from "@/src/features/confirmations/types";
import { OnBehalfList } from "@/src/features/attendance-on-behalf/OnBehalfList";
import { useThemeColors } from "@/src/theme/useThemeColors";
import type { ThemeColors } from "@/src/theme/colors";

// Only the color-bearing keys from `styles` below, recomputed from the
// current theme at render time — everything structural stays in the static
// StyleSheet.create() untouched. Merged on top via style arrays.
function getThemedStyles(colors: ThemeColors) {
  return StyleSheet.create({
    container: { backgroundColor: colors.background },
    empty: { color: colors.textSecondary },
    card: { backgroundColor: colors.cardBackground },
    eventName: { color: colors.text },
    name: { color: colors.text },
    meta: { color: colors.textSecondary },
    status: { color: colors.text },
    error: { color: colors.danger },
    retryButton: { backgroundColor: colors.accent },
    segments: { backgroundColor: colors.backgroundSecondary },
    segmentSelected: { backgroundColor: colors.accent },
    segmentText: { color: colors.text },
    segmentTextSelected: { color: colors.background },
  });
}

function formatSubmittedAt(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

// DIP-FP-99-adj-1: event_start_datetime/event_end_datetime are now part of
// PendingConfirmationRow (previously only event_id was available).
function formatEventRange(startIso: string, endIso: string): string {
  const start = new Date(startIso);
  const end = new Date(endIso);
  const dateLabel = start.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  const startTime = start.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const endTime = end.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return `${dateLabel}, ${startTime} – ${endTime}`;
}

// FP-334: the two views on this tab.
type ConfirmView = "TO_CONFIRM" | "NOT_REPORTED";

const CONFIRM_VIEWS: { value: ConfirmView; label: string; testID: string }[] = [
  { value: "TO_CONFIRM", label: "To confirm", testID: "confirm-view-to-confirm" },
  { value: "NOT_REPORTED", label: "Not reported", testID: "confirm-view-not-reported" },
];

export default function ConfirmationsScreen() {
  const colors = useThemeColors();
  const themed = useMemo(() => getThemedStyles(colors), [colors]);
  const [items, setItems] = useState<PendingConfirmationRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<ConfirmView>("TO_CONFIRM");
  // FP-334: mounted on first selection, then kept, so switching does not refetch.
  const [hasOpenedNotReported, setHasOpenedNotReported] = useState(false);

  const selectView = (next: ConfirmView) => {
    setView(next);
    if (next === "NOT_REPORTED") setHasOpenedNotReported(true);
  };

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setIsRefreshing(true);
    setError(null);
    try {
      const data = await listPendingConfirmations();
      setItems(data);
      // Gated on isRefresh specifically, not the initial mount load — the
      // tab layout's own useEffect already syncs the badge on mount, so
      // syncing again here at the same moment would just be a redundant
      // duplicate network hit.
      if (isRefresh) {
        syncConfirmationBadge().catch((err) => {
          console.warn("Failed to sync confirmation badge:", err);
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load confirmations.");
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleDecision = async (item: PendingConfirmationRow, decision: ConfirmationDecision) => {
    await submitConfirmation(item.self_report_id, decision);
    setItems((prev) => prev.filter((i) => i.self_report_id !== item.self_report_id));
    // FP-99: beyond the two AC-specified triggers (open/foreground), also
    // resync right after a successful confirm/reject so the badge doesn't
    // sit stale until the next foreground event — cheap, and the tab
    // layout's badge picks this up via the shared store, no prop-drilling.
    syncConfirmationBadge().catch((err) => {
      console.warn("Failed to sync confirmation badge:", err);
    });
  };

  return (
    <SwipeableTabScreen>
    <View style={[styles.container, themed.container]}>
      <View style={[styles.segments, themed.segments]}>
        {CONFIRM_VIEWS.map((option) => {
          const selected = view === option.value;
          return (
            <Pressable
              key={option.value}
              style={[styles.segment, selected && themed.segmentSelected]}
              onPress={() => selectView(option.value)}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              testID={option.testID}
            >
              <Text style={[styles.segmentText, themed.segmentText, selected && themed.segmentTextSelected]}>
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/* FP-334: both views stay mounted (hidden, not removed) so a card's
          in-progress state survives switching. */}
      <View style={[styles.view, view !== "TO_CONFIRM" && styles.hidden]}>
        {isLoading ? (
          <View style={styles.center}>
            <ActivityIndicator />
          </View>
        ) : error ? (
          <View style={styles.center}>
            <Text style={[styles.error, themed.error]}>{error}</Text>
            <Pressable style={[styles.retryButton, themed.retryButton]} onPress={() => load()} testID="confirmations-retry">
              <Text style={styles.retryButtonText}>Try Again</Text>
            </Pressable>
          </View>
        ) : (
          <FlatList
            contentContainerStyle={styles.listContent}
            data={items}
            keyExtractor={(item) => item.self_report_id}
            refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={() => load(true)} />}
            ListEmptyComponent={
              <View style={styles.center}>
                <Text style={[styles.empty, themed.empty]}>No pending confirmations</Text>
              </View>
            }
            renderItem={({ item }) => (
              <ConfirmationItem item={item} onDecision={(decision) => handleDecision(item, decision)} themed={themed} />
            )}
          />
        )}
      </View>

      {hasOpenedNotReported ? (
        <View style={[styles.view, view !== "NOT_REPORTED" && styles.hidden]}>
          <OnBehalfList />
        </View>
      ) : null}
    </View>
    </SwipeableTabScreen>
  );
}

function ConfirmationItem({
  item,
  onDecision,
  themed,
}: {
  item: PendingConfirmationRow;
  onDecision: (decision: ConfirmationDecision) => Promise<void>;
  themed: ReturnType<typeof getThemedStyles>;
}) {
  const [submitting, setSubmitting] = useState<ConfirmationDecision | null>(null);
  const [error, setError] = useState<string | null>(null);
  const attended = item.self_report_status === "SELF_REPORTED_YES";

  const handlePress = async (decision: ConfirmationDecision) => {
    setError(null);
    setSubmitting(decision);
    try {
      await onDecision(decision);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit confirmation.");
      setSubmitting(null);
    }
  };

  return (
    <View style={[styles.card, themed.card]} testID={`confirmation-item-${item.self_report_id}`}>
      <Text style={[styles.eventName, themed.eventName]}>{item.event_name}</Text>
      <Text style={[styles.meta, themed.meta]}>{formatEventRange(item.event_start_datetime, item.event_end_datetime)}</Text>
      <Text style={[styles.meta, themed.meta]}>{item.event_location_name}</Text>
      <Text style={[styles.name, themed.name]}>
        {item.member_first_name} {item.member_last_name}
      </Text>
      <Text style={[styles.meta, themed.meta]}>Submitted {formatSubmittedAt(item.submitted_at)}</Text>
      <Text style={[styles.status, themed.status]}>{attended ? "Self-reported: Attended" : "Self-reported: Did not attend"}</Text>
      {/* Note: the self-report's own decline reason isn't part of this
          endpoint's response (only rsvp_reason, a separate field) — nothing
          to show here for a No report beyond the status itself. */}
      {/* FP-257: feedback is anonymous and never shown to Leaders. */}

      {error ? <Text style={[styles.error, themed.error]}>{error}</Text> : null}

      <View style={styles.row}>
        <Pressable
          style={[styles.button, styles.buttonPrimary]}
          onPress={() => handlePress("CONFIRM")}
          disabled={submitting !== null}
          testID={`confirm-${item.self_report_id}`}
        >
          {submitting === "CONFIRM" ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Attended</Text>}
        </Pressable>
        <Pressable
          style={[styles.button, styles.buttonDanger]}
          onPress={() => handlePress("REJECT")}
          disabled={submitting !== null}
          testID={`reject-${item.self_report_id}`}
        >
          {submitting === "REJECT" ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Did Not Attend</Text>}
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#fff",
  },
  segments: {
    flexDirection: "row",
    marginHorizontal: 16,
    marginTop: 12,
    padding: 4,
    borderRadius: 10,
  },
  segment: {
    flex: 1,
    minHeight: 44,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: 8,
  },
  segmentText: {
    fontSize: 14,
    fontWeight: "600",
  },
  view: {
    flex: 1,
  },
  hidden: {
    display: "none",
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
  eventName: {
    fontSize: 15,
    fontWeight: "700",
    color: "#111",
  },
  name: {
    fontSize: 16,
    fontWeight: "700",
    marginTop: 8,
  },
  meta: {
    fontSize: 14,
    color: "#555",
    marginTop: 2,
  },
  status: {
    fontSize: 14,
    color: "#333",
    marginTop: 6,
    fontWeight: "600",
  },
  row: {
    flexDirection: "row",
    gap: 12,
    marginTop: 12,
  },
  button: {
    flex: 1,
    borderRadius: 8,
    paddingVertical: 12,
    alignItems: "center",
  },
  buttonPrimary: {
    backgroundColor: "#16a34a",
  },
  buttonDanger: {
    backgroundColor: "#dc2626",
  },
  buttonText: {
    color: "#fff",
    fontSize: 14,
    fontWeight: "600",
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
