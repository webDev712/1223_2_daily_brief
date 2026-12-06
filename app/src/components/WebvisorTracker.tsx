"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";

interface WebvisorConfig {
    enabled: boolean;
    collectorUrl: string;
    sampleRate: number;
    flushMs: number;
}

declare global {
    interface Window {
        rrweb?: any;
        __DB_VISOR_ACTIVE__?: boolean;
        __DB_VISOR_CTX__?: {
            userId?: string;
            userName?: string;
            companyId?: string;
            companyName?: string;
        };
    }
}

function detectOS(): string {
    const ua = navigator.userAgent;
    if (/Android/.test(ua)) return "Android";
    if (/iPhone|iPad|iPod/.test(ua)) return "iOS";
    if (/Linux/.test(ua)) return "Linux";
    if (/Windows NT/.test(ua)) return "Windows";
    if (/Mac OS X/.test(ua)) return "macOS";
    return "Unknown";
}

function detectBrowser(): string {
    const ua = navigator.userAgent;
    if (/Edg\//.test(ua)) return "Edge";
    if (/OPR\//.test(ua)) return "Opera";
    if (/Chrome\//.test(ua)) return "Chrome";
    if (/Safari\//.test(ua) && !/Chrome\//.test(ua)) return "Safari";
    if (/Firefox\//.test(ua)) return "Firefox";
    return "Unknown";
}

function getOrCreateStorageId(storage: Storage, key: string): string {
    let val = storage.getItem(key);
    if (!val) {
        val =
            typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
                ? crypto.randomUUID()
                : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
        storage.setItem(key, val);
    }
    return val;
}

function loadRRWebScript(): Promise<any> {
    return new Promise((resolve, reject) => {
        if (window.rrweb) return resolve(window.rrweb);
        const existing = document.querySelector('script[data-db-rrweb="1"]');
        if (existing) {
            existing.addEventListener("load", () => resolve(window.rrweb));
            existing.addEventListener("error", () => reject(new Error("Failed to load rrweb")));
            return;
        }
        const script = document.createElement("script");
        script.src = "/libs/rrweb.min.js";
        script.async = true;
        script.dataset.dbRrweb = "1";
        script.onload = () => resolve(window.rrweb);
        script.onerror = () => reject(new Error("Failed to load rrweb"));
        document.head.appendChild(script);
    });
}

export default function WebvisorTracker() {
    const pathname = usePathname();
    const pathRef = useRef(pathname || "/");
    pathRef.current = pathname || "/";

    const isAdminRoute = Boolean(pathname && pathname.startsWith("/admin"));

    useEffect(() => {
        if (isAdminRoute) {
            window.__DB_VISOR_ACTIVE__ = false;
            return;
        }
        if (window.__DB_VISOR_ACTIVE__) return;

        let cancelled = false;
        let stopRecord: (() => void) | undefined;
        let timerId: ReturnType<typeof setInterval> | null = null;
        let flushFn: ((useBeacon?: boolean) => void) | null = null;
        let onVisChange: (() => void) | null = null;
        let onPageHide: (() => void) | null = null;

        const boot = async () => {
            try {
                let cfg: WebvisorConfig | null = null;
                const cachedRaw = sessionStorage.getItem("db_wv_cfg");
                if (cachedRaw) {
                    const parsed = JSON.parse(cachedRaw);
                    if (parsed && typeof parsed.ts === "number" && Date.now() - parsed.ts < 60000) {
                        cfg = parsed.data as WebvisorConfig;
                    }
                }
                if (!cfg) {
                    const res = await fetch("/api/webvisor/config");
                    if (!res.ok) return;
                    cfg = (await res.json()) as WebvisorConfig;
                    sessionStorage.setItem("db_wv_cfg", JSON.stringify({ ts: Date.now(), data: cfg }));
                }
                if (cancelled || !cfg?.enabled || !cfg.collectorUrl) return;

                let sampled = sessionStorage.getItem("db_wv_sampled");
                if (!sampled) {
                    sampled = Math.random() * 100 <= cfg.sampleRate ? "1" : "0";
                    sessionStorage.setItem("db_wv_sampled", sampled);
                }
                if (sampled !== "1") return;

                const rrweb = await loadRRWebScript();
                if (cancelled || !rrweb?.record) return;

                window.__DB_VISOR_ACTIVE__ = true;

                const sessionId = getOrCreateStorageId(sessionStorage, "db_wv_sid");
                const uniqid = getOrCreateStorageId(localStorage, "db_wv_vid");
                const device = {
                    platform: detectOS(),
                    mobile: /Mobi|Android/i.test(navigator.userAgent),
                    browser: detectBrowser(),
                };

                let queue: unknown[] = [];

                const flush = (useBeacon = false) => {
                    if (!queue.length) return;
                    const batch = queue.splice(0, 250);
                    const ctx = window.__DB_VISOR_CTX__ || {};
                    const payload = JSON.stringify({
                        action: "collect",
                        sessionId,
                        uniqid,
                        url: `${location.origin}${pathRef.current}`,
                        companyId: ctx.companyId || "",
                        companyName: ctx.companyName || "",
                        userId: ctx.userId || "",
                        userName: ctx.userName || "",
                        device,
                        events: batch,
                    });

                    if (useBeacon && typeof navigator.sendBeacon === "function" && payload.length < 60000) {
                        const ok = navigator.sendBeacon(
                            cfg!.collectorUrl,
                            new Blob([payload], { type: "text/plain;charset=UTF-8" })
                        );
                        if (ok) {
                            if (queue.length) flush(useBeacon);
                            return;
                        }
                    }

                    fetch(cfg!.collectorUrl, {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                        },
                        body: payload,
                        keepalive: payload.length < 60000,
                    }).catch(() => {});
                    if (queue.length) flush(useBeacon);
                };

                flushFn = flush;

                stopRecord = rrweb.record({
                    maskAllInputs: false,
                    maskInputOptions: { password: true, tel: true },
                    maskInputFn(text: string, element?: HTMLElement) {
                        const trimmed = text.trim();
                        const attr =
                            ((element?.getAttribute("name") || "") +
                                " " +
                                (element?.getAttribute("id") || "")).toLowerCase();
                        if (
                            /(secret|token|api.?key|password|whsec|rk_|sk_)/.test(attr) ||
                            /^(rk_|sk_|whsec_|re_|eyJ)[A-Za-z0-9._-]+/.test(trimmed)
                        ) {
                            return "*".repeat(Math.min(16, Math.max(6, trimmed.length)));
                        }
                        return text;
                    },
                    blockClass: "rr-private",
                    maskTextClass: "rr-mask",
                    packFn: rrweb.pack,
                    sampling: {
                        mousemove: 80,
                        mouseInteraction: true,
                        scroll: 200,
                        media: 800,
                        input: "last",
                    },
                    slimDOMOptions: {
                        script: true,
                        comment: true,
                        headFavicon: true,
                        headWhitespace: true,
                        headMetaDescKeywords: true,
                        headMetaSocial: true,
                        headMetaRobots: true,
                        headMetaHttpEquiv: true,
                        headMetaAuthorship: true,
                        headMetaVerification: true,
                    },
                    emit(event: unknown) {
                        queue.push(event);
                        if (queue.length >= 50) {
                            flush(false);
                        }
                    },
                });

                timerId = setInterval(() => {
                    if (!document.hidden && queue.length) {
                        flush(false);
                    }
                }, cfg.flushMs || 10000);

                onVisChange = () => {
                    if (document.hidden) flush(true);
                };
                onPageHide = () => flush(true);

                document.addEventListener("visibilitychange", onVisChange);
                window.addEventListener("pagehide", onPageHide);
            } catch {}
        };

        const timer = setTimeout(boot, 600);

        return () => {
            cancelled = true;
            window.__DB_VISOR_ACTIVE__ = false;
            clearTimeout(timer);
            if (timerId) clearInterval(timerId);
            if (onVisChange) document.removeEventListener("visibilitychange", onVisChange);
            if (onPageHide) window.removeEventListener("pagehide", onPageHide);
            if (flushFn) flushFn(true);
            if (stopRecord) stopRecord();
        };
    }, [isAdminRoute]);

    return null;
}
