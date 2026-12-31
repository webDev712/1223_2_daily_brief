import webPush from "web-push";
import sql, { pool } from "@/lib/db";
import {
    decryptPlatformSecret,
    encryptPlatformSecret,
    getPlatformSetting,
    setPlatformSetting,
} from "@/lib/platformAdmin";
import { isOutboundPushBlocked } from "@/lib/outboundGuard";

export type DynamicPushPayload = {
    userId: string;
    title: string;
    body: string;
    url: string;
    tag?: string;
    localized?: {
        en?: { title?: string; body?: string };
        es?: { title?: string; body?: string };
    };
};

export interface StoredPushSettings {
    enabled?: boolean;
    public_key?: string;
    private_key_enc?: string;
    subject?: string;
    updated_at?: string;
}

export interface ResolvedPushState {
    enabled: boolean;
    publicKey: string;
    privateKey: string;
    subject: string;
    hasKeys: boolean;
    source: "db" | "env" | "none";
}

const DEFAULT_VAPID_SUBJECT = "mailto:noreply@daytabrief.com";

let pushSchemaPromise: Promise<void> | null = null;

export async function ensurePushSubscriptionSchema(): Promise<void> {
    if (!pushSchemaPromise) {
        pushSchemaPromise = (async () => {
            await pool.query(`
                CREATE TABLE IF NOT EXISTS public.push_subscription (
                    endpoint text PRIMARY KEY,
                    user_id uuid NOT NULL REFERENCES public.website_user(id) ON DELETE CASCADE,
                    company_id uuid NOT NULL REFERENCES public.company(id) ON DELETE CASCADE,
                    p256dh text NOT NULL,
                    auth_secret text NOT NULL,
                    locale text NOT NULL
                );
            `);
            await pool.query(`
                CREATE INDEX IF NOT EXISTS push_subscription_company_user_idx
                    ON public.push_subscription (company_id, user_id);
            `);
        })().catch((err) => {
            pushSchemaPromise = null;
            throw err;
        });
    }
    return pushSchemaPromise;
}

function isValidVapidSubject(subject: string): boolean {
    const s = subject.trim();
    return s.startsWith("mailto:") || s.startsWith("https://");
}

function normalizeSubject(subject: string | undefined, fallback: string): string {
    const trimmed = typeof subject === "string" ? subject.trim() : "";
    if (!trimmed) return fallback;
    if (trimmed.includes("@") && !trimmed.startsWith("mailto:") && !trimmed.startsWith("https://")) {
        return `mailto:${trimmed}`;
    }
    if (!isValidVapidSubject(trimmed)) {
        throw new Error("VAPID Subject must start with mailto: or https://");
    }
    return trimmed;
}

export function pushConfig() {
    const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey, VAPID_SUBJECT: subject } = process.env;
    return publicKey && privateKey && subject ? { publicKey, privateKey, subject } : null;
}

export async function getPushSettingsState(): Promise<ResolvedPushState> {
    const stored = await getPlatformSetting<StoredPushSettings>("push", {});
    const envConfig = pushConfig();

    const dbPublic = (stored.public_key || "").trim();
    const dbPrivate = decryptPlatformSecret(stored.private_key_enc).trim();
    const dbSubject = (stored.subject || "").trim();

    const publicKey = dbPublic || envConfig?.publicKey || "";
    const privateKey = dbPrivate || envConfig?.privateKey || "";
    const subject = dbSubject || envConfig?.subject || DEFAULT_VAPID_SUBJECT;
    const hasKeys = Boolean(publicKey && privateKey && subject);
    const enabled =
        typeof stored.enabled === "boolean"
            ? stored.enabled
            : Boolean(envConfig);
    const source: "db" | "env" | "none" =
        dbPublic && dbPrivate ? "db" : envConfig ? "env" : "none";

    return {
        enabled,
        publicKey,
        privateKey,
        subject,
        hasKeys,
        source,
    };
}

export async function getActivePushConfig(): Promise<{
    publicKey: string;
    privateKey: string;
    subject: string;
} | null> {
    const state = await getPushSettingsState();
    if (!state.enabled) {
        return null;
    }

    await ensurePushSubscriptionSchema();

    if (state.hasKeys) {
        return {
            publicKey: state.publicKey,
            privateKey: state.privateKey,
            subject: state.subject,
        };
    }

    const keys = webPush.generateVAPIDKeys();
    const next: StoredPushSettings = {
        enabled: true,
        public_key: keys.publicKey,
        private_key_enc: encryptPlatformSecret(keys.privateKey),
        subject: state.subject || DEFAULT_VAPID_SUBJECT,
        updated_at: new Date().toISOString(),
    };
    await setPlatformSetting("push", next, "system");
    return {
        publicKey: keys.publicKey,
        privateKey: keys.privateKey,
        subject: next.subject || DEFAULT_VAPID_SUBJECT,
    };
}

export async function savePushSettings(
    input: {
        enabled: boolean;
        subject?: string;
        regenerateKeys?: boolean;
    },
    actorEmail: string
): Promise<ResolvedPushState> {
    const stored = await getPlatformSetting<StoredPushSettings>("push", {});
    const envConfig = pushConfig();

    let publicKey = (stored.public_key || "").trim();
    let privateKey = decryptPlatformSecret(stored.private_key_enc).trim();
    const resolvedSubject = normalizeSubject(
        input.subject,
        (stored.subject || envConfig?.subject || DEFAULT_VAPID_SUBJECT).trim()
    );

    if (input.enabled) {
        await ensurePushSubscriptionSchema();
        if (input.regenerateKeys || !publicKey || !privateKey) {
            if (!input.regenerateKeys && envConfig?.publicKey && envConfig?.privateKey) {
                publicKey = envConfig.publicKey;
                privateKey = envConfig.privateKey;
            } else {
                const keys = webPush.generateVAPIDKeys();
                publicKey = keys.publicKey;
                privateKey = keys.privateKey;
            }
        }
    }

    const next: StoredPushSettings = {
        ...stored,
        enabled: Boolean(input.enabled),
        subject: resolvedSubject,
        ...(publicKey && privateKey
            ? {
                  public_key: publicKey,
                  private_key_enc: encryptPlatformSecret(privateKey),
              }
            : {}),
        updated_at: new Date().toISOString(),
    };

    await setPlatformSetting("push", next, actorEmail);
    return getPushSettingsState();
}

export function isPushEndpoint(value: unknown): value is string {
    if (typeof value !== "string" || value.length > 2048) return false;
    try {
        const url = new URL(value);
        const host = url.hostname;
        return url.href === value && url.protocol === "https:" && !url.port && !url.username && !url.password && !url.hash
            && (host === "fcm.googleapis.com" || host === "updates.push.services.mozilla.com"
                || host.endsWith(".push.apple.com") || host.endsWith(".notify.windows.com")
                || host.endsWith(".wns.windows.com"));
    } catch {
        return false;
    }
}

export async function sendPushPayloads(
    companyId: string,
    payloads: DynamicPushPayload[]
): Promise<Set<number>> {
    const deliveredIndices = new Set<number>();
    if (!payloads.length) return deliveredIndices;
    const blockedReason = isOutboundPushBlocked();
    if (blockedReason) {
        return deliveredIndices;
    }
    try {
        await ensurePushSubscriptionSchema();
        const vapidDetails = await getActivePushConfig();
        if (!vapidDetails) return deliveredIndices;
        const byUser = new Map<string, Array<{ index: number; payload: DynamicPushPayload }>>();
        payloads.forEach((payload, index) => {
            const list = byUser.get(payload.userId);
            if (list) list.push({ index, payload });
            else byUser.set(payload.userId, [{ index, payload }]);
        });
        const subscriptions: { endpoint: string; user_id: string; p256dh: string; auth_secret: string; locale: string }[] = await sql`
            SELECT p.endpoint, p.user_id, p.p256dh, p.auth_secret, p.locale
            FROM push_subscription p
            JOIN website_user u ON u.id = p.user_id AND u.company_id = p.company_id
            WHERE p.company_id = ${companyId} AND p.user_id = ANY(${[...byUser.keys()]}::uuid[])
                AND u.archived IS NOT TRUE
        `;
        const concurrency = Math.min(10, Math.max(1, subscriptions.length));
        let cursor = 0;
        await Promise.all(Array.from({ length: concurrency }, async () => {
            while (true) {
                const idx = cursor++;
                if (idx >= subscriptions.length) break;
                const subscription = subscriptions[idx];
                const { endpoint, p256dh, auth_secret, locale, user_id } = subscription;
                const userPayloads = byUser.get(user_id);
                if (!userPayloads?.length || !isPushEndpoint(endpoint)) continue;
                const lang = locale === "es" ? "es" : "en";
                for (const { index, payload: notice } of userPayloads) {
                    const title = notice.localized?.[lang]?.title || notice.title;
                    const body = notice.localized?.[lang]?.body || notice.body;
                    try {
                        await webPush.sendNotification(
                            { endpoint, keys: { p256dh, auth: auth_secret } },
                            JSON.stringify({ title, body, url: notice.url, tag: notice.tag }),
                            { vapidDetails, TTL: 3600, timeout: 5000 }
                        );
                        deliveredIndices.add(index);
                    } catch (error) {
                        const status = (error as { statusCode?: number }).statusCode;
                        if (status === 404 || status === 410) {
                            await sql`DELETE FROM push_subscription
                                WHERE endpoint = ${endpoint} AND user_id = ${user_id} AND company_id = ${companyId}
                                    AND auth_secret = ${auth_secret}`;
                            break;
                        } else {
                            console.error("Daily Brief push delivery failed", status);
                        }
                    }
                }
            }
        }));
    } catch {
        console.error("Daily Brief push subscriptions unavailable");
    }
    return deliveredIndices;
}
