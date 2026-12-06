import { NextRequest, NextResponse } from "next/server";
import sql from "@/lib/db";
import { requirePlatformAdmin } from "@/lib/platformAdmin";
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
        return NextResponse.json(plans);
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
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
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
                    if (!stripeProductId && stripePriceId) {
                        const retrievedPrice = await stripe.prices.retrieve(stripePriceId);
                        stripeProductId =
                            typeof retrievedPrice.product === "string"
                                ? retrievedPrice.product
                                : retrievedPrice.product?.id ?? null;
                    }

                    const bucket = Math.floor(Date.now() / 15000);
                    if (stripeProductId) {
                        await stripe.products.update(
                            stripeProductId,
                            {
                                name,
                                active: isActive,
                                metadata: { max_users: String(maxUsers) },
                            },
                            {
                                idempotencyKey: buildStripeIdempotencyKey("plan_prod_upd", [
                                    id,
                                    stripeProductId,
                                    name,
                                    isActive,
                                    maxUsers,
                                    bucket,
                                ]),
                            }
                        );
                    } else {
                        const product = await stripe.products.create(
                            {
                                name,
                                active: isActive,
                                metadata: { max_users: String(maxUsers) },
                            },
                            {
                                idempotencyKey: buildStripeIdempotencyKey("plan_prod_patch", [
                                    id,
                                    name,
                                    maxUsers,
                                    bucket,
                                ]),
                            }
                        );
                        stripeProductId = product.id;
                    }

                    const targetAmount = Math.round(price * 100);
                    let priceMatchesCurrent = false;
                    if (stripePriceId) {
                        const currentPriceObj = await stripe.prices.retrieve(stripePriceId).catch(() => null);
                        if (
                            currentPriceObj &&
                            currentPriceObj.active &&
                            currentPriceObj.unit_amount === targetAmount &&
                            currentPriceObj.currency.toLowerCase() === "usd" &&
                            currentPriceObj.recurring?.interval === billingInterval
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
                            billingInterval,
                            `${id}:${bucket}`
                        );
                        stripePriceId = newPrice.id;
                        if (oldPriceId && oldPriceId !== newPrice.id) {
                            await stripe.prices.update(oldPriceId, { active: false }).catch(() => {});
                        }
                    }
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
