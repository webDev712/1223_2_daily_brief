"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { isSafeNavigationHref } from "@/lib/platformHtml";

interface RemoteSessionRow {
    id: number;
    session_id: string;
    company_id: string;
    company_name: string;
    user_id: string;
    user_name: string;
    uniqid: string;
    url: string;
    started_at: number;
    duration: number;
    events_count: number;
    mobile: number;
    platform: string;
    browser: string;
    country: string;
    country_code: string;
    region: string;
    city: string;
    flag: string;
    archive: number;
    visits: number;
}

interface WebvisorStats {
    totalSessions: number;
    companiesCount: number;
    avgDuration: number;
    storageMb: number;
}

declare global {
    interface Window {
        rrweb?: any;
        rrwebPlayer?: any;
    }
}

function formatDuration(sec: number): string {
    const s = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    if (m === 0) return `${rem}s`;
    return `${m}m ${String(rem).padStart(2, "0")}s`;
}

function maskPrivateNodes(events: any[]): any[] {
    return events.map((event) => {
        if (event?.type === 2 && event?.data?.node) {
            const walk = (node: any) => {
                if (!node) return;
                const classAttr = String(node.attributes?.class || "");
                if (classAttr.includes("rr-private") || classAttr.includes("rr-mask")) {
                    const tag = String(node.tagName || "").toLowerCase();
                    if (tag === "input" || tag === "textarea") {
                        node.attributes.value = "";
                    } else if (tag === "span" || tag === "div" || tag === "p") {
                        node.childNodes = [{ type: 3, textContent: "•••" }];
                    }
                }
                if (Array.isArray(node.childNodes)) {
                    node.childNodes.forEach(walk);
                }
            };
            walk(event.data.node);
        }
        return event;
    });
}

function loadPlayerAssets(): Promise<void> {
    return new Promise((resolve, reject) => {
        if (!document.querySelector('link[data-db-rrcss="1"]')) {
            const link = document.createElement("link");
            link.rel = "stylesheet";
            link.href = "/css/rr.css";
            link.dataset.dbRrcss = "1";
            document.head.appendChild(link);
        }

        const loadScript = (src: string, attr: string) =>
            new Promise<void>((res, rej) => {
                const existing = document.querySelector(`script[${attr}="1"]`);
                if (existing) return res();
                const s = document.createElement("script");
                s.src = src;
                s.async = true;
                s.setAttribute(attr, "1");
                s.onload = () => res();
                s.onerror = () => rej(new Error(`Failed to load ${src}`));
                document.head.appendChild(s);
            });

        Promise.all([
            window.rrweb ? Promise.resolve() : loadScript("/libs/rrweb.min.js", "data-db-rrweb"),
            window.rrwebPlayer ? Promise.resolve() : loadScript("/libs/rr_player.js", "data-db-rrplayer"),
        ])
            .then(() => resolve())
            .catch(reject);
    });
}

export default function WebvisorSection() {
    const [subTab, setSubTab] = useState<"sessions" | "setup">("sessions");

    const [enabled, setEnabled] = useState(false);
    const [collectorUrl, setCollectorUrl] = useState("");
    const [adminSecret, setAdminSecret] = useState("");
    const [maskedAdminSecret, setMaskedAdminSecret] = useState("");
    const [sampleRate, setSampleRate] = useState(100);
    const [flushMs, setFlushMs] = useState(10000);
    const [retentionDays, setRetentionDays] = useState(14);
    const [savingSettings, setSavingSettings] = useState(false);
    const [testingRemote, setTestingRemote] = useState(false);
    const [cleaningUp, setCleaningUp] = useState(false);
    const [pingInfo, setPingInfo] = useState<string | null>(null);

    const [sessions, setSessions] = useState<RemoteSessionRow[]>([]);
    const [total, setTotal] = useState(0);
    const [stats, setStats] = useState<WebvisorStats | null>(null);
    const [page, setPage] = useState(1);
    const [search, setSearch] = useState("");
    const [filterCid, setFilterCid] = useState("");
    const [filterUid, setFilterUid] = useState("");
    const [filterVid, setFilterVid] = useState("");
    const [loadingSessions, setLoadingSessions] = useState(false);
    const [remoteError, setRemoteError] = useState<string | null>(null);

    const [playingSession, setPlayingSession] = useState<RemoteSessionRow | null>(null);
    const [loadingPlayer, setLoadingPlayer] = useState(false);
    const [playerError, setPlayerError] = useState<string | null>(null);
    const playerTargetRef = useRef<HTMLDivElement | null>(null);
    const playerInstanceRef = useRef<any>(null);

    const loadSettings = useCallback(async () => {
        try {
            const res = await fetch("/api/admin/webvisor?mode=settings");
            if (!res.ok) return;
            const d = await res.json();
            setEnabled(Boolean(d.enabled));
            setCollectorUrl(d.collectorUrl || "");
            setMaskedAdminSecret(d.maskedAdminSecret || "");
            setSampleRate(Number(d.sampleRate ?? 100));
            setFlushMs(Number(d.flushMs ?? 10000));
            setRetentionDays(Number(d.retentionDays ?? 14));
        } catch {
            toast.error("Failed to load Webvisor config");
        }
    }, []);

    const loadSessions = useCallback(async (targetPage = 1) => {
        setLoadingSessions(true);
        setRemoteError(null);
        try {
            const qs = new URLSearchParams({
                mode: "list",
                page: String(targetPage),
                inpage: "20",
            });
            if (search.trim()) qs.set("search", search.trim());
            if (filterCid) qs.set("cid", filterCid);
            if (filterUid) qs.set("uid", filterUid);
            if (filterVid) qs.set("vid", filterVid);

            const res = await fetch(`/api/admin/webvisor?${qs.toString()}`);
            const data = await res.json();
            if (!res.ok) {
                setRemoteError(data.error || "Remote Webvisor collector is not connected");
                setSessions([]);
                return;
            }
            setSessions(data.sessions || []);
            setTotal(Number(data.total || 0));
            setStats(data.stats || null);
            setPage(targetPage);
        } catch {
            setRemoteError("Network error contacting Webvisor proxy");
        } finally {
            setLoadingSessions(false);
        }
    }, [search, filterCid, filterUid, filterVid]);

    useEffect(() => {
        loadSettings().then(() => {
            loadSessions(1);
        });
    }, [loadSettings, loadSessions]);

    const handleSaveSettings = async () => {
        setSavingSettings(true);
        try {
            const res = await fetch("/api/admin/webvisor", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    enabled,
                    collectorUrl,
                    adminSecret: adminSecret.trim() || undefined,
                    sampleRate,
                    flushMs,
                    retentionDays,
                }),
            });
            const payload = await res.json();
            if (!res.ok) {
                toast.error(payload.error || "Failed to save Webvisor settings");
                return;
            }
            setAdminSecret("");
            if (payload.settings?.maskedAdminSecret) {
                setMaskedAdminSecret(payload.settings.maskedAdminSecret);
            }
            toast.success("Webvisor settings saved");
            loadSessions(1);
        } catch {
            toast.error("Error saving Webvisor settings");
        } finally {
            setSavingSettings(false);
        }
    };

    const handleTestRemote = async () => {
        setTestingRemote(true);
        setPingInfo(null);
        try {
            const res = await fetch("/api/admin/webvisor", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    action: "ping",
                    collectorUrl: collectorUrl.trim() || undefined,
                    adminSecret: adminSecret.trim() || undefined,
                }),
            });
            const payload = await res.json();
            if (!res.ok) {
                toast.error(payload.error || "Connection test failed");
                setPingInfo(payload.error || "Connection failed");
                return;
            }
            const msg = `Connected to ${payload.database}: ${payload.totalSessions} sessions (${payload.storageMb} MB)`;
            setPingInfo(msg);
            toast.success(msg);
        } catch {
            toast.error("Failed to reach remote Webvisor endpoint");
        } finally {
            setTestingRemote(false);
        }
    };

    const handleGenerateSecret = () => {
        const bytes = new Uint8Array(20);
        crypto.getRandomValues(bytes);
        const token = "wv_" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
        setAdminSecret(token);
        navigator.clipboard?.writeText(`'admin_api_secret' => '${token}',`).catch(() => {});
        toast.success("Secret generated and PHP config line copied");
    };

    const handleCleanup = async () => {
        setCleaningUp(true);
        try {
            const res = await fetch("/api/admin/webvisor", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "cleanup", days: retentionDays }),
            });
            const payload = await res.json();
            if (!res.ok) {
                toast.error(payload.error || "Cleanup failed");
                return;
            }
            toast.success(`Purged ${payload.deletedBatches || 0} expired batches`);
            loadSessions(page);
        } catch {
            toast.error("Error running remote cleanup");
        } finally {
            setCleaningUp(false);
        }
    };

    const closePlayer = () => {
        if (playerInstanceRef.current) {
            try {
                playerInstanceRef.current.destroy?.();
            } catch {}
            playerInstanceRef.current = null;
        }
        setPlayingSession(null);
        setPlayerError(null);
    };

    const openPlayer = async (session: RemoteSessionRow) => {
        if (session.archive === 1) {
            toast.warning("This session recording was archived past retention");
            return;
        }
        setPlayingSession(session);
        setLoadingPlayer(true);
        setPlayerError(null);

        try {
            await loadPlayerAssets();
            const res = await fetch(
                `/api/admin/webvisor?mode=events&session_id=${encodeURIComponent(session.session_id)}`
            );
            const data = await res.json();
            if (!res.ok) {
                setPlayerError(data.error || "Failed to load session recording");
                return;
            }
            const rawEvents = Array.isArray(data.events) ? data.events : [];
            if (!rawEvents.length) {
                setPlayerError("No replayable DOM events recorded for this session.");
                return;
            }

            const unpacked =
                typeof window.rrweb?.unpack === "function"
                    ? rawEvents.map((ev: any) =>
                          typeof ev === "string" ? window.rrweb.unpack(ev) : ev
                      )
                    : rawEvents;

            const safeEvents = maskPrivateNodes(unpacked);

            requestAnimationFrame(() => {
                if (!playerTargetRef.current || !window.rrwebPlayer) return;
                playerTargetRef.current.innerHTML = "";
                const width = Math.min(920, Math.max(320, window.innerWidth - 96));
                const height = Math.min(540, Math.max(260, Math.round(window.innerHeight * 0.56)));
                playerInstanceRef.current = new window.rrwebPlayer({
                    target: playerTargetRef.current,
                    props: {
                        events: safeEvents,
                        autoPlay: true,
                        speedOption: [1, 2, 4],
                        skipInactive: true,
                        width,
                        height,
                    },
                });
                const replayFrame = playerTargetRef.current.querySelector("iframe");
                if (replayFrame) {
                    replayFrame.setAttribute("sandbox", "allow-same-origin");
                }
            });
        } catch (err: unknown) {
            setPlayerError(err instanceof Error ? err.message : "Failed to initialize replay player");
        } finally {
            setLoadingPlayer(false);
        }
    };

    const totalPages = Math.max(1, Math.ceil(total / 20));

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
                <div className="pa-segmented">
                    <button
                        type="button"
                        className={`pa-seg-btn ${subTab === "sessions" ? "is-active" : ""}`}
                        onClick={() => setSubTab("sessions")}
                    >
                        Recorded Sessions
                    </button>
                    <button
                        type="button"
                        className={`pa-seg-btn ${subTab === "setup" ? "is-active" : ""}`}
                        onClick={() => setSubTab("setup")}
                    >
                        Remote DB & Collector Setup
                    </button>
                </div>

                <span className={`pa-badge ${enabled ? "is-success" : "is-neutral"}`}>
                    {enabled ? `Recording Active (${sampleRate}%)` : "Recording Disabled"}
                </span>
            </div>

            {subTab === "sessions" ? (
                <>
                    <div className="pa-kpi-grid">
                        <div className="pa-kpi-card">
                            <div className="pa-kpi-top">
                                <img src="/admin/kpi_mrr.svg" alt="" width={34} height={34} />
                                <span className="pa-kpi-label">Recorded Sessions</span>
                            </div>
                            <div className="pa-kpi-value-row">
                                <span className="pa-kpi-value">{stats?.totalSessions ?? 0}</span>
                            </div>
                            <div className="pa-kpi-foot">
                                <span>Remote MySQL storage</span>
                            </div>
                        </div>

                        <div className="pa-kpi-card">
                            <div className="pa-kpi-top">
                                <img src="/admin/kpi_companies.svg" alt="" width={34} height={34} />
                                <span className="pa-kpi-label">Companies Seen</span>
                            </div>
                            <div className="pa-kpi-value-row">
                                <span className="pa-kpi-value">{stats?.companiesCount ?? 0}</span>
                            </div>
                            <div className="pa-kpi-foot">
                                <span>Active workspaces + public visits</span>
                            </div>
                        </div>

                        <div className="pa-kpi-card">
                            <div className="pa-kpi-top">
                                <img src="/clock.svg" alt="" width={34} height={34} />
                                <span className="pa-kpi-label">Avg Session Duration</span>
                            </div>
                            <div className="pa-kpi-value-row">
                                <span className="pa-kpi-value">{formatDuration(stats?.avgDuration ?? 0)}</span>
                            </div>
                            <div className="pa-kpi-foot">
                                <span>Sampling: 80ms mouse / 10s batch</span>
                            </div>
                        </div>

                        <div className="pa-kpi-card">
                            <div className="pa-kpi-top">
                                <img src="/document.svg" alt="" width={34} height={34} />
                                <span className="pa-kpi-label">Remote DB Size</span>
                            </div>
                            <div className="pa-kpi-value-row">
                                <span className="pa-kpi-value">{stats?.storageMb ?? 0}</span>
                                <span className="pa-kpi-unit">MB</span>
                            </div>
                            <div className="pa-kpi-foot">
                                <span>Gzipped + rrweb packed</span>
                            </div>
                        </div>
                    </div>

                    {remoteError && (
                        <div className="pa-banner is-warning">
                            <div>
                                <p className="pa-banner-title">Remote InvenAsset collector not connected</p>
                                <p className="pa-banner-desc">{remoteError}</p>
                            </div>
                            <button
                                type="button"
                                className="pa-btn pa-btn-primary pa-btn-sm"
                                onClick={() => setSubTab("setup")}
                            >
                                Configure Remote DB
                            </button>
                        </div>
                    )}

                    <div className="pa-card">
                        <div className="pa-card-head">
                            <div>
                                <h2 className="pa-card-title">Session Recordings</h2>
                                <p className="pa-card-sub">
                                    Total matching: {total} · Zero Vercel DB writes
                                </p>
                            </div>
                            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                                {(filterCid || filterUid || filterVid) && (
                                    <button
                                        type="button"
                                        className="pa-btn pa-btn-soft pa-btn-sm"
                                        onClick={() => {
                                            setFilterCid("");
                                            setFilterUid("");
                                            setFilterVid("");
                                        }}
                                    >
                                        Clear filter
                                    </button>
                                )}
                                <input
                                    type="text"
                                    className="pa-input"
                                    style={{ width: 220, height: 34 }}
                                    placeholder="Search user, company, URL..."
                                    value={search}
                                    onChange={(e) => setSearch(e.target.value)}
                                />
                                <button
                                    type="button"
                                    className="pa-btn pa-btn-outline pa-btn-sm"
                                    onClick={() => loadSessions(page)}
                                    disabled={loadingSessions}
                                >
                                    {loadingSessions ? "Loading..." : "Refresh"}
                                </button>
                            </div>
                        </div>

                        <div className="pa-table-wrap">
                            <table className="pa-table">
                                <thead>
                                    <tr>
                                        <th>Play</th>
                                        <th>User / Company</th>
                                        <th>Page</th>
                                        <th>Device</th>
                                        <th>Started</th>
                                        <th>Duration</th>
                                        <th>Visits</th>
                                        <th>Location</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {sessions.length === 0 ? (
                                        <tr>
                                            <td colSpan={8} style={{ textAlign: "center", color: "#667085", padding: 28 }}>
                                                {loadingSessions ? "Loading remote sessions..." : "No recorded sessions found."}
                                            </td>
                                        </tr>
                                    ) : (
                                        sessions.map((s) => (
                                            <tr key={s.session_id}>
                                                <td>
                                                    <button
                                                        type="button"
                                                        className="pa-icon-btn"
                                                        title={s.archive === 1 ? "Archived (batches deleted)" : "Play session"}
                                                        style={{ opacity: s.archive === 1 ? 0.4 : 1 }}
                                                        onClick={() => openPlayer(s)}
                                                    >
                                                        <img src="/admin/play.svg" alt="Play" width={15} height={15} />
                                                    </button>
                                                </td>
                                                <td>
                                                    <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                                                        <button
                                                            type="button"
                                                            style={{
                                                                background: "none",
                                                                border: "none",
                                                                padding: 0,
                                                                textAlign: "left",
                                                                fontWeight: 600,
                                                                color: "#101828",
                                                                cursor: s.user_id ? "pointer" : "default",
                                                            }}
                                                            onClick={() => s.user_id && setFilterUid(s.user_id)}
                                                        >
                                                            {s.user_name || "Guest visitor"}
                                                        </button>
                                                        {s.company_id && (
                                                            <button
                                                                type="button"
                                                                style={{
                                                                    background: "none",
                                                                    border: "none",
                                                                    padding: 0,
                                                                    textAlign: "left",
                                                                    fontSize: 12,
                                                                    color: "#4361EE",
                                                                    cursor: "pointer",
                                                                }}
                                                                onClick={() => setFilterCid(s.company_id)}
                                                            >
                                                                {s.company_name || s.company_id}
                                                            </button>
                                                        )}
                                                    </div>
                                                </td>
                                                <td style={{ fontSize: 12, maxWidth: 220, wordBreak: "break-all" }}>
                                                    {isSafeNavigationHref(s.url) ? (
                                                        <a href={s.url} target="_blank" rel="noopener noreferrer" style={{ color: "#4361EE", textDecoration: "none" }}>
                                                            {s.url.replace(/^https?:\/\/[^/]+/, "") || "/"}
                                                        </a>
                                                    ) : (
                                                        <span style={{ color: "#667085" }}>—</span>
                                                    )}
                                                </td>
                                                <td style={{ fontSize: 12, whiteSpace: "nowrap" }}>
                                                    {s.platform || "—"} · {s.browser || "—"}
                                                    {s.mobile ? " (Mobile)" : ""}
                                                </td>
                                                <td style={{ fontSize: 12, whiteSpace: "nowrap", color: "#667085" }}>
                                                    {new Date(s.started_at * 1000).toLocaleString()}
                                                </td>
                                                <td style={{ fontWeight: 600, whiteSpace: "nowrap" }}>
                                                    {formatDuration(s.duration)}
                                                </td>
                                                <td>
                                                    <button
                                                        type="button"
                                                        className="pa-badge is-neutral"
                                                        style={{ border: "none", cursor: "pointer" }}
                                                        onClick={() => s.uniqid && setFilterVid(s.uniqid)}
                                                    >
                                                        {s.visits || 1}
                                                    </button>
                                                </td>
                                                <td style={{ fontSize: 12, color: "#667085" }}>
                                                    {[s.flag, s.country, s.city].filter(Boolean).join(" ") || "—"}
                                                </td>
                                            </tr>
                                        ))
                                    )}
                                </tbody>
                            </table>
                        </div>

                        {total > 20 && (
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingTop: 14 }}>
                                <span className="pa-field-hint">
                                    Page {page} of {totalPages}
                                </span>
                                <div style={{ display: "flex", gap: 8 }}>
                                    <button
                                        type="button"
                                        className="pa-btn pa-btn-outline pa-btn-sm"
                                        disabled={page <= 1}
                                        onClick={() => loadSessions(page - 1)}
                                    >
                                        Previous
                                    </button>
                                    <button
                                        type="button"
                                        className="pa-btn pa-btn-outline pa-btn-sm"
                                        disabled={page >= totalPages}
                                        onClick={() => loadSessions(page + 1)}
                                    >
                                        Next
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                </>
            ) : (
                <div className="pa-split-60-40">
                    <div className="pa-card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                        <div>
                            <h2 className="pa-card-title">Remote InvenAsset Webvisor Settings</h2>
                            <p className="pa-card-sub">
                                Browser batches go directly to your InvenAsset PHP receiver and isolated MySQL database.
                            </p>
                        </div>

                        <label className="pa-switch-row" style={{ cursor: "pointer" }}>
                            <div>
                                <div style={{ fontSize: 13, fontWeight: 600 }}>Enable Session Recording</div>
                                <div style={{ fontSize: 12, color: "#667085" }}>
                                    Records public & company pages automatically (never records /admin)
                                </div>
                            </div>
                            <input
                                type="checkbox"
                                checked={enabled}
                                onChange={(e) => setEnabled(e.target.checked)}
                            />
                        </label>

                        <div className="pa-field">
                            <label className="pa-field-label">Remote Collector URL (on InvenAsset server)</label>
                            <input
                                type="url"
                                className="pa-input"
                                placeholder="https://invenasset.com/api/db_webvisor.php"
                                value={collectorUrl}
                                onChange={(e) => setCollectorUrl(e.target.value)}
                            />
                        </div>

                        <div className="pa-field">
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                                <label className="pa-field-label" style={{ margin: 0 }}>
                                    Webvisor Secret Key (only 1 key needed)
                                </label>
                                <button
                                    type="button"
                                    className="pa-btn pa-btn-outline pa-btn-sm"
                                    onClick={handleGenerateSecret}
                                >
                                    Generate & Copy PHP Line
                                </button>
                            </div>
                            <input
                                type="password"
                                className="pa-input"
                                placeholder={maskedAdminSecret || "wv_..."}
                                value={adminSecret}
                                onChange={(e) => setAdminSecret(e.target.value)}
                                autoComplete="new-password"
                            />
                            <span className="pa-field-hint">
                                {adminSecret.trim()
                                    ? `Paste into db_webvisor.php: 'admin_api_secret' => '${adminSecret.trim()}',`
                                    : maskedAdminSecret
                                    ? `Saved key: ${maskedAdminSecret}`
                                    : "Click Generate, paste that line into db_webvisor.php, then click Save"}
                            </span>
                        </div>

                        <div className="pa-grid-3">
                            <div className="pa-field">
                                <label className="pa-field-label">Sample Rate (%)</label>
                                <input
                                    type="number"
                                    min={1}
                                    max={100}
                                    className="pa-input"
                                    value={sampleRate}
                                    onChange={(e) => setSampleRate(Number(e.target.value))}
                                />
                            </div>
                            <div className="pa-field">
                                <label className="pa-field-label">Batch Interval (ms)</label>
                                <input
                                    type="number"
                                    min={5000}
                                    max={60000}
                                    step={1000}
                                    className="pa-input"
                                    value={flushMs}
                                    onChange={(e) => setFlushMs(Number(e.target.value))}
                                />
                            </div>
                            <div className="pa-field">
                                <label className="pa-field-label">Retention (days)</label>
                                <input
                                    type="number"
                                    min={1}
                                    max={365}
                                    className="pa-input"
                                    value={retentionDays}
                                    onChange={(e) => setRetentionDays(Number(e.target.value))}
                                />
                            </div>
                        </div>

                        {pingInfo && (
                            <div className="pa-banner is-info">
                                <p className="pa-banner-desc" style={{ margin: 0, color: "#101828" }}>
                                    {pingInfo}
                                </p>
                            </div>
                        )}

                        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                            <button
                                type="button"
                                className="pa-btn pa-btn-primary"
                                onClick={handleSaveSettings}
                                disabled={savingSettings}
                            >
                                {savingSettings ? "Saving..." : "Save Webvisor Settings"}
                            </button>
                            <button
                                type="button"
                                className="pa-btn pa-btn-outline"
                                onClick={handleTestRemote}
                                disabled={testingRemote}
                            >
                                {testingRemote ? "Testing..." : "Test Remote Connection"}
                            </button>
                            <button
                                type="button"
                                className="pa-btn pa-btn-danger-soft"
                                onClick={handleCleanup}
                                disabled={cleaningUp}
                            >
                                {cleaningUp ? "Cleaning..." : "Purge Expired Batches"}
                            </button>
                        </div>
                    </div>

                    <div className="pa-card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                        <h2 className="pa-card-title">InvenAsset Receiver Files</h2>
                        <p className="pa-card-sub">
                            Upload these 2 files from your repository onto your InvenAsset server:
                        </p>
                        <div className="pa-scope-item">
                            <div>
                                <div style={{ fontSize: 13, fontWeight: 600 }}>sys/remote_webvisor/schema.sql</div>
                                <div style={{ fontSize: 11, color: "#667085" }}>Creates tables inside your c0dailybrief_rr DB</div>
                            </div>
                            <span className="pa-badge is-brand">MySQL</span>
                        </div>
                        <div className="pa-scope-item">
                            <div>
                                <div style={{ fontSize: 13, fontWeight: 600 }}>sys/remote_webvisor/db_webvisor.php</div>
                                <div style={{ fontSize: 11, color: "#667085" }}>Gzip ingest + CORS + admin read API + retention</div>
                            </div>
                            <span className="pa-badge is-success">PHP</span>
                        </div>
                        <div className="pa-banner is-info">
                            <div>
                                <p className="pa-banner-title">Why load stays minimal</p>
                                <p className="pa-banner-desc">
                                    Uses rrweb.pack compression, 80ms mouse sampling, slimDOM snapshot pruning, 10s batch flush with sendBeacon, and gzip LONGBLOB storage on InvenAsset — keeping Vercel and Neon PostgreSQL untouched.
                                </p>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {playingSession && (
                <div className="pa-modal-backdrop" onClick={closePlayer}>
                    <div
                        className="pa-modal"
                        style={{ maxWidth: 980 }}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="pa-modal-head">
                            <div>
                                <h3 className="pa-card-title">
                                    Session Replay · {playingSession.user_name || "Guest"}
                                </h3>
                                <p className="pa-card-sub">
                                    {playingSession.company_name || "Public"} · {playingSession.url} · {formatDuration(playingSession.duration)}
                                </p>
                            </div>
                            <button
                                type="button"
                                className="pa-btn pa-btn-outline pa-btn-sm"
                                onClick={closePlayer}
                            >
                                Close
                            </button>
                        </div>

                        <div className="pa-modal-body" style={{ alignItems: "center" }}>
                            {loadingPlayer && (
                                <p className="pa-field-hint">Loading compressed recording from remote DB...</p>
                            )}
                            {playerError && (
                                <div className="pa-banner is-warning" style={{ width: "100%" }}>
                                    <p className="pa-banner-desc" style={{ color: "#B42318", margin: 0 }}>
                                        {playerError}
                                    </p>
                                </div>
                            )}
                            <div ref={playerTargetRef} style={{ width: "100%", display: "flex", justifyContent: "center" }} />
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
