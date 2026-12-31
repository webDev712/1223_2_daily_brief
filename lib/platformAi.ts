import crypto from "crypto";
import {
    decryptPlatformSecret,
    encryptPlatformSecret,
    getPlatformSetting,
    maskSecret,
    setPlatformSetting,
} from "@/lib/platformAdmin";

export type AiProvider = "gemini" | "deepseek" | "openai" | "grok";

export type AiFeatureKey = "translation";

export const AI_PROVIDERS: Array<{
    id: AiProvider;
    label: string;
    baseUrl: string;
    keyPlaceholder: string;
    defaultModel: string;
    presetModels: string[];
}> = [
    {
        id: "gemini",
        label: "Gemini",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        keyPlaceholder: "AIza...",
        defaultModel: "gemini-2.5-flash",
        presetModels: [
            "gemini-2.5-flash",
            "gemini-2.5-flash-lite",
            "gemini-2.5-pro",
            "gemini-2.0-flash",
        ],
    },
    {
        id: "deepseek",
        label: "DeepSeek",
        baseUrl: "https://api.deepseek.com",
        keyPlaceholder: "sk-...",
        defaultModel: "deepseek-chat",
        presetModels: [
            "deepseek-chat",
            "deepseek-reasoner",
        ],
    },
    {
        id: "openai",
        label: "OpenAI",
        baseUrl: "https://api.openai.com/v1",
        keyPlaceholder: "sk-...",
        defaultModel: "gpt-4.1-mini",
        presetModels: [
            "gpt-4.1-mini",
            "gpt-4.1-nano",
            "gpt-4.1",
            "gpt-4o-mini",
            "gpt-4o",
        ],
    },
    {
        id: "grok",
        label: "Grok",
        baseUrl: "https://api.x.ai/v1",
        keyPlaceholder: "xai-...",
        defaultModel: "grok-3-mini",
        presetModels: [
            "grok-3-mini",
            "grok-3",
            "grok-2-latest",
        ],
    },
];

export const DEFAULT_TRANSLATION_PROMPT = [
    "You are translating department names, report titles, report descriptions, and operational entries from Daily Brief and Action Tracker for dry cleaning, laundry, and production facilities.",
    "Employees write in their native language (English, Spanish, or mixed/other). For each entry, produce both a natural English (en) and a natural Spanish (es) version using concise workplace operations terminology.",
    "Translate department names, report titles, and report descriptions naturally (for example, Production ↔ Producción, Delivery ↔ Entregas, Maintenance ↔ Mantenimiento). Keep @mentions, person names, company names, URLs, image links, equipment or product model names, serial numbers, quantities, units, IDs, codes, and abbreviations unchanged.",
    "Preserve line breaks and punctuation. If an entry is already cleanly in English, keep the en value unchanged and translate es; if already cleanly in Spanish, keep the es value unchanged and translate en; if it contains only codes, person names, or numbers, keep both unchanged.",
    "Do not add explanations, notes, or extra text.",
].join("\n");

const AI_SETTINGS_KEY = "ai_config";

export function isAiProvider(value: unknown): value is AiProvider {
    return value === "gemini" || value === "deepseek" || value === "openai" || value === "grok";
}

export function getProviderMeta(provider: AiProvider) {
    return AI_PROVIDERS.find((p) => p.id === provider) ?? AI_PROVIDERS[0];
}

export interface StoredAiKey {
    id: string;
    label: string;
    provider: AiProvider;
    api_key_enc: string;
    created_at: string;
    updated_at: string;
    last_tested_at?: string | null;
    last_status?: "ok" | "error" | null;
    last_error?: string | null;
    models?: string[];
}

export interface StoredAiFeatureConfig {
    enabled: boolean;
    key_id: string | null;
    model: string;
    prompt: string;
}

export interface StoredAiSettings {
    keys: StoredAiKey[];
    features: Record<AiFeatureKey, StoredAiFeatureConfig>;
}

export interface PublicAiKey {
    id: string;
    label: string;
    provider: AiProvider;
    maskedKey: string;
    createdAt: string;
    updatedAt: string;
    lastTestedAt: string | null;
    lastStatus: "ok" | "error" | null;
    lastError: string | null;
    models: string[];
}

export interface PublicAiConfig {
    providers: typeof AI_PROVIDERS;
    defaultPrompts: Record<AiFeatureKey, string>;
    keys: PublicAiKey[];
    features: Record<AiFeatureKey, StoredAiFeatureConfig>;
}

export interface ResolvedAiFeature {
    provider: AiProvider;
    apiKey: string;
    model: string;
    prompt: string;
    baseUrl: string;
}

function defaultAiSettings(): StoredAiSettings {
    return {
        keys: [],
        features: {
            translation: {
                enabled: false,
                key_id: null,
                model: "",
                prompt: DEFAULT_TRANSLATION_PROMPT,
            },
        },
    };
}

function assignProviderLabels(keys: StoredAiKey[]): StoredAiKey[] {
    const totals: Record<AiProvider, number> = { gemini: 0, deepseek: 0, openai: 0, grok: 0 };
    for (const k of keys) totals[k.provider] += 1;
    const seen: Record<AiProvider, number> = { gemini: 0, deepseek: 0, openai: 0, grok: 0 };
    return keys.map((k) => {
        seen[k.provider] += 1;
        const base = getProviderMeta(k.provider).label;
        const label = totals[k.provider] > 1 ? `${base} ${seen[k.provider]}` : base;
        return k.label === label ? k : { ...k, label };
    });
}

function normalizeAiSettings(raw: Partial<StoredAiSettings> | null | undefined): StoredAiSettings {
    const base = defaultAiSettings();
    const rawKeys = Array.isArray(raw?.keys)
        ? raw.keys.filter(
            (k): k is StoredAiKey =>
                Boolean(k) &&
                typeof k.id === "string" &&
                isAiProvider(k.provider) &&
                typeof k.api_key_enc === "string"
        )
        : [];
    const keys = assignProviderLabels(rawKeys);
    const rawTr = raw?.features?.translation;
    const keyId = typeof rawTr?.key_id === "string" && keys.some((k) => k.id === rawTr.key_id)
        ? rawTr.key_id
        : null;
    return {
        keys,
        features: {
            translation: {
                enabled: rawTr?.enabled === true && Boolean(keyId),
                key_id: keyId,
                model: typeof rawTr?.model === "string" ? rawTr.model.trim() : "",
                prompt: base.features.translation.prompt,
            },
        },
    };
}

export async function getAiConfig(): Promise<StoredAiSettings> {
    const raw = await getPlatformSetting<StoredAiSettings>(AI_SETTINGS_KEY, defaultAiSettings());
    return normalizeAiSettings(raw);
}

export function serializeAiConfig(cfg: StoredAiSettings): PublicAiConfig {
    return {
        providers: AI_PROVIDERS,
        defaultPrompts: {
            translation: DEFAULT_TRANSLATION_PROMPT,
        },
        keys: cfg.keys.map((k) => ({
            id: k.id,
            label: k.label,
            provider: k.provider,
            maskedKey: maskSecret(decryptPlatformSecret(k.api_key_enc)),
            createdAt: k.created_at,
            updatedAt: k.updated_at,
            lastTestedAt: k.last_tested_at ?? null,
            lastStatus: k.last_status ?? null,
            lastError: k.last_error ?? null,
            models: Array.isArray(k.models) ? k.models : [],
        })),
        features: cfg.features,
    };
}

export async function getPublicAiConfig(): Promise<PublicAiConfig> {
    const cfg = await getAiConfig();
    return serializeAiConfig(cfg);
}

export async function upsertAiKey(
    input: { id?: string; provider: AiProvider; apiKey?: string },
    updatedBy?: string
): Promise<StoredAiSettings> {
    const cfg = await getAiConfig();
    const now = new Date().toISOString();
    const trimmedKey = input.apiKey?.trim() ?? "";

    if (input.id) {
        const idx = cfg.keys.findIndex((k) => k.id === input.id);
        if (idx === -1) {
            throw new Error("API key not found");
        }
        const existing = cfg.keys[idx];
        const providerChanged = existing.provider !== input.provider;
        const secretToTest = trimmedKey || (providerChanged ? decryptPlatformSecret(existing.api_key_enc) : "");
        const probe = secretToTest ? await fetchProviderModels(input.provider, secretToTest) : null;
        cfg.keys[idx] = {
            ...existing,
            provider: input.provider,
            api_key_enc: trimmedKey ? encryptPlatformSecret(trimmedKey) : existing.api_key_enc,
            updated_at: now,
            ...(probe
                ? {
                    last_tested_at: now,
                    last_status: probe.ok ? "ok" : "error",
                    last_error: probe.ok ? null : (probe.error ?? "Connection failed"),
                    models: probe.ok ? probe.models : [],
                }
                : {}),
        };
        if (providerChanged && cfg.features.translation.key_id === existing.id) {
            cfg.features.translation.model = getProviderMeta(input.provider).defaultModel;
        }
    } else {
        if (!trimmedKey) {
            throw new Error("API key is required");
        }
        const probe = await fetchProviderModels(input.provider, trimmedKey);
        cfg.keys.push({
            id: crypto.randomUUID(),
            label: getProviderMeta(input.provider).label,
            provider: input.provider,
            api_key_enc: encryptPlatformSecret(trimmedKey),
            created_at: now,
            updated_at: now,
            last_tested_at: now,
            last_status: probe.ok ? "ok" : "error",
            last_error: probe.ok ? null : (probe.error ?? "Connection failed"),
            models: probe.ok ? probe.models : [],
        });
    }

    cfg.keys = assignProviderLabels(cfg.keys);
    await setPlatformSetting(AI_SETTINGS_KEY, cfg, updatedBy);
    return cfg;
}

export async function deleteAiKey(
    keyId: string,
    updatedBy?: string
): Promise<StoredAiSettings> {
    const cfg = await getAiConfig();
    const nextKeys = cfg.keys.filter((k) => k.id !== keyId);
    if (nextKeys.length === cfg.keys.length) {
        throw new Error("API key not found");
    }
    cfg.keys = assignProviderLabels(nextKeys);
    if (cfg.features.translation.key_id === keyId) {
        cfg.features.translation.key_id = null;
        cfg.features.translation.enabled = false;
    }
    await setPlatformSetting(AI_SETTINGS_KEY, cfg, updatedBy);
    return cfg;
}

export async function saveAiFeatureConfig(
    feature: AiFeatureKey,
    input: { key_id: string | null; model: string },
    updatedBy?: string
): Promise<StoredAiSettings> {
    const cfg = await getAiConfig();
    const keyId = input.key_id?.trim() || null;
    const model = input.model?.trim() || "";

    if (keyId) {
        if (!cfg.keys.some((k) => k.id === keyId)) {
            throw new Error("Selected API key not found");
        }
        if (!model) {
            throw new Error("Model name is required");
        }
    }

    cfg.features[feature] = {
        enabled: Boolean(keyId && model),
        key_id: keyId,
        model: keyId ? model : "",
        prompt: DEFAULT_TRANSLATION_PROMPT,
    };
    await setPlatformSetting(AI_SETTINGS_KEY, cfg, updatedBy);
    return cfg;
}

const NON_CHAT_MODEL_RE = /(embedding|whisper|tts|dall-e|imagen|veo|lyria|sora|moderation|transcribe|babbage|davinci|realtime|audio|image|video|aqa|robotics|computer-use)/i;

export async function fetchProviderModels(
    provider: AiProvider,
    apiKey: string
): Promise<{ ok: boolean; models: string[]; error?: string }> {
    const meta = getProviderMeta(provider);
    try {
        if (provider === "gemini") {
            const url = `${meta.baseUrl}/models?key=${encodeURIComponent(apiKey)}&pageSize=1000`;
            const res = await fetch(url, {
                method: "GET",
                signal: AbortSignal.timeout(15000),
            });
            const data = await res.json().catch(() => null);
            if (!res.ok) {
                return {
                    ok: false,
                    models: [],
                    error: data?.error?.message || `HTTP ${res.status}`,
                };
            }
            const rawModels: Array<{ name?: unknown; supportedGenerationMethods?: unknown }> =
                Array.isArray(data?.models) ? data.models : [];
            const list: string[] = rawModels
                .filter((m) =>
                    Array.isArray(m?.supportedGenerationMethods) &&
                    m.supportedGenerationMethods.includes("generateContent")
                )
                .map((m) => String(m?.name || "").replace(/^models\//, ""))
                .filter((name: string) => Boolean(name) && !NON_CHAT_MODEL_RE.test(name));
            return {
                ok: true,
                models: Array.from(new Set(list)).sort((a, b) => a.localeCompare(b)),
            };
        }

        const res = await fetch(`${meta.baseUrl}/models`, {
            method: "GET",
            headers: {
                Authorization: `Bearer ${apiKey}`,
            },
            signal: AbortSignal.timeout(15000),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) {
            return {
                ok: false,
                models: [],
                error: data?.error?.message || data?.error || `HTTP ${res.status}`,
            };
        }
        const rawList: Array<{ id?: unknown }> = Array.isArray(data?.data) ? data.data : [];
        const list: string[] = rawList
            .map((m) => String(m?.id || "").trim())
            .filter((name: string) => Boolean(name) && !NON_CHAT_MODEL_RE.test(name));
        return {
            ok: true,
            models: Array.from(new Set(list)).sort((a, b) => a.localeCompare(b)),
        };
    } catch (error) {
        return {
            ok: false,
            models: [],
            error: error instanceof Error ? error.message : "Network error",
        };
    }
}

export async function testAiKey(
    keyId: string,
    updatedBy?: string
): Promise<{ ok: boolean; models: string[]; error?: string; config: StoredAiSettings }> {
    const cfg = await getAiConfig();
    const idx = cfg.keys.findIndex((k) => k.id === keyId);
    if (idx === -1) {
        throw new Error("API key not found");
    }
    const key = cfg.keys[idx];
    const apiKey = decryptPlatformSecret(key.api_key_enc);
    if (!apiKey) {
        cfg.keys[idx] = {
            ...key,
            last_tested_at: new Date().toISOString(),
            last_status: "error",
            last_error: "Failed to decrypt stored key",
        };
        await setPlatformSetting(AI_SETTINGS_KEY, cfg, updatedBy);
        return { ok: false, models: [], error: "Failed to decrypt stored key", config: cfg };
    }

    const result = await fetchProviderModels(key.provider, apiKey);
    cfg.keys[idx] = {
        ...key,
        last_tested_at: new Date().toISOString(),
        last_status: result.ok ? "ok" : "error",
        last_error: result.ok ? null : (result.error ?? "Connection failed"),
        models: result.ok ? result.models : (key.models ?? []),
    };
    await setPlatformSetting(AI_SETTINGS_KEY, cfg, updatedBy);
    return { ok: result.ok, models: result.models, error: result.error, config: cfg };
}

export async function resolveAiFeature(feature: AiFeatureKey): Promise<ResolvedAiFeature | null> {
    const cfg = await getAiConfig();
    const feat = cfg.features[feature];
    if (!feat?.enabled || !feat.key_id || !feat.model) return null;
    const key = cfg.keys.find((k) => k.id === feat.key_id);
    if (!key) return null;
    const apiKey = decryptPlatformSecret(key.api_key_enc);
    if (!apiKey) return null;
    const meta = getProviderMeta(key.provider);
    return {
        provider: key.provider,
        apiKey,
        model: feat.model,
        prompt: DEFAULT_TRANSLATION_PROMPT,
        baseUrl: meta.baseUrl,
    };
}
