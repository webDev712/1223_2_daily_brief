import { NextResponse } from "next/server";
import { isAuthorized } from "@/lib/cronAuth";
import { runPendingHandoffsCheck } from "@/lib/notificationCron";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function checkHandoffPending(request: Request) {
    const secret = process.env.CRON_SECRET;
    if (!secret) {
        return NextResponse.json({ ok: false, error: "CRON_SECRET is not configured" }, { status: 500 });
    }
    if (!isAuthorized(request, secret)) {
        return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }
    try {
        const result = await runPendingHandoffsCheck();
        return NextResponse.json({
            ok: true,
            pendingHandoffsOverdue: result.pendingOverdueCount,
            messagesSent: result.totalChats,
            emailsSent: result.totalEmails,
            pushesSent: result.totalPushes,
        });
    } catch (error) {
        console.error("Pending handoffs cron failed:", error);
        return NextResponse.json({ ok: false, error: "Cron execution failed" }, { status: 500 });
    }
}

export async function GET(request: Request) {
    return checkHandoffPending(request);
}

export async function POST(request: Request) {
    return checkHandoffPending(request);
}
