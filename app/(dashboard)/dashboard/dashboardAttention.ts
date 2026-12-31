import { getDeadlineDelayMinutes, isDepartmentWorkingOn, isShiftWorkingOn, WORKDAY_CUTOFF_HOUR } from "@/lib/date";
import type { CompanyDayOff, Department, Finding, Report, SavedBrief, Shift, TimeOffPeriod, User } from "@/lib/types";
import { hasDepartmentEmployees } from "./dashboardActivity";

export type AttentionSeverity = "critical" | "warning" | "info";
export type AttentionType = "uncovered" | "not_started" | "not_closed" | "unassigned" | "overdue" | "handoff" | "finding" | "ppoh_mention";

export interface AttentionAlert {
  id: string;
  type: AttentionType;
  severity: AttentionSeverity;
  department: Department;
  briefId: number;
  date: string;
  reports: Report[];
  owner?: User;
  period?: TimeOffPeriod;
  finding?: Finding;
  fromName?: string;
  toName?: string;
  requestedAt?: string | null;
  ppohMention?: {
    logId: string;
    url: string;
    title: string;
    body: string;
    actorName?: string;
    employeeName?: string;
    departmentName?: string;
  };
}

const SEVERITY_ORDER: Record<AttentionSeverity, number> = { critical: 0, warning: 1, info: 2 };
const TYPE_ORDER: Record<AttentionType, number> = { uncovered: 0, finding: 1, not_started: 2, not_closed: 3, overdue: 4, unassigned: 5, handoff: 6, ppoh_mention: 7 };

export function buildAttentionAlerts(
  briefs: SavedBrief[],
  departments: Department[],
  periods: TimeOffPeriod[],
  shifts: Shift[],
  daysOff: CompanyDayOff[],
  today: string,
  timezone: string,
  now: Date
): AttentionAlert[] {
  const alerts: AttentionAlert[] = [];
  const absences = periods.filter(period => period.start_date <= today && period.end_date >= today);
  const absentIds = new Set(absences.map(period => period.employee_id));
  const clock = new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const minutes = Number(clock.find(part => part.type === "hour")?.value) * 60 + Number(clock.find(part => part.type === "minute")?.value);
  const workdayMinutes = (minutes - WORKDAY_CUTOFF_HOUR * 60 + 1440) % 1440;

  for (const department of departments.filter(hasDepartmentEmployees)) {
    const brief = briefs.find(row => row.department_id === department.id && row.date === today);
    if (!brief) continue;
    const employees = department.users ?? [];
    const owner = employees.find(employee => !employee.archived && !absentIds.has(employee.id) && employee.user_role.toLowerCase().includes("lead"));
    const reports = brief.reports.filter(report => !report.archived && !report.cancelled_at && !report.transfer_at);
    const pending = reports.filter(report => !report.checked);
    const base = { department, briefId: brief.id, date: today, owner };
    const uncoveredIds = new Set<number>();
    const working = isDepartmentWorkingOn(today, department, daysOff, shifts);

    if (working && !brief.freezed) {
      for (const period of absences) {
        const uncovered = pending.filter(report =>
          (report.holder_id === period.employee_id || (!report.holder_id && report.planned_holder_id === period.employee_id))
          && period.reports.some(planned => planned.date === today && planned.department_id === department.id
            && planned.report_id === report.report_id && planned.slot_key === report.slot_key && !planned.replacement_user_id));
        if (!uncovered.length) continue;
        uncovered.forEach(report => uncoveredIds.add(report.id));
        alerts.push({ ...base, id: `uncovered:${brief.id}:${period.id}`, type: "uncovered", severity: "critical", reports: uncovered, period });
      }

      const activeShifts = shifts.filter(shift => !shift.archived && (!shift.department_id || shift.department_id === department.id)
        && isShiftWorkingOn(today, shift, daysOff));
      const shiftTimes = activeShifts.map(shift => [...shift.name.matchAll(/(\d{1,2}):(\d{2})\s*(AM|PM)/gi)]
        .map(([, hour, minute, period]) => ((Number(hour) % 12 + (period.toUpperCase() === "PM" ? 12 : 0)) * 60
          + Number(minute) - WORKDAY_CUTOFF_HOUR * 60 + 1440) % 1440));
      const overdue = pending.filter(report => getDeadlineDelayMinutes(report.check_before, timezone, now, today) > 0);
      const startPassed = shiftTimes.some(times => times[0] !== undefined && workdayMinutes >= times[0]);
      const endPassed = shiftTimes.length > 0 && shiftTimes.every(times => times[1] !== undefined && workdayMinutes >= times[1]);
      const notStarted = brief.is_department_journal && brief.duty_count === 0 && !reports.some(report => report.checked);

      if (pending.length && notStarted && (startPassed || overdue.length > 0)) {
        alerts.push({ ...base, id: `not_started:${brief.id}`, type: "not_started", severity: "critical", reports: pending });
      } else if (reports.length > 0 && !notStarted && endPassed) {
        alerts.push({ ...base, id: `not_closed:${brief.id}`, type: "not_closed", severity: pending.length ? "critical" : "warning", reports: pending });
      } else {
        const unassigned = pending.filter(report => !uncoveredIds.has(report.id) && !report.holder_id && (!notStarted || overdue.includes(report)));
        if (unassigned.length) alerts.push({ ...base, id: `unassigned:${brief.id}`, type: "unassigned", severity: "warning", reports: unassigned });
        const assignedOverdue = overdue.filter(report => report.holder_id && !uncoveredIds.has(report.id));
        if (assignedOverdue.length) alerts.push({ ...base, id: `overdue:${brief.id}`, type: "overdue", severity: "critical", reports: assignedOverdue });
      }
    }

    for (const handoff of brief.handoffs) {
      if (brief.freezed || (handoff.status && handoff.status !== "pending")) continue;
      const reports = pending.filter(report => report.holder_id === handoff.from_user_id);
      if (!reports.length) continue;
      alerts.push({ ...base, id: `handoff:${handoff.id}`, type: "handoff", severity: "warning", reports,
        owner: employees.find(employee => employee.id === handoff.to_user_id) ?? owner,
        fromName: handoff.from_name, toName: handoff.to_name, requestedAt: handoff.requested_at });
    }

    for (const [index, finding] of (brief.findings ?? []).entries()) {
      if (finding.resolved) continue;
      alerts.push({ ...base, id: `finding:${brief.id}:${finding.id ?? index}`, type: "finding",
        severity: finding.type === "high" ? "critical" : finding.type === "moderate" ? "warning" : "info", reports: [], finding,
        owner: employees.find(employee => employee.id === finding.assigned_to_user_id) ?? owner });
    }
  }

  return alerts.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]
    || TYPE_ORDER[a.type] - TYPE_ORDER[b.type] || a.department.name.localeCompare(b.department.name) || a.id.localeCompare(b.id));
}
