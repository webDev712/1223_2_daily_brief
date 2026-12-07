"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { escapeHtmlText, isSafeNavigationHref, sanitizeRichHtml } from "@/lib/platformHtml";
import HtmlRichEditor from "./HtmlRichEditor";

interface InviteLogRow {
    id: string;
    recipient_email: string;
    company_name: string | null;
    subject: string;
    from_email: string;
    status: string;
    error_message: string | null;
    sent_by: string | null;
    created_at: string;
}

export default function InvitesSection({
    onGoNotifications,
}: {
    onGoNotifications: () => void;
}) {
    const [loading, setLoading] = useState(true);
    const [sending, setSending] = useState(false);
    const [savingTemplate, setSavingTemplate] = useState(false);

    const [mode, setMode] = useState<"single" | "bulk">("single");
    const [singleEmail, setSingleEmail] = useState("");
    const [bulkEmails, setBulkEmails] = useState("");
    const [companyName, setCompanyName] = useState("");

    const [subject, setSubject] = useState("");
    const [targetUrl, setTargetUrl] = useState("");
    const [bodyHtml, setBodyHtml] = useState("");
    const [defaultBodyHtml, setDefaultBodyHtml] = useState("");

    const [mailerStatus, setMailerStatus] = useState<{
        configured: boolean;
        provider: string;
        fromName: string;
        fromEmail: string;
    } | null>(null);
    const [history, setHistory] = useState<InviteLogRow[]>([]);

    const loadInvites = async () => {
        setLoading(true);
        try {
            const res = await fetch("/api/admin/invites");
            if (!res.ok) return;
            const data = await res.json();
            if (data.template) {
                setSubject(data.template.subject || "");
                setTargetUrl(data.template.target_url || "");
                setBodyHtml(data.template.body_html || "");
                setDefaultBodyHtml(data.template.body_html || "");
            }
            setMailerStatus(data.mailer || null);
            setHistory(data.history || []);
        } catch {
            toast.error("Failed to load invites configuration");
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        loadInvites();
    }, []);

    const parsedBulkList = Array.from(
        new Set(
            bulkEmails
                .split(/[\s,;]+/)
                .map((x) => x.trim().toLowerCase())
                .filter((x) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x))
        )
    );

    const handleSaveTemplate = async () => {
        setSavingTemplate(true);
        try {
            const res = await fetch("/api/admin/invites", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    subject,
                    target_url: targetUrl,
                    body_html: bodyHtml,
                }),
            });
            const payload = await res.json();
            if (!res.ok) {
                toast.error(payload.error || "Failed to save template");
            } else {
                setDefaultBodyHtml(bodyHtml);
                toast.success("Invite email template saved");
            }
        } catch {
            toast.error("Error saving template");
        } finally {
            setSavingTemplate(false);
        }
    };

    const handleSend = async () => {
        const recipients = mode === "single" ? singleEmail.trim() : bulkEmails.trim();
        if (!recipients) {
            toast.error("Enter at least one recipient email");
            return;
        }
        setSending(true);
        try {
            const res = await fetch("/api/admin/invites", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    emails: recipients,
                    company_name: companyName.trim() || "your company",
                    subject,
                    target_url: targetUrl,
                    body_html: bodyHtml,
                }),
            });
            const payload = await res.json();
            if (!res.ok) {
                toast.error(payload.error || "Failed to send invitations");
                return;
            }
            if (payload.sentCount > 0 && payload.failedCount === 0) {
                toast.success(`Sent ${payload.sentCount} invitation(s)`);
                if (mode === "single") setSingleEmail("");
                else setBulkEmails("");
            } else if (payload.sentCount > 0) {
                toast.warning(`Sent ${payload.sentCount}, failed ${payload.failedCount}`);
            } else {
                const firstErr = payload.results?.[0]?.error || "Failed to send";
                toast.error(firstErr);
            }
            loadInvites();
        } catch {
            toast.error("Network error sending invitations");
        } finally {
            setSending(false);
        }
    };

    const previewVars = {
        invite_link: targetUrl || "https://dailybrief-web.vercel.app/landing",
        recipient_email:
            (mode === "single" ? singleEmail.trim() : parsedBulkList[0]) || "owner@company.com",
        company_name: companyName.trim() || "Acme Cleaners",
    };

    const renderedSubject = subject
        .replace(/\{\{\s*invite_link\s*\}\}/gi, previewVars.invite_link)
        .replace(/\{\{\s*recipient_email\s*\}\}/gi, previewVars.recipient_email)
        .replace(/\{\{\s*company_name\s*\}\}/gi, previewVars.company_name);

    const safeInviteLink = isSafeNavigationHref(previewVars.invite_link)
        ? escapeHtmlText(previewVars.invite_link)
        : "#";

    const renderedBody = sanitizeRichHtml(bodyHtml)
        .replace(/\{\{\s*invite_link\s*\}\}/gi, safeInviteLink)
        .replace(/\{\{\s*recipient_email\s*\}\}/gi, escapeHtmlText(previewVars.recipient_email))
        .replace(/\{\{\s*company_name\s*\}\}/gi, escapeHtmlText(previewVars.company_name));

    if (loading) {
        return <div className="pa-card">Loading invite studio...</div>;
    }

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
            {mailerStatus && !mailerStatus.configured && (
                <div className="pa-banner is-warning">
                    <div>
                        <p className="pa-banner-title">Company sender email is not configured</p>
                        <p className="pa-banner-desc">
                            Configure Resend or SMTP + From Email in Notifications & Mail before dispatching invitations.
                        </p>
                    </div>
                    <button type="button" className="pa-btn pa-btn-primary pa-btn-sm" onClick={onGoNotifications}>
                        Configure Sender Email
                    </button>
                </div>
            )}

            <div className="pa-split-60-40">
                <div className="pa-card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                    <div className="pa-card-head" style={{ marginBottom: 0 }}>
                        <div>
                            <h2 className="pa-card-title">Send Company Invitations</h2>
                            <p className="pa-card-sub">
                                Sending from:{" "}
                                <strong>
                                    {mailerStatus?.fromEmail
                                        ? `${mailerStatus.fromName} <${mailerStatus.fromEmail}>`
                                        : "Not configured"}
                                </strong>
                            </p>
                        </div>
                        <div className="pa-segmented">
                            <button
                                type="button"
                                className={`pa-seg-btn ${mode === "single" ? "is-active" : ""}`}
                                onClick={() => setMode("single")}
                            >
                                Single Email
                            </button>
                            <button
                                type="button"
                                className={`pa-seg-btn ${mode === "bulk" ? "is-active" : ""}`}
                                onClick={() => setMode("bulk")}
                            >
                                Bulk Paste
                            </button>
                        </div>
                    </div>

                    {mode === "single" ? (
                        <div className="pa-grid-2">
                            <div className="pa-field">
                                <label className="pa-field-label">Recipient Email</label>
                                <input
                                    type="email"
                                    className="pa-input"
                                    placeholder="owner@newcompany.com"
                                    value={singleEmail}
                                    onChange={(e) => setSingleEmail(e.target.value)}
                                />
                            </div>
                            <div className="pa-field">
                                <label className="pa-field-label">Company Name (optional)</label>
                                <input
                                    type="text"
                                    className="pa-input"
                                    placeholder="e.g. Modern Cleaners"
                                    value={companyName}
                                    onChange={(e) => setCompanyName(e.target.value)}
                                />
                            </div>
                        </div>
                    ) : (
                        <>
                            <div className="pa-field">
                                <label className="pa-field-label">
                                    Paste Emails (comma, semicolon, or newline separated — {parsedBulkList.length} valid)
                                </label>
                                <textarea
                                    className="pa-textarea"
                                    style={{ minHeight: 100 }}
                                    placeholder={"alice@company1.com\nbob@company2.com, carol@company3.com"}
                                    value={bulkEmails}
                                    onChange={(e) => setBulkEmails(e.target.value)}
                                />
                            </div>
                            <div className="pa-field">
                                <label className="pa-field-label">Default {"{{company_name}}"} label (optional)</label>
                                <input
                                    type="text"
                                    className="pa-input"
                                    placeholder="your company"
                                    value={companyName}
                                    onChange={(e) => setCompanyName(e.target.value)}
                                />
                            </div>
                        </>
                    )}

                    <div className="pa-grid-2">
                        <div className="pa-field">
                            <label className="pa-field-label">Email Subject</label>
                            <input
                                type="text"
                                className="pa-input"
                                value={subject}
                                onChange={(e) => setSubject(e.target.value)}
                            />
                        </div>
                        <div className="pa-field">
                            <label className="pa-field-label">Invite Target URL ({"{{invite_link}}"})</label>
                            <input
                                type="url"
                                className="pa-input"
                                value={targetUrl}
                                onChange={(e) => setTargetUrl(e.target.value)}
                            />
                        </div>
                    </div>

                    <div className="pa-field">
                        <label className="pa-field-label">Email Content & HTML Template</label>
                        <HtmlRichEditor
                            value={bodyHtml}
                            onChange={setBodyHtml}
                            tokens={["{{invite_link}}", "{{recipient_email}}", "{{company_name}}"]}
                            onResetDefault={
                                defaultBodyHtml
                                    ? () => {
                                          setBodyHtml(defaultBodyHtml);
                                          toast.info("Restored saved default template");
                                      }
                                    : undefined
                            }
                        />
                    </div>

                    <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                        <button
                            type="button"
                            className="pa-btn pa-btn-primary"
                            onClick={handleSend}
                            disabled={sending}
                        >
                            {sending
                                ? "Sending..."
                                : mode === "bulk"
                                ? `Send ${parsedBulkList.length || ""} Invites`
                                : "Send Invitation"}
                        </button>
                        <button
                            type="button"
                            className="pa-btn pa-btn-outline"
                            onClick={handleSaveTemplate}
                            disabled={savingTemplate}
                        >
                            {savingTemplate ? "Saving..." : "Save Template as Default"}
                        </button>
                    </div>
                </div>

                <div className="pa-card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                    <div>
                        <h2 className="pa-card-title">Live Email Preview</h2>
                        <p className="pa-card-sub">Subject: {renderedSubject || "—"}</p>
                    </div>
                    <div
                        className="pa-preview-box"
                        style={{ background: "#F7F8FC", padding: 16 }}
                        dangerouslySetInnerHTML={{ __html: renderedBody }}
                    />
                </div>
            </div>

            <div className="pa-card">
                <div className="pa-card-head">
                    <div>
                        <h2 className="pa-card-title">Sent Invitations History</h2>
                        <p className="pa-card-sub">Last 50 invitation emails sent from the platform console</p>
                    </div>
                </div>
                <div className="pa-table-wrap">
                    <table className="pa-table">
                        <thead>
                            <tr>
                                <th>Date</th>
                                <th>Recipient</th>
                                <th>From Email</th>
                                <th>Subject</th>
                                <th>Status</th>
                            </tr>
                        </thead>
                        <tbody>
                            {history.length === 0 ? (
                                <tr>
                                    <td colSpan={5} style={{ textAlign: "center", color: "#667085", padding: 24 }}>
                                        No invitations sent yet.
                                    </td>
                                </tr>
                            ) : (
                                history.map((item) => (
                                    <tr key={item.id}>
                                        <td style={{ fontSize: 12, color: "#667085" }}>
                                            {new Date(item.created_at).toLocaleString()}
                                        </td>
                                        <td style={{ fontWeight: 600 }}>{item.recipient_email}</td>
                                        <td style={{ fontSize: 12, color: "#667085" }}>{item.from_email}</td>
                                        <td style={{ fontSize: 12 }}>{item.subject}</td>
                                        <td>
                                            <span className={`pa-badge ${item.status === "sent" ? "is-success" : "is-danger"}`}>
                                                {item.status === "sent"
                                                    ? "Sent"
                                                    : `Failed: ${item.error_message || "error"}`}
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
