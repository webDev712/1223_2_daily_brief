import { eachDayOfInterval, endOfMonth, format, startOfMonth } from "date-fns";
import { isDepartmentWorkingOn } from "@/lib/date";
import type { CompanyDayOff, Department, SavedBrief, Shift } from "@/lib/types";

export interface BriefCalendarSummary {
  id: number;
  date: string;
  department_id: string;
  is_department_journal: boolean;
  freezed: boolean;
  duty_count: number;
  reports_count: number;
  reports_done: number;
  unassigned_count: number;
  findings_count: number;
  open_findings_count: number;
  high_findings_count: number;
}

export type DepartmentActivityStatus = "not_started" | "progress" | "submitted" | "incomplete" | "off" | "no_reports" | "no_data" | "future";
export type DayStatus = "progress" | "ok" | "warn" | "error";

export interface DepartmentActivity {
  department: Department;
  briefId?: number;
  status: DepartmentActivityStatus;
  reports: number;
  completed: number;
  unassigned: number;
  findings: number;
  openFindings: number;
  highFindings: number;
  warning: boolean;
  critical: boolean;
}

export interface CalendarDayInfo {
  working: boolean;
  statuses: DayStatus[];
  incomplete: boolean;
}

export function hasDepartmentEmployees(department: Department) {
  return department.users?.some(user => !user.archived) === true;
}

export function summarizeBrief(brief: SavedBrief): BriefCalendarSummary {
  const reports = brief.reports.filter(report => !report.archived && !report.cancelled_at);
  const findings = brief.findings ?? [];
  const openFindings = findings.filter(finding => !finding.resolved);
  return {
    id: brief.id,
    date: brief.date,
    department_id: brief.department_id,
    is_department_journal: brief.is_department_journal,
    freezed: brief.freezed,
    duty_count: brief.duty_count,
    reports_count: reports.length,
    reports_done: reports.filter(report => report.checked).length,
    unassigned_count: reports.filter(report => !report.checked && !report.holder_id).length,
    findings_count: findings.length,
    open_findings_count: openFindings.length,
    high_findings_count: openFindings.filter(finding => finding.type === "high").length,
  };
}

export function getDepartmentActivities(
  summaries: BriefCalendarSummary[],
  departments: Department[],
  date: string,
  today: string,
  daysOff: CompanyDayOff[],
  shifts: Shift[]
): DepartmentActivity[] {
  return departments.filter(hasDepartmentEmployees).map(department => {
    const rows = summaries.filter(brief => brief.date === date && brief.department_id === department.id);
    const journal = rows.find(brief => brief.is_department_journal);
    const briefs = journal ? [journal] : rows;
    const reports = briefs.reduce((sum, brief) => sum + brief.reports_count, 0);
    const completed = briefs.reduce((sum, brief) => sum + brief.reports_done, 0);
    const unassigned = briefs.reduce((sum, brief) => sum + brief.unassigned_count, 0);
    const findings = briefs.reduce((sum, brief) => sum + brief.findings_count, 0);
    const openFindings = briefs.reduce((sum, brief) => sum + brief.open_findings_count, 0);
    const highFindings = briefs.reduce((sum, brief) => sum + brief.high_findings_count, 0);
    const submitted = briefs.length > 0 && briefs.every(brief => brief.freezed);
    const started = briefs.some(brief => brief.freezed || !brief.is_department_journal || brief.duty_count > 0 || brief.reports_done > 0);
    const working = isDepartmentWorkingOn(date, department, daysOff, shifts);
    let status: DepartmentActivityStatus;
    if (date > today) status = "future";
    else if (submitted) status = "submitted";
    else if (started) status = date === today ? "progress" : "incomplete";
    else if (!working) status = "off";
    else if (!briefs.length) status = "no_data";
    else if (!reports) status = "no_reports";
    else status = "not_started";
    return {
      department,
      briefId: journal?.id ?? (briefs.length === 1 ? briefs[0].id : undefined),
      status,
      reports,
      completed,
      unassigned,
      findings,
      openFindings,
      highFindings,
      warning: date <= today && (openFindings > highFindings || (status !== "off" && unassigned > 0) || (submitted && completed < reports)),
      critical: date <= today && (highFindings > 0 || (reports > 0 && (status === "not_started" || status === "incomplete"))),
    };
  });
}

export function buildCalendarDays(
  summaries: BriefCalendarSummary[],
  departments: Department[],
  month: Date,
  today: string,
  daysOff: CompanyDayOff[],
  shifts: Shift[]
): Record<string, CalendarDayInfo> {
  const days: Record<string, CalendarDayInfo> = {};
  for (const day of eachDayOfInterval({start: startOfMonth(month), end: endOfMonth(month)})) {
    const date = format(day, "yyyy-MM-dd");
    const rows = getDepartmentActivities(summaries, departments, date, today, daysOff, shifts);
    const participating = rows.filter(row => row.reports > 0 && ["not_started", "progress", "submitted", "incomplete"].includes(row.status));
    const statuses: DayStatus[] = [];
    if (date <= today) {
      if (participating.length) statuses.push(participating.every(row => row.status === "submitted") ? "ok" : "progress");
      if (rows.some(row => row.warning)) statuses.push("warn");
      if (rows.some(row => row.critical)) statuses.push("error");
    }
    days[date] = {
      working: participating.length > 0 || departments.some(department =>
        hasDepartmentEmployees(department) && isDepartmentWorkingOn(date, department, daysOff, shifts)),
      statuses,
      incomplete: participating.some(row => row.status === "incomplete"),
    };
  }
  return days;
}

export function briefHistoryHref(date: string, departments: Department[], findings = false) {
  const params = new URLSearchParams({date});
  for (const department of departments) params.append("department_id", department.id);
  if (findings) params.set("findings", "true");
  return `/brief-history?${params}`;
}
