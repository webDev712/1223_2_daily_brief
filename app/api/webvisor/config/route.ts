import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { isPlatformAdminEmail } from "@/lib/platformAdmin";
import { getWebvisorSettings } from "@/lib/platformWebvisor";
import sql from "@/lib/db";

export async function GET(request: Request) {
    try {
        const cfg = await getWebvisorSettings();
        if (!cfg.enabled) {
            return NextResponse.json(
                {
                    enabled: false,
                    sampleRate: cfg.sampleRate,
                    flushMs: cfg.flushMs,
                },
                {
                    headers: {
                        "Cache-Control": "private, no-store",
                    },
                }
            );
        }

        const session = await auth();
        const enabled = !isPlatformAdminEmail(session?.user?.email);
        const [visitor] = enabled && session?.user?.id
            ? await sql`
                SELECT w.id AS "userId", w.name AS "userName",
                       c.id AS "companyId", c.name AS "companyName"
                FROM website_user w
                JOIN company c ON c.id = w.company_id
                WHERE w.id::text = ${session.user.id} AND w.archived = false
              `
            : [];

        return NextResponse.json(
            {
                enabled,
                sampleRate: cfg.sampleRate,
                flushMs: cfg.flushMs,
                visitor,
                countryCode: enabled ? (request.headers.get("cf-ipcountry") || request.headers.get("x-vercel-ip-country")) : null,
            },
            {
                headers: {
                    "Cache-Control": "private, no-store",
                },
            }
        );
    } catch {
        return NextResponse.json(
            { enabled: false, sampleRate: 100, flushMs: 10000 },
            { headers: { "Cache-Control": "private, no-store" } }
        );
    }
}
