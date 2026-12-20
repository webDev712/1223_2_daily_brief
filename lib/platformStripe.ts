import crypto from "crypto";
import Stripe from "stripe";
import sql, { pool } from "@/lib/db";
import {
    decryptPlatformSecret,
    encryptPlatformSecret,
    getPlatformSetting,
    isPrivateOrReservedHost,
    maskSecret,
    setPlatformSetting,
} from "@/lib/platformAdmin";
import { getAppBaseUrl } from "@/lib/platformHtml";
import { ensureBillingExemptSchema } from "@/lib/subscription";

export const STRIPE_WEBHOOK_EVENTS: Stripe.WebhookEndpointCreateParams.EnabledEvent[] = [
    "checkout.session.completed",
    "invoice.paid",
    "invoice.payment_failed",
    "customer.subscription.updated",
    "customer.subscription.deleted",
];

let idempotencySchemaPromise: Promise<void> | null = null;

export async function ensureStripeIdempotencySchema(): Promise<void> {
    if (!idempotencySchemaPromise) {
        idempotencySchemaPromise = (async () => {
            await pool.query(`
                CREATE TABLE IF NOT EXISTS public.stripe_webhook_events (
                    event_id text PRIMARY KEY,
                    event_type text NOT NULL,
                    created_at timestamp with time zone NOT NULL DEFAULT NOW(),
                    processed_at timestamp with time zone
                );
            `);
            await pool.query(`
                CREATE INDEX IF NOT EXISTS idx_stripe_webhook_events_processed_at
                    ON public.stripe_webhook_events (processed_at);
            `);
            await pool.query(`
                ALTER TABLE public.billing
                    ADD COLUMN IF NOT EXISTS last_stripe_event_created bigint NOT NULL DEFAULT 0;
            `);
        })().catch((err) => {
            idempotencySchemaPromise = null;
            throw err;
        });
    }
    return idempotencySchemaPromise;
}

export function buildStripeIdempotencyKey(
    prefix: string,
    parts: Array<string | number | boolean | null | undefined>
): string {
    const raw = parts.map((p) => String(p ?? "")).join("|");
    const digest = crypto.createHash("sha256").update(raw).digest("hex").slice(0, 48);
    return `${prefix}_${digest}`;
}

export interface StoredStripeSettings {
    restricted_key_enc?: string;
    webhook_secret_enc?: string;
    webhook_endpoint_id?: string | null;
    webhook_url?: string | null;
    last_verified_at?: string | null;
    last_mode?: "live" | "test" | "unknown";
}

export interface ResolvedStripeConfig {
    apiKey: string;
    webhookSecret: string;
    webhookEndpointId: string | null;
    webhookUrl: string | null;
    source: "db" | "env" | "none";
    webhookSource: "db" | "env" | "none";
    mode: "live" | "test" | "unknown";
    keyType: "restricted" | "secret" | "none";
    maskedKey: string;
    maskedWebhookSecret: string;
    lastVerifiedAt: string | null;
}

export interface StripeScopeCheck {
    id: string;
    label: string;
    requiredFor: string;
    status: "ok" | "missing_permission" | "error";
    message?: string;
}

function detectMode(key: string): "live" | "test" | "unknown" {
    if (key.startsWith("rk_live_") || key.startsWith("sk_live_")) return "live";
    if (key.startsWith("rk_test_") || key.startsWith("sk_test_")) return "test";
    return "unknown";
}

function detectKeyType(key: string): "restricted" | "secret" | "none" {
    if (!key) return "none";
    if (key.startsWith("rk_")) return "restricted";
    return "secret";
}

export async function getStripeConfig(): Promise<ResolvedStripeConfig> {
    const stored = await getPlatformSetting<StoredStripeSettings>("stripe", {});
    const dbKey = decryptPlatformSecret(stored.restricted_key_enc);
    const dbWebhook = decryptPlatformSecret(stored.webhook_secret_enc);
    const envKey = process.env.STRIPE_SECRET_KEY && process.env.STRIPE_SECRET_KEY !== "sk_test_dummy"
        ? process.env.STRIPE_SECRET_KEY
        : "";
    const envWebhook = process.env.STRIPE_WEBHOOK_SECRET || "";

    const apiKey = dbKey || envKey;
    const webhookSecret = dbWebhook || envWebhook;

    return {
        apiKey,
        webhookSecret,
        webhookEndpointId: stored.webhook_endpoint_id ?? null,
        webhookUrl: stored.webhook_url ?? null,
        source: dbKey ? "db" : envKey ? "env" : "none",
        webhookSource: dbWebhook ? "db" : envWebhook ? "env" : "none",
        mode: apiKey ? detectMode(apiKey) : "unknown",
        keyType: detectKeyType(apiKey),
        maskedKey: maskSecret(apiKey),
        maskedWebhookSecret: maskSecret(webhookSecret),
        lastVerifiedAt: stored.last_verified_at ?? null,
    };
}

export async function saveStripeConfig(
    input: {
        restrictedKey?: string;
        webhookSecret?: string;
        webhookEndpointId?: string | null;
        webhookUrl?: string | null;
        clearRestrictedKey?: boolean;
        clearWebhookSecret?: boolean;
    },
    updatedBy: string
): Promise<ResolvedStripeConfig> {
    const current = await getPlatformSetting<StoredStripeSettings>("stripe", {});
    const next: StoredStripeSettings = { ...current };

    if (input.clearRestrictedKey) {
        delete next.restricted_key_enc;
    } else if (typeof input.restrictedKey === "string" && input.restrictedKey.trim()) {
        next.restricted_key_enc = encryptPlatformSecret(input.restrictedKey.trim());
        next.last_mode = detectMode(input.restrictedKey.trim());
    }

    if (input.clearWebhookSecret) {
        delete next.webhook_secret_enc;
        delete next.webhook_endpoint_id;
        delete next.webhook_url;
    } else if (typeof input.webhookSecret === "string" && input.webhookSecret.trim()) {
        next.webhook_secret_enc = encryptPlatformSecret(input.webhookSecret.trim());
    }

    if (input.webhookEndpointId !== undefined) {
        next.webhook_endpoint_id = input.webhookEndpointId;
    }
    if (input.webhookUrl !== undefined) {
        next.webhook_url = input.webhookUrl;
    }

    await setPlatformSetting("stripe", next, updatedBy);
    return getStripeConfig();
}

export function canStartCheckout(config: ResolvedStripeConfig): boolean {
    if (!config.apiKey || !config.webhookSecret) return false;
    const site = new URL(getAppBaseUrl());
    if (process.env.NODE_ENV === "production" && site.protocol !== "https:") return false;
    return config.webhookSource === "env" || !config.webhookUrl ||
        config.webhookUrl === new URL("/api/stripe/webhook", site).href;
}

export async function getStripeClient(customKey?: string): Promise<Stripe | null> {
    const key = customKey?.trim() || (await getStripeConfig()).apiKey;
    if (!key || key === "sk_test_dummy") {
        return null;
    }
    return new Stripe(key);
}

function classifyStripeError(err: unknown): { status: "missing_permission" | "error"; message: string } {
    const anyErr = err as { statusCode?: number; type?: string; message?: string };
    const msg = anyErr?.message || "Unknown Stripe error";
    if (
        anyErr?.statusCode === 403 ||
        anyErr?.type === "StripePermissionError" ||
        msg.toLowerCase().includes("does not have the required permissions")
    ) {
        return { status: "missing_permission", message: msg };
    }
    return { status: "error", message: msg };
}

export async function testStripeConnectionAndScopes(
    customKey?: string,
    updatedBy?: string
): Promise<{
    connected: boolean;
    mode: "live" | "test" | "unknown";
    keyType: "restricted" | "secret" | "none";
    scopes: StripeScopeCheck[];
    error?: string;
}> {
    const config = await getStripeConfig();
    const key = customKey?.trim() || config.apiKey;
    if (!key) {
        return {
            connected: false,
            mode: "unknown",
            keyType: "none",
            scopes: [],
            error: "Stripe Restricted Key is not configured.",
        };
    }

    const stripe = new Stripe(key);
    const checks: Array<{
        id: string;
        label: string;
        requiredFor: string;
        fn: () => Promise<unknown>;
    }> = [
        {
            id: "balance",
            label: "Balance (Read)",
            requiredFor: "Revenue verification & mode check",
            fn: () => stripe.balance.retrieve(),
        },
        {
            id: "products",
            label: "Products (Read / Write)",
            requiredFor: "Plan catalog sync",
            fn: () => stripe.products.list({ limit: 1 }),
        },
        {
            id: "prices",
            label: "Prices (Read / Write)",
            requiredFor: "Plan pricing & checkout price_id sync",
            fn: () => stripe.prices.list({ limit: 1 }),
        },
        {
            id: "customers",
            label: "Customers (Read)",
            requiredFor: "Company billing profiles",
            fn: () => stripe.customers.list({ limit: 1 }),
        },
        {
            id: "subscriptions",
            label: "Subscriptions (Read / Write)",
            requiredFor: "Active subscriptions list & cancellation",
            fn: () => stripe.subscriptions.list({ limit: 1 }),
        },
        {
            id: "invoices",
            label: "Invoices (Read)",
            requiredFor: "Monthly revenue chart & paid totals",
            fn: () => stripe.invoices.list({ limit: 1 }),
        },
        {
            id: "checkout_sessions",
            label: "Checkout Sessions (Read / Write)",
            requiredFor: "Company onboarding checkout flow",
            fn: () => stripe.checkout.sessions.list({ limit: 1 }),
        },
        {
            id: "webhook_endpoints",
            label: "Webhook Endpoints (Read / Write)",
            requiredFor: "Automatic webhook provisioning & whsec_ sync",
            fn: () => stripe.webhookEndpoints.list({ limit: 1 }),
        },
    ];

    const results: StripeScopeCheck[] = [];
    let anyAuthFailure = false;
    let authFailureMsg = "";

    await Promise.all(
        checks.map(async (c) => {
            try {
                await c.fn();
                results.push({
                    id: c.id,
                    label: c.label,
                    requiredFor: c.requiredFor,
                    status: "ok",
                });
            } catch (err: unknown) {
                const anyErr = err as { statusCode?: number; type?: string; message?: string };
                if (anyErr?.statusCode === 401 || anyErr?.type === "StripeAuthenticationError") {
                    anyAuthFailure = true;
                    authFailureMsg = anyErr?.message || "Invalid API Key";
                }
                const classified = classifyStripeError(err);
                results.push({
                    id: c.id,
                    label: c.label,
                    requiredFor: c.requiredFor,
                    status: classified.status,
                    message: classified.message,
                });
            }
        })
    );

    const ordered = checks.map((c) => results.find((r) => r.id === c.id)!);
    const connected = !anyAuthFailure && ordered.some((r) => r.status === "ok");

    if (connected && !customKey) {
        const stored = await getPlatformSetting<StoredStripeSettings>("stripe", {});
        await setPlatformSetting(
            "stripe",
            {
                ...stored,
                last_verified_at: new Date().toISOString(),
                last_mode: detectMode(key),
            },
            updatedBy
        );
    }

    return {
        connected,
        mode: detectMode(key),
        keyType: detectKeyType(key),
        scopes: ordered,
        error: anyAuthFailure ? authFailureMsg : undefined,
    };
}

function normalizeWebhookEndpointUrl(rawUrl: string): { ok: true; url: string } | { ok: false; error: string } {
    try {
        const parsed = new URL(rawUrl.trim());
        if (parsed.protocol !== "https:") {
            return {
                ok: false,
                error: "Stripe Webhook API requires a public https:// URL (for localhost use Stripe CLI)",
            };
        }
        if (isPrivateOrReservedHost(parsed.hostname)) {
            return {
                ok: false,
                error: "Webhook URL cannot point to localhost or private network addresses",
            };
        }
        const cleanPath = (parsed.pathname || "/api/stripe/webhook").replace(/\/+$/, "");
        return { ok: true, url: `${parsed.origin}${cleanPath}` };
    } catch {
        return { ok: false, error: "Invalid webhook URL" };
    }
}

export async function provisionStripeWebhookEndpoint(options: {
    webhookUrl: string;
    forceRecreate?: boolean;
    updatedBy: string;
}): Promise<{
    ok: boolean;
    statusCode: number;
    action?: "created" | "synced" | "recreated";
    endpointId?: string;
    webhookUrl?: string;
    duplicatesRemoved?: number;
    config?: ResolvedStripeConfig;
    error?: string;
}> {
    const urlCheck = normalizeWebhookEndpointUrl(options.webhookUrl);
    if (!urlCheck.ok) {
        return { ok: false, statusCode: 400, error: urlCheck.error };
    }
    const targetUrl = urlCheck.url;

    const currentConfig = await getStripeConfig();
    if (!currentConfig.apiKey || currentConfig.apiKey === "sk_test_dummy") {
        return {
            ok: false,
            statusCode: 400,
            error: "Save a valid Stripe Restricted Key first",
        };
    }

    const stripe = new Stripe(currentConfig.apiKey);

    try {
        const existingList = await stripe.webhookEndpoints.list({ limit: 100 }).autoPagingToArray({ limit: 500 });
        const matching = existingList.filter(
            (ep) => ep.url.replace(/\/+$/, "").toLowerCase() === targetUrl.toLowerCase()
        );

        let duplicatesRemoved = 0;

        if (!options.forceRecreate && matching.length > 0 && currentConfig.webhookSecret) {
            const primary =
                matching.find((ep) => ep.id === currentConfig.webhookEndpointId) || matching[0];

            for (const dup of matching) {
                if (dup.id !== primary.id) {
                    await stripe.webhookEndpoints.del(dup.id);
                    duplicatesRemoved += 1;
                }
            }

            const existingEvents = new Set<string>(primary.enabled_events || []);
            const needsEventsUpdate =
                primary.status !== "enabled" ||
                STRIPE_WEBHOOK_EVENTS.some((ev) => !existingEvents.has(ev) && !existingEvents.has("*"));

            if (needsEventsUpdate) {
                await stripe.webhookEndpoints.update(primary.id, {
                    enabled_events: STRIPE_WEBHOOK_EVENTS,
                    disabled: false,
                });
            }

            const updatedConfig = await saveStripeConfig(
                {
                    webhookEndpointId: primary.id,
                    webhookUrl: targetUrl,
                },
                options.updatedBy
            );

            return {
                ok: true,
                statusCode: 200,
                action: "synced",
                endpointId: primary.id,
                webhookUrl: targetUrl,
                duplicatesRemoved,
                config: updatedConfig,
            };
        }

        const removedIds: string[] = [];
        for (const ep of matching) {
            await stripe.webhookEndpoints.del(ep.id);
            removedIds.push(ep.id);
            duplicatesRemoved += 1;
        }

        if (
            options.forceRecreate &&
            currentConfig.webhookEndpointId &&
            !removedIds.includes(currentConfig.webhookEndpointId)
        ) {
            const stale = existingList.find((ep) => ep.id === currentConfig.webhookEndpointId);
            if (stale && stale.url.replace(/\/+$/, "").toLowerCase() === targetUrl.toLowerCase()) {
                await stripe.webhookEndpoints.del(stale.id).catch(() => {});
                removedIds.push(stale.id);
            }
        }

        const timeWindow = Math.floor(Date.now() / 5000);
        const idempotencyKey = buildStripeIdempotencyKey("wh_create", [
            targetUrl,
            options.forceRecreate ? "recreate" : "create",
            removedIds.sort().join(","),
            timeWindow,
        ]);

        const created = await stripe.webhookEndpoints.create(
            {
                url: targetUrl,
                enabled_events: STRIPE_WEBHOOK_EVENTS,
                description: "Daily Brief Platform Billing Webhook",
            },
            { idempotencyKey }
        );

        if (!created.secret) {
            return {
                ok: false,
                statusCode: 502,
                error: "Stripe did not return a webhook signing secret",
            };
        }

        const savedConfig = await saveStripeConfig(
            {
                webhookSecret: created.secret,
                webhookEndpointId: created.id,
                webhookUrl: targetUrl,
            },
            options.updatedBy
        );

        return {
            ok: true,
            statusCode: 200,
            action: removedIds.length > 0 ? "recreated" : "created",
            endpointId: created.id,
            webhookUrl: targetUrl,
            duplicatesRemoved: removedIds.length,
            config: savedConfig,
        };
    } catch (err: unknown) {
        const classified = classifyStripeError(err);
        if (classified.status === "missing_permission") {
            return {
                ok: false,
                statusCode: 403,
                error: "Restricted Key is missing 'Webhook Endpoints -> Write' permission in Stripe",
            };
        }
        return {
            ok: false,
            statusCode: 502,
            error: classified.message,
        };
    }
}

export interface MonthlyRevenuePoint {
    month: string;
    label: string;
    revenueCents: number;
    invoicesCount: number;
}

export interface CompanySubscriptionRow {
    company_id: string;
    company_name: string;
    created_at: string | null;
    admin_email: string | null;
    admin_name: string | null;
    users_count: number;
    plan_id: string | null;
    plan_name: string | null;
    plan_price: number | null;
    max_users: number | null;
    stripe_customer_id: string | null;
    billing_id: string | null;
    stripe_subscription_id: string | null;
    stripe_price_id: string | null;
    billing_exempt: boolean;
    status: string;
    cancel_at_period_end: boolean;
    date_from: string | null;
    date_to: string | null;
    trial_end: string | null;
    amount_cents: number | null;
    currency: string;
    live_synced: boolean;
}

function buildRecentMonthsSkeleton(count = 6): Map<string, MonthlyRevenuePoint> {
    const map = new Map<string, MonthlyRevenuePoint>();
    const now = new Date();
    for (let i = count - 1; i >= 0; i--) {
        const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
        const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
        const label = d.toLocaleString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" });
        map.set(key, { month: key, label, revenueCents: 0, invoicesCount: 0 });
    }
    return map;
}

export async function getStripeOverviewAndCompanies(): Promise<{
    stripeStatus: {
        configured: boolean;
        liveDataAvailable: boolean;
        source: "db" | "env" | "none";
        mode: "live" | "test" | "unknown";
        keyType: "restricted" | "secret" | "none";
        maskedKey: string;
        liveSyncError?: string;
    };
    kpis: {
        totalRevenueCents: number;
        currentMonthRevenueCents: number;
        mrrCents: number;
        totalCompanies: number;
        activeSubscriptions: number;
        canceledSubscriptions: number;
        totalUsers: number;
    };
    monthlyRevenue: MonthlyRevenuePoint[];
    companies: CompanySubscriptionRow[];
}> {
    await ensureBillingExemptSchema();
    const config = await getStripeConfig();
    const companyRows = await sql`
        SELECT
            c.id AS company_id,
            c.name AS company_name,
            c.created_at,
            c.plan_id,
            c.stripe_customer_id,
            COALESCE(c.billing_exempt, false) AS billing_exempt,
            p.name AS plan_name,
            p.price AS plan_price,
            p.max_users,
            u.email AS admin_email,
            u.name AS admin_name,
            (SELECT COUNT(*)::int FROM website_user wu WHERE wu.company_id = c.id AND wu.archived = false) AS users_count,
            b.id AS billing_id,
            b.stripe_subscription_id,
            b.stripe_price_id,
            COALESCE(b.status, CASE WHEN b.id IS NOT NULL THEN 'active' ELSE 'no_subscription' END) AS billing_status,
            COALESCE(b.cancel_at_period_end, false) AS cancel_at_period_end,
            b.date_from,
            b.date_to,
            b.trial_end,
            b.amount_cents,
            COALESCE(b.currency, 'usd') AS currency,
            b.created_at AS billing_created_at
        FROM company c
        LEFT JOIN plan p ON p.id = c.plan_id
        LEFT JOIN website_user u ON u.id = c.main_admin_id
        LEFT JOIN LATERAL (
            SELECT *
            FROM billing b2
            WHERE b2.company_id = c.id
            ORDER BY b2.date_to DESC NULLS LAST, b2.created_at DESC NULLS LAST
            LIMIT 1
        ) b ON true
        ORDER BY c.created_at DESC NULLS LAST, c.name ASC;
    `;

    const allBillingRows = await sql`
        SELECT
            b.id,
            b.company_id,
            b.date_from,
            b.date_to,
            b.status,
            COALESCE(b.amount_cents, ROUND(COALESCE(p.price, 0)::numeric * 100)::integer) AS amount_cents,
            b.created_at
        FROM billing b
        LEFT JOIN plan p ON p.id = b.plan_id;
    `;

    const userCountRows = await sql`
        SELECT COUNT(*)::int AS total_users
        FROM website_user
        WHERE archived = false;
    `;
    const totalUsers = Number(userCountRows[0]?.total_users ?? 0);

    const monthMap = buildRecentMonthsSkeleton(6);
    const liveSubMap = new Map<
        string,
        {
            status: string;
            cancel_at_period_end: boolean;
            date_from: string | null;
            date_to: string | null;
            trial_end: string | null;
            amount_cents: number | null;
            currency: string;
        }
    >();

    let liveDataAvailable = false;
    let liveSyncError: string | undefined;
    let stripeTotalRevenueCents = 0;

    const stripe = await getStripeClient();
    if (stripe) {
        const [invRes, subRes] = await Promise.allSettled([
            stripe.invoices.list({ limit: 100, status: "paid" }).autoPagingToArray({ limit: 1000 }),
            stripe.subscriptions.list({ limit: 100, status: "all" }).autoPagingToArray({ limit: 1000 }),
        ]);

        if (invRes.status === "fulfilled") {
            liveDataAvailable = true;
            for (const inv of invRes.value) {
                const paidCents = inv.amount_paid ?? 0;
                stripeTotalRevenueCents += paidCents;
                const ts = (inv.status_transitions?.paid_at || inv.created) * 1000;
                const d = new Date(ts);
                const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
                const existing = monthMap.get(key);
                if (existing) {
                    existing.revenueCents += paidCents;
                    existing.invoicesCount += 1;
                }
            }
        } else {
            liveSyncError = (invRes.reason as { message?: string })?.message || "Failed to fetch Stripe invoices";
        }

        if (subRes.status === "fulfilled") {
            liveDataAvailable = true;
            for (const sub of subRes.value) {
                const item = sub.items?.data?.[0];
                const unitAmount = item?.price?.unit_amount ?? null;
                const quantity = item?.quantity ?? 1;
                const firstItem = sub.items?.data?.[0] as
                    | (Stripe.SubscriptionItem & { current_period_start?: number; current_period_end?: number })
                    | undefined;
                const legacySub = sub as Stripe.Subscription & {
                    current_period_start?: number;
                    current_period_end?: number;
                };
                const periodStart = firstItem?.current_period_start ?? legacySub.current_period_start;
                const periodEnd = firstItem?.current_period_end ?? legacySub.current_period_end;
                liveSubMap.set(sub.id, {
                    status: sub.status,
                    cancel_at_period_end: Boolean(sub.cancel_at_period_end),
                    date_from: periodStart ? new Date(periodStart * 1000).toISOString().slice(0, 10) : null,
                    date_to: periodEnd ? new Date(periodEnd * 1000).toISOString().slice(0, 10) : null,
                    trial_end: sub.trial_end ? new Date(sub.trial_end * 1000).toISOString().slice(0, 10) : null,
                    amount_cents: unitAmount !== null ? unitAmount * quantity : null,
                    currency: sub.currency || "usd",
                });
            }
        } else if (!liveSyncError) {
            liveSyncError = (subRes.reason as { message?: string })?.message || "Failed to fetch Stripe subscriptions";
        }
    }

    if (!liveDataAvailable) {
        for (const b of allBillingRows) {
            const cents = Number(b.amount_cents ?? 0);
            stripeTotalRevenueCents += cents;
            const rawDate = b.date_from || b.created_at;
            if (rawDate) {
                const d = new Date(rawDate);
                const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
                const bucket = monthMap.get(key);
                if (bucket) {
                    bucket.revenueCents += cents;
                    bucket.invoicesCount += 1;
                }
            }
        }
    }

    let mrrCents = 0;
    let activeSubscriptions = 0;
    let canceledSubscriptions = 0;

    const companies: CompanySubscriptionRow[] = companyRows.map((row: any) => {
        const subId = row.stripe_subscription_id || null;
        const live = subId ? liveSubMap.get(subId) : undefined;
        const billingExempt = Boolean(row.billing_exempt);
        const rawStatus = live?.status || row.billing_status || "no_subscription";
        const status =
            billingExempt && rawStatus !== "active" && rawStatus !== "trialing"
                ? "exempt"
                : rawStatus;
        const amountCents =
            live?.amount_cents ??
            (row.amount_cents !== null && row.amount_cents !== undefined
                ? Number(row.amount_cents)
                : row.plan_price
                ? Math.round(Number(row.plan_price) * 100)
                : null);

        if (status === "active") {
            activeSubscriptions += 1;
            if (amountCents) mrrCents += amountCents;
        } else if (status === "trialing") {
            activeSubscriptions += 1;
        } else if (status === "canceled") {
            canceledSubscriptions += 1;
        }

        return {
            company_id: row.company_id,
            company_name: row.company_name || "Unnamed Company",
            created_at: row.created_at ? new Date(row.created_at).toISOString().slice(0, 10) : null,
            admin_email: row.admin_email || null,
            admin_name: row.admin_name || null,
            users_count: Number(row.users_count ?? 0),
            plan_id: row.plan_id || null,
            plan_name: row.plan_name || null,
            plan_price: row.plan_price !== null && row.plan_price !== undefined ? Number(row.plan_price) : null,
            max_users: row.max_users !== null && row.max_users !== undefined ? Number(row.max_users) : null,
            stripe_customer_id: row.stripe_customer_id || null,
            billing_id: row.billing_id || null,
            stripe_subscription_id: subId,
            stripe_price_id: row.stripe_price_id || null,
            billing_exempt: billingExempt,
            status,
            cancel_at_period_end: live?.cancel_at_period_end ?? Boolean(row.cancel_at_period_end),
            date_from: live?.date_from ?? (row.date_from ? new Date(row.date_from).toISOString().slice(0, 10) : null),
            date_to: live?.date_to ?? (row.date_to ? new Date(row.date_to).toISOString().slice(0, 10) : null),
            trial_end: live?.trial_end ?? (row.trial_end ? new Date(row.trial_end).toISOString().slice(0, 10) : null),
            amount_cents: amountCents,
            currency: live?.currency || row.currency || "usd",
            live_synced: Boolean(live),
        };
    });

    const monthlyRevenue = Array.from(monthMap.values());
    const currentMonthRevenueCents =
        monthlyRevenue.length > 0 ? monthlyRevenue[monthlyRevenue.length - 1].revenueCents : 0;

    return {
        stripeStatus: {
            configured: Boolean(config.apiKey),
            liveDataAvailable,
            source: config.source,
            mode: config.mode,
            keyType: config.keyType,
            maskedKey: config.maskedKey,
            liveSyncError,
        },
        kpis: {
            totalRevenueCents: stripeTotalRevenueCents,
            currentMonthRevenueCents,
            mrrCents,
            totalCompanies: companies.length,
            activeSubscriptions,
            canceledSubscriptions,
            totalUsers,
        },
        monthlyRevenue,
        companies,
    };
}
