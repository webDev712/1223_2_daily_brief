import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { pool } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import getReportsTypes from "@/lib/config";
import { defaultStarterShift, starterShifts } from "@/lib/starterShifts";
import { getStarterLibrary } from "@/lib/starterLibrary";
import { saveReportSchedules, syncDepartmentReports, validateReportAssignment } from "@/lib/briefs";
import { scheduleTranslations } from "@/lib/aiClient";
import { ensureNotificationSchema } from "@/lib/notifications";

interface RawScheduleInput {
  slot_key?: unknown;
  once_per?: unknown;
  weekday_mask?: unknown;
  month_day?: unknown;
  day_time?: unknown;
  shift_id?: unknown;
  starterShift?: unknown;
  holder_id?: unknown;
  check_before?: unknown;
}

interface HttpError extends Error {
  status?: number;
}

const VALID_METRICS = new Set(["No Metric", "Count", "Metric", "Yes/No", "Free-text", "Image"]);
const UUID_RE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function GET() {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return NextResponse.json(getStarterLibrary());
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const client = await pool.connect();
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const canEditReports = user.id === user.main_admin_id || user.permissions.edit_reports === true;
    const canManageDepartments =
      user.id === user.main_admin_id ||
      user.role?.toLowerCase() === "manager" ||
      user.permissions.manage_configuration === true ||
      user.permissions.edit_app_settings === true ||
      user.permissions.reasign_reports === true ||
      (user.permissions.see_all_briefs === true && user.permissions.update_brief === true);

    if (!canEditReports) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await request.json();
    const departmentsInput = Array.isArray(body?.departments) ? body.departments : [];
    if (!departmentsInput.length) {
      return NextResponse.json({ error: "no_departments_selected" }, { status: 400 });
    }

    const validSources = new Set(getReportsTypes());
    const companyId = user.company_id;
    let createdDepartments = 0;
    let createdReports = 0;
    const resolvedDepartments: Array<{ id: string; name: string }> = [];
    const textsToTranslate: string[] = [];

    await ensureNotificationSchema();
    await client.query("BEGIN");
    await client.query("SELECT id FROM company WHERE id = $1 FOR UPDATE", [companyId]);

    for (const deptItem of departmentsInput) {
      const deptName = typeof deptItem?.name === "string" ? deptItem.name.trim() : "";
      const deptIdParam = typeof deptItem?.departmentId === "string" ? deptItem.departmentId.trim() : "";
      if (!deptName && !deptIdParam) {
        throw Object.assign(new Error("invalid_department"), { status: 400 });
      }

      let resolvedDept: { id: string; name: string } | null = null;
      if (deptIdParam && UUID_RE.test(deptIdParam)) {
        const byId = await client.query(
          "SELECT id, name FROM department WHERE id = $1::uuid AND company_id = $2 AND is_main IS TRUE LIMIT 1",
          [deptIdParam, companyId]
        );
        if (byId.rows.length) {
          resolvedDept = byId.rows[0];
        }
      }

      if (!resolvedDept && deptName) {
        const byName = await client.query(
          "SELECT id, name FROM department WHERE company_id = $1 AND is_main IS TRUE AND LOWER(TRIM(name)) = LOWER($2) LIMIT 1",
          [companyId, deptName]
        );
        if (byName.rows.length) {
          resolvedDept = byName.rows[0];
        }
      }

      const newShifts = new Map<string, number>();
      if (!resolvedDept) {
        if (!canManageDepartments) {
          throw Object.assign(new Error("Forbidden"), { status: 403 });
        }
        const picks = deptItem.shifts ?? [defaultStarterShift];
        if (!deptName || !Array.isArray(picks) || !picks.length || picks.some(name => !starterShifts.includes(name))) {
          throw Object.assign(new Error("invalid_schedule"), { status: 400 });
        }
        const insertedDept = await client.query(
          "INSERT INTO department (name, is_main, company_id) VALUES ($1, TRUE, $2) RETURNING id, name",
          [deptName, companyId]
        );
        resolvedDept = insertedDept.rows[0];
        const insertedShifts = await client.query(
          `INSERT INTO shift (name, archived, company_id, department_id, working_days_mask)
           SELECT selected.name, false, d.company_id, d.id, d.working_days_mask
           FROM department d CROSS JOIN unnest($3::text[]) AS selected(name)
           WHERE d.company_id = $1 AND d.id = $2
           RETURNING id, name`,
          [companyId, insertedDept.rows[0].id, [...new Set(picks)]]
        );
        for (const shift of insertedShifts.rows) newShifts.set(shift.name, shift.id);
        createdDepartments += 1;
      }

      if (!resolvedDept) {
        throw Object.assign(new Error("invalid_department"), { status: 400 });
      }
      resolvedDepartments.push(resolvedDept);
      if (resolvedDept.name) textsToTranslate.push(resolvedDept.name);

      const reportsInput = Array.isArray(deptItem?.reports) ? deptItem.reports : [];
      for (const reportItem of reportsInput) {
        const reportName = typeof reportItem?.name === "string" ? reportItem.name.trim() : "";
        const source = typeof reportItem?.source === "string" ? reportItem.source : "";
        const metric = typeof reportItem?.metric === "string" ? reportItem.metric : "No Metric";
        const metricFrom = Number.isFinite(Number(reportItem?.metric_range_from))
          ? Number(reportItem.metric_range_from)
          : 0;
        const metricTo = Number.isFinite(Number(reportItem?.metric_range_to))
          ? Number(reportItem.metric_range_to)
          : 100;

        if (!reportName || !validSources.has(source) || !VALID_METRICS.has(metric)) {
          throw Object.assign(new Error("invalid_report"), { status: 400 });
        }

        const rawSchedules: RawScheduleInput[] = Array.isArray(reportItem?.schedules)
          ? reportItem.schedules
          : [];
        for (const slot of rawSchedules) {
          if (slot?.starterShift !== undefined) {
            const id = typeof slot.starterShift === "string" && newShifts.get(slot.starterShift);
            if (!id) throw Object.assign(new Error("invalid_schedule"), { status: 400 });
            slot.shift_id = id;
          }
        }
        const normalizedSchedules = rawSchedules.map((slot, idx) => ({
          slot_key: typeof slot?.slot_key === "string" && UUID_RE.test(slot.slot_key) ? slot.slot_key : randomUUID(),
          position: idx + 1,
          once_per: slot?.once_per as "day" | "week" | "month",
          weekday_mask: slot?.once_per === "week" ? Number(slot?.weekday_mask) : null,
          month_day: slot?.once_per === "month" ? Number(slot?.month_day) : null,
          day_time: slot?.day_time as "opening" | "midday" | "closing" | "ongoing",
          shift_id: slot?.shift_id !== null && slot?.shift_id !== undefined && slot?.shift_id !== ""
            ? Number(slot.shift_id)
            : null,
          holder_id: typeof slot?.holder_id === "string" && slot.holder_id ? slot.holder_id : null,
          check_before: typeof slot?.check_before === "string" && slot.check_before ? slot.check_before : null,
        }));

        const assignedTo = {
          all: { assigned: false, list: [] },
          person: { assigned: false, list: [] },
          department: { assigned: true, list: [resolvedDept.id] },
        };

        await validateReportAssignment(client, companyId, {
          name: reportName,
          source,
          metric,
          metric_range_from: metricFrom,
          metric_range_to: metricTo,
          archived: false,
          assigned_to: assignedTo,
          schedules: normalizedSchedules,
        });

        const insertedReport = await client.query(
          `INSERT INTO report (name, source, archived, assigned_to, company_id, metric, metric_range_from, metric_range_to, department_id)
           VALUES ($1, $2, FALSE, $3, $4, $5, $6, $7, $8)
           RETURNING id`,
          [reportName, source, assignedTo, companyId, metric, metricFrom, metricTo, null]
        );
        const reportId = insertedReport.rows[0].id;
        await saveReportSchedules(client, companyId, reportId, normalizedSchedules);
        await syncDepartmentReports(client, companyId, reportId);
        textsToTranslate.push(reportName);
        createdReports += 1;
      }
    }

    await client.query("COMMIT");
    if (textsToTranslate.length) scheduleTranslations(companyId, textsToTranslate);
    return NextResponse.json({
      success: true,
      createdDepartments,
      createdReports,
      departments: resolvedDepartments,
    });
  } catch (error: unknown) {
    await client.query("ROLLBACK");
    console.error(error);
    const err = error as HttpError;
    return NextResponse.json(
      { error: err?.status ? err.message : "Database Error" },
      { status: err?.status ?? 500 }
    );
  } finally {
    client.release();
  }
}
