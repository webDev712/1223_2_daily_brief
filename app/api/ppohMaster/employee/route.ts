import { NextResponse } from "next/server";
import { format } from "date-fns";
import { getCurrentUser } from "@/lib/auth";
import sql, { pool } from "@/lib/db";
import { extractGraphqlFromJwt, fetchEmployeePerformance, fetchPressGoal } from "@/lib/smrtSync.mjs";

export const runtime = "nodejs";

export async function GET(request: Request) {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const params = new URL(request.url).searchParams;
    const id = params.get("id") || "";
    const wholeDay = params.get("view") === "day";
    if (wholeDay && user.id !== user.main_admin_id && user.role.toLowerCase() !== "manager" && !user.permissions.see_production_dashboard) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) {
        return NextResponse.json({ error: "Invalid record" }, { status: 400 });
    }

    try {
        const rows = await sql`
            SELECT p.external_id, p.date, p.department, p.target_ppoh, p.notes, e.ppoh_targets,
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
        const date = format(row.date, "yyyy-MM-dd");
        if (wholeDay) {
            const [performance, saved] = await Promise.all([
                fetchEmployeePerformance(smrtUrl, apiKey, date, String(row.external_id)),
                sql`
                    SELECT id, department, pieces, hours, ppoh, target_ppoh, efficiency
                    FROM ppoh_master WHERE company_id = ${user.company_id} AND external_id = ${row.external_id}
                        AND date = ${date}::date ORDER BY department, id
                `,
            ]);
            return NextResponse.json(
                { ...performance, employee_name: row.employee_name, date, saved },
                { headers: { "Cache-Control": "private, no-store" } }
            );
        }
        if (!["Assemble", "Bag", "Detail", "Press", "Spotting", "Pickup/Delivered", "Clean", "Finishing", "Steam Tunnel / PFF Sankosha"].includes(row.department)) {
            return NextResponse.json({ error: "Detailed activity unavailable" }, { status: 422 });
        }

        const operation = ["Finishing", "Steam Tunnel / PFF Sankosha"].includes(row.department) ? "Press" : row.department;
        const [performance, smrtTarget, history] = await Promise.all([
            fetchEmployeePerformance(smrtUrl, apiKey, date, String(row.external_id), row.department),
            operation === "Press" ? fetchPressGoal(smrtUrl, apiKey, String(row.external_id)) : Promise.resolve(0),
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
            manual_target_ppoh: Number(row.ppoh_targets?.[operation]) || null,
            smrt_target_ppoh: smrtTarget,
            can_edit_target: user.id === user.main_admin_id || user.permissions.edit_app_settings === true,
            notes: row.notes || "",
            performance,
            history: history.map((day: { date: Date; pieces: number; hours: number }) => ({
                date: format(day.date, "yyyy-MM-dd"),
                ppoh: Number(day.hours) > 0 ? Number((Number(day.pieces) / Number(day.hours)).toFixed(2)) : 0,
            })),
        }, { headers: { "Cache-Control": "private, no-store" } });
    } catch {
        return NextResponse.json({ error: "Could not load performance" }, { status: 502 });
    }
}

export async function PATCH(request: Request) {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (user.id !== user.main_admin_id && !user.permissions.edit_app_settings) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const body = await request.json();
    const target = body.target_ppoh === null || body.target_ppoh === "" ? 0 : body.target_ppoh;
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(body.id || "")
        || typeof target !== "number" || !Number.isFinite(target) || target < 0) {
        return NextResponse.json({ error: "Invalid target" }, { status: 400 });
    }

    const client = await pool.connect();
    try {
        const rows = await client.query(`
            SELECT p.external_id, p.department, COALESCE(e.name, p.employee_name) AS employee_name,
                c.smrt_api_key, c.timezone
            FROM ppoh_master p
            JOIN company c ON c.id = p.company_id
            LEFT JOIN smrt_employee e ON e.company_id = p.company_id AND e.external_id = p.external_id
            WHERE p.id = $1::uuid AND p.company_id = $2::uuid
        `, [body.id, user.company_id]);
        if (!rows.rows.length) return NextResponse.json({ error: "Not found" }, { status: 404 });
        const row = rows.rows[0];
        const operation = ["Finishing", "Steam Tunnel / PFF Sankosha"].includes(row.department) ? "Press" : row.department;
        const apiKey = row.smrt_api_key?.trim();
        const smrtUrl = extractGraphqlFromJwt(apiKey);
        const smrtTarget = smrtUrl && operation === "Press" ? await fetchPressGoal(smrtUrl, apiKey, String(row.external_id)) : 0;

        await client.query("BEGIN");
        await client.query("SELECT pg_advisory_xact_lock($1::int, hashtext($2::text))", [846001, user.company_id]);
        let effectiveTarget = target || smrtTarget;
        if (!effectiveTarget) {
            const historical = await client.query(`
                SELECT target_ppoh FROM ppoh_master
                WHERE company_id = $1::uuid AND external_id = $2 AND target_ppoh > 0
                    AND CASE WHEN department IN ('Press', 'Finishing', 'Steam Tunnel / PFF Sankosha') THEN 'Press' ELSE department END = $3
                ORDER BY date DESC LIMIT 1
            `, [user.company_id, row.external_id, operation]);
            effectiveTarget = Number(historical.rows[0]?.target_ppoh) || 0;
        }
        await client.query(`
            INSERT INTO smrt_employee (company_id, external_id, name, ppoh_targets)
            VALUES ($1::uuid, $2, $3, CASE WHEN $5::double precision > 0 THEN jsonb_build_object($4::text, $5::double precision) ELSE '{}'::jsonb END)
            ON CONFLICT (company_id, external_id) DO UPDATE SET ppoh_targets =
                CASE WHEN $5::double precision > 0 THEN smrt_employee.ppoh_targets || EXCLUDED.ppoh_targets ELSE smrt_employee.ppoh_targets - $4::text END
        `, [user.company_id, row.external_id, row.employee_name, operation, target]);
        const updated = await client.query(`
            UPDATE ppoh_master SET target_ppoh = $4,
                delta_ppoh = CASE WHEN $4::double precision > 0 THEN ROUND((ppoh - $4)::numeric, 2)::double precision ELSE 0 END,
                efficiency = CASE WHEN $4::double precision > 0 THEN ROUND((ppoh / $4 * 100)::numeric, 2)::double precision ELSE 0 END
            WHERE company_id = $1::uuid AND external_id = $2
                AND CASE WHEN department IN ('Press', 'Finishing', 'Steam Tunnel / PFF Sankosha') THEN 'Press' ELSE department END = $3
                AND ($5::boolean OR date >= (CURRENT_TIMESTAMP AT TIME ZONE $6)::date)
        `, [user.company_id, row.external_id, operation, effectiveTarget, body.recalculate_history === true, row.timezone]);
        const current = await client.query("SELECT target_ppoh FROM ppoh_master WHERE id = $1::uuid AND company_id = $2::uuid", [body.id, user.company_id]);
        await client.query("COMMIT");
        return NextResponse.json({
            manual_target_ppoh: target || null,
            smrt_target_ppoh: smrtTarget,
            target_ppoh: Number(current.rows[0]?.target_ppoh) || 0,
            updated: updated.rowCount,
        });
    } catch {
        await client.query("ROLLBACK").catch(() => {});
        return NextResponse.json({ error: "Could not save target" }, { status: 500 });
    } finally {
        client.release();
    }
}
