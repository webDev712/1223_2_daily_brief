import {
    decryptPlatformSecret,
    encryptPlatformSecret,
    getPlatformSetting,
    isPrivateOrReservedHost,
    maskSecret,
    setPlatformSetting,
} from "@/lib/platformAdmin";

export interface StoredWebvisorSettings {
    enabled?: boolean;
    collector_url?: string;
    admin_secret_enc?: string;
    sample_rate?: number;
    flush_ms?: number;
    retention_days?: number;
}

export interface ResolvedWebvisorSettings {
    enabled: boolean;
    collectorUrl: string;
    adminSecret: string;
    hasAdminSecret: boolean;
    maskedAdminSecret: string;
    sampleRate: number;
    flushMs: number;
    retentionDays: number;
}

export async function getWebvisorSettings(): Promise<ResolvedWebvisorSettings> {
    const stored = await getPlatformSetting<StoredWebvisorSettings>("webvisor", {});
    const collectorUrl = (stored.collector_url || process.env.WEBVISOR_COLLECTOR_URL || "").trim();
    const adminSecret =
        decryptPlatformSecret(stored.admin_secret_enc) ||
        (process.env.WEBVISOR_ADMIN_SECRET || "").trim();

    const sampleRate = Math.max(1, Math.min(100, Number(stored.sample_rate ?? 100)));
    const flushMs = Math.max(5000, Math.min(60000, Number(stored.flush_ms ?? 10000)));
    const retentionDays = Math.max(1, Math.min(365, Number(stored.retention_days ?? 14)));

    return {
        enabled: Boolean(stored.enabled && collectorUrl),
        collectorUrl,
        adminSecret,
        hasAdminSecret: Boolean(adminSecret),
        maskedAdminSecret: maskSecret(adminSecret),
        sampleRate,
        flushMs,
        retentionDays,
    };
}

export function validateCollectorUrl(rawUrl: string): { ok: true; url: URL } | { ok: false; error: string } {
    try {
        const parsed = new URL(rawUrl.trim());
        const isProd = process.env.NODE_ENV === "production";
        if (parsed.protocol !== "https:" && (isProd || parsed.protocol !== "http:")) {
            return { ok: false, error: "Collector URL must use HTTPS" };
        }
        if (isProd && isPrivateOrReservedHost(parsed.hostname)) {
            return { ok: false, error: "Collector URL cannot target private or loopback hosts" };
        }
        return { ok: true, url: parsed };
    } catch {
        return { ok: false, error: "Invalid Collector URL" };
    }
}

export async function saveWebvisorSettings(
    input: {
        enabled?: boolean;
        collectorUrl?: string;
        adminSecret?: string;
        sampleRate?: number;
        flushMs?: number;
        retentionDays?: number;
    },
    updatedBy: string
): Promise<ResolvedWebvisorSettings> {
    const current = await getPlatformSetting<StoredWebvisorSettings>("webvisor", {});
    const next: StoredWebvisorSettings = { ...current };

    if (input.enabled !== undefined) next.enabled = Boolean(input.enabled);
    if (input.collectorUrl !== undefined) {
        const trimmedUrl = input.collectorUrl.trim();
        if (trimmedUrl) {
            const check = validateCollectorUrl(trimmedUrl);
            if (!check.ok) {
                throw new Error(check.error);
            }
        }
        next.collector_url = trimmedUrl;
    }
    if (typeof input.adminSecret === "string" && input.adminSecret.trim()) {
        next.admin_secret_enc = encryptPlatformSecret(input.adminSecret.trim());
    }
    if (input.sampleRate !== undefined && Number.isFinite(Number(input.sampleRate))) {
        next.sample_rate = Math.max(1, Math.min(100, Math.round(Number(input.sampleRate))));
    }
    if (input.flushMs !== undefined && Number.isFinite(Number(input.flushMs))) {
        next.flush_ms = Math.max(5000, Math.min(60000, Math.round(Number(input.flushMs))));
    }
    if (input.retentionDays !== undefined && Number.isFinite(Number(input.retentionDays))) {
        next.retention_days = Math.max(1, Math.min(365, Math.round(Number(input.retentionDays))));
    }

    await setPlatformSetting("webvisor", next, updatedBy);
    return getWebvisorSettings();
}

export async function callRemoteWebvisor(
    action: "ping" | "list" | "events" | "cleanup" | "delete",
    params: Record<string, string | number | undefined> = {},
    overrides?: { collectorUrl?: string; adminSecret?: string }
): Promise<{ ok: boolean; status: number; data: any }> {
    const cfg = await getWebvisorSettings();
    const overrideUrl = overrides?.collectorUrl?.trim();
    const isCustomUrl = Boolean(overrideUrl && overrideUrl !== cfg.collectorUrl);
    const baseUrl = (overrideUrl || cfg.collectorUrl).trim();
    const secret = isCustomUrl
        ? (overrides?.adminSecret || "").trim()
        : (overrides?.adminSecret || cfg.adminSecret).trim();

    if (!baseUrl) {
        return {
            ok: false,
            status: 400,
            data: { error: "Remote Collector URL is not configured" },
        };
    }
    const urlCheck = validateCollectorUrl(baseUrl);
    if (!urlCheck.ok) {
        return {
            ok: false,
            status: 400,
            data: { error: urlCheck.error },
        };
    }
    if (!secret) {
        return {
            ok: false,
            status: 400,
            data: { error: isCustomUrl ? "Provide Admin API Secret when testing a new Collector URL" : "Admin API Secret is not configured" },
        };
    }

    const url = urlCheck.url;
    url.searchParams.set("action", action);
    for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== null && String(v).trim() !== "") {
            url.searchParams.set(k, String(v));
        }
    }

    const res = await fetch(url.toString(), {
        method: action === "delete" ? "DELETE" : "GET",
        headers: {
            "X-Webvisor-Secret": secret,
        },
        redirect: "error",
        signal: AbortSignal.timeout(12000),
        cache: "no-store",
    });

    const data = await res.json().catch(() => ({ error: "Invalid JSON from remote collector" }));
    return {
        ok: res.ok,
        status: res.status,
        data,
    };
}
