import { format } from "date-fns";
import type { Department, SavedBrief, User } from "@/lib/types";

interface DayCellInfo {
  dateKey: string;
  dateObj: Date;
  isToday: boolean;
  state: "closed" | "not_closed" | "today" | "off";
  pct: number | null;
  doneReports: number;
  totalReports: number;
  unassigned: boolean;
  cover: boolean;
  uncovered: boolean;
  departmentId: string;
  departmentName: string;
}

interface DepartmentRowSummary {
  department: Department;
  cells: DayCellInfo[];
  avgPct: number | null;
  prevAvgPct: number | null;
  deltaPts: number | null;
  notClosedCount: number;
  workingDaysCount: number;
  daysBelow70: number;
  flaggedDaysCount: number;
}

interface DepartmentWindow {
  departments: Department[];
  briefs: SavedBrief[];
  users: User[];
  currentWindowDates: Date[];
  prevWindowDates: Date[];
  selectedDepartment: string;
  todayString: string;
}

export function buildDepartmentRows({
  departments, briefs, users, currentWindowDates, prevWindowDates, selectedDepartment, todayString,
}: DepartmentWindow): DepartmentRowSummary[] {
  const briefsByDate = new Map<string, SavedBrief[]>();
  for (const brief of briefs) {
    if (!brief.date) continue;
    const day = briefsByDate.get(brief.date);
    if (day) day.push(brief);
    else briefsByDate.set(brief.date, [brief]);
  }

  function buildCell(dep: Department, dateObj: Date): DayCellInfo {
    const dateKey = format(dateObj, "yyyy-MM-dd");
    const isToday = dateKey === todayString;
    const matches = (briefsByDate.get(dateKey) || []).filter((brief) => {
      const id = brief.department_id || users.find((u) => u.id === brief.lead_id)?.department_id;
      return id === dep.id || brief.department_name === dep.name;
    });
    const b = matches.find((item) => item.is_department_journal) || matches[0];
    const notStarted = b && !b.freezed && b.is_department_journal && b.duty_count === 0;
    const cell = { dateKey, dateObj, isToday, departmentId: dep.id, departmentName: dep.name };
    if (!b || (notStarted && !isToday)) {
      return {
        ...cell,
        state: isToday ? "today" : "off",
        pct: null,
        doneReports: 0,
        totalReports: 0,
        unassigned: false,
        cover: false,
        uncovered: false,
      };
    }

    const reports = b.reports || [];
    const activeReports = reports.filter((r) => !r.cancelled_at && !r.archived);
    const doneReports = activeReports.filter((r) => r.checked).length;
    const totalReports = activeReports.length;
    const pct = totalReports > 0 ? Math.round((doneReports / totalReports) * 100) : 100;

    const unassigned = activeReports.some((r) => !r.holder_id);
    const cover =
      Boolean(b.driving) ||
      (b.duties || []).some((d) => d.driving) ||
      (b.covered || []).length > 0;
    const hasUncoveredMarkers =
      (b.findings || []).some((f) => f.type === "high") ||
      (b.handoffs || []).some((h) => !h.responded_at);
    const state = isToday ? "today" : b.freezed ? "closed" : "not_closed";
    return {
      ...cell,
      state,
      pct: notStarted ? null : pct,
      doneReports,
      totalReports,
      unassigned,
      cover,
      uncovered: state === "not_closed" || hasUncoveredMarkers,
    };
  }

  const filteredDepts = selectedDepartment
    ? departments.filter((d) => d.name === selectedDepartment)
    : departments;

  return filteredDepts.map((dep) => {
    const cells = currentWindowDates.map((d) => buildCell(dep, d));
    const closedPeriodCells = cells.filter((c) => !c.isToday && c.state !== "off");
    const closedCellsOnly = closedPeriodCells.filter((c) => c.state === "closed" && c.pct !== null);
    const calcCells =
      closedCellsOnly.length > 0
        ? closedCellsOnly
        : closedPeriodCells.filter((c) => c.pct !== null);

    const avgPct =
      calcCells.length > 0
        ? Math.round(calcCells.reduce((acc, c) => acc + (c.pct || 0), 0) / calcCells.length)
        : null;

    const prevCells = prevWindowDates
      .map((d) => buildCell(dep, d))
      .filter((c) => c.state === "closed" && c.pct !== null);
    const prevAvgPct =
      prevCells.length > 0
        ? Math.round(prevCells.reduce((acc, c) => acc + (c.pct || 0), 0) / prevCells.length)
        : null;

    const deltaPts = avgPct !== null && prevAvgPct !== null ? avgPct - prevAvgPct : null;
    const notClosedCount = closedPeriodCells.filter((c) => c.state === "not_closed").length;
    const workingDaysCount = closedPeriodCells.length;
    const daysBelow70 = closedPeriodCells.filter((c) => c.pct !== null && c.pct < 70).length;
    const flaggedDaysCount = cells.filter(
      (c) => c.unassigned || c.cover || c.uncovered
    ).length;

    return {
      department: dep,
      cells,
      avgPct,
      prevAvgPct,
      deltaPts,
      notClosedCount,
      workingDaysCount,
      daysBelow70,
      flaggedDaysCount,
    };
  });
}
