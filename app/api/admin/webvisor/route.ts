import { NextRequest, NextResponse } from "next/server";
import { getPlatformAdminEmails, requirePlatformAdmin } from "@/lib/platformAdmin";
import sql from "@/lib/db";
import {
    cleanupWebvisorRetention,
    deleteWebvisorSession,
    getWebvisorSessionEvents,
    getWebvisorSettings,
    listWebvisorSessions,
    saveWebvisorSettings,
} from "@/lib/platformWebvisor";

export async function GET(request: NextRequest) {
    const authCheck = await requirePlatformAdmin();
    if (!authCheck.ok) return authCheck.response;

    const mode = request.nextUrl.searchParams.get("mode") || "settings";

    try {
        let excludeUids: string[] = [];
        if (mode === "list" || mode === "events") {
            const emails = getPlatformAdminEmails();
            if (emails.length) {
                const admins: { id: string }[] = await sql`
                    SELECT id FROM website_user WHERE lower(btrim(email)) = ANY(${emails}::text[])
                `;
                excludeUids = admins.map((admin) => admin.id);
            }
        }

        if (mode === "list") {
            const sp = request.nextUrl.searchParams;
            const search = sp.get("search")?.trim() || "";
            const matchingCompanies: { id: string }[] = search
                ? await sql`SELECT id FROM company WHERE strpos(lower(name), lower(${search})) > 0`
                : [];
            const data = await listWebvisorSessions({
                page: Number(sp.get("page") || 1),
                inpage: Number(sp.get("inpage") || 20),
                cid: sp.get("cid") || undefined,
                uid: sp.get("uid") || undefined,
                vid: sp.get("vid") || undefined,
                search,
                searchCompanyIds: matchingCompanies.map((company) => company.id),
                excludeUids,
            });
            return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
        }

        if (mode === "events") {
            const sessionId = request.nextUrl.searchParams.get("session_id") || "";
            if (!/^[a-zA-Z0-9_-]{6,64}$/.test(sessionId)) {
                return NextResponse.json({ error: "Invalid or missing session_id" }, { status: 400 });
            }
            const res = await getWebvisorSessionEvents(sessionId, excludeUids);
            if (!res.ok) {
                return NextResponse.json({ error: res.error }, { status: res.status });
            }
            return NextResponse.json({ events: res.events }, { headers: { "Cache-Control": "no-store" } });
        }

        const cfg = await getWebvisorSettings();
        return NextResponse.json(
            {
                enabled: cfg.enabled,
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

export async function DELETE(request: NextRequest) {
    const authCheck = await requirePlatformAdmin();
    if (!authCheck.ok) return authCheck.response;

    const sessionId = request.nextUrl.searchParams.get("session_id") || "";
    if (!/^[a-zA-Z0-9_-]{6,64}$/.test(sessionId)) {
        return NextResponse.json({ error: "Invalid or missing session_id" }, { status: 400 });
    }

    try {
        const deleted = await deleteWebvisorSession(sessionId);
        if (!deleted) {
            return NextResponse.json({ error: "Session recording not found" }, { status: 404 });
        }
        return NextResponse.json({ ok: true });
    } catch (error) {
        console.error("Admin webvisor DELETE error:", error);
        return NextResponse.json({ error: "Failed to delete recording" }, { status: 500 });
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
                    sampleRate: saved.sampleRate,
                    flushMs: saved.flushMs,
                    retentionDays: saved.retentionDays,
                },
            },
            { headers: { "Cache-Control": "no-store" } }
        );
    } catch (error) {
        console.error("Admin webvisor PUT error:", error);
        return NextResponse.json({ error: "Failed to save Webvisor settings" }, { status: 500 });
    }
}

export async function POST(request: NextRequest) {
    const authCheck = await requirePlatformAdmin();
    if (!authCheck.ok) return authCheck.response;

    try {
        const body = await request.json().catch(() => ({}));
        if (body.action !== "cleanup") {
            return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
        }
        const result = await cleanupWebvisorRetention(
            body.days ? Number(body.days) : undefined
        );
        return NextResponse.json({ ok: true, ...result });
    } catch (error) {
        console.error("Admin webvisor POST error:", error);
        return NextResponse.json({ error: "Failed to run Webvisor cleanup" }, { status: 500 });
    }
}
