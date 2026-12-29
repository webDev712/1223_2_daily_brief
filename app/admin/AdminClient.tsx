"use client";

import { useCallback, useEffect, useState } from "react";
import OverviewSection, { OverviewPayload } from "./components/OverviewSection";
import StripeSection from "./components/StripeSection";
import NotificationsSection from "./components/NotificationsSection";
import LegalSection from "./components/LegalSection";
import InvitesSection from "./components/InvitesSection";
import WebvisorSection from "./components/WebvisorSection";
import AiSection from "./components/AiSection";

type AdminTab =
    | "overview"
    | "stripe"
    | "ai"
    | "webvisor"
    | "notifications"
    | "terms"
    | "invites";

const NAV_ITEMS: Array<{
    id: AdminTab;
    label: string;
    subtitle: string;
    iconDefault: string;
    iconActive: string;
}> = [
    {
        id: "overview",
        label: "Overview & Revenue",
        subtitle: "Platform revenue, MRR, monthly chart, companies & active subscriptions",
        iconDefault: "/dashboard_0.svg",
        iconActive: "/dashboard_1.svg",
    },
    {
        id: "stripe",
        label: "Stripe & Plans",
        subtitle: "Connect Restricted Key (rk_...), verify API scopes & manage subscription plans",
        iconDefault: "/admin/key_0.svg",
        iconActive: "/admin/key_1.svg",
    },
    {
        id: "ai",
        label: "AI Integrations",
        subtitle: "Manage AI provider keys & assign models for translation and future features",
        iconDefault: "/admin/key_0.svg",
        iconActive: "/admin/key_1.svg",
    },
    {
        id: "webvisor",
        label: "Webvisor",
        subtitle: "Session recordings & internal storage settings",
        iconDefault: "/admin/visor_0.svg",
        iconActive: "/admin/visor_1.svg",
    },
    {
        id: "notifications",
        label: "Alerts & Mailer",
        subtitle: "Admin notification triggers, company sender email & delivery log",
        iconDefault: "/admin/bell_0.svg",
        iconActive: "/admin/bell_1.svg",
    },
    {
        id: "terms",
        label: "Terms of Use",
        subtitle: "Edit and publish sections for /terms-of-use",
        iconDefault: "/brief_0.svg",
        iconActive: "/brief_1.svg",
    },
    {
        id: "invites",
        label: "Invites",
        subtitle: "Single & bulk company invitations with editable template",
        iconDefault: "/admin/mail_0.svg",
        iconActive: "/admin/mail_1.svg",
    },
];

export default function AdminClient({
    admin,
}: {
    admin: { email: string; name: string };
}) {
    const [activeTab, setActiveTab] = useState<AdminTab>("overview");
    const [collapsed, setCollapsed] = useState(false);
    const [mobileOpen, setMobileOpen] = useState(false);
    const [overview, setOverview] = useState<OverviewPayload | null>(null);
    const [loadingOverview, setLoadingOverview] = useState(true);

    const loadOverview = useCallback(async () => {
        setLoadingOverview(true);
        try {
            const res = await fetch("/api/admin/overview");
            if (res.ok) {
                setOverview(await res.json());
            }
        } catch (err) {
            console.error("Failed to fetch admin overview:", err);
        } finally {
            setLoadingOverview(false);
        }
    }, []);

    useEffect(() => {
        loadOverview();
    }, [loadOverview]);

    const currentMeta = NAV_ITEMS.find((n) => n.id === activeTab) || NAV_ITEMS[0];
    const initials = (admin.name || admin.email || "AD")
        .slice(0, 2)
        .toUpperCase();

    return (
        <div className="pa-shell">
            <aside className={`pa-sidebar ${collapsed ? "is-collapsed" : ""} ${mobileOpen ? "is-mobile-open" : ""}`}>
                <div className="pa-sidebar-brand">
                    <div className="pa-logo-mark">
                        <img src="/photo_sidebar.svg" alt="Daily Brief" width={20} height={20} />
                    </div>
                    {!collapsed && (
                        <div className="pa-brand-meta">
                            <span className="pa-brand-title">Daily Brief</span>
                            <span className="pa-brand-sub">Platform Console</span>
                        </div>
                    )}
                </div>

                <div style={{ width: "100%" }}>
                    {!collapsed && <div className="pa-nav-group-label">Global Admin</div>}
                    <nav className="pa-nav-list">
                        {NAV_ITEMS.map((item) => {
                            const isActive = activeTab === item.id;
                            return (
                                <button
                                    key={item.id}
                                    type="button"
                                    className={`pa-nav-btn ${isActive ? "is-active" : ""}`}
                                    title={collapsed ? item.label : undefined}
                                    onClick={() => {
                                        setActiveTab(item.id);
                                        setMobileOpen(false);
                                    }}
                                >
                                    <span className="pa-nav-icon">
                                        <img
                                            src={isActive ? item.iconActive : item.iconDefault}
                                            alt=""
                                            width={18}
                                            height={18}
                                        />
                                    </span>
                                    {!collapsed && <span>{item.label}</span>}
                                </button>
                            );
                        })}
                    </nav>
                </div>

                <div className="pa-sidebar-footer">
                    <button
                        type="button"
                        className="pa-collapse-btn"
                        onClick={() => setCollapsed((c) => !c)}
                    >
                        <img
                            src="/arrow_grey.svg"
                            alt=""
                            width={14}
                            height={14}
                            style={{ transform: collapsed ? "rotate(180deg)" : "none" }}
                        />
                        {!collapsed && <span>Collapse sidebar</span>}
                    </button>

                    <div className="pa-admin-badge-row" title={admin.email}>
                        <div className="pa-avatar">{initials}</div>
                        {!collapsed && (
                            <div style={{ minWidth: 0 }}>
                                <div className="pa-admin-email">{admin.email}</div>
                                <div className="pa-admin-role">Platform Owner</div>
                            </div>
                        )}
                    </div>
                </div>
            </aside>

            <div className="pa-main">
                <div className="pa-mobile-topbar">
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <div className="pa-logo-mark" style={{ width: 32, height: 32 }}>
                            <img src="/photo_sidebar.svg" alt="Daily Brief" width={16} height={16} />
                        </div>
                        <span style={{ fontSize: 14, fontWeight: 700 }}>Platform Admin</span>
                    </div>
                    <button
                        type="button"
                        style={{ background: "transparent", border: "none", padding: 0, cursor: "pointer", display: "inline-flex" }}
                        onClick={() => setMobileOpen((o) => !o)}
                        aria-label="Toggle navigation menu"
                    >
                        <img src="/burger.svg" alt="Menu" width={36} height={36} />
                    </button>
                </div>

                <div className="pa-content">
                    <header className="pa-header">
                        <div>
                            <div className="pa-header-title-row">
                                <h1 className="pa-h1">{currentMeta.label}</h1>
                                <span className="pa-role-pill">Platform Admin</span>
                            </div>
                            <p className="pa-subtitle">{currentMeta.subtitle}</p>
                        </div>

                        <div className="pa-header-actions">
                            <button
                                type="button"
                                className="pa-btn pa-btn-outline"
                                onClick={loadOverview}
                                disabled={loadingOverview}
                            >
                                {loadingOverview ? "Refreshing..." : "Refresh Data"}
                            </button>
                            <a href="/terms-of-use" target="_blank" rel="noreferrer" className="pa-btn pa-btn-soft">
                                Terms of Use
                            </a>
                            <a href="/landing" className="pa-btn pa-btn-outline">
                                Public Landing
                            </a>
                        </div>
                    </header>

                    {activeTab === "overview" && (
                        <OverviewSection
                            data={overview}
                            loading={loadingOverview}
                            onRefresh={loadOverview}
                            onGoStripe={() => setActiveTab("stripe")}
                        />
                    )}
                    {activeTab === "stripe" && (
                        <StripeSection onOverviewInvalidate={loadOverview} />
                    )}
                    {activeTab === "ai" && <AiSection />}
                    {activeTab === "webvisor" && <WebvisorSection />}
                    {activeTab === "notifications" && <NotificationsSection />}
                    {activeTab === "terms" && <LegalSection />}
                    {activeTab === "invites" && (
                        <InvitesSection onGoNotifications={() => setActiveTab("notifications")} />
                    )}
                </div>
            </div>
        </div>
    );
}
