import { NextResponse } from "next/server";
import sql from "@/lib/db";
import { getAuthSession } from "@/lib/auth";
import { maskToWorkingDays } from "@/lib/date";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: Request) {
    try {
        const session = await getAuthSession();

        if (!session?.user) {
            return NextResponse.json(
                { error: "Unauthorized" },
                { status: 401 }
            );
        }

        const company_id = session.user.company_id;
        const { searchParams } = new URL(request.url);
        const departmentIdParam = searchParams.get("department_id");
        const departmentId = departmentIdParam && UUID_RE.test(departmentIdParam) ? departmentIdParam : null;

        const rows = departmentId
            ? await sql`
                SELECT id, name, archived, company_id, department_id, working_days_mask
                FROM shift
                WHERE archived <> TRUE
                  AND company_id = ${company_id}
                  AND (department_id = ${departmentId}::uuid OR department_id IS NULL);
            `
            : await sql`
                SELECT id, name, archived, company_id, department_id, working_days_mask
                FROM shift
                WHERE archived <> TRUE
                  AND company_id = ${company_id};
            `;

        return NextResponse.json(
            rows.map((row: any) => ({
                ...row,
                working_days: maskToWorkingDays(row.working_days_mask),
            }))
        );
    } catch (error) {
        console.log(error);
        return NextResponse.json(
            { error: "Database Error" },
            { status: 500 }
        );
    }
}
