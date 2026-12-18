"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  differenceInCalendarDays,
  endOfDay,
  endOfMonth,
  endOfWeek,
  format,
  isYesterday,
  parse,
  startOfDay,
  startOfMonth,
  startOfWeek,
  subDays,
  subMonths,
  subWeeks,
} from "date-fns";
import { enUS, es } from "date-fns/locale";
import { useLocale, useTranslations } from "next-intl";
import { DateRangePicker, createStaticRanges, type Range, type RangeKeyDict } from "react-date-range";
import "react-date-range/dist/styles.css";
import "react-date-range/dist/theme/default.css";
import { toast } from "sonner";
import Loader from "@/app/src/components/Loader";
import MentionsHelper from "@/app/src/components/MentionsHelper";
import { sendMessageGlobal } from "@/app/src/components/Chat";
import { useDate } from "@/app/src/components/DateContext";
import { useUser } from "@/app/src/components/UserProvider";
import { Department, ProductionRow, SavedBrief, User } from "@/lib/types";
import { Badge, Button, Modal, PageHeader, SearchSelect, SearchSelectOption, SegmentedTabs } from "@/app/src/ui";
import { PRODUCTION_DASHBOARD_LEGACY_UI } from "./productionDashboardConfig";
import EmployeePerformance from "./EmployeePerformance";
import Below90Report from "./Below90Report";
import styles from "./productionDashboard.module.css";

type ActiveTab = "departments" | "employees";
type PeriodDays = "7" | "14" | "30" | "90";
type EmpPeriodPreset = "yesterday" | "7" | "14" | "30" | "90" | "custom";
type DeptSortMode = "lowest" | "highest" | "name";
type EmpStatusFilter = "all" | "above" | "below" | "no_data";
type DeptKpiFilter = "all" | "not_closed" | "flagged" | "attention";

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

const AVATAR_PALETTE = [
  "#7C5CBF",
  "#4361EE",
  "#0EA5A0",
  "#12B76A",
  "#F79009",
  "#E11D48",
];

function getInitials(name?: string | null): string {
  const clean = (name || "").trim();
  if (!clean) return "U";
  const parts = clean.split(/\s+/);
  if (parts.length === 1) return parts[0].charAt(0).toUpperCase();
  return `${parts[0].charAt(0)}${parts[parts.length - 1].charAt(0)}`.toUpperCase();
}

function getAvatarBg(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length];
}

function csvCell(value: string | number): string {
  const str = String(value ?? "");
  return `"${str.replace(/"/g, '""')}"`;
}

function ChevronRightIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="M6.75 4.5L11.25 9L6.75 13.5"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CheckCircleIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="M16.5 8.31V9C16.4991 10.6173 15.9754 12.191 15.007 13.4864C14.0386 14.7817 12.6775 15.7294 11.1265 16.1879C9.57557 16.6465 7.91794 16.5914 6.40085 16.0309C4.88376 15.4704 3.58849 14.4346 2.70822 13.0778C1.82795 11.721 1.40984 10.116 1.51626 8.50223C1.62267 6.88842 2.24791 5.35224 3.29873 4.12281C4.34955 2.89338 5.76956 2.03654 7.34714 1.68011C8.92472 1.32368 10.5753 1.48675 12.0525 2.145"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M16.5 3L9 10.5075L6.75 8.2575"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ClockAlertIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="M9 16.5C13.1421 16.5 16.5 13.1421 16.5 9C16.5 4.85786 13.1421 1.5 9 1.5C4.85786 1.5 1.5 4.85786 1.5 9C1.5 13.1421 4.85786 16.5 9 16.5Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M9 4.5V9L12 10.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function AlertTriangleIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="M7.7175 2.89501L1.365 13.5C1.23402 13.7268 1.16472 13.984 1.16399 14.2459C1.16326 14.5078 1.23112 14.7654 1.36083 14.9929C1.49054 15.2205 1.67758 15.4099 1.90335 15.5425C2.12912 15.675 2.38575 15.7461 2.6475 15.7485H15.3525C15.6142 15.7461 15.8709 15.675 16.0966 15.5425C16.3224 15.4099 16.5095 15.2205 16.6392 14.9929C16.7689 14.7654 16.8367 14.5078 16.836 14.2459C16.8353 13.984 16.766 13.7268 16.635 13.5L10.2825 2.89501C10.1488 2.67458 9.96054 2.49235 9.73589 2.36587C9.51124 2.2394 9.25779 2.17294 9 2.17294C8.74221 2.17294 8.48876 2.2394 8.26411 2.36587C8.03946 2.49235 7.85119 2.67458 7.7175 2.89501Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M9 6.75V9.75" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M9 12.75H9.0075" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function TrendIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="M16.5 5.25L10.125 11.625L6.375 7.875L1.5 12.75"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M12 5.25H16.5V9.75"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function TargetIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <circle cx="9" cy="9" r="7.5" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="9" cy="9" r="4.5" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="9" cy="9" r="1.5" fill="currentColor" />
    </svg>
  );
}

function InfoCircleIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <circle cx="9" cy="9" r="7.5" stroke="currentColor" strokeWidth="1.6" />
      <path d="M9 12V8.25" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="9" cy="5.75" r="0.85" fill="currentColor" />
    </svg>
  );
}

function CalendarIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <rect
        x="2.25"
        y="3"
        width="13.5"
        height="12.75"
        rx="2"
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <path d="M2.25 7.5H15.75" stroke="currentColor" strokeWidth="1.6" />
      <path d="M6 1.5V4.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M12 1.5V4.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function MessageIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="M15.75 8.625C15.7526 9.6149 15.5213 10.5914 15.075 11.475C14.5458 12.5338 13.7323 13.4244 12.7256 14.047C11.7189 14.6696 10.5588 14.9995 9.375 15C8.3851 15.0026 7.40859 14.7713 6.525 14.325L2.25 15.75L3.675 11.475C3.2287 10.5914 2.99742 9.6149 3 8.625C3.00046 7.4412 3.33039 6.28108 3.95299 5.27439C4.57559 4.2677 5.46618 3.45418 6.525 2.925C7.40859 2.4787 8.3851 2.24742 9.375 2.25H9.75C11.3132 2.33624 12.7898 2.99607 13.8969 4.10313C15.0039 5.21019 15.6638 6.68675 15.75 8.25V8.625Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function ProductionDashboard() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const t = useTranslations("ProductionDashboard");
  const locale = useLocale();
  const dfLocale = locale.startsWith("es") ? es : enUS;
  const user = useUser();
  const { today: todayString } = useDate();

  const paramDate = searchParams.get("date");
  const paramEmployeeId = searchParams.get("employee_id");

  const todayDate = useMemo(
    () => parse(todayString, "yyyy-MM-dd", new Date()),
    [todayString]
  );
  const yesterdayDate = useMemo(() => subDays(todayDate, 1), [todayDate]);

  const [activeTab, setActiveTab] = useState<ActiveTab>("employees");
  const [periodDays, setPeriodDays] = useState<PeriodDays>("14");
  const [empPeriodPreset, setEmpPeriodPreset] = useState<EmpPeriodPreset>(
    paramDate ? "custom" : "yesterday"
  );
  const [selectedDepartment, setSelectedDepartment] = useState("");
  const [deptSort, setDeptSort] = useState<DeptSortMode>("lowest");
  const [deptKpiFilter, setDeptKpiFilter] = useState<DeptKpiFilter>("all");

  const [empStatusFilter, setEmpStatusFilter] = useState<EmpStatusFilter>("all");
  const [showAllEmployees, setShowAllEmployees] = useState(false);
  const [showPpohInfo, setShowPpohInfo] = useState(false);

  const [dateFrom, setDateFrom] = useState<Date>(() =>
    paramDate ? parse(paramDate, "MM-dd-yyyy", new Date()) : yesterdayDate
  );
  const [dateTo, setDateTo] = useState<Date>(() =>
    paramDate ? parse(paramDate, "MM-dd-yyyy", new Date()) : yesterdayDate
  );
  const [showDateRange, setShowDateRange] = useState(false);
  const [draftRange, setDraftRange] = useState<Range>({
    startDate: dateFrom,
    endDate: dateTo,
    key: "selection",
  });
  const [selectedEmployeeFilter, setSelectedEmployeeFilter] = useState(
    paramEmployeeId || ""
  );
  const [allNotesModalOpen, setAllNotesModalOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [briefs, setBriefs] = useState<SavedBrief[]>([]);
  const [users, setUsers] = useState<User[]>([]);

  const [ppohRows, setPpohRows] = useState<ProductionRow[]>([]);
  const [prevDayPpohRows, setPrevDayPpohRows] = useState<ProductionRow[]>([]);
  const [smrtDepartments, setSmrtDepartments] = useState<string[]>([]);
  const [smrtEmployees, setSmrtEmployees] = useState<{ id: number; name: string }[]>([]);

  const [performanceRow, setPerformanceRow] = useState<ProductionRow | null>(null);
  const [noteModalRowId, setNoteModalRowId] = useState<string | null>(null);
  const [activeNoteRowId, setActiveNoteRowId] = useState<string | null>(null);
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [savingRowId, setSavingRowId] = useState<string | null>(null);
  const [findingCursor, setFindingCursor] = useState(0);
  const [mentionedUsersByRow, setMentionedUsersByRow] = useState<Record<string, string[]>>({});
  const textareaRefs = useRef<Map<string, HTMLTextAreaElement>>(new Map());

  const periodInt = parseInt(periodDays, 10);

  const briefFetchRange = useMemo(() => {
    const start = subDays(todayDate, periodInt * 2);
    return {
      from: format(start, "yyyy-MM-dd"),
      to: todayString,
    };
  }, [todayDate, periodInt, todayString]);

  const effectiveFrom = useMemo(() => {
    if (empPeriodPreset === "yesterday") return yesterdayDate;
    if (empPeriodPreset === "custom") return dateFrom;
    return subDays(todayDate, Math.max(0, parseInt(empPeriodPreset, 10) - 1));
  }, [empPeriodPreset, yesterdayDate, todayDate, dateFrom]);

  const effectiveTo = useMemo(() => {
    if (empPeriodPreset === "yesterday") return yesterdayDate;
    if (empPeriodPreset === "custom") return dateTo;
    return todayDate;
  }, [empPeriodPreset, yesterdayDate, todayDate, dateTo]);

  const prevComparisonRange = useMemo(() => {
    const span = Math.max(1, differenceInCalendarDays(effectiveTo, effectiveFrom) + 1);
    return {
      from: subDays(effectiveFrom, span),
      to: subDays(effectiveFrom, 1),
    };
  }, [effectiveFrom, effectiveTo]);

  const loadData = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const fromStr = format(effectiveFrom, "yyyy-MM-dd");
      const toStr = format(effectiveTo, "yyyy-MM-dd");
      const prevFromStr = format(prevComparisonRange.from, "yyyy-MM-dd");
      const prevToStr = format(prevComparisonRange.to, "yyyy-MM-dd");

      const [depsRes, briefsRes, usersRes, ppohRes, prevPpohRes] = await Promise.all([
        fetch("/api/departments", { signal }),
        fetch(`/api/brief_history?date_from=${briefFetchRange.from}&date_to=${briefFetchRange.to}&sync=false`, { signal }),
        fetch("/api/users", { signal }),
        fetch(`/api/ppohMaster?page=1&page_size=10000&from_date=${fromStr}&to_date=${toStr}`, { signal }),
        fetch(`/api/ppohMaster?page=1&page_size=10000&from_date=${prevFromStr}&to_date=${prevToStr}`, { signal }),
      ]);

      if (signal?.aborted) return;

      if (depsRes.ok) {
        const depsData: Department[] = await depsRes.json();
        setDepartments(
          depsData
            .filter((d) => d.is_main)
            .sort((a, b) => a.name.localeCompare(b.name))
        );
      }

      if (briefsRes.ok) {
        const briefsData = await briefsRes.json();
        setBriefs(Array.isArray(briefsData) ? briefsData : []);
      }

      if (usersRes.ok) {
        const usersData = await usersRes.json();
        setUsers(Array.isArray(usersData) ? usersData : []);
      }

      if (ppohRes.ok) {
        const ppohData = await ppohRes.json();
        setPpohRows(Array.isArray(ppohData.rows) ? ppohData.rows : []);
        setSmrtDepartments(
          Array.isArray(ppohData.departments)
            ? ppohData.departments.filter((d: string) => Boolean(d))
            : []
        );
        setSmrtEmployees(Array.isArray(ppohData.employees) ? ppohData.employees : []);
      }

      if (prevPpohRes.ok) {
        const prevData = await prevPpohRes.json();
        setPrevDayPpohRows(Array.isArray(prevData.rows) ? prevData.rows : []);
      }
    } catch (error) {
      if (signal?.aborted || (error instanceof DOMException && error.name === "AbortError")) {
        return;
      }
      toast.error("Failed to load dashboard data");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [briefFetchRange.from, briefFetchRange.to, effectiveFrom, effectiveTo, prevComparisonRange.from, prevComparisonRange.to]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = Promise.resolve().then(() => loadData(controller.signal));
    void timer;
    return () => controller.abort();
  }, [loadData]);

  const departmentFilterOptions = useMemo(() => {
    const names = new Set<string>();
    departments.forEach((d) => names.add(d.name));
    smrtDepartments.forEach((d) => names.add(d));
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [departments, smrtDepartments]);

  const currentWindowDates = useMemo(() => {
    const list: Date[] = [];
    for (let i = periodInt; i >= 0; i -= 1) {
      list.push(subDays(todayDate, i));
    }
    return list;
  }, [periodInt, todayDate]);

  const prevWindowDates = useMemo(() => {
    const list: Date[] = [];
    for (let i = periodInt * 2; i > periodInt; i -= 1) {
      list.push(subDays(todayDate, i));
    }
    return list;
  }, [periodInt, todayDate]);

  const departmentRows = useMemo<DepartmentRowSummary[]>(() => {
    const buildCell = (dep: Department, dateObj: Date): DayCellInfo => {
      const dateKey = format(dateObj, "yyyy-MM-dd");
      const isTodayCell = dateKey === todayString;
      const dayBriefs = briefs.filter((b) => {
        const deptId =
          b.department_id ||
          users.find((u) => u.id === b.lead_id)?.department_id;
        return b.date === dateKey && (deptId === dep.id || b.department_name === dep.name);
      });

      if (dayBriefs.length === 0) {
        return {
          dateKey,
          dateObj,
          isToday: isTodayCell,
          state: isTodayCell ? "today" : "off",
          pct: null,
          doneReports: 0,
          totalReports: 0,
          unassigned: false,
          cover: false,
          uncovered: false,
          departmentId: dep.id,
          departmentName: dep.name,
        };
      }

      const b = dayBriefs.find((item) => item.is_department_journal) || dayBriefs[0];
      const notStarted = !b.freezed && b.is_department_journal && b.duty_count === 0;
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

      if (isTodayCell) {
        return {
          dateKey,
          dateObj,
          isToday: true,
          state: "today",
          pct: notStarted ? null : pct,
          doneReports,
          totalReports,
          unassigned,
          cover,
          uncovered: hasUncoveredMarkers,
          departmentId: dep.id,
          departmentName: dep.name,
        };
      }

      if (notStarted) {
        return {
          dateKey,
          dateObj,
          isToday: false,
          state: "off",
          pct: null,
          doneReports: 0,
          totalReports: 0,
          unassigned: false,
          cover: false,
          uncovered: false,
          departmentId: dep.id,
          departmentName: dep.name,
        };
      }

      if (!b.freezed) {
        return {
          dateKey,
          dateObj,
          isToday: false,
          state: "not_closed",
          pct,
          doneReports,
          totalReports,
          unassigned,
          cover,
          uncovered: true,
          departmentId: dep.id,
          departmentName: dep.name,
        };
      }

      return {
        dateKey,
        dateObj,
        isToday: false,
        state: "closed",
        pct,
        doneReports,
        totalReports,
        unassigned,
        cover,
        uncovered: hasUncoveredMarkers,
        departmentId: dep.id,
        departmentName: dep.name,
      };
    };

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
  }, [departments, briefs, users, currentWindowDates, prevWindowDates, selectedDepartment, todayString]);

  const deptKpiStats = useMemo(() => {
    const withAvg = departmentRows.filter((r) => r.avgPct !== null);
    const overallAvg = withAvg.length
      ? Math.round(withAvg.reduce((sum, r) => sum + (r.avgPct || 0), 0) / withAvg.length)
      : null;

    const withPrev = departmentRows.filter((r) => r.prevAvgPct !== null);
    const overallPrev = withPrev.length
      ? Math.round(withPrev.reduce((sum, r) => sum + (r.prevAvgPct || 0), 0) / withPrev.length)
      : null;
    const avgDelta =
      overallAvg !== null && overallPrev !== null ? overallAvg - overallPrev : null;

    const totalNotClosed = departmentRows.reduce((sum, r) => sum + r.notClosedCount, 0);
    const totalShifts = departmentRows.reduce((sum, r) => sum + r.workingDaysCount, 0);
    const notClosedDepts = departmentRows
      .filter((r) => r.notClosedCount > 0)
      .sort((a, b) => b.notClosedCount - a.notClosedCount);

    const totalFlagged = departmentRows.reduce((sum, r) => sum + r.flaggedDaysCount, 0);
    const flaggedDepts = departmentRows
      .filter((r) => r.flaggedDaysCount > 0)
      .sort((a, b) => b.flaggedDaysCount - a.flaggedDaysCount);

    const lowestDept =
      [...withAvg].sort((a, b) => (a.avgPct || 0) - (b.avgPct || 0))[0] || null;

    return {
      overallAvg,
      avgDelta,
      totalNotClosed,
      totalShifts,
      notClosedDepts,
      totalFlagged,
      flaggedDepts,
      lowestDept,
    };
  }, [departmentRows]);

  const displayedDepartmentRows = useMemo(() => {
    let rows = [...departmentRows];
    if (deptKpiFilter === "not_closed") {
      rows = rows.filter((r) => r.notClosedCount > 0);
    } else if (deptKpiFilter === "flagged") {
      rows = rows.filter((r) => r.flaggedDaysCount > 0);
    } else if (deptKpiFilter === "attention" && deptKpiStats.lowestDept) {
      rows = rows.filter(
        (r) => r.department.id === deptKpiStats.lowestDept?.department.id
      );
    }

    rows.sort((a, b) => {
      if (deptSort === "name") {
        return a.department.name.localeCompare(b.department.name);
      }
      if (deptSort === "highest") {
        return (b.avgPct ?? -1) - (a.avgPct ?? -1);
      }
      if (a.avgPct === null && b.avgPct === null) {
        return a.department.name.localeCompare(b.department.name);
      }
      if (a.avgPct === null) return 1;
      if (b.avgPct === null) return -1;
      return a.avgPct - b.avgPct;
    });

    return rows;
  }, [departmentRows, deptKpiFilter, deptSort, deptKpiStats.lowestDept]);

  const deptFilteredRows = useMemo(() => {
    if (!selectedDepartment) return ppohRows;
    return ppohRows.filter((r) => r.department === selectedDepartment);
  }, [ppohRows, selectedDepartment]);

  const noDataEmployees = useMemo(() => {
    const activeKeys = new Set(
      ppohRows.map((r) => (r.external_id ? String(r.external_id) : r.employee_name))
    );
    return smrtEmployees.filter((emp) => !activeKeys.has(String(emp.id)));
  }, [ppohRows, smrtEmployees]);

  const departmentSelectOptions = useMemo<SearchSelectOption[]>(
    () => departmentFilterOptions.map((dep) => ({ value: dep, label: dep })),
    [departmentFilterOptions]
  );

  const employeeSelectOptions = useMemo<SearchSelectOption[]>(() => {
    const map = new Map<string, SearchSelectOption>();
    smrtEmployees.forEach((emp) => {
      map.set(String(emp.id), { value: String(emp.id), label: emp.name });
    });
    ppohRows.forEach((row) => {
      const key = row.external_id ? String(row.external_id) : row.employee_name;
      if (!map.has(key)) {
        map.set(key, {
          value: key,
          label: row.employee_name,
          subLabel: row.department || undefined,
        });
      }
    });
    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [smrtEmployees, ppohRows]);

  const empKpiStats = useMemo(() => {
    const withTarget = deptFilteredRows.filter((r) => Number(r.target_ppoh) > 0);
    const atOrAbove = withTarget.filter((r) => Number(r.efficiency) >= 100);
    const above105 = withTarget.filter((r) => Number(r.efficiency) >= 105);
    const below = withTarget.filter((r) => Number(r.efficiency) < 100);

    const avgPct = withTarget.length
      ? Math.round(
          withTarget.reduce((sum, r) => sum + Number(r.efficiency), 0) /
            withTarget.length
        )
      : null;

    const prevValid = prevDayPpohRows.filter(
      (r) =>
        (!selectedDepartment || r.department === selectedDepartment) &&
        Number(r.target_ppoh) > 0
    );
    const prevAvgPct = prevValid.length
      ? Math.round(
          prevValid.reduce((sum, r) => sum + Number(r.efficiency), 0) /
            prevValid.length
        )
      : null;
    const avgDelta = avgPct !== null && prevAvgPct !== null ? avgPct - prevAvgPct : null;

    const groupByDept = (items: ProductionRow[]) => {
      const map = new Map<string, number>();
      items.forEach((item) => {
        if (!item.department) return;
        map.set(item.department, (map.get(item.department) || 0) + 1);
      });
      return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
    };

    const totalPeople = smrtEmployees.length;

    return {
      totalPeople,
      totalRows: deptFilteredRows.length,
      withDataCount: withTarget.length,
      avgPct,
      avgDelta,
      atOrAboveCount: atOrAbove.length,
      above105Count: above105.length,
      aboveDepts: groupByDept(atOrAbove),
      belowCount: below.length,
      belowDepts: groupByDept(below),
      noDataCount: noDataEmployees.length,
    };
  }, [
    deptFilteredRows,
    noDataEmployees.length,
    prevDayPpohRows,
    selectedDepartment,
    smrtEmployees.length,
  ]);

  const filteredRows = useMemo(() => {
    let list = deptFilteredRows;
    if (selectedEmployeeFilter) {
      list = list.filter(
        (r) => String(r.external_id || r.employee_name) === selectedEmployeeFilter
      );
    }
    if (empStatusFilter === "above") {
      return list.filter(
        (r) => Number(r.target_ppoh) > 0 && Number(r.efficiency) >= 100
      );
    }
    if (empStatusFilter === "below") {
      return list.filter(
        (r) => Number(r.target_ppoh) > 0 && Number(r.efficiency) < 100
      );
    }
    return list;
  }, [deptFilteredRows, selectedEmployeeFilter, empStatusFilter]);

  const filteredNoDataEmployees = useMemo(() => {
    if (!selectedEmployeeFilter) return noDataEmployees;
    return noDataEmployees.filter(
      (emp) => String(emp.id) === selectedEmployeeFilter
    );
  }, [noDataEmployees, selectedEmployeeFilter]);

  const visibleRows = showAllEmployees
    ? filteredRows
    : filteredRows.slice(0, 10);

  const visibleNoDataEmployees = showAllEmployees
    ? filteredNoDataEmployees
    : filteredNoDataEmployees.slice(0, 10);

  const noteModalRow = useMemo(
    () => ppohRows.find((r) => r.id === noteModalRowId) || null,
    [ppohRows, noteModalRowId]
  );

  const openNoteModal = (row: ProductionRow) => {
    setNoteDrafts((prev) => ({
      ...prev,
      [row.id]: prev[row.id] ?? row.notes ?? "",
    }));
    setNoteModalRowId(row.id);
  };

  const syncMentionedUsersForRow = (rowId: string, text: string) => {
    const ids = users.filter((u) => text.includes(`@${u.name}`)).map((u) => u.id);
    setMentionedUsersByRow((prev) => ({ ...prev, [rowId]: ids }));
  };

  const handleSaveRowNotes = async (row: ProductionRow) => {
    const draft = noteDrafts[row.id] ?? row.notes ?? "";
    setSavingRowId(row.id);
    try {
      const res = await fetch("/api/ppohMaster", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: row.id, notes: draft }),
      });
      if (!res.ok) {
        toast.error("Failed to save notes");
        return;
      }

      setPpohRows((prev) =>
        prev.map((item) => (item.id === row.id ? { ...item, notes: draft } : item))
      );
      toast.success(t("toasts.notesUpdated"));

      const mentionedIds = mentionedUsersByRow[row.id] || [];
      if (mentionedIds.length > 0) {
        mentionedIds.forEach((userId) => {
          if (userId !== user.id) {
            sendMessageGlobal(
              {
                text: t("table.mentionedNotification", {
                  date: row.date,
                  employee: row.employee_name,
                  department: row.department,
                  pieces: row.pieces,
                  value: row.value,
                  hours: row.hours,
                  ppoh: row.ppoh,
                  targetPpoh: row.target_ppoh,
                  delta: row.delta_ppoh > 0 ? `+${row.delta_ppoh}` : row.delta_ppoh,
                  efficiency: row.efficiency,
                  notes: draft || "-",
                }),
                from_user: user.id,
                to_user: userId,
                timestamp: new Date(),
              },
              user,
              users.find((u) => u.id === userId)
            );
          }
        });
        setMentionedUsersByRow((prev) => ({ ...prev, [row.id]: [] }));
      }
      setNoteModalRowId(null);
    } finally {
      setSavingRowId(null);
    }
  };

  const handleExportCsv = () => {
    if (activeTab === "departments") {
      const dateHeaders = currentWindowDates.map((d) => format(d, "yyyy-MM-dd"));
      const headers = [
        "Department",
        ...dateHeaders,
        `${periodInt}-Day Avg (%)`,
        "Vs Prev (pts)",
        "Not Closed",
      ];
      const lines = displayedDepartmentRows.map((row) => [
        csvCell(row.department.name),
        ...row.cells.map((cell) =>
          csvCell(cell.state === "off" ? "Off" : cell.pct !== null ? `${cell.pct}%` : "—")
        ),
        csvCell(row.avgPct !== null ? `${row.avgPct}%` : "—"),
        csvCell(row.deltaPts !== null ? row.deltaPts : "—"),
        csvCell(row.notClosedCount),
      ].join(","));
      const csv = [headers.map(csvCell).join(","), ...lines].join("\n");
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `production-departments-${todayString}.csv`;
      link.click();
      URL.revokeObjectURL(url);
      return;
    }

    const headers = [
      "Date",
      "Employee",
      "Department",
      "Pieces",
      "Value",
      "Hours",
      "PPOH",
      "Target PPOH",
      "Delta vs Target",
      "Efficiency (%)",
      "Notes",
    ];
    const lines = filteredRows.map((row) =>
      [
        csvCell(String(row.date)),
        csvCell(row.employee_name),
        csvCell(row.department),
        csvCell(row.pieces),
        csvCell(row.value),
        csvCell(row.hours),
        csvCell(row.ppoh),
        csvCell(row.target_ppoh),
        csvCell(row.delta_ppoh),
        csvCell(`${row.efficiency}%`),
        csvCell(row.notes || ""),
      ].join(",")
    );
    const csv = [headers.map(csvCell).join(","), ...lines].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `production-employees-${format(effectiveFrom, "yyyy-MM-dd")}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const datePresets = useMemo(
    () =>
      createStaticRanges([
        {
          label: t("presets.yesterday"),
          range: () => ({
            startDate: startOfDay(yesterdayDate),
            endDate: endOfDay(yesterdayDate),
          }),
        },
        {
          label: t("presets.today"),
          range: () => ({ startDate: startOfDay(todayDate), endDate: endOfDay(todayDate) }),
        },
        {
          label: t("presets.last7Days"),
          range: () => ({
            startDate: startOfDay(subDays(todayDate, 6)),
            endDate: endOfDay(todayDate),
          }),
        },
        {
          label: t("presets.lastWeek"),
          range: () => ({
            startDate: startOfWeek(subWeeks(todayDate, 1), { weekStartsOn: 1 }),
            endDate: endOfWeek(subWeeks(todayDate, 1), { weekStartsOn: 1 }),
          }),
        },
        {
          label: t("presets.last30Days"),
          range: () => ({
            startDate: startOfDay(subDays(todayDate, 29)),
            endDate: endOfDay(todayDate),
          }),
        },
        {
          label: t("presets.lastMonth"),
          range: () => ({
            startDate: startOfMonth(subMonths(todayDate, 1)),
            endDate: endOfMonth(subMonths(todayDate, 1)),
          }),
        },
      ]),
    [t, todayDate, yesterdayDate]
  );

  const formattedHeaderDate = format(todayDate, "EEE, MMM d", { locale: dfLocale });
  const smrtDateLabel = useMemo(() => {
    if (
      format(effectiveFrom, "yyyy-MM-dd") === format(effectiveTo, "yyyy-MM-dd")
    ) {
      const formatted = format(effectiveFrom, "EEE, MMM d", { locale: dfLocale });
      return isYesterday(effectiveFrom)
        ? `${t("presets.yesterday")} · ${formatted}`
        : formatted;
    }
    return `${format(effectiveFrom, "MMM d", { locale: dfLocale })} – ${format(
      effectiveTo,
      "MMM d",
      { locale: dfLocale }
    )}`;
  }, [effectiveFrom, effectiveTo, dfLocale, t]);

  const rowsWithNotes = useMemo(
    () => ppohRows.filter((r) => Boolean((r.notes || "").trim())),
    [ppohRows]
  );

  return (
    <div className={styles.page}>
      <PageHeader
        title={t("v2.title")}
        badge={user?.role || undefined}
        badgeTone="neutral"
        subtitle={t("v2.subtitle", { date: formattedHeaderDate })}
        controls={
          <>
            <SearchSelect
              value={selectedDepartment}
              onChange={(val) => {
                setSelectedDepartment(val);
                setSelectedEmployeeFilter("");
              }}
              options={departmentSelectOptions}
              allLabel={t("v2.allDepartments")}
              searchPlaceholder={t("v2.searchDepartments")}
              emptyLabel={t("v2.noMatches")}
              ariaLabel={t("v2.allDepartments")}
            />

            {activeTab === "employees" ? (
              <SegmentedTabs<EmpPeriodPreset>
                value={empPeriodPreset}
                onChange={(next) => {
                  setEmpPeriodPreset(next);
                  if (next === "yesterday") {
                    setDateFrom(yesterdayDate);
                    setDateTo(yesterdayDate);
                  } else if (next !== "custom") {
                    const daysNum = parseInt(next, 10);
                    setDateFrom(subDays(todayDate, Math.max(0, daysNum - 1)));
                    setDateTo(todayDate);
                    setPeriodDays(next);
                  }
                }}
                options={[
                  { value: "yesterday", label: t("presets.yesterday") },
                  { value: "7", label: t("v2.periodDays", { days: 7 }) },
                  { value: "14", label: t("v2.periodDays", { days: 14 }) },
                  { value: "30", label: t("v2.periodDays", { days: 30 }) },
                  { value: "90", label: t("v2.periodDays", { days: 90 }) },
                ]}
              />
            ) : (
              <SegmentedTabs<PeriodDays>
                value={periodDays}
                onChange={setPeriodDays}
                options={[
                  { value: "7", label: t("v2.periodDays", { days: 7 }) },
                  { value: "14", label: t("v2.periodDays", { days: 14 }) },
                  { value: "30", label: t("v2.periodDays", { days: 30 }) },
                  { value: "90", label: t("v2.periodDays", { days: 90 }) },
                ]}
              />
            )}

            {PRODUCTION_DASHBOARD_LEGACY_UI.showAllNotesButton && (
              <Button
                variant="secondary"
                size="md"
                onClick={() => setAllNotesModalOpen(true)}
              >
                {t("filters.showAllNotes")}
              </Button>
            )}

            <Button
              variant="secondary"
              size="md"
              onClick={handleExportCsv}
              disabled={loading}
            >
              {t("v2.exportCsv")}
            </Button>
          </>
        }
      />

      <div className={styles.tabsBar}>
        <SegmentedTabs<ActiveTab>
          value={activeTab}
          onChange={setActiveTab}
          options={[
            {
              value: "employees",
              label: t("v2.tabEmployees", { count: empKpiStats.totalRows }),
            },
            { value: "departments", label: t("v2.tabDepartments") },
          ]}
        />
      </div>

      {loading ? (
        <>
          <Loader block small />
          <Loader block />
          <Loader block />
        </>
      ) : activeTab === "departments" ? (
        <>
          <div className={styles.kpiGrid}>
            <button
              type="button"
              className={`${styles.kpiCard} ${
                deptKpiFilter === "all" ? styles.kpiCardActive : ""
              }`}
              onClick={() => setDeptKpiFilter("all")}
            >
              <div className={styles.kpiCardHeader}>
                <span className={`${styles.kpiIconTile} ${styles.tileSuccess}`}>
                  <CheckCircleIcon />
                </span>
                <span className={styles.kpiHeaderLabel}>
                  {t("v2.kpi.avgCompletion")}
                </span>
                <span className={styles.kpiChevron}>
                  <ChevronRightIcon />
                </span>
              </div>
              <div className={styles.kpiValueRow}>
                <span className={styles.kpiStat}>
                  {deptKpiStats.overallAvg !== null ? `${deptKpiStats.overallAvg}%` : "—"}
                </span>
                <span className={styles.kpiSuffix}>
                  {t("v2.kpi.avgDays", { days: periodInt })}
                </span>
              </div>
              <div className={styles.progressTrack}>
                <div
                  className={styles.progressFillSuccess}
                  style={{ width: `${deptKpiStats.overallAvg ?? 0}%` }}
                />
              </div>
              <div className={styles.kpiFooter}>
                {deptKpiStats.avgDelta !== null && (
                  <Badge
                    tone={
                      deptKpiStats.avgDelta > 0
                        ? "success"
                        : deptKpiStats.avgDelta < 0
                        ? "danger"
                        : "neutral"
                    }
                  >
                    {t("v2.kpi.ptsSigned", {
                      pts:
                        deptKpiStats.avgDelta > 0
                          ? `+${deptKpiStats.avgDelta}`
                          : deptKpiStats.avgDelta,
                    })}
                  </Badge>
                )}
                <span className={styles.kpiMeta}>
                  {t("v2.kpi.vsPrevDays", { days: periodInt })}
                </span>
              </div>
            </button>

            <button
              type="button"
              className={`${styles.kpiCard} ${
                deptKpiFilter === "not_closed" ? styles.kpiCardActive : ""
              }`}
              onClick={() =>
                setDeptKpiFilter((prev) => (prev === "not_closed" ? "all" : "not_closed"))
              }
            >
              <div className={styles.kpiCardHeader}>
                <span className={`${styles.kpiIconTile} ${styles.tileDanger}`}>
                  <ClockAlertIcon />
                </span>
                <span className={styles.kpiHeaderLabel}>
                  {t("v2.kpi.shiftsNotClosed")}
                </span>
                <span className={styles.kpiChevron}>
                  <ChevronRightIcon />
                </span>
              </div>
              <div className={styles.kpiValueRow}>
                <span className={styles.kpiStat}>{deptKpiStats.totalNotClosed}</span>
                <span className={styles.kpiSuffix}>
                  {t("v2.kpi.ofShifts", { total: deptKpiStats.totalShifts })}
                </span>
              </div>
              <div className={styles.progressTrack}>
                <div
                  className={styles.progressFillDanger}
                  style={{
                    width: `${
                      deptKpiStats.totalShifts > 0
                        ? Math.min(
                            100,
                            Math.round((deptKpiStats.totalNotClosed / deptKpiStats.totalShifts) * 100)
                          )
                        : 0
                    }%`,
                  }}
                />
              </div>
              <div className={styles.kpiFooter}>
                {deptKpiStats.notClosedDepts.length > 0 ? (
                  <>
                    <Badge tone="danger">
                      {`${deptKpiStats.notClosedDepts[0].department.name} ${deptKpiStats.notClosedDepts[0].notClosedCount}`}
                    </Badge>
                    <span className={styles.kpiMeta}>
                      {deptKpiStats.notClosedDepts
                        .slice(1, 4)
                        .map((d) => `${d.department.name} ${d.notClosedCount}`)
                        .join(" · ")}
                    </span>
                  </>
                ) : (
                  <Badge tone="success">{t("v2.kpi.allClosed")}</Badge>
                )}
              </div>
            </button>

            <button
              type="button"
              className={`${styles.kpiCard} ${
                deptKpiFilter === "flagged" ? styles.kpiCardActive : ""
              }`}
              onClick={() =>
                setDeptKpiFilter((prev) => (prev === "flagged" ? "all" : "flagged"))
              }
            >
              <div className={styles.kpiCardHeader}>
                <span className={`${styles.kpiIconTile} ${styles.tileWarning}`}>
                  <AlertTriangleIcon />
                </span>
                <span className={styles.kpiHeaderLabel}>
                  {t("v2.kpi.callOutsUnassigned")}
                </span>
                <span className={styles.kpiChevron}>
                  <ChevronRightIcon />
                </span>
              </div>
              <div className={styles.kpiValueRow}>
                <span className={styles.kpiStat}>{deptKpiStats.totalFlagged}</span>
                <span className={styles.kpiSuffix}>
                  {t("v2.kpi.ofDays", { days: periodInt })}
                </span>
              </div>
              <div className={styles.progressTrack}>
                <div
                  className={styles.progressFillWarning}
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round((deptKpiStats.totalFlagged / Math.max(1, periodInt * 2)) * 100)
                    )}%`,
                  }}
                />
              </div>
              <div className={styles.kpiFooter}>
                {deptKpiStats.flaggedDepts.length > 0 ? (
                  <>
                    <Badge tone="warning">
                      {`${deptKpiStats.flaggedDepts[0].department.name} ${deptKpiStats.flaggedDepts[0].flaggedDaysCount}`}
                    </Badge>
                    <span className={styles.kpiMeta}>
                      {deptKpiStats.flaggedDepts
                        .slice(1, 3)
                        .map((d) => `${d.department.name} ${d.flaggedDaysCount}`)
                        .join(" · ")}
                    </span>
                  </>
                ) : (
                  <Badge tone="neutral">{t("v2.kpi.noneFlagged")}</Badge>
                )}
              </div>
            </button>

            <button
              type="button"
              className={`${styles.kpiCard} ${
                deptKpiFilter === "attention" ? styles.kpiCardActive : ""
              }`}
              onClick={() =>
                setDeptKpiFilter((prev) => (prev === "attention" ? "all" : "attention"))
              }
            >
              <div className={styles.kpiCardHeader}>
                <span className={`${styles.kpiIconTile} ${styles.tilePurple}`}>
                  <TrendIcon />
                </span>
                <span className={styles.kpiHeaderLabel}>
                  {t("v2.kpi.needsAttention")}
                </span>
                <span className={styles.kpiChevron}>
                  <ChevronRightIcon />
                </span>
              </div>
              <div className={styles.kpiValueRow}>
                <span className={`${styles.kpiStat} ${styles.kpiStatText}`}>
                  {deptKpiStats.lowestDept
                    ? deptKpiStats.lowestDept.department.name
                    : t("v2.kpi.allOnTrack")}
                </span>
                {deptKpiStats.lowestDept?.avgPct !== null && deptKpiStats.lowestDept && (
                  <span className={styles.kpiSuffix}>
                    {`${deptKpiStats.lowestDept.avgPct}%`}
                  </span>
                )}
              </div>
              <div className={styles.progressTrack}>
                <div
                  className={
                    (deptKpiStats.lowestDept?.avgPct ?? 100) < 70
                      ? styles.progressFillDanger
                      : styles.progressFillWarning
                  }
                  style={{ width: `${deptKpiStats.lowestDept?.avgPct ?? 100}%` }}
                />
              </div>
              <div className={styles.kpiFooter}>
                {deptKpiStats.lowestDept ? (
                  <>
                    <Badge
                      tone={
                        deptKpiStats.lowestDept.daysBelow70 > 0 ? "danger" : "neutral"
                      }
                    >
                      {t("v2.kpi.daysBelow70", {
                        below: deptKpiStats.lowestDept.daysBelow70,
                        working: deptKpiStats.lowestDept.workingDaysCount,
                      })}
                    </Badge>
                    <span className={styles.kpiMeta}>{t("v2.kpi.lowestAverage")}</span>
                  </>
                ) : (
                  <span className={styles.kpiMeta}>{t("v2.kpi.allOnTrack")}</span>
                )}
              </div>
            </button>
          </div>

          <div className={styles.surfaceCard}>
            <div className={styles.cardHeader}>
              <div className={styles.cardTitleWrap}>
                <h2 className={styles.cardTitle}>{t("v2.heatmap.title")}</h2>
                <p className={styles.cardSubtitle}>
                  {t("v2.heatmap.subtitle", { days: periodInt })}
                </p>
              </div>
              <div className={styles.cardControls}>
                <select
                  className={styles.headerSelect}
                  value={deptSort}
                  onChange={(e) => setDeptSort(e.target.value as DeptSortMode)}
                  aria-label={t("v2.heatmap.sortLowest")}
                >
                  <option value="lowest">{t("v2.heatmap.sortLowest")}</option>
                  <option value="highest">{t("v2.heatmap.sortHighest")}</option>
                  <option value="name">{t("v2.heatmap.sortName")}</option>
                </select>
              </div>
            </div>

            {displayedDepartmentRows.length === 0 ? (
              <div className={styles.emptyState}>{t("v2.heatmap.empty")}</div>
            ) : (
              <div className={styles.heatmapScroll}>
                <div className={styles.heatmapTable}>
                  <div className={styles.heatmapColumns}>
                    <div className={styles.heatmapDeptHeader}>
                      {t("v2.heatmap.colDepartment")}
                    </div>
                    {currentWindowDates.map((d) => {
                      const key = format(d, "yyyy-MM-dd");
                      const isTodayCol = key === todayString;
                      return (
                        <div key={key} className={styles.heatmapDayHead}>
                          <span
                            className={
                              isTodayCol
                                ? styles.heatmapDayTodayOverline
                                : styles.heatmapDayDow
                            }
                          >
                            {isTodayCol
                              ? t("v2.heatmap.today")
                              : format(d, "EEE", { locale: dfLocale })}
                          </span>
                          <span
                            className={
                              isTodayCol
                                ? styles.heatmapDayTodayNum
                                : styles.heatmapDayNum
                            }
                          >
                            {format(d, "d")}
                          </span>
                        </div>
                      );
                    })}
                    <div className={styles.heatmapStatHead}>
                      {t("v2.heatmap.avgCol", { days: periodInt })}
                    </div>
                    <div className={styles.heatmapStatHead}>
                      {t("v2.heatmap.vsPrevCol")}
                    </div>
                    <div className={styles.heatmapStatHead}>
                      {t("v2.heatmap.notClosedCol")}
                    </div>
                  </div>

                  {displayedDepartmentRows.map((row) => (
                    <div key={row.department.id} className={styles.heatmapRow}>
                      <div className={styles.heatmapDeptName} title={row.department.name}>
                        {row.department.name}
                      </div>

                      {row.cells.map((cell) => {
                        let cellClass = styles.heatCellOff;
                        let label = t("v2.heatmap.dayOff");

                        if (cell.state === "today") {
                          cellClass = styles.heatCellToday;
                          label = cell.pct !== null ? `${cell.pct}%` : "—";
                        } else if (cell.state === "not_closed") {
                          cellClass = styles.heatCellNotClosed;
                          label = "—";
                        } else if (cell.state === "closed" && cell.pct !== null) {
                          label = `${cell.pct}%`;
                          if (cell.pct >= 90) cellClass = styles.heatCellHigh;
                          else if (cell.pct >= 70) cellClass = styles.heatCellMid;
                          else cellClass = styles.heatCellLow;
                        }

                        const tooltipParts = [
                          `${cell.departmentName} · ${format(cell.dateObj, "MMM d", {
                            locale: dfLocale,
                          })}`,
                          cell.state === "off"
                            ? t("v2.heatmap.legendOff")
                            : cell.state === "not_closed"
                            ? `${t("v2.heatmap.tooltipNotClosed")} (${t(
                                "v2.heatmap.tooltipReports",
                                {
                                  done: cell.doneReports,
                                  total: cell.totalReports,
                                }
                              )})`
                            : t("v2.heatmap.tooltipReports", {
                                done: cell.doneReports,
                                total: cell.totalReports,
                              }),
                          cell.unassigned ? t("v2.heatmap.tooltipUnassigned") : "",
                          cell.cover ? t("v2.heatmap.tooltipCover") : "",
                          cell.uncovered ? t("v2.heatmap.tooltipUncovered") : "",
                        ].filter(Boolean);

                        return (
                          <button
                            key={cell.dateKey}
                            type="button"
                            className={`${styles.heatCell} ${cellClass}`}
                            title={tooltipParts.join(" · ")}
                            onClick={() =>
                              router.push(
                                `/daily-brief?date=${format(
                                  cell.dateObj,
                                  "dd-MM-yyyy"
                                )}&department_id=${cell.departmentId}`
                              )
                            }
                          >
                            {cell.unassigned && (
                              <span
                                className={`${styles.heatMarker} ${styles.markerUnassigned}`}
                              />
                            )}
                            {cell.cover && (
                              <span
                                className={`${styles.heatMarker} ${styles.markerCover}`}
                              />
                            )}
                            {cell.uncovered && (
                              <span
                                className={`${styles.heatMarker} ${styles.markerUncovered}`}
                              />
                            )}
                            <span>{label}</span>
                          </button>
                        );
                      })}

                      <div
                        className={`${styles.heatmapStatCell} ${
                          row.avgPct === null
                            ? styles.statMuted
                            : row.avgPct >= 90
                            ? styles.statSuccess
                            : row.avgPct < 70
                            ? styles.statDanger
                            : styles.statNeutral
                        }`}
                      >
                        {row.avgPct !== null ? `${row.avgPct}%` : "—"}
                      </div>

                      <div
                        className={`${styles.heatmapStatCell} ${
                          row.deltaPts === null
                            ? styles.statMuted
                            : row.deltaPts > 0
                            ? styles.statSuccess
                            : row.deltaPts < 0
                            ? styles.statDanger
                            : styles.statMuted
                        }`}
                      >
                        {row.deltaPts === null
                          ? "—"
                          : row.deltaPts > 0
                          ? t("v2.heatmap.ptsUp", { pts: row.deltaPts })
                          : row.deltaPts < 0
                          ? t("v2.heatmap.ptsDown", { pts: Math.abs(row.deltaPts) })
                          : t("v2.heatmap.ptsFlat")}
                      </div>

                      <div
                        className={`${styles.heatmapStatCell} ${
                          row.notClosedCount > 0 ? styles.statDanger : styles.statMuted
                        }`}
                      >
                        {row.notClosedCount > 0 ? row.notClosedCount : "0"}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className={styles.heatmapFooter}>
              <div className={styles.legendList}>
                <span className={styles.legendItem}>
                  <span className={`${styles.legendSwatch} ${styles.swatchHigh}`} />
                  {t("v2.heatmap.legendHigh")}
                </span>
                <span className={styles.legendItem}>
                  <span className={`${styles.legendSwatch} ${styles.swatchMid}`} />
                  {t("v2.heatmap.legendMid")}
                </span>
                <span className={styles.legendItem}>
                  <span className={`${styles.legendSwatch} ${styles.swatchLow}`} />
                  {t("v2.heatmap.legendLow")}
                </span>
                <span className={styles.legendItem}>
                  <span className={`${styles.legendSwatch} ${styles.swatchOff}`} />
                  {t("v2.heatmap.legendOff")}
                </span>
                <span className={styles.legendItem}>
                  <span className={`${styles.legendSwatch} ${styles.swatchNotClosed}`} />
                  {t("v2.heatmap.legendNotClosed")}
                </span>
              </div>
              <span className={styles.heatmapHint}>{t("v2.heatmap.hoverHint")}</span>
            </div>
            <p className={styles.heatmapFootnote}>{t("v2.heatmap.footnote")}</p>
          </div>
        </>
      ) : (
        <>
          <div className={styles.kpiGrid}>
            <button
              type="button"
              className={`${styles.kpiCard} ${
                empStatusFilter === "all" ? styles.kpiCardActive : ""
              }`}
              onClick={() => setEmpStatusFilter("all")}
            >
              <div className={styles.kpiCardHeader}>
                <span className={`${styles.kpiIconTile} ${styles.tileSuccess}`}>
                  <TargetIcon />
                </span>
                <span className={styles.kpiHeaderLabel}>
                  {t("v2.kpi.avgPctTarget")}
                </span>
                <span className={styles.kpiChevron}>
                  <ChevronRightIcon />
                </span>
              </div>
              <div className={styles.kpiValueRow}>
                <span className={styles.kpiStat}>
                  {empKpiStats.avgPct !== null ? `${empKpiStats.avgPct}%` : "—"}
                </span>
                <span className={styles.kpiSuffix}>{t("v2.kpi.ofTarget")}</span>
              </div>
              <div className={styles.progressTrack}>
                <div
                  className={styles.progressFillSuccess}
                  style={{ width: `${Math.min(100, empKpiStats.avgPct ?? 0)}%` }}
                />
              </div>
              <div className={styles.kpiFooter}>
                {empKpiStats.avgDelta !== null && (
                  <Badge
                    tone={
                      empKpiStats.avgDelta > 0
                        ? "success"
                        : empKpiStats.avgDelta < 0
                        ? "danger"
                        : "neutral"
                    }
                  >
                    {t("v2.kpi.ptsSigned", {
                      pts:
                        empKpiStats.avgDelta > 0
                          ? `+${empKpiStats.avgDelta}`
                          : empKpiStats.avgDelta,
                    })}
                  </Badge>
                )}
                <span className={styles.kpiMeta}>
                  {t("v2.kpi.yesterdayFromSmrt", {
                    dateLabel: isYesterday(effectiveFrom)
                      ? t("presets.yesterday").toLowerCase()
                      : smrtDateLabel,
                  })}
                </span>
              </div>
            </button>

            <button
              type="button"
              className={`${styles.kpiCard} ${
                empStatusFilter === "above" ? styles.kpiCardActive : ""
              }`}
              onClick={() =>
                setEmpStatusFilter((prev) => (prev === "above" ? "all" : "above"))
              }
            >
              <div className={styles.kpiCardHeader}>
                <span className={`${styles.kpiIconTile} ${styles.tileSuccess}`}>
                  <CheckCircleIcon />
                </span>
                <span className={styles.kpiHeaderLabel}>
                  {t("v2.kpi.atOrAboveTarget")}
                </span>
                <span className={styles.kpiChevron}>
                  <ChevronRightIcon />
                </span>
              </div>
              <div className={styles.kpiValueRow}>
                <span className={styles.kpiStat}>{empKpiStats.atOrAboveCount}</span>
                <span className={styles.kpiSuffix}>
                  {t("v2.kpi.withData", { total: empKpiStats.withDataCount })}
                </span>
              </div>
              <div className={styles.progressTrack}>
                <div
                  className={styles.progressFillSuccess}
                  style={{
                    width: `${
                      empKpiStats.withDataCount > 0
                        ? Math.round(
                            (empKpiStats.atOrAboveCount / empKpiStats.withDataCount) * 100
                          )
                        : 0
                    }%`,
                  }}
                />
              </div>
              <div className={styles.kpiFooter}>
                <Badge tone="success">
                  {t("v2.kpi.above105", { count: empKpiStats.above105Count })}
                </Badge>
                <span className={styles.kpiMeta}>
                  {empKpiStats.aboveDepts
                    .slice(0, 2)
                    .map(([dep]) => dep)
                    .join(" · ")}
                </span>
              </div>
            </button>

            <button
              type="button"
              className={`${styles.kpiCard} ${
                empStatusFilter === "below" ? styles.kpiCardActive : ""
              }`}
              onClick={() =>
                setEmpStatusFilter((prev) => (prev === "below" ? "all" : "below"))
              }
            >
              <div className={styles.kpiCardHeader}>
                <span className={`${styles.kpiIconTile} ${styles.tileDanger}`}>
                  <ClockAlertIcon />
                </span>
                <span className={styles.kpiHeaderLabel}>{t("v2.kpi.belowTarget")}</span>
                <span className={styles.kpiChevron}>
                  <ChevronRightIcon />
                </span>
              </div>
              <div className={styles.kpiValueRow}>
                <span className={styles.kpiStat}>{empKpiStats.belowCount}</span>
                <span className={styles.kpiSuffix}>
                  {t("v2.kpi.withData", { total: empKpiStats.withDataCount })}
                </span>
              </div>
              <div className={styles.progressTrack}>
                <div
                  className={styles.progressFillDanger}
                  style={{
                    width: `${
                      empKpiStats.withDataCount > 0
                        ? Math.round((empKpiStats.belowCount / empKpiStats.withDataCount) * 100)
                        : 0
                    }%`,
                  }}
                />
              </div>
              <div className={styles.kpiFooter}>
                {empKpiStats.belowDepts.length > 0 ? (
                  <>
                    <Badge tone="danger">
                      {`${empKpiStats.belowDepts[0][0]} ${empKpiStats.belowDepts[0][1]}`}
                    </Badge>
                    <span className={styles.kpiMeta}>
                      {empKpiStats.belowDepts
                        .slice(1, 3)
                        .map(([dep, n]) => `${dep} ${n}`)
                        .join(" · ")}
                    </span>
                  </>
                ) : (
                  <Badge tone="success">{t("v2.kpi.allOnTrack")}</Badge>
                )}
              </div>
            </button>

            <button
              type="button"
              className={`${styles.kpiCard} ${
                empStatusFilter === "no_data" ? styles.kpiCardActive : ""
              }`}
              onClick={() =>
                setEmpStatusFilter((prev) => (prev === "no_data" ? "all" : "no_data"))
              }
            >
              <div className={styles.kpiCardHeader}>
                <span className={`${styles.kpiIconTile} ${styles.tilePurple}`}>
                  <AlertTriangleIcon />
                </span>
                <span className={styles.kpiHeaderLabel}>{t("v2.kpi.noData")}</span>
                <span className={styles.kpiChevron}>
                  <ChevronRightIcon />
                </span>
              </div>
              <div className={styles.kpiValueRow}>
                <span className={styles.kpiStat}>{empKpiStats.noDataCount}</span>
                <span className={styles.kpiSuffix}>
                  {t("v2.kpi.ofPeople", { total: empKpiStats.totalPeople })}
                </span>
              </div>
              <div className={styles.progressTrack}>
                <div
                  className={styles.progressFillMuted}
                  style={{
                    width: `${
                      empKpiStats.totalPeople > 0
                        ? Math.round((empKpiStats.noDataCount / empKpiStats.totalPeople) * 100)
                        : 0
                    }%`,
                  }}
                />
              </div>
              <div className={styles.kpiFooter}>
                <Badge tone="neutral">{t("v2.kpi.notInSmrt")}</Badge>
                <span className={styles.kpiMeta}>{t("v2.kpi.orNoHours")}</span>
              </div>
            </button>
          </div>

          <div className={styles.employeesCard}>
            <div className={styles.employeesHeader}>
              <div className={styles.cardTitleWrap}>
                <div className={styles.cardTitleRow}>
                  <h2 className={styles.cardTitle}>{t("v2.employees.title")}</h2>
                  <button
                    type="button"
                    className={styles.infoBadgeBtn}
                    onClick={() => setShowPpohInfo((prev) => !prev)}
                    onBlur={() => setShowPpohInfo(false)}
                    aria-label="PPOH Info"
                  >
                    <InfoCircleIcon />
                    {showPpohInfo && (
                      <span className={styles.infoTooltip}>
                        {t("v2.employees.infoTooltip")}
                      </span>
                    )}
                  </button>
                </div>
                <p className={styles.cardSubtitle}>
                  {t("v2.employees.subtitle", { dateLabel: smrtDateLabel })}
                </p>
              </div>

              <div className={styles.cardControls}>
                <SearchSelect
                  value={selectedEmployeeFilter}
                  onChange={setSelectedEmployeeFilter}
                  options={employeeSelectOptions}
                  allLabel={t("v2.allEmployees")}
                  searchPlaceholder={t("v2.searchEmployees")}
                  emptyLabel={t("v2.noMatches")}
                  ariaLabel={t("v2.allEmployees")}
                />

                {PRODUCTION_DASHBOARD_LEGACY_UI.showTimeframePicker && (
                  <div className={styles.dateTriggerWrap}>
                    <button
                      type="button"
                      className={styles.dateTriggerBtn}
                      onClick={() => {
                        setDraftRange({
                          startDate: effectiveFrom,
                          endDate: effectiveTo,
                          key: "selection",
                        });
                        setShowDateRange((prev) => !prev);
                      }}
                    >
                      <CalendarIcon />
                      <span>
                        {format(effectiveFrom, "yyyy-MM-dd") ===
                        format(effectiveTo, "yyyy-MM-dd")
                          ? format(effectiveFrom, "MMM d, yyyy", { locale: dfLocale })
                          : `${format(effectiveFrom, "MMM d", {
                              locale: dfLocale,
                            })} – ${format(effectiveTo, "MMM d, yyyy", {
                              locale: dfLocale,
                            })}`}
                      </span>
                    </button>

                    {showDateRange && (
                      <>
                        <div
                          className={styles.dateRangeBackdrop}
                          onClick={() => setShowDateRange(false)}
                        />
                        <div className={styles.dateRangePopup}>
                          <DateRangePicker
                            ranges={[draftRange]}
                            onChange={(ranges: RangeKeyDict) =>
                              setDraftRange(ranges.selection)
                            }
                            locale={dfLocale}
                            months={2}
                            direction="horizontal"
                            moveRangeOnFirstSelection={false}
                            showDateDisplay={false}
                            rangeColors={["#4361EE"]}
                            staticRanges={datePresets}
                            inputRanges={[]}
                          />
                          <div className={styles.dateRangeFooter}>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setShowDateRange(false)}
                            >
                              {t("filters.cancel")}
                            </Button>
                            <Button
                              variant="primary"
                              size="sm"
                              onClick={() => {
                                if (!draftRange.startDate || !draftRange.endDate) return;
                                const from = draftRange.startDate;
                                const to = draftRange.endDate;
                                if (from > to) {
                                  toast.error(t("toasts.invalidRange"));
                                  return;
                                }
                                setDateFrom(from);
                                setDateTo(to);
                                const yKey = format(yesterdayDate, "yyyy-MM-dd");
                                if (
                                  format(from, "yyyy-MM-dd") === yKey &&
                                  format(to, "yyyy-MM-dd") === yKey
                                ) {
                                  setEmpPeriodPreset("yesterday");
                                } else {
                                  setEmpPeriodPreset("custom");
                                }
                                setShowDateRange(false);
                              }}
                            >
                              {t("filters.select")}
                            </Button>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                )}

                <SegmentedTabs<EmpStatusFilter>
                  value={empStatusFilter}
                  onChange={setEmpStatusFilter}
                  options={[
                    {
                      value: "all",
                      label: t("v2.employees.filterAll", {
                        count: empKpiStats.totalRows,
                      }),
                    },
                    {
                      value: "above",
                      label: t("v2.employees.filterAbove", {
                        count: empKpiStats.atOrAboveCount,
                      }),
                    },
                    {
                      value: "below",
                      label: t("v2.employees.filterBelow", {
                        count: empKpiStats.belowCount,
                      }),
                    },
                    {
                      value: "no_data",
                      label: t("v2.employees.filterNoData", {
                        count: empKpiStats.noDataCount,
                      }),
                    },
                  ]}
                />

                <Below90Report onSaved={() => void loadData()} />
              </div>
            </div>

            {empStatusFilter === "no_data" ? (
              visibleNoDataEmployees.length === 0 ? (
                <div className={styles.emptyState}>{t("v2.employees.empty")}</div>
              ) : (
                <>
                  <div className={styles.empTableScroll}>
                    <div className={styles.empTableInner}>
                      <div className={styles.empTableHead}>
                        <span className={styles.empOverline}>
                          {t("v2.employees.colEmployee")}
                        </span>
                        <span className={styles.empOverline}>{t("table.date")}</span>
                        <span className={`${styles.empOverline} ${styles.empOverlineRight}`}>
                          {t("table.pieces")}
                        </span>
                        <span className={`${styles.empOverline} ${styles.empOverlineRight}`}>
                          {t("table.value")}
                        </span>
                        <span className={`${styles.empOverline} ${styles.empOverlineRight}`}>
                          {t("table.hours")}
                        </span>
                        <span className={`${styles.empOverline} ${styles.empOverlineRight}`}>
                          {t("v2.employees.colActual")}
                        </span>
                        <span className={`${styles.empOverline} ${styles.empOverlineRight}`}>
                          {t("v2.employees.colTarget")}
                        </span>
                        <span className={`${styles.empOverline} ${styles.empOverlineRight}`}>
                          {t("table.deltaVsTarget")}
                        </span>
                        <span className={styles.empOverline} />
                        <span className={`${styles.empOverline} ${styles.empOverlineRight}`}>
                          {t("v2.employees.colPct")}
                        </span>
                        <span className={`${styles.empOverline} ${styles.empOverlineRight}`}>
                          {t("v2.employees.colNotes")}
                        </span>
                      </div>

                      {visibleNoDataEmployees.map((emp) => (
                        <div key={emp.id} className={styles.empRow}>
                          <span className={styles.empPerson}>
                            <span
                              className={styles.empAvatar}
                              style={{ backgroundColor: getAvatarBg(emp.name) }}
                            >
                              {getInitials(emp.name)}
                            </span>
                            <span className={styles.empNameWrap}>
                              <span className={`${styles.empName} rr-mask`}>{emp.name}</span>
                              <span className={styles.empDept}>—</span>
                            </span>
                          </span>
                          <span className={styles.empDateCell}>—</span>
                          <span className={styles.empNumSecondary}>—</span>
                          <span className={styles.empNumSecondary}>—</span>
                          <span className={styles.empNumSecondary}>—</span>
                          <span className={styles.empNumPrimary}>—</span>
                          <span className={styles.empNumSecondary}>—</span>
                          <span className={styles.empNumSecondary}>—</span>
                          <span className={styles.progressTrack}>
                            <span className={styles.progressFillMuted} style={{ width: "0%" }} />
                          </span>
                          <span className={`${styles.empPctCell} ${styles.statMuted}`}>
                            {t("v2.employees.noDataLabel")}
                          </span>
                          <span className={styles.empNotesCell} />
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className={styles.employeesFooter}>
                    <span className={styles.employeesFooterText}>
                      {t("v2.employees.showingOf", {
                        shown: visibleNoDataEmployees.length,
                        total: filteredNoDataEmployees.length,
                      })}
                    </span>

                    {filteredNoDataEmployees.length > 10 && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setShowAllEmployees((prev) => !prev)}
                      >
                        {showAllEmployees
                          ? t("v2.employees.showLess")
                          : t("v2.employees.showAll", {
                              total: filteredNoDataEmployees.length,
                            })}
                      </Button>
                    )}
                  </div>
                </>
              )
            ) : visibleRows.length === 0 ? (
              <div className={styles.emptyState}>{t("v2.employees.empty")}</div>
            ) : (
              <>
                <div className={styles.empTableScroll}>
                  <div className={styles.empTableInner}>
                    <div className={styles.empTableHead}>
                      <span className={styles.empOverline}>
                        {t("v2.employees.colEmployee")}
                      </span>
                      <span className={styles.empOverline}>{t("table.date")}</span>
                      <span className={`${styles.empOverline} ${styles.empOverlineRight}`}>
                        {t("table.pieces")}
                      </span>
                      <span className={`${styles.empOverline} ${styles.empOverlineRight}`}>
                        {t("table.value")}
                      </span>
                      <span className={`${styles.empOverline} ${styles.empOverlineRight}`}>
                        {t("table.hours")}
                      </span>
                      <span className={`${styles.empOverline} ${styles.empOverlineRight}`}>
                        {t("v2.employees.colActual")}
                      </span>
                      <span className={`${styles.empOverline} ${styles.empOverlineRight}`}>
                        {t("v2.employees.colTarget")}
                      </span>
                      <span className={`${styles.empOverline} ${styles.empOverlineRight}`}>
                        {t("table.deltaVsTarget")}
                      </span>
                      <span className={styles.empOverline} />
                      <span className={`${styles.empOverline} ${styles.empOverlineRight}`}>
                        {t("v2.employees.colPct")}
                      </span>
                      <span className={`${styles.empOverline} ${styles.empOverlineRight}`}>
                        {t("v2.employees.colNotes")}
                      </span>
                    </div>

                    {visibleRows.map((row) => {
                      const hasTarget = Number(row.target_ppoh) > 0;
                      const pct = hasTarget ? Number(row.efficiency) : null;
                      const barWidth = pct !== null ? Math.min(100, Math.max(0, pct)) : 0;
                      const barClass =
                        pct === null
                          ? styles.progressFillMuted
                          : pct >= 100
                          ? styles.progressFillSuccess
                          : styles.progressFillDanger;
                      const pctColorClass =
                        pct === null
                          ? styles.statMuted
                          : pct >= 100
                          ? styles.statSuccess
                          : styles.statDanger;
                      const deltaClass =
                        row.delta_ppoh < 0
                          ? styles.statDanger
                          : row.delta_ppoh === 0
                          ? styles.statWarning
                          : styles.statSuccess;
                      const isHighlighted =
                        paramEmployeeId &&
                        String(row.external_id || "") === paramEmployeeId;
                      const hasNote = Boolean((row.notes || "").trim());

                      return (
                        <div
                          key={row.id}
                          className={`${styles.empRow} ${
                            isHighlighted ? styles.empRowHighlighted : ""
                          }`}
                          onClick={() => setPerformanceRow(row)}
                        >
                          <button
                            type="button"
                            className={styles.empPerson}
                            onClick={(e) => {
                              e.stopPropagation();
                              setPerformanceRow(row);
                            }}
                            aria-label={t("performance.open", {
                              name: row.employee_name,
                            })}
                          >
                            <span
                              className={styles.empAvatar}
                              style={{ backgroundColor: getAvatarBg(row.employee_name) }}
                            >
                              {getInitials(row.employee_name)}
                            </span>
                            <span className={styles.empNameWrap}>
                              <span className={`${styles.empName} rr-mask`}>
                                {row.employee_name}
                              </span>
                              <span className={styles.empDept}>{row.department}</span>
                            </span>
                          </button>

                          <span className={styles.empDateCell}>
                            <span className={styles.empMobileLabel}>{t("table.date")}</span>
                            {String(row.date)}
                          </span>

                          <span className={styles.empNumSecondary}>
                            <span className={styles.empMobileLabel}>{t("table.pieces")}</span>
                            {row.pieces}
                          </span>

                          <span className={styles.empNumSecondary}>
                            <span className={styles.empMobileLabel}>{t("table.value")}</span>
                            {row.value}
                          </span>

                          <span className={styles.empNumSecondary}>
                            <span className={styles.empMobileLabel}>{t("table.hours")}</span>
                            {row.hours}
                          </span>

                          <span className={styles.empNumPrimary}>
                            <span className={styles.empMobileLabel}>
                              {t("v2.employees.colActual")}
                            </span>
                            {row.ppoh}
                          </span>

                          <span className={styles.empNumSecondary}>
                            <span className={styles.empMobileLabel}>
                              {t("v2.employees.colTarget")}
                            </span>
                            {row.target_ppoh}
                          </span>

                          <span className={`${styles.empNumPrimary} ${deltaClass}`}>
                            <span className={styles.empMobileLabel}>
                              {t("table.deltaVsTarget")}
                            </span>
                            {row.delta_ppoh > 0 ? `+${row.delta_ppoh}` : row.delta_ppoh}
                          </span>

                          <span className={styles.progressTrack}>
                            <span className={barClass} style={{ width: `${barWidth}%` }} />
                          </span>

                          <span className={`${styles.empPctCell} ${pctColorClass}`}>
                            {pct !== null ? `${pct}%` : "—"}
                          </span>

                          <span className={styles.empNotesCell}>
                            <button
                              type="button"
                              className={styles.notesTriggerBtn}
                              title={hasNote ? row.notes : t("v2.employees.addNote")}
                              aria-label={hasNote ? row.notes : t("v2.employees.addNote")}
                              onClick={(e) => {
                                e.stopPropagation();
                                openNoteModal(row);
                              }}
                            >
                              {hasNote ? (
                                <span className={styles.notesPill}>
                                  <MessageIcon />
                                  <span>1</span>
                                </span>
                              ) : (
                                <span className={styles.notesAddHint} aria-hidden="true">
                                  <MessageIcon />
                                </span>
                              )}
                            </button>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className={styles.employeesFooter}>
                  <span className={styles.employeesFooterText}>
                    {t("v2.employees.showingOf", {
                      shown: visibleRows.length,
                      total: filteredRows.length,
                    })}
                  </span>

                  {filteredRows.length > 10 && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setShowAllEmployees((prev) => !prev)}
                    >
                      {showAllEmployees
                        ? t("v2.employees.showLess")
                        : t("v2.employees.showAll", {
                            total: filteredRows.length,
                          })}
                    </Button>
                  )}
                </div>
              </>
            )}
          </div>
        </>
      )}

      {performanceRow && (
        <EmployeePerformance
          key={performanceRow.id}
          row={performanceRow}
          onClose={() => setPerformanceRow(null)}
          onSaved={() => void loadData()}
        />
      )}

      <Modal
        open={Boolean(noteModalRow)}
        onClose={() => {
          setNoteModalRowId(null);
          setActiveNoteRowId(null);
        }}
        title={noteModalRow?.employee_name || ""}
        subtitle={
          noteModalRow
            ? `${noteModalRow.department} · ${String(noteModalRow.date)}`
            : undefined
        }
        footer={
          noteModalRow && (
            <>
              <Button
                variant="secondary"
                size="md"
                onClick={() => {
                  setNoteModalRowId(null);
                  setActiveNoteRowId(null);
                }}
              >
                {t("filters.cancel")}
              </Button>
              <Button
                variant="primary"
                size="md"
                disabled={
                  (noteDrafts[noteModalRow.id] ?? noteModalRow.notes ?? "") ===
                    (noteModalRow.notes || "") ||
                  savingRowId === noteModalRow.id
                }
                onClick={() => handleSaveRowNotes(noteModalRow)}
              >
                {savingRowId === noteModalRow.id
                  ? t("v2.employees.savingNotes")
                  : t("v2.employees.saveNotes")}
              </Button>
            </>
          )
        }
      >
        {noteModalRow && (
          <div className={styles.modalStack}>
            <div className={styles.metricsGrid}>
              <div className={styles.metricItem}>
                <span className={styles.metricLabel}>{t("table.pieces")}</span>
                <span className={styles.metricValue}>{noteModalRow.pieces}</span>
              </div>
              <div className={styles.metricItem}>
                <span className={styles.metricLabel}>{t("table.value")}</span>
                <span className={styles.metricValue}>{noteModalRow.value}</span>
              </div>
              <div className={styles.metricItem}>
                <span className={styles.metricLabel}>{t("table.hours")}</span>
                <span className={styles.metricValue}>{noteModalRow.hours}</span>
              </div>
              <div className={styles.metricItem}>
                <span className={styles.metricLabel}>{t("table.deltaVsTarget")}</span>
                <span
                  className={`${styles.metricValue} ${
                    noteModalRow.delta_ppoh < 0
                      ? styles.statDanger
                      : noteModalRow.delta_ppoh > 0
                      ? styles.statSuccess
                      : ""
                  }`}
                >
                  {noteModalRow.delta_ppoh > 0
                    ? `+${noteModalRow.delta_ppoh}`
                    : noteModalRow.delta_ppoh}
                </span>
              </div>
            </div>

            <div className={styles.noteEditorWrap}>
              <label className={styles.noteLabel}>{t("table.notes")}</label>
              <div className={styles.mentionsWrap}>
                <textarea
                  className={styles.noteTextarea}
                  placeholder={t("v2.employees.noNotesYet")}
                  value={noteDrafts[noteModalRow.id] ?? noteModalRow.notes ?? ""}
                  ref={(el) => {
                    if (el) textareaRefs.current.set(noteModalRow.id, el);
                    else textareaRefs.current.delete(noteModalRow.id);
                  }}
                  onFocus={() => setActiveNoteRowId(noteModalRow.id)}
                  onBlur={() =>
                    setTimeout(() => {
                      setActiveNoteRowId((curr) =>
                        curr === noteModalRow.id ? null : curr
                      );
                    }, 150)
                  }
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setFindingCursor(e.target.selectionStart);
                    syncMentionedUsersForRow(noteModalRow.id, nextVal);
                    setNoteDrafts((prev) => ({ ...prev, [noteModalRow.id]: nextVal }));
                  }}
                />
                <MentionsHelper
                  users={users}
                  isFocused={activeNoteRowId === noteModalRow.id}
                  value={noteDrafts[noteModalRow.id] ?? noteModalRow.notes ?? ""}
                  cursorPosition={findingCursor}
                  onSelect={(pickedUser, start, end) => {
                    const noteValue =
                      noteDrafts[noteModalRow.id] ?? noteModalRow.notes ?? "";
                    const mention = `@${pickedUser.name} `;
                    const nextText =
                      noteValue.slice(0, start) + mention + noteValue.slice(end);
                    const nextCursor = start + mention.length;
                    setNoteDrafts((prev) => ({ ...prev, [noteModalRow.id]: nextText }));
                    setFindingCursor(nextCursor);
                    setMentionedUsersByRow((prev) => {
                      const list = prev[noteModalRow.id] || [];
                      return list.includes(pickedUser.id)
                        ? prev
                        : { ...prev, [noteModalRow.id]: [...list, pickedUser.id] };
                    });
                    requestAnimationFrame(() => {
                      const el = textareaRefs.current.get(noteModalRow.id);
                      el?.focus();
                      el?.setSelectionRange(nextCursor, nextCursor);
                    });
                  }}
                />
              </div>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={allNotesModalOpen}
        onClose={() => setAllNotesModalOpen(false)}
        title={t("v2.employees.allNotesTitle")}
        footer={
          <Button
            variant="secondary"
            size="md"
            onClick={() => setAllNotesModalOpen(false)}
          >
            {t("filters.cancel")}
          </Button>
        }
      >
        {rowsWithNotes.length === 0 ? (
          <div className={styles.emptyState}>{t("v2.employees.allNotesEmpty")}</div>
        ) : (
          <div className={styles.breakdownList}>
            {rowsWithNotes.map((row) => (
              <div key={row.id} className={styles.breakdownCard}>
                <div className={styles.breakdownTop}>
                  <span className={styles.breakdownDate}>
                    {row.employee_name} · {row.department}
                  </span>
                  <Badge tone="neutral">{row.date}</Badge>
                </div>
                <div className={styles.kpiMeta}>{row.notes}</div>
              </div>
            ))}
          </div>
        )}
      </Modal>
    </div>
  );
}
