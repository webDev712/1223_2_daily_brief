import { auth } from "@/auth";
import { extractGraphqlFromJwt } from "@/lib/smrtSync.mjs";
import sql from "@/lib/db";
import { invenassetConfig } from "@/lib/invenasset";
import { NextRequest, NextResponse } from "next/server";

export async function GET () {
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
        const permissions = session.user.permissions;
        
        const rows = await sql`
            SELECT 
                c.id,
                c.name,
                c.main_admin_id,
                c.timezone,
                c.logo,
                c.plan_id,
                c.stripe_customer_id,
                c.created_at,
                c.colors,
                c.leads_can_edit_schedule,
                u.name AS admin_name,
                p.name AS plan_name,
                EXISTS (
                    SELECT 1 FROM invenasset_connection ic
                    WHERE ic.company_id = c.id
                        AND ic.issuer = ${invenassetConfig().issuer}
                        AND ic.expires_at > NOW()
                ) AS invenasset_connected
            FROM company c, website_user u, plan p
            WHERE c.id = ${company_id}
                AND c.main_admin_id = u.id
                AND p.id = c.plan_id;
        `

        return NextResponse.json(rows);
    }
    catch (error) {
        console.log(error);
        return NextResponse.json(
            { error: "Database error" },
            { status: 500 }
        )
    }
}


export async function PATCH (request: NextRequest) {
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
        const permissions = session.user.permissions;
        
        const body = await request.json();
        const {
            name,
            main_admin_id,
            logo,
            plan_id,
            stripe_customer_id,
            smrt_api_key,
            leads_can_edit_schedule,
        } = body;
        if (leads_can_edit_schedule !== undefined && typeof leads_can_edit_schedule !== "boolean") {
            return NextResponse.json({ error: "Invalid leads_can_edit_schedule" }, { status: 400 });
        }
        const smrtApiKey = typeof smrt_api_key === "string" ? smrt_api_key.trim() : "";
        if (smrtApiKey && !extractGraphqlFromJwt(smrtApiKey)) {
            return NextResponse.json({ error: "Invalid SMRT API key" }, { status: 400 });
        }

        if (name === undefined && main_admin_id === undefined && logo === undefined && plan_id === undefined && stripe_customer_id === undefined) {
            const rows = await sql`
                UPDATE company c
                SET smrt_api_key = COALESCE(${smrtApiKey || null}, c.smrt_api_key),
                    leads_can_edit_schedule = COALESCE(${leads_can_edit_schedule ?? null}, c.leads_can_edit_schedule)
                FROM website_user w
                JOIN role r ON r.id = w.role_id AND r.company_id = w.company_id
                WHERE c.id = ${company_id}
                    AND w.id = ${user_id}::uuid
                    AND w.company_id = c.id
                    AND w.archived = false
                    AND (
                        c.main_admin_id = w.id
                        OR LOWER(r.name) = 'manager'
                        OR COALESCE((r.permissions->>'manage_configuration')::boolean, false)
                        OR COALESCE((r.permissions->>'edit_app_settings')::boolean, false)
                        OR COALESCE((r.permissions->>'reasign_reports')::boolean, false)
                        OR (COALESCE((r.permissions->>'see_all_briefs')::boolean, false) AND COALESCE((r.permissions->>'update_brief')::boolean, false))
                    )
                RETURNING c.id, c.leads_can_edit_schedule;
            `
            if (!rows.length) {
                return NextResponse.json({ error: "Forbidden" }, { status: 403 });
            }
            return NextResponse.json(rows);
        }

        const rows = await sql`
            UPDATE company 
            SET name = ${name}, main_admin_id = ${main_admin_id}, logo = ${logo}, plan_id = ${plan_id}, stripe_customer_id = ${stripe_customer_id},
                smrt_api_key = COALESCE(${smrtApiKey || null}, smrt_api_key),
                leads_can_edit_schedule = COALESCE(${leads_can_edit_schedule ?? null}, leads_can_edit_schedule)
            WHERE id = ${company_id} AND main_admin_id = ${user_id}::uuid
            RETURNING id, leads_can_edit_schedule;
        `

        if (!rows.length) {
            return NextResponse.json({ error: "Only the company owner can change company settings" }, { status: 403 });
        }

        return NextResponse.json(rows);
    }
    catch (error) {
        console.log(error);
        return NextResponse.json(
            { error: "Database error" },
            { status: 500 }
        )
    }
}