import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { apiFetch } from "@/src/lib/api";
import { useSession } from "@/src/features/auth/hooks/useSession";
import {
  getEventById,
  getEventRoster,
  listMeetingResources,
  listMyEvents,
  recordEventView,
  submitRsvp,
} from "@/src/features/events/services/events.service";
import { notifyEventsRefreshed } from "@/src/features/events/eventListRefreshSignal";
import {
  classifyEventLoadError,
  EVENT_FORBIDDEN_MESSAGE,
  EVENT_NOT_FOUND_MESSAGE,
  type EventLoadFailure,
} from "@/src/features/events/eventLoadError";
import { notifyEventViewed } from "@/src/features/events/eventViewedSignal";
import { EventIndicatorBanners } from "@/src/features/events/components/EventIndicatorBanners";
import {
  acknowledgeAnnouncement,
  getAnnouncementRoster,
} from "@/src/features/announcements/services/announcements.service";
import type { AnnouncementRosterEntry } from "@/src/features/announcements/services/announcements.service";
import { notifyAnnouncementAcknowledged } from "@/src/features/self-reports/selfReportRefreshSignal";
import { fetchMyProfile } from "@/src/features/members/services/myProfile.service";
import { fetchReminderContext } from "@/src/features/notifications/services/reminderContent.service";
import { listEventTaskAssignments, listTasks } from "@/src/features/tasks/services/tasks.service";
import { RsvpControls } from "@/src/features/events/components/RsvpControls";
import { RosterList } from "@/src/features/events/components/RosterList";
import { AssigneeStatePills } from "@/src/features/tasks/components/AssigneeStatePills";
import { buildPillSections, shouldRenderPills } from "@/src/features/tasks/assigneePillSections";
import type { PillSection } from "@/src/features/tasks/assigneePillSections";
import { AnnouncementRosterList } from "@/src/features/events/components/AnnouncementRosterList";
import { getMapUrl, isRsvpWindowOpen, shouldShowRoster } from "@/src/features/events/utils";
import type {
  EventDetail,
  EventTargetSelector,
  MeetingResource,
  MyEvent,
  RosterEntry,
  RosterResponseValue,
  RsvpStatus,
} from "@/src/features/events/types";
import type { EventReminderFormation } from "@/src/features/notifications/types";
import type { EventTaskAssignment, Task } from "@/src/features/tasks/types";
import { useThemeColors } from "@/src/theme/useThemeColors";
import type { ThemeColors } from "@/src/theme/colors";
import { applyRsvpToCalendar } from "@/src/features/calendar/eventCalendar.service";

// Only the color-bearing keys from `styles` below, recomputed from the
// current theme at render time — everything structural stays in the static
// StyleSheet.create() untouched. Merged on top via style arrays.
function getThemedStyles(colors: ThemeColors) {
  return StyleSheet.create({
    container: { backgroundColor: colors.background },
    backLinkText: { color: colors.accent },
    editButton: { backgroundColor: colors.accent + "22" },
    editButtonText: { color: colors.accent },
    center: { backgroundColor: colors.background },
    name: { color: colors.text },
    meta: { color: colors.text },
    metaSecondary: { color: colors.textSecondary },
    locationLink: { color: colors.accent },
    divider: { backgroundColor: colors.divider },
    sectionTitle: { color: colors.text },
    fieldLabel: { color: colors.text },
    fieldValue: { color: colors.text },
    refusedLine: { color: colors.danger },
    error: { color: colors.danger },
    announcementBody: { color: colors.text },
    acknowledgeButton: { backgroundColor: colors.accent },
    acknowledgedText: { color: colors.success },
  });
}

// GET /api/members / GET /api/groups response rows, filtered down via
// ?id= — same shape as MemberGroupPicker's unfiltered fetch of the same two
// endpoints, kept local and untyped-for-export for the same reason: this
// screen is the only consumer of the filtered form.
interface MemberLookupRow {
  id: string;
  first_name: string;
  last_name: string;
}

interface GroupLookupRow {
  id: string;
  name: string;
}

// DIP-FP-161-3-task-wiring: resolves a task assignment's group_ids/
// member_ids into display names — generalized from the old, food-specific
// resolveFoodAssignmentNames (same logic, now used for every task's
// assignee, not just Food Assignment). Each id is looked up independently
// via Promise.allSettled (not Promise.all) so one bad id — e.g. a group
// that's since been soft-deleted — only drops that one name from the list
// rather than failing the whole Tasks section.
async function resolveAssigneeNames(assignment: EventTargetSelector): Promise<string> {
  const groupIds = assignment.group_ids ?? [];
  const memberIds = assignment.member_ids ?? [];

  const [groupSettled, memberSettled] = await Promise.all([
    Promise.allSettled(groupIds.map((id) => apiFetch<GroupLookupRow>(`/api/groups?id=${id}`))),
    Promise.allSettled(memberIds.map((id) => apiFetch<MemberLookupRow>(`/api/members?id=${id}`))),
  ]);

  const groupNames = groupSettled
    .filter((r): r is PromiseFulfilledResult<GroupLookupRow> => r.status === "fulfilled")
    .map((r) => r.value?.name)
    .filter((name): name is string => Boolean(name));

  const memberNames = memberSettled
    .filter((r): r is PromiseFulfilledResult<MemberLookupRow> => r.status === "fulfilled")
    .map((r) => r.value)
    .filter((row): row is MemberLookupRow => Boolean(row))
    .map((row) => `${row.first_name} ${row.last_name}`);

  return [...groupNames, ...memberNames].join(", ");
}

// FP-242: group id -> name for the pill captions; same /api/groups?id= fetch
// and Promise.allSettled pattern as resolveAssigneeNames (a bad id only drops
// its own caption, which then reads "Unknown group").
async function resolveGroupNames(groupIds: string[]): Promise<Map<string, string>> {
  const settled = await Promise.allSettled(groupIds.map((id) => apiFetch<GroupLookupRow>(`/api/groups?id=${id}`)));
  const names = new Map<string, string>();
  settled.forEach((r, i) => {
    if (r.status === "fulfilled" && r.value?.name) names.set(groupIds[i], r.value.name);
  });
  return names;
}

// This screen's local state needs both MyEvent's rsvp_status/rsvp_reason
// (present on the initial route-param object, which is MyEvent-shaped) and
// EventDetail's talk_id/created_by_member_id/owner_member_id (only present
// after the fresh-fetch below resolves and merges in) — EventDetail itself
// represents the endpoint's actual complete, always-present response shape
// (see its doc comment), so those fields are Partial'd here to reflect that
// this component's own state may not have them yet.
type ScreenEvent = MyEvent &
  Partial<Pick<EventDetail, "talk_id" | "created_by_member_id" | "owner_member_id" | "acknowledged_at">>;

// FP-222-mobile: records that the member has now seen this event at `version`
// (the version the screen just fetched) — fire-and-forget: a failure is logged
// and never shown to the user (e.g. airplane mode), and the list is only told
// the event was viewed once the server actually accepted it.
function recordViewFireAndForget(eventId: string, version: number | undefined): void {
  recordEventView(eventId, version)
    .then(() => notifyEventViewed(eventId))
    .catch((err) => {
      console.warn("Failed to record event view:", err);
    });
}

// DIP-FP-225-mobile: compared on local calendar-date parts (year/month/day),
// not the raw ISO timestamps — two instants can fall on the same
// timezone-local day despite differing ISO date substrings (or vice versa),
// so this is the only correct way to detect a genuine multi-day span.
function isSameLocalDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function formatDateTimeRange(startIso: string, endIso: string): string {
  const start = new Date(startIso);
  const end = new Date(endIso);
  const dateLabel = start.toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
  const startTime = start.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const endTime = end.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

  if (isSameLocalDay(start, end)) {
    return `${dateLabel} · ${startTime} – ${endTime}`;
  }

  // Multi-day: the end's time-only ("– 9:00 AM") reads as same-day and is
  // misleading, so it gets the same full weekday/month/day treatment as the
  // start instead of just its time.
  const endDateLabel = end.toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
  return `${dateLabel} · ${startTime} – ${endDateLabel} · ${endTime}`;
}

// Member-branch read-only copy when RSVP controls aren't editable
// (effective_status !== 'SCHEDULED'): distinguishes "hasn't opened yet" from
// "already closed" rather than showing one generic message either way.
function readOnlyRsvpLabel(event: ScreenEvent): string {
  if (event.rsvp_status === "YES") return "You responded: Accepted";
  if (event.rsvp_status === "NO") {
    return event.rsvp_reason ? `You responded: Declined — ${event.rsvp_reason}` : "You responded: Declined";
  }
  if (event.rsvp_status === "TENTATIVE") return "You responded: Tentative";
  return event.effective_status === "DRAFT" ? "Not yet responded" : "RSVP closed";
}

export default function EventDetailScreen() {
  const params = useLocalSearchParams<{ id: string; event?: string }>();
  const { session } = useSession();
  const colors = useThemeColors();
  const themed = useMemo(() => getThemedStyles(colors), [colors]);
  // Every event here is one the viewer is personally an attendee of, so
  // RSVP is always shown; FP-240: the roster is shown to every role (the
  // server decides what each person may see — full list, decline reasons only
  // for Admins/the decliner's leader/the person themself, removed members
  // absent). Guarded on role being known yet (shouldShowRoster) so it defaults
  // to hidden while this screen's own useSession() call is still resolving.
  const role = session?.user.app_metadata?.role;
  const showRoster = shouldShowRoster(role);

  const [event, setEvent] = useState<ScreenEvent | null>(null);
  // FP-222-mobile: the Recently Modified strip stays visible for the WHOLE visit.
  // Each load records a view, so the next fetch (a refocus after Edit, a pull to
  // refresh) comes back with is_modified false — latching the labels here keeps the
  // strip on screen until the member leaves. null = not modified at any point in
  // this visit. Needs Attention is deliberately NOT latched: viewing never changes
  // it, so it simply follows the latest server data.
  const [modifiedLabels, setModifiedLabels] = useState<string[] | null>(null);
  useEffect(() => {
    if (!event?.is_modified) return;
    const next = event.modified_fields ?? [];
    setModifiedLabels((prev) => (prev && prev.join("\u0000") === next.join("\u0000") ? prev : next));
  }, [event?.is_modified, event?.modified_fields]);
  const [parseError, setParseError] = useState(false);
  // FP-244: why the event could not be loaded, so the screen can say so
  // instead of sitting on "Loading…" forever. null = no failure (yet).
  const [loadFailure, setLoadFailure] = useState<EventLoadFailure | null>(null);
  const eventRef = useRef<ScreenEvent | null>(null);
  eventRef.current = event;
  const [myProfileId, setMyProfileId] = useState<string | null>(null);
  const [formationTalk, setFormationTalk] = useState<EventReminderFormation | null>(null);
  const [meetingResource, setMeetingResource] = useState<MeetingResource | null>(null);
  // Distinguishes "still fetching" from "fetched, nothing to show" (e.g. the
  // Formation Talk lookup rejected outright) — without this, a rejected
  // lookup would leave its section reading "Loading…" forever instead of
  // settling on a final answer.
  const [contextLookupsSettled, setContextLookupsSettled] = useState(false);
  // DIP-FP-161-3-task-wiring: replaces prayerLeaderName/foodAssignmentNames.
  // null = not yet loaded (Tasks section renders a Loading row); [] = loaded
  // with nothing assigned (section renders nothing, same "hide if empty"
  // behavior the old individual fields had). Task assignments live in a
  // separate table, not merged into `event`, so — unlike the fields above —
  // nothing on `event` itself changes when an assignment changes; this is
  // why it's loaded via its own function called from useFocusEffect and
  // handleRefresh below instead of the event-field-keyed effect.
  const [taskAssignmentRows, setTaskAssignmentRows] = useState<
    { taskId: string; taskName: string; assigneeNames: string; refusedBy: string[]; pillSections: PillSection[] }[] | null
  >(null);

  const loadTaskAssignmentRows = useCallback(async (eventId: string) => {
    const [tasks, assignments] = await Promise.all([listTasks(), listEventTaskAssignments(eventId)]);
    const taskNameById = new Map<string, string>(tasks.map((t: Task) => [t.id, t.name]));
    const assigned = assignments.filter(
      (a: EventTaskAssignment) =>
        a.assignee && ((a.assignee.group_ids?.length ?? 0) > 0 || (a.assignee.member_ids?.length ?? 0) > 0)
    );
    // FP-242: group captions for the pill sections — each group id fetched
    // once per load, only for rows the server sent states for (owner/Admins).
    const pillGroupIds = [
      ...new Set(
        assigned
          .filter((a: EventTaskAssignment) => (a.assignee_states ?? []).length > 0)
          .flatMap((a: EventTaskAssignment) => a.assignee?.group_ids ?? [])
      ),
    ];
    const groupNameById = await resolveGroupNames(pillGroupIds);
    return Promise.all(
      assigned.map(async (a: EventTaskAssignment) => ({
        taskId: a.task_id,
        taskName: taskNameById.get(a.task_id) ?? "Unknown Task",
        assigneeNames: await resolveAssigneeNames(a.assignee as EventTargetSelector),
        // FP-222-adj-1: names only; the server fills this for the owner/Admins.
        refusedBy: (a.refused_by ?? []).map((r) => r.name),
        // FP-242: empty (-> today's display) for non-managers, older servers
        // and groups with no members right now.
        pillSections: buildPillSections(
          a.assignee_states ?? [],
          a.assignee_states_total ?? 0,
          a.assignee?.group_ids ?? [],
          groupNameById
        ),
      }))
    );
  }, []);

  useEffect(() => {
    // DIP-FP-161-5-my-tasks-tab: no event param at all is a distinct case
    // from malformed JSON — My Tasks navigates here with only `id` (its
    // list rows aren't MyEvent-shaped, so there's nothing valid to pass),
    // relying entirely on the fresh-fetch below to populate `event` from
    // scratch. Leaving event null here (not setting parseError) renders the
    // ordinary "Loading…" state instead of a permanent error.
    if (!params.event) return;
    try {
      // The initial object is MyEvent-shaped (list-screen tap or
      // notification payload) — it never has created_by_member_id, only the
      // fresh-fetch below does. Cast is safe: it's simply absent until the
      // merge below adds it.
      setEvent(JSON.parse(params.event) as ScreenEvent);
    } catch {
      setParseError(true);
    }
  }, [params.event]);

  // DIP-FP-115-mobile-nav-calendar-edit: needed for the ownership half of
  // the Edit-button gate below. No caching, same rationale as Avatar.tsx's
  // fetchMyProfile() call — this screen is opened infrequently enough that
  // an always-fresh network hit is cheap and avoids a stale-role/group bug
  // class entirely.
  useEffect(() => {
    fetchMyProfile()
      .then((profile) => setMyProfileId(profile.id))
      .catch(() => {
        // Leave canEdit's ownership branch resolved as "unknown" rather
        // than blocking the whole screen over a failed profile fetch.
      });
  }, []);

  // The initial event object came baked into a notification's data payload
  // at scheduling time (or route params from the list screen) — it can be
  // stale if the event was edited/cancelled since. Fresh-fetch on every
  // focus (not just mount) and merge over what's already rendered, so
  // returning to this screen after editing elsewhere (e.g. the Edit form,
  // which navigates back via router.back() rather than a fresh push) also
  // picks up the change — FP-120-mobile-adj-1: a mount-only fetch missed
  // that return-from-edit case. getEventById() doesn't return
  // rsvp_status/rsvp_reason (only /api/events/mine does), so spreading it
  // over the previous state can't clobber those fields even though it runs
  // after the initial parse.
  // FP-244: a refused (403 FORBIDDEN_SCOPE) or gone (404) event clears what is
  // shown so stale details never remain, and shows a friendly message. Any
  // other failure only shows a message (with Try Again) while there is nothing
  // on screen yet; with an event already shown it stays a console warning.
  const handleEventLoadError = useCallback((err: unknown) => {
    const kind = classifyEventLoadError(err);
    if (kind === "forbidden" || kind === "not-found") {
      setEvent(null);
      setLoadFailure(kind);
    } else if (!eventRef.current) {
      setLoadFailure("retry");
    }
  }, []);

  const loadEvent = useCallback(() => {
    if (!params.id) return;
    getEventById(params.id)
      .then((fresh) => {
        // DIP-FP-161-5-my-tasks-tab: previously this only ever merged
        // onto an already-known event (prev truthy), since every caller
        // used to pass a full MyEvent-shaped `event` param. My Tasks
        // doesn't have one to pass, so `prev` can now legitimately start
        // null — in that case, build ScreenEvent state directly from the
        // fetch. getEventById's EventDetail response doesn't carry
        // rsvp_status/rsvp_reason (only /api/events/mine's list response
        // does — see EventDetail's own doc comment), so those default to
        // null here; a real value only ever arrives via the list-screen
        // merge path.
        // DIP-FP-223-mobile-adj-2: is_attendee no longer needs a fallback
        // default here — web's PR #211 (FP-223-web-adj-3) made
        // getEventById actually compute and return it for real, so `fresh`
        // already carries the caller's authoritative value.
        setEvent((prev) => (prev ? { ...prev, ...fresh } : { ...fresh, rsvp_status: null, rsvp_reason: null }));
        setLoadFailure(null);
        // FP-222-mobile: once per load, only after a SUCCESSFUL fetch. The flags
        // in `fresh` above are the state before this view is recorded.
        recordViewFireAndForget(params.id, fresh.version);
      })
      .catch((err) => {
        console.warn("Failed to fresh-fetch event:", err);
        handleEventLoadError(err);
      });
    loadTaskAssignmentRows(params.id)
      .then(setTaskAssignmentRows)
      .catch((err) => {
        console.warn("Failed to load task assignments:", err);
        setTaskAssignmentRows([]);
      });
  }, [params.id, loadTaskAssignmentRows, handleEventLoadError]);

  useFocusEffect(
    useCallback(() => {
      loadEvent();
    }, [loadEvent])
  );

  // Formation Talk / Meeting Resource are two independent lookups —
  // Promise.allSettled (not sequential awaits) so one failing can't blank
  // the other, same defensive pattern as myProfileId above. talk_id isn't
  // present on the initial MyEvent-shaped object (only after the
  // fresh-fetch merge above resolves), so this naturally re-runs once that
  // merge lands and picks up the Formation Talk lookup at that point.
  // DIP-FP-161-3-task-wiring: Prayer Leader/Food Assignment removed from
  // this effect — task assignments (which replace them) are loaded
  // separately via loadTaskAssignmentRows above, since they live in a
  // separate table with no corresponding field on `event` to key this
  // effect's dependency array on.
  useEffect(() => {
    if (!event) return;
    setContextLookupsSettled(false);

    Promise.allSettled([
      event.talk_id ? fetchReminderContext(event.id) : Promise.resolve(null),
      // Only the id is on the event itself — the display name and actual
      // join_url live on the tracked resource, same reasoning as the
      // Formation Talk lookup above.
      event.online_meeting_resource_id
        ? listMeetingResources().then(
            (resources) => resources.find((r) => r.id === event.online_meeting_resource_id) ?? null
          )
        : Promise.resolve(null),
    ]).then(([talkResult, meetingResourceResult]) => {
      if (talkResult.status === "fulfilled" && talkResult.value?.formation) {
        setFormationTalk(talkResult.value.formation);
      }
      if (meetingResourceResult.status === "fulfilled" && meetingResourceResult.value) {
        setMeetingResource(meetingResourceResult.value);
      }
      setContextLookupsSettled(true);
    });
  }, [event?.id, event?.talk_id, event?.online_meeting_resource_id]);

  const [isRefreshing, setIsRefreshing] = useState(false);
  const [rosterRefreshTrigger, setRosterRefreshTrigger] = useState(0);

  // Pull-to-refresh needs to re-trigger every independent piece of this
  // screen's data, not just the event: re-fetching and merging the event
  // object already covers the Formation Talk lookup (its own useEffect
  // above is keyed on the relevant event fields, so it re-runs
  // automatically if those actually changed) — but Roster and Tasks each
  // live outside that merge (Roster in its own nested component with its
  // own fetch, Tasks in a separate table with no field on `event` to key
  // off), so both need an explicit reload here.
  const handleRefresh = useCallback(async () => {
    if (!params.id) return;
    setIsRefreshing(true);
    try {
      const fresh = await getEventById(params.id);
      setEvent((prev) => (prev ? { ...prev, ...fresh } : prev));
      setLoadFailure(null);
      recordViewFireAndForget(params.id, fresh.version);
    } catch (err) {
      console.warn("Failed to refresh event:", err);
      handleEventLoadError(err);
    }
    try {
      setTaskAssignmentRows(await loadTaskAssignmentRows(params.id));
    } catch (err) {
      console.warn("Failed to refresh task assignments:", err);
    }
    setIsRefreshing(false);
    setRosterRefreshTrigger((t) => t + 1);
  }, [params.id, loadTaskAssignmentRows, handleEventLoadError]);

  if (loadFailure) {
    return (
      <View style={[styles.center, themed.center]}>
        <Pressable onPress={() => router.back()} style={styles.backLink} testID="back-link">
          <Text style={[styles.backLinkText, themed.backLinkText]}>‹ Back</Text>
        </Pressable>
        <Text style={[styles.error, themed.error]} testID="event-load-failure">
          {loadFailure === "forbidden"
            ? EVENT_FORBIDDEN_MESSAGE
            : loadFailure === "not-found"
              ? EVENT_NOT_FOUND_MESSAGE
              : "We couldn't load this event. Please try again."}
        </Text>
        {loadFailure === "retry" ? (
          <Pressable
            onPress={() => {
              setLoadFailure(null);
              loadEvent();
            }}
            style={styles.retryButton}
            accessibilityRole="button"
            testID="event-load-retry"
          >
            <Text style={[styles.backLinkText, themed.backLinkText]}>Try Again</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }

  if (parseError || !event) {
    return (
      <View style={[styles.center, themed.center]}>
        <Pressable onPress={() => router.back()} style={styles.backLink} testID="back-link">
          <Text style={[styles.backLinkText, themed.backLinkText]}>‹ Back</Text>
        </Pressable>
        <Text style={[styles.error, themed.error]}>
          {parseError ? "Couldn't open this event — please go back and try again." : "Loading…"}
        </Text>
      </View>
    );
  }

  // DIP-FP-115-mobile-nav-calendar-edit Grounding Check formula: Admin-tier
  // can edit any event; everyone else only their own. DIP-FP-161-2-event-owner
  // migrated the ownership check from the immutable created_by_member_id to
  // the transferable owner_member_id, so reassigning an event's owner
  // actually transfers this gate. owner_member_id is undefined until the
  // fresh-fetch above resolves, and myProfileId is null until its own fetch
  // resolves — canEdit stays false (button hidden, not flashed-then-hidden)
  // until both are known, same defensive pattern used for showRoster above.
  // Real enforcement is server-side regardless (see updateEvent's doc
  // comment) — this only controls whether the button renders.
  // DIP-FP-191-mobile: mirrors EventListItem's isAnnouncement check exactly —
  // system_key === 'ANNOUNCEMENT' confirmed against web's merged PR #151.
  // event_type is undefined only in the brief window before the fresh-fetch
  // above resolves (see ScreenEvent's doc comment); RsvpSection renders in
  // that window, same as it always has, and this screen re-renders once
  // event_type arrives.
  const isAnnouncement = event.event_type?.system_key === "ANNOUNCEMENT";

  const isAdminTier = role === "ADMIN";
  const canEdit =
    role !== undefined &&
    event.owner_member_id !== undefined &&
    myProfileId !== null &&
    (isAdminTier || event.owner_member_id === myProfileId);

  const handleEditPress = () => {
    router.push({
      pathname: "/(app)/events/[id]/edit",
      params: { id: event.id, event: JSON.stringify(event) },
    });
  };

  // Resource-booked meetings resolve their join link/label from the tracked
  // resource (looked up above); freeform-platform meetings already carry
  // both directly on the event.
  const onlineMeetingLink = event.online_meeting_resource_id
    ? (meetingResource?.join_url ?? null)
    : event.online_meeting_url;
  const onlineMeetingLabel = event.online_meeting_resource_id
    ? `Zoom: ${meetingResource?.name ?? "Join Meeting"}`
    : event.online_meeting_platform_label || "Join Meeting";

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
    <ScrollView
      contentContainerStyle={[styles.container, themed.container]}
      refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={handleRefresh} />}
    >
      <View style={styles.topRow}>
        <Pressable onPress={() => router.back()} style={styles.backLink} testID="back-link">
          <Text style={[styles.backLinkText, themed.backLinkText]}>‹ Back</Text>
        </Pressable>
        {canEdit ? (
          <Pressable style={[styles.editButton, themed.editButton]} onPress={handleEditPress} testID="event-detail-edit">
            <Text style={[styles.editButtonText, themed.editButtonText]}>Edit</Text>
          </Pressable>
        ) : null}
      </View>

      {/* FP-222-mobile: the same Needs Attention / Recently Modified strips as the
          card, at the top of the screen content. They stay up for the whole visit
          (see modifiedLabels above). */}
      <EventIndicatorBanners
        eventId={event.id}
        variant="detail"
        needsAttention={event.needs_attention}
        needsAttentionTasks={event.needs_attention_tasks}
        isModified={modifiedLabels !== null}
        modifiedFields={modifiedLabels ?? []}
      />

      <Text style={[styles.name, themed.name]}>{event.name}</Text>
      {event.event_type ? (
        <Text style={[styles.meta, themed.meta]}>{event.event_type.name}</Text>
      ) : null}
      <Text style={[styles.meta, themed.meta]}>{formatDateTimeRange(event.start_datetime, event.end_datetime)}</Text>
      {isAnnouncement ? (
        // DIP-FP-191-mobile-adj-1: same replacement as EventListItem.tsx —
        // Announcement events carry placeholder location_name/
        // location_address ("Announcement"/"N/A", still forced server-side
        // to satisfy a NOT NULL constraint), a confusing non-functional
        // "open maps" link. Show who posted it instead, plain text, nothing
        // at all if created_by_member is null.
        event.created_by_member ? (
          <Text style={[styles.meta, themed.meta]} testID="event-detail-creator">
            From: {event.created_by_member.first_name} {event.created_by_member.last_name}
          </Text>
        ) : null
      ) : (
        // alignSelf: 'flex-start' keeps the tap area sized to the two text
        // lines — the ScrollView's contentContainerStyle (this Pressable's
        // parent) defaults to alignItems: 'stretch', which would otherwise
        // stretch it to the full screen width.
        <Pressable
          style={styles.locationPressable}
          onPress={async () => Linking.openURL(await getMapUrl(event))}
          testID="event-detail-map"
        >
          <Text style={[styles.meta, themed.meta, styles.locationLink, themed.locationLink]}>{event.location_name}</Text>
          <Text style={[styles.metaSecondary, themed.metaSecondary, styles.locationLink, themed.locationLink]}>{event.location_address}</Text>
        </Pressable>
      )}

      {onlineMeetingLink ? (
        <Pressable
          style={styles.locationPressable}
          onPress={() => Linking.openURL(onlineMeetingLink)}
          testID="event-detail-online-meeting"
        >
          <Text style={[styles.meta, themed.meta, styles.locationLink, themed.locationLink]}>{onlineMeetingLabel}</Text>
        </Pressable>
      ) : event.online_meeting_resource_id ? (
        <Text style={[styles.metaSecondary, themed.metaSecondary]}>
          {contextLookupsSettled ? "Online meeting link not available" : "Loading…"}
        </Text>
      ) : null}

      <View style={[styles.divider, themed.divider]} />

      {/* DIP-FP-161-3-task-wiring: replaces the old separate Prayer
          Leader/Food Assignment rows with a single unified Tasks section —
          taskAssignmentRows === null means still loading; an empty array
          (loaded, nothing assigned) renders nothing, same "hide if empty"
          behavior those two fields had individually. */}
      {taskAssignmentRows === null ? (
        <View style={styles.fieldGroup}>
          <Text style={[styles.sectionTitle, themed.sectionTitle]}>Tasks</Text>
          <Text style={[styles.metaSecondary, themed.metaSecondary]}>Loading…</Text>
        </View>
      ) : taskAssignmentRows.length > 0 ? (
        <View style={styles.fieldGroup}>
          <Text style={[styles.sectionTitle, themed.sectionTitle]}>Tasks</Text>
          {taskAssignmentRows.map((row) => (
            <View key={row.taskId} style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, themed.fieldLabel]}>{row.taskName}</Text>
              {shouldRenderPills(row.pillSections) ? (
                <AssigneeStatePills sections={row.pillSections} testIDPrefix={`event-detail-task-${row.taskId}`} />
              ) : (
                <>
                  <Text style={[styles.fieldValue, themed.fieldValue]}>{row.assigneeNames}</Text>
                  {row.refusedBy.length > 0 ? (
                    <Text
                      style={[styles.fieldValue, styles.refusedLine, themed.refusedLine]}
                      accessibilityLabel={`Refused by ${row.refusedBy.join(", ")}`}
                      testID={`event-detail-task-refused-${row.taskId}`}
                    >
                      Refused: {row.refusedBy.join(", ")}
                    </Text>
                  ) : null}
                </>
              )}
            </View>
          ))}
        </View>
      ) : null}

      {/* talk_id is undefined (not yet fetched) briefly before the
          fresh-fetch merge above resolves, then either a string or
          explicit null — only null (confirmed no talk) hides this
          section outright; undefined still renders it in a loading state. */}
      {event.talk_id !== null ? (
        <View style={styles.fieldGroup}>
          <Text style={[styles.fieldLabel, themed.fieldLabel]}>Training Session</Text>
          {formationTalk ? (
            <>
              <Text style={[styles.fieldValue, themed.fieldValue]}>
                {`${formationTalk.course_name} › ${formationTalk.module_name} › ${formationTalk.talk_name}`}
              </Text>
              {formationTalk.talk_description ? (
                <Text style={[styles.metaSecondary, themed.metaSecondary]}>{formationTalk.talk_description}</Text>
              ) : null}
            </>
          ) : (
            <Text style={[styles.metaSecondary, themed.metaSecondary]}>
              {contextLookupsSettled ? "Not available" : "Loading…"}
            </Text>
          )}
        </View>
      ) : null}

      <View style={[styles.divider, themed.divider]} />

      {isAnnouncement ? (
        <AnnouncementSection event={event} themed={themed} />
      ) : event.is_attendee ? (
        <RsvpSection
          event={event}
          onEventChange={setEvent}
          setRosterRefreshTrigger={setRosterRefreshTrigger}
          themed={themed}
        />
      ) : (
        // DIP-FP-223-mobile-adj-2: is_attendee false means an Admin/owning
        // Leader is viewing this via FP-223's widened visibility, not a
        // genuine invite — same "suppress rather than show something
        // broken" treatment as EventListItem's RSVP prompt.
        null
      )}

      {showRoster ? (
        <>
          <View style={[styles.divider, themed.divider]} />
          {/* DIP-FP-191-mobile-adj-5: same ternary pattern already used one
              section above (AnnouncementSection/RsvpSection) — showRoster
              still gates the whole section unchanged, isAnnouncement only
              decides which roster component renders inside it. */}
          {isAnnouncement ? (
            <AnnouncementRosterSection eventId={event.id} refreshTrigger={rosterRefreshTrigger} themed={themed} />
          ) : (
            <RosterSection eventId={event.id} refreshTrigger={rosterRefreshTrigger} themed={themed} />
          )}
        </>
      ) : null}
    </ScrollView>
    </KeyboardAvoidingView>
  );
}

function RsvpSection({
  event,
  onEventChange,
  setRosterRefreshTrigger,
  themed,
}: {
  event: ScreenEvent;
  onEventChange: (event: ScreenEvent) => void;
  setRosterRefreshTrigger: (updater: (t: number) => number) => void;
  themed: ReturnType<typeof getThemedStyles>;
}) {
  const editable = isRsvpWindowOpen(event);

  const handleSubmit = async (status: RsvpStatus, reason?: string, guestCount?: number) => {
    const response = await submitRsvp(event.id, status, reason, guestCount);
    // Update local state so the screen reflects the new response
    // immediately without a re-fetch. My Events list and this screen's own
    // Roster section pick up the change via DIP-FP-151's mechanisms below —
    // a fire-and-forget listMyEvents() feeding the module-level refresh
    // signal for the list, and bumping rosterRefreshTrigger for the Roster
    // section (both reused from Edit's/pull-to-refresh's existing paths).
    onEventChange({
      ...event,
      rsvp_status: response.rsvp_status,
      rsvp_reason: response.rsvp_reason,
    });
    // FP-176: phone calendar entry (only when the Preferences switch is on).
    // Fire-and-forget: the RSVP never waits for or fails because of it.
    void applyRsvpToCalendar({ ...event, rsvp_status: response.rsvp_status }, response.rsvp_status);
    listMyEvents()
      .then(notifyEventsRefreshed)
      .catch((err) => console.warn("Failed to refresh events list after RSVP:", err));
    setRosterRefreshTrigger((t) => t + 1);
  };

  return (
    <View>
      <Text style={[styles.sectionTitle, themed.sectionTitle]}>Your RSVP</Text>
      <RsvpControls
        currentStatus={event.rsvp_status}
        editable={editable}
        readOnlyLabel={readOnlyRsvpLabel(event)}
        onSubmit={handleSubmit}
        guestsAllowed={event.guests_allowed}
      />
    </View>
  );
}

// DIP-FP-191-mobile: reached three ways — My Events card tap, a Check-In
// list row tap, or an announcement reminder tap — all the same action.
// acknowledgeAnnouncement is idempotent server-side (confirmed against
// web's merged announcement.repository.ts: repeated taps return the same
// row rather than erroring). DIP-FP-191-mobile-adj-1: acknowledged_at
// (web's merged PR #152) now reports true prior state on
// GET /api/events/:id, so this button correctly starts already-acknowledged
// when appropriate instead of always starting tappable — see isAcknowledged
// below for how that's derived.
function AnnouncementSection({
  event,
  themed,
}: {
  event: ScreenEvent;
  themed: ReturnType<typeof getThemedStyles>;
}) {
  // DIP-FP-191-mobile-adj-1 deviation: the DIP specified
  // `useState(!!event.acknowledged_at)`, but that only evaluates once, at
  // this component's first mount. Two of the three entry points into this
  // screen (My Events card tap, an announcement reminder tap) pass a full
  // MyEvent-shaped `event` route param up front — AnnouncementSection
  // mounts on the very first render, before getEventById's fresh-fetch
  // (the only place acknowledged_at actually lands, per its doc comment on
  // EventDetail) resolves. A plain useState initializer would permanently
  // lock in `false` for those two paths regardless of true prior state,
  // since the later merge into `event` doesn't re-run it — defeating the
  // DIP's own stated goal ("correctly shows Acknowledged immediately on
  // every visit"). Only the third entry point (Check-In list tap, which
  // passes just an id and waits for the fresh-fetch) would have worked with
  // the literal instruction. Fixed by deriving the displayed state
  // reactively each render instead: justAcknowledged tracks a same-session
  // tap, isAcknowledged below combines it with the live event prop, so it
  // picks up acknowledged_at the moment the fresh-fetch merge lands,
  // regardless of which entry point was used.
  const [justAcknowledged, setJustAcknowledged] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isAcknowledged = justAcknowledged || !!event.acknowledged_at;

  const handleAcknowledge = async () => {
    setError(null);
    setIsSubmitting(true);
    try {
      await acknowledgeAnnouncement(event.id);
      notifyAnnouncementAcknowledged(event.id);
      setJustAcknowledged(true);
      // FP-204: hand the Events tab a fresh list so it reflects the new
      // Acknowledged state on next focus — same DIP-FP-151 mechanism
      // RsvpSection's handleSubmit above already uses for RSVP.
      listMyEvents()
        .then(notifyEventsRefreshed)
        .catch((err) => console.warn("Failed to refresh events list after acknowledge:", err));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to acknowledge this announcement.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <View>
      <Text style={[styles.sectionTitle, themed.sectionTitle]}>Announcement</Text>
      {event.announcement_body ? (
        <Text style={[styles.announcementBody, themed.announcementBody]}>{event.announcement_body}</Text>
      ) : null}

      {error ? <Text style={[styles.error, themed.error]}>{error}</Text> : null}

      {isAcknowledged ? (
        <Text style={[styles.acknowledgedText, themed.acknowledgedText]} testID="event-detail-acknowledged">
          ✓ Acknowledged
        </Text>
      ) : (
        <Pressable
          style={[styles.acknowledgeButton, themed.acknowledgeButton, isSubmitting && styles.buttonDisabled]}
          onPress={handleAcknowledge}
          disabled={isSubmitting}
          testID="event-detail-acknowledge"
        >
          {isSubmitting ? <ActivityIndicator color="#fff" /> : <Text style={styles.acknowledgeButtonText}>Acknowledge</Text>}
        </Pressable>
      )}
    </View>
  );
}

function RosterSection({
  eventId,
  refreshTrigger,
  themed,
}: {
  eventId: string;
  refreshTrigger: number;
  themed: ReturnType<typeof getThemedStyles>;
}) {
  const [roster, setRoster] = useState<RosterEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadRoster = useCallback(async () => {
    setError(null);
    try {
      const data = await getEventRoster(eventId);
      setRoster(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load roster.");
    }
  }, [eventId]);

  useEffect(() => {
    loadRoster();
  }, [loadRoster, refreshTrigger]);

  return (
    <View>
      {/* DIP-FP-189-mobile-adj-1: positioned here (before the Invitees
          heading, still within this component) rather than as a separate
          top-level section between RsvpSection and RosterSection — the
          DIP's own rationale is that all four numbers come from "the same
          roster array already powering the Invitees list below it," which
          only exists in this component's own `roster` state. Rendering it
          here reuses that single fetch instead of lifting roster state up
          or fetching it twice. */}
      {roster && roster.length > 0 ? <ResponseCountTable roster={roster} themed={themed} /> : null}
      <Text style={[styles.sectionTitle, themed.sectionTitle]}>Invitees</Text>
      {error ? (
        <>
          <Text style={[styles.error, themed.error]}>{error}</Text>
          <Pressable
            style={[styles.acknowledgeButton, styles.rosterRetryButton, themed.acknowledgeButton]}
            onPress={loadRoster}
            testID="roster-retry"
          >
            <Text style={styles.acknowledgeButtonText}>Try Again</Text>
          </Pressable>
        </>
      ) : !roster ? (
        <ActivityIndicator />
      ) : (
        <RosterList entries={roster} />
      )}
    </View>
  );
}

// DIP-FP-191-mobile-adj-5: sibling to RosterSection above, not a shared/
// prop-threaded retrofit of it — RosterEntry's response/rsvp_reason/
// guest_count fields are meaningless for acknowledgement data, so this
// reads from the new Announcement-scoped roster endpoint instead
// (GET /api/announcements/:eventId/roster, FP-191-web-adj-4) via its own
// AnnouncementRosterEntry type. Same useCallback/useEffect load pattern as
// RosterSection.
function AnnouncementRosterSection({
  eventId,
  refreshTrigger,
  themed,
}: {
  eventId: string;
  refreshTrigger: number;
  themed: ReturnType<typeof getThemedStyles>;
}) {
  const [roster, setRoster] = useState<AnnouncementRosterEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadRoster = useCallback(async () => {
    setError(null);
    try {
      const data = await getAnnouncementRoster(eventId);
      setRoster(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load roster.");
    }
  }, [eventId]);

  useEffect(() => {
    loadRoster();
  }, [loadRoster, refreshTrigger]);

  return (
    <View>
      {roster && roster.length > 0 ? <AcknowledgementCountTable roster={roster} themed={themed} /> : null}
      <Text style={[styles.sectionTitle, themed.sectionTitle]}>Recipients</Text>
      {error ? (
        <Text style={[styles.error, themed.error]}>{error}</Text>
      ) : !roster ? (
        <ActivityIndicator />
      ) : (
        <AnnouncementRosterList entries={roster} />
      )}
    </View>
  );
}

// DIP-FP-191-mobile-adj-5: two columns only (Acknowledged / Not Responded),
// computed by reducing over acknowledged_at !== null — no guest logic,
// mirrors ResponseCountTable's shape below otherwise.
function AcknowledgementCountTable({
  roster,
  themed,
}: {
  roster: AnnouncementRosterEntry[];
  themed: ReturnType<typeof getThemedStyles>;
}) {
  const counts = useMemo(() => {
    let acknowledged = 0;
    let notResponded = 0;
    for (const entry of roster) {
      if (entry.acknowledged_at !== null) acknowledged += 1;
      else notResponded += 1;
    }
    return { acknowledged, notResponded };
  }, [roster]);

  return (
    <View style={styles.responseCountTable} testID="acknowledgement-count-table">
      <Text style={[styles.sectionTitle, themed.sectionTitle]}>Summary</Text>
      <View style={styles.responseCountRow}>
        <Text style={[styles.responseCountHeader, themed.fieldLabel]}>Acknowledged</Text>
        <Text style={[styles.responseCountHeader, themed.fieldLabel]}>Not Responded</Text>
      </View>
      <View style={styles.responseCountRow}>
        <Text style={[styles.responseCountValue, themed.fieldValue]} testID="acknowledgement-count-acknowledged">
          {counts.acknowledged}
        </Text>
        <Text style={[styles.responseCountValue, themed.fieldValue]} testID="acknowledgement-count-not-responded">
          {counts.notResponded}
        </Text>
      </View>
    </View>
  );
}

// DIP-FP-189-mobile-adj-1: all four numbers computed client-side by
// reducing over the roster array — no new endpoint. Guest suffixes are
// generic (summed for whichever response's entries carry a guest_count),
// not special-cased to "Yes only" — web's tightened
// rsvps_guest_count_status_check already makes Tentative's total a no-op
// going forward, same reasoning as RosterList's per-entry "+N".
function ResponseCountTable({
  roster,
  themed,
}: {
  roster: RosterEntry[];
  themed: ReturnType<typeof getThemedStyles>;
}) {
  const counts = useMemo(() => {
    const byResponse: Record<RosterResponseValue, { count: number; guestTotal: number }> = {
      ACCEPTED: { count: 0, guestTotal: 0 },
      TENTATIVE: { count: 0, guestTotal: 0 },
      DECLINED: { count: 0, guestTotal: 0 },
      NOT_RESPONDED: { count: 0, guestTotal: 0 },
    };
    for (const entry of roster) {
      byResponse[entry.response].count += 1;
      byResponse[entry.response].guestTotal += entry.guest_count ?? 0;
    }
    return byResponse;
  }, [roster]);

  const suffix = (guestTotal: number) => (guestTotal > 0 ? ` +${guestTotal}` : "");

  return (
    <View style={styles.responseCountTable} testID="response-count-table">
      <Text style={[styles.sectionTitle, themed.sectionTitle]}>Summary</Text>
      <View style={styles.responseCountRow}>
        <Text style={[styles.responseCountHeader, themed.fieldLabel]}>Accepted</Text>
        <Text style={[styles.responseCountHeader, themed.fieldLabel]}>Tentative</Text>
        <Text style={[styles.responseCountHeader, themed.fieldLabel]}>Declined</Text>
        <Text style={[styles.responseCountHeader, themed.fieldLabel]}>Not Responded</Text>
      </View>
      <View style={styles.responseCountRow}>
        <Text style={[styles.responseCountValue, themed.fieldValue]} testID="response-count-accepted">
          {counts.ACCEPTED.count}{suffix(counts.ACCEPTED.guestTotal)}
        </Text>
        <Text style={[styles.responseCountValue, themed.fieldValue]} testID="response-count-tentative">
          {counts.TENTATIVE.count}{suffix(counts.TENTATIVE.guestTotal)}
        </Text>
        <Text style={[styles.responseCountValue, themed.fieldValue]} testID="response-count-declined">
          {counts.DECLINED.count}
        </Text>
        <Text style={[styles.responseCountValue, themed.fieldValue]} testID="response-count-not-responded">
          {counts.NOT_RESPONDED.count}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  container: {
    padding: 24,
    // Extra keyboard-clearance room: RsvpControls'/AnnouncementSection's
    // inputs sit mid-screen, above a Roster/Recipients section whose height
    // varies with the event's actual response count — when that section is
    // short (few RSVPs), the ScrollView otherwise has no runway left to
    // scroll the focused field above the keyboard (FP-203-mobile-adj-1).
    paddingBottom: 300,
    backgroundColor: "#fff",
    flexGrow: 1,
  },
  topRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 16,
  },
  backLink: {
    alignSelf: "flex-start",
  },
  backLinkText: {
    color: "#2563eb",
    fontSize: 15,
    fontWeight: "600",
  },
  retryButton: {
    minHeight: 44,
    justifyContent: "center",
    marginTop: 12,
  },
  editButton: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: "#eff6ff",
    minWidth: 56,
    alignItems: "center",
    justifyContent: "center",
  },
  editButtonText: {
    color: "#2563eb",
    fontSize: 15,
    fontWeight: "600",
    textAlign: "center",
  },
  center: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#fff",
    paddingHorizontal: 24,
  },
  name: {
    fontSize: 22,
    fontWeight: "700",
  },
  meta: {
    fontSize: 15,
    color: "#333",
    marginTop: 8,
  },
  metaSecondary: {
    fontSize: 14,
    color: "#777",
    marginTop: 2,
  },
  locationPressable: {
    alignSelf: "flex-start",
  },
  locationLink: {
    color: "#2563eb",
    textDecorationLine: "underline",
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
  fieldGroup: {
    marginBottom: 16,
  },
  fieldLabel: {
    fontSize: 17,
    fontWeight: "700",
    marginBottom: 2,
  },
  fieldValue: {
    fontSize: 15,
    color: "#333",
  },
  refusedLine: {
    fontWeight: "700",
  },
  error: {
    color: "#c0392b",
    fontSize: 15,
    textAlign: "center",
  },
  announcementBody: {
    fontSize: 15,
    lineHeight: 22,
    marginBottom: 16,
  },
  acknowledgeButton: {
    borderRadius: 8,
    paddingVertical: 12,
    alignItems: "center",
    backgroundColor: "#2563eb",
  },
  rosterRetryButton: {
    alignSelf: "flex-start",
    paddingHorizontal: 20,
    marginTop: 12,
  },
  acknowledgeButtonText: {
    color: "#fff",
    fontSize: 15,
    fontWeight: "600",
  },
  acknowledgedText: {
    fontSize: 15,
    fontWeight: "600",
    color: "#16a34a",
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  responseCountTable: {
    marginBottom: 20,
  },
  responseCountRow: {
    flexDirection: "row",
  },
  responseCountHeader: {
    flex: 1,
    fontSize: 12,
    fontWeight: "600",
    textAlign: "center",
  },
  responseCountValue: {
    flex: 1,
    fontSize: 17,
    fontWeight: "700",
    textAlign: "center",
    marginTop: 4,
  },
});
