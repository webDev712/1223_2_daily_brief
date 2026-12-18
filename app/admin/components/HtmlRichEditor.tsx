"use client";

import { useEffect, useRef, useState } from "react";
import { isSafeNavigationHref, sanitizeRichHtml, escapeHtmlText } from "@/lib/platformHtml";

interface HtmlRichEditorProps {
    value: string;
    onChange: (nextHtml: string) => void;
    tokens?: string[];
    onResetDefault?: () => void;
}

export default function HtmlRichEditor({
    value,
    onChange,
    tokens = [],
    onResetDefault,
}: HtmlRichEditorProps) {
    const [mode, setMode] = useState<"visual" | "html">("visual");
    const [showLinkPanel, setShowLinkPanel] = useState(false);
    const [linkUrl, setLinkUrl] = useState("{{invite_link}}");
    const [linkLabel, setLinkLabel] = useState("Activate Daily Brief");
    const [linkAsButton, setLinkAsButton] = useState(true);

    const visualRef = useRef<HTMLDivElement | null>(null);
    const htmlRef = useRef<HTMLTextAreaElement | null>(null);
    const savedRangeRef = useRef<Range | null>(null);
    const lastSyncedRef = useRef<string>(value);

    useEffect(() => {
        if (mode !== "visual" || !visualRef.current) return;
        const safeValue = sanitizeRichHtml(value);
        if (visualRef.current.innerHTML !== safeValue) {
            visualRef.current.innerHTML = safeValue;
            lastSyncedRef.current = safeValue;
        }
    }, [mode, value]);

    const saveSelection = () => {
        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0 || !visualRef.current) return;
        const range = sel.getRangeAt(0);
        if (visualRef.current.contains(range.commonAncestorContainer)) {
            savedRangeRef.current = range.cloneRange();
        }
    };

    const restoreSelection = () => {
        if (!visualRef.current) return;
        visualRef.current.focus();
        const sel = window.getSelection();
        if (sel && savedRangeRef.current) {
            sel.removeAllRanges();
            sel.addRange(savedRangeRef.current);
        }
    };

    const emitVisualChange = () => {
        if (!visualRef.current) return;
        const next = sanitizeRichHtml(visualRef.current.innerHTML);
        lastSyncedRef.current = next;
        onChange(next);
    };

    const runCommand = (cmd: string, arg?: string) => {
        if (mode !== "visual") return;
        restoreSelection();
        document.execCommand(cmd, false, arg);
        saveSelection();
        emitVisualChange();
    };

    const insertHtmlAtCursor = (snippet: string) => {
        if (mode === "html" && htmlRef.current) {
            const el = htmlRef.current;
            const start = el.selectionStart ?? value.length;
            const end = el.selectionEnd ?? value.length;
            const next = value.slice(0, start) + snippet + value.slice(end);
            onChange(next);
            requestAnimationFrame(() => {
                el.focus();
                const pos = start + snippet.length;
                el.setSelectionRange(pos, pos);
            });
            return;
        }
        restoreSelection();
        document.execCommand("insertHTML", false, snippet);
        saveSelection();
        emitVisualChange();
    };

    const handleInsertLinkOrButton = () => {
        const rawUrl = linkUrl.trim() || "{{invite_link}}";
        const isToken = /^\{\{\s*[a-z0-9_]+\s*\}\}$/i.test(rawUrl);
        if (!isToken && !isSafeNavigationHref(rawUrl)) {
            return;
        }
        const safeUrl = escapeHtmlText(rawUrl);
        const safeText = escapeHtmlText(linkLabel.trim() || "Open Link");
        const snippet = linkAsButton
            ? `<p style="margin: 16px 0;"><a href="${safeUrl}" style="display: inline-block; background: #4361EE; color: #FFFFFF; text-decoration: none; font-weight: 600; font-size: 14px; padding: 10px 20px; border-radius: 8px;">${safeText}</a></p>`
            : `<a href="${safeUrl}" style="color: #4361EE; text-decoration: underline;">${safeText}</a>`;
        insertHtmlAtCursor(snippet);
        setShowLinkPanel(false);
    };

    const formatHtmlSource = () => {
        const formatted = value
            .replace(/>\s*</g, ">\n<")
            .trim();
        onChange(formatted);
    };

    return (
        <div className="pa-rte">
            <div className="pa-rte-topbar">
                <div className="pa-segmented">
                    <button
                        type="button"
                        className={`pa-seg-btn ${mode === "visual" ? "is-active" : ""}`}
                        onClick={() => setMode("visual")}
                    >
                        Visual Editor
                    </button>
                    <button
                        type="button"
                        className={`pa-seg-btn ${mode === "html" ? "is-active" : ""}`}
                        onClick={() => setMode("html")}
                    >
                        HTML Code
                    </button>
                </div>

                <div className="pa-pill-row">
                    {tokens.map((token) => (
                        <button
                            key={token}
                            type="button"
                            className="pa-pill"
                            style={{ height: 26, fontSize: 11 }}
                            onMouseDown={(e) => {
                                e.preventDefault();
                                saveSelection();
                            }}
                            onClick={() => insertHtmlAtCursor(token)}
                        >
                            + {token}
                        </button>
                    ))}
                    {onResetDefault && (
                        <button
                            type="button"
                            className="pa-btn pa-btn-outline pa-btn-sm"
                            style={{ height: 26, fontSize: 11 }}
                            onClick={onResetDefault}
                        >
                            Reset Default
                        </button>
                    )}
                </div>
            </div>

            {mode === "visual" ? (
                <div className="pa-rte-toolbar">
                    <button
                        type="button"
                        className="pa-rte-tool"
                        title="Heading"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => runCommand("formatBlock", "H2")}
                    >
                        H2
                    </button>
                    <button
                        type="button"
                        className="pa-rte-tool"
                        title="Paragraph"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => runCommand("formatBlock", "P")}
                    >
                        P
                    </button>
                    <span className="pa-rte-sep" />
                    <button
                        type="button"
                        className="pa-rte-tool"
                        style={{ fontWeight: 700 }}
                        title="Bold"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => runCommand("bold")}
                    >
                        B
                    </button>
                    <button
                        type="button"
                        className="pa-rte-tool"
                        style={{ fontStyle: "italic" }}
                        title="Italic"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => runCommand("italic")}
                    >
                        I
                    </button>
                    <button
                        type="button"
                        className="pa-rte-tool"
                        style={{ textDecoration: "underline" }}
                        title="Underline"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => runCommand("underline")}
                    >
                        U
                    </button>
                    <span className="pa-rte-sep" />
                    <button
                        type="button"
                        className="pa-rte-tool"
                        title="Bulleted list"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => runCommand("insertUnorderedList")}
                    >
                        List
                    </button>
                    <button
                        type="button"
                        className="pa-rte-tool"
                        title="Numbered list"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => runCommand("insertOrderedList")}
                    >
                        1. List
                    </button>
                    <span className="pa-rte-sep" />
                    <button
                        type="button"
                        className="pa-rte-tool"
                        title="Align Left"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => runCommand("justifyLeft")}
                    >
                        Left
                    </button>
                    <button
                        type="button"
                        className="pa-rte-tool"
                        title="Align Center"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => runCommand("justifyCenter")}
                    >
                        Center
                    </button>
                    <span className="pa-rte-sep" />
                    <button
                        type="button"
                        className="pa-rte-tool"
                        title="Insert CTA Button or Link"
                        onMouseDown={(e) => {
                            e.preventDefault();
                            saveSelection();
                        }}
                        onClick={() => setShowLinkPanel((v) => !v)}
                    >
                        + Link / Button
                    </button>
                    <button
                        type="button"
                        className="pa-rte-tool"
                        title="Horizontal Divider"
                        onMouseDown={(e) => {
                            e.preventDefault();
                            saveSelection();
                        }}
                        onClick={() => insertHtmlAtCursor(`<hr style="border:none;border-top:1px solid #EAECF0;margin:16px 0;" />`)}
                    >
                        Divider
                    </button>
                    <span className="pa-rte-sep" />
                    <div className="pa-rte-colors" title="Text color">
                        {["#101828", "#475467", "#4361EE", "#027A48", "#B42318"].map((col) => (
                            <button
                                key={col}
                                type="button"
                                className="pa-rte-color-dot"
                                style={{ backgroundColor: col }}
                                title={`Text color ${col}`}
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => runCommand("foreColor", col)}
                            />
                        ))}
                    </div>
                    <button
                        type="button"
                        className="pa-rte-tool"
                        title="Clear formatting"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => runCommand("removeFormat")}
                    >
                        Clear
                    </button>
                </div>
            ) : (
                <div className="pa-rte-toolbar" style={{ justifyContent: "space-between" }}>
                    <span style={{ fontSize: 12, color: "#667085" }}>
                        Raw HTML source (inline CSS recommended for email clients)
                    </span>
                    <button
                        type="button"
                        className="pa-rte-tool"
                        onClick={formatHtmlSource}
                    >
                        Format HTML
                    </button>
                </div>
            )}

            {showLinkPanel && mode === "visual" && (
                <div className="pa-rte-link-panel">
                    <div className="pa-grid-2" style={{ gap: 10 }}>
                        <div className="pa-field">
                            <label className="pa-field-label">Text</label>
                            <input
                                type="text"
                                className="pa-input"
                                style={{ height: 32 }}
                                value={linkLabel}
                                onChange={(e) => setLinkLabel(e.target.value)}
                            />
                        </div>
                        <div className="pa-field">
                            <label className="pa-field-label">URL or Variable</label>
                            <input
                                type="text"
                                className="pa-input"
                                style={{ height: 32 }}
                                value={linkUrl}
                                onChange={(e) => setLinkUrl(e.target.value)}
                            />
                        </div>
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                        <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "#475467", cursor: "pointer" }}>
                            <input
                                type="checkbox"
                                checked={linkAsButton}
                                onChange={(e) => setLinkAsButton(e.target.checked)}
                            />
                            Render as primary CTA button
                        </label>
                        <div style={{ display: "flex", gap: 8 }}>
                            <button
                                type="button"
                                className="pa-btn pa-btn-outline pa-btn-sm"
                                onClick={() => setShowLinkPanel(false)}
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                className="pa-btn pa-btn-primary pa-btn-sm"
                                onClick={handleInsertLinkOrButton}
                            >
                                Insert
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {mode === "visual" ? (
                <div
                    ref={visualRef}
                    className="pa-rte-visual"
                    contentEditable
                    suppressContentEditableWarning
                    onInput={emitVisualChange}
                    onKeyUp={saveSelection}
                    onMouseUp={saveSelection}
                    onBlur={saveSelection}
                />
            ) : (
                <textarea
                    ref={htmlRef}
                    className="pa-rte-code"
                    value={value}
                    onChange={(e) => onChange(e.target.value)}
                    spellCheck={false}
                />
            )}
        </div>
    );
}
