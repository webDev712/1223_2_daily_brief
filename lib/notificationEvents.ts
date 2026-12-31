export type NotificationAudience = "all" | "manager";

export type NotificationTone = "info" | "warning" | "danger" | "success";

export const NOTIFICATION_PREFERENCE_GROUPS = [
    { key: "chat_messages", audience: "all", defaultEmail: true, defaultPush: true },
    { key: "mentions", audience: "all", defaultEmail: true, defaultPush: true },
    { key: "action_tracker", audience: "all", defaultEmail: true, defaultPush: true },
    { key: "reports_deadlines", audience: "all", defaultEmail: true, defaultPush: true },
    { key: "handoffs", audience: "all", defaultEmail: true, defaultPush: true },
    { key: "time_off_coverage", audience: "all", defaultEmail: true, defaultPush: true },

    { key: "mgr_briefs_deadlines", audience: "manager", defaultEmail: true, defaultPush: true },
    { key: "mgr_action_escalations", audience: "manager", defaultEmail: true, defaultPush: true },
    { key: "mgr_time_off_uncovered", audience: "manager", defaultEmail: true, defaultPush: true },
    { key: "mgr_production_digest", audience: "manager", defaultEmail: true, defaultPush: true },
] as const;

export type NotificationPreferenceGroupKey = (typeof NOTIFICATION_PREFERENCE_GROUPS)[number]["key"];

export interface NotificationPreferenceGroupDefinition {
    key: NotificationPreferenceGroupKey;
    audience: NotificationAudience;
    defaultEmail: boolean;
    defaultPush: boolean;
}

export const NOTIFICATION_GROUP_MAP: Record<
    NotificationPreferenceGroupKey,
    NotificationPreferenceGroupDefinition
> = Object.fromEntries(
    NOTIFICATION_PREFERENCE_GROUPS.map((g) => [g.key, g])
) as Record<NotificationPreferenceGroupKey, NotificationPreferenceGroupDefinition>;

export interface NotificationEventDefinition {
    key: NotificationEventKey;
    group: NotificationPreferenceGroupKey;
    audience: NotificationAudience;
    defaultEmail: boolean;
    defaultPush: boolean;
    tone: NotificationTone;
}

export const NOTIFICATION_EVENTS = [
    { key: "chat_direct", group: "chat_messages", audience: "all", defaultEmail: true, defaultPush: true, tone: "info" },
    { key: "chat_broadcast", group: "chat_messages", audience: "all", defaultEmail: true, defaultPush: true, tone: "info" },

    { key: "mention_finding", group: "mentions", audience: "all", defaultEmail: true, defaultPush: true, tone: "info" },
    { key: "mention_ppoh", group: "mentions", audience: "all", defaultEmail: true, defaultPush: true, tone: "warning" },
    { key: "mention_action_tracker", group: "mentions", audience: "all", defaultEmail: true, defaultPush: true, tone: "info" },

    { key: "at_assigned", group: "action_tracker", audience: "all", defaultEmail: true, defaultPush: true, tone: "warning" },
    { key: "at_owner_assigned", group: "action_tracker", audience: "all", defaultEmail: true, defaultPush: true, tone: "info" },
    { key: "at_comment", group: "action_tracker", audience: "all", defaultEmail: true, defaultPush: true, tone: "info" },
    { key: "at_reassigned_to_author", group: "action_tracker", audience: "all", defaultEmail: true, defaultPush: true, tone: "warning" },
    { key: "at_status_resolved", group: "action_tracker", audience: "all", defaultEmail: true, defaultPush: true, tone: "success" },
    { key: "at_overdue_1d", group: "action_tracker", audience: "all", defaultEmail: true, defaultPush: true, tone: "warning" },

    { key: "report_deadline_upcoming", group: "reports_deadlines", audience: "all", defaultEmail: true, defaultPush: true, tone: "warning" },
    { key: "report_deadline_missed", group: "reports_deadlines", audience: "all", defaultEmail: true, defaultPush: true, tone: "danger" },
    { key: "report_reassigned", group: "reports_deadlines", audience: "all", defaultEmail: true, defaultPush: true, tone: "info" },
    { key: "report_metric_out_of_range", group: "reports_deadlines", audience: "all", defaultEmail: true, defaultPush: true, tone: "danger" },
    { key: "task_assigned", group: "reports_deadlines", audience: "all", defaultEmail: true, defaultPush: true, tone: "info" },

    { key: "handoff_requested", group: "handoffs", audience: "all", defaultEmail: true, defaultPush: true, tone: "warning" },
    { key: "handoff_responded", group: "handoffs", audience: "all", defaultEmail: true, defaultPush: true, tone: "info" },
    { key: "handoff_pending_overdue", group: "handoffs", audience: "all", defaultEmail: true, defaultPush: true, tone: "danger" },

    { key: "time_off_cover", group: "time_off_coverage", audience: "all", defaultEmail: true, defaultPush: true, tone: "info" },

    { key: "report_deadline_missed_escalation", group: "mgr_briefs_deadlines", audience: "manager", defaultEmail: true, defaultPush: true, tone: "danger" },
    { key: "brief_not_started", group: "mgr_briefs_deadlines", audience: "manager", defaultEmail: true, defaultPush: true, tone: "danger" },
    { key: "brief_not_completed", group: "mgr_briefs_deadlines", audience: "manager", defaultEmail: true, defaultPush: true, tone: "danger" },
    { key: "finding_high_severity", group: "mgr_briefs_deadlines", audience: "manager", defaultEmail: true, defaultPush: true, tone: "danger" },

    { key: "at_escalation", group: "mgr_action_escalations", audience: "manager", defaultEmail: true, defaultPush: true, tone: "danger" },

    { key: "time_off_uncovered", group: "mgr_time_off_uncovered", audience: "manager", defaultEmail: true, defaultPush: true, tone: "danger" },

    { key: "ppoh_below_90_digest", group: "mgr_production_digest", audience: "manager", defaultEmail: true, defaultPush: true, tone: "warning" },
] as const;

export type NotificationEventKey = (typeof NOTIFICATION_EVENTS)[number]["key"];

export const NOTIFICATION_EVENT_MAP: Record<NotificationEventKey, NotificationEventDefinition> = Object.fromEntries(
    NOTIFICATION_EVENTS.map((ev) => [ev.key, ev])
) as Record<NotificationEventKey, NotificationEventDefinition>;

export type ActionTrackerEscalationStatus = "Unset" | "In progress";
export type ActionTrackerPriority = "High" | "Med" | "Low";

export interface CompanyNotificationConfig {
    report_reminder_minutes: number;
    handoff_pending_minutes: number;
    brief_not_started_grace_minutes: number;
    at_overdue_days: number;
    ppoh_below_90_enabled: boolean;
    at_escalation: {
        enabled: boolean;
        notify_responsible: boolean;
        notify_managers: boolean;
        notify_owner: boolean;
        thresholds: Record<ActionTrackerEscalationStatus, Record<ActionTrackerPriority, number>>;
    };
}

export const DEFAULT_COMPANY_NOTIFICATION_CONFIG: CompanyNotificationConfig = {
    report_reminder_minutes: 60,
    handoff_pending_minutes: 30,
    brief_not_started_grace_minutes: 30,
    at_overdue_days: 1,
    ppoh_below_90_enabled: true,
    at_escalation: {
        enabled: true,
        notify_responsible: true,
        notify_managers: true,
        notify_owner: true,
        thresholds: {
            Unset: { High: 1, Med: 3, Low: 5 },
            "In progress": { High: 2, Med: 5, Low: 7 },
        },
    },
};

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
}

export function normalizeCompanyNotificationConfig(raw: unknown): CompanyNotificationConfig {
    const src = raw && typeof raw === "object" ? (raw as Record<string, any>) : {};
    const esc = src.at_escalation && typeof src.at_escalation === "object" ? src.at_escalation : {};
    const th = esc.thresholds && typeof esc.thresholds === "object" ? esc.thresholds : {};
    const unset = th.Unset && typeof th.Unset === "object" ? th.Unset : {};
    const inProg = th["In progress"] && typeof th["In progress"] === "object" ? th["In progress"] : {};
    const def = DEFAULT_COMPANY_NOTIFICATION_CONFIG;
    return {
        report_reminder_minutes: clampInt(src.report_reminder_minutes, def.report_reminder_minutes, 5, 240),
        handoff_pending_minutes: clampInt(src.handoff_pending_minutes, def.handoff_pending_minutes, 5, 240),
        brief_not_started_grace_minutes: clampInt(src.brief_not_started_grace_minutes, def.brief_not_started_grace_minutes, 5, 240),
        at_overdue_days: clampInt(src.at_overdue_days, def.at_overdue_days, 1, 30),
        ppoh_below_90_enabled: typeof src.ppoh_below_90_enabled === "boolean" ? src.ppoh_below_90_enabled : def.ppoh_below_90_enabled,
        at_escalation: {
            enabled: typeof esc.enabled === "boolean" ? esc.enabled : def.at_escalation.enabled,
            notify_responsible: typeof esc.notify_responsible === "boolean" ? esc.notify_responsible : def.at_escalation.notify_responsible,
            notify_managers: typeof esc.notify_managers === "boolean" ? esc.notify_managers : def.at_escalation.notify_managers,
            notify_owner: typeof esc.notify_owner === "boolean" ? esc.notify_owner : def.at_escalation.notify_owner,
            thresholds: {
                Unset: {
                    High: clampInt(unset.High, def.at_escalation.thresholds.Unset.High, 1, 60),
                    Med: clampInt(unset.Med, def.at_escalation.thresholds.Unset.Med, 1, 60),
                    Low: clampInt(unset.Low, def.at_escalation.thresholds.Unset.Low, 1, 60),
                },
                "In progress": {
                    High: clampInt(inProg.High, def.at_escalation.thresholds["In progress"].High, 1, 60),
                    Med: clampInt(inProg.Med, def.at_escalation.thresholds["In progress"].Med, 1, 60),
                    Low: clampInt(inProg.Low, def.at_escalation.thresholds["In progress"].Low, 1, 60),
                },
            },
        },
    };
}

export function isValidNotificationEventKey(value: unknown): value is NotificationEventKey {
    return typeof value === "string" && value in NOTIFICATION_EVENT_MAP;
}

export function isTargetValueOutOfRange(
    value: string | number | null | undefined,
    targetFrom: number | null | undefined,
    targetTo: number | null | undefined
): boolean {
    if (targetFrom == null && targetTo == null) return false;
    if (value == null || String(value).trim() === "") return false;
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return false;
    if (targetFrom != null && numeric < Number(targetFrom)) return true;
    if (targetTo != null && numeric > Number(targetTo)) return true;
    return false;
}
