import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import sql from "@/lib/db";

export async function GET(request: Request) {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (user.id !== user.main_admin_id && user.role.toLowerCase() !== "manager" && !user.permissions.see_production_dashboard) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const params = new URL(request.url).searchParams;
    const year = Number(params.get("year"));
    const half = Number(params.get("half"));
    const employee = params.has("employee") ? Number(params.get("employee")) : null;
    if (!Number.isInteger(year) || year < 1 || year > 9999 || ![1, 2].includes(half)
        || (employee !== null && (!params.get("employee") || !Number.isInteger(employee) || employee < -2147483648 || employee > 2147483647))) {
        return NextResponse.json({ error: "Invalid period or employee" }, { status: 400 });
    }
    const from = `${String(year).padStart(4, "0")}-${half === 1 ? "01-01" : "07-01"}`;
    const through = `${String(year).padStart(4, "0")}-${half === 1 ? "06-30" : "12-31"}`;
    try {
        if (employee !== null) {
            const rows = await sql`
                SELECT p.id, p.date::text, p.department, p.ppoh, p.target_ppoh, p.efficiency, p.notes, p.below_excused
                FROM ppoh_master p
                WHERE p.company_id = ${user.company_id} AND p.date BETWEEN ${from}::date AND ${through}::date
                    AND p.target_ppoh > 0 AND p.efficiency < 90
                    AND p.external_id = ${employee}
                ORDER BY p.date DESC, p.department, p.id
            `;
            return NextResponse.json({ rows }, { headers: { "Cache-Control": "private, no-store" } });
        }
        const rows = await sql`
            WITH operations AS (
                SELECT p.external_id, COALESCE(e.name, MAX(p.employee_name)) AS employee_name, p.department,
                    COUNT(DISTINCT p.date)::integer AS cases,
                    COUNT(DISTINCT p.date) FILTER (WHERE p.below_excused IS TRUE)::integer AS excused,
                    COUNT(DISTINCT p.date) FILTER (WHERE p.below_excused IS FALSE)::integer AS unexcused
                FROM ppoh_master p
                LEFT JOIN smrt_employee e ON e.company_id = p.company_id AND e.external_id = p.external_id
                WHERE p.company_id = ${user.company_id} AND p.date BETWEEN ${from}::date AND ${through}::date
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
        const years = await sql`
            SELECT DISTINCT EXTRACT(YEAR FROM date)::integer AS year FROM ppoh_master
            WHERE company_id = ${user.company_id} AND date IS NOT NULL ORDER BY year DESC
        `;
        return NextResponse.json(
            { rows, years: years.map((row: { year: number }) => row.year) },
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
    if (user.id !== user.main_admin_id && user.role.toLowerCase() !== "manager" && !user.permissions.see_production_dashboard) {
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
