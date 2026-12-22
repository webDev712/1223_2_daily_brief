import { canViewProduction } from "@/lib/productionAccess";
import { NextResponse } from "next/server";
import sql from "@/lib/db";
import { format } from "date-fns";
import { getCurrentUser } from "@/lib/auth";

export async function GET(request: Request) {
    try{
        const user = await getCurrentUser();

        if (!user) {
            return NextResponse.json(
                { error: "Unauthorized" },
                { status: 401 }
            );
        }

        if (!canViewProduction(user)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        const user_id = user.id;
        const company_id = user.company_id;
        const permissions = user.permissions;

        const { searchParams } = new URL(request.url)
        const page_size = searchParams.get('page_size') || 100;
        const from_date = searchParams.get('from_date') || null;
        const to_date = searchParams.get('to_date') || null;
        const employee = searchParams.get('employee') || null;
        const department = searchParams.get('department') || null;
        const page = searchParams.get('page') || 1;
        const only_with_notes = Boolean(searchParams.get('only_with_notes')) || false;
        const rows_only = searchParams.get('rows_only') === 'true' || searchParams.get('rows_only') === '1';

        const rowsPromise = sql`
            SELECT p.id, p.external_id, p.date, COALESCE(e.name, p.employee_name) AS employee_name, p.department,
                p.pieces, p.value, p.hours, p.ppoh, p.target_ppoh, p.delta_ppoh, p.efficiency, p.notes
            FROM ppoh_master p
            LEFT JOIN smrt_employee e ON e.company_id = p.company_id AND e.external_id = p.external_id
            WHERE p.company_id = ${company_id}
                AND p.date >= COALESCE(${from_date}::date, '1970-01-01'::date)
                AND p.date <= COALESCE(${to_date}::date, '2999-12-31'::date)
                AND (${employee}::text IS NULL OR p.external_id::text = ${employee})
                AND (${department}::text IS NULL OR p.department = ${department})
                AND (NOT ${only_with_notes}::boolean OR (p.notes IS NOT NULL AND p.notes <> ''))
            ORDER BY p.date DESC, p.department ASC, employee_name ASC
            LIMIT ${page_size}
            OFFSET ${(Number(page) - 1) * Number(page_size)}
            ;
        `;

        const [rows, rows_count, departments, employees] = rows_only
            ? [await rowsPromise, [{ count: 0 }], [], []]
            : await Promise.all([
                rowsPromise,
                sql`
                    SELECT COUNT(*)
                    FROM ppoh_master p
                    WHERE p.company_id = ${company_id}
                        AND p.date >= COALESCE(${from_date}::date, '1970-01-01'::date)
                        AND p.date <= COALESCE(${to_date}::date, '2999-12-31'::date)
                        AND (${employee}::text IS NULL OR p.external_id::text = ${employee})
                        AND (${department}::text IS NULL OR p.department = ${department})
                        AND (NOT ${only_with_notes}::boolean OR (p.notes IS NOT NULL AND p.notes <> ''))
                    ;
                `,
                sql`
                    SELECT DISTINCT department
                    FROM ppoh_master
                    WHERE department IS NOT NULL
                        AND company_id = ${company_id}
                    ORDER BY department ASC;
                `,
                sql`
                    SELECT external_id AS id, name
                    FROM smrt_employee
                    WHERE company_id = ${company_id} AND active
                    ORDER BY name ASC;
                `,
            ]);

        return NextResponse.json({
            ok: true,
            count: rows_only ? rows.length : rows_count[0]["count"],
            rows: rows.map((row: any) => ({
                id: row.id,
                external_id: row.external_id,
                date: format(row.date, 'MM-dd-yyyy'),
                employee_name: row.employee_name,
                department: row.department,
                pieces: row.pieces,
                value: row.value,
                hours: row.hours,
                ppoh: row.ppoh,
                target_ppoh: row.target_ppoh,
                delta_ppoh: row.delta_ppoh,
                efficiency: row.efficiency,
                notes: row.notes,
            })),
            departments: departments.map((row: any) => row.department),
            employees,
        });
    }
    catch (error) {
        console.log(error)
        return NextResponse.json(
            { error: "Database error" },
            { status: 500 }
        )
    }
}

export async function POST(request: Request) {
    try{
        const user = await getCurrentUser();
        if (!user) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }
        if (!canViewProduction(user)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        const body = await request.json();

        const { id, notes } = body;
        if (!id){
            console.error("No production dashboard row with this id")
            return NextResponse.json(
                {error: "No production dashboard row with this id"},
                {status: 500}
            )
        }

        const rows = await sql`
            UPDATE ppoh_master
            SET notes = ${notes}
            WHERE id = ${id} AND company_id = ${user.company_id}
            RETURNING id;
        `

        if (!rows.length) {
            return NextResponse.json({ error: "Production dashboard row not found" }, { status: 404 });
        }


        return NextResponse.json({
            success: true,
            ok: true,
            status: 200,
        })
    }
    catch (error){
        console.error(error)
        return NextResponse.json(
            {error: "Database error"},
            {status: 500}
        )
    }
}
