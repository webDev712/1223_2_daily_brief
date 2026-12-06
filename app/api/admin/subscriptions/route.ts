import { NextRequest, NextResponse } from "next/server";
import sql from "@/lib/db";
import { requirePlatformAdmin } from "@/lib/platformAdmin";
import { isValidUuid } from "@/lib/platformHtml";
import { buildStripeIdempotencyKey, getStripeClient } from "@/lib/platformStripe";
import { dispatchPlatformNotification } from "@/lib/platformMailer";
import { ensureBillingExemptSchema } from "@/lib/subscription";

export async function POST(request: NextRequest) {
    const authCheck = await requirePlatformAdmin();
    if (!authCheck.ok) return authCheck.response;

    try {
        const body = await request.json();
        const subscriptionId = typeof body.subscriptionId === "string" ? body.subscriptionId.trim() : "";
        const billingId = typeof body.billingId === "string" ? body.billingId.trim() : "";
        const immediate = body.immediate === true;

        if (!subscriptionId && !billingId) {
            return NextResponse.json(
                { error: "subscriptionId or billingId is required" },
                { status: 400 }
            );
        }
        if (billingId && !isValidUuid(billingId)) {
            return NextResponse.json({ error: "Invalid billingId" }, { status: 400 });
        }

        const existingRows = subscriptionId
            ? await sql`
                  SELECT id, status, cancel_at_period_end
                  FROM billing
                  WHERE stripe_subscription_id = ${subscriptionId}
                  LIMIT 1;
              `
            : await sql`
                  SELECT id, status, cancel_at_period_end
                  FROM billing
                  WHERE id = ${billingId}
                  LIMIT 1;
              `;
        const previousDbState = existingRows[0];

        let stripeSynced = false;
        let stripeWarning: string | null = null;
        let nextStatus = immediate ? "canceled" : "active";
        let cancelAtPeriodEnd = !immediate;
        let alreadyInTargetState = false;

        if (subscriptionId) {
            const stripe = await getStripeClient();
            if (stripe) {
                try {
                    const currentSub = await stripe.subscriptions.retrieve(subscriptionId);
                    if (currentSub.status === "canceled" || currentSub.status === "incomplete_expired") {
                        nextStatus = currentSub.status;
                        cancelAtPeriodEnd = false;
                        alreadyInTargetState = previousDbState?.status === currentSub.status;
                    } else if (!immediate && currentSub.cancel_at_period_end) {
                        nextStatus = currentSub.status;
                        cancelAtPeriodEnd = true;
                        alreadyInTargetState = Boolean(previousDbState?.cancel_at_period_end);
                    } else {
                        const bucket = Math.floor(Date.now() / 15000);
                        if (immediate) {
                            const canceled = await stripe.subscriptions.cancel(
                                subscriptionId,
                                undefined,
                                {
                                    idempotencyKey: buildStripeIdempotencyKey("sub_cancel", [
                                        subscriptionId,
                                        bucket,
                                    ]),
                                }
                            );
                            nextStatus = canceled.status;
                            cancelAtPeriodEnd = false;
                        } else {
                            const updated = await stripe.subscriptions.update(
                                subscriptionId,
                                { cancel_at_period_end: true },
                                {
                                    idempotencyKey: buildStripeIdempotencyKey("sub_cancel_eop", [
                                        subscriptionId,
                                        bucket,
                                    ]),
                                }
                            );
                            nextStatus = updated.status;
                            cancelAtPeriodEnd = Boolean(updated.cancel_at_period_end);
                        }
                    }
                    stripeSynced = true;
                } catch (err: unknown) {
                    const msg = err instanceof Error ? err.message : "Stripe error";
                    return NextResponse.json({ error: `Stripe cancellation failed: ${msg}` }, { status: 502 });
                }
            } else {
                stripeWarning = "Stripe key is not configured; marked canceled locally only.";
                nextStatus = "canceled";
                cancelAtPeriodEnd = false;
                alreadyInTargetState = previousDbState?.status === "canceled";
            }
        } else {
            alreadyInTargetState = immediate
                ? previousDbState?.status === "canceled"
                : Boolean(previousDbState?.cancel_at_period_end);
        }

        if (subscriptionId) {
            await sql`
                UPDATE billing
                SET status = ${nextStatus},
                    cancel_at_period_end = ${cancelAtPeriodEnd},
                    canceled_at = CASE WHEN ${immediate || nextStatus === "canceled"} THEN COALESCE(canceled_at, NOW()) ELSE canceled_at END
                WHERE stripe_subscription_id = ${subscriptionId};
            `;
        } else if (billingId) {
            await sql`
                UPDATE billing
                SET status = ${nextStatus},
                    cancel_at_period_end = ${cancelAtPeriodEnd},
                    canceled_at = CASE WHEN ${immediate || nextStatus === "canceled"} THEN COALESCE(canceled_at, NOW()) ELSE canceled_at END
                WHERE id = ${billingId};
            `;
        }

        if (!alreadyInTargetState) {
            await dispatchPlatformNotification(
                "subscription_canceled",
                `Subscription ${immediate ? "canceled immediately" : "scheduled for cancellation"} by ${authCheck.admin.email}`,
                {
                    SubscriptionId: subscriptionId || billingId,
                    Mode: immediate ? "Immediate" : "At period end",
                    StripeSynced: stripeSynced ? "Yes" : "No (DB only)",
                    Actor: authCheck.admin.email,
                }
            );
        }

        return NextResponse.json({
            success: true,
            status: nextStatus,
            cancel_at_period_end: cancelAtPeriodEnd,
            alreadyInTargetState,
            stripeSynced,
            stripeWarning,
        });
    } catch (error) {
        console.error("Admin subscription cancel error:", error);
        return NextResponse.json({ error: "Failed to cancel subscription" }, { status: 500 });
    }
}

export async function PATCH(request: NextRequest) {
    const authCheck = await requirePlatformAdmin();
    if (!authCheck.ok) return authCheck.response;

    try {
        await ensureBillingExemptSchema();
        const body = await request.json();
        const companyId = typeof body.companyId === "string" ? body.companyId.trim() : "";
        const billingExempt = Boolean(body.billingExempt);

        if (!isValidUuid(companyId)) {
            return NextResponse.json({ error: "Invalid companyId" }, { status: 400 });
        }

        const updated = await sql`
            UPDATE company
            SET billing_exempt = ${billingExempt}
            WHERE id = ${companyId}
            RETURNING id, billing_exempt;
        `;
        if (!updated.length) {
            return NextResponse.json({ error: "Company not found" }, { status: 404 });
        }

        return NextResponse.json({
            success: true,
            companyId: updated[0].id,
            billingExempt: Boolean(updated[0].billing_exempt),
        });
    } catch (error) {
        console.error("Admin company exempt update error:", error);
        return NextResponse.json({ error: "Failed to update company billing exempt flag" }, { status: 500 });
    }
}
