import { NextResponse } from "next/server";
import sql from "@/lib/db"
import { getCurrentUser } from "@/lib/auth";
import { escapeHtml, getAppBaseUrl, sendEmail } from "@/lib/mailer";

export async function GET(request: Request) {
    try{
        const currentUser = await getCurrentUser();

        if (!currentUser) {
            return NextResponse.json(
                { error: "Unauthorized" },
                { status: 401 }
            );
        }

        const user_id = currentUser.id;
        const company_id = currentUser.company_id;
        const permissions = currentUser.permissions;

        // await requireRole("lead");
        const { searchParams } = new URL(request.url);

        const id = searchParams.get("id");
        const rows = await sql`
            SELECT * FROM website_user WHERE id = ${id} AND company_id = ${company_id};
        `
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
    try {
        const currentUser = await getCurrentUser();

        if (!currentUser) {
            return NextResponse.json(
                { error: "Unauthorized" },
                { status: 401 }
            );
        }

        const user_id = currentUser.id;
        const company_id = currentUser.company_id;
        const permissions = currentUser.permissions;

        const body = await request.json();

        let {
            email,
            name,
            user_role,
            lead_letter = "",
            archived = false,
            phone = "",
            department_id
        } = body;

        let rows;
        if (body.resend_invite === true) {
            rows = await sql`
                SELECT w.id, w.email, w.name
                FROM website_user w JOIN company c ON c.id = w.company_id
                WHERE w.id = ${body.id} AND w.company_id = ${company_id}
                    AND (c.main_admin_id = ${user_id}::uuid OR ${permissions.add_users === true}) AND w.archived = false;
            `;
            if (!rows.length) {
                return NextResponse.json({ error: "Forbidden" }, { status: 403 });
            }
            email = rows[0].email;
            name = rows[0].name;
        } else {
            const allowedRole = await sql`
                SELECT r.id FROM role r JOIN company c ON c.id = r.company_id
                WHERE r.id = ${user_role} AND r.company_id = ${company_id} AND lower(trim(r.name)) <> 'owner'
                    AND (c.main_admin_id = ${user_id}::uuid OR ${permissions.add_users === true})
            `;
            if (!allowedRole.length) return NextResponse.json({error:"Forbidden"}, {status:403});
            const existingUser = await sql`
                SELECT id
                FROM website_user
                WHERE LOWER(email) = LOWER(${email})
                LIMIT 1;
            `;

            if (existingUser.length > 0) {
                return NextResponse.json(
                    { error_translation_key: 'toasts.user_exists' },
                    { status: 409 }
                );
            }
            const normalizedDepartmentId = typeof department_id === "string" ? department_id.trim() || null : department_id ?? null;
            if (normalizedDepartmentId) {
                const validDepartment = await sql`
                    SELECT id FROM department WHERE id = ${normalizedDepartmentId} AND company_id = ${company_id} LIMIT 1;
                `;
                if (!validDepartment.length) {
                    return NextResponse.json({ error: "Invalid department" }, { status: 400 });
                }
            }
            rows = await sql`
            INSERT INTO website_user (
                email,
                name,
                role_id,
                lead_letter,
                archived,
                phone,
                department_id,
                company_id
            )
            VALUES (
                ${email},
                ${name},
                ${user_role},
                ${lead_letter},
                ${archived},
                ${phone},
                ${normalizedDepartmentId},
                ${company_id}
            )
            RETURNING id;
        `;
            if (Array.isArray(body.smrt_employee_ids) && rows[0]?.id) {
                const smrtIds = [...new Set(
                    body.smrt_employee_ids
                        .map((v: unknown) => (typeof v === "number" || (typeof v === "string" && /^\d+$/.test(v.trim())) ? Number(v) : NaN))
                        .filter((n: number) => Number.isInteger(n) && n > 0)
                )];
                if (smrtIds.length > 0) {
                    await sql`
                        UPDATE smrt_employee
                        SET user_id = ${rows[0].id}::uuid
                        WHERE company_id = ${company_id}::uuid
                            AND external_id = ANY(${smrtIds}::integer[]);
                    `;
                }
            }
        }

        const safeName = escapeHtml(name);
        const safeEmail = escapeHtml(email);
        const appUrl = getAppBaseUrl();

        try {
        await sendEmail({
            to: email,
            subject: "Welcome to Daily Brief | Your account is ready!",
            html: `
                <!DOCTYPE html>
                <html>
                <head>
                    <meta charset="UTF-8">
                    <meta name="viewport" content="width=device-width, initial-scale=1.0">
                </head>
                <body style="
                    margin: 0;
                    padding: 0;
                    background-color: #f3f5f9;
                    font-family: Arial, Helvetica, sans-serif;
                    color: #1e293b;
                ">
                    <table width="100%" cellpadding="0" cellspacing="0" border="0"
                        style="background-color: #f3f5f9; padding: 40px 15px;">
                        <tr>
                            <td align="center">

                                <table width="100%" cellpadding="0" cellspacing="0" border="0"
                                    style="
                                        max-width: 560px;
                                        background-color: #ffffff;
                                        border-radius: 12px;
                                        overflow: hidden;
                                        box-shadow: 0 4px 20px rgba(15, 23, 42, 0.06);
                                    ">

                                    <!-- Header -->
                                    <tr>
                                        <td style="
                                            background-color: #1e293b;
                                            padding: 28px 35px;
                                        ">
                                            <h1 style="
                                                margin: 0;
                                                color: #ffffff;
                                                font-size: 23px;
                                                font-weight: 700;
                                                letter-spacing: -0.5px;
                                            ">
                                                Daily Brief
                                            </h1>
                                            <p style="
                                                margin: 6px 0 0;
                                                color: #cbd5e1;
                                                font-size: 12px;
                                                letter-spacing: 1.5px;
                                                text-transform: uppercase;
                                            ">
                                                Team Communication
                                            </p>
                                        </td>
                                    </tr>

                                    <!-- Content -->
                                    <tr>
                                        <td style="padding: 35px;">

                                            <!-- Success Icon -->
                                            <table cellpadding="0" cellspacing="0" border="0"
                                                style="margin-bottom: 22px;">
                                                <tr>
                                                    <td align="center" valign="middle"
                                                        style="
                                                            width: 52px;
                                                            height: 52px;
                                                            background-color: #dcfce7;
                                                            border-radius: 50%;
                                                            color: #16a34a;
                                                            font-size: 27px;
                                                            font-weight: bold;
                                                        ">
                                                        &#10003;
                                                    </td>
                                                </tr>
                                            </table>

                                            <p style="
                                                margin: 0 0 10px;
                                                color: #16a34a;
                                                font-size: 13px;
                                                font-weight: 700;
                                                text-transform: uppercase;
                                                letter-spacing: 1px;
                                            ">
                                                Account successfully created
                                            </p>

                                            <h2 style="
                                                margin: 0 0 18px;
                                                color: #0f172a;
                                                font-size: 27px;
                                                line-height: 1.3;
                                            ">
                                                Welcome, ${safeName}!
                                            </h2>

                                            <p style="
                                                margin: 0 0 20px;
                                                color: #475569;
                                                font-size: 15px;
                                                line-height: 1.7;
                                            ">
                                                Your Daily Brief account has been created successfully.
                                                You're all set to get started!
                                            </p>

                                            <!-- Account Info -->
                                            <table width="100%" cellpadding="0" cellspacing="0" border="0"
                                                style="
                                                    background-color: #f8fafc;
                                                    border: 1px solid #e2e8f0;
                                                    border-radius: 8px;
                                                ">
                                                <tr>
                                                    <td style="padding: 18px 20px;">
                                                        <p style="
                                                            margin: 0 0 7px;
                                                            color: #64748b;
                                                            font-size: 12px;
                                                            font-weight: 700;
                                                            text-transform: uppercase;
                                                            letter-spacing: 0.8px;
                                                        ">
                                                            Your account
                                                        </p>
                                                        <p style="
                                                            margin: 0;
                                                            color: #334155;
                                                            font-size: 14px;
                                                            font-weight: 600;
                                                        ">
                                                            ${safeEmail}
                                                        </p>
                                                    </td>
                                                </tr>
                                            </table>

                                            <!-- CTA -->
                                            <table cellpadding="0" cellspacing="0" border="0"
                                                style="margin: 30px 0 15px;">
                                                <tr>
                                                    <td align="center"
                                                        style="
                                                            background-color: #2563eb;
                                                            border-radius: 7px;
                                                        ">
                                                        <a href="${appUrl}/landing"
                                                            style="
                                                                display: inline-block;
                                                                padding: 14px 30px;
                                                                color: #ffffff;
                                                                font-size: 14px;
                                                                font-weight: 700;
                                                                text-decoration: none;
                                                            ">
                                                            Go to Daily Brief &rarr;
                                                        </a>
                                                    </td>
                                                </tr>
                                            </table>

                                            <p style="
                                                margin: 20px 0 0;
                                                color: #64748b;
                                                font-size: 13px;
                                                line-height: 1.7;
                                            ">
                                                Sign in using your account credentials and start
                                                collaborating with your team.
                                            </p>

                                            <p style="
                                                margin: 20px 0 0;
                                                color: #94a3b8;
                                                font-size: 12px;
                                                line-height: 1.6;
                                            ">
                                                If you did not expect this account to be created,
                                                please contact your administrator.
                                            </p>

                                        </td>
                                    </tr>

                                    <!-- Footer -->
                                    <tr>
                                        <td style="
                                            padding: 22px 35px;
                                            background-color: #f8fafc;
                                            border-top: 1px solid #e2e8f0;
                                            text-align: center;
                                        ">
                                            <p style="
                                                margin: 0 0 6px;
                                                color: #64748b;
                                                font-size: 12px;
                                            ">
                                                This is an automated notification from Daily Brief.
                                            </p>
                                            <p style="
                                                margin: 0;
                                                color: #94a3b8;
                                                font-size: 11px;
                                            ">
                                                &copy; ${new Date().getFullYear()} Daily Brief. All rights reserved.
                                            </p>
                                        </td>
                                    </tr>

                                </table>

                            </td>
                        </tr>
                    </table>
                </body>
                </html>
            `,
        });

            console.log(`Welcome email sent to ${email}`);
        } catch (emailError) {
            console.error("Failed to send welcome email:", emailError);
            if (body.resend_invite === true) {
                return NextResponse.json({ error: "Failed to send invitation" }, { status: 502 });
            }
        }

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



export async function PUT(request: Request) {
    try {
        const currentUser = await getCurrentUser();
        if (!currentUser) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }
        const user_id = currentUser.id;
        const company_id = currentUser.company_id;
        const owner = await sql`SELECT id FROM company WHERE id = ${company_id} AND main_admin_id = ${user_id}::uuid`;
        if (!owner.length && !currentUser.permissions.add_users) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }
        const { id, email, name, phone, lead_letter, role_id, department_id, smrt_employee_ids } = await request.json();
        const normalizedDepartmentId = typeof department_id === "string" ? department_id.trim() || null : department_id ?? null;
        const existingUser = await sql`
            SELECT id FROM website_user WHERE LOWER(email) = LOWER(${email}) AND id <> ${id} LIMIT 1;
        `;
        if (existingUser.length > 0) {
            return NextResponse.json({ error_translation_key: 'toasts.user_exists' }, { status: 409 });
        }
        const rows = await sql`
            UPDATE website_user w
            SET email = ${email}, name = ${name}, phone = ${phone}, lead_letter = ${lead_letter},
                role_id = ${role_id}, department_id = ${normalizedDepartmentId}
            WHERE w.id = ${id} AND w.company_id = ${company_id}
                AND EXISTS (SELECT 1 FROM role r JOIN role old ON old.id = w.role_id
                    WHERE r.id = ${role_id} AND r.company_id = w.company_id AND old.company_id = w.company_id
                    AND (r.id = old.id OR (lower(trim(r.name)) <> 'owner' AND lower(trim(old.name)) <> 'owner')))
                AND (${normalizedDepartmentId}::uuid IS NULL OR EXISTS (SELECT 1 FROM department WHERE id = ${normalizedDepartmentId}::uuid AND company_id = ${company_id}))
                AND (${owner.length > 0} OR w.id <> ${user_id}::uuid OR (w.role_id = ${role_id} AND w.department_id IS NOT DISTINCT FROM ${normalizedDepartmentId}::uuid))
            RETURNING w.id;
        `;
        if (!rows.length) {
            return NextResponse.json({ error: "Invalid user, role or department" }, { status: 400 });
        }
        if (Array.isArray(smrt_employee_ids)) {
            const smrtIds = [...new Set(
                smrt_employee_ids
                    .map((v: unknown) => (typeof v === "number" || (typeof v === "string" && /^\d+$/.test(v.trim())) ? Number(v) : NaN))
                    .filter((n: number) => Number.isInteger(n) && n > 0)
            )];
            await sql`
                WITH cleared AS (
                    UPDATE smrt_employee
                    SET user_id = NULL
                    WHERE company_id = ${company_id}::uuid
                        AND user_id = ${id}::uuid
                        AND NOT (external_id = ANY(${smrtIds}::integer[]))
                )
                UPDATE smrt_employee
                SET user_id = ${id}::uuid
                WHERE company_id = ${company_id}::uuid
                    AND external_id = ANY(${smrtIds}::integer[]);
            `;
        }
        return NextResponse.json({ success: true, id: rows[0].id });
    } catch (error) {
        console.error(error);
        return NextResponse.json({ error: "Database error" }, { status: 500 });
    }
}

export async function PATCH(request: Request) {
    try{
        const currentUser = await getCurrentUser();

        if (!currentUser) {
            return NextResponse.json(
                { error: "Unauthorized" },
                { status: 401 }
            );
        }

        const user_id = currentUser.id;
        const company_id = currentUser.company_id;
        const permissions = currentUser.permissions;

        const body = await request.json()

        const {
            id,
            email,
            name,
            lead_letter,
            archived,
            role_id,
            department,
            department_id,
            phone
        } = body;

        const ownerRows = await sql`
            SELECT id FROM company WHERE id = ${company_id} AND main_admin_id = ${user_id}::uuid LIMIT 1;
        `;
        const isOwner = ownerRows.length > 0;
        const canManageUsers = Boolean(
            isOwner || permissions.add_users === true || permissions.archive_give_access_users === true
        );
        const editingSelf = String(id ?? "") === String(user_id);

        if (!editingSelf && !canManageUsers) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }

        const hasFullSelfProfileEdit = Boolean(
            canManageUsers || permissions.edit_profile_settings === true || permissions.edit_app_settings === true
        );

        const hasPhone = Object.prototype.hasOwnProperty.call(body, "phone");
        const nextPhone = hasPhone ? (phone ?? "") : null;
        const rawDepartment = department !== undefined ? department : department_id;
        const normalizedDepartmentId = typeof rawDepartment === "string" ? rawDepartment.trim() || null : rawDepartment ?? null;

        if (!hasFullSelfProfileEdit && editingSelf) {
            const trimmedName = typeof name === "string" ? name.trim() : "";
            if (!trimmedName) {
                return NextResponse.json({ error: "Name is required" }, { status: 400 });
            }
            await sql`
                UPDATE website_user
                SET
                    name = ${trimmedName},
                    phone = COALESCE(${nextPhone}, phone)
                WHERE id = ${user_id}::uuid AND company_id = ${company_id};
            `;
        } else if (!canManageUsers && editingSelf) {
            await sql`
                UPDATE website_user
                SET
                    email = ${email},
                    name = ${name},
                    phone = COALESCE(${nextPhone}, phone),
                    archived = ${archived}
                WHERE id = ${id} AND company_id = ${company_id};
            `;
        } else {
            const updated = await sql`
                UPDATE website_user w
                SET
                    email = ${email},
                    name = ${name},
                    lead_letter = COALESCE(${lead_letter ?? null}, lead_letter),
                    phone = COALESCE(${nextPhone}, phone),
                    archived = ${archived},
                    role_id = COALESCE(${role_id ?? null}, role_id),
                    department_id = ${normalizedDepartmentId}
                WHERE w.id = ${id} AND w.company_id = ${company_id}
                    AND EXISTS (SELECT 1 FROM role r JOIN role old ON old.id = w.role_id
                        WHERE r.id = COALESCE(${role_id ?? null}::uuid, w.role_id)
                          AND r.company_id = w.company_id AND old.company_id = w.company_id
                          AND (r.id = old.id OR (lower(trim(r.name)) <> 'owner' AND lower(trim(old.name)) <> 'owner')))
                    AND NOT EXISTS (SELECT 1 FROM company c WHERE c.id = w.company_id AND c.main_admin_id = w.id AND ${archived === true})
                RETURNING w.id;
            `;
            if (!updated.length) return NextResponse.json({error:"Invalid role or user"}, {status:400});
        }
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