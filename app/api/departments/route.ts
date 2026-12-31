import { NextResponse } from "next/server";
import sql, { pool } from "@/lib/db";
import { getAuthSession } from "@/lib/auth";
import { getCurrentUser } from "@/lib/auth";
import {
    companyDate,
    DEFAULT_WORKING_DAYS_MASK,
    maskToWorkingDays,
    workingDaysToMask,
} from "@/lib/date";
import { syncInvenassetMaintenanceTasks } from "@/lib/invenasset";
import {
    sqlDepartmentClosedOn,
    sqlShiftClosedOn,
    syncDepartmentReports,
} from "@/lib/briefs";
import { ensureNotificationSchema } from "@/lib/notifications";
import { scheduleTranslations } from "@/lib/aiClient";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FINISH_TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function resolveFinishTime(raw: unknown, fallback: string | null): { valid: boolean; value: string | null } {
    if (raw === undefined) return { valid: true, value: fallback };
    if (raw === null || raw === "") return { valid: true, value: null };
    if (typeof raw !== "string") return { valid: false, value: fallback };
    const trimmed = raw.trim();
    if (!trimmed) return { valid: true, value: null };
    if (!FINISH_TIME_RE.test(trimmed)) return { valid: false, value: fallback };
    return { valid: true, value: trimmed };
}

function resolveWorkingMask(body: any, fallback: number): number | null {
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

function serializeDepartment(row: any) {
    return {
        ...row,
        working_days: maskToWorkingDays(row.working_days_mask),
    };
}

async function syncScheduleToday(companyId: string) {
    await ensureNotificationSchema();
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

export async function GET(request: Request) {
    try {
        const user = await getCurrentUser();

        if (!user) {
            return NextResponse.json(
                { error: "Unauthorized" },
                { status: 401 }
            );
        }
        const company_id = user.company_id;
        const { searchParams } = new URL(request.url);
        const date = searchParams.get("date");
        if (date && date === companyDate(user.timezone) && searchParams.get("sync") !== "false") {
            await syncInvenassetMaintenanceTasks(company_id, date, user.timezone);
        }

        const rows = date ? await sql(`
            SELECT
                d.*,
                COALESCE(
                    JSON_AGG(
                        JSON_BUILD_OBJECT(
                            'id', u.id,
                            'name', u.name,
                            'email', u.email
                        )
                    ) FILTER (WHERE u.id IS NOT NULL),
                    '[]'::json
                ) AS users
            FROM department d
            LEFT JOIN website_user u
                ON d.id = u.department_id
                AND u.company_id = $1
            WHERE d.company_id = $1
              AND (
                EXISTS (
                    SELECT 1 FROM saved_brief sb
                    WHERE sb.company_id = $1
                      AND sb.department_id = d.id
                      AND sb.date = $2::date
                      AND sb.is_department_journal
                )
                OR EXISTS (
                    SELECT 1 FROM saved_report sr
                    WHERE sr.company_id = $1
                      AND sr.department_id = d.id
                      AND sr.transfer_at = $2::date
                      AND sr.cancelled_at IS NULL
                )
                OR (
                    NOT ${sqlDepartmentClosedOn("d.company_id", "d.id", "d.working_days_mask", "$2")}
                    AND (
                        EXISTS (
                            SELECT 1
                            FROM report r
                            JOIN report_schedule s ON s.report_id = r.id AND s.company_id = r.company_id
                            LEFT JOIN shift sh ON sh.id = s.shift_id AND sh.company_id = r.company_id
                            LEFT JOIN shift dept_sh ON dept_sh.company_id = r.company_id
                                AND dept_sh.department_id = d.id
                                AND dept_sh.archived IS NOT TRUE
                                AND LOWER(TRIM(dept_sh.name)) = LOWER(TRIM(sh.name))
                            WHERE r.company_id = $1
                              AND r.archived IS NOT TRUE
                              AND (
                                  (r.assigned_to->'all'->>'assigned' = 'true' AND d.is_main)
                                  OR (r.assigned_to->'department'->>'assigned' = 'true'
                                      AND r.assigned_to->'department'->'list' @> jsonb_build_array(d.id::text))
                              )
                              AND (
                                  s.once_per = 'day'
                                  OR (s.once_per = 'month' AND s.month_day = EXTRACT(DAY FROM $2::date)::int)
                                  OR (s.once_per = 'week' AND (s.weekday_mask & (1 << EXTRACT(DOW FROM $2::date)::int)) <> 0)
                              )
                              AND NOT ${sqlShiftClosedOn(
                                  "r.company_id",
                                  "COALESCE(dept_sh.id, s.shift_id)",
                                  "COALESCE(dept_sh.working_days_mask, sh.working_days_mask)",
                                  "$2"
                              )}
                        )
                        OR EXISTS (
                            SELECT 1 FROM saved_task t
                            JOIN saved_brief b ON b.id = t.saved_brief_id AND b.company_id = t.company_id
                            WHERE b.company_id = $1 AND b.department_id = d.id AND b.date = (
                                SELECT max(date) FROM saved_brief WHERE company_id = $1 AND department_id = d.id AND date < $2::date
                            ) AND t.checked IS NOT TRUE AND t.roll_to_next_brief = true
                        )
                    )
                )
              )
            GROUP BY d.id;
        `, [company_id, date]) : await sql`
            SELECT
                d.*,
                COALESCE(
                    JSON_AGG(
                        JSON_BUILD_OBJECT(
                            'id', u.id,
                            'name', u.name,
                            'email', u.email
                        )
                    ) FILTER (WHERE u.id IS NOT NULL),
                    '[]'::json
                ) AS users
            FROM department d
            LEFT JOIN website_user u
                ON d.id = u.department_id
                AND u.company_id = ${company_id}
            WHERE d.company_id = ${company_id}
            GROUP BY d.id;
        `;
        return NextResponse.json(rows.map(serializeDepartment));
    } catch (error) {
        console.log(error);
        return NextResponse.json(
            { error: "Database error" },
            { status: 500 }
        );
    }
}

export async function POST(request: Request) {
    try {
        const session = await getAuthSession();

        if (!session?.user) {
            return NextResponse.json(
                { error: "Unauthorized" },
                { status: 401 }
            );
        }

        const user_id = session.user.id;
        const company_id = session.user.company_id;

        const authRows = await sql`
            SELECT w.id
            FROM website_user w
            JOIN company c ON c.id = w.company_id
            JOIN role r ON r.id = w.role_id AND r.company_id = w.company_id
            WHERE w.id = ${user_id}::uuid
              AND w.company_id = ${company_id}
              AND w.archived = false
              AND (
                c.main_admin_id = w.id
                OR COALESCE((r.permissions->>'manage_configuration')::boolean, false)
                OR COALESCE((r.permissions->>'edit_app_settings')::boolean, false)
                OR COALESCE((r.permissions->>'reasign_reports')::boolean, false)
                OR (COALESCE((r.permissions->>'see_all_briefs')::boolean, false) AND COALESCE((r.permissions->>'update_brief')::boolean, false))
              )
            LIMIT 1;
        `;
        if (!authRows.length) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }

        const body = await request.json();
        const trimmedName = typeof body?.name === "string" ? body.name.trim() : "";
        if (!trimmedName) {
            return NextResponse.json({ error: "Department name is required" }, { status: 400 });
        }

        const mask = resolveWorkingMask(body, DEFAULT_WORKING_DAYS_MASK);
        if (mask === null) {
            return NextResponse.json({ error: "Invalid working days" }, { status: 400 });
        }

        const existing = await sql`
            SELECT id, name, is_main, company_id, working_days_mask
            FROM department
            WHERE company_id = ${company_id}
              AND is_main IS TRUE
              AND LOWER(TRIM(name)) = LOWER(${trimmedName})
            LIMIT 1;
        `;
        if (existing.length) {
            return NextResponse.json({
                success: true,
                department: serializeDepartment(existing[0]),
                alreadyExists: true,
            });
        }

        const rows = await sql`
            INSERT INTO department (name, is_main, company_id, working_days_mask)
            VALUES (${trimmedName}, TRUE, ${company_id}, ${mask})
            RETURNING id, name, is_main, company_id, working_days_mask;
        `;

        await sql`
            UPDATE shift
            SET department_id = ${rows[0].id}::uuid
            WHERE company_id = ${company_id}
              AND department_id IS NULL;
        `;

        scheduleTranslations(company_id, [trimmedName]);

        return NextResponse.json({
            success: true,
            department: serializeDepartment(rows[0]),
        });
    } catch (error) {
        console.log(error);
        return NextResponse.json(
            { error: "Database Error" },
            { status: 500 }
        );
    }
}

export async function PATCH(request: Request) {
    try {
        const session = await getAuthSession();

        if (!session?.user) {
            return NextResponse.json(
                { error: "Unauthorized" },
                { status: 401 }
            );
        }

        const user_id = session.user.id;
        const company_id = session.user.company_id;

        const authRows = await sql`
            SELECT w.id
            FROM website_user w
            JOIN company c ON c.id = w.company_id
            JOIN role r ON r.id = w.role_id AND r.company_id = w.company_id
            WHERE w.id = ${user_id}::uuid
              AND w.company_id = ${company_id}
              AND w.archived = false
              AND (
                c.main_admin_id = w.id
                OR COALESCE((r.permissions->>'manage_configuration')::boolean, false)
                OR COALESCE((r.permissions->>'edit_app_settings')::boolean, false)
                OR COALESCE((r.permissions->>'reasign_reports')::boolean, false)
                OR (COALESCE((r.permissions->>'see_all_briefs')::boolean, false) AND COALESCE((r.permissions->>'update_brief')::boolean, false))
              )
            LIMIT 1;
        `;
        if (!authRows.length) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }

        const body = await request.json();
        const id = typeof body?.id === "string" ? body.id : "";
        if (!UUID_RE.test(id)) {
            return NextResponse.json({ error: "Invalid department id" }, { status: 400 });
        }

        await ensureNotificationSchema();

        const existingRows = await sql`
            SELECT id, name, is_main, company_id, working_days_mask, finish_time
            FROM department
            WHERE id = ${id}::uuid AND company_id = ${company_id}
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
            return NextResponse.json({ error: "Department name is required" }, { status: 400 });
        }

        const nextIsMain = typeof body?.is_main === "boolean" ? body.is_main : existing.is_main;
        const nextMask = resolveWorkingMask(body, existing.working_days_mask ?? DEFAULT_WORKING_DAYS_MASK);
        if (nextMask === null) {
            return NextResponse.json({ error: "Invalid working days" }, { status: 400 });
        }
        const finishTimeRes = resolveFinishTime(body?.finish_time, existing.finish_time ?? null);
        if (!finishTimeRes.valid) {
            return NextResponse.json({ error: "Invalid finish time" }, { status: 400 });
        }

        const rows = await sql`
            UPDATE department
            SET name = ${nextName},
                is_main = ${nextIsMain},
                working_days_mask = ${nextMask},
                finish_time = ${finishTimeRes.value}
            WHERE id = ${id}::uuid AND company_id = ${company_id}
            RETURNING id, name, is_main, company_id, working_days_mask, finish_time;
        `;

        if (nextMask !== existing.working_days_mask || nextIsMain !== existing.is_main) {
            await syncScheduleToday(company_id);
        }

        if (nextName !== existing.name) {
            scheduleTranslations(company_id, [nextName]);
        }

        return NextResponse.json({
            success: true,
            department: serializeDepartment(rows[0]),
        });
    } catch (error) {
        console.log(error);
        return NextResponse.json(
            { error: "Database Error" },
            { status: 500 }
        );
    }
}
