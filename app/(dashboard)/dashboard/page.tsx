"use client";

import { Finding, Report, SavedBrief, Task, User, Covered, Department, Handoff, ProductionRow, Company, Shift, CompanyDayOff } from "@/lib/types";
import { isDepartmentWorkingOn } from "@/lib/date";
import { useUser } from "../../src/components/UserProvider";
import { useDate } from "../../src/components/DateContext";
import UserCircle from "@/app/src/components/UserCircle";
import { useState, useEffect, useMemo, useRef } from "react";
import { fetchCachedJson } from "@/lib/clientCache";
import Gallery from "@/app/src/components/Gallery";
import scrollToElement from "@/lib/html_document";
import Loader from "@/app/src/components/Loader";
import { useTranslations } from "next-intl";
import { format, parse, subDays } from "date-fns";
import './page.css'
import capitalize from "@/lib/text";
import DashboardHeader from "./components/DashboardHeader";
import DashboardFourBlock from "./components/DashboardFourBlock";
import { sortShifts } from "../settings/page";
import ActivityCalendar, { CalendarDayInfo } from "./components/ActivityCalendar";

interface HandoffToDisplayNoAnswer extends Handoff {
  department_name: string;
  department_id: string;
  brief_date: string;
}
import { startOfMonth, endOfMonth, eachDayOfInterval } from "date-fns";
import { DayStatus } from "./components/ActivityCalendar";
import ProductionPPOH from "./components/ProductionPPOH";
import DepartmentPerformance from "./components/DeparmentPerformance";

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
export default function Dashboard() {
  const { date, today: todayString, timezone, now } = useDate();
  const todayDate = parse(todayString, "yyyy-MM-dd", new Date());
const [month, setMonth] = useState(new Date());
const [selected, setSelected] = useState<Date>(new Date());
  const t = useTranslations('Dashboard');
  const dateRef = useRef(date);
  useEffect(() => { dateRef.current = selected; }, [selected])
  function getGreeting() {
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', hourCycle: 'h23' }).format(now));

    if (hour >= 5 && hour < 12) return t("good_morning")
    if (hour >= 12 && hour < 18) return t("good_afternoon")
    if (hour >= 18 && hour < 22) return t("good_evening")
    return t("good_night")
  }
  const formatTime = (value: string) => new Intl.DateTimeFormat('en-US', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hour12: true }).format(new Date(value));
  const [leads, setLeads] = useState<User[]>([])
  const [filters, setFilters] = useState<{department: string[]}>({ department: [] });
  const [departments, setDepartments] = useState<Department[]>([]);
  const [briefs, setBriefs] = useState<SavedBrief[]>([]);
  const user = useUser();
  const [company, setCompany] = useState<Company>();
  const companyRef = useRef<Company | undefined>(undefined);
  const [updatedAt, setUpdatedAt] = useState(new Date());
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [daysOff, setDaysOff] = useState<CompanyDayOff[]>([]);
  const [monthBriefs, setMonthBriefs] = useState<BriefCalendarSummary[] | null>(null);

  const [loading, setLoading] = useState(true);
  const [companyLoading, setCompanyLoading] = useState(true);
  const [productionLoading, setProductionLoading] = useState(true);
  const [calendarLoading, setCalendarLoading] = useState(true);
  const [updating, setUpdating] = useState(false);
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const [loadErrors, setLoadErrors] = useState({briefs: false, references: false, production: false, calendar: false});
  const [handoffsNoAnswer, setHandoffsNoAnswer] = useState<HandoffToDisplayNoAnswer[]>([]);
  const [productionDashboardRows, setProductionDashboardRows] = useState<ProductionRow[]>([])
  async function load(refreshIntegration = false, skipProduction = false) {
      const dateString = format(dateRef.current, "yyyy-MM-dd");
      const dateRefCurrent = dateRef.current;
      const syncQuery = refreshIntegration ? '' : '&sync=false';
      if (refreshIntegration) setUpdating(true);
      const companyPromise = !refreshIntegration
        ? fetchCachedJson<Company[]>('/api/company', {
            onUpdate: (fresh) => {
              if (format(dateRef.current, 'yyyy-MM-dd') !== dateString) return;
              companyRef.current = fresh[0];
              setCompany(fresh[0]);
            },
          })
            .then(companyData => {
              if (format(dateRef.current, 'yyyy-MM-dd') !== dateString) return companyData[0];
              companyRef.current = companyData[0];
              setCompany(companyData[0]);
              setLoadErrors(previous => ({...previous, references: false}));
              return companyData[0];
            })
            .catch(error => {
              console.error(error);
              if (format(dateRef.current, 'yyyy-MM-dd') === dateString) setLoadErrors(previous => ({...previous, references: true}));
              return undefined;
            })
            .finally(() => {
              if (format(dateRef.current, 'yyyy-MM-dd') === dateString) setCompanyLoading(false);
            })
        : Promise.resolve(companyRef.current);

      if (!refreshIntegration) {
        const yesterday = subDays(dateRefCurrent, 1);
        const weekAgo = subDays(dateRefCurrent, 8);
        fetchCachedJson<Shift[]>('/api/shifts', {
          onUpdate: (fresh) => {
            if (format(dateRef.current, 'yyyy-MM-dd') !== dateString) return;
            setShifts(sortShifts(fresh));
          },
        })
          .then(shiftData => {
            if (format(dateRef.current, 'yyyy-MM-dd') !== dateString) return;
            setShifts(sortShifts(shiftData));
          })
          .catch(error => {
            console.error(error);
          });
        if (!skipProduction) {
          fetchCachedJson<{ rows: ProductionRow[] }>(
            `/api/ppohMaster?page=${1}&page_size=${1000000}&rows_only=true&from_date=${format(weekAgo, 'yyyy-MM-dd')}&to_date=${format(yesterday, 'yyyy-MM-dd')}`,
            {
              freshMs: 60000,
              ttlMs: 300000,
              onUpdate: (data) => {
                if (format(dateRef.current, 'yyyy-MM-dd') === dateString) {
                  setProductionDashboardRows(data.rows);
                }
              },
            }
          ).then(data => {
            if (format(dateRef.current, 'yyyy-MM-dd') !== dateString) return;
            setProductionDashboardRows(data.rows);
            setLoadErrors(previous => ({...previous, production: false}));
          }).catch(error => {
            console.error(error);
            if (format(dateRef.current, 'yyyy-MM-dd') === dateString) setLoadErrors(previous => ({...previous, production: true}));
          }).finally(() => {
            if (format(dateRef.current, 'yyyy-MM-dd') === dateString) setProductionLoading(false);
          });
        }
      }

      try {
        const [data, allLeads, departments_data, days_off_data]: [SavedBrief[], User[], Department[], CompanyDayOff[]] = await Promise.all([
          fetch(`/api/brief_history?date_from=${dateString}&date_to=${dateString}${syncQuery}`).then(async r => {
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
        if (format(dateRef.current, 'yyyy-MM-dd') !== dateString) return;
        const leads_data = allLeads.filter(a => a.archived !== true);
        setDaysOff(Array.isArray(days_off_data) ? days_off_data : []);
      

      const trans: HandoffToDisplayNoAnswer[] = [];
      const hoursToAddHandoffInList = 0.5;
      const nowFromEpoch = new Date().getTime();
      data.filter((brief: SavedBrief) => {
        brief.handoffs.map((handoff: Handoff) => {
          if (!handoff.responded_at && handoff.requested_at && ((new Date(handoff.requested_at).getTime() - nowFromEpoch) / 1000 / 60 / 60 < -hoursToAddHandoffInList))
            trans.push({...handoff, department_name: brief.department_name, department_id: brief.department_id, brief_date: format(parse(brief.date, "yyyy-MM-dd", new Date()), 'dd-MM-yyyy')});
        })
      });

      const canSeeAll = user.id === user.main_admin_id || user.permissions.reasign_reports === true
        || user.permissions.see_all_briefs === true || user.permissions.see_dashboard === true;
      const mainDepartments = departments_data.filter((d: Department) => d.is_main
        && (canSeeAll || d.id === user.department_id || data.some(b => b.department_id === d.id)));

      const combined: SavedBrief[] = mainDepartments.flatMap(d => {
        const deptRows = data.filter(b =>
          (b.department_id || leads_data.find((u: User) => u.id === b.lead_id)?.department_id) === d.id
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

        setHandoffsNoAnswer(trans);
        setLeads(leads_data);
        setDepartments(departments_data);
        setBriefs(combined);
        setUpdatedAt(new Date());
        setLoadErrors(previous => ({...previous, briefs: false}));
        if (refreshIntegration) setHistoryRefresh(previous => previous + 1);
      } catch (error) {
        console.error(error);
        if (!refreshIntegration && format(dateRef.current, 'yyyy-MM-dd') === dateString) setLoadErrors(previous => ({...previous, briefs: true}));
        return;
      } finally {
        if (format(dateRef.current, 'yyyy-MM-dd') === dateString) {
          setLoading(false);
          if (refreshIntegration) setUpdating(false);
        }
      }
      if (!refreshIntegration && dateString === todayString && format(dateRef.current, 'yyyy-MM-dd') === dateString) {
        const loadedCompany = await companyPromise;
        if (loadedCompany?.invenasset_connected && format(dateRef.current, 'yyyy-MM-dd') === dateString) {
          await load(true);
        }
      }
    }
  useEffect(() => {
    setLoading(true);
    setProductionLoading(true);
    load();
  }, [selected]);
const calCanSeeAll = user.id === user.main_admin_id || user.permissions.reasign_reports === true
  || user.permissions.see_all_briefs === true || user.permissions.see_dashboard === true;

useEffect(() => {
  let cancelled = false;
  setCalendarLoading(true);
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
      if (!cancelled) setCalendarLoading(false);
    }
  })();

  return () => { cancelled = true; };
}, [month, todayString]);

const mainCalDeps = useMemo(
  () => departments.filter((d: Department) => d.is_main && (calCanSeeAll || d.id === user.department_id)),
  [departments, calCanSeeAll, user.department_id]
);

const calDays = useMemo(() => {
  if (!monthBriefs || mainCalDeps.length === 0) return {};
  return buildCalendarDays(monthBriefs, mainCalDeps, month, todayString, daysOff, shifts);
}, [monthBriefs, mainCalDeps, month, todayString, daysOff, shifts]);

const selectedDateString = format(selected, "yyyy-MM-dd");
const activeMainDepartments = useMemo(() => {
  const canSeeAll = user.id === user.main_admin_id || user.permissions.reasign_reports === true
    || user.permissions.see_all_briefs === true || user.permissions.see_dashboard === true;
  return departments.filter((dep: Department) =>
    dep.is_main &&
    (canSeeAll || dep.id === user.department_id || briefs.some(b => b.department_id === dep.id)) &&
    (isDepartmentWorkingOn(selectedDateString, dep, daysOff, shifts) || briefs.some(b => b.department_id === dep.id))
  );
}, [departments, briefs, selectedDateString, daysOff, shifts, user]);
  const activeDuties = (b: SavedBrief) =>
    b.is_department_journal ? (b.duties ?? []).filter(d => !d.ended_at) : [];

  const currentLeadName = (b: SavedBrief) => {
    if (b.is_department_journal) {
      const active = activeDuties(b);
      if (active.length) return active.map(d => d.name).join(', ');
      if (b.duties?.length) return b.duties.map(d => d.name).join(', ');
    }
    return b.lead_name || '';
  };

  const handoffPair = (b: SavedBrief, includePending = false) => {
    if (b.lead_id && b.original_lead_id && b.lead_id !== b.original_lead_id) {
      const from = leads.find((el: User) => el.id === b.original_lead_id)?.name
        || b.duties?.find(d => d.user_id === b.original_lead_id)?.name || '';
      const to = leads.find((el: User) => el.id === b.lead_id)?.name || b.lead_name || '';
      if (from && to && from !== to) return { from, to };
    }
    const transferred = b.duties?.find(d => d.ended_at && d.handed_to);
    if (transferred && transferred.handed_to) return { from: transferred.name, to: transferred.handed_to };
    if (includePending && b.handoffs?.length) {
      return { from: b.handoffs[0].from_name, to: b.handoffs[0].to_name };
    }
    return null;
  };

  const briefs_filtered = briefs.filter((b: SavedBrief) =>
    ((filters.department.length === 0) || filters.department.some((dep_id: string) => dep_id === b.department_id))
  );
  const briefs_count = briefs_filtered.length;

  const active_briefs = briefs_filtered.filter((b: SavedBrief) => b.freezed || !b.is_department_journal || b.duty_count > 0);
  const submitted_count = active_briefs.filter((b: SavedBrief) => b.freezed).length;
  const in_progress_count = active_briefs.filter((b: SavedBrief) => !b.freezed && b.date === todayString).length;
  const not_started_count = briefs_filtered.length - active_briefs.length;

  const reports_done_count: number = active_briefs
  .reduce((a_b, b: SavedBrief) => a_b + (b.reports?.filter((r: Report) => r.checked).length ?? 0), 0);
  
  const reports_all_count: number = active_briefs
  .reduce((a_b, b: SavedBrief) => a_b + (b.reports?.length ?? 0), 0);
  
  const findning_count = briefs_filtered.reduce((a_b, b: SavedBrief) => {
    if (b.findings !== null) return a_b + (b.findings?.length ?? 0)
    else return a_b;
  }, 0);
  const h_p_finding_count = briefs_filtered.reduce((a_b, b: SavedBrief) => {
    if (b.findings !== null) return a_b + (b.findings?.filter((f: Finding) => f.type === 'high').length ?? 0);
    else return a_b;
  }, 0);
  const tasks_count = briefs_filtered.reduce((a_b, b: SavedBrief) => a_b + (b.tasks?.length ?? 0), 0);
  const tasks_done_count = briefs_filtered.reduce((a_b, b: SavedBrief) => a_b + (b.tasks?.filter((t: Task) => t.checked === true).length ?? 0), 0);

  const active_leads_today = active_briefs;

  const attentionCount = briefs_filtered.reduce(
    (sum: number, b: SavedBrief) =>
      sum +
      (b.findings?.filter((f: Finding) => f.type === "high").length ?? 0) +
      (b.tasks?.filter((t: Task) => !t.checked).length ?? 0) +
      ((!b.is_department_journal || b.duty_count > 0) && (b.reports?.filter((r: Report) => !r.checked).length ?? 0) > 0 ? 1 : 0) +
      (handoffPair(b, false) ? 1 : 0),
    0
  )

  const dutiesCount = briefs_filtered.reduce(
    (sum: number, b: SavedBrief) =>
      sum +
      (b.findings?.filter((f: Finding) => f.type === "info").length ?? 0) +
      (b.tasks?.filter((t: Task) => t.checked).length ?? 0) +
      ((b.reports?.filter((r: Report) => r.checked).length ?? 0) > 0 ? 1 : 0) +
      (handoffPair(b, false) ? 1 : 0),
    0
  )
  useEffect(() => {
      const interval = setInterval(() => {
          if (document.visibilityState !== 'visible') return;
          load(false, true)
      }, 60000);

      return () => clearInterval(interval);
  }, [todayString]);
  

  const fs: Finding[] = briefs.flatMap((b: SavedBrief) => filters?.department.some((dep_id: string) => dep_id === b.department_id) ? (b.findings ?? []) : []);
  const fs_high = fs.filter((f: Finding) => f.type === 'high');
  const fs_moderate = fs.filter((f: Finding) => f.type === 'moderate');



  const directorUI = () => {
    return (
      <div className="dashboard new">
          <div className="flex" aria-busy={updating}>
            {loading || companyLoading ? <Loader block small /> : loadErrors.briefs || loadErrors.references ? <p role="alert">{t('load_failed')}</p> : <DashboardHeader
              company={company}
              filters={filters}
              setFilters={setFilters}
              departments={activeMainDepartments}
              user={user}
              t={t}
              reload={() => load(true)}
              briefs={briefs}
              fs={fs}
              fs_high={fs_high}
              fs_moderate={fs_moderate}
              updating={updating} />}
            {loading ? <div className="dashboard-summary-skeleton"><Loader block /><Loader block /><Loader block /><Loader block /></div> : loadErrors.briefs ? <p role="alert">{t('load_failed')}</p> : (
            <DashboardFourBlock
              updatedAt={updatedAt}
              briefs={briefs.filter((b: SavedBrief) => filters.department.length === 0 || filters.department.includes(b.department_id))}
              filters={filters}
              fs={fs}
              fs_high={fs_high}
              fs_moderate={fs_moderate}
              shifts={shifts}
              departments={activeMainDepartments}
              leads={leads} />)}
            {loadErrors.calendar || loadErrors.briefs ? <p role="alert">{t('load_failed')}</p> : loading || calendarLoading ? <Loader block className="dashboard-calendar-skeleton" /> : <ActivityCalendar
              month={month}
              onMonthChange={setMonth}
              selectedDate={selected}
              onSelectDate={setSelected}
              today={new Date()}
              days={calDays}
              briefs={briefs.filter((b: SavedBrief) => filters.department.length === 0 || filters.department.includes(b.department_id))}
              leads={leads}
              fs={fs}
              fs_high={fs_high}
              onOpenBriefHistory={() => window.location.href = '/brief-history'}
            />}
            {productionLoading ? <Loader block className="dashboard-chart-skeleton" /> : loadErrors.production ? <p role="alert">{t('load_failed')}</p> : <ProductionPPOH
              data={productionDashboardRows}
              date={selected}
              setDate={setSelected}
            />}
            <DepartmentPerformance refreshKey={historyRefresh} />
          </div>
      </div>
    )
  }
  
  return directorUI();
}


  // const oldUI = () => {
  //   return (
  //     <div className="dashboard">
  //       {loading ?
  //               (<Loader></Loader>) : (
  //         <div>
  //           <h1 className="flex">
  //             <div>
  //               {getGreeting()}, {user.name.split(' ')[0]} {['👋', '💼', '📋', '📝', '📌', '📊', '📈', '⚙️', '🗂️'][parseInt(format(new Date(), 'dd')) % 8]}
  //             </div>
  //             <div className="flex">
  //               <h1>{t('display_for')}</h1>
  //               <select className="input" value={filters.department} onChange={(e) => setFilters({department: [e.target.value]})}>
  //                 <option value="">{t('entire_company')} ({briefs.length} brief{(briefs.length > 1 || briefs.length === 0) && 's'})</option>
  //                 {departments.slice().sort((a: Department, b: Department) =>
  //                   {
  //                     const diff = active_briefs.filter((brief: SavedBrief) => brief.department_id === b.id).length -
  //                     active_briefs.filter((brief: SavedBrief) => brief.department_id === a.id).length
  //                     if (diff === 0) return a.name.localeCompare(b.name);
  //                     return diff;
  //                   }
  //                 ).map((department: Department) => {
  //                   if (department.is_main){
  //                     let briefs_count_filtered = briefs.filter((brief: SavedBrief) => brief.department_id === department.id).length
  //                     return (
  //                       <option key={`filter_dashboard_by_department_${department.id}`} value={department.id}>{t('department')} {department.name}</option>
  //                     )
  //                   }
  //                 })}
  //               </select>
  //             </div>
  //           </h1>
  //           <p>{t("subtitle")}</p>
  //           <div className="four-block">
  //             <div img-id="document-yellow" onClick={() => {scrollToElement('briefs')}}>
  //               <h1>{submitted_count}/{active_briefs.length}</h1>
  //               <div>{t("daily_briefs")}</div>
  //               {active_briefs.length === 0 ? (
  //                 <span>{t("no_active_briefs")}</span>
  //               ) : submitted_count === active_briefs.length ? (
  //                 <span>{t("all_briefs_submitted")}</span>
  //               ) : (
  //                 <span>{t("briefs_not_submitted", { count: active_briefs.length - submitted_count })}</span>
  //               )}
  //               <div className="brief-badges">
  //                 {submitted_count > 0 && (
  //                   <span className="badge-submitted">{t("submitted_badge", { count: submitted_count })}</span>
  //                 )}
  //                 {in_progress_count > 0 && (
  //                   <span className="badge-active">{t("active_badge", { count: in_progress_count })}</span>
  //                 )}
  //                 {not_started_count > 0 && (
  //                   <span className="badge-not-started">{t("not_started_badge", { count: not_started_count })}</span>
  //                 )}
  //               </div>
  //             </div>
  //             <div img-id="book-blue" onClick={() => {scrollToElement('duties-done')}}>
  //               <h1>{reports_done_count}/{reports_all_count}
  //               </h1>
  //               {" "}
  //               <div>{t("reports_reviewed")}</div>
  //               <span>{t("reports_need_review", { count: reports_all_count - reports_done_count })}</span>
  //               {reports_all_count > 0 && (
  //                 <h2>{t("percent_done", { percent: (reports_done_count / reports_all_count * 100).toFixed() })}</h2>
  //               )}
  //             </div>
  //             <div img-id="error-yellow" onClick={() => {scrollToElement('requires-attention')}}>
  //               <h1>{findning_count}</h1>
  //               <div>{t("open_findings")}</div>
  //               <span>{t("high_priority_findings", { count: h_p_finding_count })}</span>
  //               {h_p_finding_count > 0 && (
  //                 <h2>{t("high_badge", { count: h_p_finding_count })}</h2>
  //               )}
  //             </div>
  //             <div img-id="tasks-red" onClick={() => {scrollToElement('requires-attention')}}>
  //               <h1>{tasks_count}</h1>
  //               <div>{t("tasks_this_day")}</div>
  //               <span>{t("tasks_done", { count: tasks_done_count })}</span>
  //               {tasks_count > 0 && (
  //                 <h2>{t("percent_done", { percent: (tasks_done_count / tasks_count * 100).toFixed() })}</h2>
  //               )}
  //             </div>
  //           </div>
  //           <div className="flex j-s-b" id="briefs">
  //             <div>
  //               <h3>{t("daily_briefs")}</h3>
  //               <p>{t("click_card_hint")}</p>
  //             </div>
  //             <div>{t("briefs_active", { count: active_leads_today.length })}</div>
  //           </div>
  //           {briefs_count > 0 ? (
  //             <div className="briefs">
  //               {briefs_filtered.map((b: SavedBrief) => {
  //                 const b_reports_done = b.reports?.reduce((a_r, r: Report) => a_r + (r.checked ? 1 : 0), 0) ?? 0;
  //                 const b_all_reports = b.reports?.length ?? 0;
  //                 const notStarted = !b.freezed && b.is_department_journal && b.duty_count === 0;
  //                 const b_reports_done_perc = b_all_reports > 0 ? (b_reports_done / b_all_reports * 100).toFixed() : (notStarted ? '0' : '100');
  //                 const isAllDone = !notStarted && (b_reports_done_perc === '100' || b_all_reports === 0);
  //                 const isToday = b.date === todayString;
  //                 const startedAt = notStarted ? null : b.started_at || b.created_at;
  //                 return (
  //                 <div className={b.freezed ? "brief submitted" : (notStarted ? "brief not-started" : (!isToday ? "brief incomplete" : "brief"))} key={`b_${b.department_id}_${b.id}`}>
  //                   <div className="lane"></div>
  //                   <div className="header-sm">
  //                     <div className="user">
  //                       <UserCircle user_name={b.department_name} size={45} />
  //                       <div>{b.department_name}</div>
  //                     </div>
  //                     {b.freezed && (<div><div className="submitted">● {t("status_submitted")}</div></div>)}
  //                     {notStarted && (<div><div className="not-started">● {t(b_all_reports === 0 ? "status_no_report" : "status_not_started")}</div></div>)}
  //                     {!b.freezed && !notStarted && !isToday && (<div><div className="incomplete">● {t("status_incomplete")}</div></div>)}
  //                     {!b.freezed && !notStarted && isToday && (<div><div>● {t("status_in_progress")}</div></div>)}
                      
  //                   </div>
  //                   <div className="duties-list">
  //                     {b.duties?.length ? b.duties.map((d, duty_i) => {
  //                       const dutyReports = b.reports?.filter(r => r.holder_id === d.user_id) ?? [];
  //                       const dutyPendingHandoff = b.handoffs?.find(h => h.from_user_id === d.user_id);
  //                       const dutyStatus = d.ended_at
  //                         ? t("duty_transferred", { name: d.handed_to ?? "" })
  //                         : dutyPendingHandoff
  //                         ? t("duty_awaiting", { name: dutyPendingHandoff.to_name })
  //                         : !dutyReports.length
  //                         ? t("duty_pending")
  //                         : dutyReports.every(r => r.checked)
  //                         ? t("duty_completed")
  //                         : t("duty_in_progress");
  //                       const dutyStartedAt = d.started_at || startedAt;

  //                       return (
  //                         <div className="duty-row" key={`${d.user_id}_${duty_i}`}>
  //                           <div className="shift">
  //                             {[d.shift || t("no_shift"), d.name].filter(Boolean).join(", ")}
  //                           </div>
  //                           <div className="duty-status">
  //                             {dutyStatus}
  //                           </div>
  //                           <div>
  //                             {d.driving ? (
  //                               <div className="driving">{t("driving")}</div>
  //                             ) : (
  //                               <div className="on-site">{t("floor")}</div>
  //                             )}
  //                           </div>
  //                           {dutyStartedAt && (
  //                             <div>
  //                               {t("started_at", { time: formatTime(dutyStartedAt) })}
  //                             </div>
  //                           )}
  //                         </div>
  //                       );
  //                     }) : (
  //                       <div className="duty-row">
  //                         <div className="shift">{t("no_shift")}</div>
  //                         <div>
  //                           {b.driving ? (
  //                             <div className="driving">{t("driving")}</div>
  //                           ) : (
  //                             <div className="on-site">{t("floor")}</div>
  //                           )}
  //                         </div>
  //                         {startedAt && (
  //                           <div>
  //                             {t("started_at", { time: formatTime(startedAt) })}
  //                           </div>
  //                         )}
  //                       </div>
  //                     )}
  //                   </div>
  //                   <div>
  //                     <div>
  //                       <div>{t("reports_reviewed")}</div>
  //                       <div style={{color: (isAllDone ? '#12B76A' : '')}}>{b_reports_done}/{b_all_reports}</div>
  //                     </div>
  //                     <div className="progress-bar">
  //                       <span style={{ width: b_reports_done_perc + "%",
  //                         backgroundColor: (isAllDone ? '#12B76A' : '') }}></span>
  //                     </div>
  //                   </div>
  //                   <div>
  //                     <div>
  //                       <span>{b.findings?.length || 0}</span>
  //                       <div>{t("findings")}</div>
  //                     </div>
  //                     <div>
  //                       <span>{b.tasks?.length || 0}</span>
  //                       <div>{t("tasks")}</div>
  //                     </div>
  //                   </div>
  //                   <a
  //                     href={`/daily-brief?date=${format(
  //                       parse(b.date, "yyyy-MM-dd", new Date()),
  //                       "d-M-yyyy"
  //                     )}&department_id=${b.department_id}`}
  //                     className="button-d-bl"
  //                   >{t("view_brief")}   ➯</a>
  //                 </div>
  //                 )
  //               }
  //             )}
  //           </div>) : (<h4>{t("no_briefs")}</h4>)}
  //           <div style={{marginTop: 20}}>
  //             <h3>{t("todays_coverage")}</h3>
  //             <div className="table-wrapper">

  //               <div className="covered-container">
  //                 <div>
  //                   <span>{t("col_employee")}</span>
  //                   <span>{t("col_covering_for")}</span>
  //                   <span>{t("col_department")}</span>
  //                   <span>{t("col_window")}</span>
  //                   <span>{t("col_status")}</span>
  //                 </div>

  //               {briefs_filtered.map((b: SavedBrief) => {
  //                 const isToday = b.date === todayString;
  //                 const notStarted = !b.freezed && b.is_department_journal && b.duty_count === 0;

  //                 return b.covered?.map((route: Covered, route_i: number) => {
  //                   const driverName = route.driver_name || leads.find((e: User) => e.id === route.driver_id)?.name || currentLeadName(b) || b.department_name;
  //                   return (
  //                   <div className="covered" key={`${b.department_id}_${b.id}_route_${route_i}`}>
  //                     <div><UserCircle user_name={driverName} size={20}></UserCircle> {driverName}</div>
  //                     <div>{route.covering_for || "-"}</div>
  //                     <div>{b.department_name}</div>
  //                     <div>{route.windows || "-"}</div>
  //                     <div>
  //                       <div className={b.freezed ? "submitted" :
  //                                         notStarted ? "not-started" : !isToday ? "incomplete" : ""}>
  //                         {b.freezed && (<div><div>{t("status_submitted")}</div></div>)}
  //                         {notStarted && (<div><div>{t(b.reports?.length ? "status_not_started" : "status_no_report")}</div></div>)}
  //                         {!b.freezed && !notStarted && !isToday && (<div><div>{t("status_incomplete")}</div></div>)}
  //                         {!b.freezed && !notStarted && isToday && (<div><div>{t("status_in_progress")}</div></div>)}
  //                       </div>
  //                     </div>
  //                   </div>
  //                   );
  //                 });
  //               })}
  //             </div>
  //             </div>
  //           </div>
  //           <div style={{marginTop: 20}}>
  //             <div className="flex j-s-b">
  //               <div id="requires-attention">
  //                 <h3>{t("requires_attention")}</h3>
  //                 <p>{t("ordered_by_urgency")}</p>
  //               </div>
  //               <div>{t("items_count", { count: attentionCount + handoffsNoAnswer.length })}</div>
  //             </div>
  //             {attentionCount === 0 && (<h3>{t("no_attention")}</h3>)}
  //             <div className="attention-container">
  //               {handoffsNoAnswer.map((handoff: HandoffToDisplayNoAnswer) => {
  //                 const href = `/daily-brief?date=${handoff.brief_date}&department_id=${handoff.department_id}`;
  //                 return (
  //                   <div className="attention attention_finding" key={crypto.randomUUID()} style={{ cursor: "pointer" }} onClick={() => { window.location.href = href; }}>
  //                     <div>
  //                       <div>
  //                         <p>{t("pending_handoff")}</p>
  //                         <span className="high">{t("badge_high")}</span>
  //                       </div>
  //                       <div className="flex" style={{gap: 5}}>
  //                         <div>Handoff from</div>
  //                         <div className="flex" style={{gap: 5}}>
  //                           <UserCircle user_name={handoff.from_name} size={20} round={true}></UserCircle>
  //                           <div>{handoff.from_name}</div>
  //                         </div>
  //                         <div className="flex">to</div>
  //                         <div className="flex" style={{gap: 5}}>
  //                           <UserCircle user_name={handoff.to_name} size={20} round={true}></UserCircle>
  //                           <div>{handoff.to_name}</div>
  //                         </div>
  //                         <div className="flex">has not been answered for more than 30 minutes.</div>
  //                       </div>
  //                     </div>
  //                     <div>
  //                       <div className="flex">
  //                         <UserCircle user_name={handoff.department_name} size={20}></UserCircle>
  //                         <div>{handoff.department_name}</div>
  //                       </div>
  //                     </div>
  //                   </div>
  //                 )
  //               })}
  //               {briefs_filtered.map((b: SavedBrief) => {
  //                 const leadName = currentLeadName(b);
  //                 const href = `/daily-brief?date=${format(parse(b.date, "yyyy-MM-dd", new Date()), "d-M-yyyy")}&department_id=${b.department_id}`;
  //                 return b.findings?.map((finding: Finding, finding_i: number) => {
  //                   const authorName = leads.find((u: User) => u.id === (finding as any).user_id)?.name || leadName;
  //                   if (finding.type === 'high') return (
  //                     <div className="attention attention_finding" key={`${b.department_id}_${b.id}_attention_finding_${finding_i}`} style={{ cursor: "pointer" }} onClick={() => { window.location.href = href; }}>
  //                       <div>
  //                         <div>
  //                           <p>{t("high_priority_finding")}</p>
  //                           <span className="high">{t("badge_high")}</span>
  //                         </div>
  //                         <div>
  //                           {finding.description}
  //                           {finding.photo && finding.photo.length > 0 && <div>
  //                             <Gallery imgsURLs={finding.photo} canDelete={false}></Gallery>
  //                           </div>}
  //                         </div>
  //                       </div>
  //                       <div>
  //                         <div>
  //                           <UserCircle user_name={b.department_name} size={20}></UserCircle>
  //                           <div>{b.department_name}</div>
  //                         </div>
  //                         <div>{[authorName, finding.created_at && formatTime(finding.created_at)].filter(Boolean).join(", ")}</div>
  //                       </div>
  //                     </div>
  //                   )
  //                 })
  //               })}
  //               {briefs_filtered.flatMap((b: SavedBrief) => {
  //                 const leadName = currentLeadName(b);
  //                 const href = `/daily-brief?date=${format(parse(b.date, "yyyy-MM-dd", new Date()), "d-M-yyyy")}&department_id=${b.department_id}`;
  //                 return (b.tasks || [])
  //                   .filter((task: Task) => !task.checked)
  //                   .map((task: Task, task_i: number) => (
  //                     <div
  //                       className="attention attention_task"
  //                       key={`${b.department_id}_${b.id}_attention_task_${task_i}`}
  //                       style={{ cursor: "pointer" }}
  //                       onClick={() => { window.location.href = href; }}
  //                     >
  //                       <div>
  //                         <div>
  //                           <p>{t("pending_task")}</p>
  //                           <span className="moderate">{t("badge_attention")}</span>
  //                         </div>

  //                         <div>{task.text}</div>
  //                       </div>

  //                       <div>
  //                         <div className="flex">
  //                           <UserCircle user_name={b.department_name} size={20} />
  //                           <div>{b.department_name}</div>
  //                         </div>
  //                         {leadName && <div>{leadName}</div>}
  //                       </div>
  //                     </div>
  //                   ));
  //               })}
  //               {briefs_filtered.map((b: SavedBrief) => {
  //                 const reports_pending_length = b.reports.filter((report: Report) => report.checked === false).length;
  //                 const leadName = currentLeadName(b);
  //                 const href = `/daily-brief?date=${format(parse(b.date, "yyyy-MM-dd", new Date()), "d-M-yyyy")}&department_id=${b.department_id}`;
  //                 if ((!b.is_department_journal || b.duty_count > 0) && reports_pending_length > 0) return (
  //                     <div className="attention attention_report" key={`${b.department_id}_${b.id}_attention_reports`} style={{ cursor: "pointer" }} onClick={() => { window.location.href = href; }}>
  //                       <div>
  //                         <div>
  //                           <p>{t("incomplete_report_review")}</p>
  //                           <span className="moderate">{t("badge_attention")}</span>
  //                         </div>
  //                         <div>{t("reports_not_reviewed", { count: reports_pending_length })}</div>
  //                       </div>
  //                       <div>
  //                         <div>
  //                           <UserCircle user_name={b.department_name} size={20}></UserCircle>
  //                           <div>{b.department_name}</div>
  //                         </div>
  //                         <div>{[leadName, t("left_count", { count: reports_pending_length })].filter(Boolean).join(", ")}</div>
  //                       </div>
  //                     </div>
  //                 )
  //               })}
  //               {briefs_filtered.map((b: SavedBrief) => {
  //                 const handoff = handoffPair(b, false);
  //                 const leadName = currentLeadName(b);
  //                 const href = `/daily-brief?date=${format(parse(b.date, "yyyy-MM-dd", new Date()), "d-M-yyyy")}&department_id=${b.department_id}`;
  //                 if (handoff) return (
  //                     <div className="attention attention_handoff" key={`${b.department_id}_${b.id}_attention_handoff`} style={{ cursor: "pointer" }} onClick={() => { window.location.href = href; }}>
  //                       <div>
  //                         <div>
  //                           <p>{t("handed_off_brief")}</p>
  //                           <span className="moderate">{t("badge_attention")}</span>
  //                         </div>
  //                         <div>
  //                           <div>{t("handed_off_from")}</div>
  //                           <UserCircle user_name={handoff.from} size={20}></UserCircle>
  //                           <div>{handoff.from}</div>
  //                           <div>{t("to")}</div>
  //                           <UserCircle user_name={handoff.to} size={20}></UserCircle>
  //                           <div>{handoff.to}</div>
  //                         </div>
  //                       </div>
  //                       <div>
  //                         <div>
  //                           <UserCircle user_name={b.department_name} size={20}></UserCircle>
  //                           <div>{b.department_name}</div>
  //                         </div>
  //                         {leadName && <div>{leadName}</div>}
  //                       </div>
  //                     </div>
  //                 )
  //               })}
  //               {productionDashboardRows.map((row: ProductionRow) => {
  //                 const href = `/production-dashboard?date=${row.date}&employee_id=${row.external_id}`;
  //                 return (
  //                   <div className="attention attention_finding" key={crypto.randomUUID()} style={{ cursor: "pointer" }} onClick={() => { window.location.href = href; }}>
  //                     <div>
  //                       <div>
  //                         <p>{t("production_dashboard_notes")}</p>
  //                         <span className="info">{t("badge_info")}</span>
  //                       </div>
  //                       <div className="flex" style={{gap: 5}}>
  //                         {t('employee')}: {row.employee_name}. {t('notes')}: {row.notes}
  //                       </div>
  //                     </div>
  //                     <div>
  //                       <div className="flex">
  //                         <UserCircle user_name={row.department || 'Production Dashboard'} size={20}></UserCircle>
  //                         <div>{row.department || 'Production Dashboard'}</div>
  //                       </div>
  //                     </div>
  //                   </div>
  //                 )
  //               })}
  //             </div>
  //           </div>
  //           <div style={{marginTop: 20}}>
  //             <div className="flex j-s-b">
  //               <div id="duties-done">
  //                 <h3>{t("duties_done")}</h3>
  //                 <p>{t("duties_subtitle")}</p>
  //               </div>
  //               <div>{t("items_count", { count: dutiesCount })}</div>
  //             </div>
  //             {dutiesCount === 0 && (<h3>{t("no_duties")}</h3>)}
  //             <div className="attention-container duties-container">
  //             {briefs_filtered.map((b: SavedBrief) => {
  //               const leadName = currentLeadName(b);
  //               const href = `/daily-brief?date=${format(parse(b.date, "yyyy-MM-dd", new Date()), "d-M-yyyy")}&department_id=${b.department_id}`;
  //               return b.findings?.map((finding: Finding, finding_i: number) => {
  //                 const authorName = leads.find((u: User) => u.id === (finding as any).user_id)?.name || leadName;
  //                 if (finding.type === 'info') return (
  //                   <div className="attention attention_finding" key={`${b.department_id}_${b.id}_attention_finding_${finding_i}`} style={{ cursor: "pointer" }} onClick={() => { window.location.href = href; }}>
  //                     <div>
  //                       <div>
  //                         <p>{t("information_finding")}</p>
  //                         <span className="info">{t("badge_info")}</span>
  //                       </div>
  //                       <div>
  //                         {finding.description}
  //                         {finding.photo && finding.photo.length > 0 && <div>
  //                           <Gallery imgsURLs={finding.photo} canDelete={false}></Gallery>
  //                         </div>}
  //                       </div>
  //                     </div>
  //                     <div>
  //                       <div>
  //                         <UserCircle user_name={b.department_name} size={20}></UserCircle>
  //                         <div>{b.department_name}</div>
  //                       </div>
  //                       <div>{[authorName, finding.created_at && formatTime(finding.created_at)].filter(Boolean).join(", ")}</div>
  //                     </div>
  //                   </div>
  //                 )
  //               })
  //             })}
  //             {briefs_filtered.flatMap((b: SavedBrief) => {
  //                 const leadName = currentLeadName(b);
  //                 const href = `/daily-brief?date=${format(parse(b.date, "yyyy-MM-dd", new Date()), "d-M-yyyy")}&department_id=${b.department_id}`;
  //                 return (b.tasks || [])
  //                   .filter((task: Task) => task.checked)
  //                   .map((task: Task) => (
  //                   <div className="attention attention_task" key={`${b.department_id}_${b.id}_attention_task_${task.id}`} style={{ cursor: "pointer" }} onClick={() => { window.location.href = href; }}>
  //                     <div>
  //                       <div>
  //                         <p>{t("completed_task")}</p>
  //                         <span className="good">{t("badge_tasks")}</span>
  //                       </div>
  //                       <div>{task.text}</div>
  //                     </div>
  //                     <div>
  //                       <div className="flex">
  //                         <UserCircle user_name={b.department_name} size={20}></UserCircle>
  //                         <div>{b.department_name}</div>
  //                       </div>
  //                       {leadName && <div>{leadName}</div>}
  //                     </div>
  //                   </div>

  //                 ));
  //               })}
  //             {briefs_filtered.map((b: SavedBrief) => {
  //               const reports_done_length = b.reports.filter((report: Report) => report.checked === true).length;
  //               const leadName = currentLeadName(b);
  //               const href = `/daily-brief?date=${format(parse(b.date, "yyyy-MM-dd", new Date()), "d-M-yyyy")}&department_id=${b.department_id}`;
  //               if (reports_done_length > 0) return (
  //                   <div className="attention attention_report" key={`${b.department_id}_${b.id}_attention_reports`} style={{ cursor: "pointer" }} onClick={() => { window.location.href = href; }}>
  //                     <div>
  //                       <div>
  //                         <p>{t("reports_progress")}</p>
  //                         <span className="good">{t("badge_reports")}</span>
  //                       </div>
  //                       <div>{reports_done_length === b.reports.length
  //                         ? t("all_reports_reviewed", { count: reports_done_length })
  //                         : t("reports_reviewed_count", { count: reports_done_length })}</div>
  //                     </div>
  //                     <div>
  //                       <div>
  //                         <UserCircle user_name={b.department_name} size={20}></UserCircle>
  //                         <div>{b.department_name}</div>
  //                       </div>
  //                       <div>{[leadName, t("done_count", { count: reports_done_length })].filter(Boolean).join(", ")}</div>
  //                     </div>
  //                   </div>
  //               )
  //             })}
  //             {briefs_filtered.map((b: SavedBrief) => {
  //               const handoff = handoffPair(b, false);
  //               const leadName = currentLeadName(b);
  //               const href = `/daily-brief?date=${format(parse(b.date, "yyyy-MM-dd", new Date()), "d-M-yyyy")}&department_id=${b.department_id}`;
  //               if (handoff) return (
  //                   <div className="attention attention_handoff" key={`${b.department_id}_${b.id}_attention_handoff`} style={{ cursor: "pointer" }} onClick={() => { window.location.href = href; }}>
  //                     <div>
  //                       <div>
  //                         <p>{t("handed_off_brief")}</p>
  //                         <span className="good">{t("badge_attention")}</span>
  //                       </div>
  //                       <div>
  //                         <div>{t("handed_off_from")}</div>
  //                         <UserCircle user_name={handoff.from} size={20}></UserCircle>
  //                         <div>{handoff.from}</div>
  //                         <div>{t("to")}</div>
  //                         <UserCircle user_name={handoff.to} size={20}></UserCircle>
  //                         <div>{handoff.to}</div>
  //                       </div>
  //                     </div>
  //                     <div>
  //                       <div>
  //                         <UserCircle user_name={b.department_name} size={20}></UserCircle>
  //                         <div>{b.department_name}</div>
  //                       </div>
  //                       {leadName && <div>{leadName}</div>}
  //                     </div>
  //                   </div>
  //               )
  //             })}
  //             </div>
  //           </div>
  //         </div>)}
  //     </div>
  //   )
  // }
