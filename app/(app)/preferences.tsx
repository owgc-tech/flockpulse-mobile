import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { router } from "expo-router";
import { listMyEvents } from "@/src/features/events/services/events.service";
import { reconcileEventReminders } from "@/src/features/notifications/services/reminders.service";
import {
  getReminderOffsetHours,
  setReminderOffsetHours,
  getAnnouncementReminderOffsetHours,
  setAnnouncementReminderOffsetHours,
} from "@/src/features/notifications/services/reminderSettings.service";
import { reconcileAnnouncementReminders } from "@/src/features/notifications/services/announcementReminders.service";
import { disableAddEvents, enableAddEvents } from "@/src/features/calendar/eventCalendar.service";
import { getAddEventsEnabled, getAddTasksEnabled } from "@/src/features/calendar/calendarSettings.service";
import { disableAddTasks, enableAddTasks } from "@/src/features/calendar/taskCalendar.service";

const CALENDAR_UNAVAILABLE_MESSAGE =
  "Your phone's calendar can't be used in this version of FlockPulse. Update the app from the App Store or Play Store.";
import { useThemeColors } from "@/src/theme/useThemeColors";
import type { ThemeColors } from "@/src/theme/colors";
import { useThemePreference, type ThemePreference } from "@/src/theme/ThemePreferenceContext";

const APPEARANCE_OPTIONS: { value: ThemePreference; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

// DIP-FP-110: soft cap, not a hard business rule — just keeps a member from
// entering something absurd (e.g. a typo'd extra digit) into a slot.
const MAX_HOURS = 336;

function validateHours(raw: string): number | null {
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > MAX_HOURS) {
    return null;
  }
  return parsed;
}

// Only the color-bearing keys from `styles` below, recomputed from the
// current theme at render time — everything structural stays in the static
// StyleSheet.create() untouched. Merged on top via style arrays.
function getThemedStyles(colors: ThemeColors) {
  return StyleSheet.create({
    container: { backgroundColor: colors.background },
    center: { backgroundColor: colors.background },
    backLinkText: { color: colors.accent },
    title: { color: colors.text },
    label: { color: colors.text },
    input: { borderColor: colors.border, color: colors.text },
    button: { backgroundColor: colors.accent },
    error: { color: colors.danger },
    divider: { backgroundColor: colors.divider },
    sectionTitle: { color: colors.text },
    segmentButton: { backgroundColor: colors.cardBackground, borderColor: colors.border },
    segmentButtonActive: { backgroundColor: colors.accent, borderColor: colors.accent },
    segmentButtonText: { color: colors.text },
    segmentButtonTextActive: { color: "#fff" },
    helperText: { color: colors.textSecondary },
  });
}

export default function PreferencesScreen() {
  const colors = useThemeColors();
  const themed = useMemo(() => getThemedStyles(colors), [colors]);
  const { preference, setPreference } = useThemePreference();
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [slot1Hours, setSlot1Hours] = useState("");
  const [slot2Hours, setSlot2Hours] = useState("");
  // DIP-FP-191-mobile: independent from slot1Hours/slot2Hours above —
  // separate AsyncStorage keys (see reminderSettings.service.ts), same
  // 24h/1h defaults, same before-a-deadline UX, but governs the two
  // Announcement reminders (anchored on end_datetime) rather than the RSVP
  // pre-event reminders (anchored on start_datetime) above.
  const [announcementSlot1Hours, setAnnouncementSlot1Hours] = useState("");
  const [announcementSlot2Hours, setAnnouncementSlot2Hours] = useState("");

  // FP-176: applies immediately like Appearance (no Save).
  const [addEventsOn, setAddEventsOn] = useState(false);
  const [isCalendarBusy, setIsCalendarBusy] = useState(false);
  const [calendarMessage, setCalendarMessage] = useState<string | null>(null);

  const handleAddEventsChange = async (next: boolean) => {
    setCalendarMessage(null);
    setIsCalendarBusy(true);
    try {
      if (!next) {
        await disableAddEvents();
        setAddEventsOn(false);
        return;
      }
      setAddEventsOn(true);
      const result = await enableAddEvents();
      if (result === "on") return;
      setAddEventsOn(false);
      setCalendarMessage(
        result === "unavailable"
          ? CALENDAR_UNAVAILABLE_MESSAGE
          : "FlockPulse needs calendar access to add events. You can allow it in your phone's Settings.",
      );
    } catch (err) {
      console.warn("[calendar] switch change failed", err);
      setAddEventsOn(false);
    } finally {
      setIsCalendarBusy(false);
    }
  };

  // FP-342: separate switch for committed tasks; same immediate behavior.
  const [addTasksOn, setAddTasksOn] = useState(false);
  const [isTasksBusy, setIsTasksBusy] = useState(false);
  const [tasksMessage, setTasksMessage] = useState<string | null>(null);

  const handleAddTasksChange = async (next: boolean) => {
    setTasksMessage(null);
    setIsTasksBusy(true);
    try {
      if (!next) {
        await disableAddTasks();
        setAddTasksOn(false);
        return;
      }
      setAddTasksOn(true);
      const result = await enableAddTasks();
      if (result === "on") return;
      setAddTasksOn(false);
      setTasksMessage(
        result === "unavailable"
          ? CALENDAR_UNAVAILABLE_MESSAGE
          : Platform.OS === "ios"
            ? "FlockPulse needs Reminders access to add tasks. You can allow it in your phone's Settings."
            : "FlockPulse needs calendar access to add tasks. You can allow it in your phone's Settings.",
      );
    } catch (err) {
      console.warn("[calendar] tasks switch change failed", err);
      setAddTasksOn(false);
    } finally {
      setIsTasksBusy(false);
    }
  };

  const load = useCallback(async () => {
    setError(null);
    try {
      const [offsetHours, announcementOffsetHours, calendarOn, tasksOn] = await Promise.all([
        getReminderOffsetHours(),
        getAnnouncementReminderOffsetHours(),
        getAddEventsEnabled(),
        getAddTasksEnabled(),
      ]);
      setAddEventsOn(calendarOn);
      setAddTasksOn(tasksOn);
      setSlot1Hours(String(offsetHours.slot1Hours));
      setSlot2Hours(String(offsetHours.slot2Hours));
      setAnnouncementSlot1Hours(String(announcementOffsetHours.slot1Hours));
      setAnnouncementSlot2Hours(String(announcementOffsetHours.slot2Hours));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load preferences.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleSubmit = async () => {
    const parsedSlot1 = validateHours(slot1Hours);
    const parsedSlot2 = validateHours(slot2Hours);
    const parsedAnnouncementSlot1 = validateHours(announcementSlot1Hours);
    const parsedAnnouncementSlot2 = validateHours(announcementSlot2Hours);
    if (
      parsedSlot1 === null ||
      parsedSlot2 === null ||
      parsedAnnouncementSlot1 === null ||
      parsedAnnouncementSlot2 === null
    ) {
      setError(`Enter a whole number of hours between 1 and ${MAX_HOURS} for each reminder.`);
      return;
    }

    setError(null);
    setIsSubmitting(true);
    try {
      await Promise.all([
        setReminderOffsetHours(parsedSlot1, parsedSlot2),
        setAnnouncementReminderOffsetHours(parsedAnnouncementSlot1, parsedAnnouncementSlot2),
      ]);
      // DIP-FP-110 Grounding Check: reconciliation only otherwise runs on
      // the events list's initial mount / pull-to-refresh, so this applies
      // the new offsets immediately rather than leaving them silent until
      // the member happens to refresh or reopen the app. DIP-FP-191-mobile:
      // same reasoning extended to the new Announcement reminder pair.
      const events = await listMyEvents();
      await Promise.all([reconcileEventReminders(events), reconcileAnnouncementReminders(events)]);
      router.back();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save preferences.");
    } finally {
      setIsSubmitting(false);
    }
  };

  if (isLoading) {
    return (
      <View style={[styles.center, themed.center]}>
        <Pressable onPress={() => router.back()} style={styles.backLink} testID="back-link">
          <Text style={[styles.backLinkText, themed.backLinkText]}>‹ Back</Text>
        </Pressable>
        <ActivityIndicator />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
    <ScrollView contentContainerStyle={[styles.container, themed.container]}>
      <Pressable onPress={() => router.back()} style={styles.backLink} testID="back-link">
        <Text style={[styles.backLinkText, themed.backLinkText]}>‹ Back</Text>
      </Pressable>

      <Text style={[styles.title, themed.title]}>Preferences</Text>

      <Text style={[styles.label, themed.label]}>Reminder 1 (hours before event)</Text>
      <TextInput
        style={[styles.input, themed.input]}
        value={slot1Hours}
        onChangeText={setSlot1Hours}
        keyboardType="number-pad"
        editable={!isSubmitting}
        placeholderTextColor={colors.textMuted}
        testID="preferences-slot1-hours"
      />

      <Text style={[styles.label, themed.label]}>Reminder 2 (hours before event)</Text>
      <TextInput
        style={[styles.input, themed.input]}
        value={slot2Hours}
        onChangeText={setSlot2Hours}
        keyboardType="number-pad"
        editable={!isSubmitting}
        placeholderTextColor={colors.textMuted}
        testID="preferences-slot2-hours"
      />

      <Text style={[styles.label, themed.label]}>Announcement reminder 1 (hours before deadline)</Text>
      <TextInput
        style={[styles.input, themed.input]}
        value={announcementSlot1Hours}
        onChangeText={setAnnouncementSlot1Hours}
        keyboardType="number-pad"
        editable={!isSubmitting}
        placeholderTextColor={colors.textMuted}
        testID="preferences-announcement-slot1-hours"
      />

      <Text style={[styles.label, themed.label]}>Announcement reminder 2 (hours before deadline)</Text>
      <TextInput
        style={[styles.input, themed.input]}
        value={announcementSlot2Hours}
        onChangeText={setAnnouncementSlot2Hours}
        keyboardType="number-pad"
        editable={!isSubmitting}
        placeholderTextColor={colors.textMuted}
        testID="preferences-announcement-slot2-hours"
      />

      {error ? (
        <Text style={[styles.error, themed.error]} testID="preferences-error">
          {error}
        </Text>
      ) : null}

      <Pressable
        style={[styles.button, themed.button, isSubmitting && styles.buttonDisabled]}
        onPress={handleSubmit}
        disabled={isSubmitting}
        testID="preferences-submit"
      >
        {isSubmitting ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Save</Text>}
      </Pressable>

      <View style={[styles.divider, themed.divider]} />

      {/* DIP-FP-145: applies immediately via context update, unlike the
          hours fields above — no Save button for this control, and it's
          placed below Save so it doesn't read as part of what Save applies to. */}
      <Text style={[styles.sectionTitle, themed.sectionTitle]}>Appearance</Text>
      <View style={styles.segmentedControl}>
        {APPEARANCE_OPTIONS.map((option) => (
          <Pressable
            key={option.value}
            style={[
              styles.segmentButton,
              themed.segmentButton,
              option.value === preference && [styles.segmentButtonActive, themed.segmentButtonActive],
            ]}
            onPress={() => setPreference(option.value)}
            testID={`appearance-${option.value}`}
          >
            <Text
              style={[
                styles.segmentButtonText,
                themed.segmentButtonText,
                option.value === preference && [styles.segmentButtonTextActive, themed.segmentButtonTextActive],
              ]}
            >
              {option.label}
            </Text>
          </Pressable>
        ))}
      </View>

      <View style={[styles.divider, themed.divider]} />

      <Text style={[styles.sectionTitle, themed.sectionTitle]}>Calendar</Text>
      <View style={styles.switchRow}>
        <Text style={[styles.switchLabel, themed.label]}>Add accepted events to my calendar</Text>
        <Switch
          value={addEventsOn}
          onValueChange={handleAddEventsChange}
          disabled={isCalendarBusy}
          testID="preferences-calendar-events"
          accessibilityLabel="Add accepted events to my calendar"
        />
      </View>
      <Text style={[styles.helperText, themed.helperText]}>
        Accepted events go to your phone&apos;s main calendar. Tentative and declined events are not added.
      </Text>
      {calendarMessage ? (
        <Text style={[styles.error, themed.error]} testID="preferences-calendar-message">
          {calendarMessage}
        </Text>
      ) : null}

      <View style={[styles.switchRow, styles.switchRowSpaced]}>
        <Text style={[styles.switchLabel, themed.label]}>Add my committed tasks</Text>
        <Switch
          value={addTasksOn}
          onValueChange={handleAddTasksChange}
          disabled={isTasksBusy}
          testID="preferences-calendar-tasks"
          accessibilityLabel="Add my committed tasks"
        />
      </View>
      <Text style={[styles.helperText, themed.helperText]}>
        {Platform.OS === "ios"
          ? 'Committed tasks go to your Reminders and to your calendar as "Task:" entries.'
          : 'Committed tasks go to your calendar as "Task:" entries.'}
      </Text>
      {tasksMessage ? (
        <Text style={[styles.error, themed.error]} testID="preferences-calendar-tasks-message">
          {tasksMessage}
        </Text>
      ) : null}
    </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  container: {
    padding: 24,
    backgroundColor: "#fff",
    flexGrow: 1,
  },
  center: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#fff",
  },
  backLink: {
    alignSelf: "flex-start",
    marginBottom: 16,
  },
  backLinkText: {
    color: "#2563eb",
    fontSize: 15,
    fontWeight: "600",
  },
  title: {
    fontSize: 20,
    fontWeight: "700",
    marginBottom: 8,
  },
  label: {
    fontSize: 14,
    fontWeight: "600",
    marginBottom: 6,
    marginTop: 16,
  },
  input: {
    borderWidth: 1,
    borderColor: "#ccc",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
  },
  button: {
    backgroundColor: "#2563eb",
    borderRadius: 8,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: 32,
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  buttonText: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "600",
  },
  error: {
    color: "#c0392b",
    fontSize: 13,
    marginTop: 16,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: "#ddd",
    marginVertical: 20,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: "700",
    marginBottom: 8,
  },
  segmentedControl: {
    flexDirection: "row",
    gap: 8,
  },
  segmentButton: {
    flex: 1,
    borderWidth: 1,
    borderColor: "#ccc",
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: "center",
  },
  segmentButtonActive: {
    borderColor: "#2563eb",
    backgroundColor: "#2563eb",
  },
  segmentButtonText: {
    fontSize: 14,
    fontWeight: "600",
  },
  segmentButtonTextActive: {
    color: "#fff",
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    marginTop: 4,
  },
  switchRowSpaced: {
    marginTop: 20,
  },
  switchLabel: {
    flex: 1,
    fontSize: 15,
    fontWeight: "600",
  },
  helperText: {
    fontSize: 13,
    marginTop: 6,
  },
});
