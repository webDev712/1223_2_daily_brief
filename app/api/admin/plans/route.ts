import { NextRequest, NextResponse } from "next/server";
import sql from "@/lib/db";
import { requirePlatformAdmin } from "@/lib/platformAdmin";
import { isValidUuid } from "@/lib/platformHtml";
import { buildStripeIdempotencyKey, getStripeClient } from "@/lib/platformStripe";

async function findOrCreateStripePrice(
    stripe: NonNullable<Awaited<ReturnType<typeof getStripeClient>>>,
    productId: string,
    unitAmount: number,
    billingInterval: "month" | "year",
    idempotencySalt: string
) {
    const existingPrices = await stripe.prices.list({
        product: productId,
        active: true,
        limit: 100,
    });
    const matched = existingPrices.data.find(
        (p) =>
            p.unit_amount === unitAmount &&
            p.currency.toLowerCase() === "usd" &&
            p.recurring?.interval === billingInterval
    );
    if (matched) {
        return matched;
    }
    return stripe.prices.create(
        {
            product: productId,
            unit_amount: unitAmount,
            currency: "usd",
            recurring: { interval: billingInterval },
        },
        {
            idempotencyKey: buildStripeIdempotencyKey("plan_price", [
                productId,
                unitAmount,
                billingInterval,
                idempotencySalt,
            ]),
        }
    );
}

async function syncPlanRecordToStripe(
    stripe: NonNullable<Awaited<ReturnType<typeof getStripeClient>>>,
    params: {
        id: string;
        name: string;
        price: number;
        maxUsers: number;
        isActive: boolean;
        billingInterval: "month" | "year";
        stripePriceId: string | null;
        stripeProductId: string | null;
    }
): Promise<{ stripePriceId: string | null; stripeProductId: string | null }> {
    let { stripePriceId, stripeProductId } = params;

    if (!stripeProductId && stripePriceId) {
        const retrievedPrice = await stripe.prices.retrieve(stripePriceId).catch(() => null);
        if (retrievedPrice) {
            stripeProductId =
                typeof retrievedPrice.product === "string"
                    ? retrievedPrice.product
                    : retrievedPrice.product?.id ?? null;
        } else {
            stripePriceId = null;
        }
    }

    const bucket = Math.floor(Date.now() / 15000);
    if (stripeProductId) {
        try {
            await stripe.products.update(
                stripeProductId,
                {
                    name: params.name,
                    active: params.isActive,
                    metadata: { max_users: String(params.maxUsers) },
                },
                {
                    idempotencyKey: buildStripeIdempotencyKey("plan_prod_upd", [
                        params.id,
                        stripeProductId,
                        params.name,
                        params.isActive,
                        params.maxUsers,
                        bucket,
                    ]),
                }
            );
        } catch {
            stripeProductId = null;
            stripePriceId = null;
        }
    }

    if (!stripeProductId) {
        const product = await stripe.products.create(
            {
                name: params.name,
                active: params.isActive,
                metadata: { max_users: String(params.maxUsers) },
            },
            {
                idempotencyKey: buildStripeIdempotencyKey("plan_prod_patch", [
                    params.id,
                    params.name,
                    params.maxUsers,
                    bucket,
                ]),
            }
        );
        stripeProductId = product.id;
    }

    const targetAmount = Math.round(params.price * 100);
    let priceMatchesCurrent = false;
    if (stripePriceId) {
        const currentPriceObj = await stripe.prices.retrieve(stripePriceId).catch(() => null);
        if (
            currentPriceObj &&
            currentPriceObj.active &&
            currentPriceObj.unit_amount === targetAmount &&
            currentPriceObj.currency.toLowerCase() === "usd" &&
            currentPriceObj.recurring?.interval === params.billingInterval &&
            (typeof currentPriceObj.product === "string"
                ? currentPriceObj.product === stripeProductId
                : currentPriceObj.product?.id === stripeProductId)
        ) {
            priceMatchesCurrent = true;
        }
    }

    if (!priceMatchesCurrent && stripeProductId) {
        const oldPriceId = stripePriceId;
        const newPrice = await findOrCreateStripePrice(
            stripe,
            stripeProductId,
            targetAmount,
            params.billingInterval,
            `${params.id}:${bucket}`
        );
        stripePriceId = newPrice.id;
        if (oldPriceId && oldPriceId !== newPrice.id) {
            await stripe.prices.update(oldPriceId, { active: false }).catch(() => {});
        }
    }

    return { stripePriceId, stripeProductId };
}

export async function GET() {
    const authCheck = await requirePlatformAdmin();
    if (!authCheck.ok) return authCheck.response;

    try {
        const plans = await sql`
            SELECT
                p.*,
                (SELECT COUNT(*)::int FROM company c WHERE c.plan_id = p.id) AS companies_count
            FROM plan p
            ORDER BY p.price ASC NULLS LAST, p.name ASC;
        `;

        const stripe = await getStripeClient();
        if (!stripe) {
            return NextResponse.json(
                plans.map((p: any) => ({ ...p, stripe_sync_status: "no_stripe_key" })),
                { headers: { "Cache-Control": "no-store" } }
            );
        }

        const checked = await Promise.all(
            plans.map(async (p: any) => {
                if (!p.stripe_price_id) {
                    return { ...p, stripe_sync_status: "missing_in_stripe" };
                }
                try {
                    const priceObj = await stripe.prices.retrieve(String(p.stripe_price_id));
                    return {
                        ...p,
                        stripe_sync_status: priceObj.active ? "synced" : "missing_in_stripe",
                    };
                } catch (err: unknown) {
                    const anyErr = err as { statusCode?: number; type?: string };
                    if (
                        anyErr?.statusCode === 401 ||
                        anyErr?.statusCode === 403 ||
                        anyErr?.type === "StripePermissionError" ||
                        anyErr?.type === "StripeAuthenticationError"
                    ) {
                        return { ...p, stripe_sync_status: "no_stripe_key" };
                    }
                    return { ...p, stripe_sync_status: "missing_in_stripe" };
                }
            })
        );

        return NextResponse.json(checked, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
        console.error("Admin plans GET error:", error);
        return NextResponse.json({ error: "Failed to load plans" }, { status: 500 });
    }
}

export async function POST(request: NextRequest) {
    const authCheck = await requirePlatformAdmin();
    if (!authCheck.ok) return authCheck.response;

    try {
        const body = await request.json();
        const name = String(body.name || "").trim();
        const price = Number(body.price);
        const maxUsers = Number(body.max_users);
        const trialDays = Math.max(0, Math.min(365, Math.floor(Number(body.trial_days || 0))));
        const billingInterval = body.billing_interval === "year" ? "year" : "month";
        const additionalFeatures: string[] | null = Array.isArray(body.additional_features)
            ? body.additional_features.map((f: unknown) => String(f).trim()).filter(Boolean)
            : null;
        let stripePriceId = typeof body.stripe_price_id === "string" ? body.stripe_price_id.trim() || null : null;
        let stripeProductId = typeof body.stripe_product_id === "string" ? body.stripe_product_id.trim() || null : null;
        const syncWithStripe = body.syncWithStripe !== false;

        if (!name || !Number.isFinite(price) || price < 0 || !Number.isFinite(maxUsers) || maxUsers < 1) {
            return NextResponse.json(
                { error: "Valid plan name, price, and max_users are required" },
                { status: 400 }
            );
        }

        let stripeWarning: string | null = null;
        if (syncWithStripe && !stripePriceId) {
            const stripe = await getStripeClient();
            if (stripe) {
                try {
                    const bucket = Math.floor(Date.now() / 15000);
                    const product = stripeProductId
                        ? await stripe.products.retrieve(stripeProductId)
                        : await stripe.products.create(
                              {
                                  name,
                                  metadata: { max_users: String(maxUsers) },
                              },
                              {
                                  idempotencyKey: buildStripeIdempotencyKey("plan_prod_create", [
                                      name.toLowerCase(),
                                      maxUsers,
                                      billingInterval,
                                      bucket,
                                  ]),
                              }
                          );
                    stripeProductId = product.id;

                    const createdPrice = await findOrCreateStripePrice(
                        stripe,
                        product.id,
                        Math.round(price * 100),
                        billingInterval,
                        String(bucket)
                    );
                    stripePriceId = createdPrice.id;
                } catch (err: unknown) {
                    stripeWarning = err instanceof Error ? err.message : "Failed to sync plan with Stripe";
                }
            } else {
                stripeWarning = "Stripe key is not configured; plan saved in DB only.";
            }
        }

        if (stripePriceId) {
            const existingByStripe = await sql`
                SELECT * FROM plan
                WHERE stripe_price_id = ${stripePriceId}
                  AND LOWER(name) = LOWER(${name})
                LIMIT 1;
            `;
            if (existingByStripe.length > 0) {
                return NextResponse.json({
                    plan: existingByStripe[0],
                    stripeWarning,
                    deduplicated: true,
                });
            }
        }

        const inserted = await sql`
            INSERT INTO plan (name, price, max_users, additional_features, stripe_price_id, stripe_product_id, is_active, billing_interval, trial_days)
            VALUES (${name}, ${price}, ${maxUsers}, ${additionalFeatures}, ${stripePriceId}, ${stripeProductId}, true, ${billingInterval}, ${trialDays})
            RETURNING *;
        `;

        return NextResponse.json({
            plan: inserted[0],
            stripeWarning,
        });
    } catch (error) {
        console.error("Admin plans POST error:", error);
        return NextResponse.json({ error: "Failed to create plan" }, { status: 500 });
    }
}

export async function PATCH(request: NextRequest) {
    const authCheck = await requirePlatformAdmin();
    if (!authCheck.ok) return authCheck.response;

    try {
        const body = await request.json();
        const id = String(body.id || "").trim();
        if (!isValidUuid(id)) {
            return NextResponse.json({ error: "Invalid plan id" }, { status: 400 });
        }

        const existing = await sql`SELECT * FROM plan WHERE id = ${id} LIMIT 1;`;
        if (!existing.length) {
            return NextResponse.json({ error: "Plan not found" }, { status: 404 });
        }
        const current = existing[0];

        const name = body.name !== undefined ? String(body.name).trim() : current.name;
        const price = body.price !== undefined ? Number(body.price) : Number(current.price);
        const maxUsers = body.max_users !== undefined ? Number(body.max_users) : Number(current.max_users);
        const trialDays =
            body.trial_days !== undefined
                ? Math.max(0, Math.min(365, Math.floor(Number(body.trial_days || 0))))
                : Number(current.trial_days ?? 0);
        const isActive = body.is_active !== undefined ? Boolean(body.is_active) : Boolean(current.is_active ?? true);
        const billingInterval =
            body.billing_interval === "year" || body.billing_interval === "month"
                ? body.billing_interval
                : current.billing_interval || "month";
        const additionalFeatures: string[] | null =
            body.additional_features !== undefined
                ? Array.isArray(body.additional_features)
                    ? body.additional_features.map((f: unknown) => String(f).trim()).filter(Boolean)
                    : null
                : current.additional_features;

        let stripePriceId: string | null =
            body.stripe_price_id !== undefined
                ? String(body.stripe_price_id || "").trim() || null
                : current.stripe_price_id;
        let stripeProductId: string | null =
            body.stripe_product_id !== undefined
                ? String(body.stripe_product_id || "").trim() || null
                : current.stripe_product_id;

        let stripeWarning: string | null = null;
        if (body.syncWithStripe === true) {
            const stripe = await getStripeClient();
            if (stripe) {
                try {
                    const synced = await syncPlanRecordToStripe(stripe, {
                        id,
                        name,
                        price,
                        maxUsers,
                        isActive,
                        billingInterval,
                        stripePriceId,
                        stripeProductId,
                    });
                    stripePriceId = synced.stripePriceId;
                    stripeProductId = synced.stripeProductId;
                } catch (err: unknown) {
                    stripeWarning = err instanceof Error ? err.message : "Failed to sync plan with Stripe";
                }
            } else {
                stripeWarning = "Stripe key is not configured; plan updated in DB only.";
            }
        }

        const updated = await sql`
            UPDATE plan
            SET name = ${name},
                price = ${price},
                max_users = ${maxUsers},
                additional_features = ${additionalFeatures},
                stripe_price_id = ${stripePriceId},
                stripe_product_id = ${stripeProductId},
                is_active = ${isActive},
                billing_interval = ${billingInterval},
                trial_days = ${trialDays}
            WHERE id = ${id}
            RETURNING *;
        `;

        return NextResponse.json({
            plan: updated[0],
            stripeWarning,
        });
    } catch (error) {
        console.error("Admin plans PATCH error:", error);
        return NextResponse.json({ error: "Failed to update plan" }, { status: 500 });
    }
}

export async function PUT(request: NextRequest) {
    const authCheck = await requirePlatformAdmin();
    if (!authCheck.ok) return authCheck.response;

    try {
        const stripe = await getStripeClient();
        if (!stripe) {
            return NextResponse.json(
                { error: "Connect a Stripe Restricted Key first" },
                { status: 400 }
            );
        }

        const body = await request.json().catch(() => ({}));
        const targetId = typeof body.id === "string" ? body.id.trim() : "";
        if (targetId && !isValidUuid(targetId)) {
            return NextResponse.json({ error: "Invalid plan id" }, { status: 400 });
        }

        const rows = targetId
            ? await sql`SELECT * FROM plan WHERE id = ${targetId} LIMIT 1;`
            : await sql`SELECT * FROM plan WHERE COALESCE(is_active, true) = true ORDER BY price ASC;`;

        if (targetId && !rows.length) {
            return NextResponse.json({ error: "Plan not found" }, { status: 404 });
        }

        let syncedCount = 0;
        const errors: string[] = [];

        for (const row of rows) {
            let needsSync = true;
            if (!targetId && row.stripe_price_id) {
                const existingPrice = await stripe.prices.retrieve(String(row.stripe_price_id)).catch(() => null);
                if (existingPrice && existingPrice.active) {
                    needsSync = false;
                }
            }
            if (!needsSync) continue;

            try {
                const synced = await syncPlanRecordToStripe(stripe, {
                    id: String(row.id),
                    name: String(row.name || "Plan"),
                    price: Number(row.price || 0),
                    maxUsers: Math.max(1, Number(row.max_users || 1)),
                    isActive: Boolean(row.is_active ?? true),
                    billingInterval: row.billing_interval === "year" ? "year" : "month",
                    stripePriceId: row.stripe_price_id ? String(row.stripe_price_id) : null,
                    stripeProductId: row.stripe_product_id ? String(row.stripe_product_id) : null,
                });

                await sql`
                    UPDATE plan
                    SET stripe_price_id = ${synced.stripePriceId},
                        stripe_product_id = ${synced.stripeProductId}
                    WHERE id = ${row.id};
                `;
                syncedCount += 1;
            } catch (err: unknown) {
                errors.push(`${row.name}: ${err instanceof Error ? err.message : "Stripe error"}`);
            }
        }

        if (errors.length && syncedCount === 0) {
            return NextResponse.json({ error: errors[0] }, { status: 502 });
        }

        return NextResponse.json({
            success: true,
            syncedCount,
            errors,
        });
    } catch (error) {
        console.error("Admin plans PUT error:", error);
        return NextResponse.json({ error: "Failed to sync plans with Stripe" }, { status: 500 });
    }
}
