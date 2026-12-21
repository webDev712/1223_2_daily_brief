import { useEffect, useRef, useState } from "react";
import { endOfMonth, format, startOfMonth, subDays } from "date-fns";
import { fetchCachedJson } from "@/lib/clientCache";
import { canViewProduction } from "@/lib/productionAccess";
import type { Company, CompanyDayOff, Department, ProductionRow, SavedBrief, Shift, TimeOffPeriod, User } from "@/lib/types";
import { sortShifts } from "../settings/page";
import type { BriefCalendarSummary } from "./dashboardActivity";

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

export function useDashboardData(user: User, selected: Date, month: Date, todayString: string, productionSelected: Date) {
  const dateString = format(selected, "yyyy-MM-dd");
  const productionDateString = format(productionSelected, "yyyy-MM-dd");
  const canSeeAll = user.id === user.main_admin_id || user.permissions.reasign_reports === true
    || user.permissions.see_all_briefs === true || user.permissions.see_dashboard === true;
  const showProduction = canViewProduction(user);
  const [leads, setLeads] = useState<User[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [briefs, setBriefs] = useState<SavedBrief[]>([]);
  const [company, setCompany] = useState<Company>();
  const [kpis, setKpis] = useState<{
    date: string;
    briefs: SavedBrief[];
    departments: Department[];
    daysOff: CompanyDayOff[];
    coveragePeriods: TimeOffPeriod[] | null;
    updatedAt: Date;
  }>();
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [daysOff, setDaysOff] = useState<CompanyDayOff[]>([]);
  const [monthBriefs, setMonthBriefs] = useState<BriefCalendarSummary[] | null>(null);

  const [loadedDate, setLoadedDate] = useState<Date>();
  const [companyLoading, setCompanyLoading] = useState(true);
  const [productionDate, setProductionDate] = useState<Date>();
  const [calendarMonth, setCalendarMonth] = useState<Date>();
  const [syncDate, setSyncDate] = useState<Date>();
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const [calendarRefresh, setCalendarRefresh] = useState(0);
  const [loadErrors, setLoadErrors] = useState({briefs: false, kpis: false, references: false, calendarReferences: false, production: false, calendar: false});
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
    async function load(sync = false) {
      if (syncing) return;
      if (sync) {
        syncing = true;
        setSyncDate(selected);
      }
      try {
        const selectedRequest = fetch(`/api/brief_history?date_from=${dateString}&date_to=${dateString}${sync ? '' : '&sync=false'}`, {signal: AbortSignal.timeout(20000)}).then(async r => {
          if (!r.ok) throw new Error('Failed to load dashboard briefs');
          return r.json() as Promise<SavedBrief[]>;
        });
        const todayRequest = dateString === todayString ? selectedRequest
          : fetch(`/api/brief_history?date_from=${todayString}&date_to=${todayString}${sync ? '' : '&sync=false'}`, {signal: AbortSignal.timeout(20000)}).then(async r => {
            if (!r.ok) throw new Error('Failed to load dashboard briefs');
            return r.json() as Promise<SavedBrief[]>;
          });
        const coverageRequest = fetch(`/api/time_off?start_date=${todayString}&end_date=${todayString}`, {signal: AbortSignal.timeout(20000)})
          .then(async response => {
            if (!response.ok) throw new Error('Failed to load time off coverage');
            return (await response.json() as {periods: TimeOffPeriod[]}).periods;
          });
        const [[selectedResult, todayResult, coverageResult], [allLeads, departmentsData, daysOffData]] = await Promise.all([
          Promise.allSettled([selectedRequest, todayRequest, coverageRequest]),
          Promise.all([
            fetchCachedJson<User[]>('/api/users'),
            fetch('/api/departments', {signal: AbortSignal.timeout(20000)}).then(async r => {
              if (!r.ok) throw new Error('Failed to load departments');
              return r.json() as Promise<Department[]>;
            }),
            fetch('/api/days-off', {signal: AbortSignal.timeout(20000)}).then(async r => {
              if (!r.ok) throw new Error('Failed to load days off');
              return r.json() as Promise<CompanyDayOff[]>;
            }),
          ]),
        ]);
        if (!active) return;
        const currentLeads = allLeads.filter(lead => !lead.archived);
        const departmentsWithEmployees = departmentsData.map(department => ({
          ...department,
          users: currentLeads.filter(lead => lead.department_id === department.id),
        }));
        setDaysOff(daysOffData);
        setLeads(currentLeads);
        if (selectedResult.status === 'fulfilled') {
          const visible = departmentsWithEmployees.filter(d => d.is_main &&
            (canSeeAll || d.id === user.department_id || selectedResult.value.some(b => b.department_id === d.id)));
          setDepartments(visible);
          setBriefs(combineBriefs(selectedResult.value, visible, currentLeads));
        } else {
          console.error(selectedResult.reason);
        }
        if (todayResult.status === 'fulfilled') {
          const visible = departmentsWithEmployees.filter(d => d.is_main &&
            (canSeeAll || d.id === user.department_id || todayResult.value.some(b => b.department_id === d.id)));
          setKpis({
            date: todayString,
            briefs: combineBriefs(todayResult.value, visible, currentLeads),
            departments: visible,
            daysOff: daysOffData,
            coveragePeriods: coverageResult.status === 'fulfilled' ? coverageResult.value : null,
            updatedAt: new Date(),
          });
        } else {
          console.error(todayResult.reason);
        }
        setLoadErrors(previous => ({
          ...previous,
          briefs: selectedResult.status === 'rejected',
          kpis: todayResult.status === 'rejected',
          calendarReferences: false,
        }));
        if (selectedResult.status === 'fulfilled' || todayResult.status === 'fulfilled') setCalendarRefresh(previous => previous + 1);
        if (sync) setHistoryRefresh(previous => previous + 1);
        return todayResult.status === 'fulfilled';
      } catch (error) {
        console.error(error);
        if (active) setLoadErrors(previous => ({ ...previous, briefs: true, kpis: true, calendarReferences: true }));
      } finally {
        if (sync) syncing = false;
        if (active) {
          setLoadedDate(selected);
          if (sync) setSyncDate(undefined);
        }
      }
    }

    function loadReferences() {
      return Promise.all([
        fetchCachedJson<Shift[]>("/api/shifts", { onUpdate: receiveShifts }),
        fetchCachedJson<Company[]>("/api/company", { onUpdate: receiveCompany }),
      ])
        .then(([shiftRows, companyRows]) => {
          receiveShifts(shiftRows);
          receiveCompany(companyRows);
          return companyRows[0];
        })
        .catch(error => {
          console.error(error);
          if (active) setLoadErrors(previous => ({ ...previous, references: true }));
        })
        .finally(() => { if (active) setCompanyLoading(false); });
    }

    const reload = async () => { await load(true); };
    refresh.current = reload;
    async function loadDay() {
      const [loaded, company] = await Promise.all([load(), loadReferences()]);
      if (active && loaded && company?.invenasset_connected) reload();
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
  }, [selected, dateString, todayString, canSeeAll, user.department_id]);

  useEffect(() => {
    if (!showProduction) return;
    let active = true;
    function receiveProduction(data: {rows: ProductionRow[]}) {
      if (!active) return;
      setProductionDashboardRows(data.rows);
      setLoadErrors(previous => ({...previous, production: false}));
    }
    const from = format(subDays(productionSelected, 8), "yyyy-MM-dd");
    fetchCachedJson<{rows: ProductionRow[]}>(
      `/api/ppohMaster?page=1&page_size=1000000&rows_only=true&from_date=${from}&to_date=${productionDateString}`,
      {freshMs: 60000, ttlMs: 300000, onUpdate: receiveProduction}
    ).then(receiveProduction).catch(error => {
      console.error(error);
      if (active) setLoadErrors(previous => ({...previous, production: true}));
    }).finally(() => { if (active) setProductionDate(productionSelected); });
    return () => { active = false; };
  }, [productionSelected, productionDateString, showProduction]);

  useEffect(() => {
    if (!loadedDate) return;
    let cancelled = false;
    (async () => {
      try {
        const from = format(startOfMonth(month), "yyyy-MM-dd");
        const to = format(endOfMonth(month), "yyyy-MM-dd");
        const res = await fetch(`/api/brief_history?date_from=${from}&date_to=${to}&sync=false&summary=calendar`, {signal: AbortSignal.timeout(20000)});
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
  }, [month, todayString, calendarRefresh, loadedDate]);

  return {
    leads, briefs, company, shifts, kpis, departments, daysOff, historyRefresh,
    calendarBriefs: calendarMonth === month ? monthBriefs ?? [] : [],
    kpiLoading: kpis?.date !== todayString || companyLoading,
    companyLoading, loadErrors, loading: loadedDate !== selected, productionLoading: productionDate !== productionSelected,
    calendarLoading: calendarMonth !== month || !loadedDate, updating: syncDate === selected,
    showProduction, productionDashboardRows, reload: () => refresh.current(),
  };
}
