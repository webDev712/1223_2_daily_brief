import { NextResponse } from "next/server";
import { isAuthorized } from "@/lib/cronAuth";
import { runAllNotificationCrons } from "@/lib/notificationCron";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(request: Request) {
    const secret = process.env.CRON_SECRET;
    if (!secret) {
        return NextResponse.json({ ok: false, error: "CRON_SECRET is not configured" }, { status: 500 });
    }
    if (!isAuthorized(request, secret)) {
        return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }
    try {
        const { searchParams } = new URL(request.url);
        const dryRun = searchParams.get("dry_run") === "true" || searchParams.get("dry_run") === "1";
        const result = await runAllNotificationCrons(new Date(), { dryRun });
        return NextResponse.json(result);
    } catch (error) {
        console.error("Unified notifications cron failed:", error);
        return NextResponse.json({ ok: false, error: "Cron execution failed" }, { status: 500 });
    }
}

export async function GET(request: Request) {
    return handle(request);
}

export async function POST(request: Request) {
    return handle(request);
}
