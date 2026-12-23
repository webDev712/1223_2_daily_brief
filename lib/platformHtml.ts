export function sanitizeRichHtml(html: string): string {
    return html
        .replace(/<\s*(script|iframe|object|embed|form|meta|base|link|svg|math)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, "")
        .replace(/<\s*(script|iframe|object|embed|form|meta|base|link|svg|math)[^>]*\/?\s*>/gi, "")
        .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
        .replace(/(href|src|formaction|xlink:href)\s*=\s*(['"])\s*(?:javascript|vbscript|data):[^'"]*\2/gi, "$1=$2#$2")
        .replace(/(href|src|formaction|xlink:href)\s*=\s*(?:javascript|vbscript|data):[^\s>]+/gi, '$1="#"');
}

export function isSafeNavigationHref(rawUrl: string): boolean {
    const trimmed = String(rawUrl || "").trim();
    if (!trimmed) return false;
    if (trimmed.startsWith("/") || trimmed.startsWith("#")) return true;
    try {
        const parsed = new URL(trimmed);
        return parsed.protocol === "https:" || parsed.protocol === "http:";
    } catch {
        return false;
    }
}

export function isValidEmail(value: string): boolean {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export function isValidUuid(value: string): boolean {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function escapeHtmlText(value: string): string {
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

export function getAppBaseUrl(): string {
    return (process.env.AUTH_URL || process.env.NEXTAUTH_URL || "https://daytabrief.com").replace(/\/+$/, "");
}
