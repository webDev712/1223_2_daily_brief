"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import type { StripeScopeCheck } from "@/lib/platformStripe";

interface PlanItem {
    id: string;
    name: string;
    price: number;
    max_users: number;
    trial_days?: number;
    additional_features: string[] | null;
    stripe_price_id: string | null;
    stripe_product_id: string | null;
    is_active: boolean;
    billing_interval: "month" | "year";
    companies_count: number;
    stripe_sync_status?: "synced" | "missing_in_stripe" | "no_stripe_key";
}

interface StripeConfigState {
    configured: boolean;
    webhookConfigured: boolean;
    webhookEndpointId?: string | null;
    webhookUrl?: string | null;
    source: string;
    webhookSource: string;
    mode: string;
    keyType: string;
    maskedKey: string;
    maskedWebhookSecret: string;
    lastVerifiedAt: string | null;
}

export default function StripeSection({
    onOverviewInvalidate,
}: {
    onOverviewInvalidate: () => void;
}) {
    const [config, setConfig] = useState<StripeConfigState | null>(null);
    const [restrictedKey, setRestrictedKey] = useState("");
    const [savingKey, setSavingKey] = useState(false);
    const [testingScopes, setTestingScopes] = useState(false);
    const [provisioningWebhook, setProvisioningWebhook] = useState(false);
    const [scopes, setScopes] = useState<StripeScopeCheck[]>([]);
    const [scopeError, setScopeError] = useState<string | null>(null);

    const [plans, setPlans] = useState<PlanItem[]>([]);
    const [loadingPlans, setLoadingPlans] = useState(true);
    const [editingPlan, setEditingPlan] = useState<Partial<PlanItem> | null>(null);
    const [isNewPlan, setIsNewPlan] = useState(false);
    const [featuresText, setFeaturesText] = useState("");
    const [syncWithStripe, setSyncWithStripe] = useState(true);
    const [savingPlan, setSavingPlan] = useState(false);
    const [syncingPlanId, setSyncingPlanId] = useState<string | null>(null);

    const loadStripeConfig = async () => {
        try {
            const res = await fetch("/api/admin/stripe");
            if (res.ok) setConfig(await res.json());
        } catch {
            toast.error("Failed to load Stripe config");
        }
    };

    const loadPlans = async () => {
        setLoadingPlans(true);
        try {
            const res = await fetch("/api/admin/plans");
            if (res.ok) setPlans(await res.json());
        } catch {
            toast.error("Failed to load plans");
        } finally {
            setLoadingPlans(false);
        }
    };

    useEffect(() => {
        loadStripeConfig();
        loadPlans();
    }, []);

    const handleSaveStripeKeys = async () => {
        if (!restrictedKey.trim()) {
            toast.error("Enter a Restricted Key (rk_live_... or rk_test_...)");
            return;
        }
        setSavingKey(true);
        try {
            const res = await fetch("/api/admin/stripe", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    restrictedKey: restrictedKey.trim(),
                    webhookUrl,
                }),
            });
            const payload = await res.json();
            if (!res.ok) {
                toast.error(payload.error || "Failed to save Stripe key");
                return;
            }
            setConfig(payload.config);
            if (payload.scopeReport) {
                setScopes(payload.scopeReport.scopes || []);
                setScopeError(payload.scopeReport.error || null);
            }
            setRestrictedKey("");
            if (payload.webhookProvision?.ok) {
                toast.success(
                    payload.webhookProvision.action === "synced"
                        ? "Key saved & Stripe webhook synced"
                        : "Key saved & Stripe webhook auto-created"
                );
            } else if (payload.webhookProvision && !payload.webhookProvision.ok) {
                toast.warning(`Key saved, webhook skipped: ${payload.webhookProvision.error}`);
            } else {
                toast.success("Stripe Restricted Key encrypted & saved");
            }
            onOverviewInvalidate();
            loadPlans();
        } catch {
            toast.error("Error saving Stripe key");
        } finally {
            setSavingKey(false);
        }
    };

    const handleTestScopes = async () => {
        setTestingScopes(true);
        setScopeError(null);
        try {
            const res = await fetch("/api/admin/stripe", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    restrictedKey: restrictedKey.trim() || undefined,
                }),
            });
            const payload = await res.json();
            setScopes(payload.scopes || []);
            setScopeError(payload.error || null);
            if (payload.connected) {
                toast.success(`Connected (${payload.mode} · ${payload.keyType})`);
            } else {
                toast.error(payload.error || "Stripe connection failed");
            }
            loadStripeConfig();
            loadPlans();
        } catch {
            toast.error("Failed to verify Stripe scopes");
        } finally {
            setTestingScopes(false);
        }
    };

    const handleProvisionWebhook = async (forceRecreate = false) => {
        if (provisioningWebhook) return;
        setProvisioningWebhook(true);
        try {
            const res = await fetch("/api/admin/stripe", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    webhookUrl,
                    forceRecreate,
                }),
            });
            const payload = await res.json();
            if (!res.ok) {
                toast.error(payload.error || "Failed to provision Stripe webhook");
                return;
            }
            if (payload.config) setConfig(payload.config);
            if (payload.scopeReport) {
                setScopes(payload.scopeReport.scopes || []);
                setScopeError(payload.scopeReport.error || null);
            }
            const dupNote =
                payload.duplicatesRemoved > 0 && payload.action === "synced"
                    ? ` (${payload.duplicatesRemoved} duplicate removed)`
                    : "";
            if (payload.action === "synced") {
                toast.success(`Webhook synced & verified${dupNote}`);
            } else if (payload.action === "recreated") {
                toast.success("Webhook rotated and encrypted whsec_ saved");
            } else {
                toast.success("Webhook created on Stripe & encrypted whsec_ saved");
            }
            onOverviewInvalidate();
            loadPlans();
        } catch {
            toast.error("Network error configuring Stripe webhook");
        } finally {
            setProvisioningWebhook(false);
        }
    };

    const handleSyncPlanToStripe = async (planId?: string) => {
        if (syncingPlanId) return;
        setSyncingPlanId(planId || "all");
        try {
            const res = await fetch("/api/admin/plans", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(planId ? { id: planId } : {}),
            });
            const payload = await res.json();
            if (!res.ok) {
                toast.error(payload.error || "Failed to sync plans to Stripe");
                return;
            }
            if (payload.errors?.length) {
                toast.warning(payload.errors.join("; "));
            } else {
                toast.success(
                    planId
                        ? "Plan created & linked in Stripe"
                        : `Synced ${payload.syncedCount || 0} missing plan(s) to Stripe`
                );
            }
            await loadPlans();
            onOverviewInvalidate();
        } catch {
            toast.error("Network error syncing plans");
        } finally {
            setSyncingPlanId(null);
        }
    };

    const openPlanModal = (plan?: PlanItem) => {
        if (plan) {
            const clearMissingIds = plan.stripe_sync_status === "missing_in_stripe";
            setIsNewPlan(false);
            setEditingPlan({
                ...plan,
                stripe_price_id: clearMissingIds ? "" : plan.stripe_price_id,
                stripe_product_id: clearMissingIds ? "" : plan.stripe_product_id,
            });
            setFeaturesText((plan.additional_features || []).join("\n"));
        } else {
            setIsNewPlan(true);
            setEditingPlan({
                name: "",
                price: 29.99,
                max_users: 10,
                trial_days: 0,
                billing_interval: "month",
                stripe_price_id: "",
                stripe_product_id: "",
                is_active: true,
            });
            setFeaturesText("");
        }
        setSyncWithStripe(true);
    };

    const handleSavePlan = async () => {
        if (!editingPlan) return;
        setSavingPlan(true);
        const featuresArr = featuresText
            .split("\n")
            .map((l) => l.trim())
            .filter(Boolean);

        try {
            const res = await fetch("/api/admin/plans", {
                method: isNewPlan ? "POST" : "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    ...editingPlan,
                    additional_features: featuresArr,
                    syncWithStripe,
                }),
            });
            const payload = await res.json();
            if (!res.ok) {
                toast.error(payload.error || "Failed to save plan");
                return;
            }
            if (payload.stripeWarning) {
                toast.warning(payload.stripeWarning);
            } else {
                toast.success(isNewPlan ? "Plan created" : "Plan updated");
            }
            setEditingPlan(null);
            loadPlans();
            onOverviewInvalidate();
        } catch {
            toast.error("Network error saving plan");
        } finally {
            setSavingPlan(false);
        }
    };

    const webhookUrl =
        typeof window !== "undefined"
            ? `${window.location.origin}/api/stripe/webhook`
            : "https://your-domain.com/api/stripe/webhook";

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
            <div className="pa-split-60-40">
                <div className="pa-card" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                    <div className="pa-card-head" style={{ marginBottom: 0 }}>
                        <div>
                            <h2 className="pa-card-title">Stripe Restricted Key Connection</h2>
                            <p className="pa-card-sub">
                                Keys are encrypted with AES-256-GCM in platform_settings before storage.
                            </p>
                        </div>
                        {config && (
                            <span className={`pa-badge ${config.configured ? "is-success" : "is-warning"}`}>
                                {config.configured
                                    ? `${config.mode.toUpperCase()} · ${config.keyType} (${config.source})`
                                    : "Not configured"}
                            </span>
                        )}
                    </div>

                    <div className="pa-field">
                        <label className="pa-field-label">Restricted Key (rk_live_... or rk_test_...)</label>
                        <input
                            type="password"
                            className="pa-input"
                            placeholder={config?.maskedKey || "rk_live_..."}
                            value={restrictedKey}
                            onChange={(e) => setRestrictedKey(e.target.value)}
                            autoComplete="new-password"
                        />
                        <span className="pa-field-hint">
                            Current stored key: <strong>{config?.maskedKey || "None"}</strong>
                            {config?.lastVerifiedAt
                                ? ` · Verified ${new Date(config.lastVerifiedAt).toLocaleString()}`
                                : ""}
                        </span>
                    </div>

                    <div className="pa-banner is-info">
                        <div style={{ minWidth: 0, flex: 1 }}>
                            <p className="pa-banner-title">Automatic Webhook Provisioning</p>
                            <p className="pa-banner-desc" style={{ wordBreak: "break-all" }}>
                                {webhookUrl}
                            </p>
                            <p className="pa-banner-desc">
                                {config?.webhookConfigured ? (
                                    <span style={{ color: "#027A48", fontWeight: 600 }}>
                                        Active · {config.webhookEndpointId || "Webhook configured"} · Secret {config.maskedWebhookSecret}
                                    </span>
                                ) : (
                                    "Created automatically via Restricted Key on save (with Webhook Endpoints Write permission)."
                                )}
                            </p>
                        </div>
                    </div>

                    <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                        <button
                            type="button"
                            className="pa-btn pa-btn-primary"
                            onClick={handleSaveStripeKeys}
                            disabled={savingKey || provisioningWebhook}
                        >
                            {savingKey ? "Saving & Creating Webhook..." : "Save & Auto-Create Webhook"}
                        </button>
                        <button
                            type="button"
                            className="pa-btn pa-btn-outline"
                            onClick={handleTestScopes}
                            disabled={testingScopes}
                        >
                            {testingScopes ? "Checking Scopes..." : "Test Connection & Scopes"}
                        </button>
                        {config?.configured && (
                            <button
                                type="button"
                                className="pa-btn pa-btn-outline"
                                onClick={() => handleProvisionWebhook(false)}
                                disabled={provisioningWebhook}
                            >
                                {provisioningWebhook ? "Syncing Webhook..." : "Sync Webhook"}
                            </button>
                        )}
                    </div>
                </div>

                <div className="pa-card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                    <div>
                        <h2 className="pa-card-title">Restricted Key Permissions Checklist</h2>
                        <p className="pa-card-sub">
                            Minimum Stripe permissions required for admin analytics, plan sync & checkout.
                        </p>
                    </div>

                    {scopeError && (
                        <div className="pa-banner is-warning">
                            <p className="pa-banner-desc" style={{ color: "#B42318", margin: 0 }}>
                                {scopeError}
                            </p>
                        </div>
                    )}

                    {scopes.length === 0 ? (
                        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                            {[
                                ["Balance", "Read"],
                                ["Products", "Write (sync plans)"],
                                ["Prices", "Write (sync prices)"],
                                ["Customers", "Read"],
                                ["Subscriptions", "Write (list & cancel)"],
                                ["Invoices", "Read (monthly revenue)"],
                                ["Checkout Sessions", "Write (signup flow)"],
                                ["Webhook Endpoints", "Write (auto-create webhook)"],
                            ].map(([name, perm]) => (
                                <div key={name} className="pa-scope-item">
                                    <span style={{ fontSize: 13, fontWeight: 600 }}>{name}</span>
                                    <span className="pa-badge is-neutral">{perm}</span>
                                </div>
                            ))}
                        </div>
                    ) : (
                        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                            {scopes.map((sc) => (
                                <div key={sc.id} className="pa-scope-item">
                                    <div>
                                        <div style={{ fontSize: 13, fontWeight: 600 }}>{sc.label}</div>
                                        <div style={{ fontSize: 11, color: "#667085" }}>{sc.requiredFor}</div>
                                    </div>
                                    <span
                                        className={`pa-badge ${
                                            sc.status === "ok"
                                                ? "is-success"
                                                : sc.status === "missing_permission"
                                                ? "is-warning"
                                                : "is-danger"
                                        }`}
                                        title={sc.message}
                                    >
                                        {sc.status === "ok"
                                            ? "Allowed"
                                            : sc.status === "missing_permission"
                                            ? "Missing Scope"
                                            : "Error"}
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
                        <h2 className="pa-card-title">Subscription Plans</h2>
                        <p className="pa-card-sub">
                            Plans are synced with checkout (checkout uses each plan Stripe Price ID dynamically).
                        </p>
                    </div>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        {plans.some((p) => p.stripe_sync_status === "missing_in_stripe" && p.is_active !== false) && (
                            <button
                                type="button"
                                className="pa-btn pa-btn-outline"
                                onClick={() => handleSyncPlanToStripe()}
                                disabled={syncingPlanId !== null}
                            >
                                {syncingPlanId === "all" ? "Creating in Stripe..." : "Create Missing in Stripe"}
                            </button>
                        )}
                        <button type="button" className="pa-btn pa-btn-primary" onClick={() => openPlanModal()}>
                            + New Plan
                        </button>
                    </div>
                </div>

                {loadingPlans ? (
                    <p className="pa-field-hint">Loading plans...</p>
                ) : (
                    <div className="pa-grid-3">
                        {plans.map((plan) => {
                            const missingInStripe = plan.stripe_sync_status === "missing_in_stripe";
                            return (
                            <div
                                key={plan.id}
                                className="pa-card"
                                style={{
                                    padding: 18,
                                    background: plan.is_active === false || missingInStripe ? "#F9FAFB" : "#FFFFFF",
                                    borderColor: missingInStripe ? "#FDE68A" : undefined,
                                    opacity: plan.is_active === false ? 0.68 : missingInStripe ? 0.88 : 1,
                                    display: "flex",
                                    flexDirection: "column",
                                    justifyContent: "space-between",
                                    gap: 14,
                                }}
                            >
                                <div>
                                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                                        <h3 style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>{plan.name}</h3>
                                        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                                            {missingInStripe && plan.is_active !== false && (
                                                <span className="pa-badge is-warning">Not in Stripe</span>
                                            )}
                                            <span className={`pa-badge ${plan.is_active === false ? "is-neutral" : missingInStripe ? "is-neutral" : "is-success"}`}>
                                                {plan.is_active === false ? "Archived" : missingInStripe ? "Inactive in Checkout" : "Active"}
                                            </span>
                                        </div>
                                    </div>
                                    <div style={{ marginTop: 10, display: "flex", alignItems: "baseline", gap: 4 }}>
                                        <span style={{ fontSize: 26, fontWeight: 700 }}>${Number(plan.price).toFixed(2)}</span>
                                        <span style={{ fontSize: 12, color: "#667085" }}>
                                            / {plan.billing_interval || "month"}
                                        </span>
                                    </div>
                                    <div style={{ marginTop: 8, fontSize: 12, color: "#475467", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                                        <span>Up to <strong>{plan.max_users}</strong> users · {plan.companies_count} companies</span>
                                        {Number(plan.trial_days || 0) > 0 && (
                                            <span className="pa-badge is-brand">{plan.trial_days}-day trial</span>
                                        )}
                                    </div>
                                    <div style={{ marginTop: 8, fontSize: 11, color: "#98A2B3", wordBreak: "break-all" }}>
                                        Price ID: {plan.stripe_price_id || "Not linked"}
                                    </div>
                                    {missingInStripe && (
                                        <div style={{ marginTop: 8, fontSize: 12, color: "#B54708", background: "#FFFAEB", border: "1px solid #FDE68A", borderRadius: 8, padding: "8px 10px" }}>
                                            This Price ID does not exist under the current Stripe key. Recreate it in Stripe before users can subscribe.
                                        </div>
                                    )}
                                    {Array.isArray(plan.additional_features) && plan.additional_features.length > 0 && (
                                        <ul style={{ margin: "10px 0 0 16px", padding: 0, fontSize: 12, color: "#475467" }}>
                                            {plan.additional_features.map((f, i) => (
                                                <li key={i}>{f}</li>
                                            ))}
                                        </ul>
                                    )}
                                </div>
                                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                                    {missingInStripe ? (
                                        <>
                                            <button
                                                type="button"
                                                className="pa-btn pa-btn-primary pa-btn-sm"
                                                style={{ flex: 1, whiteSpace: "nowrap" }}
                                                onClick={() => handleSyncPlanToStripe(plan.id)}
                                                disabled={syncingPlanId !== null}
                                            >
                                                {syncingPlanId === plan.id ? "Creating..." : "Create in Stripe"}
                                            </button>
                                            <button
                                                type="button"
                                                className="pa-icon-btn"
                                                style={{ width: 32, height: 30, flexShrink: 0 }}
                                                title="Edit Plan"
                                                aria-label="Edit Plan"
                                                onClick={() => openPlanModal(plan)}
                                            >
                                                <img src="/admin/edit.svg" alt="Edit Plan" width={15} height={15} />
                                            </button>
                                        </>
                                    ) : (
                                        <button
                                            type="button"
                                            className="pa-btn pa-btn-outline pa-btn-sm"
                                            style={{ flex: 1 }}
                                            onClick={() => openPlanModal(plan)}
                                        >
                                            Edit Plan
                                        </button>
                                    )}
                                </div>
                            </div>
                        );
                        })}
                    </div>
                )}
            </div>

            {editingPlan && (
                <div className="pa-modal-backdrop" onClick={() => !savingPlan && setEditingPlan(null)}>
                    <div className="pa-modal" onClick={(e) => e.stopPropagation()}>
                        <div className="pa-modal-head">
                            <div>
                                <h3 className="pa-card-title">{isNewPlan ? "Create Plan" : `Edit Plan · ${editingPlan.name}`}</h3>
                                <p className="pa-card-sub">Configure pricing, seat limit, and Stripe Price link.</p>
                            </div>
                            <button
                                type="button"
                                className="pa-btn pa-btn-outline pa-btn-sm"
                                onClick={() => setEditingPlan(null)}
                                disabled={savingPlan}
                            >
                                Close
                            </button>
                        </div>

                        <div className="pa-modal-body">
                            <div className="pa-field">
                                <label className="pa-field-label">Plan Name</label>
                                <input
                                    type="text"
                                    className="pa-input"
                                    value={editingPlan.name || ""}
                                    onChange={(e) => setEditingPlan({ ...editingPlan, name: e.target.value })}
                                />
                            </div>

                            <div className="pa-grid-2">
                                <div className="pa-field">
                                    <label className="pa-field-label">Price (USD)</label>
                                    <input
                                        type="number"
                                        step="0.01"
                                        className="pa-input"
                                        value={editingPlan.price ?? 0}
                                        onChange={(e) => setEditingPlan({ ...editingPlan, price: Number(e.target.value) })}
                                    />
                                </div>
                                <div className="pa-field">
                                    <label className="pa-field-label">Max Users</label>
                                    <input
                                        type="number"
                                        className="pa-input"
                                        value={editingPlan.max_users ?? 1}
                                        onChange={(e) => setEditingPlan({ ...editingPlan, max_users: Number(e.target.value) })}
                                    />
                                </div>
                            </div>

                            <div className="pa-grid-2">
                                <div className="pa-field">
                                    <label className="pa-field-label">Billing Interval</label>
                                    <select
                                        className="pa-select"
                                        value={editingPlan.billing_interval || "month"}
                                        onChange={(e) =>
                                            setEditingPlan({
                                                ...editingPlan,
                                                billing_interval: e.target.value === "year" ? "year" : "month",
                                            })
                                        }
                                    >
                                        <option value="month">Monthly</option>
                                        <option value="year">Yearly</option>
                                    </select>
                                </div>
                                <div className="pa-field">
                                    <label className="pa-field-label">Free Trial Period (days)</label>
                                    <input
                                        type="number"
                                        min={0}
                                        max={365}
                                        className="pa-input"
                                        value={editingPlan.trial_days ?? 0}
                                        onChange={(e) => setEditingPlan({ ...editingPlan, trial_days: Number(e.target.value) })}
                                    />
                                    <span className="pa-field-hint">0 = no trial (e.g. 7 or 14 days)</span>
                                </div>
                            </div>

                            <div className="pa-field">
                                <label className="pa-field-label">Stripe Price ID (optional override)</label>
                                <input
                                    type="text"
                                    className="pa-input"
                                    placeholder="price_..."
                                    value={editingPlan.stripe_price_id || ""}
                                    onChange={(e) => setEditingPlan({ ...editingPlan, stripe_price_id: e.target.value })}
                                />
                                {editingPlan.stripe_sync_status === "missing_in_stripe" && (
                                    <span className="pa-field-hint" style={{ color: "#B54708" }}>
                                        Previous Price ID does not exist in connected Stripe key — leave empty to auto-create on Save.
                                    </span>
                                )}
                            </div>

                            <div className="pa-field">
                                <label className="pa-field-label">Additional Features (one per line)</label>
                                <textarea
                                    className="pa-textarea"
                                    value={featuresText}
                                    onChange={(e) => setFeaturesText(e.target.value)}
                                    placeholder="Unlimited departments&#10;Priority support"
                                />
                            </div>

                            <label className="pa-switch-row" style={{ cursor: "pointer" }}>
                                <div>
                                    <div style={{ fontSize: 13, fontWeight: 600 }}>Sync Product & Price with Stripe</div>
                                    <div style={{ fontSize: 12, color: "#667085" }}>
                                        Creates a new Stripe Price if price changed and archives the old one.
                                    </div>
                                </div>
                                <input
                                    type="checkbox"
                                    checked={syncWithStripe}
                                    onChange={(e) => setSyncWithStripe(e.target.checked)}
                                />
                            </label>

                            {!isNewPlan && (
                                <label className="pa-switch-row" style={{ cursor: "pointer" }}>
                                    <div>
                                        <div style={{ fontSize: 13, fontWeight: 600 }}>Active (visible on signup)</div>
                                    </div>
                                    <input
                                        type="checkbox"
                                        checked={editingPlan.is_active !== false}
                                        onChange={(e) => setEditingPlan({ ...editingPlan, is_active: e.target.checked })}
                                    />
                                </label>
                            )}
                        </div>

                        <div className="pa-modal-foot">
                            <button
                                type="button"
                                className="pa-btn pa-btn-primary"
                                onClick={handleSavePlan}
                                disabled={savingPlan}
                            >
                                {savingPlan ? "Saving..." : "Save Plan"}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
