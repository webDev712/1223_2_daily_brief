import { NextResponse } from "next/server";
import sql from "@/lib/db"
import { SelectedPermission } from "@/lib/types";
import { getCurrentUser } from "@/lib/auth";

// export async function GET(request: Request) {
//     try{
//         // await requireRole("lead");
//         const { searchParams } = new URL(request.url);

//         const id = searchParams.get("id");
//         const rows = await sql`
//             SELECT * FROM website_user WHERE id = ${id};
//         `
//         return NextResponse.json(rows);
//     } catch (error) {
//         console.log(error);
//         return NextResponse.json(
//             { error: "Database error" },
//             { status: 500 }
//         )
//     }
// }

export async function POST(request: Request) {
    try {
        const currentUser = await getCurrentUser();

        if (!currentUser) {
            return NextResponse.json(
                { error: "Unauthorized" },
                { status: 401 }
            );
        }

        const company_id = currentUser.company_id;
        const user_permissions = currentUser.permissions;
        
        // await requireRole("manager");

        const body = await request.json();

        const {
            name,
            permissions,
        } = body;
        if (!user_permissions.add_roles || String(name).trim().toLowerCase() === "owner") {
            return NextResponse.json({error:"Forbidden"}, {status:403});
        }
        const permissionsObject = Object.fromEntries(
            permissions.map((permission: SelectedPermission) => [
                permission.js_name,
                permission.selected
            ])
        );
        const rows = await sql`
            INSERT INTO role (
                name,
                permissions,
                company_id
            )
            VALUES (
                ${name},
                ${JSON.stringify(permissionsObject)}::jsonb,
                ${company_id}
            )
            RETURNING id;
        `;

        return NextResponse.json({
            success: true,
            id: rows[0].id
        });

    } catch (error) {
        console.error(error);

        return NextResponse.json(
            { error: "Database error" },
            { status: 500 }
        );
    }
}



export async function PATCH(request: Request) {
    try {
        const currentUser = await getCurrentUser();

        if (!currentUser) {
            return NextResponse.json(
                { error: "Unauthorized" },
                { status: 401 }
            );
        }

        const company_id = currentUser.company_id;
        const user_permissions = currentUser.permissions;
        // await requireRole("manager");

        const body = await request.json();

        const {
            id,
            name,
            permissions,
        } = body;
        if (!user_permissions.add_roles || String(name).trim().toLowerCase() === "owner") {
            return NextResponse.json({error:"Forbidden"}, {status:403});
        }
        const permissionsObject = Object.fromEntries(
            permissions.map((permission: SelectedPermission) => [
                permission.js_name,
                permission.selected
            ])
        );
        const rows = await sql`
            UPDATE role 
            SET name = ${name}, permissions = COALESCE(role.permissions, '{}'::jsonb) || ${JSON.stringify(permissionsObject)}::jsonb
            WHERE id = ${id} AND company_id = ${company_id} AND lower(trim(role.name)) <> 'owner'
            RETURNING id;
        `;
        if (!rows.length) return NextResponse.json({error:"Forbidden"}, {status:403});

        return NextResponse.json({
            success: true,
        });

    } catch (error) {
        console.error(error);

        return NextResponse.json(
            { error: "Database error" },
            { status: 500 }
        );
    }
}



export async function DELETE (request: Request) {
    try{
        const currentUser = await getCurrentUser();
        if (!currentUser?.permissions.add_roles) return NextResponse.json({error:"Forbidden"}, {status:403});
        const company_id = currentUser.company_id;
        const body = await request.json()

        const {
            id: id
        } = body;

        const users_rows = await sql`
            SELECT *
            FROM website_user
            WHERE role_id = ${id} AND company_id = ${company_id};
        `

        if (users_rows.length > 0) {
            return NextResponse.json({
                success: false,
                id: id,
                message: 'there_are_users'
            },
            { status: 409 });
        }
        const removed = await sql`
            DELETE FROM role
            WHERE id = ${id} AND company_id = ${company_id} AND lower(trim(name)) <> 'owner' RETURNING id;
        `;
        if (!removed.length) return NextResponse.json({error:"Forbidden"}, {status:403});
        return NextResponse.json({
            success: true,
            id: id
        });
    } catch (error) {
        console.log(error);
        return NextResponse.json(
            { error: "Database error" },
            { status: 500 }
        )
    }
}