import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { isPlatformAdminEmail } from "@/lib/platformAdmin";
import {
    collectWebvisorBatch,
    getWebvisorSettings,
    WebvisorOverloadError,
} from "@/lib/platformWebvisor";

const MAX_PAYLOAD_BYTES = 1_572_864;
const SESSION_ID_RE = /^[a-zA-Z0-9_-]{6,64}$/;

export async function POST(request: Request) {
    try {
        const cfg = await getWebvisorSettings();
        if (!cfg.enabled) {
            return NextResponse.json(
                { ok: false, error: "Recording is disabled" },
                { status: 403, headers: { "Cache-Control": "no-store" } }
            );
        }

        const contentLength = Number(request.headers.get("content-length") || 0);
        if (Number.isFinite(contentLength) && contentLength > MAX_PAYLOAD_BYTES) {
            return NextResponse.json({ error: "Payload too large" }, { status: 413 });
        }

        const rawText = await request.text();
        if (!rawText || Buffer.byteLength(rawText, "utf8") > MAX_PAYLOAD_BYTES) {
            return NextResponse.json(
                { error: rawText ? "Payload too large" : "Empty payload" },
                { status: rawText ? 413 : 400 }
            );
        }

        let body: Record<string, unknown>;
        try {
            const parsed = JSON.parse(rawText);
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
                return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
            }
            body = parsed as Record<string, unknown>;
        } catch {
            return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
        }

        const sessionId = typeof body.sessionId === "string" ? body.sessionId.trim().slice(0, 64) : "";
        const events = body.events;
        if (!SESSION_ID_RE.test(sessionId) || !Array.isArray(events) || events.length === 0) {
            return NextResponse.json({ error: "Invalid sessionId or events" }, { status: 400 });
        }
        if (!sessionId.startsWith("masked-")) {
            return NextResponse.json({ error: "Recording client must be refreshed" }, { status: 410 });
        }
        if (events.length > 500) {
            return NextResponse.json({ error: "Too many events in batch" }, { status: 413 });
        }

        const rawUrl = typeof body.url === "string" ? body.url.split("?")[0].slice(0, 512) : "";
        let safeUrl = "";
        let path = "";
        if (rawUrl) {
            try {
                const parsedUrl = new URL(rawUrl);
                if (parsedUrl.protocol === "http:" || parsedUrl.protocol === "https:") {
                    safeUrl = rawUrl;
                    path = parsedUrl.pathname;
                }
            } catch {
                safeUrl = "";
            }
        }
        if (path.startsWith("/admin") || path === "/dev" || path === "/demo") {
            return NextResponse.json({ error: "Recording is disabled for this page" }, { status: 403 });
        }

        const session = await auth();
        if (session?.user?.is_platform_admin || isPlatformAdminEmail(session?.user?.email)) {
            return NextResponse.json({ error: "Recording is disabled for platform admins" }, { status: 403 });
        }

        const authedUserId = session?.user?.id ? String(session.user.id).trim().slice(0, 64) : "";
        const authedCompanyId = session?.user?.company_id ? String(session.user.company_id).trim().slice(0, 64) : "";
        const userName = authedUserId && typeof body.userName === "string"
            ? body.userName.trim().slice(0, 255)
            : (authedUserId && session?.user?.name ? String(session.user.name).trim().slice(0, 255) : "");
        const companyName = authedUserId && typeof body.companyName === "string"
            ? body.companyName.trim().slice(0, 255)
            : "";

        const rawCountry =
            request.headers.get("cf-ipcountry") ||
            request.headers.get("x-vercel-ip-country") ||
            (typeof body.countryCode === "string" ? body.countryCode : "");
        const normalizedCountry = rawCountry.trim().toUpperCase();
        const countryCode = /^[A-Z]{2}$/.test(normalizedCountry) ? normalizedCountry : "";

        const uniqid = typeof body.uniqid === "string" ? body.uniqid.trim().slice(0, 64) : "";
        const device = body.device && typeof body.device === "object" && !Array.isArray(body.device)
            ? (body.device as Record<string, unknown>)
            : {};
        const mobile = Boolean(device.mobile);
        const platform = typeof device.platform === "string" ? device.platform.trim().slice(0, 64) : "";
        const browser = typeof device.browser === "string" ? device.browser.trim().slice(0, 64) : "";

        const result = await collectWebvisorBatch({
            sessionId,
            companyId: authedCompanyId,
            companyName,
            userId: authedUserId,
            userName,
            countryCode,
            uniqid,
            url: safeUrl,
            mobile,
            platform,
            browser,
            events,
            retentionDays: cfg.retentionDays,
        });

        if (!result.ok) {
            return NextResponse.json({ error: result.error }, { status: result.status });
        }

        return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
        if (error instanceof WebvisorOverloadError) {
            return NextResponse.json(
                { error: "Server busy, try again" },
                { status: 429, headers: { "Retry-After": "5", "Cache-Control": "no-store" } }
            );
        }
        console.error("Webvisor collect error:", error);
        return NextResponse.json({ error: "Webvisor storage error" }, { status: 500 });
    }
}
