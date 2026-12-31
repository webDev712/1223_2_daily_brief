import { isDepartmentWorkingOn } from "@/lib/date";
import capitalize from "@/lib/text";
import type { CompanyDayOff, Department, Report, SavedBrief, Shift, User } from "@/lib/types";
import { getReportStatusKey, type ReportStatusKey } from "./Reports";

export type BriefViewMode = "department" | "employee";
export type EmployeeReportGroupBy = "status" | "department" | "day_time" | "source";
export const UNASSIGNED_EMPLOYEE_ID = "__unassigned__";

export interface ReportEntry {
  report: Report;
  brief: SavedBrief;
}

export interface EmployeeOption {
  id: string;
  name: string;
  departmentId: string | null;
  departmentName: string | null;
  assigned: number;
  done: number;
  onDuty: boolean;
  isCurrentUser: boolean;
}

export interface UnjoinedBriefTarget {
  departmentId: string;
  departmentName: string;
  brief: SavedBrief | null;
  manual: boolean;
}

export interface ShiftMatchResolution {
  matched: { departmentId: string; departmentName: string; shiftId: string; shiftName: string; manual: boolean }[];
  unmatched: { departmentId: string; departmentName: string; manual: boolean; options: Shift[] }[];
}

const dayTimes = ["opening", "midday", "closing", "ongoing"];

const statusOrder: Record<ReportStatusKey, number> = {
  deadline: 0,
  pending: 1,
  unassigned: 2,
  done: 3,
};

function checkHour(time: string) {
  const [hour, period] = time.split(" ");
  if (period === "AM" && hour === "12") return 0;
  if (period === "PM" && hour !== "12") return Number(hour) + 12;
  return Number(hour);
}

function isActiveReport(report: Report) {
  return !report.archived && !report.cancelled_at && !report.transfer_at;
}

export function getDayJournalBriefs(allBriefs: SavedBrief[], dateString: string): SavedBrief[] {
  const byDept = new Map<string, SavedBrief[]>();
  for (const brief of allBriefs) {
    if (brief.date !== dateString) continue;
    const key = brief.department_id || String(brief.id);
    const list = byDept.get(key) ?? [];
    list.push(brief);
    byDept.set(key, list);
  }
  const result: SavedBrief[] = [];
  for (const rows of byDept.values()) {
    const journals = rows.filter(b => b.is_department_journal);
    result.push(...(journals.length ? journals : rows));
  }
  return result.sort((a, b) => (a.department_name || "").localeCompare(b.department_name || ""));
}

export function getEmployeeOptions({
  leads,
  currentUser,
  dayBriefs,
  departmentsToDisplay,
}: {
  leads: User[];
  currentUser: User;
  dayBriefs: SavedBrief[];
  departmentsToDisplay: Department[];
}): { employees: EmployeeOption[]; unassignedCount: number } {
  const visibleDeptIds = new Set<string>(departmentsToDisplay.map(d => d.id));
  for (const brief of dayBriefs) {
    if (brief.department_id) visibleDeptIds.add(brief.department_id);
  }

  const assignedMap = new Map<string, Map<number, Report>>();
  const activeDutyUsers = new Set<string>();
  const briefUsers = new Set<string>();
  const unassignedIds = new Set<number>();

  for (const brief of dayBriefs) {
    for (const duty of brief.duties ?? []) {
      briefUsers.add(duty.user_id);
      if (!duty.ended_at) activeDutyUsers.add(duty.user_id);
    }
    for (const report of brief.reports ?? []) {
      if (!isActiveReport(report)) continue;
      if (report.holder_id) {
        briefUsers.add(report.holder_id);
        let bucket = assignedMap.get(report.holder_id);
        if (!bucket) {
          bucket = new Map<number, Report>();
          assignedMap.set(report.holder_id, bucket);
        }
        bucket.set(report.id, report);
      } else if (!report.checked) {
        unassignedIds.add(report.id);
      }
    }
    for (const task of brief.tasks ?? []) {
      if (task.assigned_to_user_id) briefUsers.add(task.assigned_to_user_id);
    }
  }

  const candidates = new Map<string, { id: string; name: string; departmentId: string | null; departmentName: string | null }>();
  candidates.set(currentUser.id, {
    id: currentUser.id,
    name: currentUser.name,
    departmentId: currentUser.department_id ?? null,
    departmentName: currentUser.department ?? null,
  });

  for (const lead of leads) {
    if (lead.archived && lead.id !== currentUser.id) continue;
    const inVisibleDept = !!lead.department_id && visibleDeptIds.has(lead.department_id);
    if (lead.id === currentUser.id || inVisibleDept || briefUsers.has(lead.id)) {
      candidates.set(lead.id, {
        id: lead.id,
        name: lead.name,
        departmentId: lead.department_id ?? null,
        departmentName: lead.department ?? null,
      });
    }
  }

  const employees: EmployeeOption[] = [...candidates.values()]
    .map(item => {
      const reports = assignedMap.get(item.id);
      const list = reports ? [...reports.values()] : [];
      return {
        id: item.id,
        name: item.name,
        departmentId: item.departmentId,
        departmentName: item.departmentName,
        assigned: list.length,
        done: list.filter(r => r.checked).length,
        onDuty: activeDutyUsers.has(item.id),
        isCurrentUser: item.id === currentUser.id,
      };
    })
    .sort((a, b) => {
      if (a.isCurrentUser !== b.isCurrentUser) return a.isCurrentUser ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

  return { employees, unassignedCount: unassignedIds.size };
}

export function getEmployeeRelevantBriefs({
  dayBriefs,
  employeeId,
  employeeDepartmentId,
}: {
  dayBriefs: SavedBrief[];
  employeeId: string;
  employeeDepartmentId: string | null;
}): SavedBrief[] {
  const relevant = dayBriefs.filter(brief => {
    if (employeeDepartmentId && brief.department_id === employeeDepartmentId) return true;
    if ((brief.duties ?? []).some(d => d.user_id === employeeId)) return true;
    if ((brief.reports ?? []).some(r => r.holder_id === employeeId && !r.cancelled_at)) return true;
    if ((brief.tasks ?? []).some(t => t.assigned_to_user_id === employeeId)) return true;
    if ((brief.handoffs ?? []).some(h => h.to_user_id === employeeId || h.from_user_id === employeeId)) return true;
    return false;
  });

  return relevant.sort((a, b) => {
    const aHome = employeeDepartmentId && a.department_id === employeeDepartmentId ? 0 : 1;
    const bHome = employeeDepartmentId && b.department_id === employeeDepartmentId ? 0 : 1;
    if (aHome !== bHome) return aHome - bHome;
    return (a.department_name || "").localeCompare(b.department_name || "");
  });
}

export function getEmployeeReportEntries({
  dayBriefs,
  employeeId,
  employeeDepartmentId,
  isUnassignedView,
}: {
  dayBriefs: SavedBrief[];
  employeeId: string;
  employeeDepartmentId: string | null;
  isUnassignedView: boolean;
}): ReportEntry[] {
  const entries: ReportEntry[] = [];
  const seenReportIds = new Set<number>();
  const includeDeptUnassigned = !isUnassignedView && !!employeeDepartmentId;

  for (const brief of dayBriefs) {
    for (const report of brief.reports ?? []) {
      if (report.cancelled_at || report.archived) continue;
      if (seenReportIds.has(report.id)) continue;
      let include = false;
      if (isUnassignedView) {
        include = !report.holder_id && !report.transfer_at && !report.checked;
      } else if (report.holder_id === employeeId) {
        include = true;
      } else if (includeDeptUnassigned && !report.holder_id && brief.department_id === employeeDepartmentId) {
        include = true;
      }
      if (include) {
        seenReportIds.add(report.id);
        entries.push({ report, brief });
      }
    }
  }
  return entries;
}

export function getUnjoinedBriefTargets({
  dayBriefs,
  departments,
  departmentsWithoutBrief,
  daysOff,
  shifts,
  user,
  manager,
  dateString,
  todayString,
}: {
  dayBriefs: SavedBrief[];
  departments: Department[];
  departmentsWithoutBrief: Department[];
  daysOff: CompanyDayOff[];
  shifts: Shift[];
  user: User;
  manager: boolean;
  dateString: string;
  todayString: string;
}): UnjoinedBriefTarget[] {
  if (dateString !== todayString) return [];
  const targets = new Map<string, UnjoinedBriefTarget>();

  const canJoinBrief = (brief: SavedBrief) => {
    if (!brief.is_department_journal || brief.freezed || brief.date !== todayString) return false;
    if ((brief.duties ?? []).some(d => d.user_id === user.id && !d.ended_at)) return false;
    return manager || (user.permissions.update_brief && (
      user.department_id === brief.department_id
      || (brief.reports ?? []).some(r => r.holder_id === user.id && !r.cancelled_at)
    ));
  };

  for (const brief of dayBriefs) {
    const isHome = !!user.department_id && brief.department_id === user.department_id;
    const hasAssigned = (brief.reports ?? []).some(r => r.holder_id === user.id && !r.cancelled_at && !r.transfer_at);
    if ((isHome || hasAssigned) && canJoinBrief(brief)) {
      targets.set(brief.department_id, {
        departmentId: brief.department_id,
        departmentName: brief.department_name || departments.find(d => d.id === brief.department_id)?.name || "",
        brief,
        manual: false,
      });
    }
  }

  if (user.department_id && !targets.has(user.department_id)) {
    const existingHome = dayBriefs.find(b => b.department_id === user.department_id);
    if (!existingHome && (manager || user.permissions.update_brief)) {
      const homeDept = departments.find(d => d.id === user.department_id);
      const deptShifts = shifts.filter(s => !s.archived && (!s.department_id || String(s.department_id) === String(user.department_id)));
      if (homeDept && isDepartmentWorkingOn(dateString, homeDept, daysOff, deptShifts)) {
        targets.set(homeDept.id, {
          departmentId: homeDept.id,
          departmentName: homeDept.name,
          brief: null,
          manual: departmentsWithoutBrief.some(d => d.id === homeDept.id),
        });
      }
    }
  }

  return [...targets.values()].sort((a, b) => {
    const aHome = user.department_id && a.departmentId === user.department_id ? 0 : 1;
    const bHome = user.department_id && b.departmentId === user.department_id ? 0 : 1;
    if (aHome !== bHome) return aHome - bHome;
    return a.departmentName.localeCompare(b.departmentName);
  });
}

export function getDepartmentShiftOptions(shifts: Shift[], departmentId: string | null | undefined): Shift[] {
  return shifts.filter(s => !s.archived && (!s.department_id || !departmentId || String(s.department_id) === String(departmentId)));
}

export function resolveMultiDeptShiftMatches({
  primaryShiftId,
  primaryDepartmentId,
  targets,
  shifts,
}: {
  primaryShiftId: string;
  primaryDepartmentId: string;
  targets: UnjoinedBriefTarget[];
  shifts: Shift[];
}): ShiftMatchResolution {
  const matched: ShiftMatchResolution["matched"] = [];
  const unmatched: ShiftMatchResolution["unmatched"] = [];
  const primaryShift = shifts.find(s => String(s.id) === String(primaryShiftId));
  const normalizedName = primaryShift?.name?.trim().toLowerCase() ?? "";

  for (const target of targets) {
    if (target.departmentId === primaryDepartmentId) continue;
    const deptOptions = getDepartmentShiftOptions(shifts, target.departmentId);
    const exactMatch = normalizedName
      ? deptOptions.find(s => s.name.trim().toLowerCase() === normalizedName)
      : undefined;
    if (exactMatch) {
      matched.push({
        departmentId: target.departmentId,
        departmentName: target.departmentName,
        shiftId: String(exactMatch.id),
        shiftName: exactMatch.name,
        manual: target.manual,
      });
    } else {
      unmatched.push({
        departmentId: target.departmentId,
        departmentName: target.departmentName,
        manual: target.manual,
        options: deptOptions,
      });
    }
  }

  return { matched, unmatched };
}

export function groupReportEntries(
  entries: ReportEntry[],
  dayTimeFilter: string,
  isOverdue: (entry: ReportEntry) => boolean
): Record<ReportStatusKey, ReportEntry[]> {
  const groups: Record<ReportStatusKey, ReportEntry[]> = {
    deadline: [],
    pending: [],
    unassigned: [],
    done: [],
  };

  const sorted = [...entries].sort((a, b) => {
    const order = dayTimes.indexOf(a.report.day_time) - dayTimes.indexOf(b.report.day_time);
    if (order || !a.report.check_before || !b.report.check_before) return order;
    return checkHour(a.report.check_before) - checkHour(b.report.check_before);
  });

  for (const entry of sorted) {
    if (dayTimeFilter && dayTimeFilter.toLowerCase() !== (entry.report.day_time || "").toLowerCase()) continue;
    const key = getReportStatusKey(entry.report, () => isOverdue(entry));
    groups[key].push(entry);
  }
  return groups;
}

export function groupReportEntriesBy(
  entries: ReportEntry[],
  mode: Exclude<EmployeeReportGroupBy, "status">,
  dayTimeFilter: string,
  isOverdue: (entry: ReportEntry) => boolean,
  labels: {
    noSource: string;
    dayTimes: Record<string, string>;
  }
): { key: string; label: string; entries: ReportEntry[]; done: number; overdueCount: number }[] {
  const filtered = entries.filter(
    entry => !dayTimeFilter || dayTimeFilter.toLowerCase() === (entry.report.day_time || "").toLowerCase()
  );
  const buckets = new Map<string, { key: string; label: string; order: number; entries: ReportEntry[] }>();

  for (const entry of filtered) {
    let key = "";
    let label = "";
    let order = 1;
    if (mode === "department") {
      key = entry.brief.department_id || String(entry.brief.id);
      label = entry.brief.department_name || "—";
      order = 0;
    } else if (mode === "day_time") {
      const raw = (entry.report.day_time || "").toLowerCase();
      key = raw || "__other__";
      label = raw ? (labels.dayTimes[raw] || capitalize(raw)) : "—";
      const idx = dayTimes.indexOf(raw);
      order = idx >= 0 ? idx : dayTimes.length;
    } else if (mode === "source") {
      const raw = (entry.report.external_source === "invenasset" ? "InvenAsset" : entry.report.source || "").trim();
      key = raw ? raw.toLowerCase() : "__none__";
      label = raw || labels.noSource;
      order = raw ? 0 : 1;
    }
    const existing = buckets.get(key);
    if (existing) existing.entries.push(entry);
    else buckets.set(key, { key, label, order, entries: [entry] });
  }

  return [...buckets.values()]
    .sort((a, b) => a.order - b.order || a.label.localeCompare(b.label))
    .map(bucket => {
      const sorted = [...bucket.entries].sort((a, b) => {
        const stDiff = statusOrder[getReportStatusKey(a.report, () => isOverdue(a))]
          - statusOrder[getReportStatusKey(b.report, () => isOverdue(b))];
        if (stDiff) return stDiff;
        const dtDiff = dayTimes.indexOf(a.report.day_time) - dayTimes.indexOf(b.report.day_time);
        if (dtDiff || !a.report.check_before || !b.report.check_before) return dtDiff;
        return checkHour(a.report.check_before) - checkHour(b.report.check_before);
      });
      return {
        key: bucket.key,
        label: bucket.label,
        entries: sorted,
        done: sorted.filter(e => e.report.checked).length,
        overdueCount: sorted.filter(e => !e.report.checked && e.report.holder_id && isOverdue(e)).length,
      };
    });
}
