import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import sql from "@/lib/db";
import { ensurePushSubscriptionSchema, getActivePushConfig, isPushEndpoint } from "@/lib/push";

export async function POST(request: Request) {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const body = await request.json().catch(() => null);
    try {
        const config = await getActivePushConfig();
        if (body?.action === "status") {
            let enabled = false;
            if (config && isPushEndpoint(body.endpoint)) {
                const [subscription] = await sql`
                    SELECT 1 FROM push_subscription WHERE endpoint = ${body.endpoint}
                        AND user_id = ${user.id} AND company_id = ${user.company_id}
                `;
                enabled = !!subscription;
            }
            return NextResponse.json({ publicKey: config?.publicKey ?? null, enabled });
        }
        if (body?.action === "disable" && isPushEndpoint(body.endpoint)) {
            await ensurePushSubscriptionSchema();
            await sql`DELETE FROM push_subscription WHERE endpoint = ${body.endpoint}
                AND user_id = ${user.id} AND company_id = ${user.company_id}`;
            return NextResponse.json({ enabled: false });
        }
        if (body?.action !== "enable" || !isPushEndpoint(body.subscription?.endpoint)) {
            return NextResponse.json({ error: "Invalid subscription" }, { status: 400 });
        }
        if (!config) return NextResponse.json({ error: "Push unavailable" }, { status: 503 });
        const { endpoint, keys } = body.subscription;
        if (typeof keys?.p256dh !== "string" || !/^[\w-]{87}$/.test(keys.p256dh)
            || typeof keys?.auth !== "string" || !/^[\w-]{22}$/.test(keys.auth)) {
            return NextResponse.json({ error: "Invalid subscription" }, { status: 400 });
        }
        await sql`
            INSERT INTO push_subscription (endpoint, user_id, company_id, p256dh, auth_secret, locale)
            VALUES (${endpoint}, ${user.id}, ${user.company_id}, ${keys.p256dh}, ${keys.auth}, ${body.locale === "es" ? "es" : "en"})
            ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, company_id = EXCLUDED.company_id,
                p256dh = EXCLUDED.p256dh, auth_secret = EXCLUDED.auth_secret, locale = EXCLUDED.locale
        `;
        return NextResponse.json({ enabled: true });
    } catch {
        return NextResponse.json({ error: "Push unavailable" }, { status: 503 });
    }
}
