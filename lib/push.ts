import { after } from "next/server";
import webPush from "web-push";
import sql from "@/lib/db";
import en from "@/app/messages/en.json";
import es from "@/app/messages/es.json";

export type PushNotice = {
    userId: string;
    kind: keyof typeof en.Push.events;
    url: string;
};

export function pushConfig() {
    const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey, VAPID_SUBJECT: subject } = process.env;
    return publicKey && privateKey && subject ? { publicKey, privateKey, subject } : null;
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

export function schedulePush(companyId: string, notices: PushNotice[]) {
    const vapidDetails = pushConfig();
    if (!vapidDetails || !notices.length) return;
    const byUser = new Map(notices.map(notice => [notice.userId, notice]));
    after(async () => {
        try {
            const subscriptions: { endpoint: string; user_id: string; p256dh: string; auth_secret: string; locale: string }[] = await sql`
                SELECT p.endpoint, p.user_id, p.p256dh, p.auth_secret, p.locale
                FROM push_subscription p
                JOIN website_user u ON u.id = p.user_id AND u.company_id = p.company_id
                WHERE p.company_id = ${companyId} AND p.user_id = ANY(${[...byUser.keys()]}::uuid[])
                    AND u.archived IS NOT TRUE
            `;
            await Promise.all(subscriptions.map(async subscription => {
                const { endpoint, p256dh, auth_secret, locale, user_id } = subscription;
                const notice = byUser.get(user_id);
                if (!notice || !isPushEndpoint(endpoint)) return;
                const copy = locale === "es" ? es.Push : en.Push;
                try {
                    await webPush.sendNotification(
                        { endpoint, keys: { p256dh, auth: auth_secret } },
                        JSON.stringify({ title: "Daily Brief", body: copy.events[notice.kind], url: notice.url }),
                        { vapidDetails, TTL: 3600, timeout: 5000 }
                    );
                } catch (error) {
                    const status = (error as { statusCode?: number }).statusCode;
                    if (status === 404 || status === 410) {
                        await sql`DELETE FROM push_subscription
                            WHERE endpoint = ${endpoint} AND user_id = ${user_id} AND company_id = ${companyId}
                                AND auth_secret = ${auth_secret}`;
                    } else {
                        console.error("Daily Brief push delivery failed", status);
                    }
                }
            }));
        } catch {
            console.error("Daily Brief push subscriptions unavailable");
        }
    });
}
