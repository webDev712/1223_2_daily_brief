import { NextRequest, NextResponse } from "next/server";
import sql from "@/lib/db";
import { getStripeClient } from "@/lib/platformStripe";

export async function GET(request: NextRequest) {
    const sessionId = (request.nextUrl.searchParams.get("session_id") || "").trim();
    if (!/^cs_[a-zA-Z0-9_]{8,200}$/.test(sessionId)) {
        return NextResponse.json({ error: "Invalid session_id" }, { status: 400 });
    }

    const stripe = await getStripeClient();
    if (!stripe) {
        return NextResponse.json({ error: "Stripe is not configured" }, { status: 503 });
    }

    try {
        const session = await stripe.checkout.sessions.retrieve(sessionId);
        const paid =
            session.status === "complete" ||
            session.payment_status === "paid" ||
            session.payment_status === "no_payment_required";

        const ownerEmail = (
            session.metadata?.admin_email ||
            session.customer_email ||
            session.customer_details?.email ||
            ""
        )
            .trim()
            .toLowerCase();
        let companyName = (session.metadata?.company_name || "").trim();
        const adminName = (session.metadata?.admin_name || "").trim();
        const planId = (session.metadata?.plan_id || "").trim();

        let companyCreated = false;
        if (paid) {
            const billingRows = await sql`
                SELECT c.name AS company_name
                FROM billing b
                JOIN company c ON c.id = b.company_id
                WHERE b.stripe_checkout_session_id = ${sessionId}
                LIMIT 1;
            `;
            if (billingRows.length > 0) {
                companyCreated = true;
                if (!companyName && billingRows[0].company_name) {
                    companyName = String(billingRows[0].company_name);
                }
            } else if (ownerEmail) {
                const userRows = await sql`
                    SELECT c.name AS company_name
                    FROM website_user wu
                    JOIN company c ON c.id = wu.company_id
                    WHERE LOWER(wu.email) = ${ownerEmail}
                      AND wu.archived = false
                    LIMIT 1;
                `;
                if (userRows.length > 0) {
                    companyCreated = true;
                    if (!companyName && userRows[0].company_name) {
                        companyName = String(userRows[0].company_name);
                    }
                }
            }
        }

        let planName = "";
        if (planId) {
            const planRows = await sql`
                SELECT name FROM plan WHERE id = ${planId} LIMIT 1;
            `;
            if (planRows[0]?.name) {
                planName = String(planRows[0].name);
            }
        }

        return NextResponse.json({
            paid,
            companyCreated,
            companyName,
            ownerEmail,
            adminName,
            planName,
        });
    } catch (error) {
        console.error("Failed to verify Stripe checkout session:", error);
        return NextResponse.json(
            { error: "Unable to verify checkout session" },
            { status: 500 }
        );
    }
}
