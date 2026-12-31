import { after } from "next/server";
import sql, { pool } from "@/lib/db";
import { escapeHtml, getAppBaseUrl, sendEmail } from "@/lib/mailer";
import { ensurePushSubscriptionSchema, sendPushPayloads, type DynamicPushPayload } from "@/lib/push";
import { isOutboundEmailBlocked, isOutboundPushBlocked } from "@/lib/outboundGuard";
import { getPlatformSetting } from "@/lib/platformAdmin";
import {
    DEFAULT_COMPANY_NOTIFICATION_CONFIG,
    NOTIFICATION_EVENT_MAP,
    NOTIFICATION_GROUP_MAP,
    NOTIFICATION_PREFERENCE_GROUPS,
    normalizeCompanyNotificationConfig,
    type CompanyNotificationConfig,
    type NotificationEventKey,
    type NotificationPreferenceGroupKey,
    type NotificationTone,
} from "@/lib/notificationEvents";

export interface NotificationDetailRow {
    label: string;
    value: string;
}

export interface NotificationDigestRow {
    title: string;
    subtitle?: string;
    badge?: string;
    url?: string;
}

export interface NotificationDispatchItem {
    eventKey: NotificationEventKey;
    recipientUserIds: string[];
    actorUserId?: string | null;
    title: string;
    body: string;
    emailSubject?: string;
    ctaLabel?: string;
    url: string;
    details?: NotificationDetailRow[];
    digestRows?: NotificationDigestRow[];
    tone?: NotificationTone;
    dedupeKey?: string;
    emailCooldownKey?: string;
    emailCooldownMinutes?: number;
    tag?: string;
    meta?: Record<string, unknown>;
    chat?: {
        fromUserId: string;
        text: string;
    };
    localized?: {
        en?: { title?: string; body?: string; emailSubject?: string; ctaLabel?: string };
        es?: { title?: string; body?: string; emailSubject?: string; ctaLabel?: string };
    };
}

export interface UserNotificationPreferencesResponse {
    isManager: boolean;
    global: {
        email_enabled: boolean;
        push_enabled: boolean;
    };
    groups: Record<NotificationPreferenceGroupKey, { email_enabled: boolean; push_enabled: boolean }>;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_EMAIL_CONCURRENCY = 5;
const MAX_EMAILS_PER_USER_PER_HOUR = 20;

let notificationSchemaPromise: Promise<void> | null = null;

async function runWithConcurrency<T>(
    items: T[],
    limit: number,
    worker: (item: T) => Promise<void>
): Promise<void> {
    if (!items.length) return;
    const size = Math.max(1, Math.min(limit, items.length));
    let cursor = 0;
    const workers = Array.from({ length: size }, async () => {
        while (true) {
            const idx = cursor++;
            if (idx >= items.length) break;
            try {
                await worker(items[idx]);
            } catch (err) {
                console.error("Notification worker error:", err);
            }
        }
    });
    await Promise.all(workers);
}

export async function ensureNotificationSchema(): Promise<void> {
    if (!notificationSchemaPromise) {
        notificationSchemaPromise = (async () => {
            await ensurePushSubscriptionSchema();
            await pool.query(`
                CREATE TABLE IF NOT EXISTS public.platform_settings (
                    key text PRIMARY KEY,
                    value jsonb NOT NULL DEFAULT '{}'::jsonb,
                    updated_at timestamptz NOT NULL DEFAULT NOW(),
                    updated_by text
                );
            `);
            await pool.query(`
                ALTER TABLE handoff
                    ADD COLUMN IF NOT EXISTS overdue_notified_at timestamptz;
            `);
            await pool.query(`
                ALTER TABLE department
                    ADD COLUMN IF NOT EXISTS finish_time text;
            `);
            await pool.query(`
                ALTER TABLE report
                    ADD COLUMN IF NOT EXISTS target_from double precision,
                    ADD COLUMN IF NOT EXISTS target_to double precision;
            `);
            await pool.query(`
                ALTER TABLE saved_report
                    ADD COLUMN IF NOT EXISTS target_from double precision,
                    ADD COLUMN IF NOT EXISTS target_to double precision;
            `);
            await pool.query(`
                ALTER TABLE saved_brief
                    ADD COLUMN IF NOT EXISTS manual_open boolean NOT NULL DEFAULT false;
            `);
            await pool.query(`
                ALTER TABLE saved_task
                    ADD COLUMN IF NOT EXISTS assigned_to_user_id uuid REFERENCES public.website_user(id) ON DELETE SET NULL,
                    ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT clock_timestamp();
            `);
            await pool.query(`
                CREATE INDEX IF NOT EXISTS idx_saved_task_assigned_to
                    ON public.saved_task (company_id, assigned_to_user_id)
                    WHERE assigned_to_user_id IS NOT NULL;
            `);
            await pool.query(`
                CREATE TABLE IF NOT EXISTS public.user_notification_settings (
                    user_id uuid PRIMARY KEY REFERENCES public.website_user(id) ON DELETE CASCADE,
                    company_id uuid NOT NULL REFERENCES public.company(id) ON DELETE CASCADE,
                    email_enabled boolean NOT NULL DEFAULT true,
                    push_enabled boolean NOT NULL DEFAULT true,
                    updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
                );
            `);
            await pool.query(`
                CREATE TABLE IF NOT EXISTS public.user_notification_preference (
                    user_id uuid NOT NULL REFERENCES public.website_user(id) ON DELETE CASCADE,
                    company_id uuid NOT NULL REFERENCES public.company(id) ON DELETE CASCADE,
                    event_key text NOT NULL,
                    email_enabled boolean NOT NULL DEFAULT true,
                    push_enabled boolean NOT NULL DEFAULT true,
                    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
                    PRIMARY KEY (user_id, event_key)
                );
            `);
            await pool.query(`
                CREATE INDEX IF NOT EXISTS user_notification_preference_company_user_idx
                    ON public.user_notification_preference (company_id, user_id);
            `);
            await pool.query(`
                CREATE TABLE IF NOT EXISTS public.company_notification_config (
                    company_id uuid PRIMARY KEY REFERENCES public.company(id) ON DELETE CASCADE,
                    config jsonb NOT NULL DEFAULT '{}'::jsonb,
                    updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
                );
            `);
            await pool.query(`
                CREATE TABLE IF NOT EXISTS public.notification_delivery_log (
                    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
                    company_id uuid NOT NULL REFERENCES public.company(id) ON DELETE CASCADE,
                    user_id uuid NOT NULL REFERENCES public.website_user(id) ON DELETE CASCADE,
                    event_key text NOT NULL,
                    dedupe_key text,
                    title text NOT NULL,
                    body text NOT NULL,
                    url text,
                    meta jsonb NOT NULL DEFAULT '{}'::jsonb,
                    email_sent boolean NOT NULL DEFAULT false,
                    push_sent boolean NOT NULL DEFAULT false,
                    read_at timestamptz,
                    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
                );
            `);
            await pool.query(`
                CREATE UNIQUE INDEX IF NOT EXISTS notification_delivery_log_dedupe_uidx
                    ON public.notification_delivery_log (company_id, user_id, dedupe_key)
                    WHERE dedupe_key IS NOT NULL;
            `);
            await pool.query(`
                CREATE INDEX IF NOT EXISTS notification_delivery_log_user_event_idx
                    ON public.notification_delivery_log (company_id, user_id, event_key, read_at, created_at DESC);
            `);
            await pool.query(`
                CREATE INDEX IF NOT EXISTS notification_delivery_log_created_idx
                    ON public.notification_delivery_log (created_at);
            `);
            await pool.query(`
                CREATE INDEX IF NOT EXISTS notification_delivery_log_email_rate_idx
                    ON public.notification_delivery_log (company_id, user_id, created_at DESC)
                    WHERE email_sent IS TRUE;
            `);
            await pool.query(`
                CREATE TABLE IF NOT EXISTS public.notification_dedupe (
                    company_id uuid NOT NULL REFERENCES public.company(id) ON DELETE CASCADE,
                    user_id uuid NOT NULL REFERENCES public.website_user(id) ON DELETE CASCADE,
                    dedupe_key text NOT NULL,
                    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
                    PRIMARY KEY (company_id, user_id, dedupe_key)
                );
            `);
            await pool.query(`
                CREATE INDEX IF NOT EXISTS notification_dedupe_created_idx
                    ON public.notification_dedupe (created_at);
            `);
        })().catch((err) => {
            notificationSchemaPromise = null;
            throw err;
        });
    }
    return notificationSchemaPromise;
}

export async function getOrInitNotificationBaseline(now = new Date(), persist = true): Promise<Date> {
    await ensureNotificationSchema();
    const stored = await getPlatformSetting<{ started_at?: string }>("notifications_engine_baseline", {});
    if (stored?.started_at) {
        const parsed = new Date(stored.started_at);
        if (!Number.isNaN(parsed.getTime())) return parsed;
    }
    const iso = now.toISOString();
    if (persist) {
        await sql`
            INSERT INTO platform_settings (key, value, updated_at, updated_by)
            VALUES ('notifications_engine_baseline', ${JSON.stringify({ started_at: iso })}::jsonb, NOW(), 'system')
            ON CONFLICT (key) DO NOTHING
        `;
        const reread = await getPlatformSetting<{ started_at?: string }>("notifications_engine_baseline", {});
        if (reread?.started_at) {
            const parsed = new Date(reread.started_at);
            if (!Number.isNaN(parsed.getTime())) return parsed;
        }
    }
    return new Date(iso);
}

export async function releaseDedupeKeys(
    companyId: string,
    pairs: Array<{ userId: string; dedupeKey: string }>
): Promise<void> {
    const valid = pairs.filter(
        (p) => UUID_RE.test(p.userId) && typeof p.dedupeKey === "string" && p.dedupeKey.length > 0
    );
    if (!valid.length) return;
    const userIds = valid.map((p) => p.userId);
    const keys = valid.map((p) => p.dedupeKey);
    await sql`
        DELETE FROM notification_dedupe nd
        USING unnest(${userIds}::uuid[], ${keys}::text[]) AS t(u, k)
        WHERE nd.company_id = ${companyId}::uuid
          AND nd.user_id = t.u
          AND nd.dedupe_key = t.k
    `;
}

export async function claimDedupeKeys(
    companyId: string,
    pairs: Array<{ userId: string; dedupeKey: string }>
): Promise<Set<string>> {
    const claimed = new Set<string>();
    const valid = pairs.filter(
        (p) => UUID_RE.test(p.userId) && typeof p.dedupeKey === "string" && p.dedupeKey.length > 0
    );
    if (!valid.length) return claimed;
    await ensureNotificationSchema();
    const uniqueMap = new Map<string, { userId: string; dedupeKey: string }>();
    for (const pair of valid) {
        uniqueMap.set(`${pair.userId}|${pair.dedupeKey}`, pair);
    }
    const list = [...uniqueMap.values()];
    const userIds = list.map((p) => p.userId);
    const keys = list.map((p) => p.dedupeKey);
    const rows: Array<{ user_id: string; dedupe_key: string }> = await sql`
        INSERT INTO notification_dedupe (company_id, user_id, dedupe_key)
        SELECT ${companyId}::uuid, u, k
        FROM unnest(${userIds}::uuid[], ${keys}::text[]) AS t(u, k)
        ON CONFLICT (company_id, user_id, dedupe_key) DO NOTHING
        RETURNING user_id, dedupe_key
    `;
    for (const r of rows) {
        claimed.add(`${r.user_id}|${r.dedupe_key}`);
    }
    return claimed;
}

export async function getCompanyNotificationConfig(companyId: string): Promise<CompanyNotificationConfig> {
    await ensureNotificationSchema();
    const rows = await sql`
        SELECT config FROM company_notification_config WHERE company_id = ${companyId}::uuid LIMIT 1
    `;
    if (!rows.length) return DEFAULT_COMPANY_NOTIFICATION_CONFIG;
    return normalizeCompanyNotificationConfig(rows[0].config);
}

export async function saveCompanyNotificationConfig(
    companyId: string,
    rawConfig: unknown
): Promise<CompanyNotificationConfig> {
    await ensureNotificationSchema();
    const normalized = normalizeCompanyNotificationConfig(rawConfig);
    await sql`
        INSERT INTO company_notification_config (company_id, config, updated_at)
        VALUES (${companyId}::uuid, ${JSON.stringify(normalized)}::jsonb, clock_timestamp())
        ON CONFLICT (company_id) DO UPDATE
        SET config = EXCLUDED.config, updated_at = clock_timestamp()
    `;
    return normalized;
}

export async function getUserNotificationPreferences(
    companyId: string,
    userId: string,
    isManager: boolean
): Promise<UserNotificationPreferencesResponse> {
    await ensureNotificationSchema();
    const [globalRows, prefRows] = await Promise.all([
        sql`
            SELECT email_enabled, push_enabled
            FROM user_notification_settings
            WHERE user_id = ${userId}::uuid AND company_id = ${companyId}::uuid
            LIMIT 1
        `,
        sql`
            SELECT event_key, email_enabled, push_enabled
            FROM user_notification_preference
            WHERE user_id = ${userId}::uuid AND company_id = ${companyId}::uuid
        `,
    ]);

    const prefMap = new Map<string, { email_enabled: boolean; push_enabled: boolean }>();
    for (const row of prefRows) {
        prefMap.set(String(row.event_key), {
            email_enabled: Boolean(row.email_enabled),
            push_enabled: Boolean(row.push_enabled),
        });
    }

    const groups = {} as Record<NotificationPreferenceGroupKey, { email_enabled: boolean; push_enabled: boolean }>;
    for (const def of NOTIFICATION_PREFERENCE_GROUPS) {
        const stored = prefMap.get(def.key);
        groups[def.key] = {
            email_enabled: stored ? stored.email_enabled : def.defaultEmail,
            push_enabled: stored ? stored.push_enabled : def.defaultPush,
        };
    }

    return {
        isManager,
        global: {
            email_enabled: globalRows.length ? Boolean(globalRows[0].email_enabled) : true,
            push_enabled: globalRows.length ? Boolean(globalRows[0].push_enabled) : true,
        },
        groups,
    };
}

export async function saveUserNotificationPreferences(
    companyId: string,
    userId: string,
    input: {
        global?: { email_enabled?: boolean; push_enabled?: boolean };
        groups?: Partial<Record<NotificationPreferenceGroupKey, { email_enabled?: boolean; push_enabled?: boolean }>>;
    }
): Promise<void> {
    await ensureNotificationSchema();
    const current = await getUserNotificationPreferences(companyId, userId, false);
    if (input.global) {
        const emailEnabled = typeof input.global.email_enabled === "boolean"
            ? input.global.email_enabled
            : current.global.email_enabled;
        const pushEnabled = typeof input.global.push_enabled === "boolean"
            ? input.global.push_enabled
            : current.global.push_enabled;
        await sql`
            INSERT INTO user_notification_settings (user_id, company_id, email_enabled, push_enabled, updated_at)
            VALUES (${userId}::uuid, ${companyId}::uuid, ${emailEnabled}, ${pushEnabled}, clock_timestamp())
            ON CONFLICT (user_id) DO UPDATE
            SET email_enabled = EXCLUDED.email_enabled,
                push_enabled = EXCLUDED.push_enabled,
                updated_at = clock_timestamp()
        `;
    }
    if (input.groups && typeof input.groups === "object") {
        const keys: string[] = [];
        const emails: boolean[] = [];
        const pushes: boolean[] = [];
        for (const [key, val] of Object.entries(input.groups)) {
            if (!(key in NOTIFICATION_GROUP_MAP) || !val || typeof val !== "object") continue;
            const stored = current.groups[key as NotificationPreferenceGroupKey];
            keys.push(key);
            emails.push(typeof val.email_enabled === "boolean" ? val.email_enabled : stored.email_enabled);
            pushes.push(typeof val.push_enabled === "boolean" ? val.push_enabled : stored.push_enabled);
        }
        if (keys.length) {
            await sql`
                INSERT INTO user_notification_preference (user_id, company_id, event_key, email_enabled, push_enabled, updated_at)
                SELECT ${userId}::uuid, ${companyId}::uuid, t.k, t.e, t.p, clock_timestamp()
                FROM unnest(${keys}::text[], ${emails}::boolean[], ${pushes}::boolean[]) AS t(k, e, p)
                ON CONFLICT (user_id, event_key) DO UPDATE
                SET email_enabled = EXCLUDED.email_enabled,
                    push_enabled = EXCLUDED.push_enabled,
                    updated_at = clock_timestamp()
            `;
        }
    }
}

export async function getCompanyManagerIds(
    companyId: string,
    options?: { departmentId?: string | null; includeOwner?: boolean; includeManagers?: boolean }
): Promise<string[]> {
    const includeOwner = options?.includeOwner !== false;
    const includeManagers = options?.includeManagers !== false;
    if (!includeOwner && !includeManagers) return [];
    const departmentId = options?.departmentId && UUID_RE.test(options.departmentId) ? options.departmentId : null;
    const rows: { id: string }[] = await sql`
        SELECT DISTINCT u.id
        FROM website_user u
        JOIN company c ON c.id = u.company_id
        LEFT JOIN role r ON r.id = u.role_id AND r.company_id = u.company_id
        WHERE u.company_id = ${companyId}::uuid
          AND u.archived IS NOT TRUE
          AND (
              (${includeOwner}::boolean AND u.id = c.main_admin_id)
              OR (
                  ${includeManagers}::boolean
                  AND (
                      COALESCE((r.permissions->>'reasign_reports')::boolean, false)
                      OR COALESCE((r.permissions->>'manage_configuration')::boolean, false)
                      OR COALESCE((r.permissions->>'edit_app_settings')::boolean, false)
                      OR (
                          COALESCE((r.permissions->>'see_all_briefs')::boolean, false)
                          AND COALESCE((r.permissions->>'update_brief')::boolean, false)
                      )
                  )
                  AND (
                      ${departmentId}::uuid IS NULL
                      OR u.department_id IS NULL
                      OR u.department_id = ${departmentId}::uuid
                      OR COALESCE((r.permissions->>'see_all_briefs')::boolean, false)
                  )
              )
          )
    `;
    return rows.map((r) => String(r.id));
}

export async function getDepartmentLeadIds(companyId: string, departmentId: string): Promise<string[]> {
    if (!UUID_RE.test(departmentId)) return [];
    const rows: { id: string }[] = await sql`
        SELECT DISTINCT u.id
        FROM website_user u
        LEFT JOIN role r ON r.id = u.role_id AND r.company_id = u.company_id
        WHERE u.company_id = ${companyId}::uuid
          AND u.department_id = ${departmentId}::uuid
          AND u.archived IS NOT TRUE
          AND COALESCE((r.permissions->>'update_brief')::boolean, false)
    `;
    return rows.map((r) => String(r.id));
}

function toneAccent(tone: NotificationTone): { badgeBg: string; badgeText: string; border: string; cardBg: string } {
    if (tone === "danger") {
        return { badgeBg: "#fee2e2", badgeText: "#b91c1c", border: "#ef4444", cardBg: "#fef2f2" };
    }
    if (tone === "warning") {
        return { badgeBg: "#fef3c7", badgeText: "#b45309", border: "#f59e0b", cardBg: "#fffbeb" };
    }
    if (tone === "success") {
        return { badgeBg: "#dcfce7", badgeText: "#15803d", border: "#22c55e", cardBg: "#f0fdf4" };
    }
    return { badgeBg: "#dbeafe", badgeText: "#1d4ed8", border: "#3b82f6", cardBg: "#f8fafc" };
}

function renderNotificationEmail(params: {
    recipientName: string;
    title: string;
    body: string;
    ctaLabel: string;
    ctaUrl: string;
    baseUrl: string;
    settingsUrl: string;
    tone: NotificationTone;
    details?: NotificationDetailRow[];
    digestRows?: NotificationDigestRow[];
    locale: "en" | "es";
}): string {
    const accent = toneAccent(params.tone);
    const safeName = escapeHtml(params.recipientName);
    const safeTitle = escapeHtml(params.title);
    const safeBody = escapeHtml(params.body);
    const safeCtaLabel = escapeHtml(params.ctaLabel);
    const safeCtaUrl = escapeHtml(params.ctaUrl);
    const safeSettingsUrl = escapeHtml(params.settingsUrl);
    const greeting = params.locale === "es" ? `Hola, ${safeName}` : `Hi, ${safeName}`;
    const manageCopy = params.locale === "es" ? "Administrar preferencias de notificaciones" : "Manage notification preferences";
    const footerCopy = params.locale === "es"
        ? "Esta es una notificación automática de Daily Brief."
        : "This is an automated notification from Daily Brief.";
    const openLinkLabel = params.locale === "es" ? "Abrir" : "Open";

    const detailsHtml = params.details?.length
        ? `<table width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:14px;border-top:1px solid #e2e8f0;padding-top:12px;">
            ${params.details.map((row) => `
                <tr>
                    <td style="padding:3px 0;color:#64748b;font-size:13px;width:130px;vertical-align:top;"><strong>${escapeHtml(row.label)}:</strong></td>
                    <td style="padding:3px 0;color:#0f172a;font-size:13px;vertical-align:top;">${escapeHtml(row.value)}</td>
                </tr>
            `).join("")}
          </table>`
        : "";

    const digestHtml = params.digestRows?.length
        ? `<table width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:16px;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;background:#ffffff;">
            ${params.digestRows.slice(0, 20).map((row, idx) => {
                const rowLink = row.url
                    ? `${params.baseUrl}${row.url.startsWith("/") ? row.url : `/${row.url}`}`
                    : null;
                return `
                <tr>
                    <td style="padding:10px 14px;${idx > 0 ? "border-top:1px solid #e2e8f0;" : ""}vertical-align:top;">
                        <div style="font-size:13px;font-weight:700;color:#0f172a;">${escapeHtml(row.title)}</div>
                        ${row.subtitle ? `<div style="font-size:12px;color:#475569;margin-top:2px;">${escapeHtml(row.subtitle)}</div>` : ""}
                    </td>
                    <td style="padding:10px 14px;${idx > 0 ? "border-top:1px solid #e2e8f0;" : ""}text-align:right;white-space:nowrap;vertical-align:middle;">
                        ${row.badge ? `<span style="display:inline-block;padding:2px 8px;border-radius:999px;background:${accent.badgeBg};color:${accent.badgeText};font-size:11px;font-weight:700;margin-right:6px;">${escapeHtml(row.badge)}</span>` : ""}
                        ${rowLink ? `<a href="${escapeHtml(rowLink)}" style="font-size:12px;font-weight:600;color:#2563eb;text-decoration:none;">${openLinkLabel} &rarr;</a>` : ""}
                    </td>
                </tr>
                `;
            }).join("")}
            ${params.digestRows.length > 20 ? `<tr><td colspan="2" style="padding:8px 14px;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;text-align:center;">+${params.digestRows.length - 20} ${params.locale === "es" ? "más" : "more"}</td></tr>` : ""}
          </table>`
        : "";

    return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin:0;padding:0;background-color:#f3f5f9;font-family:Arial,Helvetica,sans-serif;color:#1e293b;">
  <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f3f5f9;padding:32px 12px;">
    <tr>
      <td align="center">
        <table width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:580px;background-color:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 4px 20px rgba(15,23,42,0.06);">
          <tr>
            <td style="background-color:#1e293b;padding:24px 32px;text-align:left;">
              <h1 style="margin:0;color:#ffffff;font-size:21px;font-weight:700;letter-spacing:-0.4px;">Daily Brief</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:30px 32px;">
              <p style="margin:0 0 14px;color:#475569;font-size:14px;">${greeting},</p>
              <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:${accent.cardBg};border-left:4px solid ${accent.border};border-radius:8px;">
                <tr>
                  <td style="padding:18px 20px;">
                    <h2 style="margin:0 0 8px;color:#0f172a;font-size:17px;line-height:1.35;">${safeTitle}</h2>
                    <p style="margin:0;color:#334155;font-size:14px;line-height:1.6;white-space:pre-wrap;word-break:break-word;">${safeBody}</p>
                    ${detailsHtml}
                  </td>
                </tr>
              </table>
              ${digestHtml}
              <table cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 8px;">
                <tr>
                  <td align="center" style="background-color:#2563eb;border-radius:8px;">
                    <a href="${safeCtaUrl}" style="display:inline-block;padding:12px 24px;color:#ffffff;font-size:14px;font-weight:700;text-decoration:none;">${safeCtaLabel} &rarr;</a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 32px;background-color:#f8fafc;border-top:1px solid #e2e8f0;text-align:center;">
              <p style="margin:0 0 6px;color:#64748b;font-size:12px;">${footerCopy}</p>
              <p style="margin:0;font-size:12px;">
                <a href="${safeSettingsUrl}" style="color:#2563eb;text-decoration:underline;">${manageCopy}</a>
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

type RecipientRecord = {
    id: string;
    name: string;
    email: string | null;
    is_manager: boolean;
    locale: "en" | "es";
    global_email: boolean;
    global_push: boolean;
};

async function runDispatch(
    companyId: string,
    items: NotificationDispatchItem[]
): Promise<{ logged: number; emailsSent: number; pushesSent: number; chatsSent: number; emailsThrottled: number }> {
    const stats = { logged: 0, emailsSent: 0, pushesSent: 0, chatsSent: 0, emailsThrottled: 0 };
    if (!items.length) return stats;

    await ensureNotificationSchema();

    const allUserIds = new Set<string>();
    const allEventKeys = new Set<string>();
    const cooldownChecks: Array<{ userId: string; key: string; minutes: number }> = [];

    for (const item of items) {
        const def = NOTIFICATION_EVENT_MAP[item.eventKey];
        if (!def) continue;
        allEventKeys.add(def.group);
        allEventKeys.add(item.eventKey);
        for (const uid of item.recipientUserIds) {
            if (typeof uid === "string" && UUID_RE.test(uid) && uid !== item.actorUserId) {
                allUserIds.add(uid);
                if (item.emailCooldownKey && item.emailCooldownMinutes && item.emailCooldownMinutes > 0) {
                    cooldownChecks.push({
                        userId: uid,
                        key: item.emailCooldownKey,
                        minutes: item.emailCooldownMinutes,
                    });
                }
            }
        }
    }
    if (!allUserIds.size) return stats;

    const userIdArr = [...allUserIds];
    const eventKeyArr = [...allEventKeys];

    const [userRows, prefRows, recentEmailCountRows] = await Promise.all([
        sql`
            SELECT
                u.id,
                u.name,
                u.email,
                (
                    u.id = c.main_admin_id
                    OR COALESCE((r.permissions->>'reasign_reports')::boolean, false)
                    OR COALESCE((r.permissions->>'manage_configuration')::boolean, false)
                    OR COALESCE((r.permissions->>'edit_app_settings')::boolean, false)
                    OR (
                        COALESCE((r.permissions->>'see_all_briefs')::boolean, false)
                        AND COALESCE((r.permissions->>'update_brief')::boolean, false)
                    )
                ) AS is_manager,
                COALESCE(
                    (SELECT p.locale FROM push_subscription p WHERE p.user_id = u.id AND p.company_id = u.company_id ORDER BY p.endpoint DESC LIMIT 1),
                    'en'
                ) AS locale,
                COALESCE(uns.email_enabled, true) AS global_email,
                COALESCE(uns.push_enabled, true) AS global_push
            FROM website_user u
            JOIN company c ON c.id = u.company_id
            LEFT JOIN role r ON r.id = u.role_id AND r.company_id = u.company_id
            LEFT JOIN user_notification_settings uns ON uns.user_id = u.id AND uns.company_id = u.company_id
            WHERE u.company_id = ${companyId}::uuid
              AND u.id = ANY(${userIdArr}::uuid[])
              AND u.archived IS NOT TRUE
        `,
        sql`
            SELECT user_id, event_key, email_enabled, push_enabled
            FROM user_notification_preference
            WHERE company_id = ${companyId}::uuid
              AND user_id = ANY(${userIdArr}::uuid[])
              AND event_key = ANY(${eventKeyArr}::text[])
        `,
        sql`
            SELECT user_id, COUNT(*)::int AS sent_count
            FROM notification_delivery_log
            WHERE company_id = ${companyId}::uuid
              AND user_id = ANY(${userIdArr}::uuid[])
              AND email_sent IS TRUE
              AND created_at >= NOW() - INTERVAL '1 hour'
            GROUP BY user_id
        `,
    ]);

    const activeCooldownSet = new Set<string>();
    if (cooldownChecks.length) {
        const maxMinutes = Math.max(...cooldownChecks.map((c) => c.minutes));
        const cooldownKeys = [...new Set(cooldownChecks.map((c) => c.key))];
        const recentCooldowns: Array<{ user_id: string; cooldown_key: string; created_at: string }> = await sql`
            SELECT user_id, meta->>'cooldown_key' AS cooldown_key, created_at
            FROM notification_delivery_log
            WHERE company_id = ${companyId}::uuid
              AND user_id = ANY(${userIdArr}::uuid[])
              AND email_sent IS TRUE
              AND meta->>'cooldown_key' = ANY(${cooldownKeys}::text[])
              AND created_at >= NOW() - (${maxMinutes} * INTERVAL '1 minute')
        `;
        const nowMs = Date.now();
        for (const check of cooldownChecks) {
            const cutoffMs = nowMs - check.minutes * 60000;
            const hit = recentCooldowns.some(
                (r) => String(r.user_id) === check.userId
                    && r.cooldown_key === check.key
                    && new Date(r.created_at).getTime() >= cutoffMs
            );
            if (hit) activeCooldownSet.add(`${check.userId}|${check.key}`);
        }
    }

    const hourlyEmailCounts = new Map<string, number>();
    for (const row of recentEmailCountRows) {
        hourlyEmailCounts.set(String(row.user_id), Number(row.sent_count ?? 0));
    }

    const recipientMap = new Map<string, RecipientRecord>();
    for (const row of userRows) {
        recipientMap.set(String(row.id), {
            id: String(row.id),
            name: String(row.name || ""),
            email: typeof row.email === "string" && row.email.trim() ? row.email.trim() : null,
            is_manager: Boolean(row.is_manager),
            locale: row.locale === "es" ? "es" : "en",
            global_email: Boolean(row.global_email),
            global_push: Boolean(row.global_push),
        });
    }

    const prefMap = new Map<string, { email_enabled: boolean; push_enabled: boolean }>();
    for (const row of prefRows) {
        prefMap.set(`${row.user_id}:${row.event_key}`, {
            email_enabled: Boolean(row.email_enabled),
            push_enabled: Boolean(row.push_enabled),
        });
    }

    const baseUrl = getAppBaseUrl();
    const settingsUrl = `${baseUrl}/settings?tab=notifications`;
    const pushQueue: { logId: string; payload: DynamicPushPayload }[] = [];
    const emailQueue: { logId: string; userId: string; to: string; subject: string; html: string }[] = [];
    const batchCooldownKeys = new Set<string>();

    for (const item of items) {
        const def = NOTIFICATION_EVENT_MAP[item.eventKey];
        if (!def) continue;
        const tone = item.tone ?? def.tone;
        const uniqueRecipients = [...new Set(item.recipientUserIds)].filter(
            (uid) => typeof uid === "string" && UUID_RE.test(uid) && uid !== item.actorUserId
        );

        for (const recipientId of uniqueRecipients) {
            const recipient = recipientMap.get(recipientId);
            if (!recipient) continue;
            if (def.audience === "manager" && !recipient.is_manager) continue;

            const pref = prefMap.get(`${recipientId}:${def.group}`) ?? prefMap.get(`${recipientId}:${item.eventKey}`);
            const emailPrefOn = recipient.global_email && (pref ? pref.email_enabled : def.defaultEmail);
            const pushAllowed = recipient.global_push && (pref ? pref.push_enabled : def.defaultPush);

            const cooldownToken = item.emailCooldownKey ? `${recipientId}|${item.emailCooldownKey}` : null;
            const inCooldown = Boolean(
                cooldownToken && (activeCooldownSet.has(cooldownToken) || batchCooldownKeys.has(cooldownToken))
            );
            const sentThisHour = hourlyEmailCounts.get(recipientId) ?? 0;
            const overHourlyCap = sentThisHour >= MAX_EMAILS_PER_USER_PER_HOUR;
            const emailAllowed = emailPrefOn && !inCooldown && !overHourlyCap;

            if (emailPrefOn && (inCooldown || overHourlyCap)) {
                stats.emailsThrottled += 1;
            }

            const lang = recipient.locale;
            const title = item.localized?.[lang]?.title || item.title;
            const body = item.localized?.[lang]?.body || item.body;
            const emailSubject = item.localized?.[lang]?.emailSubject || item.emailSubject || `Daily Brief | ${title}`;
            const ctaLabel = item.localized?.[lang]?.ctaLabel || item.ctaLabel || (lang === "es" ? "Abrir en Daily Brief" : "Open in Daily Brief");
            const safeUrl = `/${String(item.url || "").replace(/^\/+/, "")}`;
            const metaToStore: Record<string, unknown> = {
                ...(item.meta ?? {}),
                ...(item.emailCooldownKey ? { cooldown_key: item.emailCooldownKey } : {}),
            };

            const inserted = await sql`
                INSERT INTO notification_delivery_log (
                    company_id, user_id, event_key, dedupe_key, title, body, url, meta
                )
                VALUES (
                    ${companyId}::uuid,
                    ${recipientId}::uuid,
                    ${item.eventKey},
                    ${item.dedupeKey ?? null},
                    ${title},
                    ${body},
                    ${safeUrl},
                    ${JSON.stringify(metaToStore)}::jsonb
                )
                ON CONFLICT (company_id, user_id, dedupe_key) WHERE dedupe_key IS NOT NULL
                DO NOTHING
                RETURNING id
            `;

            if (!inserted.length) continue;
            const logId = String(inserted[0].id);
            stats.logged += 1;

            if (item.chat && UUID_RE.test(item.chat.fromUserId) && item.chat.fromUserId !== recipientId) {
                await sql`
                    INSERT INTO chat (from_user, to_user, text, read, timestamp, company_id)
                    VALUES (${item.chat.fromUserId}::uuid, ${recipientId}::uuid, ${item.chat.text}, false, clock_timestamp(), ${companyId}::uuid)
                `;
                stats.chatsSent += 1;
            }

            if (pushAllowed) {
                pushQueue.push({
                    logId,
                    payload: {
                        userId: recipientId,
                        title,
                        body,
                        url: safeUrl,
                        tag: item.tag ?? `${item.eventKey}:${logId}`,
                        localized: {
                            en: {
                                title: item.localized?.en?.title || item.title,
                                body: item.localized?.en?.body || item.body,
                            },
                            es: {
                                title: item.localized?.es?.title || item.title,
                                body: item.localized?.es?.body || item.body,
                            },
                        },
                    },
                });
            }

            if (emailAllowed && recipient.email) {
                if (cooldownToken) batchCooldownKeys.add(cooldownToken);
                hourlyEmailCounts.set(recipientId, sentThisHour + 1);
                emailQueue.push({
                    logId,
                    userId: recipientId,
                    to: recipient.email,
                    subject: emailSubject,
                    html: renderNotificationEmail({
                        recipientName: recipient.name,
                        title,
                        body,
                        ctaLabel,
                        ctaUrl: `${baseUrl}${safeUrl}`,
                        baseUrl,
                        settingsUrl,
                        tone,
                        details: item.details,
                        digestRows: item.digestRows,
                        locale: lang,
                    }),
                });
            }
        }
    }

    if (pushQueue.length) {
        const pushBlocked = isOutboundPushBlocked();
        if (pushBlocked) {
            console.log(`[outbound-guard] Skipped ${pushQueue.length} push(es): ${pushBlocked}`);
        } else {
            const deliveredIndices = await sendPushPayloads(
                companyId,
                pushQueue.map((entry) => entry.payload)
            );
            const deliveredLogIds = pushQueue
                .filter((_, idx) => deliveredIndices.has(idx))
                .map((entry) => entry.logId);
            if (deliveredLogIds.length) {
                stats.pushesSent = deliveredLogIds.length;
                await sql`
                    UPDATE notification_delivery_log
                    SET push_sent = true
                    WHERE id = ANY(${deliveredLogIds}::uuid[])
                `;
            }
        }
    }

    if (emailQueue.length) {
        const emailBlocked = isOutboundEmailBlocked();
        if (emailBlocked) {
            console.log(`[outbound-guard] Skipped ${emailQueue.length} email(s): ${emailBlocked}`);
        } else {
            const sentLogIds: string[] = [];
            await runWithConcurrency(emailQueue, MAX_EMAIL_CONCURRENCY, async (entry) => {
                try {
                    await sendEmail({ to: entry.to, subject: entry.subject, html: entry.html });
                    sentLogIds.push(entry.logId);
                } catch (err) {
                    console.error("Notification email delivery failed", err);
                }
            });
            if (sentLogIds.length) {
                stats.emailsSent = sentLogIds.length;
                await sql`
                    UPDATE notification_delivery_log
                    SET email_sent = true
                    WHERE id = ANY(${sentLogIds}::uuid[])
                `;
            }
        }
    }

    return stats;
}

export function scheduleNotifications(
    companyId: string,
    items: NotificationDispatchItem[]
): void {
    if (!items.length) return;
    after(async () => {
        try {
            await runDispatch(companyId, items);
        } catch (err) {
            console.error("Notification dispatch failed", err);
        }
    });
}

export async function dispatchNotificationsSync(
    companyId: string,
    items: NotificationDispatchItem[]
): Promise<{ logged: number; emailsSent: number; pushesSent: number; chatsSent: number; emailsThrottled: number }> {
    return runDispatch(companyId, items);
}
