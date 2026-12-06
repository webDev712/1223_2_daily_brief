import { NextRequest, NextResponse } from "next/server";
import { requirePlatformAdmin } from "@/lib/platformAdmin";
import {
    callRemoteWebvisor,
    getWebvisorSettings,
    saveWebvisorSettings,
} from "@/lib/platformWebvisor";

export async function GET(request: NextRequest) {
    const authCheck = await requirePlatformAdmin();
    if (!authCheck.ok) return authCheck.response;

    const mode = request.nextUrl.searchParams.get("mode") || "settings";

    try {
        if (mode === "list") {
            const sp = request.nextUrl.searchParams;
            const res = await callRemoteWebvisor("list", {
                page: sp.get("page") || "1",
                inpage: sp.get("inpage") || "20",
                cid: sp.get("cid") || undefined,
                uid: sp.get("uid") || undefined,
                vid: sp.get("vid") || undefined,
                search: sp.get("search") || undefined,
            });
            if (!res.ok) {
                return NextResponse.json(res.data, { status: res.status });
            }
            return NextResponse.json(res.data);
        }

        if (mode === "events") {
            const sessionId = request.nextUrl.searchParams.get("session_id") || "";
            if (!/^[a-zA-Z0-9_-]{6,64}$/.test(sessionId)) {
                return NextResponse.json({ error: "Invalid or missing session_id" }, { status: 400 });
            }
            const res = await callRemoteWebvisor("events", { session_id: sessionId });
            if (!res.ok) {
                return NextResponse.json(res.data, { status: res.status });
            }
            return NextResponse.json(res.data, { headers: { "Cache-Control": "no-store" } });
        }

        const cfg = await getWebvisorSettings();
        return NextResponse.json(
            {
                enabled: cfg.enabled,
                collectorUrl: cfg.collectorUrl,
                hasAdminSecret: cfg.hasAdminSecret,
                maskedAdminSecret: cfg.maskedAdminSecret,
                sampleRate: cfg.sampleRate,
                flushMs: cfg.flushMs,
                retentionDays: cfg.retentionDays,
            },
            { headers: { "Cache-Control": "no-store" } }
        );
    } catch (error) {
        console.error("Admin webvisor GET error:", error);
        return NextResponse.json({ error: "Webvisor request failed" }, { status: 500 });
    }
}

export async function PUT(request: NextRequest) {
    const authCheck = await requirePlatformAdmin();
    if (!authCheck.ok) return authCheck.response;

    try {
        const body = await request.json();
        const saved = await saveWebvisorSettings(
            {
                enabled: body.enabled,
                collectorUrl: body.collectorUrl,
                adminSecret: body.adminSecret,
                sampleRate: body.sampleRate,
                flushMs: body.flushMs,
                retentionDays: body.retentionDays,
            },
            authCheck.admin.email
        );

        return NextResponse.json(
            {
                success: true,
                settings: {
                    enabled: saved.enabled,
                    collectorUrl: saved.collectorUrl,
                    hasAdminSecret: saved.hasAdminSecret,
                    maskedAdminSecret: saved.maskedAdminSecret,
                    sampleRate: saved.sampleRate,
                    flushMs: saved.flushMs,
                    retentionDays: saved.retentionDays,
                },
            },
            { headers: { "Cache-Control": "no-store" } }
        );
    } catch (error) {
        const message = error instanceof Error ? error.message : "Failed to save Webvisor settings";
        if (message.includes("Collector URL")) {
            return NextResponse.json({ error: message }, { status: 400 });
        }
        console.error("Admin webvisor PUT error:", error);
        return NextResponse.json({ error: "Failed to save Webvisor settings" }, { status: 500 });
    }
}

export async function POST(request: NextRequest) {
    const authCheck = await requirePlatformAdmin();
    if (!authCheck.ok) return authCheck.response;

    try {
        const body = await request.json().catch(() => ({}));
        const action = body.action === "cleanup" ? "cleanup" : "ping";
        const res = await callRemoteWebvisor(
            action,
            action === "cleanup" && body.days ? { days: Number(body.days) } : {},
            {
                collectorUrl: typeof body.collectorUrl === "string" && body.collectorUrl.trim()
                    ? body.collectorUrl.trim()
                    : undefined,
                adminSecret: typeof body.adminSecret === "string" && body.adminSecret.trim()
                    ? body.adminSecret.trim()
                    : undefined,
            }
        );
        if (!res.ok) {
            return NextResponse.json(res.data, { status: res.status });
        }
        return NextResponse.json(res.data);
    } catch (error) {
        console.error("Admin webvisor POST error:", error);
        return NextResponse.json({ error: "Failed to contact remote collector" }, { status: 500 });
    }
}
