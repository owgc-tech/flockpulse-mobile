import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import DateTimePicker, { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { ApiError } from "@/src/lib/api";
import { listMeetingResources, listMyEvents, updateEvent } from "@/src/features/events/services/events.service";
import { notifyEventsRefreshed } from "@/src/features/events/eventListRefreshSignal";
import {
  formatTaskAssignmentFailures,
  isRemovableTask,
  LOCATION_ADDRESS_MAX_LENGTH,
  planTaskAssignmentOps,
  runTaskAssignmentOps,
  validateLocationAddress,
} from "@/src/features/events/utils";
import { listEventTypes } from "@/src/features/event-types/services/eventTypes.service";
import { fetchTenantSettings } from "@/src/features/tenant/services/tenant.service";
import { feedbackFieldForEdit, showFeedbackSwitch } from "@/src/features/events/feedbackSwitch";
import {
  createEventTaskAssignment,
  deleteEventTaskAssignment,
  listEventTaskAssignments,
  listTasks,
  updateEventTaskAssignment,
} from "@/src/features/tasks/services/tasks.service";
import { isAlwaysShown } from "@/src/features/tasks/alwaysShown";
import type { EventTaskAssignment, Task } from "@/src/features/tasks/types";
import {
  formationDisplayName,
  listCourses,
  listModules,
  listTalks,
} from "@/src/features/formation/services/formation.service";
import { reconcileEventReminders } from "@/src/features/notifications/services/reminders.service";
import { reconcileSelfReportReminders } from "@/src/features/notifications/services/selfReportReminders.service";
import { reconcileConfirmationReminders } from "@/src/features/notifications/services/confirmationReminders.service";
import { reconcileRsvpNudges } from "@/src/features/notifications/services/rsvpNudgeReminders.service";
import { GroupMemberChipPicker } from "@/src/features/shared/components/GroupMemberChipPicker";
import type { TargetSelection } from "@/src/features/shared/components/MemberGroupPicker";
import type { Course, FormationModule, Talk } from "@/src/features/formation/types";
import type { EventDetail, MeetingResource } from "@/src/features/events/types";
import type { EventType } from "@/src/features/event-types/types";
import { useThemeColors } from "@/src/theme/useThemeColors";
import type { ThemeColors } from "@/src/theme/colors";

const EMPTY_SELECTION: TargetSelection = { group_ids: [], member_ids: [] };

// Only the color-bearing keys from `styles` below, recomputed from the
// current theme at render time — everything structural stays in the static
// StyleSheet.create() untouched. Merged on top via style arrays. Shared by
// all three components in this file (EditEventScreen, FormationTalkPicker,
// MeetingResourcePicker), computed once in EditEventScreen and passed down
// as a prop — same convention as confirmations/index.tsx's ConfirmationItem.
function getThemedStyles(colors: ThemeColors) {
  return StyleSheet.create({
    container: { backgroundColor: colors.background },
    backLinkText: { color: colors.accent },
    label: { color: colors.text },
    input: { borderColor: colors.border, color: colors.text },
    inputText: { color: colors.text },
    optionButton: { backgroundColor: colors.backgroundSecondary },
    optionButtonSelected: { backgroundColor: colors.accent },
    optionText: { color: colors.text },
    submitButton: { backgroundColor: colors.accent },
    error: { color: colors.danger },
    // DIP-FP-214-mobile: merged on top of a required field's normal style
    // (or its options-row wrapper) when it was left blank on a failed Save.
    invalidField: { borderColor: colors.danger, borderWidth: 1.5 },
    invalidOptionsRow: { borderColor: colors.danger, borderWidth: 1.5, borderRadius: 8, padding: 8 },
    modalContainer: { backgroundColor: colors.background },
    modalTitle: { color: colors.text },
    doneText: { color: colors.accent },
    linkText: { color: colors.accent },
    iosPickerCard: { backgroundColor: colors.cardBackground },
    iosPickerHeader: { borderBottomColor: colors.border },
    optionRow: { borderBottomColor: colors.border },
    optionRowSelected: { backgroundColor: colors.backgroundSecondary },
    optionLabel: { color: colors.text },
    optionLabelSelected: { color: colors.accent },
    switchCaption: { color: colors.textSecondary },
  });
}

function formatDateTime(date: Date | null): string {
  if (!date) return "Select date & time";
  return date.toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function targetToSelection(target: { group_ids?: string[]; member_ids?: string[] } | null | undefined): TargetSelection {
  return { group_ids: target?.group_ids ?? [], member_ids: target?.member_ids ?? [] };
}

// Duplicated from create.tsx rather than extracted to a shared component —
// the DIP's file list only names MemberGroupPicker as shared, and this is
// still only used from these two screens. Flagged as a candidate for
// extraction if a third consumer shows up.
function FormationTalkPicker({
  talkLabel,
  onChange,
  themed,
}: {
  talkLabel: string | undefined;
  onChange: (talkId: string | undefined, label: string | undefined) => void;
  themed: ReturnType<typeof getThemedStyles>;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [step, setStep] = useState<"course" | "module" | "talk">("course");
  const [courses, setCourses] = useState<Course[]>([]);
  const [modules, setModules] = useState<FormationModule[]>([]);
  const [talks, setTalks] = useState<Talk[]>([]);
  const [selectedCourse, setSelectedCourse] = useState<Course | null>(null);
  const [selectedModule, setSelectedModule] = useState<FormationModule | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const openPicker = () => {
    setIsOpen(true);
    setStep("course");
    setIsLoading(true);
    setError(null);
    listCourses()
      .then(setCourses)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load courses."))
      .finally(() => setIsLoading(false));
  };

  const handleSelectCourse = (course: Course) => {
    setSelectedCourse(course);
    setStep("module");
    setIsLoading(true);
    setError(null);
    listModules(course.id)
      .then(setModules)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load modules."))
      .finally(() => setIsLoading(false));
  };

  const handleSelectModule = (courseModule: FormationModule) => {
    setSelectedModule(courseModule);
    setStep("talk");
    setIsLoading(true);
    setError(null);
    listTalks(courseModule.id)
      .then(setTalks)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load sessions."))
      .finally(() => setIsLoading(false));
  };

  const handleSelectTalk = (talk: Talk) => {
    const label = `${formationDisplayName(selectedCourse!)} › ${formationDisplayName(selectedModule!)} › ${formationDisplayName(talk)}`;
    onChange(talk.id, label);
    setIsOpen(false);
  };

  const handleClear = () => {
    onChange(undefined, undefined);
    setIsOpen(false);
  };

  return (
    <View>
      <Text style={[styles.label, themed.label]}>Training Session (optional)</Text>
      <Pressable style={[styles.input, themed.input]} onPress={openPicker} testID="formation-talk-open">
        <Text style={themed.inputText}>{talkLabel ?? "None"}</Text>
      </Pressable>

      <Modal visible={isOpen} animationType="slide" onRequestClose={() => setIsOpen(false)}>
        <View style={[styles.modalContainer, themed.modalContainer]}>
          <View style={styles.modalHeader}>
            <Text style={[styles.modalTitle, themed.modalTitle]}>
              {step === "course" ? "Select Course" : step === "module" ? "Select Module" : "Select Session"}
            </Text>
            <Pressable onPress={() => setIsOpen(false)} testID="formation-talk-close">
              <Text style={[styles.doneText, themed.doneText]}>Cancel</Text>
            </Pressable>
          </View>

          <View style={styles.modalActionsRow}>
            {step !== "course" ? (
              <Pressable
                onPress={() => setStep(step === "talk" ? "module" : "course")}
                testID="formation-talk-back"
              >
                <Text style={[styles.linkText, themed.linkText]}>‹ Back</Text>
              </Pressable>
            ) : (
              <View />
            )}
            <Pressable onPress={handleClear} testID="formation-talk-clear">
              <Text style={[styles.linkText, themed.linkText]}>Clear selection</Text>
            </Pressable>
          </View>

          {isLoading ? (
            <ActivityIndicator style={styles.center} />
          ) : error ? (
            <Text style={[styles.error, themed.error]}>{error}</Text>
          ) : step === "course" ? (
            <FlatList
              data={courses}
              keyExtractor={(item) => item.id}
              renderItem={({ item }) => (
                <Pressable
                  style={[styles.optionRow, themed.optionRow]}
                  onPress={() => handleSelectCourse(item)}
                  testID={`formation-course-${item.id}`}
                >
                  <Text style={[styles.optionLabel, themed.optionLabel]}>{formationDisplayName(item)}</Text>
                </Pressable>
              )}
            />
          ) : step === "module" ? (
            <FlatList
              data={modules}
              keyExtractor={(item) => item.id}
              renderItem={({ item }) => (
                <Pressable
                  style={[styles.optionRow, themed.optionRow]}
                  onPress={() => handleSelectModule(item)}
                  testID={`formation-module-${item.id}`}
                >
                  <Text style={[styles.optionLabel, themed.optionLabel]}>{formationDisplayName(item)}</Text>
                </Pressable>
              )}
            />
          ) : (
            <FlatList
              data={talks}
              keyExtractor={(item) => item.id}
              renderItem={({ item }) => (
                <Pressable
                  style={[styles.optionRow, themed.optionRow]}
                  onPress={() => handleSelectTalk(item)}
                  testID={`formation-talk-${item.id}`}
                >
                  <Text style={[styles.optionLabel, themed.optionLabel]}>{formationDisplayName(item)}</Text>
                </Pressable>
              )}
            />
          )}
        </View>
      </Modal>
    </View>
  );
}

// Mirrors FormationTalkPicker's modal-list convention (open button + slide-up
// Modal + FlatList), single-level rather than a course/module/talk
// drill-down since meeting resources have no such hierarchy. Duplicated from
// create.tsx for the same reason FormationTalkPicker is duplicated above —
// only these two screens consume it.
function MeetingResourcePicker({
  resourceLabel,
  selectedResourceId,
  onChange,
  themed,
}: {
  resourceLabel: string | undefined;
  selectedResourceId: string | undefined;
  onChange: (resourceId: string | undefined, label: string | undefined) => void;
  themed: ReturnType<typeof getThemedStyles>;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [resources, setResources] = useState<MeetingResource[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const openPicker = () => {
    setIsOpen(true);
    setIsLoading(true);
    setError(null);
    listMeetingResources()
      .then(setResources)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load Zoom accounts."))
      .finally(() => setIsLoading(false));
  };

  const handleSelect = (resource: MeetingResource) => {
    onChange(resource.id, resource.name);
    setIsOpen(false);
  };

  const handleClear = () => {
    onChange(undefined, undefined);
    setIsOpen(false);
  };

  return (
    <View>
      <Text style={[styles.label, themed.label]}>Zoom Account</Text>
      <Pressable style={[styles.input, themed.input]} onPress={openPicker} testID="meeting-resource-open">
        <Text style={themed.inputText}>{resourceLabel ?? "None"}</Text>
      </Pressable>

      <Modal visible={isOpen} animationType="slide" onRequestClose={() => setIsOpen(false)}>
        <View style={[styles.modalContainer, themed.modalContainer]}>
          <View style={styles.modalHeader}>
            <Text style={[styles.modalTitle, themed.modalTitle]}>Select Zoom Account</Text>
            <Pressable onPress={() => setIsOpen(false)} testID="meeting-resource-close">
              <Text style={[styles.doneText, themed.doneText]}>Cancel</Text>
            </Pressable>
          </View>

          <View style={styles.modalActionsRow}>
            <View />
            <Pressable onPress={handleClear} testID="meeting-resource-clear">
              <Text style={[styles.linkText, themed.linkText]}>Clear selection</Text>
            </Pressable>
          </View>

          {isLoading ? (
            <ActivityIndicator style={styles.center} />
          ) : error ? (
            <Text style={[styles.error, themed.error]}>{error}</Text>
          ) : (
            <FlatList
              data={resources}
              keyExtractor={(item) => item.id}
              renderItem={({ item }) => (
                <Pressable
                  style={[
                    styles.optionRow,
                    themed.optionRow,
                    item.id === selectedResourceId && [styles.optionRowSelected, themed.optionRowSelected],
                  ]}
                  onPress={() => handleSelect(item)}
                  testID={`meeting-resource-${item.id}`}
                >
                  <Text
                    style={[
                      styles.optionLabel,
                      themed.optionLabel,
                      item.id === selectedResourceId && [styles.optionLabelSelected, themed.optionLabelSelected],
                    ]}
                  >
                    {item.name}
                  </Text>
                </Pressable>
              )}
            />
          )}
        </View>
      </Modal>
    </View>
  );
}

export default function EditEventScreen() {
  const colors = useThemeColors();
  const themed = useMemo(() => getThemedStyles(colors), [colors]);
  const params = useLocalSearchParams<{ id: string; event?: string }>();

  // Pre-filled directly from the event object passed via route params (the
  // same JSON-over-params pattern used throughout this app) rather than
  // re-fetching — the detail screen that navigated here already holds a
  // freshly-fetched EventDetail. No parse-error UI: getting here at all
  // requires having successfully rendered the detail screen's Edit button
  // first, which only exists once that screen already has a valid event.
  const initialEvent = JSON.parse(params.event ?? "{}") as EventDetail;

  const [name, setName] = useState(initialEvent.name ?? "");
  const [eventTypes, setEventTypes] = useState<EventType[]>([]);
  const [eventTypeId, setEventTypeId] = useState<string | null>(initialEvent.event_type_id ?? null);
  const [startDatetime, setStartDatetime] = useState<Date | null>(
    initialEvent.start_datetime ? new Date(initialEvent.start_datetime) : null
  );
  const [endDatetime, setEndDatetime] = useState<Date | null>(
    initialEvent.end_datetime ? new Date(initialEvent.end_datetime) : null
  );
  const [showIosPicker, setShowIosPicker] = useState<"start" | "end" | null>(null);
  const [iosDraftDate, setIosDraftDate] = useState<Date>(new Date());
  const [locationName, setLocationName] = useState(initialEvent.location_name ?? "");
  const [locationAddress, setLocationAddress] = useState(initialEvent.location_address ?? "");
  // Atlas fix-in-place (DIP-FP-132-FP-133-FP-134 PR review): prefilled from
  // the event's actual override, not always blank — leaving this field
  // as-is and saving previously sent an explicit null (blank = tenant
  // default, same always-sent convention as every other UpdateEventInput
  // field below), silently clearing any existing per-event override on
  // every unrelated edit.
  const [rsvpClosureDays, setRsvpClosureDays] = useState(
    initialEvent.rsvp_closure_days !== null && initialEvent.rsvp_closure_days !== undefined
      ? String(initialEvent.rsvp_closure_days)
      : ""
  );
  // DIP-FP-189-adj-1: mirrors web's EventForm.tsx "Guests Allowed" checkbox.
  const [guestsAllowed, setGuestsAllowed] = useState(initialEvent.guests_allowed ?? false);
  const initialFeedbackEnabled = initialEvent.feedback_enabled ?? true;
  const [feedbackEnabled, setFeedbackEnabled] = useState(initialFeedbackEnabled);
  // FP-335: the community switch. Stays false (switch hidden, nothing sent) on
  // an older server or a failed call.
  const [communityFeedbackEnabled, setCommunityFeedbackEnabled] = useState(false);
  useEffect(() => {
    fetchTenantSettings()
      .then((settings) => setCommunityFeedbackEnabled(settings.feedback_enabled === true))
      .catch(() => {});
  }, []);
  const [meetingMode, setMeetingMode] = useState<"none" | "zoom" | "other">(
    initialEvent.online_meeting_resource_id ? "zoom" : initialEvent.online_meeting_url ? "other" : "none"
  );
  const [onlineMeetingResourceId, setOnlineMeetingResourceId] = useState<string | undefined>(
    initialEvent.online_meeting_resource_id ?? undefined
  );
  // Placeholder until the resolve-on-mount effect below replaces it with the
  // real name — same "id only, no display name on the event itself" gap as
  // talkLabel below, but here it's worth resolving eagerly (rather than only
  // on picker-open) since the list of tracked Zoom accounts is small.
  const [onlineMeetingResourceLabel, setOnlineMeetingResourceLabel] = useState<string | undefined>(
    initialEvent.online_meeting_resource_id ? "Zoom account selected (tap to change)" : undefined
  );
  const [onlineMeetingPlatformLabel, setOnlineMeetingPlatformLabel] = useState(
    initialEvent.online_meeting_platform_label ?? ""
  );
  const [onlineMeetingUrl, setOnlineMeetingUrl] = useState(initialEvent.online_meeting_url ?? "");
  const [target, setTarget] = useState<TargetSelection>(targetToSelection(initialEvent.target));
  const [talkId, setTalkId] = useState<string | undefined>(initialEvent.talk_id ?? undefined);
  // The event only carries talk_id, not the Course › Module › Talk display
  // label — resolving that would mean walking every course/module to find a
  // match. Rather than fake a label, show a plain placeholder that's honest
  // about what's known; opening the picker to actually change it always
  // produces an accurate label, same as create.tsx.
  const [talkLabel, setTalkLabel] = useState<string | undefined>(
    initialEvent.talk_id ? "Session selected (tap to change)" : undefined
  );
  // DIP-FP-161-3-task-wiring: replaces the old dedicated prayerLeader/
  // foodAssignment state. tasks is the fetched catalog; existingAssignments
  // is this event's current event_tasks_assignments rows (fetched below),
  // used both to pre-fill each picker's default value (via
  // initialAssignmentSelection) and, on submit, to diff against the current
  // taskAssignments selections to decide create/update/delete per task.
  // taskAssignments only holds a task's entry once the user has actually
  // changed its picker — until then its default comes from
  // initialAssignmentSelection, avoiding a race between this state's seed
  // and the async existingAssignments fetch.
  const [tasks, setTasks] = useState<Task[]>([]);
  const [existingAssignments, setExistingAssignments] = useState<EventTaskAssignment[]>([]);
  const [taskAssignments, setTaskAssignments] = useState<Record<string, TargetSelection>>({});
  const [addedTaskIds, setAddedTaskIds] = useState<string[]>([]);
  // FP-234: added (non-core) tasks the user hid with Remove. Local only —
  // nothing is sent until Save, so leaving without saving undoes it.
  const [removedTaskIds, setRemovedTaskIds] = useState<string[]>([]);

  const [error, setError] = useState<string | null>(null);
  // DIP-FP-214-mobile: which required fields were blank on the last failed
  // Save. Keyed by the same names used in the handleSubmit checks below;
  // each entry is cleared the moment its field becomes non-empty.
  const [fieldErrors, setFieldErrors] = useState<Record<string, boolean>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    listEventTypes()
      .then(setEventTypes)
      .catch(() => {
        // Left as an empty list rather than blocking the form — the picker
        // simply renders no options if this fails, same non-fatal handling
        // as create.tsx.
      });
  }, []);

  useEffect(() => {
    listTasks()
      .then(setTasks)
      .catch(() => {
        // Same non-fatal handling as listEventTypes above.
      });
  }, []);

  useEffect(() => {
    if (!params.id) return;
    listEventTaskAssignments(params.id)
      .then(setExistingAssignments)
      .catch(() => {
        // Left empty rather than blocking the form — worst case, a
        // previously-assigned task's picker starts blank instead of
        // pre-filled, which the user can just re-enter.
      });
  }, [params.id]);

  const alwaysShownTasks = useMemo(() => tasks.filter((t) => isAlwaysShown(t)), [tasks]);
  // Non-core tasks that already have an assignment need their picker shown
  // immediately, same as the three core tasks always are — not something
  // the user has to "Add" back in.
  const preAssignedNonCoreTaskIds = useMemo(
    () =>
      existingAssignments
        .map((a) => a.task_id)
        .filter((id) => !alwaysShownTasks.some((t) => t.id === id) && !removedTaskIds.includes(id)),
    [existingAssignments, alwaysShownTasks, removedTaskIds]
  );
  const addedTasks = useMemo(
    () => tasks.filter((t) => addedTaskIds.includes(t.id) || preAssignedNonCoreTaskIds.includes(t.id)),
    [tasks, addedTaskIds, preAssignedNonCoreTaskIds]
  );
  const availableToAddTasks = useMemo(
    () =>
      tasks.filter(
        (t) =>
          !isAlwaysShown(t) &&
          !addedTaskIds.includes(t.id) &&
          !preAssignedNonCoreTaskIds.includes(t.id)
      ),
    [tasks, addedTaskIds, preAssignedNonCoreTaskIds]
  );
  const displayedTasks = useMemo(() => [...alwaysShownTasks, ...addedTasks], [alwaysShownTasks, addedTasks]);

  const initialAssignmentSelection = (taskId: string): TargetSelection => {
    const match = existingAssignments.find((a) => a.task_id === taskId);
    return match ? targetToSelection(match.assignee) : EMPTY_SELECTION;
  };

  const setTaskAssignment = (taskId: string, selection: TargetSelection) => {
    setTaskAssignments((prev) => ({ ...prev, [taskId]: selection }));
  };

  // FP-234: hides the row and drops any in-progress selection; the stored
  // assignment (if any) is deleted on Save.
  const handleRemoveTask = (taskId: string) => {
    setRemovedTaskIds((prev) => (prev.includes(taskId) ? prev : [...prev, taskId]));
    setAddedTaskIds((prev) => prev.filter((id) => id !== taskId));
    setTaskAssignments((prev) => {
      const { [taskId]: _dropped, ...rest } = prev;
      return rest;
    });
  };

  const handleAddTask = (taskId: string) => {
    setRemovedTaskIds((prev) => prev.filter((id) => id !== taskId));
    setAddedTaskIds((prev) => (prev.includes(taskId) ? prev : [...prev, taskId]));
  };

  // DIP-FP-189-adj-1 addition, not in the DIP's original file list: this
  // screen had no isAnnouncement concept at all before this DIP — unlike
  // create.tsx, none of its fields (location, meeting, target, talk, tasks)
  // are Announcement-conditional today. That's a real, broader pre-existing
  // gap this DIP doesn't fix (out of scope — see PR description); this
  // derivation exists solely to gate the new Guests Allowed Switch below,
  // mirroring create.tsx's exact check.
  const isAnnouncement = eventTypes.find((t) => t.id === eventTypeId)?.system_key === "ANNOUNCEMENT";
  const showFeedback = showFeedbackSwitch({ communityFeedbackEnabled, isAnnouncement });

  useEffect(() => {
    if (!initialEvent.online_meeting_resource_id) return;
    listMeetingResources()
      .then((resources) => {
        const match = resources.find((r) => r.id === initialEvent.online_meeting_resource_id);
        if (match) setOnlineMeetingResourceLabel(match.name);
      })
      .catch(() => {
        // Leave the existing placeholder if this fails — non-fatal.
      });
  }, []);

  const openDateTimePicker = (which: "start" | "end") => {
    const current = (which === "start" ? startDatetime : endDatetime) ?? new Date();
    if (Platform.OS === "android") {
      // AndroidMode only supports 'date' | 'time' (no combined 'datetime'
      // mode) — pick date first, then time, then combine.
      DateTimePickerAndroid.open({
        value: current,
        mode: "date",
        onChange: (dateEvent, selectedDate) => {
          if (dateEvent.type !== "set" || !selectedDate) return;
          DateTimePickerAndroid.open({
            value: selectedDate,
            mode: "time",
            onChange: (timeEvent, selectedTime) => {
              if (timeEvent.type !== "set" || !selectedTime) return;
              const combined = new Date(selectedDate);
              combined.setHours(selectedTime.getHours(), selectedTime.getMinutes());
              (which === "start" ? setStartDatetime : setEndDatetime)(combined);
              // DIP-FP-214-mobile: picking any value clears that field's
              // blank-highlight (a Date is always truthy once set).
              setFieldErrors((prev) => ({ ...prev, [which === "start" ? "startDatetime" : "endDatetime"]: false }));
            },
          });
        },
      });
    } else {
      setIosDraftDate(current);
      setShowIosPicker(which);
    }
  };

  const handleSubmit = async () => {
    setError(null);

    // DIP-FP-214-mobile: same required-field checks (and same summary
    // message) as before — the only addition is setFieldErrors, which
    // records each individual blank field so its input can be red-bordered
    // below. The if-condition is left byte-for-byte identical so the
    // downstream type-narrowing it provides is unchanged. (This screen has
    // no isAnnouncement validation branch — see the note by the
    // isAnnouncement derivation above — so it's the single non-announcement
    // field set only.)
    if (
      !name.trim() ||
      !eventTypeId ||
      !startDatetime ||
      !endDatetime ||
      !locationName.trim() ||
      !locationAddress.trim()
    ) {
      setFieldErrors({
        name: !name.trim(),
        eventTypeId: !eventTypeId,
        startDatetime: !startDatetime,
        endDatetime: !endDatetime,
        locationName: !locationName.trim(),
        locationAddress: !locationAddress.trim(),
      });
      setError("Please fill in all required fields.");
      return;
    }
    if (target.group_ids.length === 0 && target.member_ids.length === 0) {
      setFieldErrors({ target: true });
      setError("Please select at least one target group or member.");
      return;
    }

    // FP-219-mobile: format/length check on the address (blank already
    // handled above) — mirrors web's validateLocationAddress exactly.
    const addressError = validateLocationAddress(locationAddress);
    if (addressError) {
      setFieldErrors({ locationAddress: true });
      setError(addressError);
      return;
    }

    setFieldErrors({});
    setIsSubmitting(true);
    try {
      // Every field is sent explicitly (null for "cleared"), never omitted —
      // the PATCH route treats an omitted key as "no change" via a JSONB
      // key-presence check, not a truthiness check, so this is a full-form
      // submission, not a sparse diff. See UpdateEventInput's doc comment.
      await updateEvent(params.id, {
        eventTypeId,
        name: name.trim(),
        startDatetime: startDatetime.toISOString(),
        endDatetime: endDatetime.toISOString(),
        locationName: locationName.trim(),
        locationAddress: locationAddress.trim(),
        onlineMeetingResourceId: meetingMode === "zoom" ? (onlineMeetingResourceId ?? null) : null,
        onlineMeetingUrl: meetingMode === "other" && onlineMeetingUrl.trim() ? onlineMeetingUrl.trim() : null,
        onlineMeetingPlatformLabel:
          meetingMode === "other" && onlineMeetingPlatformLabel.trim() ? onlineMeetingPlatformLabel.trim() : null,
        target,
        talkId: talkId ?? null,
        rsvpClosureDays: rsvpClosureDays.trim() ? Number(rsvpClosureDays.trim()) : null,
        guestsAllowed,
        ...feedbackFieldForEdit({ show: showFeedback, value: feedbackEnabled, initial: initialFeedbackEnabled }),
      });

      // DIP-FP-161-3-task-wiring: task assignments are a separate resource
      // from the event itself (event-tasks-assignments), reconciled here as
      // a follow-up step against existingAssignments — created for newly-
      // assigned tasks, updated for changed assignees, deleted for
      // cleared/removed ones. A task left with an empty selection and no
      // prior assignment is a no-op. FP-234: unchanged assignments send
      // nothing, tasks removed with Remove delete their stored assignment,
      // and every failure is reported by task name.
      const ops = planTaskAssignmentOps({
        displayedTasks,
        removedTasks: tasks.filter((t) => removedTaskIds.includes(t.id)),
        existing: existingAssignments,
        getSelection: (taskId) => taskAssignments[taskId] ?? initialAssignmentSelection(taskId),
      });
      const failures = await runTaskAssignmentOps(ops, {
        create: (taskId, selection) => createEventTaskAssignment(params.id, taskId, selection),
        update: updateEventTaskAssignment,
        delete: deleteEventTaskAssignment,
      });
      if (failures.length > 0) {
        setError(formatTaskAssignmentFailures(failures));
        setIsSubmitting(false);
        return;
      }

      // FP-96-FP-97-adj-1: My Events' own mount effect (where reconciliation
      // normally runs) deliberately doesn't refetch on focus, so without
      // this, an edited event's self-report/event reminders would never get
      // rescheduled until the next cold app relaunch or manual pull-to-
      // refresh. Passing the full fetched list (not just this one event)
      // matters — both reconcile functions cancel any already-scheduled
      // reminder whose identifier isn't in the list they're given, so a
      // single-event array would wrongly cancel every other event's
      // reminders.
      const freshEvents = await listMyEvents();
      notifyEventsRefreshed(freshEvents);
      reconcileEventReminders(freshEvents).catch((err) => console.warn("Failed to reconcile event reminders:", err));
      reconcileSelfReportReminders(freshEvents).catch((err) =>
        console.warn("Failed to reconcile self-report reminders:", err)
      );
      reconcileConfirmationReminders().catch((err) =>
        console.warn("Failed to reconcile confirmation reminders:", err)
      );
      reconcileRsvpNudges(freshEvents).catch((err) => console.warn("Failed to reconcile RSVP nudges:", err));
      router.back();
    } catch (err) {
      if (err instanceof ApiError && err.code === "MEETING_RESOURCE_CONFLICT" && err.conflict) {
        const c = err.conflict;
        setError(
          `Zoom account selected is already booked for "${c.eventName}" on ` +
            `${new Date(c.startDatetime).toLocaleString()} by ${c.bookedByName}.`
        );
      } else {
        setError(err instanceof Error ? err.message : "Failed to update event.");
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
    <ScrollView contentContainerStyle={[styles.container, themed.container]}>
      <Pressable onPress={() => router.back()} style={styles.backLink} testID="back-link">
        <Text style={[styles.backLinkText, themed.backLinkText]}>‹ Back</Text>
      </Pressable>

      <Text style={[styles.label, themed.label]}>Name</Text>
      <TextInput
        style={[styles.input, themed.input, fieldErrors.name && themed.invalidField]}
        value={name}
        onChangeText={(text) => {
          setName(text);
          if (text.trim()) setFieldErrors((prev) => ({ ...prev, name: false }));
        }}
        editable={!isSubmitting}
        placeholderTextColor={colors.textMuted}
        testID="edit-event-name"
      />

      <Text style={[styles.label, themed.label]}>Event Type</Text>
      <View style={[styles.optionsRow, fieldErrors.eventTypeId && themed.invalidOptionsRow]}>
        {eventTypes.map((type) => (
          <Pressable
            key={type.id}
            style={[
              styles.optionButton,
              themed.optionButton,
              eventTypeId === type.id && [styles.optionButtonSelected, themed.optionButtonSelected],
            ]}
            onPress={() => {
              setEventTypeId(type.id);
              setFieldErrors((prev) => ({ ...prev, eventTypeId: false }));
            }}
            disabled={isSubmitting}
            testID={`edit-event-type-${type.id}`}
          >
            <Text style={[styles.optionText, themed.optionText, eventTypeId === type.id && styles.optionTextSelected]}>
              {type.name}
            </Text>
          </Pressable>
        ))}
      </View>

      <Text style={[styles.label, themed.label]}>Start</Text>
      <Pressable
        style={[styles.input, themed.input, fieldErrors.startDatetime && themed.invalidField]}
        onPress={() => openDateTimePicker("start")}
        disabled={isSubmitting}
        testID="edit-event-start"
      >
        <Text style={themed.inputText}>{formatDateTime(startDatetime)}</Text>
      </Pressable>

      <Text style={[styles.label, themed.label]}>End</Text>
      <Pressable
        style={[styles.input, themed.input, fieldErrors.endDatetime && themed.invalidField]}
        onPress={() => openDateTimePicker("end")}
        disabled={isSubmitting}
        testID="edit-event-end"
      >
        <Text style={themed.inputText}>{formatDateTime(endDatetime)}</Text>
      </Pressable>

      {/* DIP Grounding Check: display="spinner" fires onChange on every
          wheel tick, not just on a final confirm — committing and closing
          on the very first tick (the old inline behavior) cut the user off
          after adjusting just one wheel (e.g. the hour) before they could
          touch the date or minutes. This tracks the in-progress value in
          iosDraftDate and only commits it to start/endDatetime when Done is
          tapped; Cancel/backdrop discards the draft instead. */}
      <Modal
        visible={Platform.OS === "ios" && showIosPicker !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setShowIosPicker(null)}
      >
        <Pressable
          style={styles.iosPickerBackdrop}
          onPress={() => setShowIosPicker(null)}
          testID="ios-picker-backdrop"
        />
        <View style={[styles.iosPickerCard, themed.iosPickerCard]}>
          <View style={[styles.iosPickerHeader, themed.iosPickerHeader]}>
            <Pressable onPress={() => setShowIosPicker(null)} testID="ios-picker-cancel">
              <Text style={[styles.linkText, themed.linkText]}>Cancel</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                const which = showIosPicker;
                setShowIosPicker(null);
                if (which) {
                  (which === "start" ? setStartDatetime : setEndDatetime)(iosDraftDate);
                  // DIP-FP-214-mobile: committing a value clears that
                  // field's blank-highlight.
                  setFieldErrors((prev) => ({
                    ...prev,
                    [which === "start" ? "startDatetime" : "endDatetime"]: false,
                  }));
                }
              }}
              testID="ios-picker-done"
            >
              <Text style={[styles.doneText, themed.doneText]}>Done</Text>
            </Pressable>
          </View>
          <DateTimePicker
            value={iosDraftDate}
            mode="datetime"
            display="inline"
            themeVariant="light"
            onChange={(_event, selectedDate) => {
              if (selectedDate) setIosDraftDate(selectedDate);
            }}
          />
        </View>
      </Modal>

      <Text style={[styles.label, themed.label]}>RSVP Closure Override (days, optional)</Text>
      <TextInput
        style={[styles.input, themed.input]}
        value={rsvpClosureDays}
        onChangeText={setRsvpClosureDays}
        keyboardType="number-pad"
        editable={!isSubmitting}
        placeholder="Blank = tenant default"
        placeholderTextColor={colors.textMuted}
        testID="edit-event-rsvp-closure-days"
      />

      {!isAnnouncement && (
        // DIP-FP-189-adj-1: mirrors web's EventForm.tsx placement/copy —
        // gated on the isAnnouncement derivation added above, since this
        // field (unlike create.tsx's RSVP Closure Override) had no
        // existing guard to sit next to here.
        <View style={styles.switchRow}>
          <Text style={[styles.label, themed.label, styles.switchLabel]}>
            Guests Allowed{" "}
            <Text style={[styles.switchCaption, themed.switchCaption]}>
              (members can RSVP with a guest headcount)
            </Text>
          </Text>
          <Switch
            value={guestsAllowed}
            onValueChange={setGuestsAllowed}
            disabled={isSubmitting}
            testID="edit-event-guests-allowed"
          />
        </View>
      )}

      {showFeedback ? (
        <View style={styles.switchRow}>
          <Text style={[styles.label, themed.label, styles.switchLabel]}>
            Ask for feedback after this event{" "}
            <Text style={[styles.switchCaption, themed.switchCaption]}>(members can rate and comment after it)</Text>
          </Text>
          <Switch
            value={feedbackEnabled}
            onValueChange={setFeedbackEnabled}
            disabled={isSubmitting}
            testID="edit-event-feedback"
          />
        </View>
      ) : null}

      <Text style={[styles.label, themed.label]}>Location Name</Text>
      <TextInput
        style={[styles.input, themed.input, fieldErrors.locationName && themed.invalidField]}
        value={locationName}
        onChangeText={(text) => {
          setLocationName(text);
          if (text.trim()) setFieldErrors((prev) => ({ ...prev, locationName: false }));
        }}
        editable={!isSubmitting}
        placeholderTextColor={colors.textMuted}
        testID="edit-event-location-name"
      />

      <Text style={[styles.label, themed.label]}>Location Address</Text>
      <TextInput
        style={[styles.input, themed.input, fieldErrors.locationAddress && themed.invalidField]}
        value={locationAddress}
        maxLength={LOCATION_ADDRESS_MAX_LENGTH}
        onChangeText={(text) => {
          setLocationAddress(text);
          if (text.trim()) setFieldErrors((prev) => ({ ...prev, locationAddress: false }));
        }}
        editable={!isSubmitting}
        placeholderTextColor={colors.textMuted}
        testID="edit-event-location-address"
      />

      <Text style={[styles.label, themed.label]}>Online Meeting (optional)</Text>
      <View style={styles.optionsRow}>
        {(["none", "zoom", "other"] as const).map((mode) => (
          <Pressable
            key={mode}
            style={[
              styles.optionButton,
              themed.optionButton,
              meetingMode === mode && [styles.optionButtonSelected, themed.optionButtonSelected],
            ]}
            onPress={() => setMeetingMode(mode)}
            disabled={isSubmitting}
            testID={`edit-event-meeting-mode-${mode}`}
          >
            <Text style={[styles.optionText, themed.optionText, meetingMode === mode && styles.optionTextSelected]}>
              {mode === "none" ? "None" : mode === "zoom" ? "Zoom Account" : "Other Platform"}
            </Text>
          </Pressable>
        ))}
      </View>

      {meetingMode === "zoom" ? (
        <MeetingResourcePicker
          resourceLabel={onlineMeetingResourceLabel}
          selectedResourceId={onlineMeetingResourceId}
          onChange={(id, label) => {
            setOnlineMeetingResourceId(id);
            setOnlineMeetingResourceLabel(label);
          }}
          themed={themed}
        />
      ) : null}

      {meetingMode === "other" ? (
        <>
          <Text style={[styles.label, themed.label]}>Platform Name</Text>
          <TextInput
            style={[styles.input, themed.input]}
            value={onlineMeetingPlatformLabel}
            onChangeText={setOnlineMeetingPlatformLabel}
            editable={!isSubmitting}
            placeholder="e.g. Google Meet"
            placeholderTextColor={colors.textMuted}
            testID="edit-event-meeting-platform-label"
          />

          <Text style={[styles.label, themed.label]}>Meeting Link</Text>
          <TextInput
            style={[styles.input, themed.input]}
            value={onlineMeetingUrl}
            onChangeText={setOnlineMeetingUrl}
            editable={!isSubmitting}
            autoCapitalize="none"
            placeholderTextColor={colors.textMuted}
            testID="edit-event-meeting-url"
          />
        </>
      ) : null}

      <GroupMemberChipPicker
        label="Target Audience"
        value={target}
        invalid={fieldErrors.target}
        onChange={(next) => {
          setTarget(next);
          if (next.group_ids.length > 0 || next.member_ids.length > 0) {
            setFieldErrors((prev) => ({ ...prev, target: false }));
          }
        }}
      />

      <FormationTalkPicker
        talkLabel={talkLabel}
        onChange={(id, label) => {
          setTalkId(id);
          setTalkLabel(label);
        }}
        themed={themed}
      />

      <Text style={[styles.label, themed.label]}>Tasks</Text>
      {displayedTasks.map((task) => (
        <View key={task.id}>
          <GroupMemberChipPicker
            label={`${task.name} (optional)`}
            value={taskAssignments[task.id] ?? initialAssignmentSelection(task.id)}
            onChange={(selection) => setTaskAssignment(task.id, selection)}
            individualOnly={task.individual_only}
          />
          {isRemovableTask(task) ? (
            <Pressable
              onPress={() => handleRemoveTask(task.id)}
              disabled={isSubmitting}
              style={styles.removeTaskLink}
              testID={`edit-event-remove-task-${task.id}`}
            >
              <Text style={[styles.linkText, themed.linkText]}>Remove</Text>
            </Pressable>
          ) : null}
        </View>
      ))}

      {availableToAddTasks.length > 0 ? (
        <>
          <Text style={[styles.label, themed.label]}>Add Task</Text>
          <View style={styles.optionsRow}>
            {availableToAddTasks.map((task) => (
              <Pressable
                key={task.id}
                style={[styles.optionButton, themed.optionButton]}
                onPress={() => handleAddTask(task.id)}
                disabled={isSubmitting}
                testID={`edit-event-add-task-${task.id}`}
              >
                <Text style={[styles.optionText, themed.optionText]}>{task.name}</Text>
              </Pressable>
            ))}
          </View>
        </>
      ) : null}

      {error ? (
        <Text style={[styles.error, themed.error]} testID="edit-event-error">
          {error}
        </Text>
      ) : null}

      <Pressable
        style={[styles.submitButton, themed.submitButton, isSubmitting && styles.buttonDisabled]}
        onPress={handleSubmit}
        disabled={isSubmitting}
        testID="edit-event-submit"
      >
        {isSubmitting ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Save Changes</Text>}
      </Pressable>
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
  backLink: {
    alignSelf: "flex-start",
    marginBottom: 16,
  },
  backLinkText: {
    color: "#2563eb",
    fontSize: 15,
    fontWeight: "600",
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 16,
  },
  switchLabel: {
    flex: 1,
    marginTop: 0,
    marginRight: 12,
  },
  switchCaption: {
    fontSize: 13,
    fontWeight: "400",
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
  optionsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  optionButton: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: "#e5e7eb",
  },
  optionButtonSelected: {
    backgroundColor: "#2563eb",
  },
  optionText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#374151",
  },
  optionTextSelected: {
    color: "#fff",
  },
  submitButton: {
    backgroundColor: "#2563eb",
    borderRadius: 8,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: 32,
    marginBottom: 48,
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
  modalContainer: {
    flex: 1,
    backgroundColor: "#fff",
    paddingTop: 48,
  },
  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: "700",
  },
  doneText: {
    color: "#2563eb",
    fontSize: 16,
    fontWeight: "600",
  },
  modalActionsRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    marginBottom: 8,
  },
  removeTaskLink: {
    alignSelf: "flex-start",
    marginBottom: 12,
  },
  linkText: {
    color: "#2563eb",
    fontSize: 14,
    fontWeight: "600",
  },
  center: {
    marginTop: 24,
  },
  iosPickerBackdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(0,0,0,0.3)",
  },
  iosPickerCard: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "#fff",
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    paddingBottom: 24,
  },
  iosPickerHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#eee",
  },
  optionRow: {
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#eee",
  },
  optionLabel: {
    fontSize: 15,
    color: "#333",
  },
  optionRowSelected: {
    backgroundColor: "#eff6ff",
  },
  optionLabelSelected: {
    color: "#2563eb",
    fontWeight: "700",
  },
});
