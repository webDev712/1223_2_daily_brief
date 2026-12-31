import { format } from "date-fns";
import sql, { pool } from "@/lib/db";
import { companyDate, isDepartmentWorkingOn, isShiftWorkingOn, WORKDAY_CUTOFF_HOUR } from "@/lib/date";
import {
    claimDedupeKeys,
    dispatchNotificationsSync,
    ensureNotificationSchema,
    getCompanyManagerIds,
    getCompanyNotificationConfig,
    getOrInitNotificationBaseline,
    releaseDedupeKeys,
    type NotificationDigestRow,
    type NotificationDispatchItem,
} from "@/lib/notifications";
import { isOutboundEmailBlocked, isOutboundPushBlocked } from "@/lib/outboundGuard";
import type {
    ActionTrackerEscalationStatus,
    ActionTrackerPriority,
    CompanyNotificationConfig,
} from "@/lib/notificationEvents";
import type { CompanyDayOff, Department, Shift } from "@/lib/types";

const CRON_ADVISORY_LOCK_KEY = 8842019;
const MORNING_AT_DIGEST_START_HOUR = 8;
const MORNING_AT_DIGEST_END_HOUR = 11;
const MORNING_TIMEOFF_START_HOUR = 7;
const MORNING_TIMEOFF_END_HOUR = 10;
const FRESHNESS_WINDOW_MINUTES = 120;

type CronCompany = {
    id: string;
    name: string;
    timezone: string;
    main_admin_id: string | null;
};

type ScheduleContext = {
    departments: Department[];
    shifts: Shift[];
    daysOff: CompanyDayOff[];
};

interface SharedCronCache {
    companies?: CronCompany[];
    configs: Map<string, CompanyNotificationConfig>;
    schedules: Map<string, ScheduleContext>;
}

export interface CronRunOptions {
    dryRun?: boolean;
    baselineAt?: Date;
    cache?: SharedCronCache;
}

function createSharedCache(): SharedCronCache {
    return {
        configs: new Map(),
        schedules: new Map(),
    };
}

function isAllOutboundBlocked(): boolean {
    return Boolean(isOutboundEmailBlocked() && isOutboundPushBlocked());
}

function groupBy<T>(items: T[], keyFn: (item: T) => string): Map<string, T[]> {
    const map = new Map<string, T[]>();
    for (const item of items) {
        const key = keyFn(item);
        const list = map.get(key);
        if (list) list.push(item);
        else map.set(key, [item]);
    }
    return map;
}

function parseClockMinutes(raw: string | null | undefined): number | null {
    if (!raw || typeof raw !== "string") return null;
    const trimmed = raw.trim();
    const m24 = trimmed.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
    if (m24) {
        return Number(m24[1]) * 60 + Number(m24[2]);
    }
    const m12 = trimmed.match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)$/i);
    if (m12) {
        let hour = Number(m12[1]) % 12;
        const minute = m12[2] ? Number(m12[2]) : 0;
        if (m12[3].toUpperCase() === "PM") hour += 12;
        return hour * 60 + minute;
    }
    return null;
}

function toWorkdayMinutes(clockMinutes: number): number {
    const cutoff = WORKDAY_CUTOFF_HOUR * 60;
    return (clockMinutes - cutoff + 1440) % 1440;
}

function safeTimezone(tz: string | null | undefined): string {
    const candidate = typeof tz === "string" && tz.trim() ? tz.trim() : "America/Los_Angeles";
    try {
        new Intl.DateTimeFormat("en-US", { timeZone: candidate });
        return candidate;
    } catch {
        return "America/Los_Angeles";
    }
}

function getZonedClock(timezone: string, now: Date): { hour: number; minute: number; workdayMinutes: number } {
    const tz = safeTimezone(timezone);
    const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: tz,
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
    }).formatToParts(now);
    const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
    const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
    return { hour, minute, workdayMinutes: toWorkdayMinutes(hour * 60 + minute) };
}

function extractShiftRangeMinutes(shiftName: string): { start: number | null; end: number | null } {
    const matches = [...shiftName.matchAll(/(\d{1,2})(?::(\d{2}))?\s*(AM|PM)/gi)];
    if (!matches.length) return { start: null, end: null };
    const parseMatch = (m: RegExpMatchArray) => {
        let hour = Number(m[1]) % 12;
        const minute = m[2] ? Number(m[2]) : 0;
        if (m[3].toUpperCase() === "PM") hour += 12;
        return toWorkdayMinutes(hour * 60 + minute);
    };
    return {
        start: parseMatch(matches[0]),
        end: matches[1] ? parseMatch(matches[1]) : null,
    };
}

function formatDateParamDdMmYyyy(isoDate: string): string {
    const [y, m, d] = isoDate.slice(0, 10).split("-");
    return `${d}-${m}-${y}`;
}

function diffCalendarDays(todayIso: string, olderIso: string): number {
    const a = Date.parse(`${todayIso.slice(0, 10)}T00:00:00Z`);
    const b = Date.parse(`${olderIso.slice(0, 10)}T00:00:00Z`);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
    return Math.floor((a - b) / 86400000);
}

function normalizeStatus(raw: string | null | undefined): ActionTrackerEscalationStatus | null {
    const lower = String(raw || "").trim().toLowerCase();
    if (lower === "unset") return "Unset";
    if (lower === "in progress") return "In progress";
    return null;
}

function normalizePriority(raw: string | null | undefined): ActionTrackerPriority {
    const lower = String(raw || "").trim().toLowerCase();
    if (lower === "high") return "High";
    if (lower === "med" || lower === "medium") return "Med";
    return "Low";
}

function priorityRank(p: ActionTrackerPriority): number {
    if (p === "High") return 0;
    if (p === "Med") return 1;
    return 2;
}

async function getCompanies(cache?: SharedCronCache): Promise<CronCompany[]> {
    if (cache?.companies) return cache.companies;
    const rows = (await sql`
        SELECT id, name, COALESCE(NULLIF(TRIM(timezone), ''), 'America/Los_Angeles') AS timezone, main_admin_id
        FROM company
    `) as CronCompany[];
    if (cache) cache.companies = rows;
    return rows;
}

async function getCachedCompanyConfig(companyId: string, cache?: SharedCronCache): Promise<CompanyNotificationConfig> {
    const hit = cache?.configs.get(companyId);
    if (hit) return hit;
    const cfg = await getCompanyNotificationConfig(companyId);
    cache?.configs.set(companyId, cfg);
    return cfg;
}

type DeptDbRow = {
    id: string;
    name: string;
    is_main: boolean;
    working_days_mask: number | null;
    finish_time: string | null;
};

type ShiftDbRow = {
    id: string | number;
    name: string;
    archived: boolean;
    company_id: string;
    department_id: string | null;
    working_days_mask: number | null;
};

type DayOffDbRow = {
    id: string | number;
    date: string;
    name: string;
    repeats: CompanyDayOff["repeats"];
    scope: CompanyDayOff["scope"];
    department_ids: string[] | null;
    shift_ids: Array<string | number> | null;
};

async function loadCompanyScheduleContext(companyId: string, cache?: SharedCronCache): Promise<ScheduleContext> {
    const hit = cache?.schedules.get(companyId);
    if (hit) return hit;

    const [deptRows, shiftRows, dayOffRows] = await Promise.all([
        sql`
            SELECT id, name, is_main, working_days_mask, finish_time
            FROM department
            WHERE company_id = ${companyId}::uuid AND is_main IS TRUE
        ` as Promise<DeptDbRow[]>,
        sql`
            SELECT id, name, archived, company_id, department_id, working_days_mask
            FROM shift
            WHERE company_id = ${companyId}::uuid AND archived IS NOT TRUE
        ` as Promise<ShiftDbRow[]>,
        sql`
            SELECT id, date::text AS date, name, repeats, scope,
                COALESCE(department_ids, '{}'::uuid[]) AS department_ids,
                COALESCE(shift_ids, '{}'::integer[]) AS shift_ids
            FROM company_day_off
            WHERE company_id = ${companyId}::uuid
        ` as Promise<DayOffDbRow[]>,
    ]);

    const departments: Department[] = deptRows.map((d) => ({
        id: String(d.id),
        name: String(d.name),
        is_main: Boolean(d.is_main),
        working_days_mask: d.working_days_mask ?? undefined,
        finish_time: d.finish_time ?? null,
    }));
    const shifts: Shift[] = shiftRows.map((s) => ({
        id: String(s.id),
        name: String(s.name),
        archived: Boolean(s.archived),
        company_id: String(s.company_id),
        department_id: s.department_id ? String(s.department_id) : null,
        working_days_mask: s.working_days_mask ?? undefined,
    }));
    const daysOff: CompanyDayOff[] = dayOffRows.map((entry) => ({
        id: String(entry.id),
        date: String(entry.date),
        name: String(entry.name),
        repeats: entry.repeats,
        scope: entry.scope,
        departmentIds: Array.isArray(entry.department_ids) ? entry.department_ids.map(String) : [],
        shiftIds: Array.isArray(entry.shift_ids) ? entry.shift_ids.map(String) : [],
    }));

    const ctx = { departments, shifts, daysOff };
    cache?.schedules.set(companyId, ctx);
    return ctx;
}

async function dispatchWithSafeDedupe(
    companyId: string,
    claimedPairs: Array<{ userId: string; dedupeKey: string }>,
    items: NotificationDispatchItem[]
) {
    try {
        return await dispatchNotificationsSync(companyId, items);
    } catch (err) {
        await releaseDedupeKeys(companyId, claimedPairs).catch(() => {});
        throw err;
    }
}

type ReportAlertEntry = {
    userId: string;
    eventKey: "report_deadline_upcoming" | "report_deadline_missed" | "report_deadline_missed_escalation";
    dedupeKey: string;
    reportName: string;
    deptName: string;
    holderName: string;
    checkBefore: string;
    diffMin: number;
    url: string;
};

export async function runReportDeadlinesCheck(now = new Date(), options: CronRunOptions = {}) {
    await ensureNotificationSchema();
    const dryRun = options.dryRun === true || isAllOutboundBlocked();
    const baselineAt = options.baselineAt ?? await getOrInitNotificationBaseline(now, !dryRun);
    const companies = await getCompanies(options.cache);

    let totalUpcoming = 0;
    let totalMissed = 0;
    let totalEmails = 0;
    let totalPushes = 0;

    for (const company of companies) {
        try {
            const tz = safeTimezone(company.timezone);
            const today = companyDate(tz, now);
            const baselineCompanyDate = companyDate(tz, baselineAt);
            const { workdayMinutes: nowRel } = getZonedClock(tz, now);
            const { workdayMinutes: baselineRel } = getZonedClock(tz, baselineAt);
            const [config, scheduleCtx] = await Promise.all([
                getCachedCompanyConfig(company.id, options.cache),
                loadCompanyScheduleContext(company.id, options.cache),
            ]);
            const deptById = new Map(scheduleCtx.departments.map((d) => [d.id, d]));

            const reports = await sql`
                SELECT
                    sr.id,
                    sr.saved_brief_id,
                    sr.name,
                    sr.check_before,
                    sr.holder_id,
                    sr.department_id,
                    sr.date::text AS date,
                    d.name AS department_name,
                    u.name AS holder_name,
                    COALESCE(
                        (SELECT array_agg(DISTINCT bd.user_id)
                         FROM brief_duty bd
                         WHERE bd.saved_brief_id = sr.saved_brief_id AND bd.ended_at IS NULL),
                        '{}'::uuid[]
                    ) AS active_duty_ids
                FROM saved_report sr
                JOIN saved_brief sb ON sb.id = sr.saved_brief_id AND sb.company_id = sr.company_id
                JOIN department d ON d.id = sr.department_id AND d.company_id = sr.company_id
                LEFT JOIN website_user u ON u.id = sr.holder_id AND u.company_id = sr.company_id
                WHERE sr.company_id = ${company.id}::uuid
                  AND sr.date = ${today}::date
                  AND sr.check_before IS NOT NULL
                  AND sr.checked IS NOT TRUE
                  AND sr.cancelled_at IS NULL
                  AND sr.transfer_at IS NULL
                  AND sb.freezed IS NOT TRUE
            `;

            if (!reports.length) continue;

            const managerCache = new Map<string, string[]>();
            const getManagersForDept = async (deptId: string) => {
                if (!managerCache.has(deptId)) {
                    managerCache.set(deptId, await getCompanyManagerIds(company.id, { departmentId: deptId }));
                }
                return managerCache.get(deptId)!;
            };

            const candidates: ReportAlertEntry[] = [];

            for (const r of reports) {
                const dept = deptById.get(String(r.department_id));
                if (dept && !isDepartmentWorkingOn(today, dept, scheduleCtx.daysOff, scheduleCtx.shifts)) continue;
                const clockMin = parseClockMinutes(r.check_before);
                if (clockMin === null) continue;
                const deadlineRel = toWorkdayMinutes(clockMin);
                const diffMin = deadlineRel - nowRel;
                const dateParam = formatDateParamDdMmYyyy(r.date);
                const url = `/daily-brief?date=${dateParam}&department_id=${encodeURIComponent(String(r.department_id))}&brief_id=${r.saved_brief_id}`;
                const deptName = String(r.department_name || "Department");
                const reportName = String(r.name || "Report");
                const holderName = r.holder_name ? String(r.holder_name) : "Unassigned";

                if (diffMin > 0 && diffMin <= config.report_reminder_minutes) {
                    const targetUsers: string[] = r.holder_id
                        ? [String(r.holder_id)]
                        : (Array.isArray(r.active_duty_ids) ? r.active_duty_ids.map(String) : []);
                    for (const uid of [...new Set(targetUsers)]) {
                        candidates.push({
                            userId: uid,
                            eventKey: "report_deadline_upcoming",
                            dedupeKey: `report_upcoming:${r.id}`,
                            reportName,
                            deptName,
                            holderName,
                            checkBefore: String(r.check_before),
                            diffMin,
                            url,
                        });
                    }
                } else if (diffMin <= 0 && diffMin >= -FRESHNESS_WINDOW_MINUTES) {
                    if (today === baselineCompanyDate && deadlineRel < baselineRel) continue;
                    if (r.holder_id) {
                        candidates.push({
                            userId: String(r.holder_id),
                            eventKey: "report_deadline_missed",
                            dedupeKey: `report_missed:${r.id}`,
                            reportName,
                            deptName,
                            holderName,
                            checkBefore: String(r.check_before),
                            diffMin,
                            url,
                        });
                    }
                    const managers = await getManagersForDept(String(r.department_id));
                    for (const mid of managers) {
                        if (mid === String(r.holder_id || "")) continue;
                        candidates.push({
                            userId: mid,
                            eventKey: "report_deadline_missed_escalation",
                            dedupeKey: `report_missed_esc:${r.id}`,
                            reportName,
                            deptName,
                            holderName,
                            checkBefore: String(r.check_before),
                            diffMin,
                            url,
                        });
                    }
                }
            }

            if (!candidates.length) continue;

            if (dryRun) {
                for (const c of candidates) {
                    if (c.eventKey === "report_deadline_upcoming") totalUpcoming += 1;
                    else totalMissed += 1;
                }
                continue;
            }

            const claimed = await claimDedupeKeys(
                company.id,
                candidates.map((c) => ({ userId: c.userId, dedupeKey: c.dedupeKey }))
            );
            const fresh = candidates.filter((c) => claimed.has(`${c.userId}|${c.dedupeKey}`));
            if (!fresh.length) continue;

            const grouped = groupBy(fresh, (entry) => `${entry.userId}|${entry.eventKey}`);
            const items: NotificationDispatchItem[] = [];

            for (const list of grouped.values()) {
                const first = list[0];
                if (first.eventKey === "report_deadline_upcoming") {
                    totalUpcoming += list.length;
                    if (list.length === 1) {
                        items.push({
                            eventKey: "report_deadline_upcoming",
                            recipientUserIds: [first.userId],
                            title: `Upcoming report deadline: ${first.reportName}`,
                            body: `"${first.reportName}" in ${first.deptName} is due before ${first.checkBefore} (${first.diffMin}m left).`,
                            emailSubject: `Daily Brief | Upcoming deadline: ${first.reportName} (${first.checkBefore})`,
                            ctaLabel: "Complete Report",
                            url: first.url,
                            tone: "warning",
                            details: [
                                { label: "Report", value: first.reportName },
                                { label: "Department", value: first.deptName },
                                { label: "Check before", value: first.checkBefore },
                            ],
                            localized: {
                                es: {
                                    title: `Próximo vencimiento de reporte: ${first.reportName}`,
                                    body: `"${first.reportName}" en ${first.deptName} vence antes de ${first.checkBefore} (quedan ${first.diffMin} min).`,
                                    emailSubject: `Daily Brief | Próximo vencimiento: ${first.reportName} (${first.checkBefore})`,
                                    ctaLabel: "Completar reporte",
                                },
                            },
                        });
                    } else {
                        const depts = [...new Set(list.map((x) => x.deptName))].join(", ");
                        const digestRows: NotificationDigestRow[] = list.map((x) => ({
                            title: x.reportName,
                            subtitle: `${x.deptName} · ${x.diffMin}m left`,
                            badge: x.checkBefore,
                            url: x.url,
                        }));
                        items.push({
                            eventKey: "report_deadline_upcoming",
                            recipientUserIds: [first.userId],
                            title: `${list.length} reports due soon`,
                            body: `You have ${list.length} upcoming report deadlines in ${depts}.`,
                            emailSubject: `Daily Brief | ${list.length} upcoming report deadlines (${depts})`,
                            ctaLabel: "Open Daily Brief",
                            url: first.url,
                            tone: "warning",
                            digestRows,
                            localized: {
                                es: {
                                    title: `${list.length} reportes próximos a vencer`,
                                    body: `Tienes ${list.length} reportes por vencer en ${depts}.`,
                                    emailSubject: `Daily Brief | ${list.length} reportes próximos a vencer (${depts})`,
                                    ctaLabel: "Abrir Daily Brief",
                                },
                            },
                        });
                    }
                } else if (first.eventKey === "report_deadline_missed") {
                    totalMissed += list.length;
                    if (list.length === 1) {
                        items.push({
                            eventKey: "report_deadline_missed",
                            recipientUserIds: [first.userId],
                            title: `Missed report deadline: ${first.reportName}`,
                            body: `"${first.reportName}" in ${first.deptName} passed its ${first.checkBefore} deadline and is still incomplete.`,
                            emailSubject: `Daily Brief | Missed deadline: ${first.reportName} (${first.deptName})`,
                            ctaLabel: "Open Daily Brief",
                            url: first.url,
                            tone: "danger",
                            details: [
                                { label: "Report", value: first.reportName },
                                { label: "Department", value: first.deptName },
                                { label: "Deadline", value: first.checkBefore },
                            ],
                            localized: {
                                es: {
                                    title: `Plazo vencido de reporte: ${first.reportName}`,
                                    body: `"${first.reportName}" en ${first.deptName} superó su límite de ${first.checkBefore} y sigue pendiente.`,
                                    emailSubject: `Daily Brief | Plazo vencido: ${first.reportName} (${first.deptName})`,
                                    ctaLabel: "Abrir Daily Brief",
                                },
                            },
                        });
                    } else {
                        const depts = [...new Set(list.map((x) => x.deptName))].join(", ");
                        const digestRows: NotificationDigestRow[] = list.map((x) => ({
                            title: x.reportName,
                            subtitle: x.deptName,
                            badge: x.checkBefore,
                            url: x.url,
                        }));
                        items.push({
                            eventKey: "report_deadline_missed",
                            recipientUserIds: [first.userId],
                            title: `${list.length} missed report deadlines`,
                            body: `${list.length} reports assigned to you passed their deadline in ${depts}.`,
                            emailSubject: `Daily Brief | ${list.length} missed report deadlines (${depts})`,
                            ctaLabel: "Open Daily Brief",
                            url: first.url,
                            tone: "danger",
                            digestRows,
                            localized: {
                                es: {
                                    title: `${list.length} reportes con plazo vencido`,
                                    body: `${list.length} reportes asignados a ti superaron el plazo límite en ${depts}.`,
                                    emailSubject: `Daily Brief | ${list.length} reportes con plazo vencido (${depts})`,
                                    ctaLabel: "Abrir Daily Brief",
                                },
                            },
                        });
                    }
                } else {
                    totalMissed += list.length;
                    if (list.length === 1) {
                        items.push({
                            eventKey: "report_deadline_missed_escalation",
                            recipientUserIds: [first.userId],
                            title: `Missed report in ${first.deptName}: ${first.reportName}`,
                            body: `"${first.reportName}" (${first.holderName}) missed the ${first.checkBefore} check-before deadline.`,
                            emailSubject: `Daily Brief | Missed report alert: ${first.reportName} (${first.deptName})`,
                            ctaLabel: "Review Daily Brief",
                            url: first.url,
                            tone: "danger",
                            details: [
                                { label: "Department", value: first.deptName },
                                { label: "Report", value: first.reportName },
                                { label: "Assigned to", value: first.holderName },
                                { label: "Deadline", value: first.checkBefore },
                            ],
                            localized: {
                                es: {
                                    title: `Reporte vencido en ${first.deptName}: ${first.reportName}`,
                                    body: `"${first.reportName}" (${first.holderName}) superó el plazo límite de ${first.checkBefore}.`,
                                    emailSubject: `Daily Brief | Alerta de reporte vencido: ${first.reportName} (${first.deptName})`,
                                    ctaLabel: "Revisar Daily Brief",
                                },
                            },
                        });
                    } else {
                        const depts = [...new Set(list.map((x) => x.deptName))].join(", ");
                        const digestRows: NotificationDigestRow[] = list.map((x) => ({
                            title: x.reportName,
                            subtitle: `${x.deptName} · ${x.holderName}`,
                            badge: x.checkBefore,
                            url: x.url,
                        }));
                        items.push({
                            eventKey: "report_deadline_missed_escalation",
                            recipientUserIds: [first.userId],
                            title: `${list.length} missed reports (${depts})`,
                            body: `${list.length} scheduled reports missed their check-before deadline across ${depts}.`,
                            emailSubject: `Daily Brief | ${list.length} missed reports alert (${depts})`,
                            ctaLabel: "Review Dashboard",
                            url: "/dashboard",
                            tone: "danger",
                            digestRows,
                            localized: {
                                es: {
                                    title: `${list.length} reportes vencidos (${depts})`,
                                    body: `${list.length} reportes programados superaron su plazo límite en ${depts}.`,
                                    emailSubject: `Daily Brief | Alerta de ${list.length} reportes vencidos (${depts})`,
                                    ctaLabel: "Revisar Dashboard",
                                },
                            },
                        });
                    }
                }
            }

            if (items.length) {
                const res = await dispatchWithSafeDedupe(
                    company.id,
                    fresh.map((c) => ({ userId: c.userId, dedupeKey: c.dedupeKey })),
                    items
                );
                totalEmails += res.emailsSent;
                totalPushes += res.pushesSent;
            }
        } catch (err) {
            console.error(`Report deadlines check failed for company ${company.id}:`, err);
        }
    }

    return { totalUpcoming, totalMissed, totalEmails, totalPushes };
}

export async function runPendingHandoffsCheck(now = new Date(), options: CronRunOptions = {}) {
    await ensureNotificationSchema();
    const dryRun = options.dryRun === true || isAllOutboundBlocked();
    const baselineAt = options.baselineAt ?? await getOrInitNotificationBaseline(now, !dryRun);
    const companies = await getCompanies(options.cache);

    let pendingOverdueCount = 0;
    let totalChats = 0;
    let totalEmails = 0;
    let totalPushes = 0;

    for (const company of companies) {
        try {
            const config = await getCachedCompanyConfig(company.id, options.cache);
            const baselineIso = baselineAt.toISOString();
            const upperWindowMinutes = config.handoff_pending_minutes + FRESHNESS_WINDOW_MINUTES;
            const pendingHandoffs = dryRun
                ? await sql`
                    SELECT
                        h2.id, h2.saved_brief_id, h2.from_name, h2.to_name, h2.reason,
                        h2.date::text AS date, h2.notes, h2.company_id, h2.from_user_id, h2.to_user_id
                    FROM handoff h2
                    WHERE h2.company_id = ${company.id}::uuid
                      AND h2.status = 'pending'
                      AND h2.requested_at IS NOT NULL
                      AND h2.requested_at >= ${baselineIso}::timestamptz
                      AND h2.requested_at < NOW() - (${config.handoff_pending_minutes} * INTERVAL '1 minute')
                      AND h2.requested_at > NOW() - (${upperWindowMinutes} * INTERVAL '1 minute')
                      AND h2.overdue_notified_at IS NULL
                `
                : await sql`
                    UPDATE handoff h
                    SET overdue_notified_at = NOW()
                    WHERE h.id IN (
                        SELECT h2.id
                        FROM handoff h2
                        WHERE h2.company_id = ${company.id}::uuid
                          AND h2.status = 'pending'
                          AND h2.requested_at IS NOT NULL
                          AND h2.requested_at >= ${baselineIso}::timestamptz
                          AND h2.requested_at < NOW() - (${config.handoff_pending_minutes} * INTERVAL '1 minute')
                          AND h2.requested_at > NOW() - (${upperWindowMinutes} * INTERVAL '1 minute')
                          AND h2.overdue_notified_at IS NULL
                        FOR UPDATE SKIP LOCKED
                    )
                    RETURNING
                        h.id, h.saved_brief_id, h.from_name, h.to_name, h.reason,
                        h.date::text AS date, h.notes, h.company_id, h.from_user_id, h.to_user_id;
                `;

            if (!pendingHandoffs.length) continue;
            pendingOverdueCount += pendingHandoffs.length;
            if (dryRun) continue;

            const items: NotificationDispatchItem[] = [];
            for (const h of pendingHandoffs) {
                const [briefMeta] = await sql`
                    SELECT sb.department_id, d.name AS department_name
                    FROM saved_brief sb
                    JOIN department d ON d.id = sb.department_id
                    WHERE sb.id = ${h.saved_brief_id} AND sb.company_id = ${company.id}::uuid
                    LIMIT 1
                `;
                const deptId = briefMeta?.department_id ? String(briefMeta.department_id) : null;
                const deptName = String(briefMeta?.department_name || "Department");
                const managers = await getCompanyManagerIds(company.id, { departmentId: deptId });
                const recipients = [...new Set([
                    String(h.to_user_id),
                    String(h.from_user_id),
                    ...managers,
                ])];
                const dateParam = formatDateParamDdMmYyyy(h.date);
                const briefUrl = `/daily-brief?date=${dateParam}${deptId ? `&department_id=${encodeURIComponent(deptId)}` : ""}&brief_id=${h.saved_brief_id}`;
                const chatMsg = `Handoff request pending > ${config.handoff_pending_minutes}m. From: ${h.from_name} → To: ${h.to_name} (${deptName}). Reason: ${h.reason || "Not specified"}. ${briefUrl}`;

                items.push({
                    eventKey: "handoff_pending_overdue",
                    recipientUserIds: recipients,
                    title: `Pending Handoff overdue (${deptName})`,
                    body: `Handoff from ${h.from_name} to ${h.to_name} has been waiting for over ${config.handoff_pending_minutes} minutes.`,
                    emailSubject: `Daily Brief | Pending Handoff overdue (${deptName})`,
                    ctaLabel: "Review Handoff",
                    url: briefUrl,
                    tone: "danger",
                    dedupeKey: `handoff_overdue:${h.id}`,
                    details: [
                        { label: "Department", value: deptName },
                        { label: "From", value: String(h.from_name) },
                        { label: "To", value: String(h.to_name) },
                        ...(h.reason ? [{ label: "Reason", value: String(h.reason) }] : []),
                    ],
                    chat: {
                        fromUserId: String(h.from_user_id),
                        text: chatMsg,
                    },
                    localized: {
                        es: {
                            title: `Traspaso pendiente vencido (${deptName})`,
                            body: `El traspaso de ${h.from_name} a ${h.to_name} lleva más de ${config.handoff_pending_minutes} minutos esperando respuesta.`,
                            emailSubject: `Daily Brief | Traspaso pendiente vencido (${deptName})`,
                            ctaLabel: "Revisar traspaso",
                        },
                    },
                });
            }

            if (items.length) {
                try {
                    const res = await dispatchNotificationsSync(company.id, items);
                    totalChats += res.chatsSent;
                    totalEmails += res.emailsSent;
                    totalPushes += res.pushesSent;
                } catch (dispatchErr) {
                    const ids = (pendingHandoffs as Array<{ id: number | string }>)
                        .map((h) => Number(h.id))
                        .filter((id) => Number.isFinite(id));
                    if (ids.length) {
                        await sql`UPDATE handoff SET overdue_notified_at = NULL WHERE id = ANY(${ids}::int[])`.catch(() => {});
                    }
                    throw dispatchErr;
                }
            }
        } catch (err) {
            console.error(`Pending handoffs check failed for company ${company.id}:`, err);
        }
    }

    return { pendingOverdueCount, totalChats, totalEmails, totalPushes };
}

type BriefStatusRow = {
    id: number;
    department_id: string;
    freezed: boolean;
    duty_count: number;
    total_reports: number;
    pending_reports: number;
};

type DeptBriefAlert = {
    userId: string;
    eventKey: "brief_not_started" | "brief_not_completed";
    dedupeKey: string;
    deptName: string;
    detail: string;
    badge: string;
    url: string;
};

type UncoveredAlert = {
    userId: string;
    dedupeKey: string;
    employeeName: string;
    uncoveredReports: number;
};

export async function runDailyBriefStatusChecks(now = new Date(), options: CronRunOptions = {}) {
    await ensureNotificationSchema();
    const dryRun = options.dryRun === true || isAllOutboundBlocked();
    const baselineAt = options.baselineAt ?? await getOrInitNotificationBaseline(now, !dryRun);
    const companies = await getCompanies(options.cache);

    let notStartedCount = 0;
    let notCompletedCount = 0;
    let uncoveredCount = 0;

    for (const company of companies) {
        try {
            const tz = safeTimezone(company.timezone);
            const today = companyDate(tz, now);
            const baselineCompanyDate = companyDate(tz, baselineAt);
            const { hour: localHour, workdayMinutes: nowRel } = getZonedClock(tz, now);
            const { hour: baselineHour, workdayMinutes: baselineRel } = getZonedClock(tz, baselineAt);
            const [config, scheduleCtx] = await Promise.all([
                getCachedCompanyConfig(company.id, options.cache),
                loadCompanyScheduleContext(company.id, options.cache),
            ]);

            const workingDepartments = scheduleCtx.departments.filter((d) =>
                isDepartmentWorkingOn(today, d, scheduleCtx.daysOff, scheduleCtx.shifts)
            );
            if (!workingDepartments.length) continue;

            const inTimeOffWindow =
                localHour >= MORNING_TIMEOFF_START_HOUR
                && localHour < MORNING_TIMEOFF_END_HOUR
                && (today > baselineCompanyDate || (today === baselineCompanyDate && baselineHour < MORNING_TIMEOFF_START_HOUR));

            const workingDeptIds = workingDepartments.map((d) => d.id);
            const [briefRows, deptWithReportsRows, uncoveredRows] = await Promise.all([
                sql`
                    SELECT
                        sb.id,
                        sb.department_id,
                        sb.freezed,
                        (SELECT count(*)::int FROM brief_duty bd WHERE bd.saved_brief_id = sb.id) AS duty_count,
                        (SELECT count(*)::int FROM saved_report sr
                         WHERE sr.saved_brief_id = sb.id AND sr.company_id = sb.company_id
                           AND sr.cancelled_at IS NULL AND sr.transfer_at IS NULL) AS total_reports,
                        (SELECT count(*)::int FROM saved_report sr
                         WHERE sr.saved_brief_id = sb.id AND sr.company_id = sb.company_id
                           AND sr.cancelled_at IS NULL AND sr.transfer_at IS NULL AND sr.checked IS NOT TRUE) AS pending_reports
                    FROM saved_brief sb
                    WHERE sb.company_id = ${company.id}::uuid
                      AND sb.date = ${today}::date
                      AND sb.is_department_journal IS TRUE
                ` as Promise<BriefStatusRow[]>,
                sql`
                    SELECT DISTINCT d.id AS department_id
                    FROM department d
                    JOIN report r ON r.company_id = d.company_id AND r.archived IS NOT TRUE
                    JOIN report_schedule s ON s.report_id = r.id AND s.company_id = r.company_id
                    WHERE d.company_id = ${company.id}::uuid
                      AND d.id = ANY(${workingDeptIds}::uuid[])
                      AND (
                        r.assigned_to->'all'->>'assigned' = 'true'
                        OR (
                            r.assigned_to->'department'->>'assigned' = 'true'
                            AND r.assigned_to->'department'->'list' @> jsonb_build_array(d.id::text)
                        )
                      )
                ` as Promise<Array<{ department_id: string }>>,
                inTimeOffWindow
                    ? sql`
                        SELECT
                            tp.id AS period_id,
                            u.name AS employee_name,
                            count(*)::int AS uncovered_reports
                        FROM time_off_period tp
                        JOIN time_off_report tr ON tr.period_id = tp.id
                        JOIN report r ON r.id = tr.report_id AND r.archived IS NOT TRUE
                        JOIN website_user u ON u.id = tp.employee_id AND u.archived IS NOT TRUE
                        WHERE tp.company_id = ${company.id}::uuid
                          AND tr.coverage_date = ${today}::date
                          AND tr.replacement_user_id IS NULL
                        GROUP BY tp.id, u.name
                    `
                    : Promise.resolve([]),
            ]);

            const briefByDept = new Map<string, BriefStatusRow>(briefRows.map((b) => [String(b.department_id), b]));
            const deptsWithConfiguredReports = new Set<string>(deptWithReportsRows.map((r) => String(r.department_id)));
            const dateParam = formatDateParamDdMmYyyy(today);
            const deptAlerts: DeptBriefAlert[] = [];

            for (const dept of workingDepartments) {
                const brief = briefByDept.get(dept.id);
                if (brief?.freezed) continue;

                const dutyCount = Number(brief?.duty_count ?? 0);
                const totalReports = Number(brief?.total_reports ?? 0);
                const pendingReports = Number(brief?.pending_reports ?? 0);

                if (brief && totalReports === 0 && dutyCount === 0) continue;
                if (!brief && !deptsWithConfiguredReports.has(dept.id)) continue;

                const activeShifts = scheduleCtx.shifts.filter(
                    (s) => (!s.department_id || s.department_id === dept.id) && isShiftWorkingOn(today, s, scheduleCtx.daysOff)
                );
                const ranges = activeShifts.map((s) => extractShiftRangeMinutes(s.name));
                const starts = ranges.map((r) => r.start).filter((v): v is number => v !== null);
                const ends = ranges.map((r) => r.end).filter((v): v is number => v !== null);
                const earliestStart = starts.length ? Math.min(...starts) : null;
                const latestEnd = ends.length ? Math.max(...ends) : null;
                const customFinishClock = parseClockMinutes(dept.finish_time);
                const finishRel = customFinishClock !== null ? toWorkdayMinutes(customFinishClock) : latestEnd;

                const managers = await getCompanyManagerIds(company.id, { departmentId: dept.id });
                if (!managers.length) continue;

                const url = `/daily-brief?date=${dateParam}&department_id=${encodeURIComponent(dept.id)}${brief ? `&brief_id=${brief.id}` : ""}`;

                if (
                    finishRel !== null
                    && nowRel >= finishRel
                    && nowRel <= finishRel + FRESHNESS_WINDOW_MINUTES
                    && !(today === baselineCompanyDate && finishRel < baselineRel)
                ) {
                    const finishLabel = dept.finish_time ? dept.finish_time : "end of shift";
                    const statusDetail = !brief || dutyCount === 0
                        ? "No one started a shift today."
                        : pendingReports > 0
                            ? `${pendingReports} of ${totalReports} reports incomplete.`
                            : "All reports done, awaiting Submit.";
                    for (const mid of managers) {
                        deptAlerts.push({
                            userId: mid,
                            eventKey: "brief_not_completed",
                            dedupeKey: `brief_not_completed:${dept.id}:${today}`,
                            deptName: dept.name,
                            detail: statusDetail,
                            badge: finishLabel,
                            url,
                        });
                    }
                } else if (
                    earliestStart !== null
                    && nowRel >= earliestStart + config.brief_not_started_grace_minutes
                    && nowRel <= earliestStart + config.brief_not_started_grace_minutes + FRESHNESS_WINDOW_MINUTES
                    && !(today === baselineCompanyDate && earliestStart + config.brief_not_started_grace_minutes < baselineRel)
                    && dutyCount === 0
                    && (!brief || pendingReports > 0)
                ) {
                    for (const mid of managers) {
                        deptAlerts.push({
                            userId: mid,
                            eventKey: "brief_not_started",
                            dedupeKey: `brief_not_started:${dept.id}:${today}`,
                            deptName: dept.name,
                            detail: `No lead started shift (+${config.brief_not_started_grace_minutes}m after shift start).`,
                            badge: "Not started",
                            url,
                        });
                    }
                }
            }

            const uncoveredAlerts: UncoveredAlert[] = [];
            if (uncoveredRows.length) {
                const companyManagers = await getCompanyManagerIds(company.id);
                for (const row of uncoveredRows) {
                    for (const mid of companyManagers) {
                        uncoveredAlerts.push({
                            userId: mid,
                            dedupeKey: `time_off_uncovered:${row.period_id}:${today}`,
                            employeeName: String(row.employee_name),
                            uncoveredReports: Number(row.uncovered_reports ?? 0),
                        });
                    }
                }
            }

            const allPairs = [
                ...deptAlerts.map((a) => ({ userId: a.userId, dedupeKey: a.dedupeKey })),
                ...uncoveredAlerts.map((a) => ({ userId: a.userId, dedupeKey: a.dedupeKey })),
            ];
            if (!allPairs.length) continue;

            if (dryRun) {
                for (const a of deptAlerts) {
                    if (a.eventKey === "brief_not_completed") notCompletedCount += 1;
                    else notStartedCount += 1;
                }
                uncoveredCount += uncoveredAlerts.length;
                continue;
            }

            const claimed = await claimDedupeKeys(company.id, allPairs);
            const freshDeptAlerts = deptAlerts.filter((a) => claimed.has(`${a.userId}|${a.dedupeKey}`));
            const freshUncovered = uncoveredAlerts.filter((a) => claimed.has(`${a.userId}|${a.dedupeKey}`));

            const items: NotificationDispatchItem[] = [];
            const deptGroups = groupBy(freshDeptAlerts, (a) => `${a.userId}|${a.eventKey}`);

            for (const list of deptGroups.values()) {
                const first = list[0];
                if (first.eventKey === "brief_not_completed") {
                    notCompletedCount += list.length;
                    if (list.length === 1) {
                        items.push({
                            eventKey: "brief_not_completed",
                            recipientUserIds: [first.userId],
                            title: `Unfinished Daily Brief: ${first.deptName}`,
                            body: `${first.deptName} Daily Brief was not completed by ${first.badge}. ${first.detail}`,
                            emailSubject: `Daily Brief | Unfinished Daily Brief: ${first.deptName}`,
                            ctaLabel: "Open Daily Brief",
                            url: first.url,
                            tone: "danger",
                            details: [
                                { label: "Department", value: first.deptName },
                                { label: "Date", value: today },
                                { label: "Finish time", value: first.badge },
                                { label: "Status", value: first.detail },
                            ],
                            localized: {
                                es: {
                                    title: `Daily Brief sin completar: ${first.deptName}`,
                                    body: `El Daily Brief de ${first.deptName} no se completó antes de ${first.badge}.`,
                                    emailSubject: `Daily Brief | Daily Brief sin completar: ${first.deptName}`,
                                    ctaLabel: "Abrir Daily Brief",
                                },
                            },
                        });
                    } else {
                        const names = list.map((x) => x.deptName).join(", ");
                        items.push({
                            eventKey: "brief_not_completed",
                            recipientUserIds: [first.userId],
                            title: `${list.length} unfinished Daily Briefs`,
                            body: `${list.length} departments have not completed their Daily Brief: ${names}.`,
                            emailSubject: `Daily Brief | ${list.length} unfinished Daily Briefs (${today})`,
                            ctaLabel: "Review Dashboard",
                            url: "/dashboard",
                            tone: "danger",
                            digestRows: list.map((x) => ({
                                title: x.deptName,
                                subtitle: x.detail,
                                badge: x.badge,
                                url: x.url,
                            })),
                            localized: {
                                es: {
                                    title: `${list.length} Daily Briefs sin completar`,
                                    body: `${list.length} departamentos no han completado su Daily Brief: ${names}.`,
                                    emailSubject: `Daily Brief | ${list.length} Daily Briefs sin completar (${today})`,
                                    ctaLabel: "Revisar Dashboard",
                                },
                            },
                        });
                    }
                } else {
                    notStartedCount += list.length;
                    if (list.length === 1) {
                        items.push({
                            eventKey: "brief_not_started",
                            recipientUserIds: [first.userId],
                            title: `Daily Brief not started: ${first.deptName}`,
                            body: `No lead has started a shift in ${first.deptName} more than ${config.brief_not_started_grace_minutes} minutes after shift start.`,
                            emailSubject: `Daily Brief | Not started: ${first.deptName}`,
                            ctaLabel: "Open Daily Brief",
                            url: first.url,
                            tone: "danger",
                            details: [
                                { label: "Department", value: first.deptName },
                                { label: "Date", value: today },
                            ],
                            localized: {
                                es: {
                                    title: `Daily Brief sin iniciar: ${first.deptName}`,
                                    body: `Ningún líder ha iniciado turno en ${first.deptName} tras ${config.brief_not_started_grace_minutes} minutos del inicio.`,
                                    emailSubject: `Daily Brief | Sin iniciar: ${first.deptName}`,
                                    ctaLabel: "Abrir Daily Brief",
                                },
                            },
                        });
                    } else {
                        const names = list.map((x) => x.deptName).join(", ");
                        items.push({
                            eventKey: "brief_not_started",
                            recipientUserIds: [first.userId],
                            title: `${list.length} departments have not started today`,
                            body: `No shift started yet in: ${names}.`,
                            emailSubject: `Daily Brief | ${list.length} departments not started (${today})`,
                            ctaLabel: "Review Dashboard",
                            url: "/dashboard",
                            tone: "danger",
                            digestRows: list.map((x) => ({
                                title: x.deptName,
                                subtitle: x.detail,
                                badge: x.badge,
                                url: x.url,
                            })),
                            localized: {
                                es: {
                                    title: `${list.length} departamentos sin iniciar hoy`,
                                    body: `Ningún turno iniciado aún en: ${names}.`,
                                    emailSubject: `Daily Brief | ${list.length} departamentos sin iniciar (${today})`,
                                    ctaLabel: "Revisar Dashboard",
                                },
                            },
                        });
                    }
                }
            }

            const uncoveredGroups = groupBy(freshUncovered, (u) => u.userId);

            for (const [managerId, list] of uncoveredGroups.entries()) {
                uncoveredCount += list.length;
                if (list.length === 1) {
                    const only = list[0];
                    items.push({
                        eventKey: "time_off_uncovered",
                        recipientUserIds: [managerId],
                        title: `Uncovered Time Off: ${only.employeeName}`,
                        body: `${only.employeeName} is on Time Off today with ${only.uncoveredReports} uncovered report(s).`,
                        emailSubject: `Daily Brief | Uncovered Time Off: ${only.employeeName}`,
                        ctaLabel: "Assign Coverage",
                        url: "/dashboard",
                        tone: "danger",
                        details: [
                            { label: "Employee", value: only.employeeName },
                            { label: "Uncovered reports", value: String(only.uncoveredReports) },
                            { label: "Date", value: today },
                        ],
                        localized: {
                            es: {
                                title: `Ausencia sin suplente: ${only.employeeName}`,
                                body: `${only.employeeName} tiene ausencia hoy con ${only.uncoveredReports} reporte(s) sin cubrir.`,
                                emailSubject: `Daily Brief | Ausencia sin suplente: ${only.employeeName}`,
                                ctaLabel: "Asignar suplente",
                            },
                        },
                    });
                } else {
                    const totalRep = list.reduce((acc, x) => acc + x.uncoveredReports, 0);
                    items.push({
                        eventKey: "time_off_uncovered",
                        recipientUserIds: [managerId],
                        title: `${list.length} absent employees have uncovered reports today`,
                        body: `${totalRep} scheduled reports have no replacement assigned today.`,
                        emailSubject: `Daily Brief | ${list.length} uncovered Time Off absences (${today})`,
                        ctaLabel: "Assign Coverage",
                        url: "/dashboard",
                        tone: "danger",
                        digestRows: list.map((x) => ({
                            title: x.employeeName,
                            subtitle: `${x.uncoveredReports} uncovered report(s)`,
                            badge: "No cover",
                            url: "/dashboard",
                        })),
                        localized: {
                            es: {
                                title: `${list.length} ausencias sin suplente hoy`,
                                body: `${totalRep} reportes programados no tienen reemplazo asignado hoy.`,
                                emailSubject: `Daily Brief | ${list.length} ausencias sin suplente (${today})`,
                                ctaLabel: "Asignar suplente",
                            },
                        },
                    });
                }
            }

            if (items.length) {
                const freshPairs = [
                    ...freshDeptAlerts.map((a) => ({ userId: a.userId, dedupeKey: a.dedupeKey })),
                    ...freshUncovered.map((u) => ({ userId: u.userId, dedupeKey: u.dedupeKey })),
                ];
                await dispatchWithSafeDedupe(company.id, freshPairs, items);
            }
        } catch (err) {
            console.error(`Daily brief status check failed for company ${company.id}:`, err);
        }
    }

    return { notStartedCount, notCompletedCount, uncoveredCount };
}

type ActionTrackerAlertEntry = {
    userId: string;
    eventKey: "at_overdue_1d" | "at_escalation";
    dedupeKey: string;
    issueId: string;
    deptName: string;
    category: string;
    responsibleName: string;
    status: ActionTrackerEscalationStatus;
    priority: ActionTrackerPriority;
    daysOpen: number;
    threshold: number;
    shortText: string;
    url: string;
};

export async function runActionTrackerAgingChecks(now = new Date(), options: CronRunOptions = {}) {
    await ensureNotificationSchema();
    const dryRun = options.dryRun === true || isAllOutboundBlocked();
    const baselineAt = options.baselineAt ?? await getOrInitNotificationBaseline(now, !dryRun);
    const companies = await getCompanies(options.cache);

    let overdue1dCount = 0;
    let escalationCount = 0;

    for (const company of companies) {
        try {
            const tz = safeTimezone(company.timezone);
            const today = companyDate(tz, now);
            const baselineCompanyDate = companyDate(tz, baselineAt);
            const { hour: localHour } = getZonedClock(tz, now);
            if (localHour < MORNING_AT_DIGEST_START_HOUR || localHour >= MORNING_AT_DIGEST_END_HOUR) continue;

            const [config, scheduleCtx] = await Promise.all([
                getCachedCompanyConfig(company.id, options.cache),
                loadCompanyScheduleContext(company.id, options.cache),
            ]);

            const anyWorkingToday = scheduleCtx.departments.some((d) =>
                isDepartmentWorkingOn(today, d, scheduleCtx.daysOff, scheduleCtx.shifts)
            );
            if (scheduleCtx.departments.length > 0 && !anyWorkingToday) continue;

            const openIssues = await sql`
                SELECT
                    dl.id,
                    dl.date::date::text AS date,
                    dl.user_id,
                    dl.assigned_to_user_id,
                    dl.department_id,
                    dl.category,
                    dl.severity,
                    dl.status,
                    dl.text,
                    d.name AS department_name,
                    COALESCE(au.name, u.name) AS responsible_name
                FROM daily_log dl
                JOIN department d ON d.id = dl.department_id
                JOIN website_user u ON u.id = dl.user_id
                LEFT JOIN website_user au ON au.id = dl.assigned_to_user_id
                WHERE dl.company_id = ${company.id}::uuid
                  AND dl.date_resolved IS NULL
                  AND LOWER(dl.status) IN ('unset', 'in progress')
                  AND dl.date::date >= GREATEST(${baselineCompanyDate}::date, (${today}::date - INTERVAL '65 days')::date)
            `;

            if (!openIssues.length) continue;

            const managerCache = new Map<string, string[]>();
            const getManagers = async (deptId: string) => {
                const key = `${deptId}:${config.at_escalation.notify_managers}:${config.at_escalation.notify_owner}`;
                if (!managerCache.has(key)) {
                    managerCache.set(
                        key,
                        await getCompanyManagerIds(company.id, {
                            departmentId: deptId,
                            includeManagers: config.at_escalation.notify_managers,
                            includeOwner: config.at_escalation.notify_owner,
                        })
                    );
                }
                return managerCache.get(key)!;
            };

            const candidates: ActionTrackerAlertEntry[] = [];

            for (const issue of openIssues) {
                const daysOpen = diffCalendarDays(today, issue.date);
                if (daysOpen < 1) continue;

                const statusKey = normalizeStatus(issue.status);
                if (!statusKey) continue;
                const priorityKey = normalizePriority(issue.severity);
                const issueUrl = `/action-tracker?issue_id=${encodeURIComponent(String(issue.id))}`;
                const shortText = String(issue.text || "").slice(0, 140);
                const deptName = String(issue.department_name || "Department");
                const responsibleId = issue.assigned_to_user_id ? String(issue.assigned_to_user_id) : String(issue.user_id);

                if (daysOpen >= config.at_overdue_days) {
                    candidates.push({
                        userId: responsibleId,
                        eventKey: "at_overdue_1d",
                        dedupeKey: `at_overdue_1d:${issue.id}`,
                        issueId: String(issue.id),
                        deptName,
                        category: String(issue.category || ""),
                        responsibleName: String(issue.responsible_name || ""),
                        status: statusKey,
                        priority: priorityKey,
                        daysOpen,
                        threshold: config.at_overdue_days,
                        shortText,
                        url: issueUrl,
                    });
                }

                if (config.at_escalation.enabled) {
                    const threshold = config.at_escalation.thresholds[statusKey]?.[priorityKey] ?? 3;
                    if (daysOpen >= threshold) {
                        const managerIds = await getManagers(String(issue.department_id));
                        for (const mid of managerIds) {
                            candidates.push({
                                userId: mid,
                                eventKey: "at_escalation",
                                dedupeKey: `at_esc:${issue.id}:${statusKey}:${priorityKey}:${threshold}`,
                                issueId: String(issue.id),
                                deptName,
                                category: String(issue.category || ""),
                                responsibleName: String(issue.responsible_name || ""),
                                status: statusKey,
                                priority: priorityKey,
                                daysOpen,
                                threshold,
                                shortText,
                                url: issueUrl,
                            });
                        }
                    }
                }
            }

            if (!candidates.length) continue;

            if (dryRun) {
                for (const c of candidates) {
                    if (c.eventKey === "at_overdue_1d") overdue1dCount += 1;
                    else escalationCount += 1;
                }
                continue;
            }

            const claimed = await claimDedupeKeys(
                company.id,
                candidates.map((c) => ({ userId: c.userId, dedupeKey: c.dedupeKey }))
            );
            const fresh = candidates.filter((c) => claimed.has(`${c.userId}|${c.dedupeKey}`));
            if (!fresh.length) continue;

            const grouped = groupBy(fresh, (entry) => `${entry.userId}|${entry.eventKey}`);
            const items: NotificationDispatchItem[] = [];

            for (const list of grouped.values()) {
                list.sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority) || b.daysOpen - a.daysOpen);
                const first = list[0];

                if (first.eventKey === "at_overdue_1d") {
                    overdue1dCount += list.length;
                    if (list.length === 1) {
                        items.push({
                            eventKey: "at_overdue_1d",
                            recipientUserIds: [first.userId],
                            title: `Action Tracker issue open ${first.daysOpen}d (${first.priority})`,
                            body: `Issue in ${first.deptName} (${first.status}) has been open for ${first.daysOpen} day(s): ${first.shortText}`,
                            emailSubject: `Daily Brief | Action Tracker reminder (${first.daysOpen}d open, ${first.priority})`,
                            ctaLabel: "Open Issue",
                            url: first.url,
                            tone: first.priority === "High" ? "danger" : "warning",
                            details: [
                                { label: "Department", value: first.deptName },
                                { label: "Category", value: first.category },
                                { label: "Priority", value: first.priority },
                                { label: "Status", value: first.status },
                                { label: "Days open", value: String(first.daysOpen) },
                            ],
                            localized: {
                                es: {
                                    title: `Caso abierto hace ${first.daysOpen} día(s) (${first.priority})`,
                                    body: `Caso en ${first.deptName} (${first.status}) lleva ${first.daysOpen} día(s) abierto: ${first.shortText}`,
                                    emailSubject: `Daily Brief | Recordatorio Action Tracker (${first.daysOpen}d abierto, ${first.priority})`,
                                    ctaLabel: "Ver caso",
                                },
                            },
                        });
                    } else {
                        const highCount = list.filter((x) => x.priority === "High").length;
                        items.push({
                            eventKey: "at_overdue_1d",
                            recipientUserIds: [first.userId],
                            title: `${list.length} open Action Tracker issues need attention`,
                            body: `You have ${list.length} unresolved issues open for ${config.at_overdue_days}+ day(s)${highCount ? ` (${highCount} High priority)` : ""}.`,
                            emailSubject: `Daily Brief | Daily Action Tracker digest (${list.length} open issues)`,
                            ctaLabel: "Open Action Tracker",
                            url: "/action-tracker",
                            tone: highCount > 0 ? "danger" : "warning",
                            digestRows: list.map((x) => ({
                                title: x.shortText || x.category,
                                subtitle: `${x.deptName} · ${x.status} · ${x.category}`,
                                badge: `${x.priority} · ${x.daysOpen}d`,
                                url: x.url,
                            })),
                            localized: {
                                es: {
                                    title: `${list.length} casos abiertos en Action Tracker`,
                                    body: `Tienes ${list.length} casos sin resolver con ${config.at_overdue_days}+ día(s) abiertos.`,
                                    emailSubject: `Daily Brief | Resumen Action Tracker (${list.length} casos abiertos)`,
                                    ctaLabel: "Abrir Action Tracker",
                                },
                            },
                        });
                    }
                } else {
                    escalationCount += list.length;
                    if (list.length === 1) {
                        items.push({
                            eventKey: "at_escalation",
                            recipientUserIds: [first.userId],
                            title: `Escalation: ${first.priority} issue open ${first.daysOpen}d (${first.deptName})`,
                            body: `${first.status} issue assigned to ${first.responsibleName} exceeded ${first.threshold}-day threshold (${first.daysOpen}d open): ${first.shortText}`,
                            emailSubject: `Daily Brief | Escalation: ${first.priority} issue open ${first.daysOpen}d (${first.deptName})`,
                            ctaLabel: "Review Issue",
                            url: first.url,
                            tone: "danger",
                            details: [
                                { label: "Department", value: first.deptName },
                                { label: "Responsible", value: first.responsibleName },
                                { label: "Status", value: first.status },
                                { label: "Priority", value: first.priority },
                                { label: "Days open", value: `${first.daysOpen} (threshold: ${first.threshold}d)` },
                            ],
                            localized: {
                                es: {
                                    title: `Escalación: caso ${first.priority} abierto ${first.daysOpen}d (${first.deptName})`,
                                    body: `Caso ${first.status} asignado a ${first.responsibleName} superó el límite de ${first.threshold} días (${first.daysOpen}d abierto): ${first.shortText}`,
                                    emailSubject: `Daily Brief | Escalación: caso ${first.priority} abierto ${first.daysOpen}d (${first.deptName})`,
                                    ctaLabel: "Revisar caso",
                                },
                            },
                        });
                    } else {
                        const highCount = list.filter((x) => x.priority === "High").length;
                        items.push({
                            eventKey: "at_escalation",
                            recipientUserIds: [first.userId],
                            title: `Action Tracker Escalation Digest (${list.length} overdue issues)`,
                            body: `${list.length} unresolved issues exceeded their Days Open escalation thresholds${highCount ? ` (${highCount} High priority)` : ""}.`,
                            emailSubject: `Daily Brief | Action Tracker Escalation Digest (${list.length} issues)`,
                            ctaLabel: "Review Action Tracker",
                            url: "/action-tracker",
                            tone: "danger",
                            digestRows: list.map((x) => ({
                                title: x.shortText || x.category,
                                subtitle: `${x.deptName} · ${x.responsibleName} · ${x.status}`,
                                badge: `${x.priority} · ${x.daysOpen}d`,
                                url: x.url,
                            })),
                            localized: {
                                es: {
                                    title: `Resumen de escalaciones (${list.length} casos vencidos)`,
                                    body: `${list.length} casos sin resolver superaron sus límites de días abiertos.`,
                                    emailSubject: `Daily Brief | Resumen de escalaciones (${list.length} casos)`,
                                    ctaLabel: "Revisar Action Tracker",
                                },
                            },
                        });
                    }
                }
            }

            if (items.length) {
                await dispatchWithSafeDedupe(
                    company.id,
                    fresh.map((c) => ({ userId: c.userId, dedupeKey: c.dedupeKey })),
                    items
                );
            }
        } catch (err) {
            console.error(`Action Tracker aging check failed for company ${company.id}:`, err);
        }
    }

    return { overdue1dCount, escalationCount };
}

type PpohBelow90Row = {
    id: string;
    employee_name: string | null;
    department: string | null;
    efficiency: string | number;
};

export async function notifyPpohBelow90ForCompany(companyId: string, dateIso: string) {
    await ensureNotificationSchema();
    if (isAllOutboundBlocked()) return { sent: 0 };
    const config = await getCompanyNotificationConfig(companyId);
    if (!config.ppoh_below_90_enabled) return { sent: 0 };

    const rows = (await sql`
        SELECT
            p.id,
            COALESCE(e.name, p.employee_name) AS employee_name,
            p.department,
            ROUND(p.efficiency::numeric, 1) AS efficiency
        FROM ppoh_master p
        LEFT JOIN smrt_employee e ON e.company_id = p.company_id AND e.external_id = p.external_id
        WHERE p.company_id = ${companyId}::uuid
          AND p.date = ${dateIso}::date
          AND p.target_ppoh > 0
          AND p.efficiency < 90
        ORDER BY p.efficiency ASC
    `) as PpohBelow90Row[];

    if (!rows.length) return { sent: 0 };

    const managers = await getCompanyManagerIds(companyId);
    if (!managers.length) return { sent: 0 };

    const dateParam = format(new Date(`${dateIso}T12:00:00Z`), "MM-dd-yyyy");

    const res = await dispatchNotificationsSync(companyId, [{
        eventKey: "ppoh_below_90_digest",
        recipientUserIds: managers,
        title: `PPOH Below 90% Digest (${rows.length} entries, ${dateParam})`,
        body: `${rows.length} production record(s) fell below 90% efficiency on ${dateParam}.`,
        emailSubject: `Daily Brief | Production Below 90% (${rows.length} entries · ${dateParam})`,
        ctaLabel: "Open Production Dashboard",
        url: `/production-dashboard?date=${encodeURIComponent(dateParam)}`,
        tone: "warning",
        dedupeKey: `ppoh_below90:${dateIso}`,
        digestRows: rows.map((r) => ({
            title: String(r.employee_name || "Employee"),
            subtitle: String(r.department || ""),
            badge: `${r.efficiency}%`,
            url: `/production-dashboard?date=${encodeURIComponent(dateParam)}&row_id=${encodeURIComponent(String(r.id))}`,
        })),
        localized: {
            es: {
                title: `Resumen PPOH < 90% (${rows.length} registros, ${dateParam})`,
                body: `${rows.length} registro(s) quedaron por debajo del 90% el ${dateParam}.`,
                emailSubject: `Daily Brief | Producción por debajo del 90% (${rows.length} registros · ${dateParam})`,
                ctaLabel: "Abrir Production Dashboard",
            },
        },
    }]);

    return { sent: res.logged };
}

export async function runAllNotificationCrons(now = new Date(), options: CronRunOptions = {}) {
    await ensureNotificationSchema();
    const dryRun = options.dryRun === true || isAllOutboundBlocked();
    const lockClient = await pool.connect();
    let locked = false;
    try {
        const lockRes = await lockClient.query(
            "SELECT pg_try_advisory_lock($1) AS acquired",
            [CRON_ADVISORY_LOCK_KEY]
        );
        locked = Boolean(lockRes.rows[0]?.acquired);
        if (!locked) {
            return { ok: true, skipped: "already_running", ranAt: now.toISOString() };
        }

        const cache = createSharedCache();
        const baselineAt = options.baselineAt ?? await getOrInitNotificationBaseline(now, !dryRun);
        const runOpts: CronRunOptions = { dryRun, baselineAt, cache };

        const reportDeadlines = await runReportDeadlinesCheck(now, runOpts);
        const pendingHandoffs = await runPendingHandoffsCheck(now, runOpts);
        const dailyBriefStatus = await runDailyBriefStatusChecks(now, runOpts);
        const actionTrackerAging = await runActionTrackerAgingChecks(now, runOpts);

        if (!dryRun) {
            await sql`
                DELETE FROM notification_delivery_log
                WHERE created_at < NOW() - INTERVAL '90 days'
            `.catch(() => {});
            await sql`
                DELETE FROM notification_dedupe
                WHERE created_at < NOW() - INTERVAL '90 days'
            `.catch(() => {});
        }

        return {
            ok: true,
            dryRun,
            baselineAt: baselineAt.toISOString(),
            ranAt: now.toISOString(),
            reportDeadlines,
            pendingHandoffs,
            dailyBriefStatus,
            actionTrackerAging,
        };
    } finally {
        if (locked) {
            await lockClient.query("SELECT pg_advisory_unlock($1)", [CRON_ADVISORY_LOCK_KEY]).catch(() => {});
        }
        lockClient.release();
    }
}
