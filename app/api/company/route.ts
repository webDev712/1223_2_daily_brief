import { getCurrentUser } from "@/lib/auth";
import { extractGraphqlFromJwt } from "@/lib/smrtSync.mjs";
import sql from "@/lib/db";
import { invenassetConfig } from "@/lib/invenasset";
import { NextRequest, NextResponse } from "next/server";

export async function GET () {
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
                EXISTS (SELECT 1 FROM report r WHERE r.company_id = c.id AND r.archived IS NOT TRUE) AS has_reports,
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
            WITH current_owner AS (
                SELECT c.id, c.main_admin_id AS previous_id, w.role_id AS owner_role,
                       r.name AS role_name, successor.id AS next_id, successor.role_id AS previous_role,
                       sr.name AS previous_name
                FROM company c
                JOIN website_user w ON w.id = c.main_admin_id AND w.company_id = c.id
                JOIN role r ON r.id = w.role_id AND r.company_id = c.id
                JOIN website_user successor ON successor.id = COALESCE(${main_admin_id}::uuid, c.main_admin_id)
                    AND successor.company_id = c.id AND successor.archived IS NOT TRUE
                JOIN role sr ON sr.id = successor.role_id AND sr.company_id = c.id
                WHERE c.id = ${company_id} AND c.main_admin_id = ${user_id}::uuid
                FOR UPDATE OF c, w, successor
            ), exchanged AS (
                UPDATE website_user u
                SET role_id = CASE WHEN u.id = o.next_id THEN o.owner_role ELSE o.previous_role END,
                    user_role = CASE WHEN u.id = o.next_id THEN 'Owner' ELSE o.previous_name END
                FROM current_owner o
                WHERE o.role_name = 'Owner' AND o.next_id <> o.previous_id
                  AND u.company_id = o.id AND u.id IN (o.previous_id, o.next_id)
            )
            UPDATE company c
            SET name = ${name}, main_admin_id = o.next_id, logo = ${logo}, plan_id = ${plan_id}, stripe_customer_id = ${stripe_customer_id},
                smrt_api_key = COALESCE(${smrtApiKey || null}, c.smrt_api_key),
                leads_can_edit_schedule = COALESCE(${leads_can_edit_schedule ?? null}, c.leads_can_edit_schedule)
            FROM current_owner o WHERE c.id = o.id
            RETURNING c.id, c.leads_can_edit_schedule;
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