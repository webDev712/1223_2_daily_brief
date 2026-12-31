function isEnvTrue(raw: string | undefined): boolean {
    return typeof raw === "string" && raw.trim().toLowerCase() === "true";
}

function isLocalUrl(raw: string | undefined): boolean {
    if (!raw || !raw.trim()) return true;
    try {
        const host = new URL(raw.trim()).hostname.toLowerCase().replace(/^\[|\]$/g, "");
        return (
            host === "localhost"
            || host === "127.0.0.1"
            || host === "0.0.0.0"
            || host === "::1"
            || host.endsWith(".local")
            || host.endsWith(".localhost")
        );
    } catch {
        return true;
    }
}

function isLocalDatabaseUrl(raw: string | undefined): boolean {
    if (!raw || !raw.trim()) return true;
    const lower = raw.toLowerCase();
    return lower.includes("dailybrief_local");
}

export function getOutboundBlockReason(): string | null {
    if (process.env.NODE_ENV !== "production") {
        return `NODE_ENV=${process.env.NODE_ENV || "development"}`;
    }
    if (isEnvTrue(process.env.ALLOW_DEV_LOGIN)) {
        return "ALLOW_DEV_LOGIN=true";
    }
    const appUrl = process.env.AUTH_URL || process.env.NEXTAUTH_URL;
    if (isLocalUrl(appUrl)) {
        return `local_or_missing_app_url(${appUrl || "unset"})`;
    }
    if (isLocalDatabaseUrl(process.env.DATABASE_URL)) {
        return "local_database_url";
    }
    return null;
}

export function isOutboundEmailBlocked(): string | null {
    if (isEnvTrue(process.env.DISABLE_OUTBOUND_EMAIL)) {
        return "DISABLE_OUTBOUND_EMAIL=true";
    }
    return getOutboundBlockReason();
}

export function isOutboundPushBlocked(): string | null {
    if (isEnvTrue(process.env.DISABLE_OUTBOUND_PUSH)) {
        return "DISABLE_OUTBOUND_PUSH=true";
    }
    return getOutboundBlockReason();
}
