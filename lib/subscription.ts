import sql, { pool } from "@/lib/db";

export interface CompanySubscriptionState {
    hasAccess: boolean;
    billingExempt: boolean;
    status: string;
    cancelAtPeriodEnd: boolean;
    dateTo: string | null;
    trialEnd: string | null;
    planId: string | null;
    planName: string | null;
    stripeCustomerId: string | null;
    stripeSubscriptionId: string | null;
}

let billingExemptSchemaPromise: Promise<void> | null = null;

export async function ensureBillingExemptSchema(): Promise<void> {
    if (!billingExemptSchemaPromise) {
        billingExemptSchemaPromise = (async () => {
            const check = await pool.query(`
                SELECT 1
                FROM information_schema.columns
                WHERE table_schema = 'public'
                  AND table_name = 'company'
                  AND column_name = 'billing_exempt'
                LIMIT 1;
            `);
            if (check.rows.length > 0) {
                return;
            }
            const client = await pool.connect();
            try {
                await client.query("BEGIN");
                await client.query("SELECT pg_advisory_xact_lock(20261206)");
                const recheck = await client.query(`
                    SELECT 1
                    FROM information_schema.columns
                    WHERE table_schema = 'public'
                      AND table_name = 'company'
                      AND column_name = 'billing_exempt'
                    LIMIT 1;
                `);
                if (recheck.rows.length === 0) {
                    await client.query(`
                        ALTER TABLE public.company
                            ADD COLUMN IF NOT EXISTS billing_exempt boolean NOT NULL DEFAULT false;
                    `);
                    await client.query(`
                        UPDATE public.company
                        SET billing_exempt = true
                        WHERE LOWER(name) LIKE '%helena%cleaners%'
                           OR EXISTS (
                               SELECT 1
                               FROM public.website_user wu
                               WHERE wu.company_id = company.id
                                 AND LOWER(wu.email) LIKE '%@helenascleaners.com'
                           );
                    `);
                }
                await client.query("COMMIT");
            } catch (err) {
                await client.query("ROLLBACK").catch(() => undefined);
                throw err;
            } finally {
                client.release();
            }
        })().catch((err) => {
            billingExemptSchemaPromise = null;
            throw err;
        });
    }
    return billingExemptSchemaPromise;
}

export async function getCompanySubscriptionState(
    companyId: string
): Promise<CompanySubscriptionState> {
    await ensureBillingExemptSchema();

    const rows = await sql`
        SELECT
            COALESCE(c.billing_exempt, false) AS billing_exempt,
            c.plan_id,
            c.stripe_customer_id,
            p.name AS plan_name,
            b.status AS billing_status,
            COALESCE(b.cancel_at_period_end, false) AS cancel_at_period_end,
            b.date_to::text AS date_to,
            b.trial_end::text AS trial_end,
            b.stripe_subscription_id
        FROM company c
        LEFT JOIN plan p ON p.id = c.plan_id
        LEFT JOIN LATERAL (
            SELECT *
            FROM billing b2
            WHERE b2.company_id = c.id
            ORDER BY b2.date_to DESC NULLS LAST, b2.created_at DESC NULLS LAST
            LIMIT 1
        ) b ON true
        WHERE c.id = ${companyId}
        LIMIT 1;
    `;

    const row = rows[0];
    if (!row) {
        return {
            hasAccess: false,
            billingExempt: false,
            status: "no_subscription",
            cancelAtPeriodEnd: false,
            dateTo: null,
            trialEnd: null,
            planId: null,
            planName: null,
            stripeCustomerId: null,
            stripeSubscriptionId: null,
        };
    }

    const billingExempt = Boolean(row.billing_exempt);
    const rawStatus = row.billing_status ? String(row.billing_status) : "no_subscription";
    const cancelAtPeriodEnd = Boolean(row.cancel_at_period_end);
    const dateTo = row.date_to ? String(row.date_to).slice(0, 10) : null;
    const trialEnd = row.trial_end ? String(row.trial_end) : null;

    const todayIso = new Date().toISOString().slice(0, 10);
    const periodValid = !dateTo || dateTo >= todayIso;
    const trialValid = !trialEnd || new Date(trialEnd).getTime() >= Date.now();

    let hasAccess = false;
    if (billingExempt) {
        hasAccess = true;
    } else if (rawStatus === "active") {
        hasAccess = periodValid;
    } else if (rawStatus === "trialing") {
        hasAccess = trialEnd ? trialValid : periodValid;
    } else if (rawStatus === "canceled") {
        hasAccess = cancelAtPeriodEnd && Boolean(dateTo) && periodValid;
    }

    const displayStatus =
        billingExempt && rawStatus !== "active" && rawStatus !== "trialing"
            ? "exempt"
            : rawStatus;

    return {
        hasAccess,
        billingExempt,
        status: displayStatus,
        cancelAtPeriodEnd,
        dateTo,
        trialEnd: trialEnd ? trialEnd.slice(0, 10) : null,
        planId: row.plan_id ? String(row.plan_id) : null,
        planName: row.plan_name ? String(row.plan_name) : null,
        stripeCustomerId: row.stripe_customer_id ? String(row.stripe_customer_id) : null,
        stripeSubscriptionId: row.stripe_subscription_id ? String(row.stripe_subscription_id) : null,
    };
}
