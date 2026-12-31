"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { interfaceFetch as fetch } from "@/lib/interfaceRequests";
import {
    DEFAULT_COMPANY_NOTIFICATION_CONFIG,
    NOTIFICATION_PREFERENCE_GROUPS,
    type ActionTrackerEscalationStatus,
    type ActionTrackerPriority,
    type CompanyNotificationConfig,
    type NotificationPreferenceGroupKey,
} from "@/lib/notificationEvents";
import { Badge, Button, Card, Checkbox, Field, Input, Switch } from "@/app/src/ui";
import Loader from "@/app/src/components/Loader";
import styles from "./NotificationSettingsTab.module.css";

type GroupPrefMap = Record<NotificationPreferenceGroupKey, { email_enabled: boolean; push_enabled: boolean }>;

type BrowserPushStatus = "idle" | "ready" | "subscribed" | "blocked" | "ios" | "unavailable";

type BrowserPushContext = {
    registration: ServiceWorkerRegistration;
    subscription: PushSubscription | null;
    publicKey: string;
};

function buildDefaultGroupMap(): GroupPrefMap {
    const map = {} as GroupPrefMap;
    for (const group of NOTIFICATION_PREFERENCE_GROUPS) {
        map[group.key] = { email_enabled: group.defaultEmail, push_enabled: group.defaultPush };
    }
    return map;
}

const OVERDUE_STATUSES: ActionTrackerEscalationStatus[] = ["Unset", "In progress"];
const OVERDUE_PRIORITIES: ActionTrackerPriority[] = ["High", "Med", "Low"];

export default function NotificationSettingsTab() {
    const t = useTranslations("NotificationSettings");
    const locale = useLocale();
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [dirty, setDirty] = useState(false);

    const [isManager, setIsManager] = useState(false);
    const [pushConfigured, setPushConfigured] = useState(false);
    const [globalEmail, setGlobalEmail] = useState(true);
    const [globalPush, setGlobalPush] = useState(true);
    const [groups, setGroups] = useState<GroupPrefMap>(() => buildDefaultGroupMap());
    const [companyConfig, setCompanyConfig] = useState<CompanyNotificationConfig>(DEFAULT_COMPANY_NOTIFICATION_CONFIG);

    const [browserPushStatus, setBrowserPushStatus] = useState<BrowserPushStatus>("idle");
    const [browserPushBusy, setBrowserPushBusy] = useState(false);
    const browserPushRef = useRef<BrowserPushContext | null>(null);

    useEffect(() => {
        let active = true;
        fetch("/api/notifications/preferences")
            .then(async (res) => {
                if (!res.ok || !active) return;
                const data = await res.json();
                if (!active) return;
                setIsManager(Boolean(data.canManageCompanyConfig));
                setPushConfigured(Boolean(data.pushConfigured));
                if (data.preferences?.global) {
                    setGlobalEmail(Boolean(data.preferences.global.email_enabled));
                    setGlobalPush(Boolean(data.preferences.global.push_enabled));
                }
                if (data.preferences?.groups) {
                    setGroups({ ...buildDefaultGroupMap(), ...data.preferences.groups });
                }
                if (data.companyConfig) {
                    setCompanyConfig(data.companyConfig);
                }
            })
            .catch(() => {
                if (active) toast.error(t("loadError"));
            })
            .finally(() => {
                if (active) setLoading(false);
            });
        return () => {
            active = false;
        };
    }, [t]);

    useEffect(() => {
        if (!pushConfigured) return;
        let cancelled = false;
        async function detectBrowserPush() {
            try {
                if ("standalone" in navigator && (navigator as Navigator & { standalone?: boolean }).standalone === false) {
                    setBrowserPushStatus("ios");
                    return;
                }
                if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
                    setBrowserPushStatus("unavailable");
                    return;
                }
                if (Notification.permission === "denied") {
                    setBrowserPushStatus("blocked");
                    return;
                }
                await navigator.serviceWorker.register("/push-worker.js");
                const registration = await navigator.serviceWorker.ready;
                const subscription = await registration.pushManager.getSubscription();
                const res = await fetch("/api/push", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ action: "status", endpoint: subscription?.endpoint }),
                });
                if (!res.ok || cancelled) {
                    if (!cancelled) setBrowserPushStatus("unavailable");
                    return;
                }
                const data = await res.json();
                if (cancelled) return;
                if (!data?.publicKey) {
                    setBrowserPushStatus("unavailable");
                    return;
                }
                browserPushRef.current = {
                    registration,
                    subscription,
                    publicKey: data.publicKey,
                };
                setBrowserPushStatus(data.enabled ? "subscribed" : "ready");
            } catch {
                if (!cancelled) setBrowserPushStatus("unavailable");
            }
        }
        void detectBrowserPush();
        return () => {
            cancelled = true;
        };
    }, [pushConfigured]);

    const enableBrowserPush = async () => {
        const ctx = browserPushRef.current;
        if (!ctx || browserPushBusy) return;
        setBrowserPushBusy(true);
        try {
            const subscription = ctx.subscription
                ?? await ctx.registration.pushManager.subscribe({
                    userVisibleOnly: true,
                    applicationServerKey: ctx.publicKey,
                });
            const res = await fetch("/api/push", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "enable", subscription: subscription.toJSON(), locale }),
            });
            if (!res.ok) throw new Error("Failed");
            browserPushRef.current = { ...ctx, subscription };
            setBrowserPushStatus("subscribed");
            toast.success(t("browserPushEnabled"));
        } catch {
            if (typeof Notification !== "undefined" && Notification.permission === "denied") {
                setBrowserPushStatus("blocked");
            } else {
                toast.error(t("browserPushError"));
            }
        } finally {
            setBrowserPushBusy(false);
        }
    };

    const toggleGroup = (key: NotificationPreferenceGroupKey, channel: "email_enabled" | "push_enabled", value: boolean) => {
        setGroups((prev) => ({
            ...prev,
            [key]: { ...prev[key], [channel]: value },
        }));
        setDirty(true);
    };

    const setAllForAudience = (audience: "all" | "manager", enabled: boolean) => {
        setGroups((prev) => {
            const next = { ...prev };
            for (const group of NOTIFICATION_PREFERENCE_GROUPS) {
                if (group.audience === audience) {
                    next[group.key] = { email_enabled: enabled, push_enabled: enabled };
                }
            }
            return next;
        });
        setDirty(true);
    };

    const updateThreshold = (status: ActionTrackerEscalationStatus, priority: ActionTrackerPriority, rawValue: string) => {
        const parsed = Math.max(1, Math.min(60, Math.round(Number(rawValue) || 1)));
        setCompanyConfig((prev) => ({
            ...prev,
            at_escalation: {
                ...prev.at_escalation,
                thresholds: {
                    ...prev.at_escalation.thresholds,
                    [status]: {
                        ...prev.at_escalation.thresholds[status],
                        [priority]: parsed,
                    },
                },
            },
        }));
        setDirty(true);
    };

    const handleSave = async () => {
        setSaving(true);
        try {
            const res = await fetch("/api/notifications/preferences", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    preferences: {
                        global: { email_enabled: globalEmail, push_enabled: globalPush },
                        groups,
                    },
                    ...(isManager ? { companyConfig } : {}),
                }),
            });
            if (!res.ok) {
                toast.error(t("saveError"));
                return;
            }
            setDirty(false);
            toast.success(t("saved"));
        } catch {
            toast.error(t("saveError"));
        } finally {
            setSaving(false);
        }
    };

    if (loading) {
        return (
            <div className={styles.stack}>
                <Loader block small />
                <Loader block />
            </div>
        );
    }

    const renderGroupTable = (audience: "all" | "manager") => {
        const audienceGroups = NOTIFICATION_PREFERENCE_GROUPS.filter((g) => g.audience === audience);
        return (
            <div className={styles.table}>
                <div className={styles.tableHead}>
                    <span>{t("colEvent")}</span>
                    <span className={styles.channelCell}>{t("colEmail")}</span>
                    <span className={styles.channelCell}>{t("colPush")}</span>
                </div>
                {audienceGroups.map((group) => {
                    const pref = groups[group.key] ?? { email_enabled: true, push_enabled: true };
                    return (
                        <div key={group.key} className={styles.tableRow}>
                            <div className={styles.eventMeta}>
                                <span className={styles.eventName}>{t(`groups.${group.key}.title`)}</span>
                                <span className={styles.eventDesc}>{t(`groups.${group.key}.desc`)}</span>
                            </div>
                            <label className={styles.channelCell}>
                                <Checkbox
                                    checked={globalEmail && pref.email_enabled}
                                    disabled={!globalEmail}
                                    ariaLabel={`${t(`groups.${group.key}.title`)} (${t("colEmail")})`}
                                    onChange={(next) => toggleGroup(group.key, "email_enabled", next)}
                                />
                            </label>
                            <label className={styles.channelCell}>
                                <Checkbox
                                    checked={globalPush && pref.push_enabled}
                                    disabled={!globalPush}
                                    ariaLabel={`${t(`groups.${group.key}.title`)} (${t("colPush")})`}
                                    onChange={(next) => toggleGroup(group.key, "push_enabled", next)}
                                />
                            </label>
                        </div>
                    );
                })}
            </div>
        );
    };

    return (
        <div className={styles.stack}>
            <Card className={styles.card}>
                <div className={styles.cardHeader}>
                    <div className={styles.cardHeaderText}>
                        <h3 className={styles.cardTitle}>{t("channelsTitle")}</h3>
                        <p className={styles.caption}>{t("channelsSubtitle")}</p>
                    </div>
                    <Button variant="primary" size="sm" disabled={!dirty || saving} onClick={() => void handleSave()}>
                        {saving ? t("saving") : t("saveChanges")}
                    </Button>
                </div>

                <div className={styles.masterList}>
                    <div className={styles.masterRow}>
                        <div className={styles.masterLabel}>
                            <strong>{t("masterEmailTitle")}</strong>
                            <span>{t("masterEmailDesc")}</span>
                        </div>
                        <Switch
                            checked={globalEmail}
                            onChange={(next) => {
                                setGlobalEmail(next);
                                setDirty(true);
                            }}
                            ariaLabel={t("masterEmailTitle")}
                        />
                    </div>

                    <div className={styles.masterRow}>
                        <div className={styles.masterLabel}>
                            <strong>{t("masterPushTitle")}</strong>
                            <span>{t("masterPushDesc")}</span>
                            {globalPush && browserPushStatus === "blocked" && (
                                <span className={styles.pushHint}>{t("browserPushBlocked")}</span>
                            )}
                            {globalPush && browserPushStatus === "ios" && (
                                <span className={styles.pushHint}>{t("browserPushIos")}</span>
                            )}
                        </div>
                        <div className={styles.pushControls}>
                            {pushConfigured && globalPush && browserPushStatus === "ready" && (
                                <Button
                                    variant="secondary"
                                    size="sm"
                                    disabled={browserPushBusy}
                                    onClick={() => void enableBrowserPush()}
                                >
                                    {browserPushBusy ? t("enablingInBrowser") : t("enableInBrowser")}
                                </Button>
                            )}
                            <Switch
                                checked={globalPush}
                                onChange={(next) => {
                                    setGlobalPush(next);
                                    setDirty(true);
                                    if (next && pushConfigured && browserPushStatus === "ready") {
                                        void enableBrowserPush();
                                    }
                                }}
                                ariaLabel={t("masterPushTitle")}
                            />
                        </div>
                    </div>
                </div>
            </Card>

            <Card className={styles.card}>
                <div className={styles.cardHeader}>
                    <div className={styles.cardHeaderText}>
                        <h3 className={styles.cardTitle}>{t("employeeSectionTitle")}</h3>
                        <p className={styles.caption}>{t("employeeSectionSubtitle")}</p>
                    </div>
                    <div className={styles.quickActions}>
                        <Button variant="secondary" size="sm" onClick={() => setAllForAudience("all", true)}>
                            {t("enableAll")}
                        </Button>
                        <Button variant="secondary" size="sm" onClick={() => setAllForAudience("all", false)}>
                            {t("disableAll")}
                        </Button>
                    </div>
                </div>

                {renderGroupTable("all")}
            </Card>

            {isManager && (
                <>
                    <Card className={styles.card}>
                        <div className={styles.cardHeader}>
                            <div className={styles.cardHeaderText}>
                                <div className={styles.titleRow}>
                                    <h3 className={styles.cardTitle}>{t("managerSectionTitle")}</h3>
                                    <Badge tone="brand">{t("badgeManagers")}</Badge>
                                </div>
                                <p className={styles.caption}>{t("managerSectionSubtitle")}</p>
                            </div>
                            <div className={styles.quickActions}>
                                <Button variant="secondary" size="sm" onClick={() => setAllForAudience("manager", true)}>
                                    {t("enableAll")}
                                </Button>
                                <Button variant="secondary" size="sm" onClick={() => setAllForAudience("manager", false)}>
                                    {t("disableAll")}
                                </Button>
                            </div>
                        </div>

                        {renderGroupTable("manager")}
                    </Card>

                    <Card className={styles.card}>
                        <div className={styles.cardHeader}>
                            <div className={styles.cardHeaderText}>
                                <h3 className={styles.cardTitle}>{t("companyRulesTitle")}</h3>
                                <p className={styles.caption}>{t("companyRulesSubtitle")}</p>
                            </div>
                        </div>

                        <div className={styles.rulesGrid}>
                            <Field label={t("ruleReportReminder")} helper={t("ruleMinutesHint")}>
                                <Input
                                    type="number"
                                    min={5}
                                    max={240}
                                    value={companyConfig.report_reminder_minutes}
                                    onChange={(e) => {
                                        setCompanyConfig((prev) => ({
                                            ...prev,
                                            report_reminder_minutes: Number(e.target.value) || 60,
                                        }));
                                        setDirty(true);
                                    }}
                                />
                            </Field>
                            <Field label={t("ruleAtOverdueDays")} helper={t("ruleDaysHint")}>
                                <Input
                                    type="number"
                                    min={1}
                                    max={30}
                                    value={companyConfig.at_overdue_days}
                                    onChange={(e) => {
                                        setCompanyConfig((prev) => ({
                                            ...prev,
                                            at_overdue_days: Number(e.target.value) || 1,
                                        }));
                                        setDirty(true);
                                    }}
                                />
                            </Field>
                        </div>

                        <div className={styles.matrixWrap}>
                            <div className={styles.matrixHeader}>
                                <div className={styles.masterLabel}>
                                    <strong>{t("overdueMatrixTitle")}</strong>
                                    <span>{t("overdueMatrixDesc")}</span>
                                </div>
                                <Switch
                                    checked={companyConfig.at_escalation.enabled}
                                    onChange={(next) => {
                                        setCompanyConfig((prev) => ({
                                            ...prev,
                                            at_escalation: { ...prev.at_escalation, enabled: next },
                                        }));
                                        setDirty(true);
                                    }}
                                    ariaLabel={t("overdueMatrixTitle")}
                                />
                            </div>

                            {companyConfig.at_escalation.enabled && (
                                <>
                                    <table className={styles.matrixTable}>
                                        <thead>
                                            <tr>
                                                <th>{t("matrixStatus")}</th>
                                                <th>{t("priorityHigh")}</th>
                                                <th>{t("priorityMed")}</th>
                                                <th>{t("priorityLow")}</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {OVERDUE_STATUSES.map((status) => (
                                                <tr key={status}>
                                                    <td>
                                                        <strong>
                                                            {status === "Unset" ? t("statusUnset") : t("statusInProgress")}
                                                        </strong>
                                                    </td>
                                                    {OVERDUE_PRIORITIES.map((priority) => (
                                                        <td key={`${status}-${priority}`}>
                                                            <Input
                                                                type="number"
                                                                min={1}
                                                                max={60}
                                                                className={styles.daysInput}
                                                                value={companyConfig.at_escalation.thresholds[status][priority]}
                                                                onChange={(e) => updateThreshold(status, priority, e.target.value)}
                                                            />
                                                        </td>
                                                    ))}
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>

                                    <div className={styles.recipientRow}>
                                        <span className={styles.recipientLabel}>{t("sendToLabel")}</span>
                                        <label className={styles.recipientCheck}>
                                            <Checkbox
                                                checked={companyConfig.at_escalation.notify_managers}
                                                onChange={(next) => {
                                                    setCompanyConfig((prev) => ({
                                                        ...prev,
                                                        at_escalation: { ...prev.at_escalation, notify_managers: next },
                                                    }));
                                                    setDirty(true);
                                                }}
                                            />
                                            <span>{t("notifyManagers")}</span>
                                        </label>
                                        <label className={styles.recipientCheck}>
                                            <Checkbox
                                                checked={companyConfig.at_escalation.notify_owner}
                                                onChange={(next) => {
                                                    setCompanyConfig((prev) => ({
                                                        ...prev,
                                                        at_escalation: { ...prev.at_escalation, notify_owner: next },
                                                    }));
                                                    setDirty(true);
                                                }}
                                            />
                                            <span>{t("notifyOwner")}</span>
                                        </label>
                                    </div>
                                </>
                            )}
                        </div>
                    </Card>
                </>
            )}

            <div className={styles.saveBar}>
                <Button variant="primary" size="md" disabled={!dirty || saving} onClick={() => void handleSave()}>
                    {saving ? t("saving") : t("saveChanges")}
                </Button>
            </div>
        </div>
    );
}
