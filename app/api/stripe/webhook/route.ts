import { pool } from '@/lib/db';
import {
    ensureStripeIdempotencySchema,
    getStripeClient,
    getStripeConfig,
} from '@/lib/platformStripe';
import { dispatchPlatformNotification } from '@/lib/platformMailer';
import { NextRequest, NextResponse } from 'next/server';
import Stripe from 'stripe';

interface QueuedNotification {
    eventType: 'company_created' | 'subscription_paid' | 'invoice_paid' | 'payment_failed' | 'subscription_canceled';
    title: string;
    details: Record<string, string | number | boolean | null | undefined>;
}

function extractSubscriptionIdFromInvoice(invoice: Stripe.Invoice): string | null {
    const legacy = (invoice as Stripe.Invoice & { subscription?: string | { id?: string } | null }).subscription;
    if (typeof legacy === 'string' && legacy) return legacy;
    if (legacy && typeof legacy === 'object' && legacy.id) return legacy.id;

    const nested = (
        invoice as Stripe.Invoice & {
            parent?: {
                subscription_details?: {
                    subscription?: string | { id?: string } | null;
                } | null;
            } | null;
        }
    ).parent?.subscription_details?.subscription;
    if (typeof nested === 'string' && nested) return nested;
    if (nested && typeof nested === 'object' && nested.id) return nested.id;
    return null;
}

export async function POST(request: NextRequest) {
    const body = await request.text();
    const signature = request.headers.get('stripe-signature');

    if (!signature) {
        return NextResponse.json(
            { error: 'Missing stripe-signature' },
            { status: 400 }
        );
    }

    const stripeConfig = await getStripeConfig();
    const stripe = await getStripeClient();
    if (!stripe || !stripeConfig.webhookSecret) {
        return NextResponse.json(
            { error: 'Stripe webhook is not configured' },
            { status: 503 }
        );
    }

    let event: Stripe.Event;

    try {
        event = stripe.webhooks.constructEvent(
            body,
            signature,
            stripeConfig.webhookSecret
        );
    } catch (error) {
        console.error('Stripe webhook signature verification failed:', error);
        return NextResponse.json(
            { error: 'Invalid signature' },
            { status: 400 }
        );
    }

    await ensureStripeIdempotencySchema();

    const notifications: QueuedNotification[] = [];
    const client = await pool.connect();

    try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1));', [event.id]);

        const existingEvent = await client.query(
            'SELECT processed_at FROM stripe_webhook_events WHERE event_id = $1 LIMIT 1;',
            [event.id]
        );
        if (existingEvent.rows.length > 0 && existingEvent.rows[0].processed_at) {
            await client.query('COMMIT');
            return NextResponse.json({ received: true, deduplicated: true });
        }

        await client.query(
            `INSERT INTO stripe_webhook_events (event_id, event_type)
             VALUES ($1, $2)
             ON CONFLICT (event_id) DO NOTHING;`,
            [event.id, event.type]
        );

        const eventCreated = Number(event.created || 0);

        switch (event.type) {
            case 'checkout.session.completed': {
                const session = event.data.object as Stripe.Checkout.Session;
                const renewCompanyId = session.metadata?.renew_company_id?.trim();
                const companyName = session.metadata?.company_name?.trim();
                const adminEmail = session.metadata?.admin_email?.trim().toLowerCase();
                const adminName = session.metadata?.admin_name?.trim();
                const planId = session.metadata?.plan_id?.trim();
                const stripeCustomerId =
                    typeof session.customer === 'string'
                        ? session.customer
                        : session.customer?.id ?? null;
                const stripeSubscriptionId =
                    typeof session.subscription === 'string'
                        ? session.subscription
                        : session.subscription?.id ?? null;

                if (
                    session.payment_status &&
                    session.payment_status !== 'paid' &&
                    session.payment_status !== 'no_payment_required'
                ) {
                    break;
                }

                await client.query('SELECT pg_advisory_xact_lock(hashtext($1));', [session.id]);

                const txBillingCheck = await client.query(
                    'SELECT id FROM billing WHERE stripe_checkout_session_id = $1 LIMIT 1;',
                    [session.id]
                );
                if (txBillingCheck.rows.length > 0) {
                    break;
                }

                if (renewCompanyId && planId) {
                    const compRes = await client.query(
                        `UPDATE company
                         SET plan_id = $1,
                             stripe_customer_id = COALESCE($2, stripe_customer_id)
                         WHERE id = $3
                         RETURNING id, name;`,
                        [planId, stripeCustomerId, renewCompanyId]
                    );
                    if (compRes.rows.length > 0) {
                        const planRes = await client.query(
                            `SELECT name, price, stripe_price_id, COALESCE(billing_interval, 'month') AS billing_interval FROM plan WHERE id = $1 LIMIT 1;`,
                            [planId]
                        );
                        const priceId = planRes.rows[0]?.stripe_price_id || null;
                        const billingInterval = planRes.rows[0]?.billing_interval === 'year' ? 'year' : 'month';
                        const amountCents =
                            session.amount_total !== null && session.amount_total !== undefined
                                ? session.amount_total
                                : planRes.rows[0]?.price
                                ? Math.round(Number(planRes.rows[0].price) * 100)
                                : null;

                        await client.query(
                            `INSERT INTO billing (
                                company_id, plan_id, date_from, date_to,
                                stripe_subscription_id, stripe_price_id, stripe_checkout_session_id,
                                status, cancel_at_period_end, amount_cents, currency, last_stripe_event_created
                            )
                            VALUES (
                                $1, $2, CURRENT_DATE,
                                CASE WHEN $8 = 'year' THEN CURRENT_DATE + INTERVAL '1 year' ELSE CURRENT_DATE + INTERVAL '1 month' END,
                                $3, $4, $5, 'active', false, $6, $7, $9
                            )
                            ON CONFLICT (stripe_checkout_session_id) DO NOTHING;`,
                            [
                                renewCompanyId,
                                planId,
                                stripeSubscriptionId,
                                priceId,
                                session.id,
                                amountCents,
                                session.currency || 'usd',
                                billingInterval,
                                eventCreated,
                            ]
                        );

                        notifications.push({
                            eventType: 'subscription_paid',
                            title: `Subscription renewed: ${compRes.rows[0].name}`,
                            details: {
                                Company: compRes.rows[0].name,
                                Plan: planRes.rows[0]?.name || planId,
                                Subscription: stripeSubscriptionId || '—',
                            },
                        });
                    }
                    break;
                }

                if (!companyName || !adminEmail || !adminName || !planId) {
                    console.error('Missing checkout metadata');
                    break;
                }

                const existingUserCheck = await client.query(
                    'SELECT id, company_id FROM website_user WHERE LOWER(email) = LOWER($1) LIMIT 1;',
                    [adminEmail]
                );
                if (existingUserCheck.rows.length > 0) {
                    break;
                }

                const companyRes = await client.query(
                    `INSERT INTO company (name, plan_id, stripe_customer_id, created_at)
                     VALUES ($1, $2, $3, NOW())
                     RETURNING id;`,
                    [companyName, planId, stripeCustomerId]
                );
                const createdCompanyId = companyRes.rows[0].id;

                const deptRes = await client.query(
                    `INSERT INTO department (name, is_main, company_id)
                     VALUES ($1, true, $2)
                     RETURNING id;`,
                    ['Operations', createdCompanyId]
                );

                const roleRes = await client.query(
                    `INSERT INTO role (name, company_id, permissions)
                     VALUES ('Manager', $1, $2::jsonb)
                     RETURNING id;`,
                    [
                        createdCompanyId,
                        '{"see_brief": true, "update_brief": true, "handoff_brief": true, "see_all_briefs": true, "see_dashboard": true, "see_briefs_history": true, "see_reports_page": true, "edit_reports": true, "see_team_roles": true, "archive_give_access_users": true, "add_users": true, "add_roles": true, "see_profile_settings": true, "edit_profile_settings": true, "see_app_settings": true, "edit_app_settings": true, "see_production_dashboard": true, "send_messages_to_all": true, "see_other_employees_messages": true, "see_action_tracker": true, "edit_action_tracker": true, "add_actions_to_io": true }',
                    ]
                );

                const adminRes = await client.query(
                    `INSERT INTO website_user (email, name, role_id, user_role, archived, department_id, company_id)
                     VALUES ($1, $2, $3, 'Manager', FALSE, $4, $5)
                     RETURNING id;`,
                    [adminEmail, adminName, roleRes.rows[0].id, deptRes.rows[0].id, createdCompanyId]
                );

                await client.query(
                    `UPDATE company SET main_admin_id = $1 WHERE id = $2;`,
                    [adminRes.rows[0].id, createdCompanyId]
                );

                const planRes = await client.query(
                    `SELECT name, price, stripe_price_id, COALESCE(billing_interval, 'month') AS billing_interval, COALESCE(trial_days, 0) AS trial_days FROM plan WHERE id = $1 LIMIT 1;`,
                    [planId]
                );
                const planName = planRes.rows[0]?.name || planId;
                const priceId = planRes.rows[0]?.stripe_price_id || null;
                const billingInterval = planRes.rows[0]?.billing_interval === 'year' ? 'year' : 'month';
                const trialDays = Math.max(0, Number(planRes.rows[0]?.trial_days || 0));
                const billingStatus = trialDays > 0 ? 'trialing' : 'active';
                const trialEndIso = trialDays > 0
                    ? new Date(Date.now() + trialDays * 86400 * 1000).toISOString()
                    : null;
                const amountCents =
                    session.amount_total !== null && session.amount_total !== undefined
                        ? session.amount_total
                        : trialDays > 0
                        ? 0
                        : planRes.rows[0]?.price
                        ? Math.round(Number(planRes.rows[0].price) * 100)
                        : null;

                await client.query(
                    `INSERT INTO billing (
                        company_id,
                        plan_id,
                        date_from,
                        date_to,
                        stripe_subscription_id,
                        stripe_price_id,
                        stripe_checkout_session_id,
                        status,
                        trial_end,
                        amount_cents,
                        currency,
                        last_stripe_event_created
                    )
                    VALUES (
                        $1,
                        $2,
                        CURRENT_DATE,
                        CASE
                            WHEN $8 > 0 THEN CURRENT_DATE + ($8 * INTERVAL '1 day')
                            WHEN $12 = 'year' THEN CURRENT_DATE + INTERVAL '1 year'
                            ELSE CURRENT_DATE + INTERVAL '1 month'
                        END,
                        $3,
                        $4,
                        $5,
                        $9,
                        $10::timestamptz,
                        $6,
                        $7,
                        $11
                    )
                    ON CONFLICT (stripe_checkout_session_id) DO NOTHING;`,
                    [
                        createdCompanyId,
                        planId,
                        stripeSubscriptionId,
                        priceId,
                        session.id,
                        amountCents,
                        session.currency || 'usd',
                        trialDays,
                        billingStatus,
                        trialEndIso,
                        eventCreated,
                        billingInterval,
                    ]
                );

                notifications.push({
                    eventType: 'company_created',
                    title: `New company registered: ${companyName}`,
                    details: {
                        Company: companyName,
                        Admin: `${adminName} (${adminEmail})`,
                        Plan: planName,
                        Amount: session.amount_total ? `$${(session.amount_total / 100).toFixed(2)}` : '—',
                        Subscription: stripeSubscriptionId || '—',
                    },
                });
                notifications.push({
                    eventType: 'subscription_paid',
                    title: `New subscription paid: ${companyName}`,
                    details: {
                        Company: companyName,
                        Plan: planName,
                        AdminEmail: adminEmail,
                        Amount: session.amount_total ? `$${(session.amount_total / 100).toFixed(2)}` : '—',
                    },
                });
                break;
            }

            case 'invoice.paid': {
                const invoice = event.data.object as Stripe.Invoice;
                const subId = extractSubscriptionIdFromInvoice(invoice);
                if (subId) {
                    const linePeriod = invoice.lines?.data?.[0]?.period;
                    const dateFrom = linePeriod?.start ? new Date(linePeriod.start * 1000).toISOString().slice(0, 10) : null;
                    const dateTo = linePeriod?.end ? new Date(linePeriod.end * 1000).toISOString().slice(0, 10) : null;
                    await client.query(
                        `UPDATE billing
                         SET status = 'active',
                             amount_cents = COALESCE($1, amount_cents),
                             currency = COALESCE($2, currency),
                             date_from = COALESCE($3::date, date_from),
                             date_to = COALESCE($4::date, date_to),
                             last_stripe_event_created = GREATEST(COALESCE(last_stripe_event_created, 0), $5)
                         WHERE stripe_subscription_id = $6
                           AND COALESCE(last_stripe_event_created, 0) <= $5
                           AND status <> 'canceled';`,
                        [
                            invoice.amount_paid ?? null,
                            invoice.currency ?? null,
                            dateFrom,
                            dateTo,
                            eventCreated,
                            subId,
                        ]
                    );
                }
                notifications.push({
                    eventType: 'invoice_paid',
                    title: `Invoice paid (${invoice.customer_email || invoice.id})`,
                    details: {
                        InvoiceId: invoice.id,
                        CustomerEmail: invoice.customer_email || '—',
                        AmountPaid: `$${((invoice.amount_paid || 0) / 100).toFixed(2)}`,
                        SubscriptionId: subId || '—',
                    },
                });
                break;
            }

            case 'invoice.payment_failed': {
                const invoice = event.data.object as Stripe.Invoice;
                const subId = extractSubscriptionIdFromInvoice(invoice);
                if (subId) {
                    await client.query(
                        `UPDATE billing
                         SET status = 'past_due',
                             last_stripe_event_created = GREATEST(COALESCE(last_stripe_event_created, 0), $1)
                         WHERE stripe_subscription_id = $2
                           AND COALESCE(last_stripe_event_created, 0) <= $1
                           AND status <> 'canceled';`,
                        [eventCreated, subId]
                    );
                }
                notifications.push({
                    eventType: 'payment_failed',
                    title: `Payment failed for ${invoice.customer_email || invoice.id}`,
                    details: {
                        InvoiceId: invoice.id,
                        CustomerEmail: invoice.customer_email || '—',
                        AmountDue: `$${((invoice.amount_due || 0) / 100).toFixed(2)}`,
                        SubscriptionId: subId || '—',
                    },
                });
                break;
            }

            case 'customer.subscription.updated': {
                const sub = event.data.object as Stripe.Subscription;
                const firstItem = sub.items?.data?.[0] as
                    | (Stripe.SubscriptionItem & { current_period_start?: number; current_period_end?: number })
                    | undefined;
                const legacySub = sub as Stripe.Subscription & {
                    current_period_start?: number;
                    current_period_end?: number;
                };
                const periodStart = firstItem?.current_period_start ?? legacySub.current_period_start;
                const periodEnd = firstItem?.current_period_end ?? legacySub.current_period_end;
                const dateFrom = periodStart
                    ? new Date(periodStart * 1000).toISOString().slice(0, 10)
                    : null;
                const dateTo = periodEnd
                    ? new Date(periodEnd * 1000).toISOString().slice(0, 10)
                    : null;
                await client.query(
                    `UPDATE billing
                     SET status = $1,
                         cancel_at_period_end = $2,
                         canceled_at = $3::timestamptz,
                         trial_end = $4::timestamptz,
                         date_from = COALESCE($5::date, date_from),
                         date_to = COALESCE($6::date, date_to),
                         last_stripe_event_created = GREATEST(COALESCE(last_stripe_event_created, 0), $7)
                     WHERE stripe_subscription_id = $8
                       AND COALESCE(last_stripe_event_created, 0) <= $7;`,
                    [
                        sub.status,
                        Boolean(sub.cancel_at_period_end),
                        sub.canceled_at ? new Date(sub.canceled_at * 1000).toISOString() : null,
                        sub.trial_end ? new Date(sub.trial_end * 1000).toISOString() : null,
                        dateFrom,
                        dateTo,
                        eventCreated,
                        sub.id,
                    ]
                );
                break;
            }

            case 'customer.subscription.deleted': {
                const sub = event.data.object as Stripe.Subscription;
                const upd = await client.query(
                    `UPDATE billing
                     SET status = 'canceled',
                         cancel_at_period_end = false,
                         canceled_at = COALESCE(canceled_at, NOW()),
                         last_stripe_event_created = GREATEST(COALESCE(last_stripe_event_created, 0), $1)
                     WHERE stripe_subscription_id = $2
                       AND COALESCE(last_stripe_event_created, 0) <= $1
                       AND status <> 'canceled'
                     RETURNING id;`,
                    [eventCreated, sub.id]
                );
                if (upd.rows.length > 0) {
                    notifications.push({
                        eventType: 'subscription_canceled',
                        title: `Subscription canceled (${sub.id})`,
                        details: {
                            SubscriptionId: sub.id,
                            CustomerId: typeof sub.customer === 'string' ? sub.customer : sub.customer?.id || '—',
                            Status: sub.status,
                        },
                    });
                }
                break;
            }
        }

        await client.query(
            'UPDATE stripe_webhook_events SET processed_at = NOW() WHERE event_id = $1;',
            [event.id]
        );
        await client.query('COMMIT');
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('Stripe webhook processing error:', error);
        return NextResponse.json({ error: 'Webhook processing failed' }, { status: 500 });
    } finally {
        client.release();
    }

    for (const n of notifications) {
        await dispatchPlatformNotification(n.eventType, n.title, n.details);
    }

    return NextResponse.json({ received: true });
}
