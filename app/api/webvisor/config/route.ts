import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { isPlatformAdminEmail } from "@/lib/platformAdmin";
import { getWebvisorSettings } from "@/lib/platformWebvisor";

export async function GET() {
    try {
        const [session, cfg] = await Promise.all([auth(), getWebvisorSettings()]);
        const enabled = cfg.enabled && !isPlatformAdminEmail(session?.user?.email);
        return NextResponse.json(
            {
                enabled,
                collectorUrl: enabled ? cfg.collectorUrl : "",
                sampleRate: cfg.sampleRate,
                flushMs: cfg.flushMs,
            },
            {
                headers: {
                    "Cache-Control": "private, no-store",
                },
            }
        );
    } catch {
        return NextResponse.json(
            { enabled: false, collectorUrl: "", sampleRate: 100, flushMs: 10000 },
            { headers: { "Cache-Control": "private, no-store" } }
        );
    }
}
