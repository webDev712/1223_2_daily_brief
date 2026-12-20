import { NextRequest, NextResponse } from 'next/server';
import { getSignupIdentity } from '@/auth';
import sql from '@/lib/db';
import { getAppBaseUrl, isValidEmail, isValidUuid } from '@/lib/platformHtml';
import { buildStripeIdempotencyKey, canStartCheckout, getStripeClient, getStripeConfig } from '@/lib/platformStripe';

export async function POST(request: NextRequest) {
    try {
        const identity = await getSignupIdentity();
        if (!identity) {
            return NextResponse.json({ error: 'Sign in with Google to continue.' }, { status: 401 });
        }
        const normalizedEmail = identity.email;
        const { adminName, companyName, planId } = await request.json();
        const normalizedCompanyName = typeof companyName === 'string' ? companyName.trim() : '';
        const normalizedAdminName = typeof adminName === 'string' ? adminName.trim() : '';
        if (!isValidEmail(normalizedEmail) || !normalizedCompanyName || !normalizedAdminName ||
            normalizedCompanyName.length > 100 || normalizedAdminName.length > 100 ||
            typeof planId !== 'string' || !isValidUuid(planId)) {
            return NextResponse.json({ error: 'Check your company name, name and plan.' }, { status: 400 });
        }

        const existingUser = await sql`
            SELECT id FROM website_user WHERE LOWER(email) = ${normalizedEmail} LIMIT 1;
        `;
        if (existingUser.length > 0) {
            return NextResponse.json(
                { error: 'This Google account is already registered. Sign in again or contact your company administrator.' },
                { status: 409 }
            );
        }

        const config = await getStripeConfig();
        const stripe = canStartCheckout(config) ? await getStripeClient(config.apiKey) : null;
        if (!stripe) {
            return NextResponse.json(
                { error: 'Checkout is currently unavailable. Please try again later.' },
                { status: 503 }
            );
        }

        const plans = await sql`
            SELECT id, name, stripe_price_id, COALESCE(trial_days, 0) AS trial_days
            FROM plan
            WHERE id = ${planId}
              AND COALESCE(is_active, true) = true
            LIMIT 1;
        `;

        if (!plans.length || !plans[0].stripe_price_id) {
            return NextResponse.json(
                { error: 'This plan is unavailable. Please choose another plan.' },
                { status: 400 }
            );
        }

        const trialDays = Math.max(0, Math.floor(Number(plans[0].trial_days || 0)));
        const origin = new URL(getAppBaseUrl()).origin;
        const stripeIdempotencyKey = buildStripeIdempotencyKey('checkout', [
            normalizedEmail, planId, plans[0].stripe_price_id, normalizedCompanyName,
            normalizedAdminName, trialDays, origin, Math.floor(Date.now() / 60000),
        ]);

        const session = await stripe.checkout.sessions.create(
            {
                mode: 'subscription',

                line_items: [
                    {
                        price: plans[0].stripe_price_id,
                        quantity: 1,
                    },
                ],

                success_url:
                    `${origin}/landing?checkout=success&session_id={CHECKOUT_SESSION_ID}`,

                cancel_url: `${origin}/landing?checkout=canceled&plan=${encodeURIComponent(planId)}`,

                customer_email: normalizedEmail,

                metadata: {
                    company_name: normalizedCompanyName,
                    admin_email: normalizedEmail,
                    admin_name: normalizedAdminName,
                    plan_id: planId,
                },

                subscription_data: {
                    ...(trialDays > 0 ? { trial_period_days: trialDays } : {}),
                    metadata: {
                        company_name: normalizedCompanyName,
                        admin_email: normalizedEmail,
                        admin_name: normalizedAdminName,
                        plan_id: planId,
                    },
                },
            },
            { idempotencyKey: stripeIdempotencyKey }
        );

        return NextResponse.json({
            url: session.url,
        });

    } catch (error) {
        console.error('Stripe Checkout error:', error);

        return NextResponse.json(
            { error: 'Could not open the payment page. Please try again.' },
            { status: 500 }
        );
    }
}