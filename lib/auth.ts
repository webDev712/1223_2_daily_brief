import { auth } from "@/auth";
import sql from "@/lib/db";
import { DBPermissions, User } from "./types";

export async function getCurrentUser(): Promise<User | null> {
    const session = await auth();

    if (!session?.user?.id && !session?.user?.email) {
        return null;
    }
    

    const users = await sql`
        SELECT
            w.id,
            w.email,
            w.name,
            r.name AS role,
            w.lead_letter,
            w.phone,
            d.name AS department,
            d.id AS department_id,
            r.permissions,
            w.company_id,
            c.timezone,
            c.main_admin_id
        FROM website_user w
        JOIN role r ON r.id = w.role_id AND r.company_id = w.company_id
        JOIN company c ON c.id = w.company_id
        LEFT JOIN department d ON d.id = w.department_id AND d.company_id = w.company_id
        WHERE ((${Boolean(session.user.id)} AND w.id::text = ${session.user.id ?? ''})
            OR (NOT ${Boolean(session.user.id)} AND LOWER(email) = LOWER(${session.user.email ?? ''})))
          AND archived = false
        LIMIT 1;
    `;

    if (users.length === 0) {
        return null;
    }
    console.log('users[0]')
    console.log(users[0])

    return users[0] as User;
}

export async function companyNeedsReportsSetup(
    user: Pick<User, "id" | "main_admin_id" | "company_id" | "permissions">
): Promise<boolean> {
    const canConfigureReports =
        user.id === user.main_admin_id ||
        (user.permissions?.edit_reports === true && user.permissions?.see_reports_page !== false);

    if (!canConfigureReports) {
        return false;
    }

    const rows = await sql`
        SELECT (
            NOT EXISTS (
                SELECT 1
                FROM department
                WHERE company_id = ${user.company_id}
                  AND is_main IS TRUE
            )
            OR NOT EXISTS (
                SELECT 1
                FROM report
                WHERE company_id = ${user.company_id}
                  AND archived IS NOT TRUE
            )
        ) AS needs_setup;
    `;

    return Boolean(rows[0]?.needs_setup);
}

export async function getUserCompanyId(id: string | undefined): Promise<String> {
    if (!id) return 'error';
    const user = await sql`
        SELECT company_id
        FROM website_user
        WHERE id = ${id};
    `
    return user[0].company_id
}

// const roleLevel: Record<UserRole, number> = {
//     lead: 1,
//     manager: 2,
// };

// export async function requireRole(role: UserRole) {
//     const user = await getCurrentUser();
    
//     if (!user) {
//         throw new Error("Unauthorized");
//     }

//     // if (roleLevel[user.role] < roleLevel[role]) {
//     //     throw new Error("Forbidden");
//     // }

//     return user;
// }