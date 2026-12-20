import { useEffect, useMemo, useRef, useState } from "react";
import { eachDayOfInterval, endOfMonth, format, startOfMonth, subDays } from "date-fns";
import { fetchCachedJson } from "@/lib/clientCache";
import { isDepartmentWorkingOn } from "@/lib/date";
import { canViewProduction } from "@/lib/productionAccess";
import type { Company, CompanyDayOff, Department, ProductionRow, Report, SavedBrief, Shift, Task, User } from "@/lib/types";
import { sortShifts } from "../settings/page";
import type { CalendarDayInfo, DayStatus } from "./components/ActivityCalendar";

interface BriefCalendarSummary {
  id?: number;
  date: string;
  department_id: string;
  is_department_journal: boolean;
  freezed: boolean;
  has_incomplete_reports?: boolean;
  has_incomplete_tasks?: boolean;
  reports?: Report[];
  tasks?: Task[];
}

function buildCalendarDays(
  monthBriefs: BriefCalendarSummary[],
  deps: Department[],
  month: Date,
  todayStr: string,
  daysOff: CompanyDayOff[],
  shifts: Shift[]
): Record<string, CalendarDayInfo> {
  const result: Record<string, CalendarDayInfo> = {};

  for (const day of eachDayOfInterval({ start: startOfMonth(month), end: endOfMonth(month) })) {
    const key = format(day, "yyyy-MM-dd");
    const working = deps.some((d) => isDepartmentWorkingOn(key, d, daysOff, shifts));

    if (!working || key > todayStr) {
      result[key] = { working, statuses: [] };
      continue;
    }

    const statuses = new Set<DayStatus>();
    for (const dep of deps) {
      if (!isDepartmentWorkingOn(key, dep, daysOff, shifts)) continue;

      const rows = monthBriefs.filter((b) => b.date === key && b.department_id === dep.id);
      if (rows.length === 0) { statuses.add("error"); continue; }

      const journal = rows.find((b) => b.is_department_journal);
      const closed = journal ? journal.freezed : rows.every((b) => b.freezed);

      if (!closed) {
        if (key < todayStr) statuses.add("error");
        continue;
      }

      const incomplete = rows.some((b) =>
        (b.has_incomplete_reports ?? (b.reports ?? []).some((r) => !r.checked))
        || (b.has_incomplete_tasks ?? (b.tasks ?? []).some((t) => !t.checked))
      );
      statuses.add(incomplete ? "warn" : "ok");
    }

    result[key] = { working: true, statuses: [...statuses] };
  }
  return result;
}

function combineBriefs(data: SavedBrief[], mainDepartments: Department[], leads: User[]) {
  return mainDepartments.flatMap<SavedBrief>(d => {
    const deptRows = data.filter(b =>
      (b.department_id || leads.find((u: User) => u.id === b.lead_id)?.department_id) === d.id
    );
    if (deptRows.length === 0) {
      return [];
    }
    const journal = deptRows.find(b => b.is_department_journal);
    if (journal) {
      return { ...journal, department_id: d.id, department_name: journal.department_name || d.name };
    }
    const legacyDuties = deptRows
      .filter(row => row.lead_name || row.shift)
      .map(row => ({
        user_id: row.lead_id || String(row.id),
        name: row.lead_name || '',
        shift_id: row.shift_id || 0,
        shift: row.shift || '',
        started_at: row.created_at || '',
        driving: Boolean(row.driving),
        ended_at: null,
        handed_to: null,
      }));
    if (deptRows.length === 1) {
      return {
        ...deptRows[0],
        department_id: d.id,
        department_name: deptRows[0].department_name || d.name,
        duties: deptRows[0].duties?.length ? deptRows[0].duties : legacyDuties,
      };
    }
    const handoffRow = deptRows.find(b => b.lead_id && b.original_lead_id && b.lead_id !== b.original_lead_id) ?? deptRows[0];
    const reports = Array.from(new Map(deptRows.flatMap(b => b.reports ?? []).map(r => [r.id, r])).values());
    const tasks = Array.from(new Map(deptRows.flatMap(b => b.tasks ?? []).map(task => [task.id, task])).values());
    const findings = Array.from(new Map(deptRows.flatMap(b => b.findings ?? []).map(f => [f.id || `${f.type}_${f.created_at}_${f.description}`, f])).values());
    const covered = Array.from(new Map(deptRows.flatMap(b => (b.covered ?? []).map(c => ({
      ...c,
      driver_id: c.driver_id ?? b.lead_id,
      driver_name: c.driver_name ?? b.lead_name,
    }))).map(c => [c.id || `${c.covering_for}_${c.route_zone}_${c.windows}`, c])).values());
    const earliest = deptRows
      .map(b => b.created_at)
      .filter(Boolean)
      .sort()[0];
    return {
      ...deptRows[0],
      department_id: d.id,
      department_name: d.name,
      duties: legacyDuties,
      lead_name: [...new Set(deptRows.map(b => b.lead_name?.trim()).filter(Boolean))].join(', '),
      shift: [...new Set(deptRows.map(b => b.shift?.trim()).filter(Boolean))].join(', ') || null,
      driving: deptRows.some(b => b.driving),
      freezed: deptRows.every(b => b.freezed),
      lead_id: handoffRow.lead_id,
      original_lead_id: handoffRow.original_lead_id,
      created_at: earliest,
      reports,
      tasks,
      findings,
      covered,
    };
  }).sort((a, b) => (b.freezed || !b.is_department_journal || b.duty_count > 0 ? 2 : b.reports?.length ? 1 : 0)
    - (a.freezed || !a.is_department_journal || a.duty_count > 0 ? 2 : a.reports?.length ? 1 : 0) || a.department_name.localeCompare(b.department_name));
}

export function useDashboardData(user: User, selected: Date, month: Date, todayString: string) {
  const dateString = format(selected, "yyyy-MM-dd");
  const canSeeAll = user.id === user.main_admin_id || user.permissions.reasign_reports === true
    || user.permissions.see_all_briefs === true || user.permissions.see_dashboard === true;
  const showProduction = canViewProduction(user);
  const [leads, setLeads] = useState<User[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [briefs, setBriefs] = useState<SavedBrief[]>([]);
  const [company, setCompany] = useState<Company>();
  const [updatedAt, setUpdatedAt] = useState(new Date());
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [daysOff, setDaysOff] = useState<CompanyDayOff[]>([]);
  const [monthBriefs, setMonthBriefs] = useState<BriefCalendarSummary[] | null>(null);

  const [loadedDate, setLoadedDate] = useState<Date>();
  const [companyLoading, setCompanyLoading] = useState(true);
  const [productionDate, setProductionDate] = useState<Date>();
  const [calendarMonth, setCalendarMonth] = useState<Date>();
  const [syncDate, setSyncDate] = useState<Date>();
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const [loadErrors, setLoadErrors] = useState({briefs: false, references: false, production: false, calendar: false});
  const [productionDashboardRows, setProductionDashboardRows] = useState<ProductionRow[]>([]);
  const refresh = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    let active = true;
    let syncing = false;

    function receiveCompany(rows: Company[]) {
      if (!active) return;
      setCompany(rows[0]);
      setLoadErrors(previous => ({ ...previous, references: false }));
    }
    function receiveShifts(rows: Shift[]) {
      if (active) setShifts(sortShifts(rows));
    }
    function receiveProduction(data: { rows: ProductionRow[] }) {
      if (!active) return;
      setProductionDashboardRows(data.rows);
      setLoadErrors(previous => ({ ...previous, production: false }));
    }

    async function load(sync = false) {
      if (syncing) return;
      if (sync) {
        syncing = true;
        setSyncDate(selected);
      }
      try {
        const [data, allLeads, departmentsData, daysOffData]: [SavedBrief[], User[], Department[], CompanyDayOff[]] = await Promise.all([
          fetch(`/api/brief_history?date_from=${dateString}&date_to=${dateString}${sync ? '' : '&sync=false'}`).then(async r => {
            if (!r.ok) throw new Error('Failed to load dashboard briefs');
            return r.json();
          }),
          fetchCachedJson<User[]>('/api/users'),
          fetch(`/api/departments`).then(async r => {
            if (!r.ok) throw new Error('Failed to load departments');
            return r.json();
          }),
          fetch('/api/days-off').then(async r => (r.ok ? r.json() : [])).catch(() => []),
        ]);
        if (!active) return;
        const currentLeads = allLeads.filter(lead => !lead.archived);
        const visible = departmentsData.filter(d => d.is_main &&
          (canSeeAll || d.id === user.department_id || data.some(b => b.department_id === d.id)));
        setDaysOff(Array.isArray(daysOffData) ? daysOffData : []);
        setLeads(currentLeads);
        setDepartments(visible);
        setBriefs(combineBriefs(data, visible, currentLeads));
        setUpdatedAt(new Date());
        setLoadErrors(previous => ({ ...previous, briefs: false }));
        if (sync) setHistoryRefresh(previous => previous + 1);
        return true;
      } catch (error) {
        console.error(error);
        if (active && !sync) setLoadErrors(previous => ({ ...previous, briefs: true }));
      } finally {
        if (sync) syncing = false;
        if (active) {
          setLoadedDate(selected);
          if (sync) setSyncDate(undefined);
        }
      }
    }

    function loadReferences() {
      fetchCachedJson<Shift[]>("/api/shifts", { onUpdate: receiveShifts })
        .then(receiveShifts).catch(console.error);
      return fetchCachedJson<Company[]>("/api/company", { onUpdate: receiveCompany })
        .then(rows => {
          receiveCompany(rows);
          return rows[0];
        })
        .catch(error => {
          console.error(error);
          if (active) setLoadErrors(previous => ({ ...previous, references: true }));
        })
        .finally(() => { if (active) setCompanyLoading(false); });
    }

    if (showProduction) {
      const from = format(subDays(selected, 8), "yyyy-MM-dd");
      fetchCachedJson<{ rows: ProductionRow[] }>(
        `/api/ppohMaster?page=1&page_size=1000000&rows_only=true&from_date=${from}&to_date=${dateString}`,
        { freshMs: 60000, ttlMs: 300000, onUpdate: receiveProduction }
      ).then(receiveProduction).catch(error => {
        console.error(error);
        if (active) setLoadErrors(previous => ({ ...previous, production: true }));
      }).finally(() => { if (active) setProductionDate(selected); });
    }

    const reload = async () => { await load(true); };
    refresh.current = reload;
    async function loadDay() {
      const [loaded, company] = await Promise.all([load(), loadReferences()]);
      if (active && loaded && dateString === todayString && company?.invenasset_connected) reload();
    }
    void loadDay();
    const timer = setInterval(() => {
      if (document.visibilityState !== "visible" || syncing) return;
      void loadDay();
    }, 60000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [selected, dateString, todayString, canSeeAll, showProduction, user.department_id]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const from = format(startOfMonth(month), "yyyy-MM-dd");
        const to = format(endOfMonth(month), "yyyy-MM-dd");
        const res = await fetch(`/api/brief_history?date_from=${from}&date_to=${to}&sync=false&summary=calendar`);
        if (!res.ok) throw new Error('Failed to load calendar');
        const rows: BriefCalendarSummary[] = await res.json();
        if (!cancelled) {
          setMonthBriefs(rows);
          setLoadErrors(previous => ({...previous, calendar: false}));
        }
      } catch (error) {
        console.error(error);
        if (!cancelled) setLoadErrors(previous => ({...previous, calendar: true}));
      } finally {
        if (!cancelled) setCalendarMonth(month);
      }
    })();

    return () => { cancelled = true; };
  }, [month, todayString]);

  const mainCalDeps = useMemo(
    () => departments.filter((d: Department) => d.is_main && (canSeeAll || d.id === user.department_id)),
    [departments, canSeeAll, user.department_id]
  );

  const calDays = useMemo(() => {
    if (!monthBriefs || mainCalDeps.length === 0) return {};
    return buildCalendarDays(monthBriefs, mainCalDeps, month, todayString, daysOff, shifts);
  }, [monthBriefs, mainCalDeps, month, todayString, daysOff, shifts]);

  const activeMainDepartments = departments.filter(dep =>
    isDepartmentWorkingOn(dateString, dep, daysOff, shifts) || briefs.some(b => b.department_id === dep.id)
  );

  return {
    leads, briefs, company, shifts, updatedAt, activeMainDepartments, calDays, historyRefresh,
    companyLoading, loadErrors, loading: loadedDate !== selected, productionLoading: productionDate !== selected,
    calendarLoading: calendarMonth !== month, updating: syncDate === selected,
    showProduction, productionDashboardRows, reload: () => refresh.current(),
  };
}
