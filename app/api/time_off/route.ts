import { NextResponse, after } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import sql, { pool } from "@/lib/db";
import { companyDate } from "@/lib/date";
import { syncTimeOffAssignments, timeOffOccurrences } from "@/lib/briefs";
import { escapeHtml, getAppBaseUrl, sendEmail } from "@/lib/mailer";
import { schedulePush, type PushNotice } from "@/lib/push";
import { TimeOffPeriod, TimeOffReport, User } from "@/lib/types";

function managesTimeOff(user: User) {
    return user.id === user.main_admin_id || user.role.toLowerCase() === 'manager';
}

function validDate(value: unknown): value is string {
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
        && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

function assignmentKey(report: TimeOffReport) {
    return JSON.stringify([report.date, report.report_id, report.slot_key, report.department_id]);
}

function formatBriefDateParam(date: string) {
    const [year, month, day] = date.split('-');
    return `${day}-${month}-${year}`;
}

function buildCoverEmailHtml(params: {
    recipientName: string;
    message: string;
    departments: string;
    dates: string;
    actorName: string;
    link: string;
}) {
    const safeName = escapeHtml(params.recipientName);
    const safeMessage = escapeHtml(params.message);
    const safeDepartments = escapeHtml(params.departments);
    const safeDates = escapeHtml(params.dates);
    const safeActor = escapeHtml(params.actorName);
    const safeLink = escapeHtml(params.link);
    return `<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:#f3f5f9;font-family:Arial,Helvetica,sans-serif;color:#1e293b;">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px;">
    <tr><td align="center">
      <table width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
        <tr><td style="padding:20px 24px;border-bottom:1px solid #e2e8f0;">
          <strong style="font-size:16px;color:#101828;">Daily Brief · Time Off Cover</strong>
        </td></tr>
        <tr><td style="padding:24px;font-size:14px;line-height:1.5;color:#334155;">
          <p style="margin:0 0 12px;">Hi ${safeName},</p>
          <p style="margin:0 0 16px;">${safeMessage}</p>
          ${safeDepartments ? `<p style="margin:0 0 6px;"><strong>Department:</strong> ${safeDepartments}</p>` : ''}
          ${safeDates ? `<p style="margin:0 0 6px;"><strong>Dates:</strong> ${safeDates}</p>` : ''}
          <p style="margin:0 0 20px;"><strong>Updated by:</strong> ${safeActor}</p>
          <a href="${safeLink}" style="display:inline-block;padding:10px 18px;background:#4361ee;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;">Open Daily Brief</a>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

export async function GET(request: Request) {
    try {
        const user = await getCurrentUser();
        if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        const manager = managesTimeOff(user);
        const today = companyDate(user.timezone);
        const params = new URL(request.url).searchParams;
        const employee_id = params.get('employee_id') || user.id;
        if (!manager && employee_id !== user.id) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
        const start = params.get('start_date') || today;
        const end = params.get('end_date') || today;
        if (!validDate(start) || !validDate(end)) return NextResponse.json({ error: 'time_off_dates' }, { status: 400 });
        const effectiveStart = start < today ? today : start;
        const employees = await sql('SELECT id, name FROM website_user WHERE company_id = $1 AND archived IS NOT TRUE ORDER BY name', [user.company_id]);
        const periods = await sql(`
            SELECT tp.id, tp.employee_id, u.name AS employee_name, tp.start_date::text, tp.end_date::text,
                COALESCE((SELECT json_agg(json_build_object('report_id', tr.report_id, 'name', r.name,
                    'date', tr.coverage_date::text, 'slot_key', tr.slot_key, 'department_id', tr.department_id,
                    'replacement_user_id', tr.replacement_user_id, 'replacement_name', replacement.name)
                    ORDER BY tr.coverage_date, r.name, tr.slot_key, tr.department_id)
                    FROM time_off_report tr JOIN report r ON r.id = tr.report_id
                    LEFT JOIN website_user replacement ON replacement.id = tr.replacement_user_id
                    WHERE tr.period_id = tp.id), '[]'::json) AS reports
            FROM time_off_period tp JOIN website_user u ON u.id = tp.employee_id
            WHERE tp.company_id = $1 AND tp.end_date >= $2::date AND ($3 OR tp.employee_id = $4)
            ORDER BY tp.start_date, u.name, tp.id
        `, [user.company_id, today, manager, user.id]);
        const reports = await sql(`
            SELECT o.* FROM (${timeOffOccurrences}) o ORDER BY o.date, o.department_name, o.name, o.slot_key
        `, [user.company_id, employee_id, effectiveStart, end]);
        const unavailable = await sql(`
            SELECT DISTINCT tp.employee_id, day.date::date::text AS date
            FROM time_off_period tp
            CROSS JOIN LATERAL generate_series(GREATEST(tp.start_date, $2::date)::timestamp,
                LEAST(tp.end_date, $3::date)::timestamp, interval '1 day') day(date)
            WHERE tp.company_id = $1 AND tp.start_date <= $3::date AND tp.end_date >= $2::date
        `, [user.company_id, effectiveStart, end]);
        return NextResponse.json({ can_manage: manager, today, employees, periods, reports, unavailable });
    } catch (error) {
        console.error(error);
        return NextResponse.json({ error: 'Database error' }, { status: 500 });
    }
}

export async function POST(request: Request) {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const body = await request.json();
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query('SELECT id FROM company WHERE id = $1 FOR UPDATE', [user.company_id]);
        const today = companyDate(user.timezone);
        const manager = managesTimeOff(user);
        const previous: TimeOffPeriod | undefined = body.id ? (await client.query(`
            SELECT id, employee_id, start_date::text, end_date::text FROM time_off_period
            WHERE id = $1 AND company_id = $2 FOR UPDATE
        `, [body.id, user.company_id])).rows[0] : undefined;
        if (body.id && !previous) throw Object.assign(new Error('Not found'), { status: 404 });
        const employee_id = previous?.employee_id ?? body.employee_id;
        if (!manager && employee_id !== user.id) throw Object.assign(new Error('Forbidden'), { status: 403 });
        if (previous && previous.end_date < today) throw Object.assign(new Error('time_off_past'), { status: 409 });
        const employee = (await client.query('SELECT id, name FROM website_user WHERE id = $1 AND company_id = $2',
            [employee_id, user.company_id])).rows[0];
        if (!employee) throw Object.assign(new Error('invalid_recipient'), { status: 400 });
        const oldReports: TimeOffReport[] = previous ? (await client.query(`
            SELECT report_id, coverage_date::text AS date, slot_key::text, department_id::text, replacement_user_id
            FROM time_off_report WHERE period_id = $1 AND coverage_date >= $2::date
        `, [previous.id, today])).rows : [];
        const deleting = body.action === 'delete';
        let reports: TimeOffReport[] = [];
        let replacementNames: string[] = [];
        if (deleting) {
            if (!previous) throw Object.assign(new Error('Not found'), { status: 404 });
            await client.query('DELETE FROM time_off_period WHERE id = $1 AND company_id = $2', [previous.id, user.company_id]);
        } else {
            const { start_date, end_date } = body;
            if (!validDate(start_date) || !validDate(end_date) || end_date < start_date || end_date < today
                || (start_date < today && start_date !== previous?.start_date)
                || (previous && previous.start_date < today && start_date !== previous.start_date)) {
                throw Object.assign(new Error('time_off_dates'), { status: 400 });
            }
            const effectiveStart = start_date < today ? today : start_date;
            const overlap = await client.query(`
                SELECT id FROM time_off_period WHERE company_id = $1 AND employee_id = $2
                    AND start_date <= $4::date AND end_date >= $3::date AND ($5::uuid IS NULL OR id <> $5)
            `, [user.company_id, employee_id, effectiveStart, end_date, previous?.id ?? null]);
            if (overlap.rows.length) throw Object.assign(new Error('time_off_overlap'), { status: 409 });
            const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
            if (!Array.isArray(body.reports) || body.reports.some((r: TimeOffReport) => !r || !Number.isInteger(r.report_id)
                || !validDate(r.date) || !uuid.test(r.slot_key) || !uuid.test(r.department_id)
                || (r.replacement_user_id != null && r.replacement_user_id !== '' && !uuid.test(r.replacement_user_id)))
                || new Set(body.reports.map(assignmentKey)).size !== body.reports.length) {
                throw Object.assign(new Error('time_off_reports'), { status: 400 });
            }
            reports = body.reports.map((r: TimeOffReport) => ({ report_id: r.report_id, date: r.date,
                slot_key: r.slot_key, department_id: r.department_id, replacement_user_id: r.replacement_user_id || null }));
            const validReports = await client.query(`
                WITH occurrences AS (${timeOffOccurrences})
                SELECT o.report_id, o.date, o.slot_key, o.department_id, o.locked FROM occurrences o JOIN jsonb_to_recordset($5::jsonb)
                    AS input(report_id integer, date text, slot_key text, department_id text)
                    ON input.report_id = o.report_id AND input.date = o.date
                        AND input.slot_key = o.slot_key AND input.department_id = o.department_id
            `, [user.company_id, employee_id, effectiveStart, end_date, JSON.stringify(reports)]);
            if (validReports.rows.length !== reports.length) throw Object.assign(new Error('time_off_reports'), { status: 400 });
            const protectedKeys = new Set(validReports.rows.filter((r: TimeOffReport) => r.locked).map(assignmentKey));
            reports = reports.map(r => protectedKeys.has(assignmentKey(r)) ? { ...r,
                replacement_user_id: oldReports.find(old => assignmentKey(old) === assignmentKey(r))?.replacement_user_id ?? null } : r);
            const editableReports = reports.filter(r => !protectedKeys.has(assignmentKey(r)));
            const recipients = [...new Set(editableReports.map(r => r.replacement_user_id).filter((id): id is string => !!id))];
            const active = await client.query(`
                SELECT id, name FROM website_user WHERE company_id = $1 AND archived IS NOT TRUE
                    AND id = ANY($2::uuid[]) AND id <> $3
            `, [user.company_id, recipients, employee_id]);
            if (active.rows.length !== recipients.length) throw Object.assign(new Error('invalid_recipient'), { status: 400 });
            replacementNames = active.rows.map((replacement: { name: string }) => replacement.name);
            const unavailable = await client.query(`
                SELECT tp.id FROM time_off_period tp JOIN jsonb_to_recordset($2::jsonb)
                    AS input(date date, replacement_user_id uuid) ON input.replacement_user_id = tp.employee_id
                        AND input.date BETWEEN tp.start_date AND tp.end_date
                WHERE tp.company_id = $1 AND ($3::uuid IS NULL OR tp.id <> $3)
            `, [user.company_id, JSON.stringify(editableReports), previous?.id ?? null]);
            const covering = await client.query(`
                WITH occurrences AS (${timeOffOccurrences})
                SELECT tp.id FROM occurrences o
                JOIN time_off_report tr ON tr.report_id = o.report_id AND tr.slot_key::text = o.slot_key
                    AND tr.department_id::text = o.department_id AND tr.coverage_date = o.date::date
                JOIN time_off_period tp ON tp.id = tr.period_id AND tp.company_id = $1
                    AND tp.employee_id::text = o.employee_id AND o.date::date BETWEEN tp.start_date AND tp.end_date
                WHERE tr.replacement_user_id = $5
            `, [user.company_id, null, effectiveStart, end_date, employee_id]);
            if (unavailable.rows.length || covering.rows.length) throw Object.assign(new Error('time_off_unavailable'), { status: 409 });
            const period = await client.query(`
                INSERT INTO time_off_period (id, company_id, employee_id, start_date, end_date, created_by)
                VALUES (COALESCE($1::uuid, gen_random_uuid()), $2, $3, $4::date, $5::date, $6)
                ON CONFLICT (id) DO UPDATE SET start_date = EXCLUDED.start_date, end_date = EXCLUDED.end_date
                RETURNING id
            `, [previous?.id ?? null, user.company_id, employee_id, start_date, end_date, user.id]);
            const period_id = period.rows[0].id;
            await client.query('DELETE FROM time_off_report WHERE period_id = $1 AND coverage_date >= $2::date', [period_id, today]);
            await client.query(`
                INSERT INTO time_off_report (period_id, report_id, replacement_user_id, coverage_date, slot_key, department_id)
                SELECT $1, input.report_id, input.replacement_user_id, input.date, input.slot_key, input.department_id
                FROM jsonb_to_recordset($2::jsonb) AS input(report_id integer, replacement_user_id uuid, date date, slot_key uuid, department_id uuid)
            `, [period_id, JSON.stringify(reports)]);
        }
        const affectedReports = [...new Set([...oldReports, ...reports].map(r => r.report_id))];
        for (const report_id of affectedReports) await syncTimeOffAssignments(client, user.company_id, report_id);
        const recipients = [...new Set([...oldReports, ...reports].map(r => r.replacement_user_id).filter((id): id is string => !!id))];
        const pushNotices: PushNotice[] = [];
        const emailNotices: { to: string; subject: string; html: string }[] = [];
        if (recipients.length) {
            const deptIds = [...new Set([...oldReports, ...reports].map(r => r.department_id).filter(Boolean))];
            const [recipientRows, deptRows] = await Promise.all([
                client.query('SELECT id, name, email FROM website_user WHERE company_id = $1 AND id = ANY($2::uuid[])', [user.company_id, recipients]),
                deptIds.length
                    ? client.query('SELECT id, name FROM department WHERE company_id = $1 AND id = ANY($2::uuid[])', [user.company_id, deptIds])
                    : Promise.resolve({ rows: [] as { id: string; name: string }[] }),
            ]);
            const recipientMap = new Map<string, { id: string; name: string; email: string | null }>(
                recipientRows.rows.map((r: { id: string; name: string; email: string | null }) => [r.id, r])
            );
            const deptMap = new Map<string, string>(
                deptRows.rows.map((d: { id: string; name: string }) => [d.id, d.name])
            );
            const baseUrl = getAppBaseUrl();
            for (const recipient of recipients) {
                const oldEntries = oldReports.filter(r => r.replacement_user_id === recipient).map(assignmentKey).sort();
                const newReports = reports.filter(r => r.replacement_user_id === recipient);
                const newEntries = newReports.map(assignmentKey).sort();
                if (JSON.stringify(oldEntries) === JSON.stringify(newEntries)) continue;
                const cancelled = !newEntries.length;
                const affectedDepts = [...new Set(
                    (cancelled ? oldReports.filter(r => r.replacement_user_id === recipient) : newReports)
                        .map(r => r.department_id)
                        .filter(Boolean)
                )];
                const deptNames = affectedDepts.map(id => deptMap.get(id)).filter((n): n is string => !!n).join(', ');
                const sortedDates = [...new Set(newReports.map(r => r.date))].sort();
                const dates = sortedDates.join(', ');
                const deptSuffix = deptNames ? ` (${deptNames})` : '';
                const text = cancelled
                    ? `Time Off Cover cancelled: you no longer cover ${employee.name}${deptSuffix} (${previous?.start_date} – ${previous?.end_date}).`
                    : `Time Off Cover${oldEntries.length ? ' updated' : ''}: you cover ${employee.name}${deptSuffix}, ${newEntries.length} scheduled reports on ${dates}.`;
                const actionLabel = previous ? 'Updated' : 'Scheduled';
                await client.query(`
                    INSERT INTO chat (from_user, to_user, text, read, timestamp, company_id)
                    VALUES ($1, $2, $3, false, clock_timestamp(), $4)
                `, [recipient === user.id ? employee_id : user.id, recipient, `${text} ${actionLabel} by ${user.name}.`, user.company_id]);
                const firstDate = sortedDates[0] || today;
                const briefPath = !cancelled && affectedDepts.length === 1
                    ? `/daily-brief?date=${formatBriefDateParam(firstDate)}&department_id=${encodeURIComponent(affectedDepts[0])}`
                    : '/daily-brief';
                pushNotices.push({
                    userId: recipient,
                    kind: cancelled ? 'time_off_cover_cancelled' : 'time_off_cover',
                    url: briefPath,
                });
                const recipientInfo = recipientMap.get(recipient);
                if (recipientInfo?.email?.trim()) {
                    emailNotices.push({
                        to: recipientInfo.email,
                        subject: cancelled
                            ? `Daily Brief | Time Off Cover cancelled for ${employee.name}`
                            : `Daily Brief | Time Off Cover${oldEntries.length ? ' updated' : ''}: covering ${employee.name}`,
                        html: buildCoverEmailHtml({
                            recipientName: recipientInfo.name,
                            message: text,
                            departments: deptNames,
                            dates: cancelled ? `${previous?.start_date ?? ''} – ${previous?.end_date ?? ''}` : dates,
                            actorName: user.name,
                            link: `${baseUrl}${briefPath}`,
                        }),
                    });
                }
            }
        }
        if (!previous && user.id !== employee_id) {
            const count = reports.filter(r => r.replacement_user_id).length;
            await client.query(`
                INSERT INTO chat (from_user, to_user, text, read, timestamp, company_id)
                VALUES ($1, $2, $3, false, clock_timestamp(), $4)
            `, [user.id, employee_id, `Time Off Cover scheduled for you from ${body.start_date} to ${body.end_date}: ${count} scheduled reports covered.${replacementNames.length ? ` Cover: ${replacementNames.join(', ')}.` : ''}`, user.company_id]);
        }
        await client.query('COMMIT');
        schedulePush(user.company_id, pushNotices);
        if (emailNotices.length) {
            after(async () => {
                const results = await Promise.allSettled(emailNotices.map(notice => sendEmail(notice)));
                for (const result of results) {
                    if (result.status === 'rejected') {
                        console.error('Time Off Cover email delivery failed', result.reason);
                    }
                }
            });
        }
        return NextResponse.json({ ok: true });
    } catch (error) {
        await client.query('ROLLBACK');
        console.error(error);
        const failure = error as Error & { status?: number };
        return NextResponse.json({ error: failure.status ? failure.message : 'Database error' }, { status: failure.status ?? 500 });
    } finally {
        client.release();
    }
}
