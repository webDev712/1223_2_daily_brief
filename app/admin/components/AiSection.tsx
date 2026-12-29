"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import type { AiProvider, PublicAiConfig, PublicAiKey } from "@/lib/platformAi";

function providerLabel(config: PublicAiConfig | null, provider: AiProvider): string {
    return config?.providers.find((p) => p.id === provider)?.label ?? provider;
}

export default function AiSection() {
    const [config, setConfig] = useState<PublicAiConfig | null>(null);
    const [loading, setLoading] = useState(true);

    const [editingId, setEditingId] = useState<string | null>(null);
    const [formProvider, setFormProvider] = useState<AiProvider>("gemini");
    const [formLabel, setFormLabel] = useState("");
    const [formKey, setFormKey] = useState("");
    const [savingKey, setSavingKey] = useState(false);
    const [testingKeyId, setTestingKeyId] = useState<string | null>(null);
    const [deletingKeyId, setDeletingKeyId] = useState<string | null>(null);

    const [trEnabled, setTrEnabled] = useState(false);
    const [trKeyId, setTrKeyId] = useState("");
    const [trModel, setTrModel] = useState("");
    const [trCustomModel, setTrCustomModel] = useState(false);
    const [trPrompt, setTrPrompt] = useState("");
    const [savingFeature, setSavingFeature] = useState(false);

    const applyConfig = useCallback((next: PublicAiConfig) => {
        setConfig(next);
        const tr = next.features.translation;
        setTrEnabled(Boolean(tr.enabled));
        setTrKeyId(tr.key_id ?? "");
        setTrModel(tr.model ?? "");
        setTrPrompt(tr.prompt ?? next.defaultPrompts.translation);
    }, []);

    useEffect(() => {
        let active = true;
        fetch("/api/admin/ai", { cache: "no-store" })
            .then(async (res) => {
                const data = await res.json();
                if (!active) return;
                if (!res.ok) {
                    toast.error(data.error || "Failed to load AI settings");
                    return;
                }
                applyConfig(data);
            })
            .catch(() => {
                if (active) toast.error("Failed to load AI settings");
            })
            .finally(() => {
                if (active) setLoading(false);
            });
        return () => {
            active = false;
        };
    }, [applyConfig]);

    const resetKeyForm = () => {
        setEditingId(null);
        setFormProvider("gemini");
        setFormLabel("");
        setFormKey("");
    };

    const handleEditKey = (item: PublicAiKey) => {
        setEditingId(item.id);
        setFormProvider(item.provider);
        setFormLabel(item.label);
        setFormKey("");
    };

    const handleSaveKey = async () => {
        const label = formLabel.trim();
        const apiKey = formKey.trim();
        if (!label) {
            toast.error("Enter a name for this key");
            return;
        }
        if (!editingId && !apiKey) {
            toast.error("Enter an API key");
            return;
        }
        setSavingKey(true);
        try {
            const res = await fetch("/api/admin/ai", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    id: editingId ?? undefined,
                    label,
                    provider: formProvider,
                    apiKey: apiKey || undefined,
                }),
            });
            const data = await res.json();
            if (!res.ok) {
                toast.error(data.error || "Failed to save API key");
                return;
            }
            const savedId = editingId;
            setConfig(data);
            if (savedId && trKeyId === savedId) {
                const updatedKey = (data as PublicAiConfig).keys.find((k) => k.id === savedId);
                const prevKey = config?.keys.find((k) => k.id === savedId);
                if (updatedKey && prevKey && updatedKey.provider !== prevKey.provider) {
                    const meta = (data as PublicAiConfig).providers.find((p) => p.id === updatedKey.provider);
                    setTrModel(meta?.defaultModel ?? "");
                }
            }
            resetKeyForm();
            toast.success(savedId ? "API key updated" : "API key added");
        } catch {
            toast.error("Failed to save API key");
        } finally {
            setSavingKey(false);
        }
    };

    const handleDeleteKey = async (item: PublicAiKey) => {
        if (!window.confirm(`Delete API key "${item.label}"?`)) return;
        setDeletingKeyId(item.id);
        try {
            const res = await fetch(`/api/admin/ai?id=${encodeURIComponent(item.id)}`, {
                method: "DELETE",
            });
            const data = await res.json();
            if (!res.ok) {
                toast.error(data.error || "Failed to delete API key");
                return;
            }
            if (editingId === item.id) resetKeyForm();
            setConfig(data);
            if (trKeyId === item.id) {
                setTrKeyId("");
                setTrModel("");
                setTrEnabled(false);
            }
            toast.success("API key deleted");
        } catch {
            toast.error("Failed to delete API key");
        } finally {
            setDeletingKeyId(null);
        }
    };

    const handleTestKey = async (keyId: string) => {
        setTestingKeyId(keyId);
        try {
            const res = await fetch("/api/admin/ai", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ keyId }),
            });
            const data = await res.json();
            if (!res.ok) {
                toast.error(data.error || "Failed to test API key");
                return;
            }
            if (data.config) {
                const nextConfig = data.config as PublicAiConfig;
                setConfig(nextConfig);
                if (trKeyId === keyId && !trModel.trim()) {
                    const testedKey = nextConfig.keys.find((k) => k.id === keyId);
                    const meta = testedKey
                        ? nextConfig.providers.find((p) => p.id === testedKey.provider)
                        : null;
                    const fallbackModel = meta?.defaultModel ?? (Array.isArray(data.models) ? data.models[0] : "");
                    if (fallbackModel) setTrModel(fallbackModel);
                }
            }
            if (data.ok) {
                toast.success(`Key verified (${Array.isArray(data.models) ? data.models.length : 0} models found)`);
            } else {
                toast.error(data.error || "Key check failed");
            }
        } catch {
            toast.error("Failed to test API key");
        } finally {
            setTestingKeyId(null);
        }
    };

    const selectedTrKey = useMemo(
        () => config?.keys.find((k) => k.id === trKeyId) ?? null,
        [config, trKeyId]
    );

    const liveModels = useMemo(
        () => (selectedTrKey?.models ?? []).filter(Boolean),
        [selectedTrKey]
    );

    const presetModels = useMemo(() => {
        if (!config || !selectedTrKey) return [];
        const meta = config.providers.find((p) => p.id === selectedTrKey.provider);
        return (meta?.presetModels ?? []).filter((m) => !liveModels.includes(m));
    }, [config, selectedTrKey, liveModels]);

    const allKnownModels = useMemo(
        () => [...liveModels, ...presetModels],
        [liveModels, presetModels]
    );

    const isCustomModelActive = trCustomModel || (Boolean(trModel) && !allKnownModels.includes(trModel));

    const handleSelectTrKey = (nextKeyId: string) => {
        setTrKeyId(nextKeyId);
        setTrCustomModel(false);
        const nextKey = config?.keys.find((k) => k.id === nextKeyId);
        if (!nextKey || !config) {
            setTrModel("");
            setTrEnabled(false);
            return;
        }
        const meta = config.providers.find((p) => p.id === nextKey.provider);
        const available = [...(nextKey.models ?? []), ...(meta?.presetModels ?? [])];
        if (!trModel || !available.includes(trModel)) {
            setTrModel(meta?.defaultModel ?? nextKey.models?.[0] ?? "");
        }
        if ((nextKey.models ?? []).length === 0 && nextKey.lastStatus !== "error") {
            void handleTestKey(nextKey.id);
        }
    };

    const handleSaveTranslation = async () => {
        if (trEnabled && !trKeyId) {
            toast.error("Select an API key first");
            return;
        }
        if (trEnabled && !trModel.trim()) {
            toast.error("Select or enter a model");
            return;
        }
        setSavingFeature(true);
        try {
            const res = await fetch("/api/admin/ai", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    feature: "translation",
                    enabled: trEnabled,
                    key_id: trKeyId || null,
                    model: trModel.trim(),
                    prompt: trPrompt,
                }),
            });
            const data = await res.json();
            if (!res.ok) {
                toast.error(data.error || "Failed to save translation settings");
                return;
            }
            applyConfig(data);
            toast.success("Translation settings saved");
        } catch {
            toast.error("Failed to save translation settings");
        } finally {
            setSavingFeature(false);
        }
    };

    const selectedProviderMeta = config?.providers.find((p) => p.id === formProvider);

    if (loading && !config) {
        return (
            <div className="pa-card">
                <p className="pa-field-hint" style={{ margin: 0 }}>Loading AI settings...</p>
            </div>
        );
    }

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
            <div className="pa-card" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
                <div className="pa-card-head">
                    <div>
                        <h2 className="pa-card-title">API Keys</h2>
                        <p className="pa-card-sub">
                            Add encrypted keys for Gemini, DeepSeek, OpenAI, or Grok, then assign them to features below.
                        </p>
                    </div>
                    <span className={`pa-badge ${(config?.keys.length ?? 0) > 0 ? "is-success" : "is-neutral"}`}>
                        {config?.keys.length ?? 0} saved
                    </span>
                </div>

                {config && config.keys.length > 0 ? (
                    <div className="pa-table-wrap">
                        <table className="pa-table">
                            <thead>
                                <tr>
                                    <th>Provider</th>
                                    <th>Label</th>
                                    <th>Key</th>
                                    <th>Status</th>
                                    <th>Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {config.keys.map((item) => {
                                    const inUse = config.features.translation.key_id === item.id && config.features.translation.enabled;
                                    return (
                                        <tr key={item.id}>
                                            <td>
                                                <span className="pa-badge is-brand">
                                                    {providerLabel(config, item.provider)}
                                                </span>
                                            </td>
                                            <td style={{ fontWeight: 600 }}>
                                                {item.label}
                                                {inUse && (
                                                    <span className="pa-badge is-purple" style={{ marginLeft: 8 }}>
                                                        Translation
                                                    </span>
                                                )}
                                            </td>
                                            <td style={{ fontFamily: "monospace", fontSize: 12, color: "#667085" }}>
                                                {item.maskedKey || "••••••••"}
                                            </td>
                                            <td>
                                                {item.lastStatus === "ok" ? (
                                                    <span className="pa-badge is-success">
                                                        Verified{item.models.length ? ` · ${item.models.length} models` : ""}
                                                    </span>
                                                ) : item.lastStatus === "error" ? (
                                                    <span className="pa-badge is-danger" title={item.lastError ?? undefined}>
                                                        Error
                                                    </span>
                                                ) : (
                                                    <span className="pa-badge is-neutral">Not tested</span>
                                                )}
                                            </td>
                                            <td>
                                                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                                                    <button
                                                        type="button"
                                                        className="pa-btn pa-btn-outline pa-btn-sm"
                                                        disabled={testingKeyId === item.id}
                                                        onClick={() => void handleTestKey(item.id)}
                                                    >
                                                        {testingKeyId === item.id ? "Testing..." : "Test"}
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className="pa-btn pa-btn-soft pa-btn-sm"
                                                        onClick={() => handleEditKey(item)}
                                                    >
                                                        Edit
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className="pa-btn pa-btn-danger-soft pa-btn-sm"
                                                        disabled={deletingKeyId === item.id}
                                                        onClick={() => void handleDeleteKey(item)}
                                                    >
                                                        {deletingKeyId === item.id ? "..." : "Delete"}
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                ) : (
                    <div className="pa-banner is-info">
                        <div>
                            <p className="pa-banner-title">No API keys added yet</p>
                            <p className="pa-banner-desc">
                                Add at least one provider key below to enable translation.
                            </p>
                        </div>
                    </div>
                )}

                <div
                    style={{
                        borderTop: "1px solid #EAECF0",
                        paddingTop: 16,
                        display: "flex",
                        flexDirection: "column",
                        gap: 12,
                    }}
                >
                    <div style={{ fontSize: 13, fontWeight: 700, color: "#101828" }}>
                        {editingId ? "Edit API Key" : "Add API Key"}
                    </div>
                    <div className="pa-grid-2">
                        <div className="pa-field">
                            <label className="pa-field-label">Provider</label>
                            <select
                                className="pa-select"
                                value={formProvider}
                                onChange={(e) => setFormProvider(e.target.value as AiProvider)}
                            >
                                {(config?.providers ?? []).map((p) => (
                                    <option key={p.id} value={p.id}>{p.label}</option>
                                ))}
                            </select>
                        </div>

                        <div className="pa-field">
                            <label className="pa-field-label">Label</label>
                            <input
                                type="text"
                                className="pa-input"
                                placeholder="e.g. Gemini Production"
                                value={formLabel}
                                onChange={(e) => setFormLabel(e.target.value)}
                            />
                        </div>
                    </div>

                    <div className="pa-field">
                        <label className="pa-field-label">
                            API Key {editingId ? "(leave blank to keep current)" : ""}
                        </label>
                        <input
                            type="password"
                            autoComplete="new-password"
                            className="pa-input"
                            placeholder={editingId ? "••••••••••••" : (selectedProviderMeta?.keyPlaceholder ?? "API key")}
                            value={formKey}
                            onChange={(e) => setFormKey(e.target.value)}
                        />
                    </div>

                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        <button
                            type="button"
                            className="pa-btn pa-btn-primary"
                            disabled={savingKey}
                            onClick={() => void handleSaveKey()}
                        >
                            {savingKey ? "Saving..." : editingId ? "Save Key Changes" : "Add Key"}
                        </button>
                        {editingId && (
                            <button
                                type="button"
                                className="pa-btn pa-btn-outline"
                                onClick={resetKeyForm}
                            >
                                Cancel
                            </button>
                        )}
                    </div>
                </div>
            </div>

            <div className="pa-card" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                <div className="pa-card-head">
                    <div>
                        <h2 className="pa-card-title">Translation</h2>
                        <p className="pa-card-sub">
                            Bidirectional EN ↔ ES translation for Action Tracker entries, Findings, Tasks, and Handoff notes. Everyone writes in their native language and sees entries in their selected interface language; originals are preserved and cached in PostgreSQL.
                        </p>
                    </div>
                    <span className={`pa-badge ${config?.features.translation.enabled ? "is-success" : "is-neutral"}`}>
                        {config?.features.translation.enabled ? "Active" : "Disabled"}
                    </span>
                </div>

                <label className="pa-switch-row" style={{ cursor: (config?.keys.length ?? 0) > 0 ? "pointer" : "not-allowed" }}>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>Enable Bidirectional Translation (EN ↔ ES)</div>
                    <input
                        type="checkbox"
                        disabled={(config?.keys.length ?? 0) === 0}
                        checked={trEnabled}
                        onChange={(e) => setTrEnabled(e.target.checked)}
                    />
                </label>

                <div className="pa-grid-2">
                    <div className="pa-field">
                        <label className="pa-field-label">API Key</label>
                        <select
                            className="pa-select"
                            value={trKeyId}
                            onChange={(e) => handleSelectTrKey(e.target.value)}
                            disabled={(config?.keys.length ?? 0) === 0}
                        >
                            <option value="">Select a saved key...</option>
                            {(config?.keys ?? []).map((item) => (
                                <option key={item.id} value={item.id}>
                                    {providerLabel(config, item.provider)} · {item.label}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div className="pa-field">
                        <label className="pa-field-label">Model</label>
                        <div style={{ display: "flex", gap: 8 }}>
                            <select
                                className="pa-select"
                                style={{ flex: 1 }}
                                value={isCustomModelActive ? "__custom__" : trModel}
                                disabled={!selectedTrKey}
                                onChange={(e) => {
                                    const val = e.target.value;
                                    if (val === "__custom__") {
                                        setTrCustomModel(true);
                                    } else {
                                        setTrCustomModel(false);
                                        setTrModel(val);
                                    }
                                }}
                            >
                                {!selectedTrKey && <option value="">Select a key first</option>}
                                {selectedTrKey && !trModel && <option value="">Select a model...</option>}
                                {liveModels.length > 0 && (
                                    <optgroup label={`From ${providerLabel(config, selectedTrKey!.provider)} API (${liveModels.length})`}>
                                        {liveModels.map((m) => (
                                            <option key={m} value={m}>{m}</option>
                                        ))}
                                    </optgroup>
                                )}
                                {presetModels.length > 0 && (
                                    <optgroup label={liveModels.length > 0 ? "Other presets" : "Presets (click Refresh to load live list)"}>
                                        {presetModels.map((m) => (
                                            <option key={m} value={m}>{m}</option>
                                        ))}
                                    </optgroup>
                                )}
                                {selectedTrKey && (
                                    <option value="__custom__">Custom model ID...</option>
                                )}
                            </select>
                            <button
                                type="button"
                                className="pa-btn pa-btn-outline pa-btn-sm"
                                disabled={!selectedTrKey || testingKeyId === selectedTrKey.id}
                                onClick={() => selectedTrKey && void handleTestKey(selectedTrKey.id)}
                            >
                                {testingKeyId === selectedTrKey?.id ? "Loading..." : "Refresh"}
                            </button>
                        </div>
                        {selectedTrKey && isCustomModelActive && (
                            <input
                                type="text"
                                className="pa-input"
                                style={{ marginTop: 8 }}
                                placeholder={
                                    config?.providers.find((p) => p.id === selectedTrKey.provider)?.defaultModel ?? "Enter model ID"
                                }
                                value={trModel}
                                onChange={(e) => setTrModel(e.target.value)}
                            />
                        )}
                        <span className="pa-field-hint">
                            {selectedTrKey
                                ? liveModels.length > 0
                                    ? `${liveModels.length} live models loaded from ${providerLabel(config, selectedTrKey.provider)} API.`
                                    : "Click Refresh to fetch the live model list from the provider API."
                                : "Choose a saved API key to load available models."}
                        </span>
                    </div>
                </div>

                <div className="pa-field">
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                        <label className="pa-field-label" style={{ margin: 0 }}>Translation Instructions</label>
                        <button
                            type="button"
                            className="pa-btn pa-btn-soft pa-btn-sm"
                            onClick={() => config && setTrPrompt(config.defaultPrompts.translation)}
                        >
                            Reset default
                        </button>
                    </div>
                    <textarea
                        className="pa-textarea"
                        rows={5}
                        value={trPrompt}
                        onChange={(e) => setTrPrompt(e.target.value)}
                    />
                    <span className="pa-field-hint">
                        Sent as the system instruction for every translation batch.
                    </span>
                </div>

                <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                    <button
                        type="button"
                        className="pa-btn pa-btn-primary"
                        disabled={savingFeature}
                        onClick={() => void handleSaveTranslation()}
                    >
                        {savingFeature ? "Saving..." : "Save Translation Settings"}
                    </button>
                </div>
            </div>
        </div>
    );
}
