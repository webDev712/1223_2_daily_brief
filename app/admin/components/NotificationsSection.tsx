"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

interface EventRow {
    id: string;
    event_type: string;
    title: string;
    details: Record<string, unknown>;
    email_sent: boolean;
    email_error: string | null;
    created_at: string;
}

export default function NotificationsSection() {
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [testing, setTesting] = useState(false);

    const [recipientsText, setRecipientsText] = useState("");
    const [events, setEvents] = useState({
        company_created: true,
        subscription_paid: true,
        invoice_paid: false,
        payment_failed: true,
        subscription_canceled: true,
    });

    const [provider, setProvider] = useState<"resend" | "smtp">("resend");
    const [fromName, setFromName] = useState("Daily Brief");
    const [fromEmail, setFromEmail] = useState("");
    const [replyTo, setReplyTo] = useState("");
    const [resendApiKey, setResendApiKey] = useState("");
    const [maskedResendKey, setMaskedResendKey] = useState("");
    const [smtpHost, setSmtpHost] = useState("");
    const [smtpPort, setSmtpPort] = useState(465);
    const [smtpSecure, setSmtpSecure] = useState(true);
    const [smtpUser, setSmtpUser] = useState("");
    const [smtpPass, setSmtpPass] = useState("");
    const [clearSmtpPass, setClearSmtpPass] = useState(false);
    const [hasSmtpPass, setHasSmtpPass] = useState(false);
    const [configured, setConfigured] = useState(false);
    const [mailerSource, setMailerSource] = useState<"db" | "env" | "none">("none");

    const [pushEnabled, setPushEnabled] = useState(false);
    const [pushConfigured, setPushConfigured] = useState(false);
    const [pushSubject, setPushSubject] = useState("mailto:noreply@daytabrief.com");
    const [pushSource, setPushSource] = useState<"db" | "env" | "none">("none");
    const [pushSaving, setPushSaving] = useState(false);

    const [eventLog, setEventLog] = useState<EventRow[]>([]);

    const applyNotificationData = useCallback((data: {
        notifications?: { recipients?: string[]; events?: {
            company_created: boolean;
            subscription_paid: boolean;
            invoice_paid: boolean;
            payment_failed: boolean;
            subscription_canceled: boolean;
        } };
        mailer?: {
            provider?: "resend" | "smtp";
            fromName?: string;
            fromEmail?: string;
            replyTo?: string;
            maskedResendKey?: string;
            smtpHost?: string;
            smtpPort?: number;
            smtpSecure?: boolean;
            smtpUser?: string;
            hasSmtpPass?: boolean;
            configured?: boolean;
            source?: "db" | "env" | "none";
        };
        push?: {
            enabled?: boolean;
            configured?: boolean;
            subject?: string;
            source?: "db" | "env" | "none";
        };
        eventLog?: EventRow[];
    }) => {
        setRecipientsText((data.notifications?.recipients || []).join(", "));
        if (data.notifications?.events) setEvents(data.notifications.events);
        if (data.mailer) {
            setProvider(data.mailer.provider || "resend");
            setFromName(data.mailer.fromName || "Daily Brief");
            setFromEmail(data.mailer.fromEmail || "");
            setReplyTo(data.mailer.replyTo || "");
            setMaskedResendKey(data.mailer.maskedResendKey || "");
            setSmtpHost(data.mailer.smtpHost || "");
            const loadedPort = Number(data.mailer.smtpPort || 465);
            setSmtpPort(loadedPort);
            setSmtpSecure(
                typeof data.mailer.smtpSecure === "boolean"
                    ? data.mailer.smtpSecure
                    : loadedPort === 465
            );
            setSmtpUser(data.mailer.smtpUser || "");
            setHasSmtpPass(Boolean(data.mailer.hasSmtpPass));
            setClearSmtpPass(false);
            setConfigured(Boolean(data.mailer.configured));
            setMailerSource(data.mailer.source || "none");
        }
        if (data.push) {
            setPushEnabled(Boolean(data.push.enabled));
            setPushConfigured(Boolean(data.push.configured));
            setPushSubject(data.push.subject || "mailto:noreply@daytabrief.com");
            setPushSource(data.push.source || "none");
        }
        setEventLog(data.eventLog || []);
    }, []);

    const loadData = async () => {
        try {
            const res = await fetch("/api/admin/notifications");
            if (!res.ok) return;
            const data = await res.json();
            applyNotificationData(data);
        } catch {
            toast.error("Failed to load notification settings");
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        let active = true;
        fetch("/api/admin/notifications")
            .then(async (res) => {
                if (!res.ok || !active) return;
                const data = await res.json();
                if (!active) return;
                applyNotificationData(data);
            })
            .catch(() => {
                if (active) toast.error("Failed to load notification settings");
            })
            .finally(() => {
                if (active) setLoading(false);
            });
        return () => {
            active = false;
        };
    }, [applyNotificationData]);

    const handleSave = async () => {
        setSaving(true);
        try {
            const res = await fetch("/api/admin/notifications", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    notifications: {
                        recipients: recipientsText,
                        events,
                    },
                    mailer: {
                        provider,
                        fromName,
                        fromEmail,
                        replyTo,
                        resendApiKey: resendApiKey.trim() || undefined,
                        smtpHost,
                        smtpPort,
                        smtpSecure,
                        smtpUser,
                        smtpPass: smtpPass.trim() || undefined,
                        clearSmtpPass,
                    },
                    push: {
                        enabled: pushEnabled,
                        subject: pushSubject,
                    },
                }),
            });
            const payload = await res.json();
            if (!res.ok) {
                toast.error(payload.error || "Failed to save settings");
                return;
            }
            setResendApiKey("");
            setSmtpPass("");
            setClearSmtpPass(false);
            toast.success("Notification & mail settings saved");
            loadData();
        } catch {
            toast.error("Error saving settings");
        } finally {
            setSaving(false);
        }
    };

    const handleTogglePush = async (nextEnabled: boolean) => {
        setPushSaving(true);
        try {
            const res = await fetch("/api/admin/notifications", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    push: {
                        enabled: nextEnabled,
                        subject: pushSubject,
                    },
                }),
            });
            const payload = await res.json();
            if (!res.ok) {
                toast.error(payload.error || "Failed to update push setting");
                return;
            }
            if (payload.push) {
                setPushEnabled(Boolean(payload.push.enabled));
                setPushConfigured(Boolean(payload.push.configured));
                setPushSubject(payload.push.subject || "mailto:noreply@daytabrief.com");
                setPushSource(payload.push.source || "none");
            }
            toast.success(nextEnabled ? "Web Push enabled" : "Web Push disabled");
        } catch {
            toast.error("Error updating push setting");
        } finally {
            setPushSaving(false);
        }
    };

    const handleTest = async () => {
        setTesting(true);
        try {
            const res = await fetch("/api/admin/notifications", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({}),
            });
            const payload = await res.json();
            if (!res.ok) {
                toast.error(payload.error || "Test email failed");
            } else {
                toast.success(`Test sent from ${payload.from} to ${(payload.to || []).join(", ")}`);
            }
            loadData();
        } catch {
            toast.error("Network error sending test email");
        } finally {
            setTesting(false);
        }
    };

    if (loading) {
        return <div className="pa-card">Loading notification settings...</div>;
    }

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
            <div className="pa-grid-2">
                <div className="pa-card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                    <div>
                        <h2 className="pa-card-title">Admin Event Notifications</h2>
                        <p className="pa-card-sub">Choose which platform events email site administrators.</p>
                    </div>

                    <div className="pa-field">
                        <label className="pa-field-label">Recipient Emails (comma or newline separated)</label>
                        <textarea
                            className="pa-textarea"
                            style={{ minHeight: 72 }}
                            value={recipientsText}
                            onChange={(e) => setRecipientsText(e.target.value)}
                            placeholder="gasdev054@gmail.com, will@helenascleaners.com"
                        />
                    </div>

                    {[
                        ["company_created", "New company created", "Triggered when a customer finishes checkout & workspace is provisioned"],
                        ["subscription_paid", "First subscription paid", "Triggered on completed initial subscription checkout"],
                        ["invoice_paid", "Recurring invoice paid", "Triggered on monthly/annual renewal payments"],
                        ["payment_failed", "Invoice payment failed", "Immediate alert when a renewal charge fails (past_due)"],
                        ["subscription_canceled", "Subscription canceled", "Triggered when canceled via admin or Stripe customer deletion"],
                    ].map(([key, label, desc]) => {
                        const typedKey = key as keyof typeof events;
                        return (
                            <label key={key} className="pa-switch-row" style={{ cursor: "pointer" }}>
                                <div>
                                    <div style={{ fontSize: 13, fontWeight: 600 }}>{label}</div>
                                    <div style={{ fontSize: 11, color: "#667085" }}>{desc}</div>
                                </div>
                                <input
                                    type="checkbox"
                                    checked={events[typedKey]}
                                    onChange={(e) =>
                                        setEvents((prev) => ({ ...prev, [typedKey]: e.target.checked }))
                                    }
                                />
                            </label>
                        );
                    })}
                </div>

                <div className="pa-card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                    <div className="pa-card-head" style={{ marginBottom: 0 }}>
                        <div>
                            <h2 className="pa-card-title">Company / Project Email Sender</h2>
                            <p className="pa-card-sub">
                                Used for both admin alerts and outgoing company invitations.
                            </p>
                        </div>
                        <span className={`pa-badge ${configured ? "is-success" : "is-warning"}`}>
                            {configured
                                ? mailerSource === "db"
                                    ? "Ready (Encrypted in DB)"
                                    : "Ready (ENV)"
                                : "Incomplete"}
                        </span>
                    </div>

                    <div className="pa-segmented" style={{ width: "fit-content" }}>
                        <button
                            type="button"
                            className={`pa-seg-btn ${provider === "resend" ? "is-active" : ""}`}
                            onClick={() => setProvider("resend")}
                        >
                            Resend API
                        </button>
                        <button
                            type="button"
                            className={`pa-seg-btn ${provider === "smtp" ? "is-active" : ""}`}
                            onClick={() => setProvider("smtp")}
                        >
                            Custom SMTP / Gmail
                        </button>
                    </div>

                    <div className="pa-grid-2">
                        <div className="pa-field">
                            <label className="pa-field-label">Sender Name</label>
                            <input
                                type="text"
                                className="pa-input"
                                value={fromName}
                                onChange={(e) => setFromName(e.target.value)}
                                placeholder="Daily Brief"
                            />
                        </div>
                        <div className="pa-field">
                            <label className="pa-field-label">Company From Email</label>
                            <input
                                type="email"
                                className="pa-input"
                                value={fromEmail}
                                onChange={(e) => setFromEmail(e.target.value)}
                                placeholder="noreply@daytabrief.com"
                            />
                        </div>
                    </div>

                    <div className="pa-field">
                        <label className="pa-field-label">Reply-To Email (optional)</label>
                        <input
                            type="email"
                            className="pa-input"
                            value={replyTo}
                            onChange={(e) => setReplyTo(e.target.value)}
                            placeholder="support@daytabrief.com"
                        />
                    </div>

                    {provider === "resend" ? (
                        <div className="pa-field">
                            <label className="pa-field-label">Resend API Key (re_...)</label>
                            <input
                                type="password"
                                className="pa-input"
                                value={resendApiKey}
                                onChange={(e) => setResendApiKey(e.target.value)}
                                placeholder={maskedResendKey || "re_..."}
                                autoComplete="new-password"
                            />
                            <span className="pa-field-hint">
                                Stored key: <strong>{maskedResendKey || "None (fallback RESEND_API_KEY)"}</strong>
                            </span>
                        </div>
                    ) : (
                        <>
                            <div className="pa-grid-2">
                                <div className="pa-field">
                                    <label className="pa-field-label">SMTP Host</label>
                                    <input
                                        type="text"
                                        className="pa-input"
                                        value={smtpHost}
                                        onChange={(e) => setSmtpHost(e.target.value)}
                                        placeholder="127.0.0.1 or mail.yourdomain.com"
                                    />
                                </div>
                                <div className="pa-field">
                                    <label className="pa-field-label">SMTP Port</label>
                                    <input
                                        type="number"
                                        className="pa-input"
                                        value={smtpPort}
                                        onChange={(e) => {
                                            const nextPort = Number(e.target.value);
                                            setSmtpPort(nextPort);
                                            if (nextPort === 465) setSmtpSecure(true);
                                            else if (nextPort === 587 || nextPort === 25) setSmtpSecure(false);
                                        }}
                                    />
                                </div>
                            </div>
                            <label className="pa-switch-row" style={{ cursor: "pointer" }}>
                                <div>
                                    <div style={{ fontSize: 13, fontWeight: 600 }}>Use SSL/TLS (SMTP Secure)</div>
                                    <div style={{ fontSize: 11, color: "#667085" }}>
                                        Enabled for port 465; disabled for STARTTLS (587) or local relay (25)
                                    </div>
                                </div>
                                <input
                                    type="checkbox"
                                    checked={smtpSecure}
                                    onChange={(e) => setSmtpSecure(e.target.checked)}
                                />
                            </label>
                            <div className="pa-grid-2">
                                <div className="pa-field">
                                    <label className="pa-field-label">SMTP User (optional)</label>
                                    <input
                                        type="text"
                                        className="pa-input"
                                        value={smtpUser}
                                        onChange={(e) => setSmtpUser(e.target.value)}
                                        placeholder="Leave blank if no auth"
                                    />
                                </div>
                                <div className="pa-field">
                                    <label className="pa-field-label">SMTP Password (optional)</label>
                                    <input
                                        type="password"
                                        className="pa-input"
                                        value={smtpPass}
                                        disabled={clearSmtpPass}
                                        onChange={(e) => setSmtpPass(e.target.value)}
                                        placeholder={hasSmtpPass ? "•••••••• (encrypted in DB)" : "Leave blank if no auth"}
                                        autoComplete="new-password"
                                    />
                                    {hasSmtpPass && (
                                        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: "#667085", cursor: "pointer" }}>
                                            <input
                                                type="checkbox"
                                                checked={clearSmtpPass}
                                                onChange={(e) => {
                                                    setClearSmtpPass(e.target.checked);
                                                    if (e.target.checked) setSmtpPass("");
                                                }}
                                            />
                                            Clear stored SMTP password
                                        </label>
                                    )}
                                </div>
                            </div>
                        </>
                    )}

                    <div style={{ display: "flex", gap: 10, flexWrap: "wrap", paddingTop: 4 }}>
                        <button
                            type="button"
                            className="pa-btn pa-btn-primary"
                            onClick={handleSave}
                            disabled={saving}
                        >
                            {saving ? "Saving..." : "Save Mail & Alert Settings"}
                        </button>
                        <button
                            type="button"
                            className="pa-btn pa-btn-outline"
                            onClick={handleTest}
                            disabled={testing}
                        >
                            {testing ? "Sending Test..." : "Send Test Email"}
                        </button>
                    </div>
                </div>
            </div>

            <div className="pa-card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                <div className="pa-card-head" style={{ marginBottom: 0 }}>
                    <div>
                        <h2 className="pa-card-title">Web Push Notifications</h2>
                        <p className="pa-card-sub">
                            Background browser push alerts across workspaces. Automatically sets up encrypted keys & table when enabled.
                        </p>
                    </div>
                    <span className={`pa-badge ${pushEnabled && pushConfigured ? "is-success" : "is-neutral"}`}>
                        {pushEnabled ? (pushConfigured ? "Enabled" : "Enabling...") : "Disabled"}
                    </span>
                </div>

                <label className="pa-switch-row" style={{ cursor: pushSaving ? "wait" : "pointer" }}>
                    <div>
                        <div style={{ fontSize: 13, fontWeight: 600 }}>Enable Web Push Notifications</div>
                        <div style={{ fontSize: 11, color: "#667085" }}>
                            {pushEnabled
                                ? `Active (${pushSource === "env" ? "ENV fallback" : "encrypted in DB"})`
                                : "When off, user push toggles are disabled across workspaces"}
                        </div>
                    </div>
                    <input
                        type="checkbox"
                        checked={pushEnabled}
                        disabled={pushSaving}
                        onChange={(e) => handleTogglePush(e.target.checked)}
                    />
                </label>

                <div className="pa-field">
                    <label className="pa-field-label">VAPID Subject (mailto: or https://)</label>
                    <input
                        type="text"
                        className="pa-input"
                        value={pushSubject}
                        onChange={(e) => setPushSubject(e.target.value)}
                        placeholder="mailto:noreply@daytabrief.com"
                    />
                </div>
            </div>

            <div className="pa-card">
                <div className="pa-card-head">
                    <div>
                        <h2 className="pa-card-title">Notification & Event Delivery Log</h2>
                        <p className="pa-card-sub">Last 30 webhook, subscription & test alert dispatches</p>
                    </div>
                </div>
                <div className="pa-table-wrap">
                    <table className="pa-table">
                        <thead>
                            <tr>
                                <th>Time</th>
                                <th>Event</th>
                                <th>Title</th>
                                <th>Email Delivery</th>
                            </tr>
                        </thead>
                        <tbody>
                            {eventLog.length === 0 ? (
                                <tr>
                                    <td colSpan={4} style={{ textAlign: "center", color: "#667085", padding: 24 }}>
                                        No events logged yet.
                                    </td>
                                </tr>
                            ) : (
                                eventLog.map((ev) => (
                                    <tr key={ev.id}>
                                        <td style={{ fontSize: 12, color: "#667085" }}>
                                            {new Date(ev.created_at).toLocaleString()}
                                        </td>
                                        <td>
                                            <span className="pa-badge is-brand">{ev.event_type}</span>
                                        </td>
                                        <td style={{ fontWeight: 500 }}>{ev.title}</td>
                                        <td>
                                            <span className={`pa-badge ${ev.email_sent ? "is-success" : ev.email_error ? "is-danger" : "is-neutral"}`}>
                                                {ev.email_sent ? "Sent" : ev.email_error ? `Failed: ${ev.email_error}` : "Disabled / No Recipients"}
                                            </span>
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
}
