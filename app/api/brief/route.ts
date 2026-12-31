import { NextResponse } from "next/server";
import sql, { pool } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { companyDate } from "@/lib/date";
import { ensureDepartmentBrief, ensureTimeOffBriefs, getBriefs, managesBriefs } from "@/lib/briefs";
import { reconcileInvenassetBriefs, syncInvenassetMaintenanceTasks } from "@/lib/invenasset";
import { ensureNotificationSchema } from "@/lib/notifications";

export async function GET(request: Request) {
    try {
        const user = await getCurrentUser();
        if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        await ensureNotificationSchema();
        const { searchParams } = new URL(request.url);
        const synchronize = searchParams.get("sync") !== "false";
        const department_id = searchParams.get("department_id");
        const date = searchParams.get("date");
        if (!searchParams.get("id") && (!date || date === companyDate(user.timezone))) {
            await ensureTimeOffBriefs(user);
        }
        if (!searchParams.get("id") && department_id) {
            if (date !== companyDate(user.timezone)) return NextResponse.json({ error: "invalid_start" }, { status: 409 });
            if (synchronize) await syncInvenassetMaintenanceTasks(user.company_id, date, user.timezone);
            const existing = (await getBriefs(user, {department: department_id, from: date, to: date}))
                .filter((b: any) => b.is_department_journal);
            if (existing.length) {
                if (synchronize && await reconcileInvenassetBriefs(user.company_id, existing)) {
                    const refreshed = (await getBriefs(user, {department: department_id, from: date, to: date}))
                        .filter((b: any) => b.is_department_journal);
                    return NextResponse.json(refreshed);
                }
                return NextResponse.json(existing);
            }
            const department = await sql(`
                SELECT d.id, d.name, c.name AS company_name, c.timezone AS company_timezone
                FROM department d JOIN company c ON c.id = d.company_id
                WHERE d.company_id = $1 AND d.id = $2 AND d.is_main
                    AND ($3 OR d.id = $4)
            `, [user.company_id, department_id,
                managesBriefs(user) || user.permissions.see_all_briefs === true || user.permissions.see_dashboard === true,
                user.department_id]);
            if (!department.length) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
            const client = await pool.connect();
            let id: number | null;
            try {
                await client.query("BEGIN");
                id = await ensureDepartmentBrief(client, user.company_id, department_id, date);
                await client.query("COMMIT");
            } catch (error) {
                await client.query("ROLLBACK");
                throw error;
            } finally {
                client.release();
            }
            return NextResponse.json(id ? await getBriefs(user, {id}) : []);
        }
        let rows = await getBriefs(user, { id: searchParams.get("id") });
        const today = companyDate(user.timezone);
        if (synchronize) {
            const shouldSyncMaintenance = rows.some((b: any) => b.is_department_journal && !b.freezed && b.date === today);
            const [maintenanceUpdated, reconciled] = await Promise.all([
                shouldSyncMaintenance ? syncInvenassetMaintenanceTasks(user.company_id, today, user.timezone) : Promise.resolve(false),
                reconcileInvenassetBriefs(user.company_id, rows),
            ]);
            if (maintenanceUpdated || reconciled) {
                rows = await getBriefs(user, { id: searchParams.get("id") });
            }
        }
        return NextResponse.json(rows);
    } catch (error) {
        console.error(error);
        return NextResponse.json({ error: "Database error" }, { status: 500 });
    }
}

export async function POST(request: Request) {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const body = await request.json();
    const { date } = body;
    const rawEntries = Array.isArray(body?.entries) && body.entries.length > 0
        ? body.entries
        : [{ department_id: body?.department_id, shift_id: body?.shift_id, manual: body?.manual }];
    const entries: { department_id: string; shift_id: number; manual: boolean }[] = [];
    const seenDepartments = new Set<string>();
    for (const item of rawEntries) {
        const departmentId = typeof item?.department_id === "string" ? item.department_id : "";
        const shiftId = Number(item?.shift_id);
        if (!departmentId || !Number.isSafeInteger(shiftId) || shiftId <= 0 || seenDepartments.has(departmentId)) {
            return NextResponse.json({ error: "invalid_start" }, { status: 409 });
        }
        seenDepartments.add(departmentId);
        entries.push({ department_id: departmentId, shift_id: shiftId, manual: item?.manual === true });
    }
    if (!entries.length || date !== companyDate(user.timezone)) {
        return NextResponse.json({ error: "invalid_start" }, { status: 409 });
    }
    const client = await pool.connect();
    try {
        await ensureNotificationSchema();
        await client.query("BEGIN");
        await client.query("SELECT id FROM company WHERE id = $1 FOR UPDATE", [user.company_id]);
        if (date !== companyDate(user.timezone)) throw Object.assign(new Error("invalid_start"), { status: 409 });
        const ids: number[] = [];
        for (const entry of entries) {
            const { department_id, shift_id, manual } = entry;
            const department = await client.query(
                "SELECT id FROM department WHERE id = $1 AND company_id = $2 AND is_main = true",
                [department_id, user.company_id]
            );
            const shift = await client.query(
                "SELECT id, name FROM shift WHERE id = $1 AND company_id = $2 AND archived IS NOT TRUE AND (department_id IS NULL OR department_id = $3)",
                [shift_id, user.company_id, department_id]
            );
            if (!department.rows.length || !shift.rows.length) throw Object.assign(new Error("invalid_start"), { status: 400 });
            const existing = await client.query(
                "SELECT id, freezed FROM saved_brief WHERE company_id = $1 AND department_id = $2 AND date = $3 AND is_department_journal FOR UPDATE",
                [user.company_id, department_id, date]
            );
            if (!managesBriefs(user) && (!user.permissions.update_brief || (user.department_id !== department_id
                && (!existing.rows.length || !(await client.query(`
                    SELECT id FROM saved_report WHERE saved_brief_id = $1 AND company_id = $2
                        AND holder_id = $3 AND cancelled_at IS NULL LIMIT 1
                `, [existing.rows[0].id, user.company_id, user.id])).rows.length)))) {
                throw Object.assign(new Error("Forbidden"), { status: 403 });
            }
            if (!existing.rows.length) {
                const id = await ensureDepartmentBrief(client, user.company_id, department_id, date, manual);
                if (!id) throw Object.assign(new Error("Not found"), { status: 404 });
                existing.rows.push({ id, freezed: false });
            }
            if (existing.rows[0].freezed) throw Object.assign(new Error("brief_read_only"), { status: 409 });
            const dutiesCount = await client.query("SELECT count(*) FROM brief_duty WHERE saved_brief_id = $1", [existing.rows[0].id]);
            if (Number(dutiesCount.rows[0].count) === 0) {
                await client.query(`
                    UPDATE saved_brief SET lead_id = $1, original_lead_id = $1,
                        lead_name = $2, letter = $3, shift_id = $4, shift = $5,
                        started_at = clock_timestamp(), driving = false
                    WHERE id = $6
                `, [user.id, user.name, user.lead_letter || '', shift.rows[0].id, shift.rows[0].name, existing.rows[0].id]);
            }
            await client.query(`
                INSERT INTO brief_duty (saved_brief_id, user_id, name, shift_id, shift)
                VALUES ($1, $2, $3, $4, $5) ON CONFLICT (saved_brief_id, user_id) DO UPDATE SET
                    name = EXCLUDED.name, shift_id = EXCLUDED.shift_id, shift = EXCLUDED.shift,
                    started_at = clock_timestamp(), ended_at = NULL, driving = false
                WHERE brief_duty.ended_at IS NOT NULL
            `, [existing.rows[0].id, user.id, user.name, shift.rows[0].id, shift.rows[0].name]);
            ids.push(existing.rows[0].id);
        }
        await client.query("COMMIT");
        return NextResponse.json({ ok: true, id: ids[0], ids });
    } catch (error: unknown) {
        await client.query("ROLLBACK");
        console.error(error);
        const err = error as { status?: number; message?: string };
        return NextResponse.json({ error: err.status ? err.message : "Database error" }, { status: err.status ?? 500 });
    } finally {
        client.release();
    }
}
