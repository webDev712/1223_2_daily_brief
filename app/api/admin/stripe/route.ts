import { NextRequest, NextResponse } from "next/server";
import { requirePlatformAdmin } from "@/lib/platformAdmin";
import {
    getStripeConfig,
    provisionStripeWebhookEndpoint,
    saveStripeConfig,
    testStripeConnectionAndScopes,
} from "@/lib/platformStripe";

function serializeStripeConfig(cfg: Awaited<ReturnType<typeof getStripeConfig>>) {
    return {
        configured: Boolean(cfg.apiKey),
        webhookConfigured: Boolean(cfg.webhookSecret),
        webhookEndpointId: cfg.webhookEndpointId,
        webhookUrl: cfg.webhookUrl,
        source: cfg.source,
        webhookSource: cfg.webhookSource,
        mode: cfg.mode,
        keyType: cfg.keyType,
        maskedKey: cfg.maskedKey,
        maskedWebhookSecret: cfg.maskedWebhookSecret,
        lastVerifiedAt: cfg.lastVerifiedAt,
    };
}

export async function GET() {
    const authCheck = await requirePlatformAdmin();
    if (!authCheck.ok) return authCheck.response;

    try {
        const cfg = await getStripeConfig();
        return NextResponse.json(serializeStripeConfig(cfg), {
            headers: { "Cache-Control": "no-store" },
        });
    } catch (error) {
        console.error("Admin stripe GET error:", error);
        return NextResponse.json({ error: "Failed to load Stripe configuration" }, { status: 500 });
    }
}

export async function POST(request: NextRequest) {
    const authCheck = await requirePlatformAdmin();
    if (!authCheck.ok) return authCheck.response;

    try {
        const body = await request.json();
        const restrictedKey = typeof body.restrictedKey === "string" ? body.restrictedKey.trim() : undefined;
        const webhookSecret = typeof body.webhookSecret === "string" ? body.webhookSecret.trim() : undefined;
        const clearRestrictedKey = body.clearRestrictedKey === true;
        const clearWebhookSecret = body.clearWebhookSecret === true;

        if (restrictedKey && !restrictedKey.startsWith("rk_") && !restrictedKey.startsWith("sk_")) {
            return NextResponse.json(
                { error: "Stripe key must start with rk_live_, rk_test_, sk_live_, or sk_test_" },
                { status: 400 }
            );
        }
        if (webhookSecret && !webhookSecret.startsWith("whsec_")) {
            return NextResponse.json(
                { error: "Webhook secret must start with whsec_" },
                { status: 400 }
            );
        }

        const saved = await saveStripeConfig(
            {
                restrictedKey,
                webhookSecret,
                clearRestrictedKey,
                clearWebhookSecret,
            },
            authCheck.admin.email
        );

        let finalConfig = saved;
        let webhookProvision:
            | { ok: boolean; action?: string; error?: string }
            | null = null;

        if (saved.apiKey && !webhookSecret && !clearWebhookSecret) {
            const targetUrl =
                typeof body.webhookUrl === "string" && body.webhookUrl.trim()
                    ? body.webhookUrl.trim()
                    : `${request.nextUrl.origin}/api/stripe/webhook`;

            if (targetUrl.startsWith("https://")) {
                const prov = await provisionStripeWebhookEndpoint({
                    webhookUrl: targetUrl,
                    updatedBy: authCheck.admin.email,
                });
                webhookProvision = {
                    ok: prov.ok,
                    action: prov.action,
                    error: prov.error,
                };
                if (prov.ok && prov.config) {
                    finalConfig = prov.config;
                }
            }
        }

        const scopeReport = finalConfig.apiKey
            ? await testStripeConnectionAndScopes(undefined, authCheck.admin.email)
            : null;

        return NextResponse.json(
            {
                config: serializeStripeConfig(finalConfig),
                scopeReport,
                webhookProvision,
            },
            { headers: { "Cache-Control": "no-store" } }
        );
    } catch (error) {
        console.error("Admin stripe POST error:", error);
        return NextResponse.json({ error: "Failed to save Stripe configuration" }, { status: 500 });
    }
}

export async function PUT(request: NextRequest) {
    const authCheck = await requirePlatformAdmin();
    if (!authCheck.ok) return authCheck.response;

    try {
        const body = await request.json().catch(() => ({}));
        const customKey = typeof body.restrictedKey === "string" && body.restrictedKey.trim()
            ? body.restrictedKey.trim()
            : undefined;
        const report = await testStripeConnectionAndScopes(customKey, authCheck.admin.email);
        return NextResponse.json(report, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
        console.error("Admin stripe test error:", error);
        return NextResponse.json({ error: "Failed to test Stripe connection" }, { status: 500 });
    }
}

export async function PATCH(request: NextRequest) {
    const authCheck = await requirePlatformAdmin();
    if (!authCheck.ok) return authCheck.response;

    try {
        const body = await request.json().catch(() => ({}));
        const fallbackUrl = `${request.nextUrl.origin}/api/stripe/webhook`;
        const webhookUrl =
            typeof body.webhookUrl === "string" && body.webhookUrl.trim()
                ? body.webhookUrl.trim()
                : fallbackUrl;
        const forceRecreate = body.forceRecreate === true;

        const result = await provisionStripeWebhookEndpoint({
            webhookUrl,
            forceRecreate,
            updatedBy: authCheck.admin.email,
        });

        if (!result.ok || !result.config) {
            return NextResponse.json(
                { error: result.error || "Failed to provision Stripe webhook" },
                { status: result.statusCode || 502 }
            );
        }

        const scopeReport = await testStripeConnectionAndScopes(undefined, authCheck.admin.email);

        return NextResponse.json(
            {
                success: true,
                action: result.action,
                endpointId: result.endpointId,
                webhookUrl: result.webhookUrl,
                duplicatesRemoved: result.duplicatesRemoved ?? 0,
                config: serializeStripeConfig(result.config),
                scopeReport,
            },
            { headers: { "Cache-Control": "no-store" } }
        );
    } catch (error) {
        console.error("Admin stripe webhook provision error:", error);
        return NextResponse.json({ error: "Failed to configure Stripe webhook" }, { status: 500 });
    }
}
