"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { isSafeNavigationHref } from "@/lib/platformHtml";

interface RemoteSessionRow {
    session_id: string;
    user_id: string;
    user_name: string;
    company_id: string;
    company_name: string;
    country: string;
    country_code: string;
    flag: string;
    uniqid: string;
    url: string;
    started_at: number;
    duration: number;
    mobile: number;
    platform: string;
    browser: string;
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

const countryNames = new Intl.DisplayNames("en", { type: "region" });

function formatLocation({ flag, country, country_code }: RemoteSessionRow): string {
    if (/^[A-Z]{2}$/.test(country_code)) {
        const regionalIndicator = 0x1f1e6 - "A".charCodeAt(0);
        flag ||= String.fromCodePoint(
            regionalIndicator + country_code.charCodeAt(0),
            regionalIndicator + country_code.charCodeAt(1)
        );
        country ||= countryNames.of(country_code) || country_code;
    }
    return [flag, country].filter(Boolean).join(" ") || "—";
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
    const [sampleRate, setSampleRate] = useState(100);
    const [flushSeconds, setFlushSeconds] = useState(10);
    const [retentionDays, setRetentionDays] = useState(14);
    const [savingSettings, setSavingSettings] = useState(false);
    const [runningCleanup, setRunningCleanup] = useState(false);
    const [cleanupInfo, setCleanupInfo] = useState<string | null>(null);

    const [sessions, setSessions] = useState<RemoteSessionRow[]>([]);
    const [total, setTotal] = useState(0);
    const [stats, setStats] = useState<WebvisorStats | null>(null);
    const [page, setPage] = useState(1);
    const [search, setSearch] = useState("");
    const [filterCid, setFilterCid] = useState("");
    const [filterUid, setFilterUid] = useState("");
    const [filterVid, setFilterVid] = useState("");
    const [loadingSessions, setLoadingSessions] = useState(false);
    const [deletingSession, setDeletingSession] = useState("");
    const [loadError, setLoadError] = useState<string | null>(null);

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
            setSampleRate(Math.max(1, Math.min(100, Number(d.sampleRate ?? 100))));
            setFlushSeconds(Math.max(5, Math.min(60, Math.round(Number(d.flushMs ?? 10000) / 1000))));
            setRetentionDays(Math.max(1, Math.min(365, Number(d.retentionDays ?? 14))));
        } catch {
            toast.error("Failed to load Webvisor config");
        }
    }, []);

    const loadSessions = useCallback(async (targetPage = 1) => {
        setLoadingSessions(true);
        setLoadError(null);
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
                setLoadError(data.error || "Failed to load Webvisor recordings");
                setSessions([]);
                return;
            }
            setSessions(data.sessions || []);
            setTotal(Number(data.total || 0));
            setStats(data.stats || null);
            setPage(targetPage);
        } catch {
            setLoadError("Network error loading Webvisor recordings");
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
                    sampleRate: Math.max(1, Math.min(100, Math.round(sampleRate || 100))),
                    flushMs: Math.max(5, Math.min(60, Math.round(flushSeconds || 10))) * 1000,
                    retentionDays: Math.max(1, Math.min(365, Math.round(retentionDays || 14))),
                }),
            });
            const payload = await res.json();
            if (!res.ok) {
                toast.error(payload.error || "Failed to save Webvisor settings");
                return;
            }
            if (payload.settings) {
                setEnabled(Boolean(payload.settings.enabled));
                setSampleRate(Number(payload.settings.sampleRate ?? 100));
                setFlushSeconds(Math.round(Number(payload.settings.flushMs ?? 10000) / 1000));
                setRetentionDays(Number(payload.settings.retentionDays ?? 14));
            }
            toast.success("Webvisor settings saved");
            loadSessions(1);
        } catch {
            toast.error("Error saving Webvisor settings");
        } finally {
            setSavingSettings(false);
        }
    };

    const handleRunCleanup = async () => {
        setRunningCleanup(true);
        setCleanupInfo(null);
        try {
            const res = await fetch("/api/admin/webvisor", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    action: "cleanup",
                    days: Math.max(1, Math.min(365, Math.round(retentionDays || 14))),
                }),
            });
            const payload = await res.json();
            if (!res.ok) {
                toast.error(payload.error || "Cleanup failed");
                setCleanupInfo(payload.error || "Cleanup failed");
                return;
            }
            const msg = `Cleanup complete: removed ${payload.deletedSessions ?? 0} expired sessions (${payload.storageMb ?? 0} MB used)`;
            setCleanupInfo(msg);
            toast.success(msg);
            await loadSessions(1);
        } catch {
            toast.error("Failed to run Webvisor cleanup");
        } finally {
            setRunningCleanup(false);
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

    const deleteSession = async (session: RemoteSessionRow) => {
        if (!window.confirm("Permanently delete this recording?")) return;
        setDeletingSession(session.session_id);
        try {
            const query = new URLSearchParams({ session_id: session.session_id });
            const res = await fetch(`/api/admin/webvisor?${query}`, { method: "DELETE" });
            const data = await res.json();
            if (!res.ok || data.ok !== true) {
                toast.error(data.error || "Could not delete recording");
                return;
            }
            toast.success("Recording deleted");
            await loadSessions(sessions.length === 1 && page > 1 ? page - 1 : page);
        } catch {
            toast.error("Could not delete recording");
        } finally {
            setDeletingSession("");
        }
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

            requestAnimationFrame(() => {
                if (!playerTargetRef.current || !window.rrwebPlayer) return;
                playerTargetRef.current.innerHTML = "";
                const width = Math.min(920, Math.max(320, window.innerWidth - 96));
                const height = Math.min(540, Math.max(260, Math.round(window.innerHeight * 0.56)));
                playerInstanceRef.current = new window.rrwebPlayer({
                    target: playerTargetRef.current,
                    props: {
                        events: unpacked,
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
                        Settings
                    </button>
                </div>

                <span className={`pa-badge ${enabled ? "is-success" : "is-neutral"}`}>
                    {enabled ? "Recording Active" : "Recording Disabled"}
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
                        </div>

                        <div className="pa-kpi-card">
                            <div className="pa-kpi-top">
                                <img src="/admin/kpi_companies.svg" alt="" width={34} height={34} />
                                <span className="pa-kpi-label">Companies Seen</span>
                            </div>
                            <div className="pa-kpi-value-row">
                                <span className="pa-kpi-value">{stats?.companiesCount ?? 0}</span>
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
                        </div>

                        <div className="pa-kpi-card">
                            <div className="pa-kpi-top">
                                <img src="/document.svg" alt="" width={34} height={34} />
                                <span className="pa-kpi-label">Storage Size</span>
                            </div>
                            <div className="pa-kpi-value-row">
                                <span className="pa-kpi-value">{stats?.storageMb ?? 0}</span>
                                <span className="pa-kpi-unit">MB</span>
                            </div>
                        </div>
                    </div>

                    {loadError && (
                        <div className="pa-banner is-warning">
                            <div>
                                <p className="pa-banner-title">Webvisor storage error</p>
                                <p className="pa-banner-desc">{loadError}</p>
                            </div>
                        </div>
                    )}

                    <div className="pa-card">
                        <div className="pa-card-head">
                            <div>
                                <h2 className="pa-card-title">Session Recordings</h2>
                                <p className="pa-card-sub">
                                    Total matching: {total}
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
                                        <th>Delete</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {sessions.length === 0 ? (
                                        <tr>
                                            <td colSpan={9} style={{ textAlign: "center", color: "#667085", padding: 28 }}>
                                                {loadingSessions ? "Loading sessions..." : "No recorded sessions found."}
                                            </td>
                                        </tr>
                                    ) : (
                                        sessions.map((s) => (
                                            <tr key={s.session_id}>
                                                <td>
                                                    <button
                                                        type="button"
                                                        className="pa-icon-btn"
                                                        title={!s.session_id.startsWith("masked-") ? "Recorded before privacy masking" : s.archive === 1 ? "Archived (batches deleted)" : "Play session"}
                                                        disabled={s.archive === 1 || !s.session_id.startsWith("masked-")}
                                                        style={{ opacity: s.archive === 1 || !s.session_id.startsWith("masked-") ? 0.4 : 1 }}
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
                                                            {s.user_name || (s.user_id || s.company_id ? "—" : "Guest visitor")}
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
                                                    {formatLocation(s)}
                                                </td>
                                                <td>
                                                    <button
                                                        type="button"
                                                        className="pa-icon-btn"
                                                        title="Delete recording"
                                                        aria-label="Delete recording"
                                                        disabled={Boolean(deletingSession)}
                                                        onClick={() => deleteSession(s)}
                                                    >
                                                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
                                                            <path d="M3 6h18M9 6V4h6v2m4 0-1 14H6L5 6m5 4v6m4-6v6" />
                                                        </svg>
                                                    </button>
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
                <div className="pa-card" style={{ display: "flex", flexDirection: "column", gap: 14, maxWidth: 640 }}>
                    <h2 className="pa-card-title">Webvisor Settings</h2>

                    <label className="pa-switch-row" style={{ cursor: "pointer" }}>
                        <div style={{ fontSize: 13, fontWeight: 600 }}>Enable Session Recording</div>
                        <input
                            type="checkbox"
                            checked={enabled}
                            onChange={(e) => setEnabled(e.target.checked)}
                        />
                    </label>

                    <div className="pa-field">
                        <label className="pa-field-label">Retention (days)</label>
                        <input
                            type="number"
                            min={1}
                            max={365}
                            className="pa-input"
                            value={retentionDays}
                            onChange={(e) => setRetentionDays(Number(e.target.value) || 14)}
                        />
                        <span className="pa-field-hint">
                            Recordings older than this are automatically purged from the database.
                        </span>
                    </div>

                    <div className="pa-grid-2">
                        <div className="pa-field">
                            <label className="pa-field-label">Sample Rate (%)</label>
                            <input
                                type="number"
                                min={1}
                                max={100}
                                className="pa-input"
                                value={sampleRate}
                                onChange={(e) => setSampleRate(Number(e.target.value) || 100)}
                            />
                            <span className="pa-field-hint">
                                Percentage of sessions recorded (1–100%).
                            </span>
                        </div>

                        <div className="pa-field">
                            <label className="pa-field-label">Flush Interval (seconds)</label>
                            <input
                                type="number"
                                min={5}
                                max={60}
                                className="pa-input"
                                value={flushSeconds}
                                onChange={(e) => setFlushSeconds(Number(e.target.value) || 10)}
                            />
                            <span className="pa-field-hint">
                                How often buffered events are sent (5–60s).
                            </span>
                        </div>
                    </div>

                    {cleanupInfo && (
                        <div className="pa-banner is-info">
                            <p className="pa-banner-desc" style={{ margin: 0, color: "#101828" }}>
                                {cleanupInfo}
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
                            {savingSettings ? "Saving..." : "Save"}
                        </button>
                        <button
                            type="button"
                            className="pa-btn pa-btn-outline"
                            onClick={handleRunCleanup}
                            disabled={runningCleanup}
                        >
                            {runningCleanup ? "Cleaning up..." : "Clean Up Expired"}
                        </button>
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
                                    Session Replay
                                </h3>
                                <p className="pa-card-sub">
                                    {playingSession.url} · {formatDuration(playingSession.duration)}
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
                                <p className="pa-field-hint">Loading compressed recording...</p>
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
