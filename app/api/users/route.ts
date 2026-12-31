import { NextResponse } from "next/server";
import sql from "@/lib/db";
import { getAuthSession } from "@/lib/auth";

export async function GET(request: Request) {
    try{
        const session = await getAuthSession();

        if (!session?.user) {
            return NextResponse.json(
                { error: "Unauthorized" },
                { status: 401 }
            );
        }

        const company_id = session.user.company_id;
        const smrtOnly = request
            ? new URL(request.url).searchParams.get("smrt_employees") === "true"
            : false;

        if (smrtOnly) {
            const smrtRows = await sql`
                SELECT external_id AS id, name, active, user_id
                FROM smrt_employee
                WHERE company_id = ${company_id}
                ORDER BY active DESC, name ASC;
            `;
            return NextResponse.json(smrtRows);
        }

        const rows = await sql`
            SELECT 
                w.id,
                w.email,
                w.name,
                w.lead_letter,
                w.archived,
                w.phone, 
                d.name as department,
                d.id as department_id,
                r.permissions,
                r.name AS user_role,
                r.id AS role_id,
                COALESCE(
                    (SELECT array_agg(se.external_id ORDER BY se.name)
                     FROM smrt_employee se
                     WHERE se.company_id = w.company_id AND se.user_id = w.id),
                    ARRAY[]::integer[]
                ) AS smrt_employee_ids
            FROM website_user w
            JOIN role r ON r.id = w.role_id AND r.company_id = ${company_id}
            LEFT JOIN department d ON d.id = w.department_id AND d.company_id = ${company_id}
            WHERE w.company_id = ${company_id};`
        return NextResponse.json(rows);
    } catch (error) {
        console.log(error);
        return NextResponse.json(
            { error: "Database error" },
            { status: 500 }
        )
    }
}