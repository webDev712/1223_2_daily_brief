import { NextRequest, NextResponse } from "next/server";
import sql from "@/lib/db";
import { IdName } from "@/lib/types";
import { getCurrentUser } from "@/lib/auth";
import { managesBriefs } from "@/lib/briefs";
import { getActionLogCategories } from "@/lib/config";
import { scheduleNotifications, type NotificationDispatchItem } from "@/lib/notifications";
import { scheduleTranslations } from "@/lib/aiClient";
import { imagePattern } from "@/lib/img";
import { clearInvenassetReconcileThrottle, formatInvenassetSupplySummary, invenassetCompanyConnection, invenassetWebhookUrl, reconcileInvenassetDailyLogs, requestInvenasset, submitInvenassetSupplyRequest } from "@/lib/invenasset";

export async function GET(request: NextRequest) {
    try{
        const user = await getCurrentUser();

        if (!user) {
            return NextResponse.json(
                { error: "Unauthorized" },
                { status: 401 }
            );
        }

        const user_id = user.id;
        const company_id = user.company_id;
        const canSeeAll = managesBriefs(user) || user.permissions.see_all_briefs === true || user.permissions.see_dashboard === true;
            
        const { searchParams } = new URL(request.url);
        const issueId = searchParams.get("issue_id") || null;
        if (issueId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(issueId)) {
            const singleRows = await sql(`
                SELECT dl.*, d.name AS d_name, u.name AS u_name,
                    au.name AS assigned_to_name,
                    COALESCE(sb.date::text, dl.date::date::text) AS brief_date,
                    COALESCE(sb.department_id, dl.department_id) AS brief_department_id
                FROM daily_log dl
                JOIN department d ON d.id = dl.department_id
                JOIN website_user u ON u.id = dl.user_id
                LEFT JOIN website_user au ON au.id = dl.assigned_to_user_id AND au.company_id = dl.company_id
                LEFT JOIN saved_brief sb ON sb.id = dl.saved_brief_id AND sb.company_id = dl.company_id
                WHERE dl.company_id = $1 AND dl.id = $2::uuid
                  AND ($3::boolean OR dl.department_id = $4::uuid OR dl.user_id = $5::uuid OR dl.assigned_to_user_id = $5::uuid)
                LIMIT 1
            `, [company_id, issueId, canSeeAll, user.department_id ?? null, user_id]);
            return NextResponse.json({ success: true, ok: true, rows: singleRows });
        }
        const fromDate = searchParams.get("fromDate") || null;
        const toDate = searchParams.get("toDate") || null;
        const status = searchParams.get("status") || null;
        const employee = searchParams.get("employee") || null;
        const department = searchParams.get("department") || null;
        const severity = searchParams.get("severity") || null;
        const category = searchParams.get("category") || null;
        const page_size = Math.max(1, Number(searchParams.get("pageSize")) || 20);
        const page = Math.max(1, Number(searchParams.get("page")) || 1);
        const sync = searchParams.get("sync") !== "false";
        const rowsOnly = searchParams.get("rows_only") === "true" || searchParams.get("rows_only") === "1";

        const filterParams = [
            company_id,
            fromDate,
            toDate,
            employee,
            department,
            status,
            severity,
            category,
            canSeeAll,
            user.department_id ?? null,
            user_id,
        ];

        const whereClause = `
            WHERE dl.company_id = $1
                AND u.company_id = $1
                AND d.id = dl.department_id
                AND u.id = dl.user_id
                AND ($2::date IS NULL OR dl.date >= $2::date)
                AND ($3::date IS NULL OR dl.date < ($3::date + INTERVAL '1 day'))
                AND ($4::uuid IS NULL OR dl.user_id = $4::uuid OR dl.assigned_to_user_id = $4::uuid)
                AND ($5::uuid IS NULL OR dl.department_id = $5::uuid)
                AND ($6::text IS NULL OR LOWER(dl.status) = LOWER($6::text))
                AND ($7::text IS NULL OR dl.severity = $7::text)
                AND ($8::text IS NULL OR dl.category = $8::text)
                AND ($9::boolean OR dl.department_id = $10::uuid OR dl.user_id = $11::uuid OR dl.assigned_to_user_id = $11::uuid)
        `;

        const kpiParams = [
            company_id,
            fromDate,
            toDate,
            employee,
            department,
            category,
            canSeeAll,
            user.department_id ?? null,
            user_id,
        ];

        const queryList = () => Promise.all([
            sql(`
                SELECT COUNT(*)
                FROM daily_log dl
                JOIN department d ON d.id = dl.department_id
                JOIN website_user u ON u.id = dl.user_id
                ${whereClause}
            `, filterParams),
            sql(`
                SELECT dl.*, d.name AS d_name, u.name AS u_name,
                    au.name AS assigned_to_name,
                    COALESCE(sb.date::text, dl.date::date::text) AS brief_date,
                    COALESCE(sb.department_id, dl.department_id) AS brief_department_id
                FROM daily_log dl
                JOIN department d ON d.id = dl.department_id
                JOIN website_user u ON u.id = dl.user_id
                LEFT JOIN website_user au ON au.id = dl.assigned_to_user_id AND au.company_id = dl.company_id
                LEFT JOIN saved_brief sb ON sb.id = dl.saved_brief_id AND sb.company_id = dl.company_id
                ${whereClause}
                ORDER BY CASE dl.status
                    WHEN 'Unset' THEN 1
                    WHEN 'In progress' THEN 2
                    WHEN 'Resolved' THEN 3
                    ELSE 4
                END, dl.date::date DESC, CASE dl.severity
                    WHEN 'High' THEN 1
                    WHEN 'Med' THEN 2
                    WHEN 'Low' THEN 3
                    ELSE 4
                END, (
                    SELECT NULLIF(item->>'created_at', '')::timestamptz
                    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(sb.findings) = 'array' THEN sb.findings ELSE '[]'::jsonb END) item
                    WHERE item->>'id' = dl.finding_id
                    LIMIT 1
                ) DESC NULLS LAST, dl.ctid DESC, d_name ASC, u_name ASC
                LIMIT $12
                OFFSET $13
            `, [...filterParams, page_size, (page - 1) * page_size]),
            sql(`
                SELECT
                    COUNT(*) FILTER (WHERE LOWER(dl.status) = 'unset')::int AS unset_count,
                    COUNT(*) FILTER (WHERE LOWER(dl.status) = 'in progress')::int AS in_progress_count,
                    COUNT(*) FILTER (WHERE LOWER(dl.status) = 'resolved')::int AS resolved_count,
                    COUNT(*) FILTER (WHERE dl.severity = 'High')::int AS high_severity_count
                FROM daily_log dl
                JOIN department d ON d.id = dl.department_id
                JOIN website_user u ON u.id = dl.user_id
                WHERE dl.company_id = $1
                    AND u.company_id = $1
                    AND d.id = dl.department_id
                    AND u.id = dl.user_id
                    AND ($2::date IS NULL OR dl.date >= $2::date)
                    AND ($3::date IS NULL OR dl.date < ($3::date + INTERVAL '1 day'))
                    AND ($4::uuid IS NULL OR dl.user_id = $4::uuid OR dl.assigned_to_user_id = $4::uuid)
                    AND ($5::uuid IS NULL OR dl.department_id = $5::uuid)
                    AND ($6::text IS NULL OR dl.category = $6::text)
                    AND ($7::boolean OR dl.department_id = $8::uuid OR dl.user_id = $9::uuid OR dl.assigned_to_user_id = $9::uuid)
            `, kpiParams)
        ]);

        const allRowsPromise = rowsOnly
            ? Promise.resolve([])
            : sql(`
                SELECT dl.*, u.name AS u_name, d.name AS d_name, au.name AS assigned_to_name
                FROM daily_log dl
                JOIN department d ON d.id = dl.department_id
                JOIN website_user u ON u.id = dl.user_id
                LEFT JOIN website_user au ON au.id = dl.assigned_to_user_id AND au.company_id = dl.company_id
                WHERE dl.company_id = $1
                    AND u.company_id = $1
                    AND ($2::boolean OR dl.department_id = $3::uuid OR dl.user_id = $4::uuid OR dl.assigned_to_user_id = $4::uuid)
            `, [company_id, canSeeAll, user.department_id ?? null, user_id]);

        const [initialList, all_rows] = await Promise.all([queryList(), allRowsPromise]);
        let [rows_count, rows, kpi_rows] = initialList;
        if (sync && await reconcileInvenassetDailyLogs(company_id, rows)) {
            [rows_count, rows, kpi_rows] = await queryList();
        }
        const kpiRow = kpi_rows[0];
        const kpiCounts = {
            unset: Number(kpiRow?.unset_count ?? 0),
            inProgress: Number(kpiRow?.in_progress_count ?? 0),
            resolved: Number(kpiRow?.resolved_count ?? 0),
            highSeverity: Number(kpiRow?.high_severity_count ?? 0),
        };
        
        const statuses = <string[]>[];
        const employees = <IdName[]>[];
        const departments = <IdName[]>[];
        const severities = <string[]>[];
        const categories = <string[]>[];
        
        all_rows.map((row: any) => {
            if (row.status)
                if (statuses.indexOf(row.status) === -1)
                    statuses.push(row.status)
            if (row.user_id && row.u_name)
                if (employees.filter((e: IdName) => e.id === row.user_id).length === 0)
                    employees.push({
                        id: row.user_id,
                        name: row.u_name,
                    })
            if (row.assigned_to_user_id && row.assigned_to_name)
                if (employees.filter((e: IdName) => e.id === row.assigned_to_user_id).length === 0)
                    employees.push({
                        id: row.assigned_to_user_id,
                        name: row.assigned_to_name,
                    })
            if (row.department_id && row.d_name)
                if (departments.filter((dep: IdName) => dep.id === row.department_id).length === 0)
                    departments.push({
                        id: row.department_id,
                        name: row.d_name,
                    })
            if (row.severity)
                if (severities.indexOf(row.severity) === -1)
                    severities.push(row.severity)
            if (row.category)
                if (categories.indexOf(row.category) === -1)
                    categories.push(row.category)
        })
        const filterArrays = {
            statuses: statuses,
            employees: employees,
            departments: departments,
            severities: severities,
            categories: categories,
        }
        return NextResponse.json({success: true, rows: rows, filterArrays: filterArrays, ok: true, count: rows_count[0]["count"], kpiCounts});
    } catch (error) {
        console.log(error);
        return NextResponse.json(
            { error: "Database error" },
            { status: 500 }
        )
    }
}

export async function POST(request: NextRequest) {
    try{
        const user = await getCurrentUser();

        if (!user) {
            return NextResponse.json(
                { error: "Unauthorized" },
                { status: 401 }
            );
        }

        const company_id = user.company_id;

        const body = await request.json();
        const hasExistingId = typeof body.id === "string" && body.id.length > 0;
        const {
            id = crypto.randomUUID(),
            date,
            user_id,
            assigned_to_user_id = null,
            department_id,
            shift,
            category,
            severity,
            text,
            status,
            actions,
            date_resolved = null,
            invenasset,
            reassign_to_author = false,
            mentioned_user_ids = [],
        } = body;

        const shouldReassignToAuthor =
            reassign_to_author === true && status !== "Resolved" && date_resolved === null;

        let finalCategory = category;
        let finalAssignedToUserId = assigned_to_user_id || null;
        let finalText = typeof text === "string" ? text : "";
        const isInvenassetSupply = !hasExistingId && (invenasset?.target === "supply" || Array.isArray(invenasset?.items));
        const isInvenassetIssue = !hasExistingId && !isInvenassetSupply && invenasset?.equipment != null;
        if (isInvenassetSupply || isInvenassetIssue) {
            if (!managesBriefs(user) && !user.permissions.update_brief && !user.permissions.edit_action_tracker) {
                return NextResponse.json({ error: "Forbidden" }, { status: 403 });
            }
            const validCategories = getActionLogCategories().map(c => c.name);
            finalCategory = validCategories.includes("Invenasset") ? "Invenasset" : category;
            const priorityMap: Record<string, number> = { Low: 1, Med: 2, High: 3 };
            const priority = priorityMap[String(severity)] ?? 1;
            let connection: { companyId: number; token: string };
            try {
                connection = await invenassetCompanyConnection(company_id);
            } catch (error: any) {
                return NextResponse.json({ error: error.status === 409 ? "invenasset_not_connected" : "invenasset_unavailable" }, { status: error.status ?? 503 });
            }
            if (isInvenassetSupply) {
                finalAssignedToUserId = null;
                try {
                    const supplyData = await submitInvenassetSupplyRequest({
                        companyId: company_id,
                        token: connection.token,
                        invenassetCompanyId: connection.companyId,
                        requestUrl: request.url,
                        sourceId: String(id),
                        warehouseId: Number(invenasset?.warehouse_id),
                        warehouseName: typeof invenasset?.warehouse_name === "string" ? invenasset.warehouse_name : "",
                        priority,
                        note: finalText.trim(),
                        requesterName: user.name ?? "",
                        requesterEmail: user.email ?? "",
                        items: Array.isArray(invenasset?.items) ? invenasset.items : [],
                    });
                    finalText = formatInvenassetSupplySummary(supplyData.warehouse_name, supplyData.requests, finalText.trim());
                } catch (error: any) {
                    const status = typeof error?.status === "number" ? error.status : 503;
                    return NextResponse.json({ error: error?.message || "invenasset_unavailable" }, { status });
                }
            } else {
                const description = finalText.trim();
                const equipment = Number(invenasset.equipment);
                const issueType = Number(invenasset.type);
                if (!description || !Number.isInteger(equipment) || equipment <= 0 || !Number.isInteger(issueType) || issueType <= 0) {
                    return NextResponse.json({ error: "invalid_value" }, { status: 400 });
                }
                if (finalAssignedToUserId) {
                    const assigneeRows = await sql`
                        SELECT id FROM website_user WHERE id = ${finalAssignedToUserId} AND company_id = ${company_id} AND archived IS NOT TRUE
                    `;
                    if (!assigneeRows.length) {
                        return NextResponse.json({ error: "invalid_value" }, { status: 400 });
                    }
                }
                const { response, data } = await requestInvenasset({
                    action: "issue.create",
                    source_id: String(id),
                    description,
                    equipment,
                    type: issueType,
                    priority,
                    assignees: invenasset.assignee ? [Number(invenasset.assignee)] : [],
                    webhook_url: invenassetWebhookUrl(request.url, company_id),
                }, connection.token);
                if (!response.ok || !data.success || !Number.isInteger(data.request_id) || data.company_id !== connection.companyId) {
                    return NextResponse.json({ error: "invenasset_unavailable" }, { status: 503 });
                }
            }
        }
        
        const [savedResult] = await sql`
            WITH previous AS MATERIALIZED (
                SELECT
                    id,
                    user_id,
                    assigned_to_user_id,
                    status,
                    COALESCE(jsonb_array_length(CASE WHEN jsonb_typeof(actions) = 'array' THEN actions ELSE '[]'::jsonb END), 0) AS prev_actions_count
                FROM daily_log
                WHERE id = ${id} AND company_id = ${company_id}
                FOR UPDATE
            ), saved AS (
            INSERT INTO daily_log (
                id,
                date,
                user_id,
                assigned_to_user_id,
                department_id,
                shift,
                category,
                severity,
                text,
                status,
                actions,
                date_resolved,
                company_id
            )
            VALUES (
                COALESCE((SELECT id FROM previous), ${id}),
                ${date},
                ${user_id || user.id},
                ${finalAssignedToUserId},
                ${department_id},
                ${shift},
                ${finalCategory},
                ${severity},
                ${finalText},
                ${status},
                ${JSON.stringify(actions ?? [])},
                ${(status === 'Resolved' || date_resolved !== null) ? date_resolved : null},
                ${company_id}
            )
            ON CONFLICT (id)
            DO UPDATE SET
                date = ${date},
                user_id = CASE WHEN daily_log.finding_id IS NOT NULL THEN daily_log.user_id ELSE ${user_id || user.id} END,
                assigned_to_user_id = CASE WHEN ${shouldReassignToAuthor}::boolean THEN daily_log.user_id ELSE ${finalAssignedToUserId} END,
                department_id = ${department_id},
                shift = ${shift},
                category = ${finalCategory},
                severity = ${severity},
                text = ${finalText},
                status = ${date_resolved !== null ? 'Resolved' : status},
                actions = ${JSON.stringify(actions ?? [])},
                date_resolved = ${status === 'Resolved' || date_resolved !== null ? date_resolved : null}
            WHERE daily_log.company_id = ${company_id}
            RETURNING id, user_id, assigned_to_user_id, status, category, severity, text
            )
            SELECT
                s.id,
                s.user_id,
                s.assigned_to_user_id,
                s.status,
                s.category,
                s.severity,
                s.text,
                (SELECT id FROM previous) IS NOT NULL AS had_previous,
                (SELECT assigned_to_user_id FROM previous) AS prev_assigned_to_user_id,
                (SELECT status FROM previous) AS prev_status,
                COALESCE((SELECT prev_actions_count FROM previous), 0) AS prev_actions_count
            FROM saved s;
        `;

        const savedId = String(savedResult?.id ?? id);
        const ownerUserId: string | null = savedResult?.user_id ? String(savedResult.user_id) : null;
        const currentAssigneeId: string | null = savedResult?.assigned_to_user_id ? String(savedResult.assigned_to_user_id) : null;
        const prevAssigneeId: string | null = savedResult?.prev_assigned_to_user_id ? String(savedResult.prev_assigned_to_user_id) : null;
        const hadPrevious = Boolean(savedResult?.had_previous);
        const prevStatus: string | null = savedResult?.prev_status ? String(savedResult.prev_status) : null;
        const prevActionsCount = Number(savedResult?.prev_actions_count ?? 0);
        const actionsArray = Array.isArray(actions) ? actions : [];
        const assignedChanged = currentAssigneeId && currentAssigneeId !== prevAssigneeId;
        const assignedToNotify = assignedChanged ? currentAssigneeId : null;
        const issueUrl = `/action-tracker?issue_id=${encodeURIComponent(savedId)}`;
        const shortIssue = finalText.length > 180 ? `${finalText.slice(0, 177)}...` : finalText;
        const notifications: NotificationDispatchItem[] = [];

        if (assignedToNotify && assignedToNotify !== user.id && !shouldReassignToAuthor) {
            notifications.push({
                eventKey: "at_assigned",
                recipientUserIds: [assignedToNotify],
                actorUserId: user.id,
                title: `Assigned as Responsible (${severity})`,
                body: `${user.name} assigned an Action Tracker issue to you: ${shortIssue}`,
                emailSubject: `Daily Brief | Assigned as Responsible (${finalCategory}, ${severity})`,
                ctaLabel: "Open Issue",
                url: issueUrl,
                tone: severity === "High" ? "danger" : "warning",
                details: [
                    { label: "Category", value: String(finalCategory ?? "") },
                    { label: "Priority", value: String(severity ?? "") },
                    { label: "Status", value: String(savedResult?.status ?? status ?? "") },
                    { label: "Assigned by", value: user.name },
                ],
                chat: {
                    fromUserId: user.id,
                    text: `INFO: ${user.name} assigned you as Responsible in Action Tracker (${finalCategory}, ${severity}): "${shortIssue}" ${issueUrl}`,
                },
                localized: {
                    en: {
                        title: `Assigned as Responsible (${severity})`,
                        body: `${user.name} assigned an Action Tracker issue to you: ${shortIssue}`,
                        ctaLabel: "Open Issue",
                    },
                    es: {
                        title: `Asignado como responsable (${severity})`,
                        body: `${user.name} te asignó un caso en Action Tracker: ${shortIssue}`,
                        ctaLabel: "Ver caso",
                    },
                },
            });
        }

        if (!hadPrevious && ownerUserId && ownerUserId !== user.id && ownerUserId !== assignedToNotify) {
            notifications.push({
                eventKey: "at_owner_assigned",
                recipientUserIds: [ownerUserId],
                actorUserId: user.id,
                title: `You are listed as Issue Owner`,
                body: `${user.name} created an Action Tracker issue with you as owner: ${shortIssue}`,
                emailSubject: `Daily Brief | New Action Tracker issue (${finalCategory})`,
                ctaLabel: "Open Issue",
                url: issueUrl,
                details: [
                    { label: "Category", value: String(finalCategory ?? "") },
                    { label: "Priority", value: String(severity ?? "") },
                    { label: "Created by", value: user.name },
                ],
                chat: {
                    fromUserId: user.id,
                    text: `INFO: ${user.name} listed you as owner of an Action Tracker issue: "${shortIssue}" ${issueUrl}`,
                },
                localized: {
                    en: {
                        title: `You are listed as Issue Owner`,
                        body: `${user.name} created an Action Tracker issue with you as owner: ${shortIssue}`,
                        ctaLabel: "Open Issue",
                    },
                    es: {
                        title: `Te asignaron como autor del caso`,
                        body: `${user.name} creó un caso en Action Tracker contigo como autor: ${shortIssue}`,
                        ctaLabel: "Ver caso",
                    },
                },
            });
        }

        const hasNewActions = hadPrevious && actionsArray.length > prevActionsCount;
        const latestAction = hasNewActions ? actionsArray[actionsArray.length - 1] : null;
        const latestActionText = typeof latestAction?.text === "string"
            ? latestAction.text.replace(imagePattern, "").trim() || "Added an image"
            : "";

        if (shouldReassignToAuthor && ownerUserId && ownerUserId !== user.id) {
            notifications.push({
                eventKey: "at_reassigned_to_author",
                recipientUserIds: [ownerUserId],
                actorUserId: user.id,
                title: `Issue reassigned back to you`,
                body: `${user.name} reassigned "${shortIssue}" back to you${latestActionText ? `: ${latestActionText}` : ""}.`,
                emailSubject: `Daily Brief | Action Tracker issue reassigned to you`,
                ctaLabel: "Review Issue",
                url: issueUrl,
                tone: "warning",
                details: [
                    { label: "Issue", value: shortIssue },
                    ...(latestActionText ? [{ label: "Comment", value: latestActionText }] : []),
                    { label: "From", value: user.name },
                ],
                chat: {
                    fromUserId: user.id,
                    text: `INFO: ${user.name} reassigned issue "${shortIssue}" back to you${latestActionText ? `: ${latestActionText}` : ""}. ${issueUrl}`,
                },
                localized: {
                    en: {
                        title: `Issue reassigned back to you`,
                        body: `${user.name} reassigned "${shortIssue}" back to you${latestActionText ? `: ${latestActionText}` : ""}.`,
                        ctaLabel: "Review Issue",
                    },
                    es: {
                        title: `Caso reasignado de vuelta a ti`,
                        body: `${user.name} te reasignó el caso "${shortIssue}"${latestActionText ? `: ${latestActionText}` : ""}.`,
                        ctaLabel: "Revisar caso",
                    },
                },
            });
        }

        if (hasNewActions) {
            const commentRecipients = [ownerUserId, currentAssigneeId].filter((uid): uid is string =>
                Boolean(uid) && uid !== user.id && !(shouldReassignToAuthor && uid === ownerUserId)
            );
            if (commentRecipients.length) {
                notifications.push({
                    eventKey: "at_comment",
                    recipientUserIds: commentRecipients,
                    actorUserId: user.id,
                    title: `New update on Action Tracker issue`,
                    body: `${user.name} commented on "${shortIssue}": ${latestActionText}`,
                    emailSubject: `Daily Brief | New update in Action Tracker`,
                    ctaLabel: "Open Issue",
                    url: issueUrl,
                    tag: `at_comment:${savedId}`,
                    emailCooldownKey: `at_comment:${savedId}`,
                    emailCooldownMinutes: 5,
                    details: [
                        { label: "Issue", value: shortIssue },
                        { label: "Update", value: latestActionText },
                        { label: "By", value: user.name },
                    ],
                    chat: {
                        fromUserId: user.id,
                        text: `INFO: ${user.name} added an update to "${shortIssue}": ${latestActionText} ${issueUrl}`,
                    },
                    localized: {
                        en: {
                            title: `New update on Action Tracker issue`,
                            body: `${user.name} commented on "${shortIssue}": ${latestActionText}`,
                            ctaLabel: "Open Issue",
                        },
                        es: {
                            title: `Nuevo comentario en Action Tracker`,
                            body: `${user.name} comentó en "${shortIssue}": ${latestActionText}`,
                            ctaLabel: "Ver caso",
                        },
                    },
                });
            }
        }

        if (hadPrevious && prevStatus !== "Resolved" && savedResult?.status === "Resolved") {
            const resolvedRecipients = [ownerUserId, currentAssigneeId].filter((uid): uid is string => Boolean(uid) && uid !== user.id);
            if (resolvedRecipients.length) {
                notifications.push({
                    eventKey: "at_status_resolved",
                    recipientUserIds: resolvedRecipients,
                    actorUserId: user.id,
                    title: `Action Tracker issue resolved`,
                    body: `${user.name} marked "${shortIssue}" as Resolved.`,
                    emailSubject: `Daily Brief | Issue resolved (${finalCategory})`,
                    ctaLabel: "View Issue",
                    url: issueUrl,
                    tone: "success",
                    details: [
                        { label: "Issue", value: shortIssue },
                        { label: "Category", value: String(finalCategory ?? "") },
                        { label: "Resolved by", value: user.name },
                    ],
                    localized: {
                        en: {
                            title: `Action Tracker issue resolved`,
                            body: `${user.name} marked "${shortIssue}" as Resolved.`,
                            ctaLabel: "View Issue",
                        },
                        es: {
                            title: `Caso resuelto en Action Tracker`,
                            body: `${user.name} marcó "${shortIssue}" como Resuelto.`,
                            ctaLabel: "Ver caso",
                        },
                    },
                });
            }
        }

        const mentionIds: string[] = Array.isArray(mentioned_user_ids)
            ? [...new Set(mentioned_user_ids.filter((uid: unknown): uid is string =>
                typeof uid === "string" && uid !== user.id && uid !== assignedToNotify
            ))]
            : [];
        if (mentionIds.length) {
            notifications.push({
                eventKey: "mention_action_tracker",
                recipientUserIds: mentionIds,
                actorUserId: user.id,
                title: `${user.name} mentioned you in Action Tracker`,
                body: shortIssue,
                emailSubject: `Daily Brief | ${user.name} mentioned you in Action Tracker`,
                ctaLabel: "Open Issue",
                url: issueUrl,
                details: [
                    { label: "Category", value: String(finalCategory ?? "") },
                    { label: "Priority", value: String(severity ?? "") },
                    { label: "Mentioned by", value: user.name },
                ],
                chat: {
                    fromUserId: user.id,
                    text: `INFO: ${user.name} mentioned you in Action Tracker: "${shortIssue}" ${issueUrl}`,
                },
                localized: {
                    en: {
                        title: `${user.name} mentioned you in Action Tracker`,
                        body: shortIssue,
                        ctaLabel: "Open Issue",
                    },
                    es: {
                        title: `${user.name} te mencionó en Action Tracker`,
                        body: shortIssue,
                        ctaLabel: "Ver caso",
                    },
                },
            });
        }

        if (notifications.length) {
            scheduleNotifications(company_id, notifications);
        }
        if (isInvenassetSupply || isInvenassetIssue) {
            clearInvenassetReconcileThrottle(company_id);
        }
        const actionTexts = Array.isArray(actions)
            ? actions.map((item: any) =>
                typeof item?.text === "string" ? item.text.replace(imagePattern, "") : ""
            )
            : [];
        scheduleTranslations(company_id, [finalText, ...actionTexts]);
        return NextResponse.json({success: true, id: savedId, assigned_to_notify: assignedToNotify})
    } catch (error) {
        console.log(error);
        return NextResponse.json(
            { error: "Database error" },
            { status: 500 }
        )
    }
}

export async function DELETE(request: NextRequest) {
    try{
        const user = await getCurrentUser();

        if (!user) {
            return NextResponse.json(
                { error: "Unauthorized" },
                { status: 401 }
            );
        }

        const company_id = user.company_id;

        const body = await request.json();
        const { id } = body;
        
        await sql`
            DELETE FROM daily_log
            WHERE id = ${id}
                AND company_id = ${company_id};
        `
        return NextResponse.json({success: true})
    } catch (error) {
        console.log(error);
        return NextResponse.json(
            { error: "Database error" },
            { status: 500 }
        )
    }
}