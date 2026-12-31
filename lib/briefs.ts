import sql, { pool } from './db';
import { companyDate, WORKDAY_CUTOFF_HOUR } from './date';
import { ReportSchedule, User } from './types';

const SQL_COMPANY_DATE = `((now() AT TIME ZONE c.timezone) - interval '${WORKDAY_CUTOFF_HOUR} hours')::date`;
const SQL_FINDING_RESOLVED = `COALESCE(
    finding_log.status = 'Resolved' OR finding_log.date_resolved IS NOT NULL,
    finding.value #>> '{invenasset,status}' = 'Resolved'
        OR NULLIF(finding.value #>> '{invenasset,resolved_at}', '') IS NOT NULL,
    false
)`;

export function sqlDayOffMatch(alias: string, dateExpr: string) {
    return `(
        (${alias}.repeats = 'none' AND ${alias}.date = ${dateExpr}::date)
        OR (${alias}.repeats = 'yearly' AND ${alias}.date <= ${dateExpr}::date
            AND to_char(${alias}.date, 'MM-DD') = to_char(${dateExpr}::date, 'MM-DD'))
        OR (${alias}.repeats = 'monthly' AND ${alias}.date <= ${dateExpr}::date
            AND EXTRACT(DAY FROM ${alias}.date)::int = EXTRACT(DAY FROM ${dateExpr}::date)::int)
    )`;
}

export function sqlShiftClosedOn(companyExpr: string, shiftIdExpr: string, shiftMaskExpr: string, dateExpr: string) {
    return `(
        ${shiftIdExpr} IS NOT NULL AND (
            (COALESCE(${shiftMaskExpr}, 126) & (1 << EXTRACT(DOW FROM ${dateExpr}::date)::int)) = 0
            OR EXISTS (
                SELECT 1 FROM company_day_off sdoff
                WHERE sdoff.company_id = ${companyExpr}
                  AND ${sqlDayOffMatch('sdoff', dateExpr)}
                  AND (
                      sdoff.scope = 'company'
                      OR (sdoff.scope = 'shifts' AND ${shiftIdExpr} = ANY(sdoff.shift_ids))
                  )
            )
        )
    )`;
}

export function sqlDepartmentClosedOn(companyExpr: string, deptIdExpr: string, deptMaskExpr: string, dateExpr: string) {
    return `(
        (COALESCE(${deptMaskExpr}, 126) & (1 << EXTRACT(DOW FROM ${dateExpr}::date)::int)) = 0
        OR EXISTS (
            SELECT 1 FROM company_day_off doff
            WHERE doff.company_id = ${companyExpr}
              AND ${sqlDayOffMatch('doff', dateExpr)}
              AND (
                  doff.scope = 'company'
                  OR (doff.scope = 'departments' AND ${deptIdExpr} = ANY(doff.department_ids))
              )
        )
        OR (
            EXISTS (
                SELECT 1 FROM shift dsh
                WHERE dsh.company_id = ${companyExpr}
                  AND (dsh.department_id = ${deptIdExpr} OR dsh.department_id IS NULL)
                  AND dsh.archived IS NOT TRUE
            )
            AND NOT EXISTS (
                SELECT 1 FROM shift dsh
                WHERE dsh.company_id = ${companyExpr}
                  AND (dsh.department_id = ${deptIdExpr} OR dsh.department_id IS NULL)
                  AND dsh.archived IS NOT TRUE
                  AND NOT ${sqlShiftClosedOn(companyExpr, 'dsh.id', 'dsh.working_days_mask', dateExpr)}
            )
        )
    )`;
}

export function managesBriefs(user: User) {
    return user.id === user.main_admin_id || user.permissions.reasign_reports === true
        || (user.permissions.see_all_briefs === true && user.permissions.update_brief === true);
}

export async function validateReportAssignment(client: any, company_id: string, report: any) {
    const schedules = report.schedules;
    if (!Array.isArray(schedules) || !schedules.length
        || schedules.some(s => !s || typeof s !== 'object')
        || new Set(schedules.map(s => s.slot_key)).size !== schedules.length
        || schedules.some(s => !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(s.slot_key)
            || !['day', 'week', 'month'].includes(s.once_per)
            || (s.once_per === 'week' ? !Number.isInteger(s.weekday_mask) || s.weekday_mask < 1 || s.weekday_mask > 127 : s.weekday_mask !== null)
            || (s.once_per === 'month' ? !Number.isInteger(s.month_day) || s.month_day < 1 || s.month_day > 31 : s.month_day !== null)
            || !['opening', 'midday', 'closing', 'ongoing'].includes(s.day_time)
            || (s.shift_id !== null && !Number.isInteger(s.shift_id))
            || (s.holder_id !== null && !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(s.holder_id))
            || (s.check_before !== null && !/^(1[0-2]|[1-9]) (AM|PM)$/.test(s.check_before)))) {
        throw Object.assign(new Error('invalid_schedule'), { status: 400 });
    }
    const shifts = [...new Set(schedules.map(s => s.shift_id).filter(id => id !== null))];
    const validShifts = await client.query('SELECT id, department_id FROM shift WHERE company_id = $1 AND id = ANY($2::integer[]) AND archived IS NOT TRUE', [company_id, shifts]);
    if (validShifts.rows.length !== shifts.length) throw Object.assign(new Error('invalid_schedule'), { status: 400 });
    const departments = [...new Set<string>(report.assigned_to?.department?.list ?? [])];
    const people = [...new Set<string>([
        ...schedules.map(s => s.holder_id),
        ...(report.archived ? [] : report.assigned_to?.person?.list ?? [])
    ].filter(Boolean))];
    const validPeople = await client.query('SELECT id, department_id FROM website_user WHERE company_id = $1 AND id = ANY($2::uuid[]) AND ($3 OR archived IS NOT TRUE)', [company_id, people, report.archived === true]);
    if (validPeople.rows.length !== people.length) throw Object.assign(new Error('invalid_assignment'), { status: 400 });
    if (report.archived) return;
    const validDepartments = await client.query('SELECT id FROM department WHERE company_id = $1 AND id = ANY($2::uuid[])', [company_id, departments]);
    if (validDepartments.rows.length !== departments.length) {
        throw Object.assign(new Error('invalid_assignment'), { status: 400 });
    }
    const assignedDepartments = report.assigned_to?.all?.assigned
        ? (await client.query('SELECT id FROM department WHERE company_id = $1 AND is_main', [company_id])).rows
        : report.assigned_to?.department?.assigned ? validDepartments.rows : [];
    if (!report.assigned_to?.all?.assigned && assignedDepartments.length === 1) {
        const deptId = assignedDepartments[0].id;
        if (validShifts.rows.some((sh: any) => sh.department_id && sh.department_id !== deptId)) {
            throw Object.assign(new Error('invalid_schedule'), { status: 400 });
        }
    }
    if (schedules.some(s => s.holder_id && (!assignedDepartments.length
        || assignedDepartments.some((d: any) => d.id !== validPeople.rows.find((p: any) => p.id === s.holder_id)?.department_id)))) {
        throw Object.assign(new Error('invalid_assignment'), { status: 400 });
    }
}

export async function saveReportSchedules(client: any, company_id: string, report_id: number, schedules: ReportSchedule[]) {
    for (const [index, s] of schedules.entries()) {
        const rows = await client.query(`
            INSERT INTO report_schedule (slot_key, report_id, company_id, position, once_per,
                weekday_mask, month_day, day_time, shift_id, holder_id, check_before)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
            ON CONFLICT (slot_key) DO UPDATE SET position = EXCLUDED.position, once_per = EXCLUDED.once_per,
                weekday_mask = EXCLUDED.weekday_mask, month_day = EXCLUDED.month_day, day_time = EXCLUDED.day_time,
                shift_id = EXCLUDED.shift_id, holder_id = EXCLUDED.holder_id, check_before = EXCLUDED.check_before
            WHERE report_schedule.report_id = EXCLUDED.report_id AND report_schedule.company_id = EXCLUDED.company_id
            RETURNING slot_key
        `, [s.slot_key, report_id, company_id, index + 1, s.once_per, s.weekday_mask, s.month_day,
            s.day_time, s.shift_id, s.holder_id, s.check_before]);
        if (!rows.rows.length) throw Object.assign(new Error('invalid_schedule'), { status: 400 });
    }
    await client.query('DELETE FROM report_schedule WHERE report_id = $1 AND company_id = $2 AND NOT (slot_key = ANY($3::uuid[]))',
        [report_id, company_id, schedules.map(s => s.slot_key)]);
}

export async function getBriefs(user: User, filters: {
    id?: string | number | null; from?: string | null; to?: string | null; department?: string | null;
}) {
    return sql(`
        SELECT b.*, b.date::text AS date, d.name AS department_name, c.name AS company_name, c.timezone AS company_timezone,
            COALESCE((
                SELECT jsonb_agg(
                    CASE
                        WHEN jsonb_typeof(finding.value) = 'object' THEN finding.value || jsonb_build_object('resolved', ${SQL_FINDING_RESOLVED})
                        ELSE finding.value
                    END
                    ORDER BY finding.position
                )
                FROM jsonb_array_elements(CASE WHEN jsonb_typeof(b.findings) = 'array' THEN b.findings ELSE '[]'::jsonb END) WITH ORDINALITY AS finding(value, position)
                LEFT JOIN daily_log finding_log ON finding_log.company_id = b.company_id
                    AND finding_log.saved_brief_id = b.id AND finding_log.finding_id = finding.value->>'id'
            ), '[]'::jsonb) AS findings,
            (SELECT count(*)::integer FROM brief_duty bd WHERE bd.saved_brief_id = b.id) AS duty_count,
            COALESCE((SELECT json_agg(duty ORDER BY duty.started_at, duty.user_id) FROM (
                SELECT bd.*, (SELECT h.to_name FROM handoff h WHERE h.saved_brief_id = b.id
                    AND h.from_user_id = bd.user_id AND h.status = 'accepted' AND bd.ended_at IS NOT NULL
                    ORDER BY h.id DESC LIMIT 1) AS handed_to
                FROM brief_duty bd WHERE bd.saved_brief_id = b.id AND (bd.ended_at IS NULL OR EXISTS (
                    SELECT 1 FROM saved_report sr WHERE sr.saved_brief_id = b.id AND sr.company_id = b.company_id
                        AND sr.holder_id = bd.user_id AND sr.checked AND sr.cancelled_at IS NULL
                ))
            ) duty), '[]'::json) AS duties,
            COALESCE((SELECT json_agg(h ORDER BY h.id) FROM handoff h
                WHERE h.saved_brief_id = b.id AND h.company_id = b.company_id AND h.status = 'pending'), '[]'::json) AS handoffs,
            (SELECT json_build_object(
                'from_name', h.from_name,
                'to_name', h.to_name,
                'transferred_by', NULLIF(substring(h.notes from 'Transferred by Manager ([^\n]+)$'), ''),
                'transferred_at', h.transferred_at
            )
            FROM handoff h
            WHERE h.saved_brief_id = b.id AND h.company_id = b.company_id
              AND h.from_user_id = $8 AND h.status = 'accepted'
              AND EXISTS (SELECT 1 FROM brief_duty bd WHERE bd.saved_brief_id = b.id AND bd.user_id = $8 AND bd.ended_at IS NOT NULL)
            ORDER BY h.id DESC LIMIT 1) AS closed_handoff,
            COALESCE((
                SELECT json_agg(row_to_json(r) ORDER BY r.id)
                FROM (
                    SELECT sr.*,
                        (SELECT max(origin.date)::text FROM saved_report origin
                         WHERE origin.company_id = sr.company_id AND origin.department_id = sr.department_id
                            AND origin.report_id = sr.report_id AND origin.slot_key = sr.slot_key
                            AND origin.transfer_at = sr.date AND origin.cancelled_at IS NULL AND origin.transfer_at IS NOT NULL) AS transferred_from,
                        hu.name AS holder_name, pu.name AS planned_holder_name,
                        cu.name AS completed_by_name
                    FROM (
                        SELECT sr.*
                        FROM saved_report sr
                        WHERE sr.saved_brief_id = b.id AND sr.company_id = b.company_id AND sr.cancelled_at IS NULL
                        UNION ALL
                        SELECT sr.*
                        FROM brief_report br
                        JOIN saved_report sr ON sr.id = br.saved_report_id
                        WHERE br.saved_brief_id = b.id AND sr.company_id = b.company_id
                            AND sr.cancelled_at IS NULL AND sr.saved_brief_id IS DISTINCT FROM b.id
                    ) sr
                    LEFT JOIN website_user hu ON hu.id = sr.holder_id AND hu.company_id = sr.company_id
                    LEFT JOIN website_user pu ON pu.id = sr.planned_holder_id AND pu.company_id = sr.company_id
                    LEFT JOIN website_user cu ON cu.id = sr.completed_by AND cu.company_id = sr.company_id
                ) r
            ), '[]'::json) AS reports,
            COALESCE((SELECT json_agg(task ORDER BY task.id) FROM (
                SELECT st.*, author.name AS author_name, assignee.name AS assigned_to_name
                FROM saved_task st
                LEFT JOIN website_user author ON author.id = st.user_id AND author.company_id = st.company_id
                LEFT JOIN website_user assignee ON assignee.id = st.assigned_to_user_id AND assignee.company_id = st.company_id
                WHERE st.saved_brief_id = b.id AND st.company_id = b.company_id
            ) task), '[]'::json) AS tasks
        FROM saved_brief b
        LEFT JOIN department d ON d.id = b.department_id AND d.company_id = b.company_id
        JOIN company c ON c.id = b.company_id
        WHERE b.company_id = $1 AND ($2::integer IS NULL OR b.id = $2)
            AND ($3::date IS NULL OR b.date >= $3) AND ($4::date IS NULL OR b.date <= $4)
            AND ($5::uuid IS NULL OR b.department_id = $5)
            AND ($6 OR b.department_id = $7 OR (b.date = ${SQL_COMPANY_DATE}
                AND b.is_department_journal AND (EXISTS (
                    SELECT 1 FROM brief_duty bd WHERE bd.saved_brief_id = b.id AND bd.user_id = $8
                ) OR EXISTS (
                    SELECT 1 FROM handoff h WHERE h.saved_brief_id = b.id
                        AND (h.from_user_id = $8 OR (h.to_user_id = $8 AND h.status = 'pending'))
                        AND h.company_id = b.company_id
                ) OR EXISTS (
                    SELECT 1 FROM saved_report sr WHERE sr.saved_brief_id = b.id
                        AND sr.company_id = b.company_id AND sr.holder_id = $8 AND sr.cancelled_at IS NULL
                ) OR EXISTS (
                    SELECT 1 FROM saved_task st WHERE st.saved_brief_id = b.id
                        AND st.company_id = b.company_id AND st.assigned_to_user_id = $8
                ))) OR ($2::integer IS NOT NULL AND EXISTS (
                    SELECT 1 FROM daily_log dl WHERE dl.company_id = b.company_id
                        AND (dl.user_id = $8 OR dl.assigned_to_user_id = $8)
                        AND (dl.saved_brief_id = b.id OR (dl.saved_brief_id IS NULL AND dl.department_id = b.department_id AND dl.date::date = b.date))
                )))
        ORDER BY b.date DESC NULLS LAST, b.lead_name, b.id
    `, [user.company_id, filters.id ?? null, filters.from ?? null, filters.to ?? null,
        filters.department ?? null,
        managesBriefs(user) || user.permissions.see_all_briefs === true || user.permissions.see_dashboard === true,
        user.department_id, user.id]);
}

export async function getBriefPerformanceSummary(user: User, filters: {
    id?: string | number | null; from?: string | null; to?: string | null; department?: string | null;
}) {
    return sql(`
        SELECT b.id, b.date::text AS date, b.department_id, d.name AS department_name,
            b.freezed, b.is_department_journal,
            (SELECT count(*)::integer FROM brief_duty bd WHERE bd.saved_brief_id = b.id) AS duty_count,
            COALESCE((
                SELECT json_agg(json_build_object(
                    'name', r.name,
                    'checked', r.checked,
                    'cancelled_at', r.cancelled_at,
                    'archived', false
                ) ORDER BY r.id)
                FROM (
                    SELECT sr.id, sr.name, sr.checked, sr.cancelled_at
                    FROM saved_report sr
                    WHERE sr.saved_brief_id = b.id AND sr.company_id = b.company_id AND sr.cancelled_at IS NULL
                    UNION ALL
                    SELECT sr.id, sr.name, sr.checked, sr.cancelled_at
                    FROM brief_report br
                    JOIN saved_report sr ON sr.id = br.saved_report_id
                    WHERE br.saved_brief_id = b.id AND sr.company_id = b.company_id
                        AND sr.cancelled_at IS NULL AND sr.saved_brief_id IS DISTINCT FROM b.id
                ) r
            ), '[]'::json) AS reports
        FROM saved_brief b
        LEFT JOIN department d ON d.id = b.department_id AND d.company_id = b.company_id
        JOIN company c ON c.id = b.company_id
        WHERE b.company_id = $1 AND ($2::integer IS NULL OR b.id = $2)
            AND ($3::date IS NULL OR b.date >= $3) AND ($4::date IS NULL OR b.date <= $4)
            AND ($5::uuid IS NULL OR b.department_id = $5)
            AND ($6 OR b.department_id = $7 OR (b.date = ${SQL_COMPANY_DATE}
                AND b.is_department_journal AND (EXISTS (
                    SELECT 1 FROM brief_duty bd WHERE bd.saved_brief_id = b.id AND bd.user_id = $8
                ) OR EXISTS (
                    SELECT 1 FROM handoff h WHERE h.saved_brief_id = b.id
                        AND (h.from_user_id = $8 OR (h.to_user_id = $8 AND h.status = 'pending'))
                        AND h.company_id = b.company_id
                ) OR EXISTS (
                    SELECT 1 FROM saved_report sr WHERE sr.saved_brief_id = b.id
                        AND sr.company_id = b.company_id AND sr.holder_id = $8 AND sr.cancelled_at IS NULL
                ) OR EXISTS (
                    SELECT 1 FROM saved_task st WHERE st.saved_brief_id = b.id
                        AND st.company_id = b.company_id AND st.assigned_to_user_id = $8
                ))) OR ($2::integer IS NOT NULL AND EXISTS (
                    SELECT 1 FROM daily_log dl WHERE dl.company_id = b.company_id
                        AND (dl.user_id = $8 OR dl.assigned_to_user_id = $8)
                        AND (dl.saved_brief_id = b.id OR (dl.saved_brief_id IS NULL AND dl.department_id = b.department_id AND dl.date::date = b.date))
                )))
        ORDER BY b.date DESC NULLS LAST, b.id
    `, [user.company_id, filters.id ?? null, filters.from ?? null, filters.to ?? null,
        filters.department ?? null,
        managesBriefs(user) || user.permissions.see_all_briefs === true || user.permissions.see_dashboard === true,
        user.department_id, user.id]);
}

export async function getBriefCalendarSummary(user: User, filters: {
    id?: string | number | null; from?: string | null; to?: string | null; department?: string | null;
}) {
    return sql(`
        SELECT b.id, b.date::text AS date, b.department_id, b.is_department_journal, b.freezed,
            (SELECT count(*)::integer FROM brief_duty bd WHERE bd.saved_brief_id = b.id) AS duty_count,
            report_counts.reports_count, report_counts.reports_done, report_counts.unassigned_count,
            report_counts.reports_done < report_counts.reports_count AS has_incomplete_reports,
            finding_counts.findings_count, finding_counts.open_findings_count, finding_counts.high_findings_count,
            EXISTS (
                SELECT 1 FROM saved_task st
                WHERE st.saved_brief_id = b.id AND st.company_id = b.company_id
                    AND st.checked IS NOT TRUE
            ) AS has_incomplete_tasks
        FROM saved_brief b
        JOIN company c ON c.id = b.company_id
        LEFT JOIN LATERAL (
            SELECT count(*)::integer AS reports_count,
                count(*) FILTER (WHERE report.checked)::integer AS reports_done,
                count(*) FILTER (WHERE report.checked IS NOT TRUE AND report.holder_id IS NULL)::integer AS unassigned_count
            FROM (
                SELECT sr.checked, sr.holder_id FROM saved_report sr
                WHERE sr.saved_brief_id = b.id AND sr.company_id = b.company_id AND sr.cancelled_at IS NULL
                UNION ALL
                SELECT sr.checked, sr.holder_id FROM brief_report br
                JOIN saved_report sr ON sr.id = br.saved_report_id
                WHERE br.saved_brief_id = b.id AND sr.company_id = b.company_id
                    AND sr.cancelled_at IS NULL AND sr.saved_brief_id IS DISTINCT FROM b.id
            ) report
        ) report_counts ON true
        LEFT JOIN LATERAL (
            SELECT count(*)::integer AS findings_count,
                count(*) FILTER (WHERE NOT ${SQL_FINDING_RESOLVED})::integer AS open_findings_count,
                count(*) FILTER (WHERE NOT ${SQL_FINDING_RESOLVED} AND finding.value->>'type' = 'high')::integer AS high_findings_count
            FROM jsonb_array_elements(CASE WHEN jsonb_typeof(b.findings) = 'array' THEN b.findings ELSE '[]'::jsonb END) AS finding(value)
            LEFT JOIN daily_log finding_log ON finding_log.company_id = b.company_id
                AND finding_log.saved_brief_id = b.id AND finding_log.finding_id = finding.value->>'id'
        ) finding_counts ON true
        WHERE b.company_id = $1 AND ($2::integer IS NULL OR b.id = $2)
            AND ($3::date IS NULL OR b.date >= $3) AND ($4::date IS NULL OR b.date <= $4)
            AND ($5::uuid IS NULL OR b.department_id = $5)
            AND ($6 OR b.department_id = $7 OR (b.date = ${SQL_COMPANY_DATE}
                AND b.is_department_journal AND (EXISTS (
                    SELECT 1 FROM brief_duty bd WHERE bd.saved_brief_id = b.id AND bd.user_id = $8
                ) OR EXISTS (
                    SELECT 1 FROM handoff h WHERE h.saved_brief_id = b.id
                        AND (h.from_user_id = $8 OR (h.to_user_id = $8 AND h.status = 'pending'))
                        AND h.company_id = b.company_id
                ) OR EXISTS (
                    SELECT 1 FROM saved_report sr WHERE sr.saved_brief_id = b.id
                        AND sr.company_id = b.company_id AND sr.holder_id = $8 AND sr.cancelled_at IS NULL
                ) OR EXISTS (
                    SELECT 1 FROM saved_task st WHERE st.saved_brief_id = b.id
                        AND st.company_id = b.company_id AND st.assigned_to_user_id = $8
                ))) OR ($2::integer IS NOT NULL AND EXISTS (
                    SELECT 1 FROM daily_log dl WHERE dl.company_id = b.company_id
                        AND (dl.user_id = $8 OR dl.assigned_to_user_id = $8)
                        AND (dl.saved_brief_id = b.id OR (dl.saved_brief_id IS NULL AND dl.department_id = b.department_id AND dl.date::date = b.date))
                )))
        ORDER BY b.date DESC NULLS LAST, b.id
    `, [user.company_id, filters.id ?? null, filters.from ?? null, filters.to ?? null,
        filters.department ?? null,
        managesBriefs(user) || user.permissions.see_all_briefs === true || user.permissions.see_dashboard === true,
        user.department_id, user.id]);
}

export const departmentReportCandidates = `
        WITH transfers AS (
            SELECT DISTINCT ON (b.id, sr.report_id, sr.slot_key)
                b.id AS brief_id, b.date, b.department_id AS brief_department_id,
                sr.report_id AS id, sr.company_id, sr.name, sr.description, sr.source, sr.metric,
                sr.metric_range_from, sr.metric_range_to, sr.target_from, sr.target_to, sr.slot_key, sr.slot_position,
                sr.day_time, sr.shift_id, sr.shift_name, sr.planned_holder_id AS planned_holder,
                sr.check_before, sr.holder_id, COALESCE(sr.text, '') AS text, true AS assignment_overridden,
                false AS is_time_off_cover
            FROM saved_brief b
            JOIN company c ON c.id = b.company_id
            JOIN saved_report sr ON sr.company_id = b.company_id AND sr.department_id = b.department_id
                AND sr.transfer_at = b.date AND sr.cancelled_at IS NULL
            WHERE b.company_id = $1 AND b.is_department_journal AND NOT b.freezed
                AND b.date = ${SQL_COMPANY_DATE}
                AND ($2::integer IS NULL OR sr.report_id = $2) AND ($3::integer IS NULL OR b.id = $3)
            ORDER BY b.id, sr.report_id, sr.slot_key, sr.date DESC
        )
        SELECT b.id AS brief_id, b.date, b.department_id AS brief_department_id,
            r.id, r.company_id, r.name, r.description, r.source, r.metric, r.metric_range_from, r.metric_range_to, r.target_from, r.target_to,
            s.slot_key::text, s.position AS slot_position, s.day_time,
            COALESCE(dept_sh.id, s.shift_id) AS shift_id, COALESCE(dept_sh.name, sh.name) AS shift_name,
            s.holder_id AS planned_holder, s.check_before,
            CASE
                WHEN cover.replacement_user_id IS NOT NULL THEN cover.replacement_user_id
                WHEN time_off.on_time_off THEN NULL
                ELSE s.holder_id
            END AS holder_id,
            ''::text AS text, false AS assignment_overridden,
            cover.replacement_user_id IS NOT NULL AS is_time_off_cover
        FROM saved_brief b
        JOIN company c ON c.id = b.company_id
        JOIN department d ON d.id = b.department_id AND d.company_id = b.company_id AND d.is_main
        JOIN report r ON r.company_id = b.company_id
        JOIN report_schedule s ON s.report_id = r.id AND s.company_id = r.company_id
        LEFT JOIN shift sh ON sh.id = s.shift_id AND sh.company_id = r.company_id
        LEFT JOIN shift dept_sh ON dept_sh.company_id = r.company_id
            AND dept_sh.department_id = b.department_id
            AND dept_sh.archived IS NOT TRUE
            AND LOWER(TRIM(dept_sh.name)) = LOWER(TRIM(sh.name))
        LEFT JOIN LATERAL (
            SELECT true AS on_time_off
            FROM time_off_period tp
            WHERE tp.company_id = b.company_id AND tp.employee_id = s.holder_id
                AND b.date BETWEEN tp.start_date AND tp.end_date
            LIMIT 1
        ) time_off ON true
        LEFT JOIN LATERAL (
            SELECT tr.replacement_user_id
            FROM time_off_period tp
            JOIN time_off_report tr ON tr.period_id = tp.id AND tr.report_id = r.id
                AND tr.slot_key = s.slot_key AND tr.department_id = b.department_id AND tr.coverage_date = b.date
            JOIN website_user replacement ON replacement.id = tr.replacement_user_id
                AND replacement.company_id = b.company_id AND replacement.archived IS NOT TRUE
            WHERE tp.company_id = b.company_id AND tp.employee_id = s.holder_id
                AND b.date BETWEEN tp.start_date AND tp.end_date
        ) cover ON true
        WHERE b.company_id = $1 AND b.is_department_journal AND NOT b.freezed
            AND b.date = ${SQL_COMPANY_DATE}
            AND ($2::integer IS NULL OR r.id = $2) AND ($3::integer IS NULL OR b.id = $3)
            AND r.archived IS NOT TRUE
            AND (b.manual_open OR NOT ${sqlDepartmentClosedOn('b.company_id', 'b.department_id', 'd.working_days_mask', 'b.date')})
            AND (b.manual_open OR NOT ${sqlShiftClosedOn('b.company_id', 'COALESCE(dept_sh.id, s.shift_id)', 'COALESCE(dept_sh.working_days_mask, sh.working_days_mask)', 'b.date')})
            AND (r.assigned_to->'all'->>'assigned' = 'true'
                OR (r.assigned_to->'department'->>'assigned' = 'true'
                    AND r.assigned_to->'department'->'list' @> jsonb_build_array(b.department_id::text)))
            AND (s.once_per = 'day'
                OR (s.once_per = 'month' AND s.month_day = EXTRACT(DAY FROM b.date)::int)
                OR (s.once_per = 'week' AND (s.weekday_mask & (1 << EXTRACT(DOW FROM b.date)::int)) <> 0))
            AND NOT EXISTS (SELECT 1 FROM transfers t
                WHERE t.brief_id = b.id AND t.id = r.id AND t.slot_key = s.slot_key::text)
        UNION ALL
        SELECT * FROM transfers
    `;
export const departmentCarryoverTasks = `
    SELECT t.id, t.text, t.task_type, t.user_id, t.assigned_to_user_id
    FROM saved_task t JOIN saved_brief b ON b.id = t.saved_brief_id AND b.company_id = t.company_id
    WHERE b.company_id = $2 AND b.department_id = $3 AND b.date = (
        SELECT max(date) FROM saved_brief WHERE company_id = $2 AND department_id = $3 AND date < $4
    ) AND t.checked IS NOT TRUE AND t.roll_to_next_brief = true
`;

export async function ensureDepartmentBrief(client: any, company_id: string, department_id: string, date: string, manual: boolean | undefined = false): Promise<number | null> {
    const company = await client.query(
        `SELECT id FROM company c WHERE id = $1 AND $2::date = ${SQL_COMPANY_DATE} FOR UPDATE`,
        [company_id, date]
    );
    if (!company.rows.length) throw Object.assign(new Error('invalid_start'), { status: 409 });
    const existing = await client.query(`
        SELECT id FROM saved_brief WHERE company_id = $1 AND department_id = $2
            AND date = $3::date AND is_department_journal
    `, [company_id, department_id, date]);
    if (existing.rows.length) return existing.rows[0].id;
    const deptCheck = await client.query(`
        SELECT d.id
        FROM department d
        WHERE d.company_id = $1 AND d.id = $2 AND d.is_main
          AND (
              $4::boolean
              OR NOT ${sqlDepartmentClosedOn('d.company_id', 'd.id', 'd.working_days_mask', '$3')}
              OR EXISTS (
                  SELECT 1 FROM saved_report sr
                  WHERE sr.company_id = d.company_id AND sr.department_id = d.id
                      AND sr.transfer_at = $3::date AND sr.cancelled_at IS NULL
              )
          )
    `, [company_id, department_id, date, manual]);
    if (!deptCheck.rows.length) return null;
    const created = await client.query(`
        INSERT INTO saved_brief (company_id, department_id, date, is_department_journal,
            lead_id, original_lead_id, lead_name, letter, shift_id, shift, started_at,
            freezed, created_at, findings, covered, manual_open)
        VALUES ($1, $2, $3::date, true, NULL, NULL, '', '', NULL, NULL, NULL, false, clock_timestamp(), '[]', '[]', $4)
        RETURNING id
    `, [company_id, department_id, date, manual]);
    const id = created.rows[0].id;
    await client.query(`
        INSERT INTO saved_task (text, checked, task_type, saved_brief_id, roll_to_next_brief, company_id, user_id, assigned_to_user_id)
        SELECT t.text, false, t.task_type, $1, true, $2, t.user_id, t.assigned_to_user_id
        FROM (${departmentCarryoverTasks}) t
    `, [id, company_id, department_id, date]);
    await syncDepartmentReports(client, company_id, null, id);
    return id;
}

export async function ensureTimeOffBriefs(user: User) {
    const today = companyDate(user.timezone);
    const hasCover = await sql(`
        SELECT 1
        FROM time_off_report tr
        JOIN time_off_period tp ON tp.id = tr.period_id
        WHERE tp.company_id = $1 AND tr.replacement_user_id = $2 AND tr.coverage_date = $3::date
        LIMIT 1
    `, [user.company_id, user.id, today]);
    if (!hasCover.length) return;
    const departments = await sql(`
        WITH occurrences AS (${timeOffOccurrences})
        SELECT DISTINCT o.department_id AS id, o.date
        FROM occurrences o
        JOIN time_off_report tr ON tr.report_id = o.report_id AND tr.slot_key::text = o.slot_key
            AND tr.department_id::text = o.department_id AND tr.coverage_date = o.date::date
        JOIN time_off_period tp ON tp.id = tr.period_id AND tp.company_id = $1
            AND tp.employee_id::text = o.employee_id AND o.date::date BETWEEN tp.start_date AND tp.end_date
        WHERE tr.replacement_user_id = $5 AND NOT o.locked
    `, [user.company_id, null, today, today, user.id]);
    if (!departments.length) return;
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        for (const d of departments) await ensureDepartmentBrief(client, user.company_id, d.id, d.date);
        await client.query('COMMIT');
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}

export const timeOffOccurrences = `
    SELECT day.date::date::text AS date, r.id AS report_id, s.slot_key::text,
        d.id::text AS department_id, s.holder_id::text AS employee_id,
        r.name, d.name AS department_name, s.day_time, COALESCE(dept_sh.name, sh.name) AS shift_name, s.check_before,
        COALESCE(b.freezed, false) OR COALESCE(sr.checked, false)
            OR COALESCE(sr.assignment_overridden, false) OR sr.transfer_at IS NOT NULL OR EXISTS (
                SELECT 1 FROM saved_report incoming WHERE incoming.company_id = r.company_id
                    AND incoming.department_id = d.id AND incoming.report_id = r.id
                    AND incoming.slot_key = s.slot_key::text AND incoming.transfer_at = day.date::date
                    AND incoming.cancelled_at IS NULL
            ) AS locked
    FROM generate_series($3::date::timestamp, $4::date::timestamp, interval '1 day') day(date)
    JOIN report r ON r.company_id = $1 AND r.archived IS NOT TRUE
    JOIN report_schedule s ON s.report_id = r.id AND s.company_id = r.company_id
        AND s.holder_id IS NOT NULL AND ($2::uuid IS NULL OR s.holder_id = $2)
    JOIN department d ON d.company_id = r.company_id AND d.is_main
        AND (r.assigned_to->'all'->>'assigned' = 'true'
            OR (r.assigned_to->'department'->>'assigned' = 'true'
                AND r.assigned_to->'department'->'list' @> jsonb_build_array(d.id::text)))
    LEFT JOIN shift sh ON sh.id = s.shift_id AND sh.company_id = r.company_id
    LEFT JOIN shift dept_sh ON dept_sh.company_id = r.company_id
        AND dept_sh.department_id = d.id
        AND dept_sh.archived IS NOT TRUE
        AND LOWER(TRIM(dept_sh.name)) = LOWER(TRIM(sh.name))
    LEFT JOIN saved_brief b ON b.company_id = r.company_id AND b.department_id = d.id
        AND b.date = day.date::date AND b.is_department_journal
    LEFT JOIN saved_report sr ON sr.saved_brief_id = b.id AND sr.company_id = r.company_id
        AND sr.report_id = r.id AND sr.slot_key = s.slot_key::text AND sr.cancelled_at IS NULL
    WHERE NOT ${sqlDepartmentClosedOn('r.company_id', 'd.id', 'd.working_days_mask', 'day.date::date')}
        AND NOT ${sqlShiftClosedOn('r.company_id', 'COALESCE(dept_sh.id, s.shift_id)', 'COALESCE(dept_sh.working_days_mask, sh.working_days_mask)', 'day.date::date')}
        AND (s.once_per = 'day'
            OR (s.once_per = 'month' AND s.month_day = EXTRACT(DAY FROM day.date)::int)
            OR (s.once_per = 'week' AND (s.weekday_mask & (1 << EXTRACT(DOW FROM day.date)::int)) <> 0))
`;

export async function syncTimeOffAssignments(client: Awaited<ReturnType<typeof pool.connect>>, company_id: string, report_id: number, saved_report_id: number | null = null) {
    await client.query(`
        WITH candidates AS (${departmentReportCandidates})
        UPDATE saved_report sr SET holder_id = r.holder_id, planned_holder_id = r.planned_holder,
            is_time_off_cover = r.is_time_off_cover
        FROM candidates r
        WHERE sr.saved_brief_id = r.brief_id AND sr.company_id = $1 AND sr.report_id = r.id AND sr.slot_key = r.slot_key
            AND ($4::integer IS NULL OR sr.id = $4) AND sr.checked IS NOT TRUE AND sr.transfer_at IS NULL
            AND sr.cancelled_at IS NULL AND sr.assignment_overridden IS NOT TRUE AND r.assignment_overridden IS NOT TRUE
            AND sr.external_source IS NULL
    `, [company_id, report_id, null, saved_report_id]);
}

export async function syncDepartmentReports(client: any, company_id: string, report_id: number | null = null, brief_id: number | null = null) {
    const candidates = departmentReportCandidates;
    const values = [company_id, report_id, brief_id];
    const conflicts = await client.query(`WITH candidates AS (${candidates})
        SELECT sr.id FROM saved_report sr JOIN candidates r ON r.brief_id = sr.saved_brief_id
            AND r.id = sr.report_id AND r.slot_key = sr.slot_key
        WHERE sr.checked IS NOT TRUE AND sr.transfer_at IS NULL AND COALESCE(sr.text, '') <> ''
            AND (COALESCE(sr.metric, 'No Metric') IS DISTINCT FROM COALESCE(r.metric, 'No Metric')
                OR sr.metric_range_from IS DISTINCT FROM r.metric_range_from
                OR sr.metric_range_to IS DISTINCT FROM r.metric_range_to)
    `, values);
    if (conflicts.rows.length) throw Object.assign(new Error('metric_conflict'), { status: 409 });

    await client.query(`WITH candidates AS (${candidates})
        UPDATE saved_report sr SET cancelled_at = COALESCE(sr.cancelled_at, now())
        FROM saved_brief b JOIN company c ON c.id = b.company_id
        WHERE sr.saved_brief_id = b.id AND sr.company_id = $1 AND b.company_id = $1
            AND b.is_department_journal AND NOT b.freezed AND b.date = ${SQL_COMPANY_DATE}
            AND ($2::integer IS NULL OR sr.report_id = $2) AND ($3::integer IS NULL OR b.id = $3)
            AND sr.checked IS NOT TRUE AND sr.transfer_at IS NULL AND sr.cancelled_at IS NULL AND sr.external_source IS NULL AND NOT EXISTS (
                SELECT 1 FROM candidates r WHERE r.brief_id = b.id AND r.id = sr.report_id AND r.slot_key = sr.slot_key
            )
    `, values);

    await client.query(`WITH candidates AS (${candidates}),
        ranked AS (
            SELECT r.*,
                EXISTS (
                    SELECT 1 FROM saved_report sr
                    WHERE sr.saved_brief_id = r.brief_id AND sr.report_id = r.id
                        AND sr.slot_key = r.slot_key AND sr.company_id = $1 AND sr.cancelled_at IS NULL
                ) AS is_active,
                count(*) OVER (PARTITION BY r.brief_id, r.id) AS candidate_count,
                (SELECT count(*) FROM saved_report sr
                 WHERE sr.saved_brief_id = r.brief_id AND sr.report_id = r.id
                     AND sr.company_id = $1 AND sr.cancelled_at IS NULL) AS active_count
            FROM candidates r
        ),
        eligible AS (
            SELECT r.*,
                row_number() OVER (PARTITION BY r.brief_id, r.id, r.is_active ORDER BY r.slot_position, r.slot_key) AS rn
            FROM ranked r
        )
        INSERT INTO saved_report (saved_brief_id, report_id, date, department_id, company_id,
            name, description, source, text, checked, day_time, metric, metric_range_from, metric_range_to, target_from, target_to,
            holder_id, planned_holder_id, check_before, slot_key, slot_position, shift_id, shift_name, assignment_overridden, is_time_off_cover)
        SELECT r.brief_id, r.id, r.date, r.brief_department_id, r.company_id,
            r.name, r.description, r.source, r.text, false, r.day_time, r.metric, r.metric_range_from, r.metric_range_to, r.target_from, r.target_to,
            r.holder_id, r.planned_holder, r.check_before, r.slot_key, r.slot_position, r.shift_id, r.shift_name, r.assignment_overridden, r.is_time_off_cover
        FROM eligible r
        WHERE r.is_active OR r.rn <= GREATEST(0, r.candidate_count - r.active_count)
        ON CONFLICT (company_id, department_id, date, report_id, slot_key) DO UPDATE SET
            name = EXCLUDED.name, description = EXCLUDED.description, source = EXCLUDED.source, day_time = EXCLUDED.day_time,
            metric = EXCLUDED.metric, metric_range_from = EXCLUDED.metric_range_from,
            metric_range_to = EXCLUDED.metric_range_to, target_from = EXCLUDED.target_from, target_to = EXCLUDED.target_to,
            planned_holder_id = EXCLUDED.planned_holder_id,
            check_before = EXCLUDED.check_before, slot_position = EXCLUDED.slot_position,
            shift_id = EXCLUDED.shift_id, shift_name = EXCLUDED.shift_name, cancelled_at = NULL,
            holder_id = CASE WHEN saved_report.assignment_overridden THEN saved_report.holder_id ELSE EXCLUDED.holder_id END,
            is_time_off_cover = CASE WHEN saved_report.assignment_overridden THEN false ELSE EXCLUDED.is_time_off_cover END
        WHERE saved_report.checked IS NOT TRUE AND saved_report.transfer_at IS NULL
    `, values);
    await client.query(`
        UPDATE saved_brief b SET updated_at = clock_timestamp(),
            reports_reviewed = (SELECT count(*) FROM saved_report r WHERE r.saved_brief_id = b.id AND r.cancelled_at IS NULL AND r.checked),
            reports_all_count = (SELECT count(*) FROM saved_report r WHERE r.saved_brief_id = b.id AND r.cancelled_at IS NULL)
        FROM company c WHERE c.id = b.company_id AND b.company_id = $1 AND b.is_department_journal AND NOT b.freezed
            AND b.date = ${SQL_COMPANY_DATE} AND ($2::integer IS NULL OR b.id = $2)
            AND ($3::integer IS NULL OR EXISTS (SELECT 1 FROM saved_report r WHERE r.saved_brief_id = b.id AND r.report_id = $3))
    `, [company_id, brief_id, report_id]);
}
