import { NextResponse } from "next/server";
import { pool } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { beforeCheckTime, companyDate } from "@/lib/date";
import { getBriefs, managesBriefs, syncTimeOffAssignments } from "@/lib/briefs";
import { getActionLogCategories } from "@/lib/config";
import {
    ensureNotificationSchema,
    getCompanyManagerIds,
    getDepartmentLeadIds,
    scheduleNotifications,
    type NotificationDispatchItem,
} from "@/lib/notifications";
import { isTargetValueOutOfRange } from "@/lib/notificationEvents";
import { scheduleTranslations } from "@/lib/aiClient";
import { clearInvenassetReconcileThrottle, formatInvenassetMaintenanceText, formatInvenassetSupplySummary, invenassetCompanyConnection, invenassetWebhookUrl, requestInvenasset, submitInvenassetSupplyRequest } from "@/lib/invenasset";
import { InvenassetMaintenanceStep } from "@/lib/types";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function resolveTaskAssignee(client: any, rawValue: unknown, companyId: string): Promise<string | null> {
    const raw = typeof rawValue === "string" ? rawValue.trim() : "";
    if (!raw) return null;
    if (!UUID_RE.test(raw)) throw Object.assign(new Error("invalid_value"), { status: 400 });
    const assignee = await client.query(
        "SELECT id FROM website_user WHERE id = $1 AND company_id = $2 AND archived IS NOT TRUE",
        [raw, companyId]
    );
    if (!assignee.rows.length) throw Object.assign(new Error("invalid_value"), { status: 400 });
    return assignee.rows[0].id;
}

function buildTaskAssignedNotification(params: {
    briefId: number | string;
    briefDate: string;
    departmentId: string;
    departmentName: string;
    taskId: string;
    taskText: string;
    taskType: string;
    actorId: string;
    actorName: string;
    assigneeId: string;
}): NotificationDispatchItem {
    const deptName = String(params.departmentName || "Department");
    const trimmedText = params.taskText.trim();
    const shortText = trimmedText.length > 220 ? `${trimmedText.slice(0, 217)}...` : trimmedText;
    const briefDateParam = params.briefDate ? `&date=${params.briefDate.split("-").reverse().join("-")}` : "";
    const taskUrl = `/daily-brief?brief_id=${params.briefId}&task_id=${encodeURIComponent(params.taskId)}${briefDateParam}&department_id=${params.departmentId}`;
    return {
        eventKey: "task_assigned",
        recipientUserIds: [params.assigneeId],
        actorUserId: params.actorId,
        title: `Task assigned (${deptName})`,
        body: `${params.actorName} assigned a task to you in ${deptName}: ${shortText}`,
        emailSubject: `Daily Brief | Task assigned in ${deptName}`,
        ctaLabel: "Open Daily Brief",
        url: taskUrl,
        details: [
            { label: "Department", value: deptName },
            { label: "Date", value: String(params.briefDate) },
            { label: "Type", value: params.taskType },
            { label: "Assigned by", value: params.actorName },
        ],
        chat: {
            fromUserId: params.actorId,
            text: `INFO: ${params.actorName} assigned a task to you (${deptName}, ${params.briefDate}): "${shortText}" ${taskUrl}`,
        },
        localized: {
            en: {
                title: `Task assigned (${deptName})`,
                body: `${params.actorName} assigned a task to you in ${deptName}: ${shortText}`,
                emailSubject: `Daily Brief | Task assigned in ${deptName}`,
                ctaLabel: "Open Daily Brief",
            },
            es: {
                title: `Tarea asignada (${deptName})`,
                body: `${params.actorName} te asignó una tarea en ${deptName}: ${shortText}`,
                emailSubject: `Daily Brief | Tarea asignada en ${deptName}`,
                ctaLabel: "Abrir Daily Brief",
            },
        },
    };
}

export async function POST(request: Request) {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const body = await request.json();
    const { id, action } = body;
    const client = await pool.connect();
    let inTransaction = false;
    try {
        const pendingNotifications: NotificationDispatchItem[] = [];
        let highSeverityFindingAlert: { departmentId: string; departmentName: string; description: string; url: string; findingId: string; excludeIds: string[] } | null = null;
        let outOfRangeAlert: { reportId: number; departmentId: string; departmentName: string; reportName: string; value: string; targetFrom: number | null; targetTo: number | null; url: string } | null = null;
        const textsToTranslate: string[] = [];
        let preparedInvenassetUndo: { deleted?: boolean; nextPayload: Record<string, any> } | null = null;
        let preparedInvenassetComplete: { deleted?: boolean; finalText: string; nextPayload: Record<string, any> } | null = null;
        let preparedInvenassetFinding: {
            invenasset: Record<string, unknown>;
            description: string;
            actionText: string;
            category: string | undefined;
            assignedToUserId: string | null;
        } | null = null;
        if (action === "finding") {
            const f = body.finding ?? {};
            const isInvenassetSupply = f.invenasset?.target === "supply" || Array.isArray(f.invenasset?.items);
            const rawDescription = typeof f.description === "string" ? f.description.trim() : "";
            if (!rawDescription && !isInvenassetSupply) {
                throw Object.assign(new Error("finding_description_required"), { status: 400 });
            }
            if (!f.id || !["info", "moderate", "high"].includes(f.type)) {
                throw Object.assign(new Error("invalid_value"), { status: 400 });
            }
            const sendToTracker = f.send_to_action_tracker === true || isInvenassetSupply;
            if (sendToTracker) {
                const validCategories = getActionLogCategories().map(c => c.name);
                if (!isInvenassetSupply && !validCategories.includes(f.category)) {
                    throw Object.assign(new Error("invalid_value"), { status: 400 });
                }
                const category = isInvenassetSupply ? (validCategories.includes("Invenasset") ? "Invenasset" : f.category) : f.category;
                if (isInvenassetSupply || category === "Invenasset" || f.invenasset?.equipment != null) {
                    const preBriefRes = await client.query(
                        "SELECT id, department_id, is_department_journal, freezed, date::text AS date, findings FROM saved_brief WHERE id = $1 AND company_id = $2",
                        [id, user.company_id]
                    );
                    const preB = preBriefRes.rows[0];
                    if (!preB) throw Object.assign(new Error("Not found"), { status: 404 });
                    if (!preB.is_department_journal || preB.freezed || preB.date !== companyDate(user.timezone)) {
                        throw Object.assign(new Error("brief_read_only"), { status: 409 });
                    }
                    const preManager = managesBriefs(user);
                    const preDuties = await client.query("SELECT user_id FROM brief_duty WHERE saved_brief_id = $1 AND user_id = $2 AND ended_at IS NULL", [id, user.id]);
                    if (!preDuties.rows.length && !preManager) {
                        throw Object.assign(new Error("Forbidden"), { status: 403 });
                    }
                    const preDepartmentEditor = preManager || (user.department_id === preB.department_id && user.permissions.update_brief);
                    const preBriefEditor = preDepartmentEditor || (preDuties.rows.length > 0 && user.permissions.update_brief);
                    if (!preBriefEditor) throw Object.assign(new Error("Forbidden"), { status: 403 });

                    if ((preB.findings ?? []).some((finding: { id?: string }) => finding.id === String(f.id))) {
                        const briefs = await getBriefs(user, { id });
                        return NextResponse.json({ success: true, brief: briefs[0] });
                    }

                    let assignedToUserId: string | null = null;
                    if (f.assigned_to_user_id && !isInvenassetSupply) {
                        const assignee = await client.query(
                            "SELECT id FROM website_user WHERE id = $1 AND company_id = $2 AND archived IS NOT TRUE",
                            [f.assigned_to_user_id, user.company_id]
                        );
                        if (!assignee.rows.length) {
                            throw Object.assign(new Error("invalid_value"), { status: 400 });
                        }
                        assignedToUserId = assignee.rows[0].id;
                    }

                    const connection = await invenassetCompanyConnection(user.company_id);
                    if (isInvenassetSupply) {
                        const supplyData = await submitInvenassetSupplyRequest({
                            companyId: user.company_id,
                            token: connection.token,
                            invenassetCompanyId: connection.companyId,
                            requestUrl: request.url,
                            sourceId: String(f.id),
                            warehouseId: Number(f.invenasset?.warehouse_id),
                            warehouseName: typeof f.invenasset?.warehouse_name === "string" ? f.invenasset.warehouse_name : "",
                            priority: { info: 1, moderate: 2, high: 3 }[f.type as "info" | "moderate" | "high"],
                            note: rawDescription,
                            requesterName: user.name ?? "",
                            requesterEmail: user.email ?? "",
                            items: Array.isArray(f.invenasset?.items) ? f.invenasset.items : [],
                        });
                        preparedInvenassetFinding = {
                            invenasset: supplyData,
                            description: rawDescription || formatInvenassetSupplySummary(supplyData.warehouse_name, supplyData.requests),
                            actionText: formatInvenassetSupplySummary(supplyData.warehouse_name, supplyData.requests, rawDescription),
                            category,
                            assignedToUserId,
                        };
                    } else {
                        const { response, data } = await requestInvenasset({
                            action: "issue.create",
                            source_id: String(f.id),
                            description: rawDescription,
                            equipment: f.invenasset?.equipment,
                            type: f.invenasset?.type,
                            priority: { info: 1, moderate: 2, high: 3 }[f.type as "info" | "moderate" | "high"],
                            assignees: f.invenasset?.assignee ? [Number(f.invenasset.assignee)] : [],
                            webhook_url: invenassetWebhookUrl(request.url, user.company_id),
                        }, connection.token);
                        if (!response.ok || !data.success || !Number.isInteger(data.request_id) || data.company_id !== connection.companyId) {
                            throw Object.assign(new Error("invenasset_unavailable"), { status: 503 });
                        }
                        preparedInvenassetFinding = {
                            invenasset: {
                                company_id: data.company_id,
                                request_id: data.request_id,
                                equipment_name: typeof f.invenasset?.equipment_name === "string" ? f.invenasset.equipment_name : "",
                                status: "Open",
                            },
                            description: rawDescription,
                            actionText: rawDescription,
                            category,
                            assignedToUserId,
                        };
                    }
                }
            }
        }
        if (action === "complete" || action === "undo") {
            const preBriefRes = await client.query("SELECT id, department_id, is_department_journal, freezed, date::text AS date FROM saved_brief WHERE id = $1 AND company_id = $2", [id, user.company_id]);
            const preB = preBriefRes.rows[0];
            if (!preB) throw Object.assign(new Error("Not found"), { status: 404 });
            if (!preB.is_department_journal || preB.freezed || preB.date !== companyDate(user.timezone)) {
                throw Object.assign(new Error("brief_read_only"), { status: 409 });
            }
            const preManager = managesBriefs(user);
            const preDuties = await client.query("SELECT user_id FROM brief_duty WHERE saved_brief_id = $1 AND user_id = $2 AND ended_at IS NULL", [id, user.id]);
            if (!preDuties.rows.length && !preManager) {
                throw Object.assign(new Error("Forbidden"), { status: 403 });
            }
            const preReportRes = await client.query(`
                SELECT * FROM saved_report WHERE saved_brief_id = $1
                    AND company_id = $2 AND cancelled_at IS NULL AND id = $3
            `, [id, user.company_id, body.report_id]);
            const preR = preReportRes.rows[0];
            if (!preR) throw Object.assign(new Error("Not found"), { status: 404 });
            const preOwn = preR.holder_id === user.id && user.permissions.update_brief;
            if (!preOwn && !preManager) throw Object.assign(new Error("Forbidden"), { status: 403 });

            if (preR.external_source === "invenasset") {
                const payload = preR.external_payload ?? {};
                if (action === "undo") {
                    if (!preR.checked) throw Object.assign(new Error("report_changed"), { status: 409 });
                    const connection = await invenassetCompanyConnection(user.company_id);
                    const { response, data } = await requestInvenasset({
                        action: "maintenance.reopen",
                        task_id: Number(payload.task_id ?? 0),
                        request_id: Number(payload.request_id ?? 0),
                        date: preB.date,
                        timezone: user.timezone,
                        actor_email: user.email ?? "",
                    }, connection.token);
                    const deletedRemotely = data?.deleted === true;
                    const validUndo = (response.ok && data?.success && data.company_id === connection.companyId)
                        || (response.status === 404 && deletedRemotely);
                    if (!validUndo) {
                        throw Object.assign(new Error("invenasset_unavailable"), { status: 503 });
                    }
                    const steps: InvenassetMaintenanceStep[] = Array.isArray(payload.steps)
                        ? payload.steps.map((s: any) => ({ ...s, completed: false }))
                        : [];
                    preparedInvenassetUndo = {
                        deleted: deletedRemotely,
                        nextPayload: {
                            ...payload,
                            request_id: data.request_id ?? payload.request_id ?? null,
                            status: 0,
                            steps,
                        },
                    };
                } else {
                    if (preR.checked) throw Object.assign(new Error("report_completed"), { status: 409 });
                    const text = body.text;
                    if (typeof text !== "string") throw Object.assign(new Error("invalid_value"), { status: 400 });
                    const metric = (preR.metric ?? "No Metric").toLowerCase();
                    if (metric !== "no metric" && !text.trim()) {
                        throw Object.assign(new Error("input_report_value_first"), { status: 400 });
                    }
                    if (text && (metric === "metric" || metric === "count") && !Number.isFinite(Number(text))) {
                        throw Object.assign(new Error("invalid_value"), { status: 400 });
                    }
                    const steps: InvenassetMaintenanceStep[] = Array.isArray(payload.steps) ? payload.steps : [];
                    const rawStepValues: Record<string, unknown> = (body.step_values && typeof body.step_values === "object")
                        ? body.step_values
                        : {};
                    const nextValues: Record<string, string> = {};
                    const stepsToSend: { step_id: number; value?: string }[] = [];

                    if (steps.length > 1) {
                        for (const step of steps) {
                            const sid = Number(step.step_id);
                            if (Number(step.meter_id) > 0) {
                                const raw = rawStepValues[String(sid)] ?? step.value ?? "";
                                const valStr = typeof raw === "number" ? String(raw) : (typeof raw === "string" ? raw.trim() : "");
                                if (!valStr) {
                                    throw Object.assign(new Error("input_report_value_first"), { status: 400 });
                                }
                                if (!Number.isFinite(Number(valStr))) {
                                    throw Object.assign(new Error("invalid_value"), { status: 400 });
                                }
                                nextValues[String(sid)] = valStr;
                                stepsToSend.push({ step_id: sid, value: valStr });
                            } else {
                                stepsToSend.push({ step_id: sid });
                            }
                        }
                    } else if (steps.length === 1) {
                        const step = steps[0];
                        const sid = Number(step.step_id);
                        if (Number(step.meter_id) > 0) {
                            const valStr = text.trim();
                            if (!valStr) throw Object.assign(new Error("input_report_value_first"), { status: 400 });
                            if (!Number.isFinite(Number(valStr))) throw Object.assign(new Error("invalid_value"), { status: 400 });
                            nextValues[String(sid)] = valStr;
                            stepsToSend.push({ step_id: sid, value: valStr });
                        } else {
                            stepsToSend.push({ step_id: sid });
                        }
                    }

                    const connection = await invenassetCompanyConnection(user.company_id);
                    const { response, data } = await requestInvenasset({
                        action: "maintenance.complete",
                        task_id: Number(payload.task_id ?? 0),
                        request_id: Number(payload.request_id ?? 0),
                        schedule_date: Number(payload.schedule_date ?? 0),
                        date: preB.date,
                        timezone: user.timezone,
                        actor_email: user.email ?? "",
                        steps: stepsToSend,
                    }, connection.token);
                    if (response.status === 404 && data?.deleted === true) {
                        preparedInvenassetComplete = {
                            deleted: true,
                            finalText: "",
                            nextPayload: payload,
                        };
                    } else if (!response.ok || !data?.success || data.company_id !== connection.companyId) {
                        throw Object.assign(new Error("invenasset_unavailable"), { status: 503 });
                    } else {
                        const nextSteps = steps.map(s => ({
                            ...s,
                            completed: true,
                            value: Number(s.meter_id) > 0 ? (nextValues[String(s.step_id)] ?? s.value ?? null) : s.value ?? null,
                        }));
                        const finalText = steps.length > 1
                            ? (formatInvenassetMaintenanceText(nextSteps, nextValues) || text)
                            : text;
                        preparedInvenassetComplete = {
                            finalText,
                            nextPayload: {
                                ...payload,
                                request_id: data.request_id ?? payload.request_id ?? null,
                                status: 4,
                                steps: nextSteps,
                            },
                        };
                    }
                }
            }
        }

        await ensureNotificationSchema();
        await client.query("BEGIN");
        inTransaction = true;
        await client.query("SELECT id FROM company WHERE id = $1 FOR UPDATE", [user.company_id]);
        const rows = await client.query(
            "SELECT b.*, b.date::text AS date, (SELECT name FROM department WHERE id = b.department_id) AS department_name FROM saved_brief b WHERE b.id = $1 AND b.company_id = $2 FOR UPDATE",
            [id, user.company_id]
        );
        const b = rows.rows[0];
        const manager = managesBriefs(user);
        if (!b) throw Object.assign(new Error("Not found"), { status: 404 });
        if (!b.is_department_journal || b.freezed || b.date !== companyDate(user.timezone)) {
            throw Object.assign(new Error("brief_read_only"), { status: 409 });
        }
        const duties = await client.query("SELECT user_id FROM brief_duty WHERE saved_brief_id = $1 AND user_id = $2 AND ended_at IS NULL", [id, user.id]);
        if (!duties.rows.length && !(manager && [
            "take", "withdraw", "reassign", "value", "complete", "undo", "submit",
            "finding", "edit_finding", "delete_finding", "add_task", "task", "delete_task", "shift", "driving",
            "add_cover", "cover_driver", "update_cover", "remove_cover", "transfer", "remove_transfer"
        ].includes(action))) {
            throw Object.assign(new Error("Forbidden"), { status: 403 });
        }
        const departmentEditor = manager || (user.department_id === b.department_id && user.permissions.update_brief);
        const briefEditor = departmentEditor || (duties.rows.length > 0 && user.permissions.update_brief);
        const reportActions = ["take", "withdraw", "reassign", "value", "complete", "undo", "transfer", "remove_transfer"];

        if (reportActions.includes(action)) {
            const reports = await client.query(`
                SELECT * FROM saved_report WHERE saved_brief_id = $1
                    AND company_id = $2 AND cancelled_at IS NULL
                    AND id = $3
                FOR UPDATE
            `, [id, user.company_id, body.report_id]);
            const r = reports.rows[0];
            if (!r) throw Object.assign(new Error("Not found"), { status: 404 });
            const own = r.holder_id === user.id && user.permissions.update_brief;
            if (r.transfer_at && action !== "remove_transfer") throw Object.assign(new Error("report_changed"), { status: 409 });
            if (action === "transfer" || action === "remove_transfer") {
                if (!own && !manager && (r.holder_id || !departmentEditor)) throw Object.assign(new Error("Forbidden"), { status: 403 });
                if (r.checked || r.external_source || r.report_id == null) throw Object.assign(new Error("report_changed"), { status: 409 });
                const transferAt = action === "transfer" ? body.transfer_at : null;
                if (action === "transfer") {
                    const date = typeof transferAt === "string" && /^\d{4}-\d{2}-\d{2}$/.test(transferAt)
                        ? new Date(`${transferAt}T00:00:00Z`) : null;
                    if (!date || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== transferAt || transferAt <= b.date) {
                        throw Object.assign(new Error("invalid_transfer_date"), { status: 400 });
                    }
                }
                await client.query("UPDATE saved_report SET transfer_at = $1::date WHERE id = $2", [transferAt, r.id]);
                if (action === "remove_transfer") await syncTimeOffAssignments(client, user.company_id, r.report_id, r.id);
            } else if (action === "take") {
                if (!departmentEditor) throw Object.assign(new Error("Forbidden"), { status: 403 });
                if (r.holder_id || r.checked) throw Object.assign(new Error("report_taken"), { status: 409 });
                await client.query("UPDATE saved_report SET holder_id = $1, assignment_overridden = true, is_time_off_cover = false WHERE id = $2", [user.id, r.id]);
            } else if (action === "reassign") {
                if (!manager) throw Object.assign(new Error("Forbidden"), { status: 403 });
                if (r.checked) throw Object.assign(new Error("report_completed"), { status: 409 });
                const holder_id = body.holder_id || null;
                if (holder_id) {
                    const target = await client.query(`
                        SELECT u.id FROM website_user u JOIN role r ON r.id = u.role_id AND r.company_id = u.company_id
                        JOIN company c ON c.id = u.company_id
                        WHERE u.id = $1 AND u.company_id = $2 AND u.archived IS NOT TRUE
                            AND (u.id = c.main_admin_id OR r.permissions->>'update_brief' = 'true')
                    `, [holder_id, user.company_id]);
                    if (!target.rows.length) throw Object.assign(new Error("invalid_recipient"), { status: 400 });
                }
                await client.query("UPDATE saved_report SET holder_id = $1, assignment_overridden = true, is_time_off_cover = false WHERE id = $2", [holder_id, r.id]);
                if (holder_id && holder_id !== user.id && holder_id !== r.holder_id) {
                    const briefDateParam = b.date ? `&date=${b.date.split("-").reverse().join("-")}` : "";
                    const reportUrl = `/daily-brief?brief_id=${id}${briefDateParam}&department_id=${b.department_id}`;
                    const deptName = b.department_name ?? "Department";
                    pendingNotifications.push({
                        eventKey: "report_reassigned",
                        recipientUserIds: [holder_id],
                        actorUserId: user.id,
                        title: `Report assigned to you: ${r.name}`,
                        body: `${user.name} assigned "${r.name}" in ${deptName}${r.check_before ? ` (check before ${r.check_before})` : ""} to you.`,
                        emailSubject: `Daily Brief | Report assigned: ${r.name}`,
                        ctaLabel: "Open Daily Brief",
                        url: reportUrl,
                        details: [
                            { label: "Report", value: String(r.name) },
                            { label: "Department", value: deptName },
                            ...(r.check_before ? [{ label: "Check before", value: String(r.check_before) }] : []),
                            { label: "Assigned by", value: user.name },
                        ],
                        chat: {
                            fromUserId: user.id,
                            text: `INFO: ${user.name} assigned report "${r.name}" (${deptName}${r.check_before ? `, check before ${r.check_before}` : ""}) to you. ${reportUrl}`,
                        },
                        localized: {
                            en: {
                                title: `Report assigned to you: ${r.name}`,
                                body: `${user.name} assigned "${r.name}" in ${deptName}${r.check_before ? ` (check before ${r.check_before})` : ""} to you.`,
                                ctaLabel: "Open Daily Brief",
                            },
                            es: {
                                title: `Reporte asignado: ${r.name}`,
                                body: `${user.name} te asignó "${r.name}" en ${deptName}${r.check_before ? ` (antes de ${r.check_before})` : ""}.`,
                                ctaLabel: "Abrir Daily Brief",
                            },
                        },
                    });
                }
            } else {
                if (!own && !manager) throw Object.assign(new Error("Forbidden"), { status: 403 });
                if (action === "undo") {
                    if (!r.checked) throw Object.assign(new Error("report_changed"), { status: 409 });
                    if (r.external_source === "invenasset") {
                        if (!preparedInvenassetUndo) throw Object.assign(new Error("report_changed"), { status: 409 });
                        if (preparedInvenassetUndo.deleted) {
                            await client.query(`
                                UPDATE saved_report
                                SET checked = false, timestamp = NULL, completed_by = NULL,
                                    cancelled_at = COALESCE(cancelled_at, clock_timestamp())
                                WHERE id = $1
                            `, [r.id]);
                        } else {
                            await client.query(`
                                UPDATE saved_report
                                SET checked = false, timestamp = NULL, completed_by = NULL, external_payload = $1::jsonb
                                WHERE id = $2
                            `, [JSON.stringify(preparedInvenassetUndo.nextPayload), r.id]);
                        }
                        await client.query("UPDATE invenasset_connection SET maintenance_etag = NULL WHERE company_id = $1", [user.company_id]);
                    } else {
                        await client.query("UPDATE saved_report SET checked = false, timestamp = NULL, completed_by = NULL WHERE id = $1", [r.id]);
                        if (r.report_id != null) await syncTimeOffAssignments(client, user.company_id, r.report_id, r.id);
                    }
                } else {
                    if (r.checked) throw Object.assign(new Error("report_completed"), { status: 409 });
                    if (action === "withdraw") {
                        await client.query("UPDATE saved_report SET holder_id = NULL, assignment_overridden = true, is_time_off_cover = false WHERE id = $1", [r.id]);
                    } else {
                        const text = body.text;
                        if (typeof text !== "string") throw Object.assign(new Error("invalid_value"), { status: 400 });
                        const metric = (r.metric ?? "No Metric").toLowerCase();
                        if (action === "complete" && metric !== "no metric" && !text.trim()) {
                            throw Object.assign(new Error("input_report_value_first"), { status: 400 });
                        }
                        if (text && (metric === "metric" || metric === "count")
                            && (!Number.isFinite(Number(text)) || (metric === "metric"
                                && ((r.metric_range_from != null && Number(text) < r.metric_range_from)
                                    || (r.metric_range_to != null && Number(text) > r.metric_range_to))))) {
                            throw Object.assign(new Error("invalid_value"), { status: 400 });
                        }
                        if (text && metric === "yes/no" && text !== "Yes" && text !== "No") {
                            throw Object.assign(new Error("invalid_value"), { status: 400 });
                        }
                        if (action === "complete" && r.external_source === "invenasset") {
                            if (!preparedInvenassetComplete) throw Object.assign(new Error("report_changed"), { status: 409 });
                            if (preparedInvenassetComplete.deleted) {
                                await client.query(`
                                    UPDATE saved_report
                                    SET cancelled_at = COALESCE(cancelled_at, clock_timestamp())
                                    WHERE id = $1
                                `, [r.id]);
                                await client.query("UPDATE invenasset_connection SET maintenance_etag = NULL WHERE company_id = $1", [user.company_id]);
                                await client.query(`
                                    UPDATE saved_brief SET updated_at = clock_timestamp(),
                                        reports_reviewed = (SELECT count(*) FROM saved_report WHERE saved_brief_id = $1 AND cancelled_at IS NULL AND checked = true),
                                        reports_all_count = (SELECT count(*) FROM saved_report WHERE saved_brief_id = $1 AND cancelled_at IS NULL)
                                    WHERE id = $1
                                `, [id]);
                                await client.query("COMMIT");
                                inTransaction = false;
                                return NextResponse.json({ error: "invenasset_task_deleted" }, { status: 409 });
                            }
                            await client.query(`
                                UPDATE saved_report
                                SET text = $1, checked = true, timestamp = clock_timestamp(),
                                    completed_by = $2::uuid, external_payload = $3::jsonb
                                WHERE id = $4
                            `, [preparedInvenassetComplete.finalText, user.id, JSON.stringify(preparedInvenassetComplete.nextPayload), r.id]);
                            await client.query("UPDATE invenasset_connection SET maintenance_etag = NULL WHERE company_id = $1", [user.company_id]);
                        } else {
                            await client.query(`
                                UPDATE saved_report SET text = $1, checked = $2,
                                    timestamp = CASE WHEN $2 THEN clock_timestamp() ELSE NULL END,
                                    completed_by = CASE WHEN $2 THEN $3::uuid ELSE NULL END
                                WHERE id = $4
                            `, [text, action === "complete", user.id, r.id]);
                            if (
                                action === "complete"
                                && (metric === "metric" || metric === "count")
                                && isTargetValueOutOfRange(text, r.target_from, r.target_to)
                            ) {
                                const briefDateParam = b.date ? `&date=${b.date.split("-").reverse().join("-")}` : "";
                                outOfRangeAlert = {
                                    reportId: Number(r.id),
                                    departmentId: String(b.department_id),
                                    departmentName: String(b.department_name ?? "Department"),
                                    reportName: String(r.name ?? "Report"),
                                    value: text.trim(),
                                    targetFrom: r.target_from != null ? Number(r.target_from) : null,
                                    targetTo: r.target_to != null ? Number(r.target_to) : null,
                                    url: `/daily-brief?brief_id=${id}${briefDateParam}&department_id=${b.department_id}`,
                                };
                            }
                        }
                    }
                }
            }
        } else {
            if (!briefEditor) throw Object.assign(new Error("Forbidden"), { status: 403 });
            if (action === "notes") {
                await client.query("UPDATE saved_brief SET notes = $1 WHERE id = $2", [body.notes, id]);
                if (typeof body.notes === "string") textsToTranslate.push(body.notes);
            } else if (action === "driving") {
                const targetUserId = (manager && body.user_id) ? body.user_id : user.id;
                const updated = await client.query("UPDATE brief_duty SET driving = $1 WHERE saved_brief_id = $2 AND user_id = $3 AND ended_at IS NULL", [body.driving === true, id, targetUserId]);
                if (!updated.rowCount) throw Object.assign(new Error("Not found"), { status: 404 });
            } else if (action === "shift") {
                if (!manager && !user.permissions.update_brief) throw Object.assign(new Error("Forbidden"), { status: 403 });
                if (!manager) {
                    const compRes = await client.query("SELECT leads_can_edit_schedule FROM company WHERE id = $1", [user.company_id]);
                    if (compRes.rows[0]?.leads_can_edit_schedule === false) {
                        throw Object.assign(new Error("Forbidden"), { status: 403 });
                    }
                }
                const shift = await client.query(
                    "SELECT id, name FROM shift WHERE id = $1 AND company_id = $2 AND archived IS NOT TRUE AND (department_id IS NULL OR department_id = $3)",
                    [body.shift_id, user.company_id, b.department_id]
                );
                if (!shift.rows.length) throw Object.assign(new Error("invalid_shift"), { status: 400 });
                const targetUserId = (manager && body.user_id) ? body.user_id : user.id;
                const updatedDuty = await client.query("UPDATE brief_duty SET shift_id = $1, shift = $2 WHERE saved_brief_id = $3 AND user_id = $4 AND ended_at IS NULL", [shift.rows[0].id, shift.rows[0].name, id, targetUserId]);
                if (!updatedDuty.rowCount) throw Object.assign(new Error("Not found"), { status: 404 });
                await client.query("UPDATE saved_brief SET shift_id = $1, shift = $2 WHERE id = $3 AND lead_id = $4", [shift.rows[0].id, shift.rows[0].name, id, targetUserId]);
            } else if (action === "add_task") {
                const t = body.task;
                const assignedToUserId = await resolveTaskAssignee(client, t?.assigned_to_user_id, user.company_id);
                const insertedTask = await client.query(`
                    INSERT INTO saved_task (id, text, task_type, checked, roll_to_next_brief, saved_brief_id, company_id, user_id, assigned_to_user_id, created_at)
                    VALUES ($1, $2, $3, false, $4, $5, $6, $7, $8, $9) ON CONFLICT (id) DO NOTHING
                    RETURNING id
                `, [t.id, t.text, t.task_type, t.roll_to_next_brief === true, id, user.company_id, user.id, assignedToUserId, t.created_at]);
                if (typeof t?.text === "string") textsToTranslate.push(t.text);
                if (insertedTask.rows.length && assignedToUserId && assignedToUserId !== user.id) {
                    pendingNotifications.push(buildTaskAssignedNotification({
                        briefId: id,
                        briefDate: String(b.date ?? ""),
                        departmentId: String(b.department_id),
                        departmentName: String(b.department_name ?? "Department"),
                        taskId: String(t.id),
                        taskText: typeof t?.text === "string" ? t.text : "",
                        taskType: String(t?.task_type ?? ""),
                        actorId: user.id,
                        actorName: user.name,
                        assigneeId: assignedToUserId,
                    }));
                }
            } else if (action === "task") {
                const t = body.task;
                const hasAssignedTo = Object.prototype.hasOwnProperty.call(t ?? {}, "assigned_to_user_id");
                const nextAssignedTo = hasAssignedTo
                    ? await resolveTaskAssignee(client, t.assigned_to_user_id, user.company_id)
                    : null;
                const changed = await client.query(`
                    WITH previous AS (
                        SELECT id, assigned_to_user_id
                        FROM saved_task
                        WHERE id = $3 AND saved_brief_id = $4 AND company_id = $5
                    ),
                    updated AS (
                        UPDATE saved_task SET checked = COALESCE($1::boolean, checked),
                            roll_to_next_brief = COALESCE($2::boolean, roll_to_next_brief),
                            text = COALESCE($6::text, text), task_type = COALESCE($7::text, task_type),
                            assigned_to_user_id = CASE WHEN $10::boolean THEN $11::uuid ELSE assigned_to_user_id END
                        WHERE id = $3
                            AND saved_brief_id = $4 AND company_id = $5
                            AND (($6::text IS NULL AND $7::text IS NULL AND NOT $10::boolean) OR user_id = $8::uuid OR $9::boolean)
                        RETURNING id, text, task_type, assigned_to_user_id
                    )
                    SELECT u.id, u.text, u.task_type, u.assigned_to_user_id,
                        p.assigned_to_user_id AS prev_assigned_to_user_id
                    FROM updated u
                    LEFT JOIN previous p ON p.id = u.id
                `, [t.checked ?? null, t.roll_to_next_brief ?? null, t.id, id, user.company_id, t.text ?? null, t.task_type ?? null, user.id, manager, hasAssignedTo, nextAssignedTo]);
                if (!changed.rows.length) throw Object.assign(new Error("Not found"), { status: 404 });
                if (typeof t?.text === "string") textsToTranslate.push(t.text);
                const updatedRow = changed.rows[0];
                const currentAssigneeId: string | null = updatedRow.assigned_to_user_id ? String(updatedRow.assigned_to_user_id) : null;
                const prevAssigneeId: string | null = updatedRow.prev_assigned_to_user_id ? String(updatedRow.prev_assigned_to_user_id) : null;
                if (hasAssignedTo && currentAssigneeId && currentAssigneeId !== prevAssigneeId && currentAssigneeId !== user.id) {
                    pendingNotifications.push(buildTaskAssignedNotification({
                        briefId: id,
                        briefDate: String(b.date ?? ""),
                        departmentId: String(b.department_id),
                        departmentName: String(b.department_name ?? "Department"),
                        taskId: String(updatedRow.id),
                        taskText: typeof updatedRow.text === "string" ? updatedRow.text : "",
                        taskType: String(updatedRow.task_type ?? ""),
                        actorId: user.id,
                        actorName: user.name,
                        assigneeId: currentAssigneeId,
                    }));
                }
            } else if (action === "delete_task") {
                const taskId = body.task_id;
                const deleted = await client.query(`
                    DELETE FROM saved_task
                    WHERE id = $1 AND saved_brief_id = $2 AND company_id = $3
                        AND (user_id = $4::uuid OR $5::boolean)
                    RETURNING id
                `, [taskId, id, user.company_id, user.id, manager]);
                if (!deleted.rows.length) throw Object.assign(new Error("Not found"), { status: 404 });
            } else if (action === "add_cover" || action === "cover_driver" || action === "update_cover") {
                const cover = {...body.cover};
                const coverId = action === "cover_driver" ? body.cover_id : cover.id;
                const driver_id = action === "cover_driver" ? body.driver_id : cover.driver_id;
                if (!driver_id) throw Object.assign(new Error("invalid_driver"), { status: 409 });
                if (!manager && (driver_id !== user.id || ((action === "cover_driver" || action === "update_cover")
                    && !b.covered.some((c: any) => c.id === coverId && c.driver_id === user.id)))) {
                    throw Object.assign(new Error("Forbidden"), { status: 403 });
                }
                if ((action === "add_cover" || action === "update_cover") && body.enable_driving === true) {
                    await client.query("UPDATE brief_duty SET driving = TRUE WHERE saved_brief_id = $1 AND user_id = $2 AND ended_at IS NULL", [id, driver_id]);
                }
                const drivers = await client.query("SELECT name FROM brief_duty WHERE saved_brief_id = $1 AND user_id = $2 AND driving AND ended_at IS NULL", [id, driver_id]);
                if (!drivers.rows.length) throw Object.assign(new Error("invalid_driver"), { status: 409 });
                if (action === "add_cover" || action === "update_cover") {
                    const reportIds = body.report_ids ?? [];
                    if (!Array.isArray(reportIds) || reportIds.some(reportId => !Number.isSafeInteger(reportId) || reportId <= 0)
                        || new Set(reportIds).size !== reportIds.length) {
                        throw Object.assign(new Error("invalid_value"), { status: 400 });
                    }
                    if (cover.covering_user_id) {
                        if (typeof cover.covering_user_id !== "string" || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(cover.covering_user_id)
                            || cover.covering_user_id === driver_id) {
                            throw Object.assign(new Error("invalid_recipient"), { status: 400 });
                        }
                        const employee = await client.query(
                            "SELECT name FROM website_user WHERE id = $1 AND company_id = $2 AND archived IS NOT TRUE",
                            [cover.covering_user_id, user.company_id]
                        );
                        if (!employee.rows.length) throw Object.assign(new Error("invalid_recipient"), { status: 400 });
                        cover.covering_for = employee.rows[0].name;
                    }
                    if (reportIds.length) {
                        if (!briefEditor) throw Object.assign(new Error("Forbidden"), { status: 403 });
                        if (!cover.covering_user_id) throw Object.assign(new Error("invalid_recipient"), { status: 400 });
                        if (action === "add_cover" && b.covered.some((item: {id: string}) => item.id === cover.id)) {
                            throw Object.assign(new Error("report_changed"), { status: 409 });
                        }
                        const recipient = await client.query(`
                            SELECT u.id FROM website_user u JOIN role r ON r.id = u.role_id AND r.company_id = u.company_id
                            JOIN company c ON c.id = u.company_id
                            WHERE u.id = $1 AND u.company_id = $2 AND u.archived IS NOT TRUE
                                AND (u.id = c.main_admin_id OR r.permissions->>'update_brief' = 'true')
                        `, [driver_id, user.company_id]);
                        if (!recipient.rows.length) throw Object.assign(new Error("invalid_recipient"), { status: 400 });
                        const moved = await client.query(`
                            UPDATE saved_report SET holder_id = $1, assignment_overridden = true, is_time_off_cover = false
                            WHERE id = ANY($2::integer[]) AND saved_brief_id = $3 AND company_id = $4
                                AND holder_id = $5 AND checked IS NOT TRUE AND cancelled_at IS NULL AND transfer_at IS NULL
                            RETURNING id
                        `, [driver_id, reportIds, id, user.company_id, cover.covering_user_id]);
                        if (moved.rows.length !== reportIds.length) {
                            throw Object.assign(new Error("report_changed"), { status: 409 });
                        }
                    }
                }
                if (action === "add_cover") {
                    const newCover = {...cover, driver_name: drivers.rows[0].name};
                    await client.query(`
                        UPDATE saved_brief SET covered = COALESCE(covered, '[]') || $1::jsonb
                        WHERE id = $2 AND NOT COALESCE(covered, '[]') @> $3::jsonb
                    `, [JSON.stringify([newCover]), id, JSON.stringify([{ id: newCover.id }])]);
                } else if (action === "cover_driver") {
                    const changed = await client.query(`
                        UPDATE saved_brief SET covered = (
                            SELECT jsonb_agg(CASE WHEN item->>'id' = $1 THEN item || $2::jsonb ELSE item END ORDER BY position)
                            FROM jsonb_array_elements(covered) WITH ORDINALITY entries(item, position)
                        ) WHERE id = $3 AND covered @> $4::jsonb RETURNING id
                    `, [coverId, JSON.stringify({driver_id, driver_name: drivers.rows[0].name}), id, JSON.stringify([{id: coverId}])]);
                    if (!changed.rows.length) throw Object.assign(new Error("Not found"), { status: 404 });
                } else if (action === "update_cover") {
                    const updatedCover = {
                        ...cover,
                        driver_id,
                        driver_name: drivers.rows[0].name,
                        stops: Number(cover.stops) || 0
                    };
                    const changed = await client.query(`
                        UPDATE saved_brief SET covered = (
                            SELECT jsonb_agg(CASE WHEN item->>'id' = $1 THEN item || $2::jsonb ELSE item END ORDER BY position)
                            FROM jsonb_array_elements(covered) WITH ORDINALITY entries(item, position)
                        ) WHERE id = $3 AND covered @> $4::jsonb RETURNING id
                    `, [coverId, JSON.stringify(updatedCover), id, JSON.stringify([{id: coverId}])]);
                    if (!changed.rows.length) throw Object.assign(new Error("Not found"), { status: 404 });
                }
            } else if (action === "remove_cover") {
                if (!manager && !b.covered.some((cover: any) => cover.id === body.cover_id && cover.driver_id === user.id)) {
                    throw Object.assign(new Error("Forbidden"), { status: 403 });
                }
                await client.query(`
                    UPDATE saved_brief SET covered = COALESCE((
                        SELECT jsonb_agg(item) FROM jsonb_array_elements(COALESCE(covered, '[]')) item WHERE item->>'id' <> $1
                    ), '[]') WHERE id = $2
                `, [body.cover_id, id]);
            } else if (action === "finding") {
                const f = body.finding ?? {};
                const isInvenassetSupply = f.invenasset?.target === "supply" || Array.isArray(f.invenasset?.items);
                const rawDescription = typeof f.description === "string" ? f.description.trim() : "";
                if (!rawDescription && !isInvenassetSupply) {
                    throw Object.assign(new Error("finding_description_required"), { status: 400 });
                }
                if (!f.id || !["info", "moderate", "high"].includes(f.type)) {
                    throw Object.assign(new Error("invalid_value"), { status: 400 });
                }
                if ((b.findings ?? []).some((finding: any) => finding.id === String(f.id))) {
                    await client.query("COMMIT");
                    const briefs = await getBriefs(user, {id});
                    return NextResponse.json({success: true, brief: briefs[0]});
                }
                const sendToTracker = f.send_to_action_tracker === true || isInvenassetSupply;
                let category: string | undefined;
                let assignedToUserId: string | null = null;
                let actionTrackerId: string | null = null;
                let description = rawDescription;
                let actionText = rawDescription;
                let invenasset: Record<string, any> | undefined;
                if (sendToTracker) {
                    const validCategories = getActionLogCategories().map(c => c.name);
                    if (!isInvenassetSupply && !validCategories.includes(f.category)) {
                        throw Object.assign(new Error("invalid_value"), { status: 400 });
                    }
                    category = isInvenassetSupply ? (validCategories.includes("Invenasset") ? "Invenasset" : f.category) : f.category;
                    if (f.assigned_to_user_id && !isInvenassetSupply) {
                        const assignee = await client.query(
                            "SELECT id FROM website_user WHERE id = $1 AND company_id = $2 AND archived IS NOT TRUE",
                            [f.assigned_to_user_id, user.company_id]
                        );
                        if (!assignee.rows.length) {
                            throw Object.assign(new Error("invalid_value"), { status: 400 });
                        }
                        assignedToUserId = assignee.rows[0].id;
                    }
                    actionTrackerId = crypto.randomUUID();
                    if (isInvenassetSupply || category === "Invenasset" || f.invenasset?.equipment != null) {
                        if (!preparedInvenassetFinding) throw Object.assign(new Error("invenasset_unavailable"), { status: 503 });
                        invenasset = preparedInvenassetFinding.invenasset;
                        description = preparedInvenassetFinding.description;
                        actionText = preparedInvenassetFinding.actionText;
                        category = preparedInvenassetFinding.category;
                        assignedToUserId = preparedInvenassetFinding.assignedToUserId;
                        clearInvenassetReconcileThrottle(user.company_id);
                    }
                }
                const finding = {
                    id: String(f.id),
                    type: f.type,
                    photo: f.photo,
                    description,
                    created_at: new Date().toISOString(),
                    user_id: user.id,
                    ...(invenasset ? {invenasset} : {}),
                    ...(sendToTracker ? {
                        category,
                        assigned_to_user_id: assignedToUserId,
                        action_tracker_id: actionTrackerId
                    } : {})
                };
                const updatedBrief = await client.query(`
                    UPDATE saved_brief SET findings = COALESCE(findings, '[]') || $1::jsonb
                    WHERE id = $2 AND NOT COALESCE(findings, '[]') @> $3::jsonb
                    RETURNING id
                `, [JSON.stringify([finding]), id, JSON.stringify([{ id: finding.id }])]);
                if (updatedBrief.rows.length) {
                    textsToTranslate.push(description, actionText);
                }
                const briefDateParam = b.date ? `&date=${b.date.split("-").reverse().join("-")}` : "";
                const briefUrl = `/daily-brief?brief_id=${id}&finding_id=${encodeURIComponent(finding.id)}${briefDateParam}&department_id=${b.department_id}`;
                const deptName = String(b.department_name ?? "Department");
                const mentionedIds: string[] = updatedBrief.rows.length && Array.isArray(body.mentioned_user_ids)
                    ? Array.from(new Set<string>(
                        (body.mentioned_user_ids as unknown[]).filter((uid): uid is string =>
                            typeof uid === "string" && uid !== user.id
                            && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(uid)
                        )
                    ))
                    : [];
                if (mentionedIds.length) {
                    const shortDesc = description.length > 220 ? `${description.slice(0, 217)}...` : description;
                    pendingNotifications.push({
                        eventKey: "mention_finding",
                        recipientUserIds: mentionedIds,
                        actorUserId: user.id,
                        title: `${user.name} mentioned you in a Finding`,
                        body: `${deptName} (${b.date}): ${shortDesc}`,
                        emailSubject: `Daily Brief | ${user.name} mentioned you in a Finding (${deptName})`,
                        ctaLabel: "Open Finding",
                        url: briefUrl,
                        details: [
                            { label: "Department", value: deptName },
                            { label: "Date", value: String(b.date) },
                            { label: "Mentioned by", value: user.name },
                        ],
                        chat: {
                            fromUserId: user.id,
                            text: `INFO: ${user.name} mentioned you in a Finding (${deptName}, ${b.date}): "${shortDesc}" ${briefUrl}`,
                        },
                        localized: {
                            en: {
                                title: `${user.name} mentioned you in a Finding`,
                                body: `${deptName} (${b.date}): ${shortDesc}`,
                                emailSubject: `Daily Brief | ${user.name} mentioned you in a Finding (${deptName})`,
                                ctaLabel: "Open Finding",
                            },
                            es: {
                                title: `${user.name} te mencionó en un hallazgo`,
                                body: `${deptName} (${b.date}): ${shortDesc}`,
                                emailSubject: `Daily Brief | ${user.name} te mencionó en un hallazgo (${deptName})`,
                                ctaLabel: "Ver hallazgo",
                            },
                        },
                    });
                }
                if (sendToTracker && updatedBrief.rows.length > 0) {
                    const severityMap: Record<string, string> = { info: "Low", moderate: "Med", high: "High" };
                    const dutyShift = (await client.query(
                        "SELECT shift FROM brief_duty WHERE saved_brief_id = $1 AND user_id = $2 ORDER BY ended_at NULLS FIRST, started_at DESC LIMIT 1",
                        [id, user.id]
                    )).rows[0]?.shift ?? b.shift ?? "-";
                    await client.query(`
                        INSERT INTO daily_log (
                            id, date, user_id, assigned_to_user_id, department_id, shift,
                            category, severity, text, status, actions, date_resolved,
                            company_id, saved_brief_id, finding_id
                        )
                        VALUES ($1, $2::date, $3, $4, $5, $6, $7, $8, $9, 'Unset', '[]'::jsonb, NULL, $10, $11, $12)
                        ON CONFLICT (company_id, saved_brief_id, finding_id) WHERE finding_id IS NOT NULL DO NOTHING
                    `, [
                        actionTrackerId,
                        b.date,
                        user.id,
                        assignedToUserId,
                        b.department_id,
                        dutyShift,
                        category,
                        severityMap[f.type],
                        actionText,
                        user.company_id,
                        id,
                        finding.id
                    ]);
                    if (assignedToUserId && assignedToUserId !== user.id) {
                        const issueUrl = `/action-tracker?issue_id=${encodeURIComponent(String(actionTrackerId))}`;
                        await client.query(`
                            INSERT INTO chat (from_user, to_user, text, read, timestamp, company_id)
                            VALUES ($1, $2, $3, false, clock_timestamp(), $4)
                        `, [
                            user.id,
                            assignedToUserId,
                            `INFO: ${user.name} assigned an Action Tracker issue to you (${category}, ${severityMap[f.type]}): ${description} ${issueUrl}`,
                            user.company_id
                        ]);
                        pendingNotifications.push({
                            eventKey: "at_assigned",
                            recipientUserIds: [assignedToUserId],
                            actorUserId: user.id,
                            title: `Assigned as Responsible (${severityMap[f.type]})`,
                            body: `${user.name} assigned an Action Tracker issue to you in ${deptName}: ${description}`,
                            emailSubject: `Daily Brief | Assigned as Responsible (${category}, ${severityMap[f.type]})`,
                            ctaLabel: "Open Action Tracker",
                            url: issueUrl,
                            tone: f.type === "high" ? "danger" : "warning",
                            details: [
                                { label: "Department", value: deptName },
                                { label: "Category", value: String(category ?? "") },
                                { label: "Priority", value: severityMap[f.type] },
                                { label: "Assigned by", value: user.name },
                            ],
                            localized: {
                                en: {
                                    title: `Assigned as Responsible (${severityMap[f.type]})`,
                                    body: `${user.name} assigned an Action Tracker issue to you in ${deptName}: ${description}`,
                                    ctaLabel: "Open Action Tracker",
                                },
                                es: {
                                    title: `Asignado como responsable (${severityMap[f.type]})`,
                                    body: `${user.name} te asignó un caso en Action Tracker en ${deptName}: ${description}`,
                                    ctaLabel: "Abrir Action Tracker",
                                },
                            },
                        });
                    }
                }
                if (updatedBrief.rows.length && f.type === "high") {
                    highSeverityFindingAlert = {
                        departmentId: String(b.department_id),
                        departmentName: deptName,
                        description,
                        url: briefUrl,
                        findingId: String(finding.id),
                        excludeIds: [user.id, ...(assignedToUserId ? [assignedToUserId] : []), ...mentionedIds],
                    };
                }
            } else if (action === "edit_finding" || action === "delete_finding") {
                const findingId = String((action === "edit_finding" ? body.finding?.id : body.finding_id) ?? "");
                const findings: any[] = b.findings ?? [];
                const current = findings.find(item => String(item.id) === findingId);
                if (!current) throw Object.assign(new Error("Not found"), { status: 404 });
                if (!manager && current.user_id !== user.id) throw Object.assign(new Error("Forbidden"), { status: 403 });
                if (current.invenasset) throw Object.assign(new Error("Forbidden"), { status: 403 });

                let nextFindings: any[];
                if (action === "edit_finding") {
                    const { type } = body.finding;
                    const description = typeof body.finding.description === "string" ? body.finding.description.trim() : "";
                    if (!description) throw Object.assign(new Error("finding_description_required"), { status: 400 });
                    if (!["info", "moderate", "high"].includes(type)) {
                        throw Object.assign(new Error("invalid_value"), { status: 400 });
                    }
                    nextFindings = findings.map(item => item === current ? { ...item, description, type } : item);

                    const severity = { info: "Low", moderate: "Med", high: "High" }[type as "info" | "moderate" | "high"];
                    await client.query(
                        "UPDATE daily_log SET text = $1, severity = $2 WHERE company_id = $3 AND saved_brief_id = $4 AND finding_id = $5",
                        [description, severity, user.company_id, id, findingId]
                    );
                    textsToTranslate.push(description);
                } else {
                    nextFindings = findings.filter(item => item !== current);

                    await client.query(
                        `DELETE FROM daily_log WHERE company_id = $1 AND saved_brief_id = $2 AND finding_id = $3
                            AND status = 'Unset' AND actions = '[]'::jsonb`,
                        [user.company_id, id, findingId]
                    );
                }
                await client.query("UPDATE saved_brief SET findings = $1::jsonb WHERE id = $2", [JSON.stringify(nextFindings), id]);
            } else if (action === "submit") {
                if (!duties.rows.length && !manager) {
                    throw Object.assign(new Error("Forbidden"), { status: 403 });
                }
                const reports = await client.query(`
                    SELECT id, name, check_before, day_time, shift_name FROM saved_report WHERE saved_brief_id = $1
                        AND company_id = $2 AND cancelled_at IS NULL AND checked IS NOT TRUE AND transfer_at IS NULL ORDER BY id
                `, [id, user.company_id]);
                if (reports.rows.length) {
                    const pending = reports.rows.filter((r: any) => beforeCheckTime(r.check_before, user.timezone, undefined, b.date));
                    const overdue = reports.rows.filter((r: any) => !beforeCheckTime(r.check_before, user.timezone, undefined, b.date));
                    await client.query("ROLLBACK");
                    return NextResponse.json({ error: "day_incomplete", pending, overdue }, { status: 409 });
                }
                await client.query("UPDATE saved_brief SET freezed = true, closed_at = clock_timestamp(), closed_by = $1 WHERE id = $2", [user.id, id]);
            } else {
                throw Object.assign(new Error("invalid_action"), { status: 400 });
            }
        }
        await client.query(`
            UPDATE saved_brief SET updated_at = clock_timestamp(),
                driving = EXISTS (SELECT 1 FROM brief_duty WHERE saved_brief_id = $1 AND driving AND ended_at IS NULL),
                reports_reviewed = (SELECT count(*) FROM saved_report WHERE saved_brief_id = $1 AND cancelled_at IS NULL AND checked = true),
                reports_all_count = (SELECT count(*) FROM saved_report WHERE saved_brief_id = $1 AND cancelled_at IS NULL)
            WHERE id = $1
        `, [id]);
        await client.query("COMMIT");
        inTransaction = false;
        if (highSeverityFindingAlert) {
            const managers = await getCompanyManagerIds(user.company_id, { departmentId: highSeverityFindingAlert.departmentId });
            const exclude = new Set(highSeverityFindingAlert.excludeIds);
            const targetManagers = managers.filter((mid) => !exclude.has(mid));
            if (targetManagers.length) {
                pendingNotifications.push({
                    eventKey: "finding_high_severity",
                    recipientUserIds: targetManagers,
                    actorUserId: user.id,
                    title: `High-priority Finding (${highSeverityFindingAlert.departmentName})`,
                    body: `${user.name} logged a High-priority finding: ${highSeverityFindingAlert.description}`,
                    emailSubject: `Daily Brief | High-priority Finding in ${highSeverityFindingAlert.departmentName}`,
                    ctaLabel: "Review Finding",
                    url: highSeverityFindingAlert.url,
                    tone: "danger",
                    details: [
                        { label: "Department", value: highSeverityFindingAlert.departmentName },
                        { label: "Reported by", value: user.name },
                        { label: "Priority", value: "High" },
                    ],
                    localized: {
                        en: {
                            title: `High-priority Finding (${highSeverityFindingAlert.departmentName})`,
                            body: `${user.name} logged a High-priority finding: ${highSeverityFindingAlert.description}`,
                            ctaLabel: "Review Finding",
                        },
                        es: {
                            title: `Hallazgo de alta prioridad (${highSeverityFindingAlert.departmentName})`,
                            body: `${user.name} registró un hallazgo de alta prioridad: ${highSeverityFindingAlert.description}`,
                            ctaLabel: "Ver hallazgo",
                        },
                    },
                });
            }
        }
        if (outOfRangeAlert) {
            const [managers, leads] = await Promise.all([
                getCompanyManagerIds(user.company_id, { departmentId: outOfRangeAlert.departmentId }),
                getDepartmentLeadIds(user.company_id, outOfRangeAlert.departmentId),
            ]);
            const rangeText = outOfRangeAlert.targetFrom != null && outOfRangeAlert.targetTo != null
                ? `${outOfRangeAlert.targetFrom} – ${outOfRangeAlert.targetTo}`
                : outOfRangeAlert.targetFrom != null
                    ? `≥ ${outOfRangeAlert.targetFrom}`
                    : `≤ ${outOfRangeAlert.targetTo}`;
            const recipients = [...new Set([...managers, ...leads])];
            if (recipients.length) {
                pendingNotifications.push({
                    eventKey: "report_metric_out_of_range",
                    recipientUserIds: recipients,
                    actorUserId: null,
                    title: `Metric outside target: ${outOfRangeAlert.reportName}`,
                    body: `${outOfRangeAlert.departmentName}: entered ${outOfRangeAlert.value} (target: ${rangeText}) by ${user.name}.`,
                    emailSubject: `Daily Brief | Out-of-target metric: ${outOfRangeAlert.reportName} (${outOfRangeAlert.departmentName})`,
                    ctaLabel: "Open Daily Brief",
                    url: outOfRangeAlert.url,
                    tone: "danger",
                    tag: `report_target:${outOfRangeAlert.reportId}`,
                    emailCooldownKey: `report_target:${outOfRangeAlert.reportId}`,
                    emailCooldownMinutes: 30,
                    details: [
                        { label: "Report", value: outOfRangeAlert.reportName },
                        { label: "Department", value: outOfRangeAlert.departmentName },
                        { label: "Entered value", value: outOfRangeAlert.value },
                        { label: "Target range", value: rangeText },
                        { label: "Submitted by", value: user.name },
                    ],
                    chat: {
                        fromUserId: user.id,
                        text: `INFO: Report "${outOfRangeAlert.reportName}" (${outOfRangeAlert.departmentName}) metric ${outOfRangeAlert.value} is outside target range (${rangeText}). ${outOfRangeAlert.url}`,
                    },
                    localized: {
                        en: {
                            title: `Metric outside target: ${outOfRangeAlert.reportName}`,
                            body: `${outOfRangeAlert.departmentName}: entered ${outOfRangeAlert.value} (target: ${rangeText}) by ${user.name}.`,
                            ctaLabel: "Open Daily Brief",
                        },
                        es: {
                            title: `Métrica fuera de objetivo: ${outOfRangeAlert.reportName}`,
                            body: `${outOfRangeAlert.departmentName}: se ingresó ${outOfRangeAlert.value} (objetivo: ${rangeText}) por ${user.name}.`,
                            ctaLabel: "Abrir Daily Brief",
                        },
                    },
                });
            }
        }
        if (pendingNotifications.length) scheduleNotifications(user.company_id, pendingNotifications);
        if (textsToTranslate.length) scheduleTranslations(user.company_id, textsToTranslate);
        const briefs = await getBriefs(user, { id });
        return NextResponse.json({ success: true, brief: briefs[0] });
    } catch (error: any) {
        if (inTransaction) await client.query("ROLLBACK").catch(() => {});
        console.error(error);
        return NextResponse.json({ error: error.status ? error.message : "Database error" }, { status: error.status ?? 500 });
    } finally {
        client.release();
    }
}
