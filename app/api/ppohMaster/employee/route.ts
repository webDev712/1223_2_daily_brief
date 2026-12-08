import { NextResponse } from "next/server";
import { format } from "date-fns";
import { getCurrentUser } from "@/lib/auth";
import sql from "@/lib/db";
import { extractGraphqlFromJwt, fetchEmployeePerformance } from "@/lib/smrtSync.mjs";

export const runtime = "nodejs";

export async function GET(request: Request) {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const id = new URL(request.url).searchParams.get('id') || '';
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) {
        return NextResponse.json({ error: "Invalid record" }, { status: 400 });
    }

    try {
        const rows = await sql`
            SELECT p.external_id, p.date, p.department, p.target_ppoh, p.notes,
                COALESCE(e.name, p.employee_name) AS employee_name, c.smrt_api_key
            FROM ppoh_master p
            JOIN company c ON c.id = p.company_id
            LEFT JOIN smrt_employee e ON e.company_id = p.company_id AND e.external_id = p.external_id
            WHERE p.id = ${id}::uuid AND p.company_id = ${user.company_id}
        `;
        if (!rows.length) return NextResponse.json({ error: "Not found" }, { status: 404 });
        const row = rows[0];
        const apiKey = row.smrt_api_key?.trim();
        const smrtUrl = extractGraphqlFromJwt(apiKey);
        if (!smrtUrl) return NextResponse.json({ error: "Integration not configured" }, { status: 503 });
        if (!["Assemble", "Bag", "Detail", "Press", "Spotting", "Pickup/Delivered", "Clean", "Finishing", "Steam Tunnel / PFF Sankosha"].includes(row.department)) {
            return NextResponse.json({ error: "Detailed activity unavailable" }, { status: 422 });
        }

        const date = format(row.date, 'yyyy-MM-dd');
        const [performance, history] = await Promise.all([
            fetchEmployeePerformance(smrtUrl, apiKey, date, String(row.external_id), row.department),
            sql`
                SELECT date, SUM(pieces)::double precision AS pieces, SUM(hours)::double precision AS hours
                FROM ppoh_master
                WHERE company_id = ${user.company_id} AND external_id = ${row.external_id}
                    AND department = ${row.department}
                    AND date BETWEEN ${date}::date - 6 AND ${date}::date
                GROUP BY date
                ORDER BY date
            `,
        ]);

        return NextResponse.json({
            employee_name: row.employee_name,
            department: row.department,
            target_ppoh: Number(row.target_ppoh) || 0,
            notes: row.notes || '',
            performance,
            history: history.map((day: { date: Date; pieces: number; hours: number }) => ({
                date: format(day.date, 'yyyy-MM-dd'),
                ppoh: Number(day.hours) > 0 ? Number((Number(day.pieces) / Number(day.hours)).toFixed(2)) : 0,
            })),
        }, { headers: { 'Cache-Control': 'private, no-store' } });
    } catch {
        return NextResponse.json({ error: "Could not load performance" }, { status: 502 });
    }
}
