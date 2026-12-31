import { canViewProduction } from "@/lib/productionAccess";
import {
    addDays,
    addMonths,
    format,
    isLastDayOfMonth,
    parseISO,
    startOfMonth,
    subDays,
    subMonths,
} from "date-fns";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import sql from "@/lib/db";

function isValidIsoDate(value: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = parseISO(value);
    if (Number.isNaN(parsed.getTime())) return false;
    const year = Number(value.slice(0, 4));
    return year >= 1900 && format(parsed, "yyyy-MM-dd") === value;
}

function resolveSixMonthEnd(startIso: string, maxIso: string) {
    const endIso = format(subDays(addMonths(parseISO(startIso), 6), 1), "yyyy-MM-dd");
    return endIso > maxIso ? maxIso : endIso;
}

function resolveSixMonthStart(endIso: string) {
    const endDate = parseISO(endIso);
    const startDate = isLastDayOfMonth(endDate)
        ? startOfMonth(subMonths(endDate, 5))
        : addDays(subMonths(endDate, 6), 1);
    return format(startDate, "yyyy-MM-dd");
}

export async function GET(request: Request) {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!canViewProduction(user)) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const params = new URL(request.url).searchParams;
    const employee = params.has("employee") ? Number(params.get("employee")) : null;
    if (employee !== null && (!params.get("employee") || !Number.isInteger(employee) || employee < -2147483648 || employee > 2147483647)) {
        return NextResponse.json({ error: "Invalid period or employee" }, { status: 400 });
    }
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: user.timezone }).format(new Date());
    const hasFrom = params.has("from");
    const hasTo = params.has("to");
    const hasMonths = params.has("months");
    let from = "";
    let through = "";
    if (hasFrom && !hasTo && !hasMonths) {
        const rawFrom = params.get("from") || "";
        if (!isValidIsoDate(rawFrom) || rawFrom > today) {
            return NextResponse.json({ error: "Invalid period or employee" }, { status: 400 });
        }
        from = rawFrom;
        through = resolveSixMonthEnd(rawFrom, today);
    } else if (hasTo && !hasFrom && !hasMonths) {
        const rawTo = params.get("to") || "";
        if (!isValidIsoDate(rawTo) || rawTo > today) {
            return NextResponse.json({ error: "Invalid period or employee" }, { status: 400 });
        }
        through = rawTo;
        from = resolveSixMonthStart(rawTo);
    } else if (hasMonths && !hasFrom && !hasTo) {
        const months = Number(params.get("months"));
        if (![3, 6, 12].includes(months)) {
            return NextResponse.json({ error: "Invalid period or employee" }, { status: 400 });
        }
        through = today;
        from = format(addDays(subMonths(parseISO(today), months), 1), "yyyy-MM-dd");
    } else {
        return NextResponse.json({ error: "Invalid period or employee" }, { status: 400 });
    }
    try {
        if (employee !== null) {
            const rows = await sql`
                SELECT p.id, p.date::text, p.department, p.ppoh, p.target_ppoh, p.efficiency, p.notes, p.below_excused
                FROM ppoh_master p
                WHERE p.company_id = ${user.company_id} AND p.date >= ${from}::date AND p.date <= ${through}::date
                    AND p.target_ppoh > 0 AND p.efficiency < 90
                    AND p.external_id = ${employee}
                ORDER BY p.date DESC, p.department, p.id
            `;
            return NextResponse.json({ rows, from, through }, { headers: { "Cache-Control": "private, no-store" } });
        }
        const rows = await sql`
            WITH operations AS (
                SELECT p.external_id, COALESCE(e.name, MAX(p.employee_name)) AS employee_name, p.department,
                    COUNT(DISTINCT p.date)::integer AS cases,
                    COUNT(DISTINCT p.date) FILTER (WHERE p.below_excused IS TRUE)::integer AS excused,
                    COUNT(DISTINCT p.date) FILTER (WHERE p.below_excused IS FALSE)::integer AS unexcused
                FROM ppoh_master p
                LEFT JOIN smrt_employee e ON e.company_id = p.company_id AND e.external_id = p.external_id
                WHERE p.company_id = ${user.company_id} AND p.date >= ${from}::date AND p.date <= ${through}::date
                    AND p.target_ppoh > 0 AND p.efficiency < 90
                GROUP BY p.external_id, e.name, p.department
            )
            SELECT external_id, MAX(employee_name) AS employee_name,
                SUM(cases)::integer AS cases, SUM(excused)::integer AS excused, SUM(unexcused)::integer AS unexcused,
                json_agg(json_build_object('department', department, 'cases', cases, 'excused', excused, 'unexcused', unexcused)
                    ORDER BY department) AS operations
            FROM operations GROUP BY external_id
            ORDER BY cases DESC, employee_name, external_id
        `;
        return NextResponse.json(
            { rows, from, through },
            { headers: { "Cache-Control": "private, no-store" } }
        );
    } catch (error) {
        console.error(error);
        return NextResponse.json({ error: "Could not load report" }, { status: 500 });
    }
}

export async function PATCH(request: Request) {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!canViewProduction(user)) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const body = await request.json();
    if (!body || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(body.id || "")
        || (body.below_excused !== null && typeof body.below_excused !== "boolean") || typeof body.notes !== "string") {
        return NextResponse.json({ error: "Invalid review" }, { status: 400 });
    }
    try {
        const rows = await sql`
            UPDATE ppoh_master SET below_excused = ${body.below_excused}, notes = ${body.notes}
            WHERE id = ${body.id}::uuid AND company_id = ${user.company_id} AND target_ppoh > 0 AND efficiency < 90
            RETURNING id
        `;
        if (!rows.length) return NextResponse.json({ error: "Record no longer in report" }, { status: 404 });
        return NextResponse.json({ ok: true });
    } catch (error) {
        console.error(error);
        return NextResponse.json({ error: "Could not save review" }, { status: 500 });
    }
}
