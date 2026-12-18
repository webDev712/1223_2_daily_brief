import { getCurrentUser } from "@/lib/auth";
import sql from "@/lib/db";
import { buildStripeIdempotencyKey, getStripeClient } from "@/lib/platformStripe";
import { getCompanySubscriptionState } from "@/lib/subscription";
import { NextRequest, NextResponse } from "next/server";

export async function GET() {
    try {
        const user = await getCurrentUser();
        if (!user) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const state = await getCompanySubscriptionState(user.company_id);
        return NextResponse.json(
            {
                ...state,
                isOwner: user.id === user.main_admin_id,
            },
            { headers: { "Cache-Control": "no-store" } }
        );
    } catch (error) {
        console.error("Billing GET error:", error);
        return NextResponse.json({ error: "Database error" }, { status: 500 });
    }
}

export async function POST(request: NextRequest) {
    try {
        const user = await getCurrentUser();
        if (!user) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }
        if (user.id !== user.main_admin_id) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }

        const body = await request.json().catch(() => ({}));
        const action = body.action === "resume" ? "resume" : body.action === "cancel" ? "cancel" : "";
        if (!action) {
            return NextResponse.json({ error: "Invalid action" }, { status: 400 });
        }

        const state = await getCompanySubscriptionState(user.company_id);
        if (state.billingExempt) {
            return NextResponse.json({ error: "Company is exempt from billing" }, { status: 400 });
        }

        const stripe = await getStripeClient();

        if (action === "cancel") {
            if (state.status !== "active" && state.status !== "trialing") {
                return NextResponse.json({ error: "No active subscription to cancel" }, { status: 400 });
            }

            if (state.stripeSubscriptionId && stripe) {
                const sub = await stripe.subscriptions.update(
                    state.stripeSubscriptionId,
                    { cancel_at_period_end: true },
                    {
                        idempotencyKey: buildStripeIdempotencyKey("co_sub_cancel", [
                            user.company_id,
                            state.stripeSubscriptionId,
                            Math.floor(Date.now() / 15000),
                        ]),
                    }
                );
                await sql`
                    UPDATE billing
                    SET status = ${sub.status},
                        cancel_at_period_end = ${Boolean(sub.cancel_at_period_end)}
                    WHERE company_id = ${user.company_id}
                      AND stripe_subscription_id = ${state.stripeSubscriptionId};
                `;
            } else {
                await sql`
                    UPDATE billing
                    SET cancel_at_period_end = true
                    WHERE id = (
                        SELECT id
                        FROM billing
                        WHERE company_id = ${user.company_id}
                        ORDER BY date_to DESC NULLS LAST, created_at DESC NULLS LAST
                        LIMIT 1
                    );
                `;
            }

            const nextState = await getCompanySubscriptionState(user.company_id);
            return NextResponse.json({
                ...nextState,
                isOwner: true,
            });
        }

        if (state.cancelAtPeriodEnd && (state.status === "active" || state.status === "trialing")) {
            if (state.stripeSubscriptionId && stripe) {
                const sub = await stripe.subscriptions.update(
                    state.stripeSubscriptionId,
                    { cancel_at_period_end: false },
                    {
                        idempotencyKey: buildStripeIdempotencyKey("co_sub_resume", [
                            user.company_id,
                            state.stripeSubscriptionId,
                            Math.floor(Date.now() / 15000),
                        ]),
                    }
                );
                await sql`
                    UPDATE billing
                    SET status = ${sub.status},
                        cancel_at_period_end = false
                    WHERE company_id = ${user.company_id}
                      AND stripe_subscription_id = ${state.stripeSubscriptionId};
                `;
            } else {
                await sql`
                    UPDATE billing
                    SET cancel_at_period_end = false
                    WHERE id = (
                        SELECT id
                        FROM billing
                        WHERE company_id = ${user.company_id}
                        ORDER BY date_to DESC NULLS LAST, created_at DESC NULLS LAST
                        LIMIT 1
                    );
                `;
            }

            const nextState = await getCompanySubscriptionState(user.company_id);
            return NextResponse.json({
                ...nextState,
                isOwner: true,
            });
        }

        if (!stripe) {
            return NextResponse.json({ error: "Stripe is not configured" }, { status: 503 });
        }

        const planRows = state.planId
            ? await sql`
                  SELECT id, stripe_price_id, COALESCE(trial_days, 0) AS trial_days
                  FROM plan
                  WHERE id = ${state.planId}
                  LIMIT 1;
              `
            : await sql`
                  SELECT id, stripe_price_id, COALESCE(trial_days, 0) AS trial_days
                  FROM plan
                  WHERE COALESCE(is_active, true) = true
                    AND stripe_price_id IS NOT NULL
                  ORDER BY price ASC
                  LIMIT 1;
              `;

        if (!planRows.length || !planRows[0].stripe_price_id) {
            return NextResponse.json({ error: "No active Stripe plan available" }, { status: 400 });
        }

        const origin = request.nextUrl.origin || process.env.NEXTAUTH_URL || "https://dailybrief-web.vercel.app";
        const session = await stripe.checkout.sessions.create(
            {
                mode: "subscription",
                line_items: [{ price: planRows[0].stripe_price_id, quantity: 1 }],
                success_url: `${origin}/settings?section=company`,
                cancel_url: `${origin}/settings?section=company`,
                ...(state.stripeCustomerId
                    ? { customer: state.stripeCustomerId }
                    : { customer_email: user.email }),
                metadata: {
                    renew_company_id: user.company_id,
                    plan_id: String(planRows[0].id),
                    admin_email: user.email,
                },
                subscription_data: {
                    metadata: {
                        renew_company_id: user.company_id,
                        plan_id: String(planRows[0].id),
                        admin_email: user.email,
                    },
                },
            },
            {
                idempotencyKey: buildStripeIdempotencyKey("co_renew", [
                    user.company_id,
                    String(planRows[0].id),
                    String(planRows[0].stripe_price_id),
                    Math.floor(Date.now() / 60000),
                ]),
            }
        );

        return NextResponse.json({ url: session.url });
    } catch (error) {
        console.error("Billing POST error:", error);
        return NextResponse.json({ error: "Failed to update subscription" }, { status: 500 });
    }
}
