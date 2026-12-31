import { NextResponse } from "next/server";
import { isAuthorized } from "@/lib/cronAuth";
import { runReportDeadlinesCheck } from "@/lib/notificationCron";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function checkReportsDeadline(request: Request) {
    const secret = process.env.CRON_SECRET;
    if (!secret) {
        return NextResponse.json({ ok: false, error: "CRON_SECRET is not configured" }, { status: 500 });
    }
    if (!isAuthorized(request, secret)) {
        return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }
    try {
        const result = await runReportDeadlinesCheck(new Date());
        return NextResponse.json({
            ok: true,
            reportWithDeadlinesSoon: result.totalUpcoming,
            reportsMissed: result.totalMissed,
            sent: result.totalEmails,
            pushesSent: result.totalPushes,
        });
    } catch (error) {
        console.error("Report deadlines cron failed:", error);
        return NextResponse.json({ ok: false, error: "Cron execution failed" }, { status: 500 });
    }
}

export async function GET(request: Request) {
    return checkReportsDeadline(request);
}

export async function POST(request: Request) {
    return checkReportsDeadline(request);
}
