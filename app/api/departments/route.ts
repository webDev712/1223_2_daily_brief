import { NextResponse } from "next/server";
import sql from "@/lib/db"
import { auth } from "@/auth";
import { getCurrentUser } from "@/lib/auth";
import { companyDate } from "@/lib/date";
import { syncInvenassetMaintenanceTasks } from "@/lib/invenasset";

export async function GET(request: Request) {
    try{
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

        const rows = date ? await sql`
            WITH saved AS (
                SELECT department_id FROM saved_brief
                WHERE company_id = ${company_id} AND date = ${date}::date AND is_department_journal
            ),
            scheduled_reports AS (
                SELECT r.assigned_to
                FROM report r
                JOIN report_schedule s ON s.report_id = r.id AND s.company_id = r.company_id
                WHERE r.company_id = ${company_id} AND r.archived IS NOT TRUE
                  AND (s.once_per = 'day'
                       OR (s.once_per = 'month' AND s.month_day = EXTRACT(DAY FROM ${date}::date)::int)
                       OR (s.once_per = 'week' AND (s.weekday_mask & (1 << EXTRACT(DOW FROM ${date}::date)::int)) <> 0))
            ),
            all_scheduled AS (
                SELECT EXISTS (SELECT 1 FROM scheduled_reports WHERE assigned_to->'all'->>'assigned' = 'true') AS has_all
            ),
            scheduled_depts AS (
                SELECT DISTINCT elem::uuid AS department_id
                FROM scheduled_reports,
                     jsonb_array_elements_text(CASE WHEN assigned_to->'department'->>'assigned' = 'true' AND jsonb_typeof(assigned_to->'department'->'list') = 'array' THEN assigned_to->'department'->'list' ELSE '[]'::jsonb END) elem
            )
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
            CROSS JOIN all_scheduled
            LEFT JOIN website_user u
                ON d.id = u.department_id
                AND u.company_id = ${company_id}
            WHERE d.company_id = ${company_id}
              AND (
                all_scheduled.has_all
                OR d.id IN (SELECT department_id FROM saved)
                OR d.id IN (SELECT department_id FROM scheduled_depts)
                OR EXISTS (
                    SELECT 1 FROM saved_report sr
                    WHERE sr.company_id = ${company_id} AND sr.department_id = d.id
                        AND sr.transfer_at = ${date}::date AND sr.cancelled_at IS NULL
                )
                OR EXISTS (
                    SELECT 1 FROM saved_task t
                    JOIN saved_brief b ON b.id = t.saved_brief_id AND b.company_id = t.company_id
                    WHERE b.company_id = ${company_id} AND b.department_id = d.id AND b.date = (
                        SELECT max(date) FROM saved_brief WHERE company_id = ${company_id} AND department_id = d.id AND date < ${date}::date
                    ) AND t.checked IS NOT TRUE AND t.roll_to_next_brief = true
                )
              )
            GROUP BY d.id, all_scheduled.has_all
        ` : await sql`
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
        return NextResponse.json(rows);
    } catch (error) {
        console.log(error);
        return NextResponse.json(
            { error: "Database error" },
            { status: 500 }
        )
    }
}


export async function POST(request: Request) {
    try{
        const session = await auth();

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
                OR LOWER(r.name) = 'manager'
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

        const existing = await sql`
            SELECT id, name, is_main, company_id
            FROM department
            WHERE company_id = ${company_id}
              AND is_main IS TRUE
              AND LOWER(TRIM(name)) = LOWER(${trimmedName})
            LIMIT 1;
        `;
        if (existing.length) {
            return NextResponse.json({ success: true, department: existing[0], alreadyExists: true });
        }

        const rows = await sql`
            INSERT INTO department (name, is_main, company_id)
            VALUES (${trimmedName}, TRUE, ${company_id})
            RETURNING id, name, is_main, company_id;
        `;

        return NextResponse.json({ success: true, department: rows[0] })
    }
    catch (error) {
        console.log(error)
        return NextResponse.json(
            { error: "Database Error" },
            { status: 500 }
        )
    }
}



export async function PATCH(request: Request) {
    try{
        const session = await auth();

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
                OR LOWER(r.name) = 'manager'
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
        const {
            id,
            name,
            is_main
        } = body;

        const rows = await sql`
            UPDATE department 
            SET name = ${name}, is_main = ${is_main}
            WHERE id = ${id} AND company_id = ${company_id};
        `;

        return NextResponse.json({ success: true})
    }
    catch (error) {
        console.log(error)
        return NextResponse.json(
            { error: "Database Error" },
            { status: 500 }
        )
    }
}
