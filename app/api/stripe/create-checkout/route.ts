import { NextRequest, NextResponse } from 'next/server';
import sql from '@/lib/db';
import { isValidEmail } from '@/lib/platformHtml';
import { buildStripeIdempotencyKey, getStripeClient } from '@/lib/platformStripe';

export async function POST(request: NextRequest) {
    try {
        const {
            email,
            adminName,
            companyName,
            planId,
            idempotencyKey: clientKey,
        } = await request.json();

        if (!email || !adminName || !companyName || !planId) {
            return NextResponse.json(
                { error: 'Email, admin name, company name and plan are required' },
                { status: 400 }
            );
        }

        const normalizedEmail = String(email).trim().toLowerCase();
        if (!isValidEmail(normalizedEmail)) {
            return NextResponse.json(
                { error: 'Valid email is required' },
                { status: 400 }
            );
        }

        const existingUser = await sql`
            SELECT id FROM website_user WHERE LOWER(email) = ${normalizedEmail} LIMIT 1;
        `;
        if (existingUser.length > 0) {
            return NextResponse.json(
                { error: 'An account with this email already exists' },
                { status: 409 }
            );
        }

        const stripe = await getStripeClient();
        if (!stripe) {
            return NextResponse.json(
                { error: 'Stripe is not configured' },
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
                { error: 'Selected plan is unavailable or missing Stripe price' },
                { status: 400 }
            );
        }

        const trialDays = Math.max(0, Math.floor(Number(plans[0].trial_days || 0)));
        const origin = request.nextUrl.origin || process.env.NEXTAUTH_URL || 'https://dailybrief-web.vercel.app';
        const normalizedCompanyName = String(companyName).trim();
        const normalizedAdminName = String(adminName).trim();
        const bucket = Math.floor(Date.now() / 60000);
        const stripeIdempotencyKey =
            typeof clientKey === 'string' && /^[a-zA-Z0-9_-]{8,128}$/.test(clientKey.trim())
                ? clientKey.trim()
                : buildStripeIdempotencyKey('checkout', [
                      normalizedEmail,
                      planId,
                      plans[0].stripe_price_id,
                      normalizedCompanyName,
                      normalizedAdminName,
                      trialDays,
                      bucket,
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
                    `${origin}/landing?message=${encodeURIComponent(
                        'Success! Now you can log in to your account.'
                    )}`,

                cancel_url: `${origin}/landing`,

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
            { error: 'Failed to create checkout session' },
            { status: 500 }
        );
    }
}