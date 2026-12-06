import { NextResponse } from "next/server";
import { getWebvisorSettings } from "@/lib/platformWebvisor";

export async function GET() {
    try {
        const cfg = await getWebvisorSettings();
        return NextResponse.json(
            {
                enabled: cfg.enabled,
                collectorUrl: cfg.enabled ? cfg.collectorUrl : "",
                sampleRate: cfg.sampleRate,
                flushMs: cfg.flushMs,
            },
            {
                headers: {
                    "Cache-Control": "public, max-age=60, s-maxage=60",
                },
            }
        );
    } catch {
        return NextResponse.json(
            { enabled: false, collectorUrl: "", sampleRate: 100, flushMs: 10000 },
            { status: 200 }
        );
    }
}
