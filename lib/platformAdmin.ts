import crypto from "crypto";
import { NextResponse } from "next/server";
import { auth } from "@/auth";
import sql from "@/lib/db";
import { sanitizeRichHtml } from "@/lib/platformHtml";

const ENCRYPTION_ALGO = "aes-256-gcm";

function getEncryptionKey(): Buffer {
    const rawSecret =
        process.env.PLATFORM_SETTINGS_ENCRYPTION_KEY ||
        process.env.AUTH_SECRET ||
        process.env.NEXTAUTH_SECRET;
    if (!rawSecret) {
        if (process.env.NODE_ENV === "production") {
            throw new Error("Missing PLATFORM_SETTINGS_ENCRYPTION_KEY or AUTH_SECRET in production");
        }
        return crypto.createHash("sha256").update("platform-settings-v1:local-dev-secret").digest();
    }
    return crypto.createHash("sha256").update(`platform-settings-v1:${rawSecret}`).digest();
}

export function encryptPlatformSecret(plainText: string): string {
    if (!plainText) return "";
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv(ENCRYPTION_ALGO, getEncryptionKey(), iv);
    const encrypted = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

export function decryptPlatformSecret(payload?: string | null): string {
    if (!payload) return "";
    const parts = payload.split(":");
    if (parts.length !== 3) return "";
    try {
        const iv = Buffer.from(parts[0], "base64");
        const tag = Buffer.from(parts[1], "base64");
        const encrypted = Buffer.from(parts[2], "base64");
        const decipher = crypto.createDecipheriv(ENCRYPTION_ALGO, getEncryptionKey(), iv);
        decipher.setAuthTag(tag);
        const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
        return decrypted.toString("utf8");
    } catch {
        return "";
    }
}

export function maskSecret(secret?: string | null): string {
    if (!secret) return "";
    const trimmed = secret.trim();
    if (trimmed.length <= 10) return "••••••••";
    const prefix = trimmed.slice(0, 7);
    const suffix = trimmed.slice(-4);
    return `${prefix}••••••••${suffix}`;
}

export function isSafeHttpUrl(rawUrl: string, allowHttpLocal = false): boolean {
    try {
        const u = new URL(rawUrl.trim());
        if (u.protocol === "https:") return true;
        if (u.protocol === "http:") {
            if (!allowHttpLocal) return false;
            const host = u.hostname.toLowerCase();
            return host === "localhost" || host === "127.0.0.1";
        }
        return false;
    } catch {
        return false;
    }
}

export function isPrivateOrReservedHost(hostname: string): boolean {
    const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
    if (!h) return true;
    if (
        h === "localhost" ||
        h.endsWith(".localhost") ||
        h.endsWith(".local") ||
        h.endsWith(".internal") ||
        h === "::1" ||
        h === "0:0:0:0:0:0:0:1" ||
        h.startsWith("fe80:") ||
        h.startsWith("fc") ||
        h.startsWith("fd")
    ) {
        return true;
    }
    const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
    if (!ipv4) return false;
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
}

export function sanitizeEmailHtml(html: string): string {
    return sanitizeRichHtml(html);
}

export function getPlatformAdminEmails(): string[] {
    const raw = process.env.PLATFORM_ADMIN_EMAILS || "";
    const set = new Set(
        raw
            .split(/[\s,;]+/)
            .map((e) => e.trim().toLowerCase())
            .filter(Boolean)
    );
    return Array.from(set);
}

export function isPlatformAdminEmail(email?: string | null): boolean {
    if (!email) return false;
    const normalized = email.trim().toLowerCase();
    const list = getPlatformAdminEmails();
    return list.includes(normalized);
}

export interface PlatformAdminSession {
    email: string;
    name: string;
}

export async function getPlatformAdminSession(): Promise<PlatformAdminSession | null> {
    const session = await auth();
    const email = session?.user?.email?.trim().toLowerCase();
    if (!email || !isPlatformAdminEmail(email)) {
        return null;
    }
    return {
        email,
        name: session?.user?.name || email.split("@")[0],
    };
}

export async function requirePlatformAdmin(): Promise<
    | { ok: true; admin: PlatformAdminSession }
    | { ok: false; response: NextResponse }
> {
    const session = await auth();
    const email = session?.user?.email?.trim().toLowerCase();
    if (!session?.user || !email) {
        return {
            ok: false,
            response: NextResponse.json(
                { error: "Unauthorized" },
                { status: 401, headers: { "Cache-Control": "no-store" } }
            ),
        };
    }
    if (!isPlatformAdminEmail(email)) {
        return {
            ok: false,
            response: NextResponse.json(
                { error: "Forbidden" },
                { status: 403, headers: { "Cache-Control": "no-store" } }
            ),
        };
    }
    return {
        ok: true,
        admin: {
            email,
            name: session.user.name || email.split("@")[0],
        },
    };
}

export async function getPlatformSetting<T>(key: string, fallback: T): Promise<T> {
    try {
        const rows = await sql`
            SELECT value
            FROM platform_settings
            WHERE key = ${key}
            LIMIT 1;
        `;
        if (!rows.length || !rows[0].value) return fallback;
        return { ...fallback, ...(rows[0].value as object) } as T;
    } catch {
        return fallback;
    }
}

export async function setPlatformSetting(
    key: string,
    value: unknown,
    updatedBy?: string
): Promise<void> {
    await sql`
        INSERT INTO platform_settings (key, value, updated_at, updated_by)
        VALUES (${key}, ${JSON.stringify(value)}::jsonb, NOW(), ${updatedBy ?? null})
        ON CONFLICT (key) DO UPDATE
        SET value = EXCLUDED.value,
            updated_at = NOW(),
            updated_by = EXCLUDED.updated_by;
    `;
}
