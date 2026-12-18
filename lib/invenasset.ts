import http from "node:http";
import https from "node:https";
import { getCurrentUser } from "@/lib/auth";
import { ensureDepartmentBrief } from "@/lib/briefs";
import { companyDate } from "@/lib/date";
import sql, { pool } from "@/lib/db";
import { InvenassetMaintenancePayload, InvenassetMaintenanceStep } from "@/lib/types";

export function invenassetConfig() {
    return { issuer: "https://invenasset.com" };
}

export function invenassetRequestConfig(request: Request) {
    const url = new URL(request.url);
    return { ...invenassetConfig(), origin: url.origin,
        redirectUri: new URL("/api/integrations/invenasset/callback", url.origin).toString() };
}

export async function invenassetCompanyConnection(companyId: string) {
    const rows = await sql`SELECT invenasset_company_id, token_encrypted, issuer, expires_at FROM invenasset_connection WHERE company_id=${companyId}`;
    const saved = rows[0];
    if (!saved || saved.issuer !== invenassetConfig().issuer || new Date(saved.expires_at).getTime() <= Date.now()) {
        throw Object.assign(new Error("invenasset_not_connected"), {status: 409});
    }
    return { companyId: saved.invenasset_company_id, token: saved.token_encrypted };
}

export async function invenassetOwner() {
    const user = await getCurrentUser();
    if (!user) return null;
    const isManager = user.id === user.main_admin_id
        || user.role?.toLowerCase() === "manager"
        || user.permissions?.edit_app_settings === true
        || user.permissions?.reasign_reports === true
        || (user.permissions?.see_all_briefs === true && user.permissions?.update_brief === true);
    return isManager ? user : null;
}

const httpKeepAliveAgent = new http.Agent({ keepAlive: true, maxSockets: 16 });
const httpsKeepAliveAgent = new https.Agent({ keepAlive: true, maxSockets: 16 });

export async function requestInvenasset(body: Record<string, unknown>, token?: string, timeoutMs = 15000) {
    const config = invenassetConfig();
    const issuerUrl = new URL(config.issuer);
    const internalBase = process.env.INVENASSET_INTERNAL_URL?.trim();
    const targetUrl = new URL("/api/integration.php", internalBase || config.issuer);
    const payload = JSON.stringify(body);
    const headers: Record<string, string | number> = {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(payload),
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (internalBase) headers.Host = issuerUrl.host;

    return await new Promise<{ response: { ok: boolean; status: number }; data: any }>((resolve, reject) => {
        let settled = false;
        const finishError = (err: unknown) => {
            if (settled) return;
            settled = true;
            reject(err);
        };
        const isHttps = targetUrl.protocol === "https:";
        const req = (isHttps ? https : http).request(
            targetUrl,
            {
                method: "POST",
                headers,
                agent: isHttps ? httpsKeepAliveAgent : httpKeepAliveAgent,
                ...(isHttps && internalBase ? { servername: issuerUrl.hostname } : {}),
            },
            (res) => {
                const status = res.statusCode ?? 0;
                if (status >= 300 && status < 400) {
                    res.resume();
                    finishError(new Error("invenasset_redirect"));
                    return;
                }
                const chunks: Buffer[] = [];
                res.on("data", (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
                res.on("end", () => {
                    if (settled) return;
                    settled = true;
                    try {
                        const raw = Buffer.concat(chunks).toString("utf8");
                        const data = JSON.parse(raw);
                        resolve({
                            response: { ok: status >= 200 && status < 300, status },
                            data,
                        });
                    } catch (err) {
                        reject(err);
                    }
                });
                res.on("error", finishError);
            }
        );
        req.setTimeout(timeoutMs, () => {
            req.destroy(new Error("invenasset_timeout"));
        });
        req.on("error", finishError);
        req.write(payload);
        req.end();
    });
}

export function invenassetWebhookUrl(requestUrl: string, companyId: string) {
    const url = new URL(`/api/integrations/invenasset/webhook/${companyId}`, requestUrl);
    if (url.protocol === "http:" && process.env.NODE_ENV === "development") {
        url.protocol = "https:";
    }
    return url.toString();
}

export interface SupplyCreatePayloadItem {
    product_id: number;
    qty: number;
}

export function formatInvenassetSupplySummary(
    warehouseName: string,
    requests: { product_name: string; qty: number; unit?: string }[],
    note?: string
) {
    const parts = requests.map(r => `${r.product_name} (${r.qty}${r.unit ? ` ${r.unit}` : ""})`);
    const base = warehouseName ? `${warehouseName}: ${parts.join(", ")}` : parts.join(", ");
    const cleanNote = typeof note === "string" ? note.trim() : "";
    return cleanNote ? `${base} — ${cleanNote}` : base;
}

export async function submitInvenassetSupplyRequest(params: {
    companyId: string;
    token: string;
    invenassetCompanyId: number;
    requestUrl: string;
    sourceId: string;
    warehouseId: number;
    warehouseName: string;
    priority: number;
    note?: string;
    requesterName?: string;
    requesterEmail?: string;
    items: SupplyCreatePayloadItem[];
}) {
    const cleanItems = params.items
        .map(it => ({ product_id: Number(it.product_id), qty: Number(it.qty) }))
        .filter(it => Number.isInteger(it.product_id) && it.product_id > 0 && Number.isFinite(it.qty) && it.qty > 0);

    if (!Number.isInteger(params.warehouseId) || params.warehouseId <= 0 || !cleanItems.length) {
        throw Object.assign(new Error("invalid_value"), { status: 400 });
    }

    const { response, data } = await requestInvenasset({
        action: "supply.create",
        source_id: params.sourceId,
        warehouse_id: params.warehouseId,
        priority: params.priority,
        note: typeof params.note === "string" ? params.note.trim() : "",
        requester_name: params.requesterName ?? "",
        requester_email: params.requesterEmail ?? "",
        items: cleanItems,
        webhook_url: invenassetWebhookUrl(params.requestUrl, params.companyId),
    }, params.token);

    if (!response.ok || !data.success || !Array.isArray(data.requests) || data.company_id !== params.invenassetCompanyId) {
        throw Object.assign(new Error("invenasset_unavailable"), { status: 503 });
    }

    const requests = data.requests.map((r: any) => ({
        request_id: Number(r.request_id),
        product_id: Number(r.product_id),
        product_name: String(r.product_name || ""),
        custom_id: typeof r.custom_id === "string" ? r.custom_id : "",
        qty: Number(r.qty),
        unit: typeof r.unit === "string" && r.unit.trim() ? r.unit.trim() : "pcs",
        status: "Requested",
    }));

    return {
        company_id: Number(data.company_id),
        target: "supply" as const,
        warehouse_id: params.warehouseId,
        warehouse_name: params.warehouseName,
        status: "Requested",
        requests,
    };
}

const RECONCILE_THROTTLE_MS = 10000;
const reconcileInFlight = new Map<string, Promise<boolean>>();
const reconcileLastAt = new Map<string, number>();

export function clearInvenassetReconcileThrottle(companyId: string) {
    const prefix = `${companyId}:`;
    for (const key of reconcileLastAt.keys()) {
        if (key.startsWith(prefix)) reconcileLastAt.delete(key);
    }
}

export async function reconcileInvenassetBriefs(companyId: string, briefs: any[], directSourceIds: string[] = []): Promise<boolean> {
    if (!briefs.length && !directSourceIds.length) return false;
    let connection: { companyId: number; token: string };
    try {
        connection = await invenassetCompanyConnection(companyId);
    } catch {
        return false;
    }

    const issueReqIds = new Set<number>();
    const supplyReqIds = new Set<number>();
    const candidateBriefIds = new Set<number>();

    for (const brief of briefs) {
        const findings = Array.isArray(brief?.findings) ? brief.findings : [];
        let hasMatch = false;
        for (const f of findings) {
            if (Number(f?.invenasset?.company_id) !== connection.companyId) continue;
            if (f?.invenasset?.target === "supply" && Array.isArray(f.invenasset.requests)) {
                for (const rq of f.invenasset.requests) {
                    const rid = Number(rq?.request_id);
                    if (Number.isInteger(rid) && rid > 0) {
                        supplyReqIds.add(rid);
                        hasMatch = true;
                    }
                }
            } else if (f?.invenasset?.request_id != null) {
                const rid = Number(f.invenasset.request_id);
                if (Number.isInteger(rid) && rid > 0) {
                    issueReqIds.add(rid);
                    hasMatch = true;
                }
            }
        }
        if (hasMatch && Number.isInteger(Number(brief.id))) {
            candidateBriefIds.add(Number(brief.id));
        }
    }

    const cleanSourceIds = directSourceIds.filter(id => /^[a-f0-9-]{36}$/i.test(id)).slice(0, 200);
    const checkedIssueIds = new Set(Array.from(issueReqIds).slice(0, 200));
    const checkedSupplyIds = new Set(Array.from(supplyReqIds).slice(0, 200));
    if (!checkedIssueIds.size && !checkedSupplyIds.size && !cleanSourceIds.length) return false;

    const scopeKey = `${companyId}:${Array.from(checkedIssueIds).sort((a, b) => a - b).join(",")}:${Array.from(checkedSupplyIds).sort((a, b) => a - b).join(",")}:${cleanSourceIds.slice().sort().join(",")}`;
    const existingInFlight = reconcileInFlight.get(scopeKey);
    if (existingInFlight) return existingInFlight;
    const lastAt = reconcileLastAt.get(scopeKey);
    if (lastAt !== undefined && Date.now() - lastAt < RECONCILE_THROTTLE_MS) return false;

    const run = (async () => {
        reconcileLastAt.set(scopeKey, Date.now());
        const [issueSync, supplySync] = await Promise.all([
            (checkedIssueIds.size || cleanSourceIds.length)
                ? requestInvenasset({
                    action: "issue.sync",
                    request_ids: Array.from(checkedIssueIds),
                    source_ids: cleanSourceIds,
                }, connection.token, 4000).catch(() => null)
                : Promise.resolve(null),
            (checkedSupplyIds.size || cleanSourceIds.length)
                ? requestInvenasset({
                    action: "supply.sync",
                    request_ids: Array.from(checkedSupplyIds),
                    source_ids: cleanSourceIds,
                }, connection.token, 4000).catch(() => null)
                : Promise.resolve(null),
        ]);

        const issueOk = Boolean(issueSync?.response?.ok && issueSync.data?.connected && issueSync.data?.company_id === connection.companyId && issueSync.data?.by_request);
        const supplyOk = Boolean(supplySync?.response?.ok && supplySync.data?.connected && supplySync.data?.company_id === connection.companyId && supplySync.data?.by_request);
        if (!issueOk && !supplyOk) return false;

        const issueByReq: Record<string, { status: number; event_ts: number | null }> = issueOk ? issueSync!.data.by_request : {};
        const issueBySrc: Record<string, { deleted: boolean; items: { status: number; event_ts: number | null }[] }> = issueOk ? (issueSync!.data.by_source ?? {}) : {};
        const supplyByReq: Record<string, { status: number; event_ts: number | null }> = supplyOk ? supplySync!.data.by_request : {};
        const supplyBySrc: Record<string, { deleted: boolean; items: { status: number; event_ts: number | null }[] }> = supplyOk ? (supplySync!.data.by_source ?? {}) : {};

        const client = await pool.connect();
        let changed = false;
        try {
            await client.query("BEGIN");
            if (candidateBriefIds.size) {
                const lockedBriefs = await client.query(
                    `SELECT id, findings FROM saved_brief WHERE company_id = $1 AND id = ANY($2::integer[]) FOR UPDATE`,
                    [companyId, Array.from(candidateBriefIds)]
                );
                for (const row of lockedBriefs.rows) {
                    const findings = Array.isArray(row.findings) ? row.findings : [];
                    let briefChanged = false;
                    const nextFindings: any[] = [];
                    const deletedFindingIds: string[] = [];
                    const resolvedUpdates: { findingId: string; ts: number | null }[] = [];

                    for (const f of findings) {
                        if (Number(f?.invenasset?.company_id) !== connection.companyId) {
                            nextFindings.push(f);
                            continue;
                        }
                        if (f?.invenasset?.target === "supply" && Array.isArray(f.invenasset.requests) && supplyOk) {
                            const prevReqs = f.invenasset.requests;
                            const nextReqs: any[] = [];
                            let itemChanged = false;
                            for (const rq of prevReqs) {
                                const numRid = Number(rq?.request_id);
                                if (!checkedSupplyIds.has(numRid)) {
                                    nextReqs.push(rq);
                                    continue;
                                }
                                const rid = String(numRid);
                                if (!(rid in supplyByReq)) {
                                    itemChanged = true;
                                    continue;
                                }
                                const remote = supplyByReq[rid];
                                if (Number(remote.status) >= 1 && rq?.status !== "Ordered") {
                                    itemChanged = true;
                                    const orderedIso = new Date(((remote.event_ts || Math.floor(Date.now() / 1000))) * 1000).toISOString();
                                    nextReqs.push({ ...rq, status: "Ordered", ordered_at: rq?.ordered_at || orderedIso });
                                } else {
                                    nextReqs.push(rq);
                                }
                            }
                            if (!nextReqs.length) {
                                briefChanged = true;
                                if (f?.id) deletedFindingIds.push(String(f.id));
                                continue;
                            }
                            const allOrdered = nextReqs.every(rq => rq?.status === "Ordered");
                            const nextStatus = allOrdered ? "Ordered" : "Requested";
                            if (itemChanged || f.invenasset.status !== nextStatus) {
                                briefChanged = true;
                                const latestOrderedIso = nextReqs.map(rq => rq?.ordered_at).filter(Boolean).sort().pop() || new Date().toISOString();
                                nextFindings.push({
                                    ...f,
                                    invenasset: {
                                        ...f.invenasset,
                                        status: nextStatus,
                                        ...(allOrdered ? { resolved_at: f.invenasset.resolved_at || latestOrderedIso } : {}),
                                        requests: nextReqs,
                                    },
                                });
                                if (allOrdered && f?.id) {
                                    resolvedUpdates.push({
                                        findingId: String(f.id),
                                        ts: Math.floor(new Date(latestOrderedIso).getTime() / 1000) || null,
                                    });
                                }
                            } else {
                                nextFindings.push(f);
                            }
                        } else if (f?.invenasset?.request_id != null && issueOk && checkedIssueIds.has(Number(f.invenasset.request_id))) {
                            const rid = String(Number(f.invenasset.request_id));
                            if (!(rid in issueByReq)) {
                                briefChanged = true;
                                if (f?.id) deletedFindingIds.push(String(f.id));
                                continue;
                            }
                            const remote = issueByReq[rid];
                            if (Number(remote.status) >= 4 && f.invenasset.status !== "Resolved") {
                                briefChanged = true;
                                const resolvedIso = new Date(((remote.event_ts || Math.floor(Date.now() / 1000))) * 1000).toISOString();
                                nextFindings.push({
                                    ...f,
                                    invenasset: {
                                        ...f.invenasset,
                                        status: "Resolved",
                                        resolved_at: resolvedIso,
                                    },
                                });
                                if (f?.id) {
                                    resolvedUpdates.push({ findingId: String(f.id), ts: remote.event_ts });
                                }
                            } else {
                                nextFindings.push(f);
                            }
                        } else {
                            nextFindings.push(f);
                        }
                    }

                    if (briefChanged) {
                        changed = true;
                        await client.query(
                            `UPDATE saved_brief SET findings = $1::jsonb, updated_at = clock_timestamp() WHERE id = $2 AND company_id = $3`,
                            [JSON.stringify(nextFindings), row.id, companyId]
                        );
                        if (deletedFindingIds.length) {
                            await client.query(
                                `DELETE FROM daily_log WHERE company_id = $1 AND saved_brief_id = $2 AND finding_id = ANY($3::text[])`,
                                [companyId, row.id, deletedFindingIds]
                            );
                        }
                        for (const resUpd of resolvedUpdates) {
                            await client.query(
                                `UPDATE daily_log SET status = 'Resolved', date_resolved = COALESCE(date_resolved, COALESCE(to_timestamp($1), clock_timestamp()))
                                 WHERE company_id = $2 AND saved_brief_id = $3 AND finding_id = $4`,
                                [resUpd.ts, companyId, row.id, resUpd.findingId]
                            );
                        }
                    }
                }
            }

            for (const sid of cleanSourceIds) {
                const issueEntry = issueBySrc[sid];
                const supplyEntry = supplyBySrc[sid];
                const entry = issueEntry || supplyEntry;
                if (!entry) continue;
                if (entry.deleted) {
                    const del = await client.query(
                        `DELETE FROM daily_log WHERE id = $1::uuid AND company_id = $2::uuid RETURNING id`,
                        [sid, companyId]
                    );
                    if (del.rows.length) changed = true;
                } else if (Array.isArray(entry.items) && entry.items.length) {
                    const threshold = issueEntry ? 4 : 1;
                    if (entry.items.every(it => Number(it.status) >= threshold)) {
                        const latestTs = entry.items.map(it => Number(it.event_ts) || 0).filter(t => t > 0).sort((a, b) => b - a)[0] || null;
                        const upd = await client.query(
                            `UPDATE daily_log SET status = 'Resolved', date_resolved = COALESCE(date_resolved, COALESCE(to_timestamp($1), clock_timestamp()))
                             WHERE id = $2::uuid AND company_id = $3::uuid AND status <> 'Resolved' RETURNING id`,
                            [latestTs, sid, companyId]
                        );
                        if (upd.rows.length) changed = true;
                    }
                }
            }

            await client.query("COMMIT");
        } catch {
            await client.query("ROLLBACK").catch(() => {});
            return false;
        } finally {
            client.release();
        }
        return changed;
    })().finally(() => {
        if (reconcileInFlight.get(scopeKey) === run) {
            reconcileInFlight.delete(scopeKey);
        }
    });

    reconcileInFlight.set(scopeKey, run);
    return run;
}

export async function reconcileInvenassetDailyLogs(companyId: string, rows: any[]): Promise<boolean> {
    const briefIds = [...new Set(
        rows.map(r => Number(r?.saved_brief_id)).filter(id => Number.isInteger(id) && id > 0)
    )];
    const directSourceIds = rows
        .filter(r => r?.category === "Invenasset" && !r?.finding_id && /^[a-f0-9-]{36}$/i.test(String(r?.id ?? "")))
        .map(r => String(r.id));
    if (!briefIds.length && !directSourceIds.length) return false;
    const briefs = briefIds.length
        ? await sql(`SELECT id, findings FROM saved_brief WHERE company_id = $1 AND id = ANY($2::integer[])`, [companyId, briefIds])
        : [];
    return reconcileInvenassetBriefs(companyId, briefs, directSourceIds);
}

export function formatInvenassetMaintenanceText(steps: InvenassetMaintenanceStep[], values?: Record<string, string | number | null | undefined>) {
    const meterSteps = steps.filter(s => Number(s.meter_id) > 0);
    if (!meterSteps.length) return "";
    if (steps.length === 1) {
        const sid = String(meterSteps[0].step_id);
        const raw = values ? values[sid] : meterSteps[0].value;
        return raw !== undefined && raw !== null ? String(raw).trim() : "";
    }
    return meterSteps
        .map(s => {
            const sid = String(s.step_id);
            const raw = values ? values[sid] : s.value;
            const val = raw !== undefined && raw !== null ? String(raw).trim() : "";
            return val ? `${s.meter_name || "Metric"}: ${val}` : "";
        })
        .filter(Boolean)
        .join(", ");
}

const maintenanceSyncInFlight = new Map<string, Promise<boolean>>();

const INVENASSET_EMAIL_ALIAS_DOMAINS = new Set(["helenasdc.com", "helenascleaners.com"]);

export function normalizeInvenassetEmail(value: unknown) {
    const email = typeof value === "string" ? value.trim().toLowerCase() : "";
    const at = email.lastIndexOf("@");
    if (at <= 0) return email;
    const domain = email.slice(at + 1);
    return INVENASSET_EMAIL_ALIAS_DOMAINS.has(domain) ? `${email.slice(0, at)}@helenas.alias` : email;
}

async function runSyncInvenassetMaintenanceTasks(companyId: string, date: string, timezone: string): Promise<boolean> {
    let connection: { companyId: number; token: string; prevEtag: string | null };
    try {
        const claimed = await sql`
            UPDATE invenasset_connection
            SET maintenance_sync_date = ${date}::date,
                maintenance_synced_at = now(),
                maintenance_etag = CASE
                    WHEN maintenance_sync_date IS DISTINCT FROM ${date}::date THEN NULL
                    ELSE maintenance_etag
                END
            WHERE company_id = ${companyId}
                AND issuer = ${invenassetConfig().issuer}
                AND expires_at > now()
                AND (
                    maintenance_sync_date IS DISTINCT FROM ${date}::date
                    OR maintenance_synced_at IS NULL
                    OR maintenance_synced_at < now() - interval '10 seconds'
                )
            RETURNING invenasset_company_id, token_encrypted, maintenance_etag
        `;
        if (!claimed.length) return false;
        connection = {
            companyId: Number(claimed[0].invenasset_company_id),
            token: String(claimed[0].token_encrypted),
            prevEtag: typeof claimed[0].maintenance_etag === "string" && claimed[0].maintenance_etag ? claimed[0].maintenance_etag : null,
        };
    } catch (error) {
        console.error("InvenAsset maintenance sync claim error:", error);
        return false;
    }

    const syncStartedAt = Date.now();
    let remoteData: any = null;
    try {
        const { response, data } = await requestInvenasset({
            action: "maintenance.tasks",
            date,
            timezone,
            ...(connection.prevEtag ? { if_none_match: connection.prevEtag } : {}),
        }, connection.token, 5000);
        if (!response.ok || !data?.connected || data?.company_id !== connection.companyId) {
            return false;
        }
        if (data?.unchanged === true) {
            return false;
        }
        if (!Array.isArray(data?.tasks)) {
            return false;
        }
        remoteData = data;
    } catch (error) {
        console.error("InvenAsset maintenance fetch error:", error);
        return false;
    }

    const nextEtag = typeof remoteData.version === "string" && remoteData.version ? remoteData.version : null;

    const [localUsers, mainDepartments] = await Promise.all([
        sql`
            SELECT id, department_id, LOWER(TRIM(email)) AS email
            FROM website_user
            WHERE company_id = ${companyId}
                AND archived IS NOT TRUE
                AND email IS NOT NULL
                AND TRIM(email) <> ''
        `,
        sql`SELECT id FROM department WHERE company_id = ${companyId} AND is_main`,
    ]);

    const mainDeptIds = new Set<string>(mainDepartments.map((d: any) => String(d.id)));
    const usersByEmail = new Map<string, { id: string; department_id: string }>();
    for (const u of localUsers) {
        const email = normalizeInvenassetEmail(u.email);
        const deptId = u.department_id ? String(u.department_id) : "";
        if (email && deptId && mainDeptIds.has(deptId) && !usersByEmail.has(email)) {
            usersByEmail.set(email, { id: String(u.id), department_id: deptId });
        }
    }

    const tasksByDept = new Map<string, { task: any; userId: string }[]>();
    for (const task of remoteData.tasks) {
        const extId = typeof task?.external_id === "string" ? task.external_id.trim() : "";
        const targetEmail = normalizeInvenassetEmail(task?.target_email);
        if (!extId || !targetEmail) continue;
        const matched = usersByEmail.get(targetEmail);
        if (!matched) continue;
        const list = tasksByDept.get(matched.department_id) ?? [];
        list.push({ task, userId: matched.id });
        tasksByDept.set(matched.department_id, list);
    }

    if (tasksByDept.size === 0) {
        try {
            const activeRows = await sql`
                SELECT 1 FROM saved_report sr
                JOIN saved_brief b ON b.id = sr.saved_brief_id
                WHERE sr.company_id = ${companyId} AND b.date = ${date}::date
                    AND b.is_department_journal AND NOT b.freezed
                    AND sr.external_source = 'invenasset'
                    AND sr.cancelled_at IS NULL
                LIMIT 1
            `;
            if (!activeRows.length) {
                if (nextEtag) {
                    await sql`
                        UPDATE invenasset_connection
                        SET maintenance_etag = ${nextEtag}
                        WHERE company_id = ${companyId} AND maintenance_sync_date = ${date}::date
                    `;
                }
                return false;
            }
        } catch (error) {
            console.error("InvenAsset maintenance empty check error:", error);
            return false;
        }
    }

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        if (tasksByDept.size > 0) {
            for (const deptId of tasksByDept.keys()) {
                await ensureDepartmentBrief(client, companyId, deptId, date);
            }
        } else {
            await client.query("SELECT id FROM company WHERE id = $1 FOR UPDATE", [companyId]);
        }

        const openBriefsRes = await client.query(`
            SELECT id, department_id
            FROM saved_brief
            WHERE company_id = $1 AND date = $2::date AND is_department_journal AND NOT freezed
        `, [companyId, date]);

        const affectedBriefIds: number[] = [];
        let skippedStaleRollback = false;

        for (const briefRow of openBriefsRes.rows) {
            const briefId = Number(briefRow.id);
            const deptId = String(briefRow.department_id);
            const deptTasks = tasksByDept.get(deptId) ?? [];

            const existingRes = await client.query(`
                SELECT id, saved_brief_id, external_id, name, metric, checked, text, timestamp,
                    assignment_overridden, holder_id, planned_holder_id, cancelled_at, external_payload
                FROM saved_report
                WHERE company_id = $1 AND department_id = $2 AND date = $3::date
                    AND external_source = 'invenasset' AND external_id IS NOT NULL
                FOR UPDATE
            `, [companyId, deptId, date]);

            const existingByExtId = new Map<string, any>();
            for (const row of existingRes.rows) {
                existingByExtId.set(String(row.external_id), row);
            }

            let briefChanged = false;
            const activeExternalIds: string[] = [];
            for (const { task, userId } of deptTasks) {
                const extId = String(task.external_id);
                activeExternalIds.push(extId);

                const rawSteps: InvenassetMaintenanceStep[] = Array.isArray(task.steps) && task.steps.length
                    ? task.steps.map((s: any) => ({
                        step_id: Number(s?.step_id ?? 0),
                        text: typeof s?.text === "string" ? s.text : "",
                        meter_id: Number(s?.meter_id ?? 0),
                        meter_name: typeof s?.meter_name === "string" ? s.meter_name : "",
                        meter_type: Number(s?.meter_type ?? 0),
                        report: Number(s?.report ?? 0),
                        completed: Boolean(s?.completed),
                        value: s?.value !== undefined && s?.value !== null ? String(s.value) : null,
                    }))
                    : [{
                        step_id: 0,
                        text: typeof task.task_name === "string" ? task.task_name : "",
                        meter_id: 0,
                        meter_name: "",
                        meter_type: 0,
                        report: 0,
                        completed: Number(task.status) >= 4,
                        value: null,
                    }];

                const meterSteps = rawSteps.filter(s => s.meter_id > 0);
                const metric = rawSteps.length === 1 && meterSteps.length === 1 ? "Count" : "No Metric";
                const eqName = typeof task.equipment_name === "string" ? task.equipment_name.trim() : "";
                const taskName = typeof task.task_name === "string" ? task.task_name.trim() : "Maintenance Task";
                const displayName = eqName ? `${eqName}: ${taskName}` : taskName;
                const isRemoteDone = Number(task.status) >= 4;

                const existing = existingByExtId.get(extId);
                const existingTs = existing?.timestamp ? new Date(existing.timestamp).getTime() : 0;
                if (existing?.checked && !isRemoteDone && existingTs >= syncStartedAt - 10000) {
                    skippedStaleRollback = true;
                    continue;
                }

                const prevSteps: InvenassetMaintenanceStep[] = Array.isArray(existing?.external_payload?.steps)
                    ? existing.external_payload.steps
                    : [];
                const mergedSteps = rawSteps.map(s => {
                    if (!isRemoteDone && existing && !existing.checked && (s.value === null || s.value === "")) {
                        const prev = prevSteps.find(p => Number(p.step_id) === s.step_id);
                        if (prev?.value) return { ...s, value: prev.value };
                    }
                    return s;
                });

                const prevScheduleDate = Number(existing?.external_payload?.schedule_date ?? 0);
                const incomingScheduleDate = Number(task.schedule_date ?? 0);
                const effectiveScheduleDate = isRemoteDone && prevScheduleDate > 0 && prevScheduleDate < incomingScheduleDate
                    ? prevScheduleDate
                    : incomingScheduleDate;

                const payload: InvenassetMaintenancePayload = {
                    company_id: connection.companyId,
                    task_id: Number(task.task_id ?? 0),
                    request_id: task.request_id != null ? Number(task.request_id) : null,
                    equipment_id: Number(task.equipment_id ?? 0),
                    equipment_name: eqName,
                    warehouse_name: typeof task.warehouse_name === "string" ? task.warehouse_name : "",
                    task_name: taskName,
                    schedule_date: effectiveScheduleDate,
                    status: Number(task.status ?? 0),
                    target_email: typeof task.target_email === "string" ? task.target_email : "",
                    steps: mergedSteps,
                };

                const remoteText = isRemoteDone ? formatInvenassetMaintenanceText(mergedSteps) : "";
                const completedAt = isRemoteDone && Number(task.end_time) > 0
                    ? new Date(Number(task.end_time) * 1000).toISOString()
                    : (isRemoteDone ? new Date().toISOString() : null);

                if (existing) {
                    const nextChecked = isRemoteDone;
                    const nextText = isRemoteDone ? (remoteText || existing.text || "") : (existing.text || "");
                    const nextHolderId = (!existing.checked && !existing.assignment_overridden) ? userId : existing.holder_id;
                    const payloadJson = JSON.stringify(payload);
                    const updRes = await client.query(`
                        UPDATE saved_report
                        SET saved_brief_id = $1,
                            name = $2,
                            source = 'Invenasset',
                            metric = $3,
                            metric_range_from = NULL,
                            metric_range_to = NULL,
                            holder_id = $4,
                            planned_holder_id = $5,
                            checked = $6,
                            text = $7,
                            timestamp = CASE
                                WHEN $6 AND NOT checked THEN COALESCE($8::timestamptz, clock_timestamp())
                                WHEN NOT $6 THEN NULL
                                ELSE timestamp
                            END,
                            completed_by = CASE WHEN NOT $6 THEN NULL ELSE completed_by END,
                            cancelled_at = NULL,
                            external_payload = $9::jsonb
                        WHERE id = $10
                            AND (
                                saved_brief_id IS DISTINCT FROM $1
                                OR name IS DISTINCT FROM $2
                                OR source IS DISTINCT FROM 'Invenasset'
                                OR metric IS DISTINCT FROM $3
                                OR holder_id IS DISTINCT FROM $4
                                OR planned_holder_id IS DISTINCT FROM $5
                                OR checked IS DISTINCT FROM $6
                                OR text IS DISTINCT FROM $7
                                OR cancelled_at IS NOT NULL
                                OR external_payload IS DISTINCT FROM $9::jsonb
                            )
                    `, [
                        briefId,
                        displayName,
                        metric,
                        nextHolderId,
                        userId,
                        nextChecked,
                        nextText,
                        completedAt,
                        payloadJson,
                        existing.id,
                    ]);
                    if ((updRes.rowCount ?? 0) > 0) briefChanged = true;
                } else {
                    await client.query(`
                        INSERT INTO saved_report (
                            saved_brief_id, report_id, date, department_id, company_id,
                            name, source, text, checked, day_time, metric, metric_range_from, metric_range_to,
                            holder_id, planned_holder_id, check_before, slot_key, slot_position, shift_id, shift_name,
                            timestamp, external_source, external_id, external_payload
                        )
                        VALUES (
                            $1, NULL, $2::date, $3, $4,
                            $5, 'Invenasset', $6, $7, 'ongoing', $8, NULL, NULL,
                            $9, $9, NULL, $10, NULL, NULL, NULL,
                            $11::timestamptz, 'invenasset', $12, $13::jsonb
                        )
                    `, [
                        briefId,
                        date,
                        deptId,
                        companyId,
                        displayName,
                        remoteText,
                        isRemoteDone,
                        metric,
                        userId,
                        `invenasset:${extId}`,
                        completedAt,
                        extId,
                        JSON.stringify(payload),
                    ]);
                    briefChanged = true;
                }
            }

            if (activeExternalIds.length > 0) {
                const cancelRes = await client.query(`
                    UPDATE saved_report
                    SET cancelled_at = COALESCE(cancelled_at, now())
                    WHERE saved_brief_id = $1 AND company_id = $2
                        AND external_source = 'invenasset'
                        AND cancelled_at IS NULL
                        AND NOT (external_id = ANY($3::text[]))
                `, [briefId, companyId, activeExternalIds]);
                if ((cancelRes.rowCount ?? 0) > 0) briefChanged = true;
            } else {
                const cancelRes = await client.query(`
                    UPDATE saved_report
                    SET cancelled_at = COALESCE(cancelled_at, now())
                    WHERE saved_brief_id = $1 AND company_id = $2
                        AND external_source = 'invenasset'
                        AND cancelled_at IS NULL
                `, [briefId, companyId]);
                if ((cancelRes.rowCount ?? 0) > 0) briefChanged = true;
            }

            if (briefChanged) affectedBriefIds.push(briefId);
        }

        if (affectedBriefIds.length > 0) {
            await client.query(`
                UPDATE saved_brief b
                SET reports_reviewed = (SELECT count(*) FROM saved_report r WHERE r.saved_brief_id = b.id AND r.cancelled_at IS NULL AND r.checked),
                    reports_all_count = (SELECT count(*) FROM saved_report r WHERE r.saved_brief_id = b.id AND r.cancelled_at IS NULL)
                WHERE b.id = ANY($1::integer[])
            `, [affectedBriefIds]);
        }

        if (!skippedStaleRollback && nextEtag) {
            await client.query(`
                UPDATE invenasset_connection
                SET maintenance_etag = $1
                WHERE company_id = $2 AND maintenance_sync_date = $3::date
            `, [nextEtag, companyId, date]);
        } else if (skippedStaleRollback) {
            await client.query(`
                UPDATE invenasset_connection
                SET maintenance_etag = NULL
                WHERE company_id = $1 AND maintenance_sync_date = $2::date
            `, [companyId, date]);
        }

        await client.query("COMMIT");
        return affectedBriefIds.length > 0;
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        console.error("InvenAsset maintenance sync DB error:", error);
        return false;
    } finally {
        client.release();
    }
}

export async function syncInvenassetMaintenanceTasks(companyId: string, date: string, timezone: string): Promise<boolean> {
    if (date !== companyDate(timezone)) return false;
    const key = `${companyId}:${date}`;
    const existing = maintenanceSyncInFlight.get(key);
    if (existing) return existing;
    const promise = runSyncInvenassetMaintenanceTasks(companyId, date, timezone).finally(() => {
        if (maintenanceSyncInFlight.get(key) === promise) {
            maintenanceSyncInFlight.delete(key);
        }
    });
    maintenanceSyncInFlight.set(key, promise);
    return promise;
}

const OPTIONS_FRESH_MS = 30000;
const OPTIONS_TTL_MS = 180000;
const optionsCache = new Map<string, { data: Record<string, unknown>; ts: number }>();
const optionsInFlight = new Map<string, Promise<Record<string, unknown>>>();

export function clearInvenassetOptionsCache(companyId: string) {
    optionsCache.delete(`${companyId}:issue`);
    optionsCache.delete(`${companyId}:supply`);
}

async function fetchInvenassetOptionsDirect(companyId: string, target: "issue" | "supply"): Promise<Record<string, unknown>> {
    const key = `${companyId}:${target}`;
    const existing = optionsInFlight.get(key);
    if (existing) return existing;
    const promise = (async () => {
        let connection: { companyId: number; token: string };
        try {
            connection = await invenassetCompanyConnection(companyId);
        } catch (err) {
            clearInvenassetOptionsCache(companyId);
            throw err;
        }
        const { response, data } = await requestInvenasset(
            { action: target === "supply" ? "supply.options" : "issue.options" },
            connection.token
        );
        if (!response.ok) {
            throw Object.assign(new Error("invenasset_unavailable"), {
                status: response.status === 401 || response.status === 403 ? 409 : 503,
            });
        }
        if (data.company_id !== connection.companyId) {
            throw new Error("Company mismatch");
        }
        const record = data as Record<string, unknown>;
        optionsCache.set(key, { data: record, ts: Date.now() });
        return record;
    })().finally(() => {
        if (optionsInFlight.get(key) === promise) {
            optionsInFlight.delete(key);
        }
    });
    optionsInFlight.set(key, promise);
    return promise;
}

export async function getInvenassetOptionsCached(companyId: string, target: "issue" | "supply"): Promise<Record<string, unknown>> {
    const key = `${companyId}:${target}`;
    const entry = optionsCache.get(key);
    if (entry) {
        const age = Date.now() - entry.ts;
        if (age < OPTIONS_FRESH_MS) {
            return entry.data;
        }
        if (age < OPTIONS_TTL_MS) {
            void fetchInvenassetOptionsDirect(companyId, target).catch(() => {});
            return entry.data;
        }
    }
    return fetchInvenassetOptionsDirect(companyId, target);
}

export const invenassetCookie = "daily_brief_invenasset_flow";
