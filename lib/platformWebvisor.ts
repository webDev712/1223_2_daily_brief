import { promisify } from "util";
import { gunzip, gzip } from "zlib";
import sql, { pool } from "@/lib/db";
import { getPlatformSetting, setPlatformSetting } from "@/lib/platformAdmin";

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

const SETTINGS_CACHE_TTL_MS = 30_000;
const CLEANUP_INTERVAL_MS = 30 * 60 * 1000;
const MAX_CONCURRENT_WRITES = 3;
const MAX_QUEUED_WRITES = 16;

export interface StoredWebvisorSettings {
    enabled?: boolean;
    sample_rate?: number;
    flush_ms?: number;
    retention_days?: number;
}

export interface ResolvedWebvisorSettings {
    enabled: boolean;
    sampleRate: number;
    flushMs: number;
    retentionDays: number;
}

export interface WebvisorSessionRow {
    session_id: string;
    user_id: string;
    user_name: string;
    company_id: string;
    company_name: string;
    country: string;
    country_code: string;
    flag: string;
    uniqid: string;
    url: string;
    started_at: number;
    duration: number;
    mobile: number;
    platform: string;
    browser: string;
    archive: number;
    visits: number;
}

export interface WebvisorListResult {
    sessions: WebvisorSessionRow[];
    total: number;
    page: number;
    inpage: number;
    stats: {
        totalSessions: number;
        companiesCount: number;
        avgDuration: number;
        storageMb: number;
    };
}

export class WebvisorOverloadError extends Error {
    constructor() {
        super("Webvisor ingest busy");
    }
}

const globalForWebvisor = globalThis as unknown as {
    __dbWebvisorSchemaPromise?: Promise<void> | null;
    __dbWebvisorSettingsCache?: { value: ResolvedWebvisorSettings; expiresAt: number } | null;
    __dbWebvisorLastCleanupAt?: number;
    __dbWebvisorCleanupRunning?: boolean;
    __dbWebvisorWriteActive?: number;
    __dbWebvisorWriteQueue?: Array<() => void>;
};

export async function ensureWebvisorSchema(): Promise<void> {
    if (!globalForWebvisor.__dbWebvisorSchemaPromise) {
        globalForWebvisor.__dbWebvisorSchemaPromise = (async () => {
            await pool.query(`
                CREATE TABLE IF NOT EXISTS public.webvisor_sessions (
                    id bigserial PRIMARY KEY,
                    session_id varchar(64) NOT NULL UNIQUE,
                    company_id varchar(64) NOT NULL DEFAULT '',
                    company_name varchar(255) NOT NULL DEFAULT '',
                    user_id varchar(64) NOT NULL DEFAULT '',
                    user_name varchar(255) NOT NULL DEFAULT '',
                    uniqid varchar(64) NOT NULL DEFAULT '',
                    url varchar(512) NOT NULL DEFAULT '',
                    started_at integer NOT NULL,
                    last_event_at integer NOT NULL,
                    duration integer NOT NULL DEFAULT 0,
                    events_count integer NOT NULL DEFAULT 0,
                    mobile boolean NOT NULL DEFAULT false,
                    platform varchar(64) NOT NULL DEFAULT '',
                    browser varchar(64) NOT NULL DEFAULT '',
                    country varchar(100) NOT NULL DEFAULT '',
                    country_code varchar(8) NOT NULL DEFAULT '',
                    flag varchar(16) NOT NULL DEFAULT '',
                    archive smallint NOT NULL DEFAULT 0
                );
            `);
            await pool.query(`
                CREATE TABLE IF NOT EXISTS public.webvisor_batches (
                    id bigserial PRIMARY KEY,
                    session_id varchar(64) NOT NULL REFERENCES public.webvisor_sessions(session_id) ON DELETE CASCADE,
                    events_gz bytea NOT NULL,
                    created_at integer NOT NULL
                );
            `);
            await pool.query(`
                ALTER TABLE public.webvisor_batches ALTER COLUMN events_gz SET STORAGE EXTERNAL;
            `);
            await pool.query(`
                CREATE INDEX IF NOT EXISTS idx_webvisor_sessions_active_started
                    ON public.webvisor_sessions (started_at DESC, id DESC)
                    WHERE archive <> 2;
            `);
            await pool.query(`
                CREATE INDEX IF NOT EXISTS idx_webvisor_sessions_company
                    ON public.webvisor_sessions (company_id)
                    WHERE archive <> 2 AND company_id <> '';
            `);
            await pool.query(`
                CREATE INDEX IF NOT EXISTS idx_webvisor_sessions_user
                    ON public.webvisor_sessions (user_id)
                    WHERE archive <> 2 AND user_id <> '';
            `);
            await pool.query(`
                CREATE INDEX IF NOT EXISTS idx_webvisor_sessions_uniqid
                    ON public.webvisor_sessions (uniqid)
                    WHERE archive <> 2 AND uniqid <> '';
            `);
            await pool.query(`
                CREATE INDEX IF NOT EXISTS idx_webvisor_sessions_retention
                    ON public.webvisor_sessions (last_event_at)
                    WHERE archive <> 2;
            `);
            await pool.query(`
                CREATE INDEX IF NOT EXISTS idx_webvisor_batches_session_id
                    ON public.webvisor_batches (session_id, id);
            `);
            await pool.query(`
                CREATE INDEX IF NOT EXISTS idx_webvisor_batches_created_at
                    ON public.webvisor_batches (created_at);
            `);
        })().catch((err) => {
            globalForWebvisor.__dbWebvisorSchemaPromise = null;
            throw err;
        });
    }
    return globalForWebvisor.__dbWebvisorSchemaPromise;
}

function clampSettings(stored: StoredWebvisorSettings): ResolvedWebvisorSettings {
    const sampleRate = Math.max(1, Math.min(100, Number(stored.sample_rate ?? 100) || 100));
    const flushMs = Math.max(5000, Math.min(60000, Number(stored.flush_ms ?? 10000) || 10000));
    const retentionDays = Math.max(1, Math.min(365, Number(stored.retention_days ?? 14) || 14));
    return {
        enabled: Boolean(stored.enabled),
        sampleRate,
        flushMs,
        retentionDays,
    };
}

export function invalidateWebvisorSettingsCache(): void {
    globalForWebvisor.__dbWebvisorSettingsCache = null;
}

export async function getWebvisorSettings(): Promise<ResolvedWebvisorSettings> {
    const cached = globalForWebvisor.__dbWebvisorSettingsCache;
    const now = Date.now();
    if (cached && cached.expiresAt > now) {
        return cached.value;
    }
    const stored = await getPlatformSetting<StoredWebvisorSettings>("webvisor", {});
    const resolved = clampSettings(stored);
    globalForWebvisor.__dbWebvisorSettingsCache = {
        value: resolved,
        expiresAt: now + SETTINGS_CACHE_TTL_MS,
    };
    return resolved;
}

export async function saveWebvisorSettings(
    input: {
        enabled?: boolean;
        sampleRate?: number;
        flushMs?: number;
        retentionDays?: number;
    },
    updatedBy: string
): Promise<ResolvedWebvisorSettings> {
    const current = await getPlatformSetting<StoredWebvisorSettings>("webvisor", {});
    const next: StoredWebvisorSettings = {
        enabled: current.enabled,
        sample_rate: current.sample_rate,
        flush_ms: current.flush_ms,
        retention_days: current.retention_days,
    };

    if (input.enabled !== undefined) next.enabled = Boolean(input.enabled);
    if (input.sampleRate !== undefined && Number.isFinite(Number(input.sampleRate))) {
        next.sample_rate = Math.max(1, Math.min(100, Math.round(Number(input.sampleRate))));
    }
    if (input.flushMs !== undefined && Number.isFinite(Number(input.flushMs))) {
        next.flush_ms = Math.max(5000, Math.min(60000, Math.round(Number(input.flushMs))));
    }
    if (input.retentionDays !== undefined && Number.isFinite(Number(input.retentionDays))) {
        next.retention_days = Math.max(1, Math.min(365, Math.round(Number(input.retentionDays))));
    }

    await setPlatformSetting("webvisor", next, updatedBy);
    invalidateWebvisorSettingsCache();
    return getWebvisorSettings();
}

async function withWebvisorWriteSlot<T>(fn: () => Promise<T>): Promise<T> {
    const active = globalForWebvisor.__dbWebvisorWriteActive ?? 0;
    const queue = globalForWebvisor.__dbWebvisorWriteQueue ?? (globalForWebvisor.__dbWebvisorWriteQueue = []);

    if (active >= MAX_CONCURRENT_WRITES) {
        if (queue.length >= MAX_QUEUED_WRITES) {
            throw new WebvisorOverloadError();
        }
        await new Promise<void>((resolve) => {
            queue.push(resolve);
        });
    }

    globalForWebvisor.__dbWebvisorWriteActive = (globalForWebvisor.__dbWebvisorWriteActive ?? 0) + 1;
    try {
        return await fn();
    } finally {
        globalForWebvisor.__dbWebvisorWriteActive = Math.max(0, (globalForWebvisor.__dbWebvisorWriteActive ?? 1) - 1);
        const next = queue.shift();
        if (next) next();
    }
}

export async function getWebvisorStorageMb(): Promise<number> {
    await ensureWebvisorSchema();
    const res = await pool.query(`
        SELECT ROUND(
            (
                pg_total_relation_size('public.webvisor_sessions') +
                pg_total_relation_size('public.webvisor_batches')
            )::numeric / 1048576.0,
            2
        )::float8 AS size_mb
    `);
    return Number(res.rows[0]?.size_mb ?? 0);
}

export async function cleanupWebvisorRetention(
    days?: number,
    batchLimit = 500
): Promise<{ deletedSessions: number; deletedBatches: number; storageMb: number }> {
    await ensureWebvisorSchema();
    const cfg = await getWebvisorSettings();
    const retentionDays = Math.max(1, Math.min(365, Math.round(Number(days ?? cfg.retentionDays) || cfg.retentionDays)));
    const now = Math.floor(Date.now() / 1000);
    const cutoff = now - retentionDays * 86400;
    const tombstoneCutoff = now - 86400;
    const limit = Math.max(1, Math.min(2000, Math.round(batchLimit)));

    const delSessionsRes = await pool.query(
        `
        WITH expired AS (
            SELECT ctid
            FROM public.webvisor_sessions
            WHERE (archive <> 2 AND last_event_at < $1)
               OR (archive = 2 AND last_event_at < $2)
            LIMIT $3
        )
        DELETE FROM public.webvisor_sessions s
        USING expired e
        WHERE s.ctid = e.ctid
        `,
        [cutoff, tombstoneCutoff, limit]
    );

    const delBatchesRes = await pool.query(
        `
        WITH expired AS (
            SELECT ctid
            FROM public.webvisor_batches
            WHERE created_at < $1
            LIMIT $2
        )
        DELETE FROM public.webvisor_batches b
        USING expired e
        WHERE b.ctid = e.ctid
        `,
        [cutoff, limit]
    );

    const storageMb = await getWebvisorStorageMb();
    return {
        deletedSessions: delSessionsRes.rowCount ?? 0,
        deletedBatches: delBatchesRes.rowCount ?? 0,
        storageMb,
    };
}

function triggerThrottledRetentionCleanup(retentionDays: number): void {
    const now = Date.now();
    const lastRun = globalForWebvisor.__dbWebvisorLastCleanupAt ?? 0;
    if (globalForWebvisor.__dbWebvisorCleanupRunning || now - lastRun < CLEANUP_INTERVAL_MS) {
        return;
    }
    globalForWebvisor.__dbWebvisorCleanupRunning = true;
    globalForWebvisor.__dbWebvisorLastCleanupAt = now;
    void cleanupWebvisorRetention(retentionDays, 200)
        .catch((err) => {
            console.error("Webvisor throttled cleanup error:", err);
        })
        .finally(() => {
            globalForWebvisor.__dbWebvisorCleanupRunning = false;
        });
}

export async function collectWebvisorBatch(input: {
    sessionId: string;
    companyId: string;
    companyName: string;
    userId: string;
    userName: string;
    countryCode: string;
    uniqid: string;
    url: string;
    mobile: boolean;
    platform: string;
    browser: string;
    events: unknown[];
    retentionDays: number;
}): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
    const encoded = JSON.stringify(input.events);
    const payloadBytes = await gzipAsync(Buffer.from(encoded, "utf8"), { level: 6 });
    const now = Math.floor(Date.now() / 1000);

    const result = await withWebvisorWriteSlot(async () => {
        await ensureWebvisorSchema();
        return pool.query(
            `
            WITH upserted AS (
                INSERT INTO public.webvisor_sessions (
                    session_id, company_id, company_name, user_id, user_name,
                    country_code, uniqid, url, started_at, last_event_at,
                    events_count, mobile, platform, browser
                )
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9, $10, $11, $12, $13)
                ON CONFLICT (session_id) DO UPDATE SET
                    last_event_at = GREATEST(public.webvisor_sessions.last_event_at, EXCLUDED.last_event_at),
                    duration = GREATEST(0, EXCLUDED.last_event_at - public.webvisor_sessions.started_at),
                    events_count = public.webvisor_sessions.events_count + EXCLUDED.events_count,
                    company_id = CASE WHEN public.webvisor_sessions.company_id = '' THEN EXCLUDED.company_id ELSE public.webvisor_sessions.company_id END,
                    company_name = CASE WHEN public.webvisor_sessions.company_name = '' THEN EXCLUDED.company_name ELSE public.webvisor_sessions.company_name END,
                    user_id = CASE WHEN public.webvisor_sessions.user_id = '' THEN EXCLUDED.user_id ELSE public.webvisor_sessions.user_id END,
                    user_name = CASE WHEN public.webvisor_sessions.user_name = '' THEN EXCLUDED.user_name ELSE public.webvisor_sessions.user_name END,
                    country_code = CASE WHEN public.webvisor_sessions.country_code = '' THEN EXCLUDED.country_code ELSE public.webvisor_sessions.country_code END
                WHERE public.webvisor_sessions.archive <> 2
                RETURNING session_id
            )
            INSERT INTO public.webvisor_batches (session_id, events_gz, created_at)
            SELECT session_id, $14, $9
            FROM upserted
            RETURNING session_id
            `,
            [
                input.sessionId,
                input.companyId,
                input.companyName,
                input.userId,
                input.userName,
                input.countryCode,
                input.uniqid,
                input.url,
                now,
                input.events.length,
                input.mobile,
                input.platform,
                input.browser,
                payloadBytes,
            ]
        );
    });

    if (result.rowCount === 0) {
        return { ok: false, status: 410, error: "Session recording was deleted" };
    }

    triggerThrottledRetentionCleanup(input.retentionDays);
    return { ok: true };
}

export async function listWebvisorSessions(params: {
    page?: number;
    inpage?: number;
    cid?: string;
    uid?: string;
    vid?: string;
    search?: string;
    searchCompanyIds?: string[];
    excludeUids?: string[];
}): Promise<WebvisorListResult> {
    await ensureWebvisorSchema();
    const cfg = await getWebvisorSettings();
    triggerThrottledRetentionCleanup(cfg.retentionDays);

    const page = Math.max(1, Math.floor(params.page ?? 1));
    const inpage = Math.max(5, Math.min(100, Math.floor(params.inpage ?? 20)));
    const offset = (page - 1) * inpage;
    const excludeUids = (params.excludeUids ?? []).filter(Boolean);

    const baseWhere: string[] = [
        "s.archive <> 2",
        "s.url !~* '^https?://[^/]+/admin'",
    ];
    const baseValues: unknown[] = [];

    if (excludeUids.length) {
        baseValues.push(excludeUids);
        baseWhere.push(`NOT (s.user_id = ANY($${baseValues.length}::text[]))`);
    }

    const summaryWhereSql = baseWhere.join(" AND ");
    const filterWhere = [...baseWhere];
    const filterValues = [...baseValues];

    const search = (params.search ?? "").trim();
    if (search) {
        filterValues.push(search);
        const sIdx = filterValues.length;
        const searchClauses = [
            `strpos(lower(s.user_name), lower($${sIdx})) > 0`,
            `strpos(lower(s.company_name), lower($${sIdx})) > 0`,
            `strpos(lower(s.url), lower($${sIdx})) > 0`,
            `strpos(lower(s.country), lower($${sIdx})) > 0`,
            `strpos(lower(s.country_code), lower($${sIdx})) > 0`,
        ];
        const matchingCompanyIds = (params.searchCompanyIds ?? []).filter(Boolean);
        if (matchingCompanyIds.length) {
            filterValues.push(matchingCompanyIds);
            searchClauses.push(`s.company_id = ANY($${filterValues.length}::text[])`);
        }
        filterWhere.push(`(${searchClauses.join(" OR ")})`);
    } else {
        if (params.cid) {
            filterValues.push(params.cid);
            filterWhere.push(`s.company_id = $${filterValues.length}`);
        }
        if (params.uid) {
            filterValues.push(params.uid);
            filterWhere.push(`s.user_id = $${filterValues.length}`);
        }
        if (params.vid) {
            filterValues.push(params.vid);
            filterWhere.push(`s.uniqid = $${filterValues.length}`);
        }
    }

    const filterWhereSql = filterWhere.join(" AND ");
    const limitIdx = filterValues.length + 1;
    const offsetIdx = filterValues.length + 2;

    const [rowsRes, countRes, summaryRes, storageMb] = await Promise.all([
        pool.query(
            `
            SELECT
                s.session_id,
                s.user_id,
                s.user_name,
                s.company_id,
                s.company_name,
                s.country,
                s.country_code,
                s.flag,
                s.uniqid,
                s.url,
                s.started_at,
                s.duration,
                s.mobile,
                s.platform,
                s.browser,
                s.archive
            FROM public.webvisor_sessions s
            WHERE ${filterWhereSql}
            ORDER BY s.started_at DESC, s.id DESC
            LIMIT $${limitIdx} OFFSET $${offsetIdx}
            `,
            [...filterValues, inpage, offset]
        ),
        pool.query(
            `SELECT COUNT(*)::int AS total FROM public.webvisor_sessions s WHERE ${filterWhereSql}`,
            filterValues
        ),
        pool.query(
            `
            SELECT
                COUNT(*)::int AS total_sessions,
                COUNT(DISTINCT NULLIF(s.company_id, ''))::int AS companies_count,
                COALESCE(AVG(NULLIF(s.duration, 0)), 0)::float8 AS avg_duration
            FROM public.webvisor_sessions s
            WHERE ${summaryWhereSql}
            `,
            baseValues
        ),
        getWebvisorStorageMb(),
    ]);

    const rawRows = (rowsRes.rows || []) as Array<Record<string, any>>;
    const uniqids = [...new Set(rawRows.map((r) => String(r.uniqid || "")).filter(Boolean))];
    const visitsMap = new Map<string, number>();

    if (uniqids.length) {
        const visitsValues = [...baseValues, uniqids];
        const visitsRes = await pool.query(
            `
            SELECT s.uniqid, COUNT(*)::int AS visits
            FROM public.webvisor_sessions s
            WHERE ${summaryWhereSql}
              AND s.uniqid = ANY($${visitsValues.length}::text[])
            GROUP BY s.uniqid
            `,
            visitsValues
        );
        for (const v of visitsRes.rows) {
            visitsMap.set(v.uniqid, Number(v.visits || 1));
        }
    }

    const sessions: WebvisorSessionRow[] = rawRows.map((r) => ({
        session_id: r.session_id,
        user_id: r.user_id,
        user_name: r.user_name,
        company_id: r.company_id,
        company_name: r.company_name,
        country: r.country,
        country_code: r.country_code,
        flag: r.flag,
        uniqid: r.uniqid,
        url: r.url,
        started_at: Number(r.started_at || 0),
        duration: Number(r.duration || 0),
        mobile: r.mobile ? 1 : 0,
        platform: r.platform,
        browser: r.browser,
        archive: Number(r.archive || 0),
        visits: r.uniqid ? (visitsMap.get(r.uniqid) ?? 1) : 1,
    }));

    const missingCompanyIds = [
        ...new Set(
            sessions
                .filter((s) => s.company_id && !s.company_name)
                .map((s) => s.company_id)
        ),
    ];
    if (missingCompanyIds.length) {
        const companies: { id: string; name: string }[] = await sql`
            SELECT id, name FROM company WHERE id::text = ANY(${missingCompanyIds}::text[])
        `;
        const companyNames = new Map(companies.map((c) => [c.id, c.name]));
        for (const session of sessions) {
            if (!session.company_name) {
                session.company_name = companyNames.get(session.company_id) || "";
            }
        }
    }

    const summary = summaryRes.rows[0] || {};
    return {
        sessions,
        total: Number(countRes.rows[0]?.total ?? 0),
        page,
        inpage,
        stats: {
            totalSessions: Number(summary.total_sessions ?? 0),
            companiesCount: Number(summary.companies_count ?? 0),
            avgDuration: Math.round(Number(summary.avg_duration ?? 0)),
            storageMb,
        },
    };
}

export async function getWebvisorSessionEvents(
    sessionId: string,
    excludeUids: string[] = []
): Promise<{ ok: true; events: unknown[] } | { ok: false; status: number; error: string }> {
    await ensureWebvisorSchema();
    const ownerRes = await pool.query(
        `
        SELECT user_id
        FROM public.webvisor_sessions
        WHERE session_id = $1
          AND archive <> 2
          AND url !~* '^https?://[^/]+/admin'
        LIMIT 1
        `,
        [sessionId]
    );
    if (!ownerRes.rows.length) {
        return { ok: false, status: 404, error: "Session recording not found" };
    }
    const ownerUid = String(ownerRes.rows[0].user_id || "");
    if (ownerUid && excludeUids.includes(ownerUid)) {
        return { ok: false, status: 404, error: "Session recording not found" };
    }
    if (!sessionId.startsWith("masked-")) {
        return { ok: false, status: 410, error: "This recording was made before privacy masking was enabled" };
    }

    const batchesRes = await pool.query(
        `SELECT events_gz FROM public.webvisor_batches WHERE session_id = $1 ORDER BY id ASC`,
        [sessionId]
    );

    const events: unknown[] = [];
    for (const row of batchesRes.rows) {
        const raw: Buffer | null = row.events_gz;
        if (!raw || raw.length === 0) continue;
        let jsonStr: string;
        try {
            const isGzip = raw.length >= 2 && raw[0] === 0x1f && raw[1] === 0x8b;
            const buf = isGzip ? await gunzipAsync(raw) : raw;
            jsonStr = buf.toString("utf8");
        } catch {
            continue;
        }
        try {
            const parsed = JSON.parse(jsonStr);
            if (Array.isArray(parsed)) {
                events.push(...parsed);
            }
        } catch {
            continue;
        }
    }

    return { ok: true, events };
}

export async function deleteWebvisorSession(sessionId: string): Promise<boolean> {
    await ensureWebvisorSchema();
    const now = Math.floor(Date.now() / 1000);
    const res = await pool.query(
        `
        WITH cleared AS (
            UPDATE public.webvisor_sessions
            SET archive = 2,
                company_id = '',
                company_name = '',
                user_id = '',
                user_name = '',
                uniqid = '',
                url = '',
                started_at = 0,
                last_event_at = $2,
                duration = 0,
                events_count = 0,
                mobile = false,
                platform = '',
                browser = '',
                country = '',
                country_code = '',
                flag = ''
            WHERE session_id = $1
            RETURNING session_id
        ),
        deleted_batches AS (
            DELETE FROM public.webvisor_batches
            WHERE session_id = $1
        )
        SELECT session_id FROM cleared
        `,
        [sessionId, now]
    );
    return (res.rowCount ?? 0) > 0;
}
