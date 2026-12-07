"use client";

import { useState } from "react";
import { toast } from "sonner";
import type {
    CompanySubscriptionRow,
    MonthlyRevenuePoint,
} from "@/lib/platformStripe";

export interface OverviewPayload {
    stripeStatus: {
        configured: boolean;
        liveDataAvailable: boolean;
        source: "db" | "env" | "none";
        mode: "live" | "test" | "unknown";
        keyType: "restricted" | "secret" | "none";
        maskedKey: string;
        liveSyncError?: string;
    };
    kpis: {
        totalRevenueCents: number;
        currentMonthRevenueCents: number;
        mrrCents: number;
        totalCompanies: number;
        activeSubscriptions: number;
        canceledSubscriptions: number;
        totalUsers: number;
    };
    monthlyRevenue: MonthlyRevenuePoint[];
    companies: CompanySubscriptionRow[];
    recentEvents: Array<{
        id: string;
        event_type: string;
        title: string;
        email_sent: boolean;
        created_at: string;
    }>;
}

function formatMoney(cents: number | null | undefined, currency = "usd"): string {
    if (cents === null || cents === undefined) return "—";
    return new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: currency.toUpperCase(),
        maximumFractionDigits: cents % 100 === 0 ? 0 : 2,
    }).format(cents / 100);
}

function statusBadgeClass(status: string, cancelAtPeriodEnd: boolean): string {
    if (status === "exempt") return "pa-badge is-brand";
    if (cancelAtPeriodEnd && (status === "active" || status === "trialing")) return "pa-badge is-warning";
    if (status === "active") return "pa-badge is-success";
    if (status === "trialing") return "pa-badge is-brand";
    if (status === "past_due" || status === "unpaid") return "pa-badge is-danger";
    if (status === "canceled") return "pa-badge is-neutral";
    return "pa-badge is-neutral";
}

function statusLabel(status: string, cancelAtPeriodEnd: boolean): string {
    if (status === "exempt") return "Exempt";
    if (cancelAtPeriodEnd && (status === "active" || status === "trialing")) return "Cancels at end";
    if (status === "trialing") return "Trial";
    if (status === "no_subscription") return "No billing";
    return status.replace(/_/g, " ");
}

function formatCompactPeriod(dateFrom: string | null, dateTo: string | null): string {
    if (!dateFrom && !dateTo) return "—";
    const parse = (iso: string) => {
        const parts = iso.slice(0, 10).split("-").map(Number);
        if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
        return new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    };
    const fromD = dateFrom ? parse(dateFrom) : null;
    const toD = dateTo ? parse(dateTo) : null;
    if (!fromD && !toD) return "—";

    const fmtMonth = (d: Date) => d.toLocaleString("en-US", { month: "short", timeZone: "UTC" });
    const fmtYear2 = (d: Date) => `'${String(d.getUTCFullYear()).slice(-2)}`;

    if (fromD && toD) {
        const sameYear = fromD.getUTCFullYear() === toD.getUTCFullYear();
        const sameMonth = sameYear && fromD.getUTCMonth() === toD.getUTCMonth();
        if (sameMonth) {
            return `${fmtMonth(fromD)} ${fmtYear2(fromD)}`;
        }
        if (sameYear) {
            return `${fmtMonth(fromD)} – ${fmtMonth(toD)} ${fmtYear2(toD)}`;
        }
        return `${fmtMonth(fromD)} ${fmtYear2(fromD)} – ${fmtMonth(toD)} ${fmtYear2(toD)}`;
    }
    const single = (fromD || toD)!;
    return `${fmtMonth(single)} ${fmtYear2(single)}`;
}

export default function OverviewSection({
    data,
    loading,
    onRefresh,
    onGoStripe,
}: {
    data: OverviewPayload | null;
    loading: boolean;
    onRefresh: () => void;
    onGoStripe: () => void;
}) {
    const [search, setSearch] = useState("");
    const [statusFilter, setStatusFilter] = useState("all");
    const [selectedCompany, setSelectedCompany] = useState<CompanySubscriptionRow | null>(null);
    const [showCancelConfirm, setShowCancelConfirm] = useState(false);
    const [cancelMode, setCancelMode] = useState<"period_end" | "immediate">("period_end");
    const [canceling, setCanceling] = useState(false);
    const [updatingExempt, setUpdatingExempt] = useState(false);

    if (loading && !data) {
        return (
            <div className="pa-kpi-grid">
                {[0, 1, 2, 3].map((i) => (
                    <div key={i} className="pa-kpi-card" style={{ minHeight: 112, opacity: 0.6 }}>
                        <div style={{ height: 14, width: "55%", background: "#F2F4F7", borderRadius: 6 }} />
                        <div style={{ height: 28, width: "45%", background: "#EAECF0", borderRadius: 6 }} />
                        <div style={{ height: 12, width: "70%", background: "#F2F4F7", borderRadius: 6 }} />
                    </div>
                ))}
            </div>
        );
    }

    if (!data) {
        return (
            <div className="pa-card">
                <p className="pa-card-title">Unable to load overview</p>
                <p className="pa-card-sub">Check database connectivity and try refreshing.</p>
            </div>
        );
    }

    const { stripeStatus, kpis, monthlyRevenue, companies, recentEvents } = data;
    const maxRevenueCents = Math.max(100, ...monthlyRevenue.map((m) => m.revenueCents));

    const filteredCompanies = companies.filter((c) => {
        const q = search.trim().toLowerCase();
        const matchesQuery =
            !q ||
            c.company_name.toLowerCase().includes(q) ||
            (c.admin_email || "").toLowerCase().includes(q) ||
            (c.plan_name || "").toLowerCase().includes(q) ||
            (c.stripe_customer_id || "").toLowerCase().includes(q);
        if (!matchesQuery) return false;
        if (statusFilter === "active") return c.status === "active" || c.status === "trialing";
        if (statusFilter === "canceled") return c.status === "canceled" || c.cancel_at_period_end;
        if (statusFilter === "none") return c.status === "no_subscription";
        return true;
    });

    const handleCancelSubscription = async () => {
        if (!selectedCompany) return;
        setCanceling(true);
        try {
            const res = await fetch("/api/admin/subscriptions", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    subscriptionId: selectedCompany.stripe_subscription_id || undefined,
                    billingId: selectedCompany.billing_id || undefined,
                    immediate: cancelMode === "immediate",
                }),
            });
            const payload = await res.json();
            if (!res.ok) {
                toast.error(payload.error || "Failed to cancel subscription");
            } else {
                toast.success(
                    payload.stripeWarning
                        ? `Updated locally: ${payload.stripeWarning}`
                        : "Subscription cancellation applied"
                );
                setShowCancelConfirm(false);
                setSelectedCompany(null);
                onRefresh();
            }
        } catch {
            toast.error("Network error while canceling subscription");
        } finally {
            setCanceling(false);
        }
    };

    const handleToggleExempt = async (nextExempt: boolean) => {
        if (!selectedCompany || updatingExempt) return;
        setUpdatingExempt(true);
        try {
            const res = await fetch("/api/admin/subscriptions", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    companyId: selectedCompany.company_id,
                    billingExempt: nextExempt,
                }),
            });
            const payload = await res.json();
            if (!res.ok) {
                toast.error(payload.error || "Failed to update exempt status");
                return;
            }
            setSelectedCompany({
                ...selectedCompany,
                billing_exempt: nextExempt,
                status:
                    nextExempt && selectedCompany.status !== "active" && selectedCompany.status !== "trialing"
                        ? "exempt"
                        : !nextExempt && selectedCompany.status === "exempt"
                        ? selectedCompany.billing_id
                            ? "canceled"
                            : "no_subscription"
                        : selectedCompany.status,
            });
            toast.success(nextExempt ? "Subscription requirement disabled" : "Subscription required");
            onRefresh();
        } catch {
            toast.error("Network error updating exempt status");
        } finally {
            setUpdatingExempt(false);
        }
    };

    return (
        <>
            {!stripeStatus.configured && (
                <div className="pa-banner is-warning">
                    <div>
                        <p className="pa-banner-title">Stripe Restricted Key is not connected yet</p>
                        <p className="pa-banner-desc">
                            Revenue and subscription statuses currently reflect stored database billing records. Connect your Restricted Key (rk_...) to sync live Stripe data.
                        </p>
                    </div>
                    <button type="button" className="pa-btn pa-btn-primary pa-btn-sm" onClick={onGoStripe}>
                        Connect Stripe Key
                    </button>
                </div>
            )}

            {stripeStatus.configured && stripeStatus.liveSyncError && (
                <div className="pa-banner is-warning">
                    <div>
                        <p className="pa-banner-title">Partial Stripe sync warning</p>
                        <p className="pa-banner-desc">{stripeStatus.liveSyncError}</p>
                    </div>
                    <button type="button" className="pa-btn pa-btn-outline pa-btn-sm" onClick={onGoStripe}>
                        Check Scopes
                    </button>
                </div>
            )}

            <div className="pa-kpi-grid">
                <div className="pa-kpi-card">
                    <div className="pa-kpi-top">
                        <img src="/admin/kpi_revenue.svg" alt="" width={34} height={34} />
                        <span className="pa-kpi-label">Total Revenue</span>
                    </div>
                    <div className="pa-kpi-value-row">
                        <span className="pa-kpi-value">{formatMoney(kpis.totalRevenueCents)}</span>
                    </div>
                    <div className="pa-kpi-foot">
                        <span className={stripeStatus.liveDataAvailable ? "pa-badge is-success" : "pa-badge is-neutral"}>
                            {stripeStatus.liveDataAvailable ? "Stripe Live" : "DB Cache"}
                        </span>
                        <span>This month: {formatMoney(kpis.currentMonthRevenueCents)}</span>
                    </div>
                </div>

                <div className="pa-kpi-card">
                    <div className="pa-kpi-top">
                        <img src="/admin/kpi_mrr.svg" alt="" width={34} height={34} />
                        <span className="pa-kpi-label">Monthly Recurring</span>
                    </div>
                    <div className="pa-kpi-value-row">
                        <span className="pa-kpi-value">{formatMoney(kpis.mrrCents)}</span>
                        <span className="pa-kpi-unit">/ mo</span>
                    </div>
                    <div className="pa-kpi-foot">
                        <span className="pa-badge is-brand">{kpis.activeSubscriptions} active</span>
                        <span>{kpis.canceledSubscriptions} canceled</span>
                    </div>
                </div>

                <div className="pa-kpi-card">
                    <div className="pa-kpi-top">
                        <img src="/admin/kpi_companies.svg" alt="" width={34} height={34} />
                        <span className="pa-kpi-label">Companies in System</span>
                    </div>
                    <div className="pa-kpi-value-row">
                        <span className="pa-kpi-value">{kpis.totalCompanies}</span>
                        <span className="pa-kpi-unit">workspaces</span>
                    </div>
                    <div className="pa-kpi-foot">
                        <span>{kpis.totalUsers} active users across platform</span>
                    </div>
                </div>

                <div className="pa-kpi-card">
                    <div className="pa-kpi-top">
                        <img src="/admin/kpi_key.svg" alt="" width={34} height={34} />
                        <span className="pa-kpi-label">Stripe Mode</span>
                    </div>
                    <div className="pa-kpi-value-row">
                        <span className="pa-kpi-value" style={{ fontSize: 20, textTransform: "capitalize" }}>
                            {stripeStatus.configured ? `${stripeStatus.mode} (${stripeStatus.keyType})` : "Not Set"}
                        </span>
                    </div>
                    <div className="pa-kpi-foot">
                        <span>{stripeStatus.maskedKey || "Configure in Stripe tab"}</span>
                    </div>
                </div>
            </div>

            <div className="pa-split-60-40">
                <div className="pa-card">
                    <div className="pa-card-head">
                        <div>
                            <h2 className="pa-card-title">Monthly Revenue (Last 6 Months)</h2>
                            <p className="pa-card-sub">
                                {stripeStatus.liveDataAvailable
                                    ? "Aggregated from paid Stripe invoices"
                                    : "Aggregated from local billing table"}
                            </p>
                        </div>
                        <span className="pa-badge is-brand">USD</span>
                    </div>

                    <div className="pa-chart-bars">
                        {monthlyRevenue.map((point, idx) => {
                            const pct = Math.round((point.revenueCents / maxRevenueCents) * 100);
                            const isCurrent = idx === monthlyRevenue.length - 1;
                            return (
                                <div key={point.month} className="pa-chart-col">
                                    <span className="pa-chart-amt">{formatMoney(point.revenueCents)}</span>
                                    <div
                                        className={`pa-chart-bar ${isCurrent ? "is-current" : ""}`}
                                        style={{ height: `${Math.max(5, pct)}%` }}
                                        title={`${point.label}: ${formatMoney(point.revenueCents)} (${point.invoicesCount} payments)`}
                                    />
                                </div>
                            );
                        })}
                    </div>
                    <div className="pa-chart-labels">
                        {monthlyRevenue.map((point) => (
                            <span key={`${point.month}-lbl`} className="pa-chart-month">
                                {point.label}
                            </span>
                        ))}
                    </div>
                </div>

                <div className="pa-card">
                    <div className="pa-card-head">
                        <div>
                            <h2 className="pa-card-title">Recent Platform Events</h2>
                            <p className="pa-card-sub">Registrations, invoices & subscription updates</p>
                        </div>
                    </div>
                    {recentEvents.length === 0 ? (
                        <p className="pa-field-hint" style={{ margin: 0 }}>
                            No recorded events yet. Events appear automatically from Stripe webhooks and subscription actions.
                        </p>
                    ) : (
                        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                            {recentEvents.slice(0, 6).map((ev) => (
                                <div
                                    key={ev.id}
                                    style={{
                                        display: "flex",
                                        justifyContent: "space-between",
                                        alignItems: "flex-start",
                                        gap: 10,
                                        paddingBottom: 8,
                                        borderBottom: "1px solid #EAECF0",
                                    }}
                                >
                                    <div>
                                        <div style={{ fontSize: 13, fontWeight: 600, color: "#101828" }}>
                                            {ev.title}
                                        </div>
                                        <div style={{ fontSize: 11, color: "#667085" }}>
                                            {ev.event_type} · {new Date(ev.created_at).toLocaleString()}
                                        </div>
                                    </div>
                                    <span className={`pa-badge ${ev.email_sent ? "is-success" : "is-neutral"}`}>
                                        {ev.email_sent ? "Notified" : "Logged"}
                                    </span>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </div>

            <div className="pa-card">
                <div className="pa-card-head">
                    <div>
                        <h2 className="pa-card-title">Companies & Subscriptions</h2>
                        <p className="pa-card-sub">
                            Showing {filteredCompanies.length} of {companies.length} companies
                        </p>
                    </div>
                    <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                        <div className="pa-segmented">
                            {[
                                { id: "all", label: "All" },
                                { id: "active", label: "Active" },
                                { id: "canceled", label: "Canceled" },
                                { id: "none", label: "No Billing" },
                            ].map((tab) => (
                                <button
                                    key={tab.id}
                                    type="button"
                                    className={`pa-seg-btn ${statusFilter === tab.id ? "is-active" : ""}`}
                                    onClick={() => setStatusFilter(tab.id)}
                                >
                                    {tab.label}
                                </button>
                            ))}
                        </div>
                        <input
                            type="text"
                            className="pa-input"
                            style={{ width: 240, height: 34 }}
                            placeholder="Search company, admin, customer..."
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                        />
                    </div>
                </div>

                <div className="pa-table-wrap">
                    <table className="pa-table">
                        <thead>
                            <tr>
                                <th>Company</th>
                                <th>Plan</th>
                                <th>Users</th>
                                <th>Period</th>
                                <th>Amount</th>
                                <th>Status</th>
                                <th>Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            {filteredCompanies.length === 0 ? (
                                <tr>
                                    <td colSpan={7} style={{ textAlign: "center", color: "#667085", padding: 28 }}>
                                        No companies match current filters.
                                    </td>
                                </tr>
                            ) : (
                                filteredCompanies.map((row) => (
                                    <tr key={row.company_id}>
                                        <td>
                                            <div style={{ fontWeight: 600 }}>{row.company_name}</div>
                                            <div style={{ fontSize: 12, color: "#667085" }}>
                                                {row.admin_email || "—"}
                                            </div>
                                        </td>
                                        <td>
                                            <span style={{ fontWeight: 600 }}>{row.plan_name || "—"}</span>
                                        </td>
                                        <td style={{ whiteSpace: "nowrap" }}>
                                            {row.users_count}
                                            {row.max_users ? ` / ${row.max_users}` : ""}
                                        </td>
                                        <td style={{ whiteSpace: "nowrap", fontSize: 13 }}>
                                            {formatCompactPeriod(row.date_from, row.date_to)}
                                        </td>
                                        <td style={{ fontWeight: 600, whiteSpace: "nowrap" }}>
                                            {formatMoney(row.amount_cents, row.currency)}
                                        </td>
                                        <td>
                                            <span className={statusBadgeClass(row.status, row.cancel_at_period_end)}>
                                                {statusLabel(row.status, row.cancel_at_period_end)}
                                            </span>
                                        </td>
                                        <td>
                                            <button
                                                type="button"
                                                className="pa-icon-btn"
                                                title="Subscription details & Stripe info"
                                                aria-label={`Details for ${row.company_name}`}
                                                onClick={() => {
                                                    setShowCancelConfirm(false);
                                                    setCancelMode("period_end");
                                                    setSelectedCompany(row);
                                                }}
                                            >
                                                <img src="/info_round.svg" alt="" width={16} height={16} />
                                            </button>
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {selectedCompany && (
                <div
                    className="pa-modal-backdrop"
                    onClick={() => {
                        if (!canceling) {
                            setShowCancelConfirm(false);
                            setSelectedCompany(null);
                        }
                    }}
                >
                    <div className="pa-modal" onClick={(e) => e.stopPropagation()}>
                        <div className="pa-modal-head">
                            <div>
                                <h3 className="pa-card-title">{selectedCompany.company_name}</h3>
                                <p className="pa-card-sub">
                                    {selectedCompany.admin_name ? `${selectedCompany.admin_name} · ` : ""}
                                    {selectedCompany.admin_email || "No admin email"}
                                </p>
                            </div>
                            <button
                                type="button"
                                className="pa-btn pa-btn-outline pa-btn-sm"
                                onClick={() => {
                                    setShowCancelConfirm(false);
                                    setSelectedCompany(null);
                                }}
                                disabled={canceling}
                            >
                                Close
                            </button>
                        </div>

                        <div className="pa-modal-body">
                            <div className="pa-detail-grid">
                                <div className="pa-detail-item">
                                    <span className="pa-detail-label">Plan</span>
                                    <span className="pa-detail-val">
                                        {selectedCompany.plan_name || "—"} ({formatMoney(selectedCompany.amount_cents, selectedCompany.currency)})
                                    </span>
                                </div>
                                <div className="pa-detail-item">
                                    <span className="pa-detail-label">Status</span>
                                    <span className="pa-detail-val">
                                        <span className={statusBadgeClass(selectedCompany.status, selectedCompany.cancel_at_period_end)}>
                                            {statusLabel(selectedCompany.status, selectedCompany.cancel_at_period_end)}
                                        </span>
                                    </span>
                                </div>
                                <div className="pa-detail-item">
                                    <span className="pa-detail-label">Exact Billing Dates</span>
                                    <span className="pa-detail-val">
                                        {selectedCompany.date_from || "—"} → {selectedCompany.date_to || "—"}
                                    </span>
                                </div>
                                {selectedCompany.trial_end && (
                                    <div className="pa-detail-item">
                                        <span className="pa-detail-label">Trial Ends</span>
                                        <span className="pa-detail-val">{selectedCompany.trial_end}</span>
                                    </div>
                                )}
                                <div className="pa-detail-item">
                                    <span className="pa-detail-label">Active Users / Limit</span>
                                    <span className="pa-detail-val">
                                        {selectedCompany.users_count}
                                        {selectedCompany.max_users ? ` / ${selectedCompany.max_users}` : ""}
                                    </span>
                                </div>
                                <div className="pa-detail-item">
                                    <span className="pa-detail-label">Company Created</span>
                                    <span className="pa-detail-val">{selectedCompany.created_at || "—"}</span>
                                </div>
                                <div className="pa-detail-item">
                                    <span className="pa-detail-label">Data Source</span>
                                    <span className="pa-detail-val">
                                        {selectedCompany.live_synced ? "Stripe Live Sync" : "Database Record"}
                                    </span>
                                </div>
                                <div className="pa-detail-item">
                                    <span className="pa-detail-label">Stripe Customer ID</span>
                                    <span className="pa-detail-val">{selectedCompany.stripe_customer_id || "—"}</span>
                                </div>
                                <div className="pa-detail-item">
                                    <span className="pa-detail-label">Stripe Subscription ID</span>
                                    <span className="pa-detail-val">{selectedCompany.stripe_subscription_id || "—"}</span>
                                </div>
                                <div className="pa-detail-item">
                                    <span className="pa-detail-label">Stripe Price ID</span>
                                    <span className="pa-detail-val">{selectedCompany.stripe_price_id || "—"}</span>
                                </div>
                                <div className="pa-detail-item">
                                    <span className="pa-detail-label">Company ID</span>
                                    <span className="pa-detail-val">{selectedCompany.company_id}</span>
                                </div>
                            </div>

                            <label className="pa-switch-row" style={{ cursor: updatingExempt ? "wait" : "pointer" }}>
                                <div>
                                    <div style={{ fontSize: 13, fontWeight: 600 }}>No subscription required (Exempt)</div>
                                </div>
                                <input
                                    type="checkbox"
                                    checked={Boolean(selectedCompany.billing_exempt)}
                                    disabled={updatingExempt}
                                    onChange={(e) => handleToggleExempt(e.target.checked)}
                                />
                            </label>

                            {(selectedCompany.stripe_subscription_id || selectedCompany.billing_id) &&
                                selectedCompany.status !== "canceled" &&
                                showCancelConfirm && (
                                    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                                        <span className="pa-field-label">Select cancellation option</span>
                                        <label
                                            className="pa-switch-row"
                                            style={{
                                                cursor: "pointer",
                                                borderColor: cancelMode === "period_end" ? "#4361EE" : "#EAECF0",
                                            }}
                                        >
                                            <div>
                                                <div style={{ fontSize: 13, fontWeight: 600 }}>Cancel at period end</div>
                                                <div style={{ fontSize: 12, color: "#667085" }}>
                                                    Company keeps access until {selectedCompany.date_to || "end of billing cycle"}.
                                                </div>
                                            </div>
                                            <input
                                                type="radio"
                                                name="cancelMode"
                                                checked={cancelMode === "period_end"}
                                                onChange={() => setCancelMode("period_end")}
                                            />
                                        </label>

                                        <label
                                            className="pa-switch-row"
                                            style={{
                                                cursor: "pointer",
                                                borderColor: cancelMode === "immediate" ? "#F04438" : "#EAECF0",
                                            }}
                                        >
                                            <div>
                                                <div style={{ fontSize: 13, fontWeight: 600, color: "#B42318" }}>
                                                    Cancel immediately
                                                </div>
                                                <div style={{ fontSize: 12, color: "#667085" }}>
                                                    Terminates Stripe subscription right now and marks billing as canceled.
                                                </div>
                                            </div>
                                            <input
                                                type="radio"
                                                name="cancelMode"
                                                checked={cancelMode === "immediate"}
                                                onChange={() => setCancelMode("immediate")}
                                            />
                                        </label>
                                    </div>
                                )}
                        </div>

                        {(selectedCompany.stripe_subscription_id || selectedCompany.billing_id) &&
                            selectedCompany.status !== "canceled" && (
                                !showCancelConfirm ? (
                                    <div className="pa-modal-foot" style={{ justifyContent: "space-between" }}>
                                        <span className="pa-field-hint">Need to stop recurring billing?</span>
                                        <button
                                            type="button"
                                            className="pa-btn pa-btn-danger-soft pa-btn-sm"
                                            onClick={() => setShowCancelConfirm(true)}
                                        >
                                            Cancel Subscription
                                        </button>
                                    </div>
                                ) : (
                                    <div className="pa-modal-foot">
                                        <button
                                            type="button"
                                            className="pa-btn pa-btn-outline pa-btn-sm"
                                            onClick={() => setShowCancelConfirm(false)}
                                            disabled={canceling}
                                        >
                                            Back
                                        </button>
                                        <button
                                            type="button"
                                            className="pa-btn pa-btn-primary pa-btn-sm"
                                            style={{ backgroundColor: cancelMode === "immediate" ? "#F04438" : "#4361EE" }}
                                            onClick={handleCancelSubscription}
                                            disabled={canceling}
                                        >
                                            {canceling ? "Canceling..." : "Confirm Cancellation"}
                                        </button>
                                    </div>
                                )
                            )}
                    </div>
                </div>
            )}
        </>
    );
}
