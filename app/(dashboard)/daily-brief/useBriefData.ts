import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { format, parse } from "date-fns";
import { toast } from "sonner";
import { useDate } from "@/app/src/components/DateContext";
import { useUser } from "@/app/src/components/UserProvider";
import { fetchCachedJson } from "@/lib/clientCache";
import type { Company, CompanyDayOff, Department, Report, SavedBrief, Shift, User } from "@/lib/types";
import { sortShifts } from "../settings/page";
/** OLD VERSION */
import { interfaceFetch as fetch } from "@/lib/interfaceRequests";
import { useInterfaceLock } from "@/app/src/components/InterfaceProvider";

function visibleBriefs(all: SavedBrief[], briefId: string | null, department: string | null) {
  if (briefId) return all;
  if (!department) return [];
  const rows = all.filter(b => b.department_id === department);
  const journals = rows.filter(b => b.is_department_journal);
  return journals.length ? journals : rows;
}

export function useBriefData() {
  const user = useUser();
  const { date, setDate, today: todayString } = useDate();
  const translation = useTranslations("DailyBrief");
  const searchParams = useSearchParams();

  const param_date = searchParams.get('date');
  const param_lead_id = searchParams.get('lead_id');
  const param_department_id = searchParams.get('department_id');
  const param_brief_id = searchParams.get('brief_id');
  const param_finding_id = searchParams.get('finding_id');
  const param_task_id = searchParams.get('task_id');
  const [requestedId, setRequestedId] = useState(param_brief_id);
  const [activeBriefId, setActiveBriefId] = useState(param_brief_id);
  useEffect(() => {
    if (param_date) setDate(parse(param_date, 'dd-MM-yyyy', new Date()));
  }, [param_date, setDate]);

  const [reload, setReload] = useState(0);
  const [leads, setLeads] = useState<User[]>([])
  const [allBriefs, setAllBriefs] = useState<SavedBrief[]>([])
  const dateString = format(date, "yyyy-MM-dd");
  const [invenassetConnected, setInvenassetConnected] = useState(false);
  const [shifts, setShifts] = useState<Shift[]>([])
  const [daysOff, setDaysOff] = useState<CompanyDayOff[]>([])
  const [selectedDepartment, setSelectedDepartment] = useState<string | null>(() => searchParams.get('department_id') || (!param_lead_id ? user.department_id ?? null : null))
  const [departments, setDepartments] = useState<Department[]>([])
  const [departmentsLoading, setDepartmentsLoading] = useState(true)
  const [company, setCompany] = useState<Company>();
  const leadsRef = useRef<User[]>([]);
  const companyPromiseRef = useRef<Promise<Company | undefined> | null>(null);
  const [loading, setLoading] = useState(true)
  const [loadedKey, setLoadedKey] = useState<string | null>(null)
  const [loadedDeptDate, setLoadedDeptDate] = useState<string | null>(null)
  const [updating, setUpdating] = useState(false)
  const requestKey = activeBriefId ? `id:${activeBriefId}` : `date:${dateString}`;
  const [submitErrors, setSubmitErrors] = useState<{pending: Report[]; overdue: Report[]}>({pending: [], overdue: []});
  const requestQueue = useRef(Promise.resolve(true));
  const [savingReports, setSavingReports] = useState<number[]>([]);
  const [showSubmit, setShowSubmit] = useState<{briefId: number; reportId: number; action: 'undo' | 'remove_transfer'} | null>(null);
  const [departmentsWithoutBrief, setDepartmentsWithoutBrief] = useState<Department[]>([]);
  /** OLD VERSION */
  useInterfaceLock(Boolean(showSubmit) || savingReports.length > 0);
  const savingRef = useRef(false);

  const briefs = visibleBriefs(allBriefs, activeBriefId, selectedDepartment);
  const reloadBriefs = () => setReload(previous => previous + 1);

  const changeBrief = (b: SavedBrief, action: string, values: Record<string, unknown> = {}) => {
    const reportId = ['complete', 'undo', 'transfer', 'remove_transfer', 'take', 'withdraw'].includes(action) ? Number(values.report_id) : null;
    if (reportId !== null) {
      if (savingReports.includes(reportId)) return Promise.resolve(false);
      setSavingReports(previous => [...previous, reportId]);
    }
    const request = requestQueue.current.then(async () => {
      savingRef.current = true;
      try {
        const res = await fetch("/api/update_todays_brief", {
          method: "POST",
          headers: {"Content-Type": "application/json"},
          body: JSON.stringify({id: b.id, action, ...values}),
        });
        const data = await res.json();
        if (!res.ok) {
          if (data.error === 'day_incomplete') {
            setSubmitErrors({pending: data.pending, overdue: data.overdue});
          } else {
            const key = 'errors.' + data.error;
            toast.error(translation.has(key) ? translation(key) : translation('save_failed'));
          }
          reloadBriefs();
          return false;
        }
        setAllBriefs((previous: SavedBrief[]) => data.brief
          ? previous.map(brief => brief.id === b.id ? data.brief : brief)
          : previous.filter(brief => brief.id !== b.id));
        if (!data.brief) reloadBriefs();
        if ((action === 'complete' || (action === 'transfer' && data.brief?.started_at)) && data.brief?.reports.length
          && data.brief.reports.every((r: Report) => r.checked || r.transfer_at)) {
          setSubmitErrors({pending: [], overdue: []});
          setShowSubmit({briefId: b.id, reportId: Number(values.report_id), action: action === 'transfer' ? 'remove_transfer' : 'undo'});
        }
        return true;
      } catch (error) {
        console.error('changeBrief error:', action, error);
        toast.error(translation('save_failed'));
        return false;
      } finally {
        savingRef.current = false;
        if (reportId !== null) setSavingReports(previous => previous.filter(id => id !== reportId));
      }
    });
    requestQueue.current = request;
    return request;
  };

  const updateReports = async (b: SavedBrief, r: Report, checked: boolean, send = true) => {
    const previous = b.reports.find(report => report.id === r.id);
    if (!previous) return;
    const action = checked !== previous.checked ? (checked ? 'complete' : 'undo')
      : r.holder_id !== previous.holder_id ? (!r.holder_id ? 'withdraw'
        : !previous.holder_id && r.holder_id === user?.id ? 'take' : 'reassign')
      : 'value';
    if (!send || action === 'value') {
      const updateText = (list: SavedBrief[]) => list.map(brief => brief.id === b.id
        ? {...brief, reports: brief.reports.map(report => report.id === r.id ? {...report, text: r.text} : report)}
        : brief);
      setAllBriefs(updateText);
      if (!send) return;
    }
    await changeBrief(b, action, {report_id: r.id, text: r.text ?? '', holder_id: r.holder_id});
  };

  if (requestedId !== param_brief_id) {
    setRequestedId(param_brief_id);
    setActiveBriefId(param_brief_id);
  } else if (activeBriefId && allBriefs.some(b => b.id === Number(activeBriefId) && b.date !== dateString)) {
    setActiveBriefId(null);
  }

  useEffect(() => {
    let active = true;
    function receiveLeads(rows: User[]) {
      if (!active) return;
      leadsRef.current = rows;
      setLeads(rows);
      if (!param_department_id && param_lead_id) {
        const department = rows.find(lead => lead.id === param_lead_id)?.department_id;
        setSelectedDepartment(current => current ?? department ?? user.department_id ?? null);
      }
    }
    function receiveShifts(rows: Shift[]) {
      if (active) setShifts(sortShifts(rows));
    }
    function receiveDaysOff(rows: CompanyDayOff[]) {
      if (active && Array.isArray(rows)) setDaysOff(rows);
    }
    function loadFailed() {
      if (active) toast.error(translation("load_failed"));
    }

    fetchCachedJson<User[]>("/api/users", { onUpdate: receiveLeads }).then(receiveLeads).catch(loadFailed);
    fetchCachedJson<Shift[]>("/api/shifts", { onUpdate: receiveShifts }).then(receiveShifts).catch(loadFailed);
    fetchCachedJson<CompanyDayOff[]>("/api/days-off", { onUpdate: receiveDaysOff }).then(receiveDaysOff).catch(loadFailed);
    companyPromiseRef.current = fetchCachedJson<Company[]>("/api/company", { freshMs: 0, staleWhileRevalidate: false })
      .then(([company]) => {
        if (active) {
          setCompany(company);
          setInvenassetConnected(company?.invenasset_connected === true);
        }
        return company;
      })
      .catch(() => { loadFailed(); return undefined; });
    return () => { active = false; };
  }, [param_department_id, param_lead_id, user.department_id, translation]);

  useEffect(() => {
    let active = true;
    let fetching = false;
    let loadedDepartments = false;
    async function loadDepartments() {
      try {
        const deptRes = await fetch(`/api/departments?date=${dateString}&sync=false`);
        if (deptRes.ok) {
          const deptData = (await deptRes.json()).filter((d: Department) => d.is_main);
          const allRes = await fetch('/api/departments');
          const allData: Department[] = allRes.ok
            ? (await allRes.json()).filter((d: Department) => d.is_main)
            : [];
          if (active) {
            loadedDepartments = true;
            setDepartments(deptData);
            setDepartmentsWithoutBrief(allData.filter(d => !deptData.some((x: Department) => x.id === d.id)));
            const preferredId = param_department_id
              || (param_lead_id ? leadsRef.current.find((lead: User) => lead.id === param_lead_id)?.department_id : null)
              || user.department_id;
            if (!activeBriefId) {
              setSelectedDepartment(current => {
                if (current && deptData.some((d: Department) => d.id === current)) return current;
                if (preferredId && deptData.some((d: Department) => d.id === preferredId)) return preferredId;
                return deptData[0]?.id ?? null;
              });
            }
          }
        }
      } catch {
        if (active) toast.error(translation("load_failed"));
      } finally {
        if (active) {
          setDepartmentsLoading(false);
          setLoadedDeptDate(dateString);
        }
      }
    }
    async function load(background = false) {
      if (fetching) return;
      fetching = true;
      const request = requestQueue.current;
      if (!background) {
        setLoading(true);
        setUpdating(false);
      }
      const syncQuery = background ? '' : '&sync=false';
      try {
        const url = activeBriefId ? `/api/brief?id=${activeBriefId}${syncQuery}`
          : `/api/brief_history?date_from=${dateString}&date_to=${dateString}${syncQuery}`;
        const res = await fetch(url);
        if (!res.ok) throw new Error('load_failed');
        const data: SavedBrief[] = await res.json();
        if (!active) return;
        if (background && (savingRef.current || request !== requestQueue.current
          || document.activeElement?.matches('input, textarea, select, [contenteditable="true"]'))) return;
        setAllBriefs(data);
        if (activeBriefId) {
          if (data[0]?.department_id) setSelectedDepartment(current => current === data[0].department_id ? current : data[0].department_id);
          if (data[0]?.date && !param_date && data[0].date !== dateString) setDate(parse(data[0].date, "yyyy-MM-dd", new Date()));
        }
        return true;
      } catch {
        if (active && !background) toast.error(translation('load_failed'));
      } finally {
        fetching = false;
        if (active && !background) {
          setLoadedKey(requestKey);
          setLoading(false);
        }
        if (active && background) setUpdating(false);
      }
    }
    loadDepartments();
    load().then(async loaded => {
      if (!active || !loaded || dateString !== todayString) return;
      const loadedCompany = await companyPromiseRef.current;
      if (active && loadedCompany?.invenasset_connected) {
        setUpdating(true);
        load(true);
      }
    });
    const refresh = () => {
      if (dateString !== todayString || document.visibilityState !== 'visible' || savingRef.current
        || document.activeElement?.matches('input, textarea, select, [contenteditable="true"]')) return;
      if (!loadedDepartments) void loadDepartments();
      load(true);
    };
    const interval = dateString === todayString ? setInterval(refresh, 15000) : null;
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active = false;
      if (interval !== null) clearInterval(interval);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [dateString, reload, activeBriefId, requestKey, todayString, param_date, param_department_id, param_lead_id, setDate, user.department_id, translation]);

  const isLoading = loading || departmentsLoading || loadedKey !== requestKey || (!activeBriefId && loadedDeptDate !== dateString);

  return {
    allBriefs, briefs, leads, company, shifts, setShifts, daysOff, departments, departmentsLoading,
    selectedDepartment, setSelectedDepartment, activeBriefId, setActiveBriefId, param_finding_id, param_task_id,
    param_brief_id, param_department_id, param_lead_id,
    dateString, loading: isLoading, setLoading, updating, reloadBriefs, changeBrief, updateReports, savingRef,
    savingReports, showSubmit, setShowSubmit, submitErrors, invenassetConnected, setInvenassetConnected,
    departmentsWithoutBrief
  };
}
