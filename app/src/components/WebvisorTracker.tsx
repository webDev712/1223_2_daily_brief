"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";

interface WebvisorConfig {
    enabled: boolean;
    collectorUrl: string;
    sampleRate: number;
    flushMs: number;
    countryCode?: string | null;
    visitor?: {
        userId: string;
        userName: string;
        companyId: string;
        companyName: string;
    };
}

declare global {
    interface Window {
        rrweb?: any;
        __DB_VISOR_ACTIVE__?: boolean;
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

function skipWebvisorPath(pathname: string) {
    return pathname.startsWith("/admin") || pathname === "/dev" || pathname === "/demo";
}

export default function WebvisorTracker() {
    const pathname = usePathname();
    const pathRef = useRef(pathname || "/");
    pathRef.current = pathname || "/";

    const skipRecording = skipWebvisorPath(pathRef.current);

    useEffect(() => {
        if (skipRecording) {
            window.__DB_VISOR_ACTIVE__ = false;
            return;
        }
        if (window.__DB_VISOR_ACTIVE__) return;

        let cancelled = false;
        let stopRecord: (() => void) | undefined;
        let timerId: ReturnType<typeof setInterval> | null = null;
        let flushFn: (() => void) | null = null;
        let onVisChange: (() => void) | null = null;
        let onPageHide: (() => void) | null = null;

        const boot = async () => {
            try {
                const res = await fetch("/api/webvisor/config", { cache: "no-store" });
                if (!res.ok) return;
                const cfg = (await res.json()) as WebvisorConfig;
                if (cancelled || skipWebvisorPath(location.pathname) || !cfg.enabled || !cfg.collectorUrl) return;

                let sampled = sessionStorage.getItem("db_wv_sampled");
                if (!sampled) {
                    sampled = Math.random() * 100 <= cfg.sampleRate ? "1" : "0";
                    sessionStorage.setItem("db_wv_sampled", sampled);
                }
                if (sampled !== "1") return;

                const rrweb = await loadRRWebScript();
                if (cancelled || skipWebvisorPath(location.pathname) || !rrweb?.record) return;

                window.__DB_VISOR_ACTIVE__ = true;

                const sessionKey = cfg.visitor ? `db_wv_sid_${cfg.visitor.userId}` : "db_wv_sid";
                const sessionId = `masked-${getOrCreateStorageId(sessionStorage, sessionKey)}`;
                const uniqid = getOrCreateStorageId(localStorage, "db_wv_vid");
                const device = {
                    platform: detectOS(),
                    mobile: /Mobi|Android/i.test(navigator.userAgent),
                    browser: detectBrowser(),
                };

                const queue: unknown[] = [];
                let sending = false;

                const flush = (onExit = false) => {
                    if (cancelled || sending || !queue.length || skipWebvisorPath(pathRef.current) || skipWebvisorPath(location.pathname)) return;
                    const batch = queue.splice(0, 250);
                    const payload = JSON.stringify({
                        action: "collect",
                        sessionId,
                        uniqid,
                        url: `${location.origin}${pathRef.current}`,
                        ...cfg.visitor,
                        countryCode: cfg.countryCode,
                        device,
                        events: batch,
                    });

                    sending = true;
                    fetch(cfg.collectorUrl, {
                        method: "POST",
                        headers: {
                            "Content-Type": "text/plain;charset=UTF-8",
                        },
                        body: payload,
                        keepalive: onExit && new TextEncoder().encode(payload).byteLength < 60000,
                        signal: AbortSignal.timeout(15000),
                    }).then((response) => {
                        sending = false;
                        if (!response.ok) stop();
                        else if (!document.hidden) flush();
                    }, () => {
                        sending = false;
                        if (cancelled || skipWebvisorPath(pathRef.current) || skipWebvisorPath(location.pathname)) return;
                        queue.length = 0;
                        rrweb.record.takeFullSnapshot();
                    });
                };

                flushFn = () => flush(true);

                stopRecord = rrweb.record({
                    maskInputOptions: { email: true, password: true, tel: true },
                    maskInputFn(text: string) {
                        return text ? "***" : "";
                    },
                    blockClass: "rr-private",
                    blockSelector: 'iframe, input[type="file"], input[type="hidden"], img[src*="/api/blob_image"], a[href^="/api/download?"], a[href*="scroll_to_id="], .user-circle, #fb-board-widget-root, .bw-modal, .bw-lightbox, .bw-annot-overlay',
                    maskTextClass: "rr-mask",
                    maskTextFn(text: string) {
                        return text.trim() ? "***" : text;
                    },
                    packFn(event: { type: number; data: { href?: string; source?: number } }) {
                        if (event.type === 4) event.data.href = location.origin + pathRef.current;
                        if (event.type === 2 || (event.type === 3 && (event.data.source === 0 || event.data.source === 5))) {
                            event.data = JSON.parse(JSON.stringify(event.data, (key, value) => {
                                if (typeof value !== "string") return value;
                                if (key === "id" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) return undefined;
                                return value.replace(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, "***");
                            }));
                        }
                        return typeof rrweb.pack === "function" ? rrweb.pack(event) : event;
                    },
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
                        if (skipWebvisorPath(pathRef.current) || skipWebvisorPath(location.pathname)) return;
                        queue.push(event);
                        if (queue.length >= 50) {
                            flush();
                        }
                    },
                });

                timerId = setInterval(() => {
                    if (!document.hidden && queue.length) {
                        flush();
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

        const stop = () => {
            if (cancelled) return;
            cancelled = true;
            window.__DB_VISOR_ACTIVE__ = false;
            clearTimeout(timer);
            if (timerId) clearInterval(timerId);
            if (onVisChange) document.removeEventListener("visibilitychange", onVisChange);
            if (onPageHide) window.removeEventListener("pagehide", onPageHide);
            if (stopRecord) stopRecord();
        };

        return () => {
            if (flushFn) flushFn();
            stop();
        };
    }, [skipRecording]);

    return null;
}
