import { NextRequest, NextResponse } from "next/server";
import { requirePlatformAdmin } from "@/lib/platformAdmin";
import {
    deleteAiKey,
    getPublicAiConfig,
    isAiProvider,
    saveAiFeatureConfig,
    serializeAiConfig,
    testAiKey,
    upsertAiKey,
} from "@/lib/platformAi";
import { testTranslationWithModel } from "@/lib/aiClient";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET() {
    const authCheck = await requirePlatformAdmin();
    if (!authCheck.ok) return authCheck.response;

    try {
        const config = await getPublicAiConfig();
        return NextResponse.json(config, { headers: NO_STORE });
    } catch (error) {
        console.error("Admin AI GET error:", error);
        return NextResponse.json({ error: "Failed to load AI configuration" }, { status: 500, headers: NO_STORE });
    }
}

export async function POST(request: NextRequest) {
    const authCheck = await requirePlatformAdmin();
    if (!authCheck.ok) return authCheck.response;

    try {
        const body = await request.json();
        const id = typeof body.id === "string" && body.id.trim() ? body.id.trim() : undefined;
        const provider = body.provider;
        const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : undefined;

        if (!isAiProvider(provider)) {
            return NextResponse.json({ error: "Invalid AI provider" }, { status: 400, headers: NO_STORE });
        }
        if (!id && !apiKey) {
            return NextResponse.json({ error: "API key is required" }, { status: 400, headers: NO_STORE });
        }

        const saved = await upsertAiKey({ id, provider, apiKey }, authCheck.admin.email);
        return NextResponse.json(serializeAiConfig(saved), { headers: NO_STORE });
    } catch (error) {
        const message = error instanceof Error ? error.message : "Failed to save API key";
        return NextResponse.json({ error: message }, { status: 400, headers: NO_STORE });
    }
}

export async function PUT(request: NextRequest) {
    const authCheck = await requirePlatformAdmin();
    if (!authCheck.ok) return authCheck.response;

    try {
        const body = await request.json();
        const feature = body.feature;
        if (feature !== "translation") {
            return NextResponse.json({ error: "Unsupported AI feature" }, { status: 400, headers: NO_STORE });
        }
        const saved = await saveAiFeatureConfig(
            "translation",
            {
                key_id: typeof body.key_id === "string" ? body.key_id : null,
                model: typeof body.model === "string" ? body.model : "",
            },
            authCheck.admin.email
        );
        return NextResponse.json(serializeAiConfig(saved), { headers: NO_STORE });
    } catch (error) {
        const message = error instanceof Error ? error.message : "Failed to save feature configuration";
        return NextResponse.json({ error: message }, { status: 400, headers: NO_STORE });
    }
}

export async function PATCH(request: NextRequest) {
    const authCheck = await requirePlatformAdmin();
    if (!authCheck.ok) return authCheck.response;

    try {
        const body = await request.json();
        const keyId = typeof body.keyId === "string" ? body.keyId.trim() : "";
        if (!keyId) {
            return NextResponse.json({ error: "keyId is required" }, { status: 400, headers: NO_STORE });
        }
        if (body.action === "test_translation") {
            const model = typeof body.model === "string" ? body.model.trim() : "";
            if (!model) {
                return NextResponse.json({ error: "model is required" }, { status: 400, headers: NO_STORE });
            }
            const result = await testTranslationWithModel(keyId, model);
            return NextResponse.json(result, { headers: NO_STORE });
        }
        const result = await testAiKey(keyId, authCheck.admin.email);
        return NextResponse.json(
            {
                ok: result.ok,
                models: result.models,
                error: result.error,
                config: serializeAiConfig(result.config),
            },
            { headers: NO_STORE }
        );
    } catch (error) {
        const message = error instanceof Error ? error.message : "Failed to test API key";
        return NextResponse.json({ error: message }, { status: 400, headers: NO_STORE });
    }
}

export async function DELETE(request: NextRequest) {
    const authCheck = await requirePlatformAdmin();
    if (!authCheck.ok) return authCheck.response;

    try {
        const keyId = request.nextUrl.searchParams.get("id")?.trim() || "";
        if (!keyId) {
            return NextResponse.json({ error: "Key id is required" }, { status: 400, headers: NO_STORE });
        }
        const saved = await deleteAiKey(keyId, authCheck.admin.email);
        return NextResponse.json(serializeAiConfig(saved), { headers: NO_STORE });
    } catch (error) {
        const message = error instanceof Error ? error.message : "Failed to delete API key";
        return NextResponse.json({ error: message }, { status: 400, headers: NO_STORE });
    }
}
