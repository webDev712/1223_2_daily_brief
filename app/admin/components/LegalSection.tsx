"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";

interface LegalSectionItem {
    header: string;
    description: string;
}

export default function LegalSection() {
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [showPreview, setShowPreview] = useState(false);

    const [title, setTitle] = useState("Terms of Use of Daily Brief");
    const [subtitle, setSubtitle] = useState("");
    const [published, setPublished] = useState(true);
    const [sections, setSections] = useState<LegalSectionItem[]>([]);
    const [updatedAt, setUpdatedAt] = useState<string | null>(null);
    const [updatedBy, setUpdatedBy] = useState<string | null>(null);

    const loadTerms = async () => {
        setLoading(true);
        try {
            const res = await fetch("/api/admin/legal?slug=terms-of-use");
            if (!res.ok) return;
            const data = await res.json();
            setTitle(data.title || "Terms of Use of Daily Brief");
            setSubtitle(data.subtitle || "");
            setPublished(data.published !== false);
            setSections(Array.isArray(data.sections) ? data.sections : []);
            setUpdatedAt(data.updated_at || null);
            setUpdatedBy(data.updated_by || null);
        } catch {
            toast.error("Failed to load Terms of Use");
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        loadTerms();
    }, []);

    const handleSave = async () => {
        if (!title.trim()) {
            toast.error("Title cannot be empty");
            return;
        }
        setSaving(true);
        try {
            const res = await fetch("/api/admin/legal", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    slug: "terms-of-use",
                    title,
                    subtitle,
                    published,
                    sections,
                }),
            });
            const payload = await res.json();
            if (!res.ok) {
                toast.error(payload.error || "Failed to save Terms of Use");
                return;
            }
            setUpdatedAt(payload.updated_at || null);
            setUpdatedBy(payload.updated_by || null);
            toast.success("Terms of Use saved & published");
        } catch {
            toast.error("Network error saving Terms of Use");
        } finally {
            setSaving(false);
        }
    };

    const moveSection = (idx: number, dir: -1 | 1) => {
        const target = idx + dir;
        if (target < 0 || target >= sections.length) return;
        const copy = [...sections];
        const tmp = copy[idx];
        copy[idx] = copy[target];
        copy[target] = tmp;
        setSections(copy);
    };

    const removeSection = (idx: number) => {
        setSections((prev) => prev.filter((_, i) => i !== idx));
    };

    const updateSection = (idx: number, field: keyof LegalSectionItem, val: string) => {
        setSections((prev) =>
            prev.map((sec, i) => (i === idx ? { ...sec, [field]: val } : sec))
        );
    };

    if (loading) {
        return <div className="pa-card">Loading Terms of Use editor...</div>;
    }

    return (
        <div className="pa-card" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
            <div className="pa-card-head" style={{ marginBottom: 0 }}>
                <div>
                    <h2 className="pa-card-title">Terms of Use Editor (/terms-of-use)</h2>
                    <p className="pa-card-sub">
                        {updatedAt
                            ? `Last saved ${new Date(updatedAt).toLocaleString()}${updatedBy ? ` by ${updatedBy}` : ""}`
                            : "Manage sections published on the public Terms of Use page"}
                    </p>
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <button
                        type="button"
                        className="pa-btn pa-btn-outline pa-btn-sm"
                        onClick={() => setShowPreview((p) => !p)}
                    >
                        {showPreview ? "Back to Editor" : "Preview"}
                    </button>
                    <a
                        href="/terms-of-use"
                        target="_blank"
                        rel="noreferrer"
                        className="pa-btn pa-btn-soft pa-btn-sm"
                    >
                        Open Public Page
                    </a>
                    <button
                        type="button"
                        className="pa-btn pa-btn-primary pa-btn-sm"
                        onClick={handleSave}
                        disabled={saving}
                    >
                        {saving ? "Saving..." : "Save Terms of Use"}
                    </button>
                </div>
            </div>

            {showPreview ? (
                <div className="pa-preview-box">
                    <h1 style={{ fontSize: 22, fontWeight: 700, margin: "0 0 8px 0" }}>{title}</h1>
                    {subtitle && (
                        <p style={{ fontSize: 13, color: "#667085", margin: "0 0 20px 0" }}>{subtitle}</p>
                    )}
                    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                        {sections.map((sec, idx) => (
                            <div key={idx}>
                                <h3 style={{ fontSize: 14, fontWeight: 600, margin: "0 0 4px 0" }}>
                                    {sec.header}
                                </h3>
                                <p style={{ fontSize: 13, color: "#475467", margin: 0, whiteSpace: "pre-line" }}>
                                    {sec.description}
                                </p>
                            </div>
                        ))}
                    </div>
                </div>
            ) : (
                <>
                    <div className="pa-grid-2">
                        <div className="pa-field">
                            <label className="pa-field-label">Page Title</label>
                            <input
                                type="text"
                                className="pa-input"
                                value={title}
                                onChange={(e) => setTitle(e.target.value)}
                            />
                        </div>
                        <div className="pa-field">
                            <label className="pa-field-label">Visibility</label>
                            <label className="pa-switch-row" style={{ height: 38, cursor: "pointer" }}>
                                <span style={{ fontSize: 13, fontWeight: 500 }}>
                                    {published ? "Published at /terms-of-use" : "Draft (hidden from public)"}
                                </span>
                                <input
                                    type="checkbox"
                                    checked={published}
                                    onChange={(e) => setPublished(e.target.checked)}
                                />
                            </label>
                        </div>
                    </div>

                    <div className="pa-field">
                        <label className="pa-field-label">Subtitle / Summary</label>
                        <input
                            type="text"
                            className="pa-input"
                            value={subtitle}
                            onChange={(e) => setSubtitle(e.target.value)}
                            placeholder="Please read these Terms of Use carefully..."
                        />
                    </div>

                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <span className="pa-field-label">Sections ({sections.length})</span>
                        <button
                            type="button"
                            className="pa-btn pa-btn-outline pa-btn-sm"
                            onClick={() =>
                                setSections((prev) => [
                                    ...prev,
                                    { header: `${prev.length + 1}. New Section`, description: "" },
                                ])
                            }
                        >
                            + Add Section
                        </button>
                    </div>

                    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                        {sections.map((sec, idx) => (
                            <div key={idx} className="pa-section-editor-card">
                                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                                    <span style={{ fontSize: 11, fontWeight: 700, color: "#667085", textTransform: "uppercase" }}>
                                        Section {idx + 1}
                                    </span>
                                    <div style={{ display: "flex", gap: 6 }}>
                                        <button
                                            type="button"
                                            className="pa-btn pa-btn-outline pa-btn-sm"
                                            disabled={idx === 0}
                                            onClick={() => moveSection(idx, -1)}
                                        >
                                            ↑
                                        </button>
                                        <button
                                            type="button"
                                            className="pa-btn pa-btn-outline pa-btn-sm"
                                            disabled={idx === sections.length - 1}
                                            onClick={() => moveSection(idx, 1)}
                                        >
                                            ↓
                                        </button>
                                        <button
                                            type="button"
                                            className="pa-btn pa-btn-danger-soft pa-btn-sm"
                                            onClick={() => removeSection(idx)}
                                        >
                                            Delete
                                        </button>
                                    </div>
                                </div>
                                <input
                                    type="text"
                                    className="pa-input"
                                    placeholder="Section header"
                                    value={sec.header}
                                    onChange={(e) => updateSection(idx, "header", e.target.value)}
                                />
                                <textarea
                                    className="pa-textarea"
                                    placeholder="Section text..."
                                    value={sec.description}
                                    onChange={(e) => updateSection(idx, "description", e.target.value)}
                                />
                            </div>
                        ))}
                    </div>
                </>
            )}
        </div>
    );
}
