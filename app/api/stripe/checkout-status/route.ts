import { NextRequest, NextResponse } from "next/server";
import { getSignupIdentity, refreshMembership } from "@/auth";
import sql from "@/lib/db";

export async function POST(request: NextRequest) {
    const identity = await getSignupIdentity();
    if (!identity) return NextResponse.json({ error: "Sign in again with Google." }, { status: 401 });

    const sessionId = request.nextUrl.searchParams.get("session_id")?.trim() || "";
    if (!/^cs_[a-zA-Z0-9_]{8,200}$/.test(sessionId)) {
        return NextResponse.json({ error: "Invalid checkout session." }, { status: 400 });
    }

    const [owner] = await sql`
        SELECT c.id
        FROM billing b
        JOIN company c ON c.id = b.company_id
        JOIN website_user w ON w.company_id = c.id AND w.id = c.main_admin_id
        WHERE b.stripe_checkout_session_id = ${sessionId}
          AND LOWER(w.email) = ${identity.email}
          AND w.archived = false
          AND b.status IN ('active', 'trialing')
        LIMIT 1
    `;
    const ready = Boolean(owner && await refreshMembership() === owner.id);
    return NextResponse.json({ ready });
}
