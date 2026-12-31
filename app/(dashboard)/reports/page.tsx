'use client';
/** OLD VERSION */
import { interfaceFetch as fetch } from "@/lib/interfaceRequests";

import { Department, Report, Shift, User } from "@/lib/types";
import getReportsTypes, { getWeekDays } from "@/lib/config";
import scrollToElement from "@/lib/html_document";
import Loader from "@/app/src/components/Loader";
import { useUser } from "@/app/src/components/UserProvider";
import { fetchCachedJson, invalidateClientCache } from "@/lib/clientCache";
import { sortShifts } from "../settings/page";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import formatTime12Hour from "@/lib/time";
import capitalize from "@/lib/text";
import { format } from "date-fns";
import { toast } from "sonner";
import './page.css'
import UserCircle from "@/app/src/components/UserCircle";
import VideoGuide from "@/app/src/components/VideoGuide";
import StarterReportsWizard, { SparklesIcon } from "./StarterReportsWizard";
import wizardStyles from "./StarterReportsWizard.module.css";
import { Button, Field, Input, Modal } from "@/app/src/ui";
import modalStyles from "./ReportModal.module.css";
import ReportModal, { newSchedule } from "./ReportModal";
import { useTextTranslations } from "@/app/src/hooks/useTextTranslations";

function createReport(departmentId?: string): Report {
  return {
    id: 0, name: "", description: "", text: "", checked: false, saved_brief_id: 0,
    source: getReportsTypes()[0], metric: "No Metric", metric_range_from: 0, metric_range_to: 100,
    archived: false, once_per: "day", timestamp: new Date().toString(), edit: true,
    start_at_day: "1", day_time: "ongoing", schedules: [newSchedule()],
    assigned_to: {
      all: { assigned: false, list: [] },
      person: { assigned: false, list: [] },
      department: { assigned: true, list: departmentId ? [departmentId] : [] },
    },
  };
}

export default function Reports() {
  const t = useTranslations('Reports');

  const [loading, setLoading] = useState(true)
  const [welcome, setWelcome] = useState<string>();
  const [reports, setReports] = useState<Report[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const user = useUser();
  const [leads, setLeads] = useState<User[]>([])
  const [allUsers, setAllUsers] = useState<User[]>([])
  const [expandedIds, setExpandedIds] = useState<string[]>([]);
  const [departments, setDeparments] = useState<Department[]>([]);
  const [showConfirmDelete, setShowConfirmDelete] = useState(false);
  const [showAssigned, setShowAssigned] = useState(false);
  const [showAssignedReport, setShowAssignedReport] = useState<Report | null>(null);
  const [showAddReport, setShowAddReport] = useState(false);
  const [reportDepartmentId, setReportDepartmentId] = useState<string>();
  const [reportToDelete, setReportToDelete] = useState<Report | null>(null);
  const [shiftSlot, setShiftSlot] = useState<string | null>(null);
  const [addingShift, setAddingShift] = useState(false);
  const [shiftFrom, setShiftFrom] = useState('08:00');
  const [shiftTo, setShiftTo] = useState('16:00');
  const [setupOpen, setSetupOpen] = useState(false);
  const [setupDismissed, setSetupDismissed] = useState(false);

  type Holder = { id: string; name: string };

  const ANY_HOLDER: Holder = { id: "", name: t("any_employee") };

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
    full: t.has(`weekday_full_${d.full}`) ? t(`weekday_full_${d.full}`) : d.full,
    small: t.has(`weekday_small_${d.small}`) ? t(`weekday_small_${d.small}`) : d.small,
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
  
  const [reportToAdd, setReportToAdd] = useState<Report>(() => createReport());

  function openNewReport(departmentId?: string) {
    const report = createReport(departmentId);
    setReportToAdd(report);
    setReportDepartmentId(departmentId);
    setShowAssignedReport(report);
    setShowAddReport(true);
  }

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

  const renderScheduleFields = (report: Report, part: "period" | "time" | "holder") => (
    <div className="show schedule-stack">
      {report.schedules?.map(s => {
        const holder = part === "holder" && allUsers.find(lead => lead.id === s.holder_id);
        return (
          <div className="schedule-entry" key={s.slot_key}>
            {part === "period" && (s.once_per === "day" ? t("schedule_day") : s.once_per === "week"
              ? t("schedule_week", { holder: "", days: weekDays.filter((_, i) => (s.weekday_mask ?? 0) & (1 << i)).map(day => day.small).join(" · ") })
              : t("schedule_month", { holder: "", day: s.month_day ?? "" }))}
            {part === "time" && <>
              <div>{t("day_time_" + s.day_time)}</div>
              {s.shift_id !== null && <div>{shifts.find(shift => Number(shift.id) === s.shift_id)?.name}</div>}
              {s.check_before && <div>{t("before_time", { time: s.check_before })}</div>}
            </>}
            {holder && holder.name && (
              <div className="user">
                <UserCircle user_name={holder.name} size={24} round />
                <span>{holder.name}</span>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );

  const deleteReport = async (reportToDelete: Report | null) => {
    if (reportToDelete === null) return;
    if (await saveReport(reportToDelete)) {
      changeReports(reportToDelete);
      setShowConfirmDelete(false);
      setShowAddReport(false);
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
        toast.error(t.has(key) ? t(key) : t("toast_save_error"));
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
      const departmentId = new_report.assigned_to.department.list[0];
      if (departmentId) {
        setExpandedIds(ids => ids.includes(departmentId) ? ids : [...ids, departmentId]);
      }
      setScrollToIdAfterReload(`report_${id}`);
      setReload(prev => prev + 1);
      setShowAddReport(false);
    }
    else {
      const data = await res.json();
      const key = 'errors.' + data.error;
      toast.error(t.has(key) ? t(key) : t("toast_add_error"));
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
        const [departments_raw, reports_raw] = await Promise.all([
          departments_res.json(),
          reports_res.json(),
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
        setWelcome(!reports_raw.length && user.id === user.main_admin_id ? user.company_id : undefined)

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
  const translatableTexts = useMemo(() => {
    const items: string[] = [];
    for (const dep of departments) {
      if (dep.name) items.push(dep.name);
    }
    for (const r of reports) {
      if (r.name) items.push(r.name);
      if (r.description) items.push(r.description);
    }
    return items;
  }, [departments, reports]);
  const tr = useTextTranslations(translatableTexts);
  const modalDepartmentId = String(reportToAdd.assigned_to.department.list[0] ?? reportDepartmentId ?? '');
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
  if (filters.result_type && filters.result_type !== (report.metric ?? "No Metric")) return false;
  if (filters.schedule && !(report.schedules?.length
    ? report.schedules.some(slot => slot.once_per === filters.schedule)
    : report.once_per === filters.schedule)) return false;
  const query = deferredSearch.toLowerCase();
  return report.name.toLowerCase().includes(query) ||
    tr(report.name).toLowerCase().includes(query) ||
    report.source.toLowerCase().includes(query);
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

  async function addShift() {
    if (!shiftSlot || !canEditReports || addingShift || !shiftFrom || !shiftTo) return;
    const name = `${formatTime12Hour(shiftFrom)} - ${formatTime12Hour(shiftTo)}`;
    setAddingShift(true);
    try {
      const response = await fetch("/api/shift", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, department_id: modalDepartmentId || undefined }),
      });
      if (!response.ok) {
        toast.error(t(response.status === 403 ? "no_permission" : "shift_error"));
        return;
      }
      const { shift }: { shift: Shift } = await response.json();
      invalidateClientCache("/api/shifts");
      setShifts(prev => [...prev, shift]);
      setReportToAdd(prev => ({
        ...prev,
        schedules: prev.schedules?.map(slot => slot.slot_key === shiftSlot
          ? { ...slot, shift_id: Number(shift.id) }
          : slot),
      }));
      setShiftSlot(null);
      toast.success(t("shiftAdded", { name }));
    } catch {
      toast.error(t("shift_error"));
    } finally {
      setAddingShift(false);
    }
  }

  const allExpanded = departments.length > 0 && departments.every(dep => expandedIds.includes(dep.id));

  const departmentsTable = useMemo(() => departments.map((dep: Department) => {
    const expanded = expandedIds.includes(dep.id);
    const assigned = reports.filter(r => r.assigned_to.all.assigned ||
      (r.assigned_to.department.assigned && r.assigned_to.department.list.includes(dep.id)));
    const reports_filtered = assigned.filter(reportMatchesSearch);
    const reports_without_holder = reports_filtered.filter((r) => r.schedules?.some((s) => !s.holder_id))
    return (
      <div key={`reports_department_${dep.id}`}>
        <div className="table-wrapper">
          <div className="table-reports">
            <label className="table_reports_header">
              <input
                type="checkbox"
                checked={expanded}
                onChange={() => setExpandedIds(ids => ids.includes(dep.id)
                  ? ids.filter(id => id !== dep.id)
                  : [...ids, dep.id])}
              />
              <h2>{tr(dep.name)}</h2>
              {user?.department === dep.name && (<span>{t("your_department")}</span>)}
              <p>{assigned.length ? t("department_count", {count: reports_filtered.length, shared: reports_without_holder.length}) : t("no_reports")}</p>
              {canEditReports && <button type="button" className="button-w add-report" onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              openNewReport(dep.id);
            }}>+ {t("add_report")}</button>}
            </label>
            {expanded && reports_filtered.length > 0 && <div>
              <div>{t("col_report")}</div>
              <div>{t("col_source")}</div>
              <div>{t("col_result")}</div>
              <div>{t("repeats").toUpperCase()}</div>
              <div style={{textAlign: 'left'}}>{t("col_when")}</div>
              <div>{t("field_employee").toUpperCase()}</div>
              <div></div>
            </div>}
            {expanded && reports_filtered.map((r: Report) => {
                return (
                  <div className="report" key={`report_${r.id}`} id={`report_${r.id}`} style={{gridTemplateRows: `repeat(${r.schedules?.length ?? 1}, auto)`}} >
                    <div>
                      <div className="mobile">{t("col_report")}</div>
                      <div className="show">{tr(r.name)}</div>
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
                        {renderScheduleFields(r, 'period')}
                      </div>
                    </div>
                    <div className="schedule-column">
                      <div className="mobile">{t("col_day_time")}</div>
                      <div>
                        {renderScheduleFields(r, 'time')}
                      </div>
                    </div>
                    <div className="schedule-column">
                      <div className="mobile">{t("field_employee").toUpperCase()}</div>
                      <div>
                        {renderScheduleFields(r, 'holder')}
                      </div>
                    </div>
                    <div>
                      <span className='button-w edit-b' style={{margin: 'auto 0'}} onClick={() => {
                        if (!canEditReports){
                          toast.error(t("no_permission"))
                          return;
                        }
                        setReportToAdd({...r});
                        setReportDepartmentId(dep.id);
                        setShowAddReport(true);
                      }}>{t("edit")}</span>
                      
                      <div className="button-w delete" onClick={() => {
                        if (!canEditReports){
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
        </div>
      </div>)
  }), [reports, departments, expandedIds, filters, deferredSearch, user, shifts, allUsers, leads, t, canEditReports, tr]);
return (
    <div className="reports">
      {shiftSlot && (
        <Modal
          open
          title={t("addTitle")}
          onClose={() => { if (!addingShift) setShiftSlot(null); }}
          footer={<>
            <Button disabled={addingShift} onClick={() => setShiftSlot(null)}>{t("cancel")}</Button>
            <Button variant="primary" disabled={addingShift || !shiftFrom || !shiftTo} onClick={addShift}>
              {t("confirm")}
            </Button>
          </>}
        >
          <div className={modalStyles.pair}>
            <Field label={t("from")}>
              <Input type="time" value={shiftFrom} disabled={addingShift} onChange={e => setShiftFrom(e.target.value)} required />
            </Field>
            <Field label={t("to")}>
              <Input type="time" value={shiftTo} disabled={addingShift} onChange={e => setShiftTo(e.target.value)} required />
            </Field>
          </div>
        </Modal>
      )}
      {showConfirmDelete && (
        <div className='confirm delete'>
          <div>
            <h1>{t("confirm_delete_title", { name: tr(reportToDelete?.name ?? "") })}</h1>
            {(() => {
              const dep_name = departments.find((dep) => dep.id === reportToAdd.assigned_to.department.list[0])?.name
              if (dep_name) return (<p>{t("board_update", { department: tr(dep_name) })}</p>)
            })()}
            <div>
              <div className='button-w' onClick={() => {setShowConfirmDelete(false)}}>{t("cancel")}</div>
              <div className='button-r-sm' onClick={() => {deleteReport(reportToDelete)}}>{t("delete_report")}</div>
            </div>
          </div>
        </div>
      )}
      {showAddReport && !showConfirmDelete && !shiftSlot && (
        <ReportModal
          report={reportToAdd}
          departmentId={modalDepartmentId}
          departments={departments}
          shifts={sortShifts(shifts.filter(shift => !shift.archived))}
          leads={leads}
          weekDays={weekDays}
          metricLabels={metricLabels}
          tr={tr}
          onDelete={() => {
            const original = reports.find(report => report.id === reportToAdd.id);
            if (!original || !canEditReports) return;
            setReportToDelete({ ...original, archived: true });
            setShowConfirmDelete(true);
          }}
          onChange={setReportToAdd}
          onAddShift={slotKey => {
            setShiftFrom("08:00");
            setShiftTo("16:00");
            setShiftSlot(slotKey);
          }}
          onClose={() => setShowAddReport(false)}
          onSave={async () => {
            if (reportToAdd.id === 0) {
              await addReport(reportToAdd).catch(() => toast.error(t("toast_add_error")));
            } else if (await saveReport(reportToAdd)) {
              setShowAddReport(false);
            }
          }}
        />
      )}
      {showAssigned && (
        <div className='confirm assign'>
          <div>
            <h1>{t("assign_title", { name: tr(showAssignedReport?.name ?? '') })}</h1>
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
                    <div>{tr(department.name)}</div>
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

      {loading ? (<div className="route-loading" style={{ padding: 0 }}><Loader block small /><Loader block /><Loader block /></div>) : (<div>
          <div className="report-header">
            <div>
              <div>
                <h1>{t("page_title")}</h1>
                {user?.role && (<span>{capitalize(user?.role)}</span>)}
              </div>
              <p>{t("page_subtitle")}</p>
            </div>
            {!showSetupView && (
              <input
                className="search"
                type="text"
                placeholder={t("search_placeholder")}
                value={reportSearch}
                onChange={(e) => setReportSearch(e.target.value)}
              />
            )}
            <VideoGuide welcome={welcome} />
            {!showSetupView && <>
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
                if (!canEditReports){
                  toast.error(t("no_permission"))
                  return;
                }
                openNewReport(departments[0]?.id);
              }}>+ {t("add_report")}</div>
            </>}
          </div>
          {showSetupView ? (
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
                invalidateClientCache("/api/shifts");
                setSetupOpen(false);
                setSetupDismissed(true);
                setReload((prev) => prev + 1);
              }}
            />
          ) : (<>
          <div className="report-filter">
            <p>{t("summary_counts", { departments: departments.length, reports: reports.length })}</p>
            <select value={filters.source} onChange={(e) => setFilters(prev => ({...prev, source: e.target.value}))}>
              <option value="">{t("any_source")}</option>
              {sources.map((source) => (
                <option value={source} key={source}>{source}</option>
              ))}
            </select>
            <select value={filters.result_type} onChange={(e) => setFilters(prev => ({...prev, result_type: e.target.value}))}>
              <option value="">{t("any_result_type")}</option>
              {Object.entries(metricLabels).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
            <select value={filters.schedule} onChange={(e) => setFilters(prev => ({...prev, schedule: e.target.value}))}>
              <option value="">{t("any_schedule")}</option>
              <option value="day">{t("schedule_day")}</option>
              <option value="week">{t("schedule_week")}</option>
              <option value="month">{t("schedule_month")}</option>
            </select>
            <select value={filters.holder?.id} onChange={(e) => setFilters(prev => ({...prev, holder: (holders.find((holder) => holder.id === e.target.value) ?? {id: "", name: ""}) }))}>
              <option value="">{t("any_employee")}</option>
              {holders.map((holder) => (
                <option value={holder.id} key={`f_${holder?.id}`}>{holder.name}</option>
              ))}
            </select>
            <button
              type="button"
              className="button-w b"
              disabled={!departments.length}
              onClick={() => setExpandedIds(allExpanded ? [] : departments.map(dep => dep.id))}
            >
              {t(allExpanded ? "collapse_all" : "expand_all")}
            </button>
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
          </>)}
        </div>)
      }
    </div>
  );
}
