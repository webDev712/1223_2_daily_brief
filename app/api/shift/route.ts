import { NextResponse } from "next/server";
import sql, { pool } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { syncDepartmentReports } from "@/lib/briefs";
import { DEFAULT_WORKING_DAYS_MASK, maskToWorkingDays, workingDaysToMask } from "@/lib/date";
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

function canManageShifts(user: User) {
    return (
        user.id === user.main_admin_id ||
        user.role?.toLowerCase() === "manager" ||
        user.permissions.manage_configuration === true ||
        user.permissions.edit_app_settings === true ||
        user.permissions.reasign_reports === true ||
        (user.permissions.see_all_briefs === true && user.permissions.update_brief === true)
    );
}

function resolveMask(body: any, fallback: number): number | null {
    if (Array.isArray(body?.working_days)) {
        if (body.working_days.length !== 7 || body.working_days.some((d: unknown) => typeof d !== "boolean")) {
            return null;
        }
        return workingDaysToMask(body.working_days);
    }
    if (body?.working_days_mask !== undefined) {
        const mask = Number(body.working_days_mask);
        if (!Number.isInteger(mask) || mask < 0 || mask > 127) {
            return null;
        }
        return mask;
    }
    return fallback;
}

export async function POST(request: Request) {
    try {
        const user = await getCurrentUser();
        if (!user) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const companyRows = await sql`
            SELECT leads_can_edit_schedule
            FROM company
            WHERE id = ${user.company_id}
            LIMIT 1;
        `;
        const leadsCanEditSchedule = companyRows[0]?.leads_can_edit_schedule !== false;
        const allowed =
            canManageShifts(user) ||
            user.permissions.edit_reports === true ||
            (user.permissions.update_brief === true && leadsCanEditSchedule);

        if (!allowed) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }

        const body = await request.json();
        const name = typeof body?.name === "string" ? body.name.trim() : "";
        if (!name) {
            return NextResponse.json({ error: "Shift name is required" }, { status: 400 });
        }

        let departmentId: string | null = null;
        if (body?.department_id !== undefined && body.department_id !== null && body.department_id !== "") {
            if (typeof body.department_id !== "string" || !UUID_RE.test(body.department_id)) {
                return NextResponse.json({ error: "Invalid department_id" }, { status: 400 });
            }
            const deptRows = await sql`
                SELECT id FROM department
                WHERE id = ${body.department_id}::uuid
                  AND company_id = ${user.company_id}
                  AND is_main IS TRUE
                LIMIT 1;
            `;
            if (!deptRows.length) {
                return NextResponse.json({ error: "Invalid department_id" }, { status: 400 });
            }
            departmentId = deptRows[0].id;
        }

        const mask = resolveMask(body, DEFAULT_WORKING_DAYS_MASK);
        if (mask === null) {
            return NextResponse.json({ error: "Invalid working days" }, { status: 400 });
        }

        const rows = await sql`
            INSERT INTO shift (name, archived, company_id, department_id, working_days_mask)
            VALUES (${name}, false, ${user.company_id}, ${departmentId}::uuid, ${mask})
            RETURNING id, name, archived, company_id, department_id, working_days_mask;
        `;

        return NextResponse.json({
            success: true,
            shift: {
                ...rows[0],
                working_days: maskToWorkingDays(rows[0].working_days_mask),
            },
        });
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
        if (!canManageShifts(user)) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }

        const body = await request.json();
        const shiftId = Number(body?.id);
        if (!Number.isInteger(shiftId)) {
            return NextResponse.json({ error: "Invalid shift id" }, { status: 400 });
        }

        const existingRows = await sql`
            SELECT id, name, archived, department_id, working_days_mask
            FROM shift
            WHERE id = ${shiftId} AND company_id = ${user.company_id}
            LIMIT 1;
        `;
        if (!existingRows.length) {
            return NextResponse.json({ error: "Not found" }, { status: 404 });
        }
        const existing = existingRows[0];

        const nextName =
            body?.name !== undefined
                ? typeof body.name === "string"
                    ? body.name.trim()
                    : ""
                : existing.name;
        if (!nextName) {
            return NextResponse.json({ error: "Shift name is required" }, { status: 400 });
        }

        const nextArchived =
            typeof body?.archived === "boolean" ? body.archived : existing.archived;

        let nextDepartmentId: string | null = existing.department_id;
        if (body?.department_id !== undefined) {
            if (!body.department_id) {
                nextDepartmentId = null;
            } else if (typeof body.department_id !== "string" || !UUID_RE.test(body.department_id)) {
                return NextResponse.json({ error: "Invalid department_id" }, { status: 400 });
            } else {
                const deptRows = await sql`
                    SELECT id FROM department
                    WHERE id = ${body.department_id}::uuid
                      AND company_id = ${user.company_id}
                      AND is_main IS TRUE
                    LIMIT 1;
                `;
                if (!deptRows.length) {
                    return NextResponse.json({ error: "Invalid department_id" }, { status: 400 });
                }
                nextDepartmentId = deptRows[0].id;
            }
        }

        const nextMask = resolveMask(body, existing.working_days_mask ?? DEFAULT_WORKING_DAYS_MASK);
        if (nextMask === null) {
            return NextResponse.json({ error: "Invalid working days" }, { status: 400 });
        }

        const rows = await sql`
            UPDATE shift
            SET name = ${nextName},
                archived = ${nextArchived},
                department_id = ${nextDepartmentId}::uuid,
                working_days_mask = ${nextMask}
            WHERE id = ${shiftId} AND company_id = ${user.company_id}
            RETURNING id, name, archived, company_id, department_id, working_days_mask;
        `;

        if (
            nextMask !== existing.working_days_mask ||
            nextArchived !== existing.archived ||
            nextName !== existing.name
        ) {
            await syncScheduleToday(user.company_id);
        }

        return NextResponse.json({
            success: true,
            shift: {
                ...rows[0],
                working_days: maskToWorkingDays(rows[0].working_days_mask),
            },
        });
    } catch (error) {
        console.log(error);
        return NextResponse.json({ error: "Database Error" }, { status: 500 });
    }
}
