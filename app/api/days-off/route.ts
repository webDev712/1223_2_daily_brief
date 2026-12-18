import { NextResponse } from "next/server";
import sql, { pool } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { syncDepartmentReports } from "@/lib/briefs";
import { User } from "@/lib/types";

async function syncScheduleToday(companyId: string) {
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        await syncDepartmentReports(client, companyId);
        await client.query("COMMIT");
    } catch (error: any) {
        await client.query("ROLLBACK").catch(() => {});
        if (error?.message !== "metric_conflict") throw error;
    } finally {
        client.release();
    }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_REPEATS = new Set(["none", "yearly", "monthly"]);
const VALID_SCOPES = new Set(["company", "departments", "shifts"]);

function canManageDaysOff(user: User) {
    return (
        user.id === user.main_admin_id ||
        user.role?.toLowerCase() === "manager" ||
        user.permissions.manage_configuration === true ||
        user.permissions.edit_app_settings === true ||
        user.permissions.reasign_reports === true ||
        (user.permissions.see_all_briefs === true && user.permissions.update_brief === true)
    );
}

function isValidDate(value: unknown): value is string {
    return (
        typeof value === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(value) &&
        !Number.isNaN(Date.parse(value)) &&
        new Date(value).toISOString().slice(0, 10) === value
    );
}

function serializeDayOff(row: any) {
    return {
        id: row.id,
        date: String(row.date).slice(0, 10),
        name: row.name,
        repeats: row.repeats,
        scope: row.scope,
        departmentIds: Array.isArray(row.department_ids) ? row.department_ids.map(String) : [],
        shiftIds: Array.isArray(row.shift_ids) ? row.shift_ids.map(String) : [],
    };
}

async function parseAndValidateDayOffBody(body: any, companyId: string) {
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    if (!name || !isValidDate(body?.date)) {
        return { error: "Invalid day off name or date" };
    }

    const repeats = typeof body?.repeats === "string" ? body.repeats : "none";
    const scope = typeof body?.scope === "string" ? body.scope : "company";
    if (!VALID_REPEATS.has(repeats) || !VALID_SCOPES.has(scope)) {
        return { error: "Invalid repeats or scope" };
    }

    let departmentIds: string[] = [];
    let shiftIds: number[] = [];

    if (scope === "departments") {
        const rawDepts = Array.isArray(body?.departmentIds) ? body.departmentIds : [];
        const uniqueDepts = [...new Set<string>(rawDepts.filter((v: unknown) => typeof v === "string" && UUID_RE.test(v)))];
        if (!uniqueDepts.length) {
            return { error: "Select at least one department" };
        }
        const validDepts = await sql`
            SELECT id FROM department
            WHERE company_id = ${companyId} AND id = ANY(${uniqueDepts}::uuid[]);
        `;
        if (validDepts.length !== uniqueDepts.length) {
            return { error: "Invalid department selection" };
        }
        departmentIds = uniqueDepts;
    }

    if (scope === "shifts") {
        const rawShifts = Array.isArray(body?.shiftIds) ? body.shiftIds : [];
        const uniqueShifts = [...new Set<number>(rawShifts.map((v: unknown) => Number(v)).filter((n: number) => Number.isInteger(n) && n > 0))];
        if (!uniqueShifts.length) {
            return { error: "Select at least one shift" };
        }
        const validShifts = await sql`
            SELECT id FROM shift
            WHERE company_id = ${companyId} AND id = ANY(${uniqueShifts}::integer[]);
        `;
        if (validShifts.length !== uniqueShifts.length) {
            return { error: "Invalid shift selection" };
        }
        shiftIds = uniqueShifts;
    }

    return { name, date: body.date, repeats, scope, departmentIds, shiftIds };
}

export async function GET() {
    try {
        const user = await getCurrentUser();
        if (!user) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const rows = await sql`
            SELECT id, date::text AS date, name, repeats, scope, department_ids, shift_ids
            FROM company_day_off
            WHERE company_id = ${user.company_id}
            ORDER BY date, created_at;
        `;

        return NextResponse.json(rows.map(serializeDayOff));
    } catch (error) {
        console.log(error);
        return NextResponse.json({ error: "Database Error" }, { status: 500 });
    }
}

export async function POST(request: Request) {
    try {
        const user = await getCurrentUser();
        if (!user) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }
        if (!canManageDaysOff(user)) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }

        const body = await request.json();
        const parsed = await parseAndValidateDayOffBody(body, user.company_id);
        if ("error" in parsed) {
            return NextResponse.json({ error: parsed.error }, { status: 400 });
        }

        const rows = await sql`
            INSERT INTO company_day_off (company_id, date, name, repeats, scope, department_ids, shift_ids)
            VALUES (
                ${user.company_id},
                ${parsed.date}::date,
                ${parsed.name},
                ${parsed.repeats},
                ${parsed.scope},
                ${parsed.departmentIds}::uuid[],
                ${parsed.shiftIds}::integer[]
            )
            RETURNING id, date::text AS date, name, repeats, scope, department_ids, shift_ids;
        `;

        await syncScheduleToday(user.company_id);

        return NextResponse.json(serializeDayOff(rows[0]));
    } catch (error) {
        console.log(error);
        return NextResponse.json({ error: "Database Error" }, { status: 500 });
    }
}

export async function PATCH(request: Request) {
    try {
        const user = await getCurrentUser();
        if (!user) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }
        if (!canManageDaysOff(user)) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }

        const body = await request.json();
        const id = typeof body?.id === "string" ? body.id : "";
        if (!UUID_RE.test(id)) {
            return NextResponse.json({ error: "Invalid day off id" }, { status: 400 });
        }

        const parsed = await parseAndValidateDayOffBody(body, user.company_id);
        if ("error" in parsed) {
            return NextResponse.json({ error: parsed.error }, { status: 400 });
        }

        const rows = await sql`
            UPDATE company_day_off
            SET date = ${parsed.date}::date,
                name = ${parsed.name},
                repeats = ${parsed.repeats},
                scope = ${parsed.scope},
                department_ids = ${parsed.departmentIds}::uuid[],
                shift_ids = ${parsed.shiftIds}::integer[]
            WHERE id = ${id}::uuid AND company_id = ${user.company_id}
            RETURNING id, date::text AS date, name, repeats, scope, department_ids, shift_ids;
        `;

        if (!rows.length) {
            return NextResponse.json({ error: "Not found" }, { status: 404 });
        }

        await syncScheduleToday(user.company_id);

        return NextResponse.json(serializeDayOff(rows[0]));
    } catch (error) {
        console.log(error);
        return NextResponse.json({ error: "Database Error" }, { status: 500 });
    }
}

export async function DELETE(request: Request) {
    try {
        const user = await getCurrentUser();
        if (!user) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }
        if (!canManageDaysOff(user)) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }

        const { searchParams } = new URL(request.url);
        let id = searchParams.get("id") || "";
        if (!id) {
            const body = await request.json().catch(() => null);
            id = typeof body?.id === "string" ? body.id : "";
        }
        if (!UUID_RE.test(id)) {
            return NextResponse.json({ error: "Invalid day off id" }, { status: 400 });
        }

        const rows = await sql`
            DELETE FROM company_day_off
            WHERE id = ${id}::uuid AND company_id = ${user.company_id}
            RETURNING id;
        `;

        if (!rows.length) {
            return NextResponse.json({ error: "Not found" }, { status: 404 });
        }

        await syncScheduleToday(user.company_id);

        return NextResponse.json({ success: true });
    } catch (error) {
        console.log(error);
        return NextResponse.json({ error: "Database Error" }, { status: 500 });
    }
}
