import { NextResponse } from "next/server";
import sql from "@/lib/db";
import { requirePlatformAdmin } from "@/lib/platformAdmin";
import { getStripeOverviewAndCompanies } from "@/lib/platformStripe";

export async function GET() {
    const authCheck = await requirePlatformAdmin();
    if (!authCheck.ok) return authCheck.response;

    try {
        const [overview, recentEvents] = await Promise.all([
            getStripeOverviewAndCompanies(),
            sql`
                SELECT id, event_type, title, details, email_sent, email_error, created_at
                FROM platform_event_log
                ORDER BY created_at DESC
                LIMIT 12;
            `,
        ]);

        return NextResponse.json(
            {
                ...overview,
                recentEvents,
                adminEmail: authCheck.admin.email,
            },
            { headers: { "Cache-Control": "no-store" } }
        );
    } catch (error) {
        console.error("Admin overview error:", error);
        return NextResponse.json({ error: "Failed to load admin overview" }, { status: 500 });
    }
}
