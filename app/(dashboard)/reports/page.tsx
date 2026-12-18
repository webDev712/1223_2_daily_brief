'use client';

import { Department, Report, ReportSchedule, SavedBrief, Shift, User } from "@/lib/types";
import getReportsTypes, { getWeekDays } from "@/lib/config";
import scrollToElement from "@/lib/html_document";
import Loader from "@/app/src/components/Loader";
import { useUser } from "@/app/src/components/UserProvider";
import { fetchCachedJson, invalidateClientCache } from "@/lib/clientCache";
import { sortShifts } from "../settings/page";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import formatTime12Hour from "@/lib/time";
import { safeUUID } from "@/lib/uuid";
import capitalize from "@/lib/text";
import { format } from "date-fns";
import { toast } from "sonner";
import './page.css'
import UserCircle from "@/app/src/components/UserCircle";
import StarterReportsWizard, { SparklesIcon } from "./StarterReportsWizard";
import wizardStyles from "./StarterReportsWizard.module.css";

// 12 AM, 1 AM, ... 11 PM (the values are in the database)
const CHECK_BEFORE_HOURS = Array.from({ length: 24 }, (_, h) => `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`);

const newSchedule = (): ReportSchedule => ({
  slot_key: safeUUID(), position: 1, once_per: 'day', weekday_mask: null, month_day: null,
  day_time: 'ongoing', shift_id: null, holder_id: null, check_before: null,
});

export default function Reports() {
  const t = useTranslations('Reports');
  const tr = (key: string) => t(key as any);

  const [loading, setLoading] = useState(true)
  const [reports, setReports] = useState<Report[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [reportsObject, setReportsObject] = useState<Record<string, Report[]>>({});
  const [briefs, setBriefs] = useState([]);
  const user = useUser();
  const [leads, setLeads] = useState<User[]>([])
  const [allUsers, setAllUsers] = useState<User[]>([])
  const [departments, setDeparments] = useState<Department[]>([]);
  const [showConfirmDelete, setShowConfirmDelete] = useState(false);
  const [showAssigned, setShowAssigned] = useState(false);
  const [showAssignedReport, setShowAssignedReport] = useState<Report | null>(null);
  const [showAddReport, setShowAddReport] = useState(false);
  const [reportDepartmentId, setReportDepartmentId] = useState<string>();
  const [reportToDelete, setReportToDelete] = useState<Report | null>(null);
  const [showAddShift, setShowAddShift] = useState(false);
  const [shiftFrom, setShiftFrom] = useState('08:00');
  const [shiftTo, setShiftTo] = useState('16:00');
  const [setupOpen, setSetupOpen] = useState(false);
  const [setupDismissed, setSetupDismissed] = useState(false);

  type Holder = { id: string; name: string };

  const ANY_HOLDER: Holder = { id: "", name: "Any holder" };

  const holders = useMemo(() => {
    const ids = new Set<string>();
    for (const r of reports) {
      for (const s of r.schedules ?? []) {
        if (s.holder_id) ids.add(s.holder_id);
      }
    }
    return allUsers
      .filter((u) => ids.has(u.id))
      .map((u): Holder => ({ id: u.id, name: u.name }));
  }, [reports, allUsers]);
  const default_filters = {
    source: "",
    result_type: "",
    schedule: "",
    holder: ANY_HOLDER,
  }
  const [filters, setFilters] = useState(default_filters)

  const sources = useMemo(
    () => [...new Set(reports.map((r) => r.source))],
    [reports]);

  const result_types = useMemo(
    () => [...new Set(reports.map((r) => {if (r.metric) return r.metric}))],
    [reports]);

  const canEditReports = Boolean(
    user && (user.id === user.main_admin_id || user.permissions.edit_reports)
  );
  const canManageDepartments = Boolean(
    user &&
      (user.id === user.main_admin_id ||
        user.role?.toLowerCase() === "manager" ||
        user.permissions.manage_configuration ||
        user.permissions.edit_app_settings ||
        user.permissions.reasign_reports ||
        (user.permissions.see_all_briefs && user.permissions.update_brief))
  );
  const isCompanyEmpty = departments.length === 0 || reports.length === 0;
  const showSetupView =
    setupOpen || (!loading && canEditReports && isCompanyEmpty && !setupDismissed);


  const weekDays = getWeekDays().map((d: { full: string; small: string }) => ({
    full: t.has(`weekday_full_${d.full}` as any) ? tr(`weekday_full_${d.full}`) : d.full,
    small: t.has(`weekday_small_${d.small}` as any) ? tr(`weekday_small_${d.small}`) : d.small,
  }))
  const metricLabels: Record<string, string> = {
    "No Metric": t("metric_none"),
    "Count": t("metric_count"),
    "Metric": t("metric_metric"),
    "Yes/No": t("metric_yes_no"),
    "Free-text": t("metric_free_text"),
    "Image": t("metric_image"),
  }
  const [reload, setReload] = useState(0);
  const [scrollToIdAfterReload, setScrollToIdAfterReload] = useState<string | null>()
  
  const [reportToAdd, setReportToAdd] = useState<Report>({
      id: 0,
      name: '',
      text: '',
      checked: false,
      saved_brief_id: 0,
      source: getReportsTypes()[0],
      metric: 'No Metric',
      metric_range_from: 0,
      metric_range_to: 100,
      archived: false,
      once_per: 'day',
      timestamp: (new Date()).toString(),
      edit: true,
      start_at_day: '1',
      assigned_to: { 
        all: { assigned: true, list: [], },
        person: { assigned: true, list: [], },
        department: { assigned: true, list: [], },
      },
      day_time: 'ongoing',
      schedules: [],
    })

  const changeReports = (new_report: Report) => {
    const id = new_report.id
    setReports(prev =>
      prev.map(report =>
        report.id === id
          ? new_report
          : report
      )
    );
  };

  const getShiftsForDepartment = (departmentId?: string | null) => {
    const active = sortShifts(shifts.filter(shift => !shift.archived));
    if (!departmentId) return active;
    return active.filter(shift => !shift.department_id || String(shift.department_id) === String(departmentId));
  };

  const renderScheduleFields = (r: Report, part: 'period' | 'time' | 'holder' | 'day_time' | 'shift' | 'deadline', departmentId: string | undefined, editing: boolean, slotKey?: string) => {
    const schedules = r.schedules ?? [];
    const availableShifts = getShiftsForDepartment(departmentId);
    const change = (next: ReportSchedule[]) => {
      const updated = {...r, schedules: next.map((s, i) => ({...s, position: i + 1}))};
      setReportToAdd(updated);
    };
    return <div className={(editing ? 'edit' : 'show') + ' schedule-stack'}>
      {schedules.filter(s => slotKey === undefined || s.slot_key === slotKey).map(s => {
        const update = (values: Partial<ReportSchedule>) => change(schedules.map(slot => slot.slot_key === s.slot_key ? {...slot, ...values} : slot));
        return <div className='schedule-entry' key={s.slot_key}>
          {part === 'period' && (editing ? 
          <div><div className="beauty-select">
              <div className={s.once_per === 'day' ? 'selected' : ''} onClick={() => update({once_per: 'day', weekday_mask: null, month_day: null})}>{t('period_day')}</div>
              <div className={s.once_per === 'week' ? 'selected' : ''} onClick={() => update({once_per: 'week', weekday_mask: 1, month_day: null})}>{t('period_week')}</div>
              <div className={s.once_per === 'month' ? 'selected' : ''} onClick={() => update({once_per: 'month', weekday_mask: null, month_day: 1})}>{t('period_month')}</div>
          </div>
            {s.once_per === 'week' && <div>{weekDays.map((day, i) => <label className='week_day_select' key={i}>
              <span>{day.small}</span>
              <input type='checkbox' checked={!!((s.weekday_mask ?? 0) & (1 << i))} onChange={e => update({weekday_mask: e.target.checked ? (s.weekday_mask ?? 0) | (1 << i) : (s.weekday_mask ?? 0) & ~(1 << i)})} />
            </label>)}</div>}
            {s.once_per === 'month' && <select className='input' value={s.month_day ?? 1} onChange={e => update({month_day: Number(e.target.value)})}>
              {Array.from({length: 31}, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
            </select>}
          </div> : <>
            {s.once_per === 'day' ? t('schedule_day') : s.once_per === 'week'
              ? t('schedule_week', {holder: '', days: weekDays.filter((_, i) => (s.weekday_mask ?? 0) & (1 << i)).map(day => day.small).join(' · ')})
              : t('schedule_month', {holder: '', day: s.month_day ?? ''})}
          </>)}
          {(part === 'time' || part === 'day_time') && (editing ?
            <div className="beauty-select">
              <div className={s.day_time === 'opening' ? "selected" : ""} onClick={() => update({day_time: 'opening'})}>{t('day_time_opening')}</div>
              <div className={s.day_time === 'midday' ? "selected" : ""} onClick={() => update({day_time: 'midday'})}>{t('day_time_midday')}</div>
              <div className={s.day_time === 'closing' ? "selected" : ""} onClick={() => update({day_time: 'closing'})}>{t('day_time_closing')}</div>
              <div className={s.day_time === 'ongoing' ? "selected" : ""} onClick={() => update({day_time: 'ongoing'})}>{t('day_time_ongoing')}</div>
            </div> : <div>{tr('day_time_' + s.day_time)}</div>)}
          {(part === 'time' || part === 'shift') && (editing ?
            <select className='input' value={s.shift_id ?? ''} onChange={e => update({shift_id: e.target.value ? Number(e.target.value) : null})}>
              <option value=''>{t('any_shift')}</option>
              {availableShifts.map(shift => <option key={shift.id} value={shift.id}>{shift.name}</option>)}
            </select> : s.shift_id !== null && <div>{shifts.find(shift => Number(shift.id) === s.shift_id)?.name}</div>)}
          {(part === 'time' || part === 'deadline') && (editing ?
            <label className='schedule-deadline'>
              {slotKey === undefined && t('check_before')}
              <select className='input' value={s.check_before ?? ''} onChange={e => update({check_before: e.target.value || null})}>
                <option value=''>-</option>
                {CHECK_BEFORE_HOURS.map(hour => <option key={hour} value={hour}>{hour}</option>)}
              </select>
            </label> : s.check_before && <div>{t('before_time', {time: s.check_before})}</div>)}
          {part === 'holder' && (editing ? <select className='input' value={s.holder_id ?? ''} onChange={e => update({holder_id: e.target.value || null})}>
            <option value=''>{t('any_employee')}</option>
            {leads.filter(lead => lead.department_id === departmentId).map(lead => <option key={lead.id} value={lead.id}>{lead.name}</option>)}
          </select> : (() => {
            const user_name = allUsers.find(lead => lead.id === s.holder_id)?.name;
            if (user_name)
              return (
              <div className="user">
                <UserCircle user_name={user_name} size={24} round></UserCircle>
                <span>{user_name}</span>
              </div>
            )})())}
        </div>;
      })}
    </div>;
  };

  const deleteReport = async (reportToDelete: Report | null) => {
    if (reportToDelete === null) return;
    if (await saveReport(reportToDelete)) {
      changeReports(reportToDelete);
      setShowConfirmDelete(false);
      toast.success(t("toast_deleted"));
    }
  }

  const saveReport = async (r: Report) => {
    try {
      const res = await fetch("/api/report", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(r),
      });
      if (res.status === 200) {
        setReports(prev =>
          prev.map(report =>
            report.id === r.id
              ? { ...r, edit: false }
              : report
          )
        )
        if (r.archived !== true) toast.success(t("toast_updated"));
        return true;
      }
      else{
        const data = await res.json();
        const key = 'errors.' + data.error;
        toast.error(t.has(key) ? tr(key) : t("toast_save_error"));
      }
    } catch {
      toast.error(t("toast_save_error"));
    }
    return false;
  }

  const addReport = async (new_report: Report) => {
    const res = await fetch("/api/report", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({...new_report, archived: false}),
    })
    if (res.status === 200) {
      toast.success(t("toast_added"));
      const json = await res.json();
      const id = json.id;
      setScrollToIdAfterReload(`report_${id}`);
      setReload(prev => prev + 1);
      setShowAddReport(false);
    }
    else {
      const data = await res.json();
      const key = 'errors.' + data.error;
      toast.error(t.has(key) ? tr(key) : t("toast_add_error"));
    }
  }
  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true)
      const dateString = format(new Date(), "yyyy-MM-dd");
      try {
        const [departments_res, reports_res, res, leads_raw, shifts_raw] = await Promise.all([
          fetch("/api/departments"),
          fetch(`/api/reports`),
          fetch(`/api/brief_history?date_from=${dateString}&date_to=${dateString}&sync=false`),
          fetchCachedJson<User[]>(`/api/users`),
          fetchCachedJson<Shift[]>('/api/shifts').catch(() => []),
        ]);
        if (!active) return;
        if (!departments_res.ok){
            console.error("Failed to load departments");
            setLoading(false)
            return;
        }
        if (!reports_res.ok || !res.ok) {
          console.error("Failed to load brief history");
          setLoading(false)
          return;
        }
        const [departments_raw, reports_raw, data] = await Promise.all([
          departments_res.json(),
          reports_res.json(),
          res.json(),
        ]);
        if (!active) return;

        const departments_data = departments_raw
        .filter((department: Department) => department.is_main)
        .sort((a: Department, b: Department) => {
          if (a.name === user?.department) return -1;
          if (b.name === user?.department) return 1;

          return a.name.localeCompare(b.name);
        });
        setDeparments(departments_data)

        const reports_data = reports_raw.filter((r: Report) => !r.archived)
        setReports(reports_data)

      reports_data.forEach((report: Report) => {
        if (report.assigned_to.department.assigned === true || report.assigned_to.all.assigned === true) {
          departments_data.forEach((department: Department) => {
            if (report.assigned_to.department.list.indexOf(department.id) !== -1 || report.assigned_to.all.assigned === true){
              if (Object.keys(reportsObject).indexOf(department.name) === -1){
                reportsObject[department.name] = [ report ];
              }
              else{
                reportsObject[department.name].push(report);
              }
            }
          })
        }
      })
        reportsObject['Shared Reports'] = [ ...reports_data ]
        setBriefs(data);
        setAllUsers(leads_raw);
        if (shifts_raw.length) setShifts(shifts_raw);
        setLeads(leads_raw.filter((a: User) => a.archived !== true));
      } catch (error) {
        console.error(error);
      } finally {
        if (active) setLoading(false);
      }
      if (scrollToIdAfterReload) {
        setTimeout(() => {
          scrollToElement(scrollToIdAfterReload);
          setScrollToIdAfterReload(null);
        }, 1000)
      }
    }
    load();
    return () => { active = false; };
  }, [reload]);

  const assignReport = (report: Report | null) => {
    if (!report) return;
    if (report.id === reportToAdd.id){
      setReportToAdd(report);
    }
    else{
      setReports(prev =>
        prev.map(r =>
          r.id === report.id
            ? report
            : r
        )
      );
      saveReport(report)
    }
    setShowAssigned(false);
  }
  
  const shouldShowReportToday = (report: Report) => {
    const date = new Date()
    switch (report.once_per) {
      case "day":
        return true;

      case "week":
        return date.getDay() + 1 === Number(report.start_at_day);

      case "month":
        return date.getDate() === Number(report.start_at_day);

      default:
        return false;
    }
  };

  const reports_map = new Map<string, number>();

  briefs.forEach((brief: SavedBrief) => {
    brief.reports?.forEach(report => {
      if (report.checked) {
        reports_map.set(report.name, (reports_map.get(report.name) ?? 0) + 1);
      }
    });
  });

  const activeReports = reports
  .filter(shouldShowReportToday)
  .filter((report) => report.archived !== true);

const getAssignedLeadIds = (report: Report): string[] => {
  const assigned = report.assigned_to;

  if (!assigned) return [];

  // Report assigned to ALL leads
  if (assigned.all?.assigned === true) { return leads.map((lead) => String(lead.id)); }
  const assignedLeadIds = new Set<string>();

  // Directly assigned leads
  if (assigned.person?.assigned) { assigned.person.list.forEach((leadId) => { assignedLeadIds.add(String(leadId)); }) }
  if (assigned.department?.assigned) {
    leads.forEach((lead) => {
      if (assigned.department.list.includes(String(lead.department))) {
        assignedLeadIds.add(String(lead.id));
      }
    });
  }

  return Array.from(assignedLeadIds);
};

const getAssignedDepartmentIds = (report: Report): string[] => {
  const assigned = report.assigned_to;

  if (!assigned) {
    return [];
  }

  // Report assigned to all departments
  if (assigned.all?.assigned === true) {
    return departments.map((department) => String(department.id));
  }

  // Report assigned to specific departments
  if (assigned.department?.assigned === true) {
    return assigned.department.list.map(String);
  }

  return [];
};

const total_reports = activeReports.reduce((total, report) => {
  const assignedDepartmentIds = getAssignedDepartmentIds(report);

  return total + assignedDepartmentIds.length;
}, 0);
  const isAllAssigned = (report: Report | null) => {
  if (!report) return false;

  const personList = report.assigned_to.person.list.map(String);
  const departmentList = report.assigned_to.department.list.map(String);

  const allLeadsSelected =
    leads.length > 0 &&
    leads.every((lead) =>
      personList.includes(String(lead.id))
    );

  const allDepartmentsSelected =
    departments.length > 0 &&
    departments.every((department) =>
      departmentList.includes(String(department.id))
    );

  try{
    if (showAssignedReport?.assigned_to.all.assigned === true) return true;
  }
  catch{}

  return allLeadsSelected && allDepartmentsSelected;
};
  const [reportSearch, setReportSearch] = useState('');
  const deferredSearch = useDeferredValue(reportSearch);
  const modalDepartmentId = String(reportToAdd.assigned_to.department.list[0] ?? reportDepartmentId ?? '');
  const reportToAddRef = useRef(reportToAdd);
  reportToAddRef.current = reportToAdd;

  const toggleAll = (checked: boolean) => {
    setShowAssignedReport((prev: Report | null) => {
      if (!prev) return null;
      return {
        ...prev,
        assigned_to: {
          all: { assigned: checked, list: [], },
          person: { assigned: checked, list: checked ? leads.map((lead: User) => String(lead.id)) : [], },
          department: { assigned: checked, list: checked ? departments.map((department: Department) => String(department.id)) : [], },
        },
      };
    });
  };
const toggleLead = ( leadId: string, checked: boolean ) => {
  setShowAssignedReport((prev) => {
    if (!prev) return null;

    const currentList = prev.assigned_to.person.list;

    const newList = checked
      ? [...currentList, leadId]
      : currentList.filter((id) => id !== leadId);

    return {
      ...prev,
      assigned_to: {
        ...prev.assigned_to,

        all: {
          ...prev.assigned_to.all,
          assigned: false,
        },

        person: {
          ...prev.assigned_to.person,
          assigned: newList.length > 0,
          list: newList,
        },
      },
    };
  });
};
const reportMatchesSearch = (report: Report) => {
  if (filters.source && filters.source !== report.source) return false;
  if (filters.holder.id && !report.schedules?.some((s) => s.holder_id === filters.holder.id)) return false;
  if (filters.result_type && filters.result_type !== report.metric) return false;
  if (filters.schedule && filters.schedule !== report.once_per) return false;
  return report.name.toLowerCase().includes(deferredSearch.toLowerCase()) ||
    report.source.toLowerCase().includes(deferredSearch.toLowerCase());
};

const toggleDepartment = (
  departmentId: string,
  checked: boolean
) => {
  setShowAssignedReport((prev) => {
    if (!prev) return null;

    const currentList = prev.assigned_to.department.list;

    const newList = checked
      ? [...currentList, departmentId]
      : currentList.filter((id) => id !== departmentId);

    return {
      ...prev,
      assigned_to: {
        ...prev.assigned_to,
        // important: when changing department, "all" is turning off
        all: { ...prev.assigned_to.all, assigned: false, },
        department: { ...prev.assigned_to.department, assigned: newList.length > 0, list: newList, },
      },
    };
  });
};
const addShift = async () => {
  setLoading(true);
    const shift_res = await fetch('/api/shift', {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name: `${formatTime12Hour(shiftFrom)} - ${formatTime12Hour(shiftTo)}`,
      department_id: modalDepartmentId || undefined,
    })
  })
  if (!shift_res.ok) {
    console.log("Error while sending shift data.");
    setLoading(false)
    return;
  }
  const shiftData = await shift_res.json().catch(() => null);
  invalidateClientCache('/api/shifts');
  if (shiftData?.shift) {
    setShifts(prev => sortShifts([...prev, shiftData.shift]));
  }
  setShowAddShift(false);
  setReload(prev => prev + 1);
  
  toast.success(t('shiftAdded', { name: `${formatTime12Hour(shiftFrom)} - ${formatTime12Hour(shiftTo)}` }))
  
  setLoading(false);
}

  const departmentsTable = useMemo(() => departments.map((dep: Department) => {
    const reports_filtered = reports.filter((r: Report) => {
      return reportMatchesSearch(r) &&
        ( (r.assigned_to.department.assigned === true &&
            r.assigned_to.department.list.indexOf(dep.id) !== -1) ||
          r.assigned_to.all.assigned === true )
    })
    const reports_without_holder = reports_filtered.filter((r) => r.schedules?.some((s) => !s.holder_id))
    return (
      <div key={`reports_department_${dep.id}`}>
        {reports.filter((r: Report) => !r.archived && (r.assigned_to.department.assigned === true && r.assigned_to.department.list.indexOf(dep.id) !== -1 || r.assigned_to.all.assigned === true)).length > 0 && (<div className="table-wrapper">
          <div className="table-reports">
            <label className="table_reports_header">
              <input type="checkbox" />
              <h2>{dep.name}</h2>
              {user?.department === dep.name && (<span>{t("your_department")}</span>)}
              <p>{reports_filtered.length} reports · {reports_without_holder.length} shared</p>
              {reports.filter((r: Report) => !r.archived && (r.assigned_to.department.assigned === true && r.assigned_to.department.list.indexOf(dep.id) !== -1 || r.assigned_to.all.assigned === true)).filter((report: Report) => {
                return report.name
                  .toLowerCase()
                  .includes(reportSearch.toLowerCase()) || report.source
                  .toLowerCase()
                  .includes(reportSearch.toLowerCase());
              }).length === 0 ? (
            <div className="flex j-s-b">
              <span>{t("no_reports")}</span>
              <div className="button-d-bl add-report" onClick={() => {
                if (!user?.permissions.edit_reports){
                  toast.error(t("no_permission"))
                  return;
                }
                setReportToAdd({...reportToAddRef.current, id: 0, name: '', source: getReportsTypes()[0], metric: 'No Metric', metric_range_from: 0, metric_range_to: 100, department_id: undefined, schedules: [newSchedule()], assigned_to: {all: {assigned: false, list: [],}, person: {assigned: false, list: [], }, department: { assigned: true, list: [dep.id], }, } })
                setReportDepartmentId(dep.id);
                setShowAssignedReport({...reportToAddRef.current, assigned_to: {all: {assigned: false, list: [],}, person: {assigned: false, list: [], }, department: { assigned: true, list: [dep.id], }, } });
                setShowAddReport(true);
              }}>{t("add_report")}</div>
              </div>
          ) : (
            <div className="button-w add-report" onClick={(e) => {
              e.preventDefault();
              if (!user?.permissions.edit_reports){
                toast.error(t("no_permission"))
                return;
              }
              setReportToAdd({...reportToAddRef.current, id: 0, name: '', source: getReportsTypes()[0], metric: 'No Metric', metric_range_from: 0, metric_range_to: 100, department_id: undefined, schedules: [newSchedule()], assigned_to: {all: {assigned: false, list: [],}, person: {assigned: false, list: [], }, department: { assigned: true, list: [dep.id], }, } })
              setReportDepartmentId(dep.id);
              setShowAssignedReport({...reportToAddRef.current, assigned_to: {all: {assigned: false, list: [],}, person: {assigned: false, list: [], }, department: { assigned: true, list: [dep.id], }, } });
              setShowAddReport(true);
            }}>+ {t("add_report")}</div>
          )}
            </label>
            <div>
              <div>{t("col_report")}</div>
              <div>{t("col_source")}</div>
              <div>RESULT</div>
              <div>REPEATS</div>
              <div style={{textAlign: 'left'}}>WHEN</div>
              <div>{t("col_default_holder")}</div>
              <div></div>
            </div>
            {reports_filtered.map((r: Report) => {
                return (
                  <div className="report" key={`report_${r.id}`} id={`report_${r.id}`} style={{gridTemplateRows: `repeat(${r.schedules?.length ?? 1}, auto)`}} >
                    <div>
                      <div className="mobile">{t("col_report")}</div>
                      <div className="show">{r.name}</div>
                    </div>
                    <div>
                      <div className="mobile">{t("col_source")}</div>
                      <div className="show">{r.source}</div>
                    </div>
                    {r.metric ? (
                      <div>
                        <div className="mobile">{t("col_metric")}</div>
                        <div className="show">
                          {r.metric ? (metricLabels[r.metric] ?? r.metric) : ''}
                          {r.metric === 'Metric' && ` ${t("metric_range", { from: r.metric_range_from ?? '', to: r.metric_range_to ?? '' })}`}
                        </div>
                      </div>
                    ) : (<div></div>)}
                    <div className="schedule-column">
                      <div className="mobile">{t("col_period")}</div>
                      <div>
                        {renderScheduleFields(r, 'period', dep.id, false)}
                      </div>
                    </div>
                    <div className="schedule-column">
                      <div className="mobile">{t("col_day_time")}</div>
                      <div>
                        {renderScheduleFields(r, 'time', dep.id, false)}
                      </div>
                    </div>
                    <div className="schedule-column">
                      <div className="mobile">{t("col_default_holder")}</div>
                      <div>
                        {renderScheduleFields(r, 'holder', dep.id, false)}
                      </div>
                    </div>
                    <div>
                      <span className='button-w edit-b' style={{margin: 'auto 0'}} onClick={() => {
                        if (!user?.permissions.edit_reports){
                          toast.error(t("no_permission"))
                          return;
                        }
                        setReportToAdd({...r});
                        setReportDepartmentId(dep.id);
                        setShowAddReport(true);
                      }}>{t("edit")}</span>
                      
                      <div className="button-w delete" onClick={() => {
                        if (!user?.permissions.edit_reports){
                          toast.error(t("no_permission"))
                          return;
                        }
                        setReportToDelete({...r, archived: true});
                        setShowConfirmDelete(true)
                      }}></div>
                    </div>
                  </div>)
              }
            )}
          </div>
        </div>)}
        
      </div>)
  }), [reports, departments, filters, deferredSearch, user, shifts, allUsers, leads, t]);
return (
    <div className="reports">
      {showAddShift && (
        <div className="confirm add-shift">
          <div>
            <h1>{t('addTitle')}</h1>

            <div>
              <div>
                <span>{t('from')}</span>
                <input
                  type="time"
                  className="input"
                  value={shiftFrom}
                  onChange={(e) => setShiftFrom(e.target.value)}
                  required
                />
              </div>

              <div>
                <span>{t('to')}</span>
                <input
                  type="time"
                  className="input"
                  value={shiftTo}
                  onChange={(e) => setShiftTo(e.target.value)}
                  required
                />
              </div>
            </div>
            <div>
              <div
                className="button-w-bl"
                onClick={() => setShowAddShift(false)}
              >
                {t('cancel')}
              </div>

              <div
                className="button-d-bl"
                onClick={() => {
                  addShift();
                }}
              >
                {t('confirm')}
              </div>
            </div>
          </div>
        </div>
      )}
      {showConfirmDelete && (
        <div className='confirm delete'>
          <div>
            <h1>Delete "{reportToDelete?.name}"?</h1>
            {(() => {
              const dep_name = departments.find((dep) => dep.id === reportToAdd.assigned_to.department.list[0])?.name
              if (dep_name) return (<p>{`Changes show on the ${dep_name} board immediately`}</p>)
            })()}
            <div>
              <div className='button-w' onClick={() => {setShowConfirmDelete(false)}}>{t("cancel")}</div>
              <div className='button-r-sm' onClick={() => {deleteReport(reportToDelete)}}>{t("delete_report")}</div>
            </div>
          </div>
        </div>
      )}
      {showAddReport && (
        <div className='confirm add-report'>
          <div>
            <h1>{t(reportToAdd.id === 0 ? 'add_title' : 'edit_title')}</h1>
            {(() => {
              const dep_name = departments.find((dep) => dep.id === reportToAdd.assigned_to.department.list[0])?.name
              return (<p>{dep_name ? `${dep_name} · changes show on the board immediately` : "Changes show on the board immediately"}</p>)
            })()}
            <div>
              <label className="setting">
                <div>Report name</div>
                <div>
                  <input type="text" id="new_report_name" placeholder={t("placeholder_report_name")} value={reportToAdd.name} onChange={e => setReportToAdd({...reportToAdd, name: e.target.value})}/>
                </div>
              </label>
              <div className="settings-block">
                <label className="setting">
                  <div>Department</div>
                  <div>
                    <select id="new_report_source" className="input" value={reportToAdd.assigned_to.department.list[0]} onChange={e => {
                      const nextDepId = e.target.value;
                      const validIds = new Set(getShiftsForDepartment(nextDepId).map(sh => Number(sh.id)));
                      setReportToAdd({
                        ...reportToAdd,
                        assigned_to: {
                          all: { assigned: true, list: [], },
                          person: { assigned: true, list: [], },
                          department: { assigned: true, list: [nextDepId], },
                        },
                        schedules: (reportToAdd.schedules ?? []).map(slot => ({
                          ...slot,
                          shift_id: slot.shift_id && validIds.has(slot.shift_id) ? slot.shift_id : null,
                        })),
                      });
                    }}>
                        {departments.map((deparment) => (
                          <option key={`report_department_${deparment.id}`} value={deparment.id}>{deparment.name}</option>
                        ))}
                      </select>
                  </div>
                </label>
                <label className="setting">
                  <div>{t("field_source")}</div>
                  <div>
                    <select id="new_report_source" className="input" value={reportToAdd.source} onChange={e => setReportToAdd({...reportToAdd, source: e.target.value})}>
                        {getReportsTypes().map((report_type: string) => (
                          <option key={`report_type_option_${report_type}`} value={report_type}>{report_type}</option>
                        ))}
                      </select>
                  </div>
                </label>
              </div>
              <label className="setting">
                <div>{t('field_metric')}</div>
                <div className='report-metric-fields'>
                  <div className="beauty-select">
                    <div onClick={() => {setReportToAdd({...reportToAdd, metric: 'No Metric'})}} className={reportToAdd.metric === "No Metric" ? "selected" : ""}>{t("metric_none")}</div>
                    <div onClick={() => {setReportToAdd({...reportToAdd, metric: 'Count'})}} className={reportToAdd.metric === "Count" ? "selected" : ""}>{t("metric_count")}</div>
                    <div onClick={() => {setReportToAdd({...reportToAdd, metric: 'Metric'})}} className={reportToAdd.metric === "Metric" ? "selected" : ""}>{t("metric_metric")}</div>
                    <div onClick={() => {setReportToAdd({...reportToAdd, metric: 'Yes/No'})}} className={reportToAdd.metric === "Yes/No" ? "selected" : ""}>{t("metric_yes_no")}</div>
                    <div onClick={() => {setReportToAdd({...reportToAdd, metric: 'Free-text'})}} className={reportToAdd.metric === "Free-text" ? "selected" : ""}>{t("metric_free_text")}</div>
                    <div onClick={() => {setReportToAdd({...reportToAdd, metric: 'Image'})}} className={reportToAdd.metric === "Image" ? "selected" : ""}>{t("metric_image")}</div>
                  </div>
                  {reportToAdd.metric === 'Metric' && <div className='settings-block'>
                    <label className="setting">
                      <span>{t("from")}</span>
                      <input className='input' type='number' value={reportToAdd.metric_range_from ?? 0} onChange={e => setReportToAdd({...reportToAdd, metric_range_from: Number(e.target.value)})}/>
                    </label>
                    <label className="setting">
                      <span>{t("to")}</span>
                      <input className='input' type='number' value={reportToAdd.metric_range_to ?? 100} onChange={e => setReportToAdd({...reportToAdd, metric_range_to: Number(e.target.value)})}/>
                    </label>
                  </div>}
                </div>
              </label>
              <section className='schedule-add'>
                {reportToAdd.schedules?.map((slot) => <section className='schedule-slot' key={slot.slot_key}>
                  <div className='schedule-slot-fields'>
                    <label className="setting">
                      <div>Repeats</div>
                      {renderScheduleFields(reportToAdd, 'period', modalDepartmentId, true, slot.slot_key)}
                    </label>
                    <label className="setting">
                      <div>{t('field_day_time')}</div>
                      {renderScheduleFields(reportToAdd, 'day_time', modalDepartmentId, true, slot.slot_key)}
                    </label>
                    <label className="setting">
                      <div>{t('field_employee')}</div>
                      {renderScheduleFields(reportToAdd, 'holder', modalDepartmentId, true, slot.slot_key)}
                    </label>
                    {(() => {
                      const dep_name = departments.find((dep) => dep.id === reportToAdd.assigned_to.department.list[0])?.name
                      if (dep_name) return (<p style={{marginBottom: 10}}>Leave empty to make it shared — anyone on the {dep_name} board can take it.</p>)
                    })()}
                    <div className="settings-block">
                      <label className="setting">
                        <span className="flex justify-content-between">
                          <div>{t('field_shift')}</div>
                          <div className="button-w my-auto" style={{fontSize: 9, padding: "1px 5px", borderRadius: 5}} onClick={() => {setShowAddShift(true)}}>{t('add_shift')}</div>
                        </span>
                        {renderScheduleFields(reportToAdd, 'shift', modalDepartmentId, true, slot.slot_key)}
                      </label>
                      <label className="setting">
                        <div>{t('check_before')}</div>
                        {renderScheduleFields(reportToAdd, 'deadline', modalDepartmentId, true, slot.slot_key)}
                      </label>
                    </div>

                      {(reportToAdd.schedules?.length ?? 0) > 1 && (
                    <label className='schedule-slot-action setting'>
                        <button type='button' className='button-w-bl schedule-slot-remove' onClick={() => setReportToAdd({...reportToAdd, schedules: reportToAdd.schedules?.filter(s => s.slot_key !== slot.slot_key).map((s, index) => ({...s, position: index + 1}))})}>{t('remove_slot')}</button>
                    </label>
                      )}
                  </div>
                </section>)}
                <button type='button' className='button-w' onClick={() => setReportToAdd({...reportToAdd, schedules: [...(reportToAdd.schedules ?? []), {...newSchedule(), position: (reportToAdd.schedules?.length ?? 0) + 1}]})}>{t('add_slot')}</button>
              </section>
            </div>
            <div>
              <div className='button-w' onClick={() => {setShowAddReport(false)}}>{t("cancel")}</div>
              <div className='button-d-bl-sm' onClick={async () => {
                if (reportToAdd.id === 0) await addReport(reportToAdd);
                else if (await saveReport(reportToAdd)) setShowAddReport(false);
              }}>Save changes</div>
            </div>
          </div>
        </div>
      )}
      {showAssigned && (
        <div className='confirm assign'>
          <div>
            <h1>{t("assign_title", { name: showAssignedReport?.name ?? '' })}</h1>
            <div className="select all">
              <div>
                <label>
                    <input checked={isAllAssigned(showAssignedReport)} onChange={(e) => { toggleAll(e.currentTarget.checked);}} type="checkbox" />
                    <div>{t("all_leads")}</div>
                  </label>
              </div>
            </div>
            <div className="select">
              <div className="select-leads">
                <h6>{t("leads")}</h6>
                {leads.map((lead: User) => 
                  <label key={`select_lead_${lead.id}`}>
                   <input
                      type="checkbox"
                      checked={
                        showAssignedReport?.assigned_to?.all?.assigned ||
                        showAssignedReport?.assigned_to?.person.list.includes(
                          String(lead.id)
                        ) ||
                        false
                      }
                      onChange={(e) =>
                        toggleLead(
                          String(lead.id),
                          e.currentTarget.checked
                        )
                      }
                    />
                    <div>{lead.name}</div>
                  </label>
                )}
              </div>
              <div className="select-deparments">
                <h6>{t("departments")}</h6>
                {departments.map((department: Department) => 
                  <label key={`select_department_${department.id}`}>
                    <input
                      type="checkbox"
                      checked={
                        showAssignedReport?.assigned_to?.all?.assigned ||
                        showAssignedReport?.assigned_to?.department.list.includes(String(department.id)) ||
                        false
                      }
                      onChange={(e) =>
                        toggleDepartment(
                          String(department.id),
                          e.currentTarget.checked
                        )
                      }
                    />
                    <div>{department.name}</div>
                  </label>
                )}
              </div>
            </div>
            <div>
              <div className='button-w-bl' onClick={() => {setShowAssigned(false)}}>{t("cancel")}</div>
              <div className='button-d-bl' onClick={() => {assignReport(showAssignedReport)}}>{t("assign_report")}</div>
            </div>
          </div>
        </div>
      )}

      {loading ? (<div className="route-loading" style={{ padding: 0 }}><Loader block small /><Loader block /><Loader block /></div>) : showSetupView ? (
        <StarterReportsWizard
          departments={departments}
          shifts={shifts}
          isCompanyEmpty={isCompanyEmpty}
          canManageDepartments={canManageDepartments}
          onCancel={() => {
            setSetupOpen(false);
            setSetupDismissed(true);
          }}
          onCompleted={() => {
            setSetupOpen(false);
            setSetupDismissed(true);
            setReload((prev) => prev + 1);
          }}
        />
      ) : (<div>
          <div className="report-header">
            <div>
              <div>
                <h1>Reports</h1>
                {user?.role && (<span>{capitalize(user?.role)}</span>)}
              </div>
              <p>Choose which reports appear on each department’s Daily Brief</p>
            </div>
            <input
              className="search"
              type="text"
              placeholder={t("search_placeholder")}
              value={reportSearch}
              onChange={(e) => setReportSearch(e.target.value)}
            />
            {canEditReports && (
              <button
                type="button"
                className={wizardStyles.openWizardBtn}
                onClick={() => setSetupOpen(true)}
              >
                <SparklesIcon />
                {t("setup.open_button")}
              </button>
            )}
            <div className="button-d-bl-sm add-report" onClick={() => {
              if (!user?.permissions.edit_reports){
                toast.error(t("no_permission"))
                return;
              }
              setReportToAdd({...reportToAddRef.current, id: 0, name: '', source: getReportsTypes()[0], metric: 'No Metric', metric_range_from: 0, metric_range_to: 100, department_id: undefined, schedules: [newSchedule()], assigned_to: {all: {assigned: false, list: [],}, person: {assigned: false, list: [], }, department: { assigned: true, list: departments[0]?.id ? [departments[0].id] : [], }, } })
              setReportDepartmentId('');
              setShowAssignedReport({...reportToAddRef.current, assigned_to: {all: {assigned: false, list: [],}, person: {assigned: false, list: [], }, department: { assigned: true, list: [], }, } });
              setShowAddReport(true);
            }}>+ {t("add_report")}</div>
          </div>
          <div className="report-filter">
            <p>{departments.length} departments · {reports.length} reports</p>
            <select value={filters.source} onChange={(e) => setFilters(prev => ({...prev, source: e.target.value}))}>
              <option value="">Any source</option>
              {sources.map((source) => (
                <option value={source} key={source}>{source}</option>
              ))}
            </select>
            <select value={filters.result_type} onChange={(e) => setFilters(prev => ({...prev, result_type: e.target.value}))}>
              <option value="">Any result type</option>
              <option value="no_metric">No metric</option>
              <option value="count">Count</option>
              <option value="metric">Metric</option>
              <option value="yes_no">Yes/No</option>
              <option value="freetext">Free-text</option>
              <option value="image">Image</option>
            </select>
            <select value={filters.schedule} onChange={(e) => setFilters(prev => ({...prev, schedule: e.target.value}))}>
              <option value="">Any schedule</option>
              <option value="day">Day</option>
              <option value="week">Week</option>
              <option value="month">Month</option>
            </select>
            <select value={filters.holder?.id} onChange={(e) => setFilters(prev => ({...prev, holder: (holders.find((holder) => holder.id === e.target.value) ?? {id: "", name: ""}) }))}>
              <option value="">Any holder</option>
              {holders.map((holder) => (
                <option value={holder.id} key={`f_${holder?.id}`}>{holder.name}</option>
              ))}
            </select>
            <div className="button-w b" onClick={() => setFilters(default_filters)}>Expand all</div>
          </div>
          {departments.length === 0 ? (
            <div className={wizardStyles.emptyDepartment}>
              {t("setup.empty_company_readonly")}
              {canEditReports && (
                <button
                  type="button"
                  className={wizardStyles.openWizardBtn}
                  onClick={() => setSetupOpen(true)}
                >
                  <SparklesIcon />
                  {t("setup.open_button")}
                </button>
              )}
            </div>
          ) : (
            departmentsTable
          )}
        </div>)
      }
    </div>
  );
}