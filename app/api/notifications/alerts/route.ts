import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import sql from "@/lib/db";
import { ensureNotificationSchema } from "@/lib/notifications";
import { isValidNotificationEventKey } from "@/lib/notificationEvents";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: Request) {
    try {
        const user = await getCurrentUser();
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        await ensureNotificationSchema();
        const { searchParams } = new URL(request.url);
        const rawEventKey = searchParams.get("event_key") || "mention_ppoh";
        if (!isValidNotificationEventKey(rawEventKey)) {
            return NextResponse.json({ error: "Invalid event_key" }, { status: 400 });
        }
        const eventKey = rawEventKey;
        const rows = await sql`
            SELECT id, event_key, title, body, url, meta, read_at, created_at
            FROM notification_delivery_log
            WHERE company_id = ${user.company_id}::uuid
              AND user_id = ${user.id}::uuid
              AND event_key = ${eventKey}
              AND read_at IS NULL
              AND created_at >= NOW() - INTERVAL '30 days'
            ORDER BY created_at DESC
            LIMIT 20
        `;
        return NextResponse.json({ alerts: rows });
    } catch (error) {
        console.error("Failed to load notification alerts:", error);
        return NextResponse.json({ error: "Database error" }, { status: 500 });
    }
}

export async function PATCH(request: Request) {
    try {
        const user = await getCurrentUser();
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        await ensureNotificationSchema();
        let body: { all?: boolean; event_key?: unknown; id?: unknown };
        try {
            body = await request.json();
        } catch {
            return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
        }
        if (body?.all === true) {
            const eventKey = typeof body.event_key === "string" ? body.event_key : "mention_ppoh";
            if (!isValidNotificationEventKey(eventKey)) {
                return NextResponse.json({ error: "Invalid event_key" }, { status: 400 });
            }
            await sql`
                UPDATE notification_delivery_log
                SET read_at = clock_timestamp()
                WHERE company_id = ${user.company_id}::uuid
                  AND user_id = ${user.id}::uuid
                  AND event_key = ${eventKey}
                  AND read_at IS NULL
            `;
            return NextResponse.json({ success: true });
        }
        if (typeof body?.id !== "string" || !UUID_RE.test(body.id)) {
            return NextResponse.json({ error: "Invalid alert id" }, { status: 400 });
        }
        await sql`
            UPDATE notification_delivery_log
            SET read_at = clock_timestamp()
            WHERE id = ${body.id}::uuid
              AND company_id = ${user.company_id}::uuid
              AND user_id = ${user.id}::uuid
        `;
        return NextResponse.json({ success: true });
    } catch (error) {
        console.error("Failed to update notification alert:", error);
        return NextResponse.json({ error: "Database error" }, { status: 500 });
    }
}
