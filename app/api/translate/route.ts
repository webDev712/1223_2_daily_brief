import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getOrCreateTranslations } from "@/lib/aiClient";

const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(request: NextRequest) {
    try {
        const user = await getCurrentUser();
        if (!user) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
        }

        const body = await request.json().catch(() => null);
        const targetLocale = body?.targetLocale;
        if (targetLocale !== "es" && targetLocale !== "en") {
            return NextResponse.json({ error: "Invalid targetLocale" }, { status: 400, headers: NO_STORE });
        }

        const rawTexts = Array.isArray(body?.texts) ? body.texts : [];
        const result = await getOrCreateTranslations(user.company_id, rawTexts, targetLocale);
        return NextResponse.json(result, { headers: NO_STORE });
    } catch (error) {
        console.error("Translate API error:", error);
        return NextResponse.json({ available: false, translations: {} }, { headers: NO_STORE });
    }
}
