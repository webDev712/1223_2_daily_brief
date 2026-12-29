import crypto from "crypto";
import { after } from "next/server";
import sql from "@/lib/db";
import { getAiConfig, getProviderMeta, resolveAiFeature, DEFAULT_TRANSLATION_PROMPT, type ResolvedAiFeature } from "@/lib/platformAi";
import { decryptPlatformSecret } from "@/lib/platformAdmin";

export type TranslationLocale = "en" | "es";

const CHUNK_MAX_ITEMS = 20;
const CHUNK_MAX_CHARS = 5000;
const MAX_BATCH_ITEMS = 100;
const MAX_TEXT_LENGTH = 4000;

let schemaReady: Promise<void> | null = null;

export function ensureTextTranslationsSchema(): Promise<void> {
    if (!schemaReady) {
        schemaReady = (async () => {
            await sql.query(`
                CREATE TABLE IF NOT EXISTS public.text_translations (
                    company_id uuid NOT NULL,
                    source_hash text NOT NULL,
                    target_locale text NOT NULL,
                    source_text text NOT NULL,
                    translated_text text NOT NULL,
                    provider text NOT NULL,
                    model text NOT NULL,
                    created_at timestamp with time zone NOT NULL DEFAULT NOW(),
                    PRIMARY KEY (company_id, source_hash, target_locale)
                );
            `);
            await sql.query(`
                CREATE INDEX IF NOT EXISTS idx_text_translations_lookup
                    ON public.text_translations (company_id, target_locale);
            `);
        })().catch((err) => {
            schemaReady = null;
            throw err;
        });
    }
    return schemaReady;
}

function hashText(text: string): string {
    return crypto.createHash("sha256").update(text).digest("hex");
}

function normalizeTexts(rawTexts: Array<string | null | undefined>): string[] {
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const item of rawTexts) {
        if (typeof item !== "string") continue;
        if (!item.trim() || item.length > MAX_TEXT_LENGTH) continue;
        if (seen.has(item)) continue;
        seen.add(item);
        unique.push(item);
        if (unique.length >= MAX_BATCH_ITEMS) break;
    }
    return unique;
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
    const trimmed = raw.trim();
    const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    const candidate = fenced ? fenced[1].trim() : trimmed;
    try {
        const parsed = JSON.parse(candidate);
        return parsed && typeof parsed === "object" && !Array.isArray(parsed)
            ? parsed as Record<string, unknown>
            : null;
    } catch {
        const start = candidate.indexOf("{");
        const end = candidate.lastIndexOf("}");
        if (start === -1 || end <= start) return null;
        try {
            const parsed = JSON.parse(candidate.slice(start, end + 1));
            return parsed && typeof parsed === "object" && !Array.isArray(parsed)
                ? parsed as Record<string, unknown>
                : null;
        } catch {
            return null;
        }
    }
}

async function callGeminiJson(
    config: ResolvedAiFeature,
    systemPrompt: string,
    userPrompt: string
): Promise<string> {
    const url = `${config.baseUrl}/models/${encodeURIComponent(config.model)}:generateContent?key=${encodeURIComponent(config.apiKey)}`;
    const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            systemInstruction: {
                parts: [{ text: systemPrompt }],
            },
            contents: [
                {
                    role: "user",
                    parts: [{ text: userPrompt }],
                },
            ],
            generationConfig: {
                temperature: 0.1,
                responseMimeType: "application/json",
            },
        }),
        signal: AbortSignal.timeout(25000),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
        throw new Error(data?.error?.message || `Gemini HTTP ${res.status}`);
    }
    const parts: Array<{ text?: unknown; thought?: unknown }> = Array.isArray(data?.candidates?.[0]?.content?.parts)
        ? data.candidates[0].content.parts
        : [];
    const text = parts
        .filter((p) => p?.thought !== true)
        .map((p) => (typeof p?.text === "string" ? p.text : ""))
        .join("");
    if (!text) {
        throw new Error("Empty Gemini response");
    }
    return text;
}

async function callOpenAiCompatibleJson(
    config: ResolvedAiFeature,
    systemPrompt: string,
    userPrompt: string
): Promise<string> {
    const baseMessages = [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
    ];
    const send = async (strict: boolean) =>
        fetch(`${config.baseUrl}/chat/completions`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${config.apiKey}`,
            },
            body: JSON.stringify(
                strict
                    ? {
                        model: config.model,
                        temperature: 0.1,
                        response_format: { type: "json_object" },
                        messages: baseMessages,
                    }
                    : {
                        model: config.model,
                        messages: baseMessages,
                    }
            ),
            signal: AbortSignal.timeout(25000),
        });

    let res = await send(true);
    if (res.status === 400) {
        res = await send(false);
    }
    const data = await res.json().catch(() => null);
    if (!res.ok) {
        throw new Error(data?.error?.message || `AI HTTP ${res.status}`);
    }
    const text = data?.choices?.[0]?.message?.content;
    if (typeof text !== "string" || !text.trim()) {
        throw new Error("Empty AI response");
    }
    return text;
}

function chunkTexts(texts: string[]): string[][] {
    const chunks: string[][] = [];
    let current: string[] = [];
    let currentChars = 0;

    for (const text of texts) {
        if (
            current.length > 0 &&
            (current.length >= CHUNK_MAX_ITEMS || currentChars + text.length > CHUNK_MAX_CHARS)
        ) {
            chunks.push(current);
            current = [];
            currentChars = 0;
        }
        current.push(text);
        currentChars += text.length;
    }
    if (current.length > 0) {
        chunks.push(current);
    }
    return chunks;
}

export async function translateBilingualWithConfig(
    config: ResolvedAiFeature,
    texts: string[]
): Promise<{
    provider: string;
    model: string;
    translations: Record<string, Partial<Record<TranslationLocale, string>>>;
}> {
    const systemPrompt = [
        config.prompt,
        "Respond strictly with a valid JSON object mapping each input string key (\"0\", \"1\", ...) to an object {\"en\": \"...\", \"es\": \"...\"} containing the English and Spanish versions.",
    ].join("\n\n");

    const translations: Record<string, Partial<Record<TranslationLocale, string>>> = {};
    const chunks = chunkTexts(texts);
    let succeededChunks = 0;
    let lastError: unknown = null;

    for (const chunk of chunks) {
        const inputMap: Record<string, string> = {};
        chunk.forEach((value, idx) => {
            inputMap[String(idx)] = value;
        });
        const userPrompt = JSON.stringify(inputMap);
        try {
            const raw = config.provider === "gemini"
                ? await callGeminiJson(config, systemPrompt, userPrompt)
                : await callOpenAiCompatibleJson(config, systemPrompt, userPrompt);
            const parsed = extractJsonObject(raw);
            if (!parsed) {
                continue;
            }
            succeededChunks += 1;
            chunk.forEach((original, idx) => {
                const entry = parsed[String(idx)];
                if (!entry || typeof entry !== "object" || Array.isArray(entry)) return;
                const record = entry as Record<string, unknown>;
                const enVal = typeof record.en === "string" && record.en.trim() ? record.en : undefined;
                const esVal = typeof record.es === "string" && record.es.trim() ? record.es : undefined;
                if (enVal || esVal) {
                    translations[original] = {
                        ...(enVal ? { en: enVal } : {}),
                        ...(esVal ? { es: esVal } : {}),
                    };
                }
            });
        } catch (err) {
            lastError = err;
        }
    }

    if (succeededChunks === 0 && lastError) {
        throw lastError;
    }

    return {
        provider: config.provider,
        model: config.model,
        translations,
    };
}

export async function translateBilingual(
    texts: string[]
): Promise<{
    available: boolean;
    provider?: string;
    model?: string;
    translations: Record<string, Partial<Record<TranslationLocale, string>>>;
}> {
    const config = await resolveAiFeature("translation");
    if (!config) {
        return { available: false, translations: {} };
    }
    const result = await translateBilingualWithConfig(config, texts);
    return {
        available: true,
        ...result,
    };
}

export async function testTranslationWithModel(
    keyId: string,
    model: string
): Promise<{
    ok: boolean;
    latencyMs: number;
    error?: string;
    samples?: {
        enSource: string;
        esResult: string;
        esSource: string;
        enResult: string;
    };
}> {
    const started = Date.now();
    const cfg = await getAiConfig();
    const key = cfg.keys.find((k) => k.id === keyId);
    if (!key) {
        return { ok: false, latencyMs: Date.now() - started, error: "Selected API key not found" };
    }
    const apiKey = decryptPlatformSecret(key.api_key_enc);
    if (!apiKey) {
        return { ok: false, latencyMs: Date.now() - started, error: "Failed to decrypt stored key" };
    }
    const trimmedModel = model.trim();
    if (!trimmedModel) {
        return { ok: false, latencyMs: Date.now() - started, error: "Model name is required" };
    }

    const enSource = "Press #3 is leaking steam, check before 2 PM.";
    const esSource = "Falta detergente en la lavadora 2.";

    try {
        const result = await translateBilingualWithConfig(
            {
                provider: key.provider,
                apiKey,
                model: trimmedModel,
                prompt: DEFAULT_TRANSLATION_PROMPT,
                baseUrl: getProviderMeta(key.provider).baseUrl,
            },
            [enSource, esSource]
        );
        const esResult = result.translations[enSource]?.es;
        const enResult = result.translations[esSource]?.en;
        if (!esResult || !enResult) {
            return {
                ok: false,
                latencyMs: Date.now() - started,
                error: "Model responded without valid EN/ES JSON translations",
            };
        }
        return {
            ok: true,
            latencyMs: Date.now() - started,
            samples: { enSource, esResult, esSource, enResult },
        };
    } catch (error) {
        return {
            ok: false,
            latencyMs: Date.now() - started,
            error: error instanceof Error ? error.message : "Translation test failed",
        };
    }
}

async function saveBilingualCache(
    companyId: string,
    provider: string,
    model: string,
    entries: Array<{ sourceHash: string; sourceText: string; locale: TranslationLocale; translatedText: string }>
) {
    if (!entries.length) return;
    await sql.query(
        `
            INSERT INTO text_translations (
                company_id, source_hash, target_locale, source_text, translated_text, provider, model
            )
            SELECT $1::uuid, u.source_hash, u.target_locale, u.source_text, u.translated_text, $2::text, $3::text
            FROM unnest($4::text[], $5::text[], $6::text[], $7::text[]) AS u(source_hash, target_locale, source_text, translated_text)
            ON CONFLICT (company_id, source_hash, target_locale) DO NOTHING
        `,
        [
            companyId,
            provider,
            model,
            entries.map((e) => e.sourceHash),
            entries.map((e) => e.locale),
            entries.map((e) => e.sourceText),
            entries.map((e) => e.translatedText),
        ]
    );
}

export async function getOrCreateTranslations(
    companyId: string,
    rawTexts: Array<string | null | undefined>,
    targetLocale: TranslationLocale
): Promise<{ available: boolean; translations: Record<string, string> }> {
    const uniqueTexts = normalizeTexts(rawTexts);
    if (!uniqueTexts.length) {
        return { available: true, translations: {} };
    }

    await ensureTextTranslationsSchema();

    const hashes = uniqueTexts.map(hashText);
    const hashToTexts = new Map<string, string[]>();
    uniqueTexts.forEach((text, idx) => {
        const h = hashes[idx];
        const bucket = hashToTexts.get(h);
        if (bucket) bucket.push(text);
        else hashToTexts.set(h, [text]);
    });

    const translations: Record<string, string> = {};
    const cachedRows: Array<{ source_hash: string; translated_text: string }> = await sql`
        SELECT source_hash, translated_text
        FROM text_translations
        WHERE company_id = ${companyId}
          AND target_locale = ${targetLocale}
          AND source_hash = ANY(${hashes}::text[])
    `;

    const cachedHashes = new Set<string>();
    for (const row of cachedRows) {
        cachedHashes.add(row.source_hash);
        const matched = hashToTexts.get(row.source_hash);
        if (!matched) continue;
        for (const text of matched) {
            translations[text] = row.translated_text;
        }
    }

    const misses = uniqueTexts.filter((_, idx) => !cachedHashes.has(hashes[idx]));
    if (!misses.length) {
        return { available: true, translations };
    }

    let aiResult: Awaited<ReturnType<typeof translateBilingual>>;
    try {
        aiResult = await translateBilingual(misses);
    } catch (error) {
        console.error("Translation provider error:", error);
        return { available: false, translations };
    }

    if (!aiResult.available) {
        return { available: false, translations };
    }

    const rowsToSave: Array<{
        sourceHash: string;
        sourceText: string;
        locale: TranslationLocale;
        translatedText: string;
    }> = [];

    for (const original of misses) {
        const pair = aiResult.translations[original];
        if (!pair) continue;
        const sourceHash = hashText(original);
        if (pair.en) {
            rowsToSave.push({ sourceHash, sourceText: original, locale: "en", translatedText: pair.en });
        }
        if (pair.es) {
            rowsToSave.push({ sourceHash, sourceText: original, locale: "es", translatedText: pair.es });
        }
        const targetVal = pair[targetLocale];
        if (targetVal) {
            translations[original] = targetVal;
        }
    }

    if (rowsToSave.length > 0 && aiResult.provider && aiResult.model) {
        await saveBilingualCache(companyId, aiResult.provider, aiResult.model, rowsToSave);
    }

    return { available: true, translations };
}

export function scheduleTranslations(
    companyId: string,
    rawTexts: Array<string | null | undefined>
) {
    const uniqueTexts = normalizeTexts(rawTexts);
    if (!uniqueTexts.length) return;

    after(async () => {
        try {
            const config = await resolveAiFeature("translation");
            if (!config) return;
            await ensureTextTranslationsSchema();

            const hashes = uniqueTexts.map(hashText);
            const existingRows: Array<{ source_hash: string; locale_count: number }> = await sql`
                SELECT source_hash, COUNT(*)::int AS locale_count
                FROM text_translations
                WHERE company_id = ${companyId}
                  AND target_locale IN ('en', 'es')
                  AND source_hash = ANY(${hashes}::text[])
                GROUP BY source_hash
            `;
            const completeHashes = new Set(
                existingRows.filter((r) => r.locale_count >= 2).map((r) => r.source_hash)
            );
            const misses = uniqueTexts.filter((_, idx) => !completeHashes.has(hashes[idx]));
            if (!misses.length) return;

            const aiResult = await translateBilingual(misses);
            if (!aiResult.available || !aiResult.provider || !aiResult.model) return;

            const rowsToSave: Array<{
                sourceHash: string;
                sourceText: string;
                locale: TranslationLocale;
                translatedText: string;
            }> = [];

            for (const original of misses) {
                const pair = aiResult.translations[original];
                if (!pair) continue;
                const sourceHash = hashText(original);
                if (pair.en) {
                    rowsToSave.push({ sourceHash, sourceText: original, locale: "en", translatedText: pair.en });
                }
                if (pair.es) {
                    rowsToSave.push({ sourceHash, sourceText: original, locale: "es", translatedText: pair.es });
                }
            }

            if (rowsToSave.length > 0) {
                await saveBilingualCache(companyId, aiResult.provider, aiResult.model, rowsToSave);
            }
        } catch (error) {
            console.error("Background translation error:", error);
        }
    });
}
