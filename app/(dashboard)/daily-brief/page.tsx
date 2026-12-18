'use client';

import { useDate } from '../../src/components/DateContext';
import { useUser } from '../../src/components/UserProvider';
import Loader from '../../src/components/Loader';
import { fetchCachedJson, getCachedJson, invalidateClientCache } from '@/lib/clientCache';
import { useEffect, useMemo, useState, useRef } from 'react';
import getColorsFromName from '@/lib/color';
import { addDays, format, isToday, isYesterday, parse } from "date-fns";
import { toast } from 'sonner';
import { Company, CompanyDayOff, Covered, Report, SavedBrief, Shift, User, IdName, DailyLogRow, Department, Finding, Duty, Task } from '@/lib/types';
import { isDepartmentWorkingOn } from '@/lib/date';
import './page.css'
import modalStyles from './dailyBriefModals.module.css';
import { Button, Field, Input, Modal, Select, Switch, Textarea } from '@/app/src/ui';
import TimeOffCover from '@/app/src/components/TimeOffCover';
import { downloadPDF, generateEmailHTML } from '@/lib/documents';
import SmallLoader from '@/app/src/components/SmallLoader';
import { useSearchParams } from 'next/navigation';
import capitalize from '@/lib/text';
import UserCircle, { clearOfTheTo } from '@/app/src/components/UserCircle';
import ImageUploader from '@/app/src/components/ImageUploader';
import isBlobLink from '@/lib/img';
import scrollToElement from '@/lib/html_document';
import { useLocale, useTranslations } from 'next-intl';
import { getActionLogCategories } from '@/lib/config';
import { formatDeadlineDelay, getDeadlineDelayMinutes } from '@/lib/date';
import { safeUUID } from '@/lib/uuid';
import MentionsHelper from '@/app/src/components/MentionsHelper';
import { sendMessageGlobal } from '@/app/src/components/Chat';
import InvenassetSupplyPicker, {
  InvenassetSupplyDraftItem,
  InvenassetSupplyProductOption,
  InvenassetSupplyWarehouseOption,
} from '@/app/src/components/InvenassetSupplyPicker';
import formatTime12Hour from '@/lib/time';
import { sortShifts } from '../settings/page';
import Gallery from '@/app/src/components/Gallery';
import DatePicker from 'react-datepicker';
import Reports from './Reports';


export default function DailyBrief() {
  const user = useUser();
  const { date, setDate, today: todayString, timezone, now } = useDate();
  const locale = useLocale();
  const briefTime = useMemo(
    () => new Intl.DateTimeFormat(locale, { timeZone: timezone, hour: 'numeric', minute: '2-digit' }),
    [locale, timezone]
  );
  const transferDate = useMemo(
    () => new Intl.DateTimeFormat(locale, { timeZone: 'UTC', dateStyle: 'medium' }),
    [locale]
  );
  const dueYmdFormatter = useMemo(
    () => new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }),
    [timezone]
  );
  const dueDateFormatter = useMemo(
    () => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' }),
    []
  );
  const manager = !!user && (user.id === user.main_admin_id || user.permissions.reasign_reports === true
    || (user.permissions.see_all_briefs === true && user.permissions.update_brief === true));
  const readOnly = (b: SavedBrief) => !b.is_department_journal || b.freezed || b.date !== todayString;
  const noAccessEditShort = (b: SavedBrief) => readOnly(b) || !user
    || !b.duties.some(d => d.user_id === user.id && !d.ended_at) || (!manager && !user.permissions.update_brief);
  const noAccessEdit = (b: SavedBrief) => noAccessEditShort(b) || !b.shift;
  const noAccessHandoff = (b: SavedBrief) => readOnly(b) || !user
    || (manager ? false : (!b.duties.some(d => d.user_id === user.id && !d.ended_at)
      || b.handoffs.some(h => h.from_user_id === user.id) || !user.permissions.handoff_brief));
  const noAccessReport = (b: SavedBrief, r: Report) => noAccessEditShort(b) || !user || !!r.transfer_at
    || (!manager && !(user.permissions.update_brief && (user.department_id === b.department_id || r.holder_id === user.id)));
  const [submitErrors, setSubmitErrors] = useState<{pending: Report[]; overdue: Report[]}>({pending: [], overdue: []});
  const requestQueue = useRef(Promise.resolve(true));
  const [savingReports, setSavingReports] = useState<number[]>([]);
  const [showSubmit, setShowSubmit] = useState<{briefId: number; reportId: number; action: 'undo' | 'remove_transfer'} | null>(null)
  const [reportTransfer, setReportTransfer] = useState<{briefId: number; report: Report} | null>(null);
  const [handoffConfirm, setHandoffConfirm] = useState<{
    briefId: string | number;
    departmentId?: string;
    fromUserId: string;
    newLeadId: string;
    shiftId?: number;
    reason: string;
    notes: string;
    isDirect: boolean;
    reportsOnly: boolean;
  } | null>(null);
  const savingRef = useRef(false);
  const [savingCover, setSavingCover] = useState(false)
  const [savingFinding, setSavingFinding] = useState(false)
  const [coverModal, setCoverModal] = useState<{ brief: SavedBrief; driverId: string; driverName: string } | null>(null)
  const [coveringFor, setCoveringFor] = useState('')
  const [showCallout, setShowCallout] = useState(false)
  const [showVideoGuide, setShowVideoGuide] = useState(false)
  const [exportingPDF, setExportingPDF] = useState<number | null>(null)
  const [reportToCallout, setReportToCallout] = useState<Report>()
  const [invenassetStepModal, setInvenassetStepModal] = useState<{
    brief: SavedBrief;
    report: Report;
    values: Record<string, string>;
  } | null>(null);
  const [findingText, setFindingText] = useState('')
  const [findingPhotos, setFindingPhotos] = useState<string[]>([]);
  const [findingCursor, setFindingCursor] = useState(0)
  const [findingFocused, setFindingFocused] = useState(false)
  const [mentionedUsers, setMentionedUsers] = useState<string[]>([])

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
          setReload(previous => previous + 1);
          return false;
        }
        setBriefs((previous: SavedBrief[]) => data.brief
          ? previous.map(brief => brief.id === b.id ? data.brief : brief)
          : previous.filter(brief => brief.id !== b.id));
        setAllBriefs((previous: SavedBrief[]) => data.brief
          ? previous.map(brief => brief.id === b.id ? data.brief : brief)
          : previous.filter(brief => brief.id !== b.id));
        if (!data.brief) setReload(previous => previous + 1);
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

  const addCover = async (b: SavedBrief, covered: Covered[]) => {
    setSavingCover(true);
    if (await changeBrief(b, 'add_cover', {cover: covered[covered.length - 1]})) {
      setCoverModal(null);
      setCoveringFor('');
    }
    setSavingCover(false);
  };

  const removeCover = async (b: SavedBrief, id: string) => {
    setSavingCover(true);
    await changeBrief(b, 'remove_cover', {cover_id: id});
    setSavingCover(false);
  };

  const startMyBrief = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/brief", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({department_id: departmentBrief?.department_id ?? selectedDepartment, shift_id: Number(selectedShift), date: dateString}),
      });
      if (!res.ok) {
        toast.error(translation('start_failed'));
        return;
      }
      setShowSelectShift(false);
      setSelectedShift("");
      setReload(previous => previous + 1);
    } catch {
      toast.error(translation('start_failed'));
    } finally {
      setLoading(false);
    }
  };

  const submitBrief = async (b: SavedBrief) => {
    if (await changeBrief(b, 'submit', showSubmit?.action === 'remove_transfer' ? {report_id: showSubmit.reportId} : {})) setShowSubmit(null);
  };

  const addFinding = async (b: SavedBrief, finding: any) => {
    if (savingFinding) return;
    setSavingFinding(true);
    findingDraftId.current ??= safeUUID();
    const ok = await changeBrief(b, 'finding', {finding: {id: findingDraftId.current, ...finding}});
    setSavingFinding(false);
    if (ok) {
      const notificationText = translation('mentionedNotification', {
        action: finding.description.slice(0, 20),
        date: b.date,
        department: b.department_name
      }) + ` /daily-brief?date=${format(parse(b.date, "yyyy-MM-dd", new Date()), 'dd-MM-yyyy')}&department_id=${b.department_id}`;

      mentionedUsers
        .filter(user_id => user_id !== user?.id)
        .forEach(user_id => {
          sendMessageGlobal({
            text: notificationText,
            from_user: user!.id,
            to_user: user_id,
            timestamp: new Date(),
          },
          user!,
          leads.find((a: User) => a.id === user_id));
        });
      if (mentionedUsers.length > 0) toast.success('Mentioned users was notified!')
      toast.success('Added new finding!')
      findingDraftId.current = null;
      setShowAddFinding(false);
      setShowAddReportFinding(false);
      setSendFindingToTracker(false);
      setInvenassetTarget('');
      setFindingCategory(visibleFindingCategories[0]?.name ?? '');
      setInvenassetEquipment('');
      setInvenassetType('11');
      setInvenassetAssignee('');
      setInvenassetSupplyItems([]);
      setInvenassetSupplyError('');
      setFindingText('');
      setFindingCursor(0);
      setMentionedUsers([]);
      setFindingFocused(false);
    }
  };

  const changeTask = async (b: SavedBrief, task: any) => {
    const previous = b.tasks.find(item => item.id === task.id);
    const changes: Record<string, unknown> = {id: task.id, text: task.text ?? previous?.text};
    if (task.checked !== previous?.checked) changes.checked = task.checked;
    if (task.roll_to_next_brief !== previous?.roll_to_next_brief) changes.roll_to_next_brief = task.roll_to_next_brief;
    if (task.task_type !== undefined && task.task_type !== previous?.task_type) changes.task_type = task.task_type;
    return await changeBrief(b, 'task', {task: changes});
  };

  const addTask = async (b: SavedBrief, task: any) => {
    if (await changeBrief(b, 'add_task', {task})) {
      setShowAddTask(null);
      setEditingTask(null);
    }
  };

  const deleteTask = async (b: SavedBrief, taskId: string) => {
    if (await changeBrief(b, 'delete_task', {task_id: taskId})) {
      setEditingTask(null);
    }
  };

  const changeShift = async (b: SavedBrief, shift: string, user_id?: string) => {
    await changeBrief(b, 'shift', {shift_id: Number(shift), user_id});
  };

  const changeDrivingStatus = async (b: SavedBrief, driving_status: boolean, user_id?: string) => {
    await changeBrief(b, 'driving', {driving: driving_status, user_id});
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
      setBriefs(updateText);
      setAllBriefs(updateText);
      if (!send) return;
    }
    await changeBrief(b, action, {report_id: r.id, text: r.text ?? '', holder_id: r.holder_id});
  };

  const handoffBrief = async (
    b: SavedBrief,
    action: 'request' | 'accept' | 'decline' | 'direct_transfer' = 'request',
    handoff?: SavedBrief['handoffs'][number],
    shift_id?: number,
    decline_reason?: string,
    from_user_id?: string,
    new_lead_id?: string,
    reason?: string,
    notes?: string,
    reports_only = false
  ) => {
    if (savingRef.current) return;
    savingRef.current = true;
    try {
      const fromId = from_user_id || (document.getElementById(`handoff_from_${b.id}`) as HTMLSelectElement)?.value || user?.id;
      const toId = new_lead_id || (document.getElementById(`handoff_to_${b.id}`) as HTMLSelectElement)?.value;
      const reasonVal = reason !== undefined ? reason : (document.getElementById(`handoff_reason_${b.id}`) as HTMLInputElement)?.value;
      const notesVal = notes !== undefined ? notes : (document.getElementById(`handoff_notes_${b.id}`) as HTMLTextAreaElement)?.value;

      const res = await fetch("/api/handoffBrief", {
        method: "PATCH",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({
          brief_id: b.id,
          department_id: b.department_id,
          action,
          handoff_id: handoff?.id,
          shift_id,
          decline_reason,
          from_user_id: fromId,
          new_lead_id: toId,
          reason: reasonVal,
          notes: notesVal,
          reports_only,
        }),
      });
      if (res.ok) {
        setHandoffConfirm(null);
        setShowSelectShift(false);
        setPendingHandoff(null);
        setDecliningHandoff(null);
        setDeclineReason("");
        setReload(previous => previous + 1);
      } else {
        const data = await res.json();
        const key = 'errors.' + data.error;
        toast.error(translation.has(key) ? translation(key) : (translation.has(data.error) ? translation(data.error) : translation('handoff_failed')));
        setReload(previous => previous + 1);
      }
    } catch {
      toast.error(translation('handoff_failed'));
    } finally {
      savingRef.current = false;
    }
  };
  const searchParams = useSearchParams();

  
  const param_date = searchParams.get('date');
  const param_lead_id = searchParams.get('lead_id');

  useEffect(() => {
    if (param_date) setDate(parse(param_date, 'dd-MM-yyyy', new Date()));
  }, [param_date, setDate]);

  const [reload, setReload] = useState(0);
  const [leads, setLeads] = useState<User[]>([])
  const [briefs, setBriefs] = useState<SavedBrief[]>([])
  const [allBriefs, setAllBriefs] = useState<SavedBrief[]>([])
  const dateString = format(date, "yyyy-MM-dd");
  const duties = briefs.flatMap((b: SavedBrief) => b.duties ?? []);

  const [showAddFinding, setShowAddFinding] = useState(false)
  const [sendFindingToTracker, setSendFindingToTracker] = useState(false)
  const [invenassetTarget, setInvenassetTarget] = useState<'' | 'equipment' | 'supply'>('')
  const actionLogCategories = getActionLogCategories().sort((a: IdName, b: IdName) => a.name.localeCompare(b.name));
  const visibleFindingCategories = actionLogCategories.filter(c => c.name !== 'Invenasset');
  const findingDraftId = useRef<string | null>(null);
  const [findingCategory, setFindingCategory] = useState(visibleFindingCategories[0]?.name ?? '');
  const [invenassetConnected, setInvenassetConnected] = useState(false);
  const [invenassetOptions, setInvenassetOptions] = useState<{
    equipments: {id: number; name: string; custom_id: string; warehouse: string}[];
    issue_types: {id: number; name: string; name_es: string}[];
    assignees: {id: number; name: string; daily_brief_user_id?: string | null; matched?: boolean}[];
  } | null>(null);
  const [invenassetLoading, setInvenassetLoading] = useState(false);
  const [invenassetError, setInvenassetError] = useState('');
  const [invenassetEquipment, setInvenassetEquipment] = useState('');
  const [invenassetType, setInvenassetType] = useState('11');
  const [invenassetAssignee, setInvenassetAssignee] = useState('');
  const [invenassetSupplyOptions, setInvenassetSupplyOptions] = useState<{
    warehouses: InvenassetSupplyWarehouseOption[];
    products: InvenassetSupplyProductOption[];
  } | null>(null);
  const [invenassetSupplyLoading, setInvenassetSupplyLoading] = useState(false);
  const [invenassetSupplyError, setInvenassetSupplyError] = useState('');
  const [invenassetSupplyWarehouse, setInvenassetSupplyWarehouse] = useState('');
  const [invenassetSupplyItems, setInvenassetSupplyItems] = useState<InvenassetSupplyDraftItem[]>([]);
  const isInvenassetEquipment = invenassetConnected && invenassetTarget === 'equipment';
  const isInvenassetSupply = invenassetConnected && invenassetTarget === 'supply';
  const [showAddReportFinding, setShowAddReportFinding] = useState(false);
  const findingFormOpen = showAddFinding || showAddReportFinding;

  useEffect(() => {
    if (!findingFormOpen) findingDraftId.current = null;
  }, [findingFormOpen]);

  useEffect(() => {
    if (!findingFormOpen || !isInvenassetEquipment) return;
    let active = true;
    let settled = false;
    const url = '/api/integrations/invenasset/options';
    const cached = getCachedJson<typeof invenassetOptions>(url);
    if (!cached) {
      Promise.resolve().then(() => {
        if (active && !settled) setInvenassetLoading(true);
      });
    }
    fetchCachedJson<NonNullable<typeof invenassetOptions>>(url, {
      freshMs: 30000,
      ttlMs: 300000,
      staleWhileRevalidate: true,
      onUpdate: (data) => {
        if (active) setInvenassetOptions(data);
      },
    })
      .then(data => {
        settled = true;
        if (active) {
          setInvenassetError('');
          setInvenassetOptions(data);
        }
      })
      .catch(error => {
        settled = true;
        if (active && !cached) {
          setInvenassetOptions(null);
          if (error.message === 'invenasset_not_connected') {
            setInvenassetConnected(false);
            setInvenassetTarget('');
          } else {
            setInvenassetError('invenasset_unavailable');
          }
        }
      })
      .finally(() => {
        if (active) setInvenassetLoading(false);
      });
    return () => {
      active = false;
    };
  }, [findingFormOpen, isInvenassetEquipment]);
  useEffect(() => {
    if (!findingFormOpen || !isInvenassetSupply) return;
    let active = true;
    let settled = false;
    const url = '/api/integrations/invenasset/options?target=supply';
    const applySupplyData = (data: NonNullable<typeof invenassetSupplyOptions>) => {
      setInvenassetSupplyOptions(data);
      if (Array.isArray(data.warehouses) && data.warehouses.length > 0) {
        setInvenassetSupplyWarehouse(prev => prev && data.warehouses.some((w: InvenassetSupplyWarehouseOption) => String(w.id) === prev) ? prev : String(data.warehouses[0].id));
      }
    };
    const cached = getCachedJson<typeof invenassetSupplyOptions>(url);
    if (!cached) {
      Promise.resolve().then(() => {
        if (active && !settled) setInvenassetSupplyLoading(true);
      });
    }
    fetchCachedJson<NonNullable<typeof invenassetSupplyOptions>>(url, {
      freshMs: 30000,
      ttlMs: 300000,
      staleWhileRevalidate: true,
      onUpdate: (data) => {
        if (active) applySupplyData(data);
      },
    })
      .then(data => {
        settled = true;
        if (active) {
          setInvenassetSupplyError('');
          applySupplyData(data);
        }
      })
      .catch(error => {
        settled = true;
        if (active && !cached) {
          setInvenassetSupplyOptions(null);
          if (error.message === 'invenasset_not_connected') {
            setInvenassetConnected(false);
            setInvenassetTarget('');
          } else {
            setInvenassetSupplyError('invenasset_unavailable');
          }
        }
      })
      .finally(() => {
        if (active) setInvenassetSupplyLoading(false);
      });
    return () => {
      active = false;
    };
  }, [findingFormOpen, isInvenassetSupply]);
  const [showAddTask, setShowAddTask] = useState<number | null>(null)
  const [editingTask, setEditingTask] = useState<{id: string; text: string; taskType: string; confirmingDelete?: boolean} | null>(null)
  const [calloutHolderId, setCalloutHolderId] = useState<string>('NULL')
  const privateName = (name: React.ReactNode) => <span className="rr-mask">{name}</span>;
  const [shifts, setShifts] = useState<Shift[]>([])
  const [daysOff, setDaysOff] = useState<CompanyDayOff[]>([])
  const [selectedDepartment, setSelectedDepartment] = useState<string | null>(() => searchParams.get('department_id') || (!param_lead_id ? user.department_id ?? null : null))
  const [departments, setDepartments] = useState<Department[]>([])
  const [departmentsLoading, setDepartmentsLoading] = useState(true)
  const [company, setCompany] = useState<Company>();
  const leadsRef = useRef<User[]>([]);
  const companyRef = useRef<Company | undefined>(undefined);
  const companyPromiseRef = useRef<Promise<Company | undefined> | null>(null);
  const translation = useTranslations('DailyBrief');
  const isReportPastDeadline = (r: Report, briefDate: string) => {
    if (r.transfer_at) return false;
    const delayMinutes = getDeadlineDelayMinutes(
      r.check_before,
      timezone,
      r.timestamp ? new Date(r.timestamp) : now,
      briefDate
    );
    if (delayMinutes <= 0) { return false; }
    return true;
  }
  const getReportDeadlineProps = (r: Report, briefDate: string, baseClass: string) => {
    if (r.transfer_at) return { className: baseClass };
    const delayMinutes = getDeadlineDelayMinutes(
      r.check_before,
      timezone,
      r.timestamp ? new Date(r.timestamp) : now,
      briefDate
    );
    if (delayMinutes <= 0) return { className: baseClass };
    const statusClass = delayMinutes < 60 ? 'orange-background' : 'red-background';
    return {
      className: `${baseClass} ${statusClass}`,
      'data-deadline-label': translation('past_deadline_by', { delay: formatDeadlineDelay(delayMinutes) }),
    };
  };
  const renderReportSource = (r: Report) => (
    r.external_source === 'invenasset' ? (
      <span className="invenasset-source-badge">
        <img src="/invenasset-logo.svg" alt="InvenAsset" width={14} height={14} />
        <span>InvenAsset</span>
      </span>
    ) : r.source
  );
  const getInvenassetDueInfo = (r: Report, briefDate: string) => {
    if (r.external_source !== 'invenasset') return null;
    const schedTs = Number(r.external_payload?.schedule_date ?? 0);
    if (!Number.isFinite(schedTs) || schedTs <= 0) return null;
    const parts = dueYmdFormatter.formatToParts(new Date(schedTs * 1000));
    const year = parts.find(p => p.type === 'year')?.value;
    const month = parts.find(p => p.type === 'month')?.value;
    const day = parts.find(p => p.type === 'day')?.value;
    if (!year || !month || !day) return null;
    const dueYmd = `${year}-${month}-${day}`;
    const dueMs = Date.parse(`${dueYmd}T00:00:00Z`);
    const briefYmd = typeof briefDate === 'string' ? briefDate.slice(0, 10) : '';
    const briefMs = /^\d{4}-\d{2}-\d{2}$/.test(briefYmd) ? Date.parse(`${briefYmd}T00:00:00Z`) : NaN;
    if (!Number.isFinite(dueMs)) return null;
    const overdueDays = Number.isFinite(briefMs) ? Math.max(0, Math.round((briefMs - dueMs) / 86400000)) : 0;
    const formattedDate = dueDateFormatter.format(new Date(`${dueYmd}T12:00:00Z`));
    return { formattedDate, overdueDays };
  };
  const renderReportTitle = (r: Report, b: SavedBrief) => {
    const dueInfo = getInvenassetDueInfo(r, b.date);
    return (
      <div className="report-name" key={`invenasset_info_${r.id}`}>
        <div>
          {r.name}
          {r.description && <details className="report-description"
            onToggle={event => {
              if (event.currentTarget.open) document.querySelectorAll('.report-description[open]').forEach(node => { if (node !== event.currentTarget) node.removeAttribute('open'); });
            }}>
            <summary aria-label={translation('report_description')} aria-describedby={`report-description-${b.id}-${r.id}`} />
            <span role="tooltip" id={`report-description-${b.id}-${r.id}`}>{r.description}</span>
          </details>}
        </div>
        {r.transferred_from && <small className="text-muted d-block">{translation('report_transferred_from', {date: transferDate.format(new Date(r.transferred_from))})}</small>}
        {dueInfo && <div className="invenasset-task-meta">
          <span className="invenasset-due-date">{translation('invenasset_due_date', { date: dueInfo.formattedDate })}</span>
          {dueInfo.overdueDays > 0 && (
            <span className="invenasset-overdue-badge">{translation('invenasset_overdue_days', { days: dueInfo.overdueDays })}</span>
          )}
        </div>}
      </div>
    );
  };
  const canRescheduleReport = (r: Report, b: SavedBrief) => !r.external_source && !r.checked
    && (manager ? !readOnly(b) : !noAccessEditShort(b)
      && (r.holder_id ? r.holder_id === user?.id : b.department_id === user?.department_id));

  const renderReportActions = (r: Report, b: SavedBrief) => (
    <div className="report-actions">
      <button type="button" className="button-w report-finding" title={translation('report_finding_tooltip')} aria-label={translation('report_finding_tooltip')} disabled={noAccessEdit(b)} onClick={() => addReportFinding(r, b)} />
      {!r.transfer_at && canRescheduleReport(r, b) && (
        <button type="button" className="button-w report-reschedule" title={translation('transfer_report')} aria-label={translation('transfer_report')} disabled={savingReports.includes(r.id)}
          onClick={() => setReportTransfer({briefId: b.id, report: r})} />
      )}
    </div>
  );

  const renderReportStatus = (r: Report, b: SavedBrief) => r.transfer_at ? (
    <div className="report-rescheduled">
      <span>{translation('report_transferred_to', {date: transferDate.format(new Date(r.transfer_at))})}</span>
      {canRescheduleReport(r, b) && (
        <button type="button" aria-label={translation('remove_report_transfer')} title={translation('remove_report_transfer')}
          disabled={savingReports.includes(r.id)} onClick={() => void changeBrief(b, 'remove_transfer', {report_id: r.id})}>×</button>
      )}
    </div>
  ) : null;

  const getReportMetricLabel = (r: Report) => {
    if (r.external_source === 'invenasset') {
      const steps = r.external_payload?.steps ?? [];
      const meterSteps = steps.filter(s => Number(s.meter_id) > 0);
      if (steps.length > 1) {
        return meterSteps.length > 0
          ? translation('invenasset_steps_metrics_summary', { steps: steps.length, metrics: meterSteps.length })
          : translation('invenasset_steps_summary', { steps: steps.length });
      }
      if (steps.length === 1 && meterSteps.length === 1) {
        return meterSteps[0].meter_name || r.metric || 'Metric';
      }
    }
    return r.metric ?? 'No Metric';
  };
  const openInvenassetStepModal = (b: SavedBrief, r: Report) => {
    const steps = r.external_payload?.steps ?? [];
    const values: Record<string, string> = {};
    for (const s of steps) {
      if (Number(s.meter_id) > 0) {
        values[String(s.step_id)] = s.value ?? '';
      }
    }
    setInvenassetStepModal({ brief: b, report: r, values });
  };
  const [showSelectShift, setShowSelectShift] = useState(false);
  const [selectedShift, setSelectedShift] = useState<string>("");
  const [pendingHandoff, setPendingHandoff] = useState<{brief: SavedBrief; handoff: SavedBrief['handoffs'][number]} | null>(null);
  const [decliningHandoff, setDecliningHandoff] = useState<{brief: SavedBrief; handoff: SavedBrief['handoffs'][number]} | null>(null);
  const [declineReason, setDeclineReason] = useState<string>("");
  const [handoffFrom, setHandoffFrom] = useState<Record<string, string>>({});
  const [handoffTo, setHandoffTo] = useState<Record<string, string>>({});
  const [handoffShift, setHandoffShift] = useState<Record<string, string>>({});

  const param_department_id = searchParams.get('department_id');
  const param_brief_id = searchParams.get('brief_id');
  const param_finding_id = searchParams.get('finding_id');
  const [activeBriefId, setActiveBriefId] = useState<string | null>(param_brief_id);
  const [showAddShift, setShowAddShift] = useState(false);
  const [shiftFrom, setShiftFrom] = useState('08:00');
  const [shiftTo, setShiftTo] = useState('16:00');
  const [findingReport, setFindingReport] = useState<Report>();
  const [findingBrief, setFindingBrief] = useState<SavedBrief>();
  const reportPassesFilter = (r: Report, day_time?: string, duty?: {user_id: string} | Duty | null, user_id?: string) => {
    if (day_time === undefined) day_time = filters.day_time
    if (duty === undefined) duty = filters.duty
    if (user_id === undefined) user_id = filters.user_id
    return (!day_time || day_time.toLowerCase() === r.day_time.toLowerCase()) && (!duty || duty.user_id === r.holder_id) && (!user_id || user_id === r.holder_id)
  }

  const activeDeptId = briefs.find(b => b.is_department_journal)?.department_id ?? selectedDepartment;
  const departmentShifts = useMemo(
    () => shifts.filter((s) => !s.archived && (!s.department_id || !activeDeptId || String(s.department_id) === String(activeDeptId))),
    [shifts, activeDeptId]
  );
  const canAddShift = manager || user?.permissions.edit_reports === true || (user?.permissions.update_brief === true && company?.leads_can_edit_schedule !== false);

  const addShift = async () => {
    if (!canAddShift) return;
    setLoading(true);
      const shift_res = await fetch('/api/shift', {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: `${formatTime12Hour(shiftFrom)} - ${formatTime12Hour(shiftTo)}`,
        department_id: activeDeptId || undefined,
      })
    })
    if (!shift_res.ok) {
      toast.error(translation('load_failed'));
      setLoading(false)
      return;
    }
    const data: {shift: Shift} = await shift_res.json();
    invalidateClientCache('/api/shifts');
    setShifts(prev => sortShifts([...prev, data.shift]));
    setShowAddShift(false);
    setReload(prev => prev + 1);
    
    toast.success(translation('shiftAdded', { name: `${formatTime12Hour(shiftFrom)} - ${formatTime12Hour(shiftTo)}` }))
    
    setLoading(false);
  }
  const [filters, setFilters] = useState<{user_id: string, day_time: string, duty: Duty | null}>({
    user_id: '',
    day_time: '',
    duty: null,
  })
  useEffect(() => {
    setActiveBriefId(param_brief_id);
  }, [param_brief_id]);
  
  const [loading, setLoading] = useState(true)
  const [updating, setUpdating] = useState(false)
  useEffect(() => {
    if (!loading && param_finding_id && briefs.length > 0) {
      setTimeout(() => scrollToElement(`finding_div_${param_finding_id}`), 150);
    }
  }, [loading, param_finding_id, briefs.length]);
  useEffect(() => {
    let active = true;
    fetchCachedJson<User[]>("/api/users", {
      onUpdate: (fresh) => {
        if (!active) return;
        leadsRef.current = fresh;
        setLeads(fresh);
      },
    })
      .then((leads_data) => {
        if (!active) return;
        leadsRef.current = leads_data;
        setLeads(leads_data);
        if (!param_department_id && param_lead_id) {
          const leadDepartmentId = leads_data.find((lead: User) => lead.id === param_lead_id)?.department_id || user.department_id || null;
          setSelectedDepartment((current) => current ?? leadDepartmentId);
        }
      })
      .catch(() => {
        if (active) toast.error(translation('load_failed'));
      });

    companyPromiseRef.current = fetchCachedJson<Company[]>("/api/company", {
      onUpdate: (fresh) => {
        if (!active) return;
        companyRef.current = fresh[0];
        setCompany(fresh[0]);
        setInvenassetConnected(fresh[0]?.invenasset_connected === true);
      },
    })
      .then((company_data) => {
        if (!active) return company_data[0];
        companyRef.current = company_data[0];
        setCompany(company_data[0]);
        setInvenassetConnected(company_data[0]?.invenasset_connected === true);
        return company_data[0];
      })
      .catch(() => {
        if (active) toast.error(translation('load_failed'));
        return undefined;
      });

    fetchCachedJson<Shift[]>("/api/shifts", {
      onUpdate: (fresh) => {
        if (active) setShifts(sortShifts(fresh));
      },
    })
      .then((shifts_data) => {
        if (active) setShifts(sortShifts(shifts_data));
      })
      .catch(() => {
        console.log("Failed while fetching shifts");
      });

    fetchCachedJson<CompanyDayOff[]>("/api/days-off", {
      onUpdate: (fresh) => {
        if (active && Array.isArray(fresh)) setDaysOff(fresh);
      },
    })
      .then((days_off_data) => {
        if (active && Array.isArray(days_off_data)) setDaysOff(days_off_data);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (activeBriefId) {
      setBriefs(allBriefs);
      return;
    }
    if (!selectedDepartment) {
      setBriefs([]);
      return;
    }
    const departmentBriefs = allBriefs.filter(b => b.department_id === selectedDepartment);
    const journals = departmentBriefs.filter(b => b.is_department_journal);
    setBriefs(journals.length ? journals : departmentBriefs);
  }, [allBriefs, selectedDepartment, activeBriefId]);

  useEffect(() => {
    if (activeBriefId && allBriefs.some(b => b.id === Number(activeBriefId) && b.date !== dateString)) {
      setActiveBriefId(null);
      return;
    }
    let active = true;
    let fetching = false;
    let loadedDepartments = false;
    async function loadDepartments() {
      try {
        const deptRes = await fetch(`/api/departments?date=${dateString}&sync=false`);
        if (deptRes.ok) {
          const deptData = (await deptRes.json()).filter((d: Department) => d.is_main);
          if (active) {
            loadedDepartments = true;
            setDepartments(deptData);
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
      } finally {
        if (active) setDepartmentsLoading(false);
      }
    }
    async function load(background = false, sync = true) {
      if (fetching) return;
      fetching = true;
      const request = requestQueue.current;
      if (!background) setLoading(true);
      const syncQuery = sync ? '' : '&sync=false';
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
        if (active && !background) setLoading(false);
        if (active && background) setUpdating(false);
      }
    }
    loadDepartments();
    load(false, false).then(async loaded => {
      if (!active || !loaded || dateString !== todayString) return;
      const loadedCompany = companyRef.current ?? (companyPromiseRef.current ? await companyPromiseRef.current : undefined);
      if (active && loadedCompany?.invenasset_connected) {
        setUpdating(true);
        load(true, true);
      }
    });
    const refresh = () => {
      if (dateString !== todayString || document.visibilityState !== 'visible' || savingRef.current
        || document.activeElement?.matches('input, textarea, select, [contenteditable="true"]')) return;
      if (!loadedDepartments) void loadDepartments();
      load(true, true);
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
  }, [date, reload, activeBriefId, todayString]);

  useEffect(() => {
    if (!invenassetConnected || (!manager && !user.permissions.update_brief)) return;
    const timer = setTimeout(() => {
      void fetchCachedJson('/api/integrations/invenasset/options', { freshMs: 30000, ttlMs: 300000 }).catch(() => {});
      void fetchCachedJson('/api/integrations/invenasset/options?target=supply', { freshMs: 30000, ttlMs: 300000 }).catch(() => {});
    }, 800);
    return () => clearTimeout(timer);
  }, [invenassetConnected, manager, user.permissions.update_brief]);

  const addReportFinding = (r: Report, b: SavedBrief) => {
    setFindingReport(r);
    setFindingBrief(b);
    setShowAddReportFinding(true);
  }
  const departments_to_display = departments.filter(d => manager || user?.permissions.see_all_briefs
    || d.id === user?.department_id || allBriefs.some(b => b.department_id === d.id));
  const departmentBrief = briefs.find(b => b.is_department_journal);
  const selectedDepObj = departments.find((d) => String(d.id) === String(selectedDepartment));
  const depWorkingToday = !selectedDepObj || isDepartmentWorkingOn(dateString, selectedDepObj, daysOff, departmentShifts);
  const canStart = dateString === todayString && !!selectedDepartment && (!activeBriefId || !!departmentBrief)
    && (!!departmentBrief || depWorkingToday)
    && (!departmentBrief || !readOnly(departmentBrief)) && (manager
      || (user?.permissions.update_brief && (user.department_id === (departmentBrief?.department_id ?? selectedDepartment)
        || departmentBrief?.reports.some(r => r.holder_id === user.id))));
  const at_row_date = new Date()
  at_row_date.setHours(0, 0, 0, 0);
  const defaultNewAuditLogRow = {
    date: at_row_date.toISOString(),
    user_id: user?.id,
    department_id: user?.department_id ?? '',
    shift: '',
    category: 'Finding',
    severity: '',
    date_resolved: null,
    text: '',
    status: 'Unset',
    actions: null,
  }

  useEffect(() => {
    if (!showVideoGuide) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowVideoGuide(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showVideoGuide]);

  function getGreeting() {
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', hourCycle: 'h23' }).format(now));

    if (hour >= 5 && hour < 12) return 'Good morning'
    if (hour >= 12 && hour < 18) return 'Good afternoon'
    if (hour >= 18 && hour < 22) return 'Good evening'
    return 'Good night'
  }

  const resetFindingForm = () => {
    setSendFindingToTracker(false);
    setInvenassetTarget('');
    setFindingCategory(visibleFindingCategories[0]?.name ?? '');
    setInvenassetEquipment('');
    setInvenassetType('11');
    setInvenassetAssignee('');
    setInvenassetSupplyItems([]);
    setInvenassetSupplyError('');
    setFindingText('');
    setFindingCursor(0);
    setMentionedUsers([]);
    setFindingFocused(false);
    setFindingPhotos([]);
  };

  const isFindingSubmitDisabled = (targetBrief: SavedBrief) =>
    savingFinding
    || (!manager && noAccessEdit(targetBrief))
    || readOnly(targetBrief)
    || (isInvenassetEquipment && (invenassetLoading || !!invenassetError || !invenassetOptions || !invenassetEquipment))
    || (isInvenassetSupply && (invenassetSupplyLoading || !!invenassetSupplyError || !invenassetSupplyOptions || !invenassetSupplyWarehouse || !invenassetSupplyItems.some(it => it.product_id > 0 && (Number(it.qty) || 0) > 0)));

  const submitFindingForm = (targetBrief: SavedBrief, idSuffix: 'inline' | 'modal', descriptionPrefix = '') => {
    if (isFindingSubmitDisabled(targetBrief)) return;
    const selectedInvenassetAssignee = invenassetOptions?.assignees.find(a => String(a.id) === invenassetAssignee);
    const findingPayload: Finding = {
      type: (document.getElementById(`new_f_type_${targetBrief.id}_${idSuffix}`) as HTMLSelectElement)?.value || '',
      description: `${descriptionPrefix}${findingText}`,
      send_to_action_tracker: sendFindingToTracker,
      category: sendFindingToTracker ? ((isInvenassetEquipment || isInvenassetSupply) ? 'Invenasset' : findingCategory) : undefined,
      assigned_to_user_id: sendFindingToTracker && !isInvenassetSupply
        ? (isInvenassetEquipment
          ? (selectedInvenassetAssignee?.daily_brief_user_id ?? null)
          : ((document.getElementById(`new_f_assignee_${targetBrief.id}_${idSuffix}`) as HTMLSelectElement)?.value || null))
        : undefined,
      invenasset: isInvenassetEquipment ? {
        equipment: Number(invenassetEquipment),
        type: Number(invenassetType),
        assignee: invenassetAssignee,
        equipment_name: invenassetOptions?.equipments.find(e => e.id === Number(invenassetEquipment))?.name,
      } : (isInvenassetSupply ? {
        target: 'supply',
        warehouse_id: Number(invenassetSupplyWarehouse),
        warehouse_name: invenassetSupplyOptions?.warehouses.find(w => String(w.id) === invenassetSupplyWarehouse)?.name || '',
        items: invenassetSupplyItems
          .map(it => ({ product_id: it.product_id, qty: Number(it.qty) }))
          .filter(it => it.product_id > 0 && it.qty > 0),
      } : undefined),
    };
    if (findingPhotos.length > 0) {
      findingPayload.photo = findingPhotos;
      setFindingPhotos([]);
    }
    addFinding(targetBrief, findingPayload);
  };

  const renderFindingFormFields = (targetBrief: SavedBrief, idSuffix: 'inline' | 'modal') => {
    if (!user) return null;
    const formDisabled = (!manager && noAccessEdit(targetBrief)) || readOnly(targetBrief);
    return (
      <div className={modalStyles.stack}>
        <Field label={translation('choose_status')}>
          <Select disabled={formDisabled} id={`new_f_type_${targetBrief.id}_${idSuffix}`}>
            <option value='high'>{translation('high')}</option>
            <option value='moderate'>{translation('moderate')}</option>
            <option value='info'>{translation('info')}</option>
          </Select>
        </Field>
        {invenassetConnected && (
          <Field label={translation('invenasset_target')}>
            <Select
              disabled={formDisabled}
              value={invenassetTarget}
              onChange={e => {
                const next = e.target.value as '' | 'equipment' | 'supply';
                setInvenassetTarget(next);
                if (next === 'equipment' || next === 'supply') setSendFindingToTracker(true);
              }}
            >
              <option value="">{translation('invenasset_target_none')}</option>
              <option value="equipment">{translation('invenasset_target_equipment')}</option>
              <option value="supply">{translation('invenasset_target_supply')}</option>
            </Select>
          </Field>
        )}
        <Field label={isInvenassetSupply ? translation('invenasset_supply_note') : translation('write_description')}>
          <div className="finding-description-wrapper">
            <Textarea
              disabled={formDisabled}
              id={`new_f_name_${targetBrief.id}_${idSuffix}`}
              placeholder={translation('anything_the_next_lead_needs_to_know')}
              value={findingText}
              onChange={e => {
                const newText = e.target.value;
                setFindingText(newText);
                setFindingCursor(e.target.selectionStart);
                setMentionedUsers(
                  leads
                    .filter(u => !u.archived && newText.includes(`@${u.name}`))
                    .map(u => u.id)
                );
              }}
              onClick={e => setFindingCursor(e.currentTarget.selectionStart)}
              onKeyUp={e => setFindingCursor(e.currentTarget.selectionStart)}
              onSelect={e => setFindingCursor(e.currentTarget.selectionStart)}
              onFocus={() => setFindingFocused(true)}
              onBlur={() => setFindingFocused(false)}
            />
            <MentionsHelper
              users={leads.filter(u => !u.archived)}
              isFocused={findingFocused}
              value={findingText}
              cursorPosition={findingCursor}
              onSelect={(selectedUser, start, end) => {
                const mention = `@${selectedUser.name} `;
                const newText = findingText.slice(0, start) + mention + findingText.slice(end);
                const newCursor = start + mention.length;
                setFindingText(newText);
                setFindingCursor(newCursor);
                setMentionedUsers(prev => prev.includes(selectedUser.id) ? prev : [...prev, selectedUser.id]);
                requestAnimationFrame(() => {
                  const textarea = document.getElementById(`new_f_name_${targetBrief.id}_${idSuffix}`) as HTMLTextAreaElement | null;
                  textarea?.focus();
                  textarea?.setSelectionRange(newCursor, newCursor);
                });
              }}
            />
          </div>
        </Field>
        <div className={modalStyles.uploadRow}>
          <ImageUploader send_url_to={(url) => {setFindingPhotos(prev => [...prev, url])}}></ImageUploader>
          <Gallery imgsURLs={findingPhotos} setImgsURLs={setFindingPhotos}></Gallery>
        </div>
        <div className={modalStyles.switchRow}>
          <span className={modalStyles.switchLabel}>{translation('send_to_action_tracker')}</span>
          <Switch
            checked={sendFindingToTracker}
            disabled={savingFinding}
            ariaLabel={translation('send_to_action_tracker')}
            onChange={(checked) => { setSendFindingToTracker(checked); if (!checked) setInvenassetTarget(''); }}
          />
        </div>
        {sendFindingToTracker && (
          <>
            {!isInvenassetEquipment && !isInvenassetSupply && (
              <Field label={translation('category')}>
                <Select disabled={formDisabled} id={`new_f_category_${targetBrief.id}_${idSuffix}`} value={findingCategory} onChange={e => setFindingCategory(e.target.value)}>
                  {visibleFindingCategories.map((c: IdName) => (
                    <option key={c.id} value={c.name}>{c.name}</option>
                  ))}
                </Select>
              </Field>
            )}
            {isInvenassetSupply && (
              <div>
                {invenassetSupplyLoading && <SmallLoader />}
                {invenassetSupplyError && <div className={modalStyles.dangerBanner}>{translation('errors.' + invenassetSupplyError)}</div>}
                {!invenassetSupplyLoading && invenassetSupplyOptions && !invenassetSupplyError && (
                  <InvenassetSupplyPicker
                    warehouses={invenassetSupplyOptions.warehouses || []}
                    products={invenassetSupplyOptions.products || []}
                    warehouseId={invenassetSupplyWarehouse}
                    onWarehouseChange={setInvenassetSupplyWarehouse}
                    items={invenassetSupplyItems}
                    onItemsChange={setInvenassetSupplyItems}
                    disabled={formDisabled}
                  />
                )}
              </div>
            )}
            {isInvenassetEquipment && (
              <>
                {invenassetLoading && <SmallLoader />}
                {invenassetError && <div className={modalStyles.dangerBanner}>{translation('errors.' + invenassetError)}</div>}
                {!invenassetLoading && invenassetOptions && !invenassetError && (
                  <>
                    <div className={modalStyles.rowTwo}>
                      <Field label={translation('invenasset_equipment')}>
                        <Select disabled={formDisabled} value={invenassetEquipment} onChange={e => setInvenassetEquipment(e.target.value)}>
                          <option value="">{translation('invenasset_choose_equipment')}</option>
                          {invenassetOptions.equipments.map(e => <option key={e.id} value={e.id}>{[e.name, e.custom_id, e.warehouse].filter(Boolean).join(' · ')}</option>)}
                        </Select>
                      </Field>
                      <Field label={translation('invenasset_issue_type')}>
                        <Select disabled={formDisabled} value={invenassetType} onChange={e => setInvenassetType(e.target.value)}>
                          {invenassetOptions.issue_types.map(t => <option key={t.id} value={t.id}>{locale === 'es' ? t.name_es : t.name}</option>)}
                        </Select>
                      </Field>
                    </div>
                    <Field label={`${translation('assignee')}${invenassetOptions.assignees.find(a => String(a.id) === invenassetAssignee)?.matched ? ` · ✓ ${translation('invenasset_matched_user')}` : ''}`}>
                      <Select disabled={formDisabled} value={invenassetAssignee} onChange={e => setInvenassetAssignee(e.target.value)}>
                        <option value="">{translation('dont_assign')}</option>
                        {invenassetOptions.assignees.map(a => <option key={a.id} value={a.id}>{a.matched ? `✓ ${a.name}` : a.name}</option>)}
                      </Select>
                    </Field>
                  </>
                )}
              </>
            )}
            {!isInvenassetEquipment && !isInvenassetSupply && (
              <Field label={translation('assignee')}>
                <Select disabled={formDisabled} id={`new_f_assignee_${targetBrief.id}_${idSuffix}`} defaultValue={user.id}>
                  <option value="">{translation('dont_assign')}</option>
                  <optgroup label={translation('department_employees')}>
                    {leads.filter(u => !u.archived && u.department_id === targetBrief.department_id).map(u => (
                      <option key={u.id} value={u.id}>{u.name}</option>
                    ))}
                  </optgroup>
                  <optgroup label={translation('other_employees')}>
                    {leads.filter(u => !u.archived && u.department_id !== targetBrief.department_id).map(u => (
                      <option key={u.id} value={u.id}>{u.department ? `${u.name} - ${u.department}` : u.name}</option>
                    ))}
                  </optgroup>
                </Select>
              </Field>
            )}
          </>
        )}
      </div>
    );
  };
  
  return (
    <div className="daily-brief">
      <div className='db-header flex _1'>
        <div>
          <div className='flex _2'>
            <h1>{departments.find((dep) => dep.id === selectedDepartment)?.name ?? (selectedDepartment === user.department_id ? user.department : null) ?? "Daily work"} <span style={{ color: '#98A2B3' }}>— Daily Brief</span></h1>
            <div className='role'>{user?.role && capitalize(user?.role)}</div>
          </div>
          <div className='time'>{format(date, 'EEEE, MMMM dd, yyyy')} · {getGreeting()}, {user?.name}{updating && <span className='spinner-border brief-updating' role='status' aria-label={translation('updating')} />}</div>
        </div>
        <div className='flex _3'>
          <DatePicker className="picker input button-w" locale={false ? 'es' : undefined} selected={date} onChange={(d: Date | null) => d && setDate(d)} dateFormat={`${isToday(date) ? "'Today' · " : isYesterday(date) ? "'Yesterday' · " : ""}EEE, MMM dd`} maxDate={new Date()}></DatePicker>
          <div className='button-w video-guide-btn video' title={translation('video_guide')} aria-label={translation('video_guide')} onClick={() => setShowVideoGuide(true)}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
              <circle cx="8" cy="8" r="6.75" stroke="currentColor" strokeWidth="1.5"/>
              <path d="M6.5 5.3L11.1 8L6.5 10.7V5.3Z" fill="currentColor"/>
            </svg>
            <span className='video-guide-label'>{translation('video_guide')}</span>
          </div>
          {user && <TimeOffCover userId={user.id} onSaved={() => setReload(previous => previous + 1)} />}
          <div className='button-w email' onClick={() => {generateEmailHTML(briefs.find((b) => b.department_id === selectedDepartment))}} >{translation('copy_for_email')}</div>
          <div className={'button-w pdf' + (exportingPDF !== null ? ' d' : '')} aria-busy={exportingPDF === departmentBrief?.id} onClick={async () => {
            const targetBrief = briefs.find((b) => b.department_id === selectedDepartment);
            if (!targetBrief || exportingPDF !== null) return;
            setExportingPDF(targetBrief.id);
            try { await downloadPDF(targetBrief); } finally { setExportingPDF(null); }
          }}>{exportingPDF === departmentBrief?.id ? <span className='spinner-border brief-updating' role='status' aria-label={translation('updating')} /> : null}{translation('save_as_pdf')}</div>
          {canStart && user && !((departmentBrief?.duties ?? duties).some((d) => d.user_id === user.id && !d.ended_at)) && (<div className='button-w join-shift' onClick={() => {setPendingHandoff(null); setSelectedShift(""); setShowSelectShift(true)}}>{translation('start_duty')}</div>)}
        </div>
      </div>
      <div>
        {departmentsLoading ? (
          <div className="leads" style={{display: "flex", gap: "10px", alignItems: "center"}}>
            <div className='choose'>
              <span>{translation('choose_department')}</span>
            </div>
            <Loader block small className="brief-leads-skeleton" />
          </div>
        ) : departments_to_display.length > 0 && (
          <div className="leads" style={{display: departments_to_display.length > 0 ? "flex" : "none", gap: "10px"}}>
            <div className='choose'>
              <span>{translation('choose_department')}</span>
            </div>
            {departments_to_display.sort((a, b) => a.name.localeCompare(b.name)).map((d) => {
              return (
                <label className={'lead' + (selectedDepartment === d.id ? ' selected' : '')} key={d.id}>
                  <input type='radio' name='lead' checked={selectedDepartment === d.id} onChange={() => {setActiveBriefId(null); setSelectedDepartment(d.id); setFilters(prev => {return {...prev, duty: null, user_id: '', day_time: ""}})}} />
                  {d.name}
                </label>)
            })}
          </div>
        )}
        {!loading && (<div style={{display: 'flex', justifyContent: 'space-between'}}>
          <div className='duties-filter'>
            {(departmentBrief?.duties ?? duties).map((duty) => {
              return (
                <div
                  className={'duty-filter' + (filters.duty && filters.duty.user_id === duty.user_id ? " selected" : "")} 
                  key={`duty-filter-${duty.user_id}-${duty.shift_id}`} 
                  onClick={() => (setFilters(prev => {return {...prev, duty: duty}}))}
                >{duty.shift} · {!isToday(date) || duty.ended_at ? 'Closed' : 'Open'}</div>
              )})}
              <div className={!filters.duty ? " selected" : ""} onClick={() => { setFilters(prev => {return {...prev, duty: null}}) }} >All shifts</div>
          </div>
          <div className='opened-at'>
            {filters.duty && `Opened at ${format(new Date(filters.duty.started_at), 'hh:mm aa')} by ${leads && leads.find((user: User) => filters.duty && user.id === filters.duty.user_id)?.name} · auto-closes at midnight`}
          </div>
        </div>)}
        {loading ?
         (<div className='briefs brief-loading-skeleton' aria-busy='true'><Loader block /><Loader block small /><div className='brief-loading-columns'><Loader block /><div><Loader block /><Loader block /><Loader block /></div></div></div>)
         : (<div className='briefs'>
                <Modal
                  open={showVideoGuide}
                  onClose={() => setShowVideoGuide(false)}
                  title={translation('video_guide')}
                  footer={<Button variant="secondary" size="md" onClick={() => setShowVideoGuide(false)}>{translation('close')}</Button>}
                >
                  <div className={modalStyles.videoFrame}>
                    <iframe
                      src='https://www.youtube.com/embed/IKRbK0pwmCw?autoplay=1&rel=0'
                      title={translation('video_guide')}
                      allow='accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share'
                      allowFullScreen
                    />
                  </div>
                </Modal>
                <Modal
                  open={showSelectShift}
                  onClose={() => {setShowSelectShift(false); setPendingHandoff(null)}}
                  title={translation('join_shift_title')}
                  subtitle={translation('selecting_shift_is')}
                  footer={
                    <div className={modalStyles.footerBetween}>
                      {canAddShift ? (
                        <Button variant="ghost" size="sm" onClick={() => {setShowAddShift(true)}}>+ {translation('add_shift')}</Button>
                      ) : <span />}
                      <div className={modalStyles.inlineActions}>
                        <Button variant="secondary" size="md" onClick={() => {setShowSelectShift(false); setPendingHandoff(null)}}>{translation('cancel')}</Button>
                        <Button
                          variant="primary"
                          size="md"
                          disabled={selectedShift === ""}
                          onClick={() => {
                            if (selectedShift !== "") {
                              if (pendingHandoff) handoffBrief(pendingHandoff.brief, 'accept', pendingHandoff.handoff, Number(selectedShift));
                              else startMyBrief();
                            }
                          }}
                        >
                          {translation('confirm')}
                        </Button>
                      </div>
                    </div>
                  }
                >
                  <div className={modalStyles.stack}>
                    <div className={modalStyles.shiftList}>
                      {departmentShifts.map((s: Shift) => {
                        const selected = String(s.id) === String(selectedShift);
                        return (
                          <button
                            type="button"
                            key={s.id}
                            onClick={() => setSelectedShift(String(s.id))}
                            className={`${modalStyles.shiftOption} ${selected ? modalStyles.shiftOptionSelected : ''}`}
                          >
                            <span className={modalStyles.shiftRadio} />
                            <span className={modalStyles.shiftMeta}>
                              <span className={modalStyles.shiftName}>{s.name}</span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    <div className={modalStyles.infoBanner}>
                      <span>{translation('join_shift_note')}</span>
                    </div>
                  </div>
                </Modal>
                <Modal
                  open={showAddShift}
                  onClose={() => setShowAddShift(false)}
                  title={translation('addTitle')}
                  footer={
                    <div className={modalStyles.footerEnd}>
                      <Button variant="secondary" size="md" onClick={() => setShowAddShift(false)}>{translation('cancel')}</Button>
                      <Button variant="primary" size="md" disabled={!shiftFrom || !shiftTo} onClick={() => addShift()}>{translation('confirm')}</Button>
                    </div>
                  }
                >
                  <div className={modalStyles.rowTwo}>
                    <Field label={translation('from')}>
                      <Input type="time" value={shiftFrom} onChange={(e) => setShiftFrom(e.target.value)} required />
                    </Field>
                    <Field label={translation('to')}>
                      <Input type="time" value={shiftTo} onChange={(e) => setShiftTo(e.target.value)} required />
                    </Field>
                  </div>
                </Modal>
                <Modal
                  open={Boolean(coverModal)}
                  onClose={() => {
                    if (savingCover) return;
                    setCoverModal(null);
                    setCoveringFor('');
                  }}
                  title={translation('add_coverage')}
                  subtitle={coverModal?.driverName}
                  footer={
                    <div className={modalStyles.footerEnd}>
                      <Button
                        variant="secondary"
                        size="md"
                        disabled={savingCover}
                        onClick={() => {
                          setCoverModal(null);
                          setCoveringFor('');
                        }}
                      >
                        {translation('cancel')}
                      </Button>
                      <Button
                        variant="primary"
                        size="md"
                        disabled={!coveringFor || savingCover}
                        onClick={() => {
                          if (!coverModal || !coveringFor) return;
                          addCover(coverModal.brief, [{
                            id: safeUUID(),
                            driver_id: coverModal.driverId,
                            covering_for: coveringFor,
                            route_zone: '',
                            van: '',
                            stops: 0,
                            windows: '',
                          }]);
                        }}
                      >
                        {translation('confirm')}
                      </Button>
                    </div>
                  }
                >
                  {coverModal && (
                    <Field label={translation('covering_for')}>
                      <Select
                        disabled={savingCover}
                        value={coveringFor}
                        onChange={(e) => setCoveringFor(e.target.value)}
                      >
                        <option value="">{translation('select_driver')}</option>
                        <optgroup label={translation('department_employees')}>
                          {leads
                            .filter(u => !u.archived && u.id !== coverModal.driverId && u.department_id === coverModal.brief.department_id)
                            .sort((a, b) => a.name.localeCompare(b.name))
                            .map(u => <option key={u.id} value={u.name}>{u.name}</option>)}
                        </optgroup>
                        <optgroup label={translation('other_employees')}>
                          {leads
                            .filter(u => !u.archived && u.id !== coverModal.driverId && u.department_id !== coverModal.brief.department_id)
                            .sort((a, b) => a.name.localeCompare(b.name))
                            .map(u => <option key={u.id} value={u.name}>{u.department ? `${u.name} - ${u.department}` : u.name}</option>)}
                        </optgroup>
                      </Select>
                    </Field>
                  )}
                </Modal>
                <Modal
                  open={Boolean(decliningHandoff)}
                  onClose={() => {setDecliningHandoff(null); setDeclineReason("")}}
                  title={`${translation('decline_handoff')}?`}
                  footer={
                    <div className={modalStyles.footerEnd}>
                      <Button variant="secondary" size="md" onClick={() => {setDecliningHandoff(null); setDeclineReason("")}}>{translation('cancel')}</Button>
                      <Button
                        variant="danger"
                        size="md"
                        disabled={declineReason.trim() === ""}
                        onClick={() => {
                          if (decliningHandoff && declineReason.trim() !== "") {
                            handoffBrief(decliningHandoff.brief, 'decline', decliningHandoff.handoff, undefined, declineReason);
                          }
                        }}
                      >
                        {translation('confirm')}
                      </Button>
                    </div>
                  }
                >
                  <Field label={translation('reason')}>
                    <Textarea
                      value={declineReason}
                      onChange={(e) => setDeclineReason(e.target.value)}
                      placeholder={translation('decline_reason')}
                    />
                  </Field>
                </Modal>
                <Modal
                  open={Boolean(showAddReportFinding && findingBrief)}
                  onClose={() => {
                    if (savingFinding) return;
                    setShowAddReportFinding(false);
                    resetFindingForm();
                  }}
                  title={translation('add_finding_modal', {name: findingReport?.name?.trim() || ""})}
                  footer={
                    findingBrief ? (() => {
                      const disabled = isFindingSubmitDisabled(findingBrief);
                      return (
                        <div className={modalStyles.footerEnd}>
                          <Button
                            variant="secondary"
                            size="md"
                            disabled={savingFinding}
                            onClick={() => {
                              if (savingFinding) return;
                              setShowAddReportFinding(false);
                              resetFindingForm();
                            }}
                          >
                            {translation('cancel')}
                          </Button>
                          <Button
                            variant="primary"
                            size="md"
                            disabled={disabled}
                            onClick={() => submitFindingForm(findingBrief, 'modal', `Finding related to report "${findingReport?.name?.trim()}": `)}
                          >
                            {translation('add_finding')}
                          </Button>
                        </div>
                      );
                    })() : null
                  }
                >
                  {findingBrief && renderFindingFormFields(findingBrief, 'modal')}
                </Modal>

            {briefs.length == 0 || !user
              ? (<div></div>) 
              : briefs.map((b: SavedBrief, b_i) => {
                if (user){
                const duties = b.is_department_journal ? b.duties
                  : [{user_id: b.lead_id, name: b.lead_name, shift_id: b.shift_id, shift: b.shift, driving: b.driving, ended_at: null, handed_to: null}];
                const hasCoverage = Boolean(duties.some(d => !d.ended_at && d.driving) || (b.covered && b.covered.length > 0));
                const reports_sorted = [...b.reports].sort((a: Report, b: Report) => {
                  const dayTimeOrder = ['opening', 'midday', 'closing', 'ongoing'];

                  const dayTimeDiff = dayTimeOrder.indexOf(a.day_time) - dayTimeOrder.indexOf(b.day_time);

                  if (dayTimeDiff !== 0) return dayTimeDiff;

                  const toMinutes = (time: string) => {
                      const [hour, modifier] = time.split(' ');
                      let h = Number(hour);

                      if (modifier === 'PM' && h !== 12) h += 12;
                      if (modifier === 'AM' && h === 12) h = 0;

                      return h * 60;
                  };
                  if (a.check_before && b.check_before)
                    return toMinutes(a.check_before) - toMinutes(b.check_before);
                  else return 0
              });
                const pastDeadlineReports: Report[] = [];
                const pendingReports: Report[] = [];
                const unassignedReports: Report[] = [];
                const doneReports: Report[] = [];
                let pastDeadlineCount = 0;
                let pendingCount = 0;
                let unassignedCount = 0;
                let doneCount = 0;
                for (const r of reports_sorted) {
                  const passes = reportPassesFilter(r);
                  if (r.checked) {
                    doneReports.push(r);
                    if (passes) doneCount++;
                  } else if (!r.holder_id) {
                    unassignedReports.push(r);
                    if (passes) unassignedCount++;
                  } else if (isReportPastDeadline(r, b.date)) {
                    pastDeadlineReports.push(r);
                    if (passes) pastDeadlineCount++;
                  } else {
                    pendingReports.push(r);
                    if (passes) pendingCount++;
                  }
                }
                return (
                  <div className='brief' id={`b-${b.id}`} key={`b-${b.id}`}>
                    <Modal
                      open={Boolean(reportTransfer?.briefId === b.id && !readOnly(b))}
                      onClose={() => setReportTransfer(null)}
                      title={translation('transfer_report')}
                      subtitle={reportTransfer?.report.name}
                      footer={
                        <div className={modalStyles.footerEnd}>
                          <Button variant="secondary" size="md" disabled={reportTransfer ? savingReports.includes(reportTransfer.report.id) : false} onClick={() => setReportTransfer(null)}>{translation('cancel')}</Button>
                          <Button variant="primary" size="md" type="submit" form={`transfer-report-form-${b.id}`} disabled={reportTransfer ? savingReports.includes(reportTransfer.report.id) : false}>{translation('transfer_report')}</Button>
                        </div>
                      }
                    >
                      {reportTransfer && (
                        <form id={`transfer-report-form-${b.id}`} className={modalStyles.stack} onSubmit={async (event) => {
                          event.preventDefault();
                          const transferAt = new FormData(event.currentTarget).get('transfer_at');
                          if (await changeBrief(b, 'transfer', {report_id: reportTransfer.report.id, transfer_at: transferAt})) setReportTransfer(null);
                        }}>
                          <Field label={translation('date')}>
                            <Input name='transfer_at' type='date' required
                              min={format(addDays(parse(b.date, 'yyyy-MM-dd', new Date()), 1), 'yyyy-MM-dd')} />
                          </Field>
                        </form>
                      )}
                    </Modal>
                    <Modal
                      open={showSubmit?.briefId === b.id}
                      onClose={async () => {
                        if (showSubmit && await changeBrief(b, showSubmit.action, {report_id: showSubmit.reportId})) setShowSubmit(null);
                      }}
                      title={`${translation('submit_daily_brief')}?`}
                      footer={
                        showSubmit ? (
                          <div className={modalStyles.footerEnd}>
                            <Button variant="secondary" size="md" onClick={async () => {
                              if (await changeBrief(b, showSubmit.action, {report_id: showSubmit.reportId})) setShowSubmit(null);
                            }}>{translation(showSubmit.action === 'remove_transfer' ? 'cancel_submit_transfer' : 'cancel_submit')}</Button>
                            <Button
                              variant="primary"
                              size="md"
                              disabled={Boolean(submitErrors.pending.length || submitErrors.overdue.length)}
                              onClick={() => {if (!submitErrors.pending.length && !submitErrors.overdue.length) submitBrief(b)}}
                            >
                              {translation('submit_brief')}
                            </Button>
                          </div>
                        ) : null
                      }
                    >
                      {showSubmit && (
                        <div className={modalStyles.stack}>
                          {!submitErrors.pending.length && !submitErrors.overdue.length && (
                            <p className={modalStyles.modalBodyText}>{translation(b.reports.some(r => r.transfer_at) ? 'submit_transferred_reports' : 'submit_whole_day')}</p>
                          )}
                          <div className={modalStyles.warningBanner}>
                            <div>{translation('after_submission')} <strong>{translation('read_only')}</strong></div>
                            <div>{translation('freezed')}</div>
                            <div>{translation(showSubmit.action === 'remove_transfer' ? 'cancel_submit_transfer_notice' : 'cancel_submit_notice')}</div>
                          </div>
                          {submitErrors.pending.length > 0 && (
                            <div className={modalStyles.warningBanner}>
                              <strong>{translation('pending_reports')}</strong>
                              <ul className={modalStyles.reportList}>{submitErrors.pending.map(r => <li key={r.id}>{[r.name, capitalize(r.day_time), r.shift_name].filter(Boolean).join(', ')}</li>)}</ul>
                            </div>
                          )}
                          {submitErrors.overdue.length > 0 && (
                            <div className={modalStyles.dangerBanner}>
                              <strong>{translation('overdue_reports')}</strong>
                              <ul className={modalStyles.reportList}>{submitErrors.overdue.map(r => <li key={r.id}>{[r.name, capitalize(r.day_time), r.shift_name, r.check_before].filter(Boolean).join(', ')}</li>)}</ul>
                            </div>
                          )}
                        </div>
                      )}
                    </Modal>
                    <Modal
                      open={Boolean(handoffConfirm && handoffConfirm.briefId === b.id)}
                      onClose={() => setHandoffConfirm(null)}
                      title={handoffConfirm ? `${translation(handoffConfirm.reportsOnly ? 'transfer_reports' : handoffConfirm.isDirect ? 'transfer_shift' : 'handoff_daily_brief')}?` : ''}
                      footer={
                        handoffConfirm ? (
                          <div className={modalStyles.footerEnd}>
                            <Button variant="secondary" size="md" onClick={() => setHandoffConfirm(null)}>{translation('cancel')}</Button>
                            <Button
                              variant="primary"
                              size="md"
                              onClick={() => {
                                handoffBrief(
                                  b,
                                  handoffConfirm.isDirect ? 'direct_transfer' : 'request',
                                  undefined,
                                  handoffConfirm.shiftId,
                                  undefined,
                                  handoffConfirm.fromUserId,
                                  handoffConfirm.newLeadId,
                                  handoffConfirm.reason,
                                  handoffConfirm.notes,
                                  handoffConfirm.reportsOnly
                                );
                                setHandoffConfirm(null);
                              }}
                            >
                              {translation(handoffConfirm.isDirect ? 'confirm' : 'hand_off_this_brief')}
                            </Button>
                          </div>
                        ) : null
                      }
                    >
                      {handoffConfirm && (
                        <p className={modalStyles.modalBodyText}>{translation(handoffConfirm.reportsOnly ? 'transfer_reports_only' : handoffConfirm.isDirect ? 'transfer_immediate' : 'handoff_same_day')}</p>
                      )}
                    </Modal>
                    <Modal
                      open={showCallout}
                      onClose={() => setShowCallout(false)}
                      title={`${translation('call_out_report')} "${reportToCallout?.name ?? ''}"?`}
                      subtitle={translation('assign_another')}
                      footer={
                        <div className={modalStyles.footerEnd}>
                          <Button variant="secondary" size="md" onClick={() => setShowCallout(false)}>{translation('cancel')}</Button>
                          <Button
                            variant="primary"
                            size="md"
                            onClick={async () => {
                              if (reportToCallout && await changeBrief(b, 'reassign', {
                                report_id: reportToCallout.id,
                                holder_id: calloutHolderId === 'NULL' ? null : calloutHolderId
                              })) setShowCallout(false);
                            }}
                          >
                            {translation('confirm')}
                          </Button>
                        </div>
                      }
                    >
                      <Field label={translation('assignee')}>
                        <Select id='new_holder_id' value={calloutHolderId} onChange={(e) => setCalloutHolderId(e.target.value)}>
                          <option value="NULL">{translation('dont_assign')}</option>
                          {[true, false].map(local => (
                            <optgroup key={String(local)} label={translation(local ? 'department_employees' : 'other_employees')}>
                              {leads.filter(u => !u.archived && (u.permissions.update_brief || u.id === company?.main_admin_id)
                                && (u.department_id === b.department_id) === local)
                                .sort((a, b) => a.name.localeCompare(b.name)).map(u => (
                                  <option value={u.id} key={u.id}>{u.name}</option>
                                ))}
                            </optgroup>
                          ))}
                        </Select>
                      </Field>
                    </Modal>
                    <Modal
                      open={Boolean(invenassetStepModal && invenassetStepModal.brief.id === b.id)}
                      onClose={() => setInvenassetStepModal(null)}
                      title={translation('invenasset_complete_task')}
                      subtitle={invenassetStepModal?.report.name}
                      footer={
                        invenassetStepModal ? (
                          <div className={modalStyles.footerEnd}>
                            <Button variant="secondary" size="md" onClick={() => setInvenassetStepModal(null)}>{translation('cancel')}</Button>
                            <Button
                              variant="primary"
                              size="md"
                              disabled={savingReports.includes(invenassetStepModal.report.id)}
                              onClick={async () => {
                                if (savingReports.includes(invenassetStepModal.report.id)) return;
                                const modal = invenassetStepModal;
                                const steps = modal.report.external_payload?.steps ?? [];
                                const meterSteps = steps.filter(s => Number(s.meter_id) > 0);
                                for (const s of meterSteps) {
                                  const val = (modal.values[String(s.step_id)] ?? '').trim();
                                  if (!val || !Number.isFinite(Number(val))) {
                                    toast.error(translation('invenasset_enter_all_metrics'));
                                    return;
                                  }
                                }
                                const summary = meterSteps
                                  .map(s => `${s.meter_name || 'Metric'}: ${(modal.values[String(s.step_id)] ?? '').trim()}`)
                                  .join(', ');
                                const ok = await changeBrief(modal.brief, 'complete', {
                                  report_id: modal.report.id,
                                  text: summary,
                                  step_values: modal.values,
                                });
                                if (ok) setInvenassetStepModal(null);
                              }}
                            >
                              {translation('invenasset_confirm_complete')}
                            </Button>
                          </div>
                        ) : null
                      }
                    >
                      {invenassetStepModal && (
                        <div className={modalStyles.stack}>
                          <p className={modalStyles.modalBodyText}>{translation('invenasset_complete_description')}</p>
                          <div className={modalStyles.stepList}>
                            {(invenassetStepModal.report.external_payload?.steps ?? []).map((step, idx) => {
                              const sid = String(step.step_id);
                              const hasMeter = Number(step.meter_id) > 0;
                              return (
                                <div className={modalStyles.stepItem} key={`${sid}-${idx}`}>
                                  <label className={modalStyles.stepRow}>
                                    <input type='checkbox' checked readOnly />
                                    <span>{idx + 1}. {step.text || step.meter_name}</span>
                                  </label>
                                  {hasMeter && (
                                    <div className={modalStyles.stepMetric}>
                                      <span className={modalStyles.stepMetricLabel}>{step.meter_name || 'Metric'}:</span>
                                      <Input
                                        type='number'
                                        step='any'
                                        placeholder='Value'
                                        value={invenassetStepModal.values[sid] ?? ''}
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          setInvenassetStepModal(prev => prev ? ({
                                            ...prev,
                                            values: { ...prev.values, [sid]: val },
                                          }) : null);
                                        }}
                                      />
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </Modal>

                    
                    <div className='reports'>
                      <div className='flex'>
                        <div className='duties-filter'>
                          {[...leads].sort((a: User, b: User) => a.name.localeCompare(b.name)).filter((a: User) => a.department_id === b.department_id || b.reports.find((report_local: Report) => report_local.holder_id === a.id)).sort((a: User, b: User) => (b.id === user.id ? 1 : 0) - (a.id === user.id ? 1 : 0)).map((user_local: User) => {
                            if (user.archived !== true)
                            return (
                              <div className={filters.user_id === user_local.id ? "selected" : ""} key={`daily-brief-filters-filter-user-${user_local.id}`} onClick={() => {setFilters(prev => {return {...prev, user_id: user_local.id}})}}>{user_local.id === user.id ? 'My work' : user_local.name}{duties.find((d) => d.user_id === user_local.id) ? "" : " (inactive)"} · {briefs.flatMap((b) => b.reports.filter((r) => reportPassesFilter(r, undefined, undefined, user_local.id))).length}</div>
                            )})}
                          <div className={filters.user_id === '' ? "selected" : ""} onClick={() => {setFilters(prev => {return {...prev, user_id: ''}})}}>All work · {briefs.flatMap((b) => b.reports.filter((r) => reportPassesFilter(r, undefined, undefined, ''))).length}</div>
                        </div>
                      </div>
                      <div className='progress-container'>
                        <p>My work today</p>
                        <div className='info-count'>
                          <h1>Taken {b.reports.filter((r) => reportPassesFilter(r) && r.holder_id).length} · Done {b.reports.filter((r) => reportPassesFilter(r) && r.checked).length}</h1>
                          <div>· {b.reports.filter((r) => reportPassesFilter(r) && r.holder_id && !r.checked).length} in progress · {b.reports.filter((r) => reportPassesFilter(r) && !r.holder_id).length} not assigned</div>
                        </div>
                        <div className='progress-bar'>
                          {(() => {
                            let width = 0;
                            const filtered_reports = b.reports.filter((r) => reportPassesFilter(r));
                            width = filtered_reports.filter((r) => r.checked).length / filtered_reports.length;
                            if (filtered_reports.length === 0) width = 1;
                            return (<span style={{width: width * 100 + "%"}}></span>)
                          })()}
                        </div>
                      </div>
                      <div>
                        <div className='choose leads day-time'>
                          <span>DAY TIME</span>
                          <div className={'lead' + (filters.day_time === '' ? ' selected' : '')} onClick={() => setFilters((prev) => {return {...prev, day_time: ''}})} >Any time {briefs.flatMap((b) => b.reports.filter((r) => reportPassesFilter(r, ''))).length}</div>
                          <div className={'lead' + (filters.day_time === 'Ongoing' ? ' selected' : '')} onClick={() => setFilters((prev) => {return {...prev, day_time: 'Ongoing'}})}>Ongoing {briefs.flatMap((b) => b.reports.filter((r) => reportPassesFilter(r, 'ongoing'))).length}</div>
                          <div className={'lead' + (filters.day_time === 'Opening' ? ' selected' : '')} onClick={() => setFilters((prev) => {return {...prev, day_time: 'Opening'}})}>Opening {briefs.flatMap((b) => b.reports.filter((r) => reportPassesFilter(r, 'opening'))).length}</div>
                          <div className={'lead' + (filters.day_time === 'Midday' ? ' selected' : '')} onClick={() => setFilters((prev) => {return {...prev, day_time: 'Midday'}})}>Midday {briefs.flatMap((b) => b.reports.filter((r) => reportPassesFilter(r, 'midday'))).length}</div>
                          <div className={'lead' + (filters.day_time === 'Closing' ? ' selected' : '')} onClick={() => setFilters((prev) => {return {...prev, day_time: 'Closing'}})}>Closing {briefs.flatMap((b) => b.reports.filter((r) => reportPassesFilter(r, 'closing'))).length}</div>
                        </div>
                        <div className='reports-type-container-header'>
                          <div></div>
                          <div>REPORT</div>
                          <div>WHEN</div>
                          <div>SOURCE</div>
                          <div>ASSIGNEE</div>
                          <div>RESULT</div>
                        </div>
                        <div className='reports-type-container deadline'>
                          <label>
                            <input type="checkbox" />
                            <span>PAST DEADLINE</span>
                            <div>{pastDeadlineCount}</div>
                          </label>
                          <Reports 
                            reports_sorted={pastDeadlineReports}
                            b={b}
                            leads={leads}
                            manager={manager}
                            readOnly={readOnly}
                            getReportDeadlineProps={getReportDeadlineProps}
                            renderReportTitle={renderReportTitle}
                            renderReportSource={renderReportSource}
                            renderReportActions={renderReportActions}
                            renderReportStatus={renderReportStatus}
                            getReportMetricLabel={getReportMetricLabel}
                            reportPassesFilter={reportPassesFilter}
                            translation={translation}
                            setReportToCallout={setReportToCallout}
                            user={user}
                            savingReports={savingReports}
                            timezone={timezone}
                            noAccessReport={noAccessReport}
                            now={now}
                            updateReports={updateReports}
                            noAccessEdit={noAccessEdit}
                            addReportFinding={addReportFinding}
                            openInvenassetStepModal={openInvenassetStepModal}
                            briefTime={briefTime}
                            setShowCallout={(open) => { setCalloutHolderId('NULL'); setShowCallout(open); }} />
                          </div>
                        </div>
                        <div className='reports-type-container pending'>
                          <label>
                            <input type="checkbox" />
                            <span>PENDING</span>
                            <div>{pendingCount}</div>
                          </label>
                          <Reports
                            reports_sorted={pendingReports}
                            b={b}
                            leads={leads}
                            manager={manager}
                            readOnly={readOnly}
                            getReportDeadlineProps={getReportDeadlineProps}
                            renderReportTitle={renderReportTitle}
                            renderReportSource={renderReportSource}
                            renderReportActions={renderReportActions}
                            renderReportStatus={renderReportStatus}
                            getReportMetricLabel={getReportMetricLabel}
                            reportPassesFilter={reportPassesFilter}
                            translation={translation}
                            user={user}
                            savingReports={savingReports}
                            timezone={timezone}
                            noAccessReport={noAccessReport}
                            now={now}
                            updateReports={updateReports}
                            noAccessEdit={noAccessEdit}
                            addReportFinding={addReportFinding}
                            openInvenassetStepModal={openInvenassetStepModal}
                            briefTime={briefTime}
                            setReportToCallout={setReportToCallout}
                            setShowCallout={(open) => { setCalloutHolderId('NULL'); setShowCallout(open); }} />
                        </div>
                        <div className='reports-type-container unassigned'>
                          <label>
                            <input type="checkbox" />
                            <span>UNASSIGNED · TO DO</span>
                            <div>{unassignedCount} Free to take for your position</div>
                          </label>
                          <Reports
                            reports_sorted={unassignedReports}
                            b={b}
                            leads={leads}
                            manager={manager}
                            readOnly={readOnly}
                            getReportDeadlineProps={getReportDeadlineProps}
                            renderReportTitle={renderReportTitle}
                            renderReportSource={renderReportSource}
                            renderReportActions={renderReportActions}
                            renderReportStatus={renderReportStatus}
                            getReportMetricLabel={getReportMetricLabel}
                            reportPassesFilter={reportPassesFilter}
                            savingReports={savingReports}
                            timezone={timezone}
                            noAccessReport={noAccessReport}
                            now={now}
                            updateReports={updateReports}
                            noAccessEdit={noAccessEdit}
                            addReportFinding={addReportFinding}
                            openInvenassetStepModal={openInvenassetStepModal}
                            briefTime={briefTime}
                            translation={translation}
                            setReportToCallout={setReportToCallout}
                            user={user}
                            setShowCallout={(open) => { setCalloutHolderId('NULL'); setShowCallout(open); }} />
                      </div>
                      <div className='reports-type-container done'>
                        <label>
                          <input type="checkbox" />
                          <span>DONE</span>
                          <div>{doneCount}</div>
                        </label>
                        <Reports
                          reports_sorted={doneReports}
                          b={b}
                          leads={leads}
                          manager={manager}
                          readOnly={readOnly}
                          getReportDeadlineProps={getReportDeadlineProps}
                          renderReportTitle={renderReportTitle}
                          renderReportSource={renderReportSource}
                          renderReportActions={renderReportActions}
                          renderReportStatus={renderReportStatus}
                          savingReports={savingReports}
                          timezone={timezone}
                          noAccessReport={noAccessReport}
                          now={now}
                          updateReports={updateReports}
                          noAccessEdit={noAccessEdit}
                          addReportFinding={addReportFinding}
                          openInvenassetStepModal={openInvenassetStepModal}
                          briefTime={briefTime}
                          getReportMetricLabel={getReportMetricLabel}
                          reportPassesFilter={reportPassesFilter}
                          translation={translation}
                          setReportToCallout={setReportToCallout}
                          user={user}
                          setShowCallout={(open) => { setCalloutHolderId('NULL'); setShowCallout(open); }} />
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 10 }} className='findings-etc'>
                      {(duties.length > 0 || duties.find((d) => d.user_id === user.id) || hasCoverage || (!readOnly(b) && (b.handoffs.some(h => h.to_user_id === user.id) || !!b.closed_handoff))) && (<div className='shift-info'>
                      <div>
                        <h1>{translation('shift_info')}</h1>
                      </div>
                      <div>
                        <div className={modalStyles.dutyList}>
                          {duties.map((d) => {
                            const reports = b.reports.filter(r => r.holder_id === d.user_id);
                            const done = reports.filter(r => r.checked || r.transfer_at).length;
                            const pending = b.handoffs.find(h => h.from_user_id === d.user_id);
                            const canEditDutyShift = !readOnly(b) && !d.ended_at && (manager || (company?.leads_can_edit_schedule !== false && !noAccessEditShort(b) && d.user_id === user.id));
                            const canEditDriving = !readOnly(b) && !d.ended_at && (manager || (!noAccessEdit(b) && d.user_id === user.id));
                            const statusText = d.ended_at
                              ? translation('duty_transferred', {name: d.handed_to ?? ''})
                              : pending
                                ? translation('duty_awaiting', {name: pending.to_name})
                                : !reports.length
                                  ? translation('duty_pending')
                                  : reports.every(r => r.checked || r.transfer_at)
                                    ? translation('duty_completed')
                                    : translation('duty_in_progress');
                            const isCompleted = !d.ended_at && !pending && reports.length > 0 && reports.every(r => r.checked || r.transfer_at);
                            const statusVariantClass = d.ended_at || pending
                              ? modalStyles.dutyStatusWarning
                              : isCompleted
                                ? modalStyles.dutyStatusSuccess
                                : modalStyles.dutyStatusNeutral;

                            return (
                              <div key={d.user_id} className={modalStyles.dutyCard}>
                                <div className={modalStyles.dutyHeader}>
                                  <div className={modalStyles.dutyPerson}>
                                    <UserCircle round user_name={d.name} size={26} />
                                    <span className={modalStyles.dutyName}>
                                      {privateName(d.name)}
                                      {d.user_id === user.id ? ' (You)' : ''}
                                    </span>
                                  </div>
                                  <span className={`${modalStyles.dutyStatusBadge} ${statusVariantClass}`}>
                                    {statusText}
                                  </span>
                                </div>
                                <div className={modalStyles.dutyControls}>
                                  <Select
                                    className={`${modalStyles.dutyShiftSelect} ${!d.shift ? 'pulse-shift' : ''}`}
                                    disabled={!canEditDutyShift}
                                    value={d.shift_id ?? ''}
                                    aria-label={translation('shift')}
                                    onChange={(e) => {changeShift(b, e.target.value, d.user_id)}}
                                  >
                                    {shifts
                                      .filter((s: Shift) => (!s.archived && (!s.department_id || String(s.department_id) === String(b.department_id))) || Number(s.id) === d.shift_id)
                                      .map((s: Shift) => (
                                        <option key={s.id} value={s.id}>{s.name}</option>
                                      ))}
                                  </Select>
                                  <div className={modalStyles.dutyAssignment}>
                                    <Switch
                                      checked={d.driving}
                                      disabled={!canEditDriving}
                                      ariaLabel={translation('work_assignment')}
                                      onChange={(checked) => {
                                        void changeDrivingStatus(b, checked, d.user_id);
                                        if (checked) {
                                          setCoveringFor('');
                                          setCoverModal({ brief: b, driverId: d.user_id, driverName: d.name });
                                        }
                                      }}
                                    />
                                    <span className={modalStyles.dutyAssignmentLabel}>
                                      {d.driving ? translation('driving') : translation('floor')}
                                    </span>
                                  </div>
                                </div>
                                {(() => {
                                  const personCovers = (b.covered ?? []).filter(
                                    (route: Covered) => (route.driver_id ?? (!b.is_department_journal ? b.lead_id : '')) === d.user_id
                                  );
                                  const canEditCover = !readOnly(b) && !d.ended_at && (manager || (!noAccessEdit(b) && d.user_id === user.id));
                                  if (!personCovers.length && !(d.driving && canEditCover)) return null;
                                  return (
                                    <div className={modalStyles.dutyCoverRow}>
                                      {personCovers.map((route: Covered, route_i: number) => (
                                        <span key={route.id || `${d.user_id}_cover_${route_i}`} className={modalStyles.dutyCoverChip}>
                                          <span>{translation('covering_for')}: {privateName(route.covering_for)}</span>
                                          {canEditCover && (
                                            <button
                                              type="button"
                                              className={modalStyles.dutyCoverRemove}
                                              disabled={savingCover}
                                              aria-label={translation('cancel')}
                                              onClick={() => removeCover(b, route.id)}
                                            >
                                              ×
                                            </button>
                                          )}
                                        </span>
                                      ))}
                                      {d.driving && canEditCover && (
                                        <button
                                          type="button"
                                          className={modalStyles.dutyCoverBtn}
                                          disabled={savingCover}
                                          onClick={() => {
                                            setCoveringFor('');
                                            setCoverModal({ brief: b, driverId: d.user_id, driverName: d.name });
                                          }}
                                        >
                                          + {translation('add_coverage')}
                                        </button>
                                      )}
                                    </div>
                                  );
                                })()}
                                <div className={modalStyles.dutyProgress}>
                                  <div className={modalStyles.dutyProgressText}>
                                    {translation('personal_report_counts', {taken: reports.length, done})}
                                  </div>
                                  <div className='progress-bar' style={{width: '100%', margin: 0}}>
                                    <span style={{width: reports.length ? done / reports.length * 100 + '%' : '0%', backgroundColor: reports.length > 0 && done === reports.length ? '#059669' : undefined}}></span>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                        {duties.length === 0 && (
                          <div className='no-duty-block'>
                            {translation('no_active_shifts')}
                          </div>
                        )}
                      </div>
                      {(() => {
                        const myHandoffs = !readOnly(b) ? b.handoffs.filter(h => h.to_user_id === user.id) : [];
                        const closedHandoffBanner = !readOnly(b) && b.closed_handoff && !duties.some(d => d.user_id === user.id && !d.ended_at) ? (
                          <div style={{margin: '0 20px 16px', padding: '12px 16px', borderRadius: 8, backgroundColor: '#FEF3C7', border: '1px solid #F59E0B', color: '#92400E', fontSize: 14, fontWeight: 500}}>
                            {b.closed_handoff.transferred_by
                              ? translation('shift_closed_by_manager', {by: b.closed_handoff.transferred_by, to: b.closed_handoff.to_name})
                              : translation('shift_closed_handoff', {to: b.closed_handoff.to_name})}
                          </div>
                        ) : null;
                        if (myHandoffs.length > 0) {
                          return (
                            <>
                              {closedHandoffBanner}
                              <div style={{padding: '0 20px 20px', display: 'flex', flexDirection: 'column', gap: 10}}>
                                {myHandoffs.map(h => {
                                  const senderReports = b.reports.filter(r => r.holder_id === h.from_user_id && !r.transfer_at);
                                  const senderDone = senderReports.filter(r => r.checked).length;
                                  const defaultShift = String(h.from_shift_id ?? duties.find(d => d.user_id === h.from_user_id)?.shift_id ?? "");
                                  return (
                                    <div key={h.id} style={{display: 'flex', flexDirection: 'column', gap: 10}}>
                                      <div style={{fontSize: 14, fontWeight: 500, color: '#101828'}}>
                                        {translation('handoff_review', {name: h.from_name, done: senderDone, taken: senderReports.length})}
                                      </div>
                                      {h.reason && <div style={{fontSize: 13, color: '#667085'}}><strong>{translation('reason')}: </strong>{h.reason}</div>}
                                      {h.notes && <div style={{fontSize: 13, color: '#667085', whiteSpace: 'pre-wrap'}}><strong>{translation('notes')}: </strong>{h.notes}</div>}
                                      <div style={{display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10}}>
                                        <div className='button-d-bl' onClick={() => {
                                          setPendingHandoff({brief: b, handoff: h});
                                          setSelectedShift(defaultShift);
                                          setShowSelectShift(true);
                                        }}>{translation('accept_handoff')}</div>
                                        <div className='button-w-bl' onClick={() => {
                                          setDecliningHandoff({brief: b, handoff: h});
                                          setDeclineReason("");
                                        }}>{translation('decline_handoff')}</div>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </>
                          );
                        }
                        if (canStart && !duties.some(d => d.user_id === user.id && !d.ended_at)) {
                          return (
                            <>
                              {closedHandoffBanner}
                              
                            </>
                          );
                        }
                        return closedHandoffBanner;
                      })()}
                    </div>)}
                      <div className="findings">
                        <div>
                          <h1>{translation('findings')}</h1>
                          <div className={(!manager && noAccessEdit(b)) || readOnly(b) ? 'd button-w' : 'button-w'} onClick={() => {if ((manager || !noAccessEdit(b)) && !readOnly(b)) setShowAddFinding(true)}}>{translation('add_finding')}</div>
                        </div>
                        <div>{b.findings && b.findings?.length > 0 ? b.findings.map(f => {
                          const authorName = (f.user_id && leads.find((u: User) => u.id === f.user_id)?.name)
                            || (!b.is_department_journal ? (leads.find((u: User) => u.id === b.lead_id)?.name || b.lead_name) : '');
                          const assigneeName = f.assigned_to_user_id ? leads.find((u: User) => u.id === f.assigned_to_user_id)?.name : '';
                          const userLabel = authorName && assigneeName && assigneeName !== authorName
                            ? `${authorName} → ${assigneeName}`
                            : (authorName || assigneeName || '');
                          const supplyRequests = f.invenasset?.target === 'supply' && Array.isArray(f.invenasset.requests)
                            ? f.invenasset.requests
                            : [];
                          const supplyAutoSummary = f.invenasset?.target === 'supply'
                            ? `${f.invenasset.warehouse_name ? `${f.invenasset.warehouse_name}: ` : ''}${supplyRequests.map(rq => `${rq.product_name} (${rq.qty}${rq.unit ? ` ${rq.unit}` : ''})`).join(', ')}`
                            : '';
                          const showFindingText = !f.invenasset || f.invenasset.target !== 'supply'
                            || (Boolean(f.description?.trim()) && f.description.trim() !== supplyAutoSummary.trim());
                          return (
                            <div key={`finding_div_${f.id}`} id={`finding_div_${f.id}`} className={`finding ${f.type}-container`}>
                              <div style={{ flex: 1, minWidth: 0, paddingRight: 12 }}>
                                <div className={f.type}></div>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                  {showFindingText && <div>{f.description}</div>}
                                  {showFindingText && f.photo && f.photo.length > 0 && <div>
                                    <Gallery imgsURLs={f.photo} canDelete={false}></Gallery>
                                  </div>}
                                  {f.invenasset && (
                                    f.invenasset.target === 'supply' ? (
                                      <>
                                        <div style={{ fontSize: 12, color: '#6B7280' }}>
                                          InvenAsset · {translation('invenasset_target_supply')}
                                          {f.invenasset.warehouse_name ? ` · ${f.invenasset.warehouse_name}` : ''}
                                          {' · '}
                                          {translation(f.invenasset.status === 'Ordered' ? 'invenasset_supply_ordered' : 'invenasset_supply_requested')}
                                          {f.invenasset.resolved_at && ` · ${new Date(f.invenasset.resolved_at).toLocaleString(locale, {timeZone: timezone})}`}
                                        </div>
                                        {supplyRequests.map(rq => (
                                          <div key={rq.request_id} style={{ fontSize: 13, color: '#374151' }}>
                                            • {rq.product_name} — {rq.qty} {(rq.unit || '').trim() || 'pcs'}
                                          </div>
                                        ))}
                                      </>
                                    ) : (
                                      <div style={{ fontSize: 12, color: '#6B7280' }}>
                                        InvenAsset · {f.invenasset.equipment_name} · {translation(f.invenasset.status === 'Resolved' ? 'invenasset_resolved' : 'invenasset_open')}
                                        {f.invenasset.resolved_at && ` · ${new Date(f.invenasset.resolved_at).toLocaleString(locale, {timeZone: timezone})}`}
                                      </div>
                                    )
                                  )}
                                </div>
                              </div>
                              <div>{[userLabel, f.created_at && briefTime.format(new Date(f.created_at))].filter(Boolean).join(', ')}</div>
                            </div>
                          );
                        }) : (!showAddFinding ? <h3>{translation('no_findings_yet')}</h3> : null)}
                          {showAddFinding && (
                            <div className={modalStyles.inlineCard} id='add-finding'>
                              {renderFindingFormFields(b, 'inline')}
                              <div className={modalStyles.inlineActions}>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={savingFinding}
                                  onClick={() => {
                                    if (savingFinding) return;
                                    setShowAddFinding(false);
                                    resetFindingForm();
                                  }}
                                >
                                  {translation('cancel')}
                                </Button>
                                <Button
                                  variant="primary"
                                  size="sm"
                                  disabled={isFindingSubmitDisabled(b)}
                                  onClick={() => submitFindingForm(b, 'inline')}
                                >
                                  {translation('add_finding')}
                                </Button>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                      <div className='tasks'>
                        <div>
                          <h1>{translation('tasks')}</h1>
                          <div className={(!manager && noAccessEdit(b)) || readOnly(b) ? 'd button-w' : 'button-w'} onClick={() => {if((manager || !noAccessEdit(b)) && !readOnly(b)) { setEditingTask(null); setShowAddTask(b.id); }}}>+ {translation('add_task')}</div>
                        </div>
                        <div>
                          {b.tasks && b.tasks?.length > 0 ? b.tasks.map(t => (
                            editingTask?.id === t.id ? (
                              <div className={modalStyles.inlineCard} key={`edit_${t.id}`} style={{ marginTop: 4, marginBottom: 8 }}>
                                {editingTask.confirmingDelete && (
                                  <div className={modalStyles.dangerBanner}>{translation('confirm_delete_task')}</div>
                                )}
                                <Field label={translation('task_name')}>
                                  <Textarea
                                    disabled={Boolean(editingTask.confirmingDelete) || (!manager && noAccessEdit(b)) || readOnly(b)}
                                    value={editingTask.text}
                                    onChange={(e) => setEditingTask(prev => prev ? { ...prev, text: e.target.value } : prev)}
                                    placeholder={translation('task_description')}
                                  />
                                </Field>
                                <Field label={translation('action')}>
                                  <Select
                                    disabled={Boolean(editingTask.confirmingDelete) || (!manager && noAccessEdit(b)) || readOnly(b)}
                                    value={editingTask.taskType}
                                    onChange={(e) => setEditingTask(prev => prev ? { ...prev, taskType: e.target.value } : prev)}
                                  >
                                    <option value='Report follow-up'>{translation('report_follow_up')}</option>
                                    <option value='Site visit'>{translation('site_visit')}</option>
                                    <option value='Shop / vehicle'>{translation('shop_vehicle')}</option>
                                    <option value='Admin'>{translation('admin')}</option>
                                    <option value='Other'>{translation('other')}</option>
                                  </Select>
                                </Field>
                                {editingTask.confirmingDelete ? (
                                  <div className={modalStyles.inlineActions}>
                                    <Button
                                      variant="secondary"
                                      size="sm"
                                      onClick={() => setEditingTask(prev => prev ? { ...prev, confirmingDelete: false } : prev)}
                                    >
                                      {translation('cancel')}
                                    </Button>
                                    <Button
                                      variant="danger"
                                      size="sm"
                                      onClick={() => deleteTask(b, t.id)}
                                    >
                                      {translation('delete_task')}
                                    </Button>
                                  </div>
                                ) : (
                                  <div className={modalStyles.footerBetween}>
                                    <Button
                                      variant="danger"
                                      size="sm"
                                      disabled={(!manager && noAccessEdit(b)) || readOnly(b)}
                                      onClick={() => setEditingTask(prev => prev ? { ...prev, confirmingDelete: true } : prev)}
                                    >
                                      {translation('delete_task')}
                                    </Button>
                                    <div className={modalStyles.inlineActions}>
                                      <Button
                                        variant="secondary"
                                        size="sm"
                                        onClick={() => setEditingTask(null)}
                                      >
                                        {translation('cancel')}
                                      </Button>
                                      <Button
                                        variant="primary"
                                        size="sm"
                                        disabled={!editingTask.text.trim() || (!manager && noAccessEdit(b)) || readOnly(b)}
                                        onClick={async () => {
                                          const ok = await changeTask(b, {
                                            ...t,
                                            text: editingTask.text,
                                            task_type: editingTask.taskType,
                                          });
                                          if (ok) setEditingTask(null);
                                        }}
                                      >
                                        {translation('save_task')}
                                      </Button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            ) : (
                            <label key={`task_label_${t.id || safeUUID()}`} id={`task_label_${t.id || safeUUID()}`} className={(!manager && noAccessEdit(b)) || readOnly(b) ? 'task d' : 'task'}>
                              <input key={`${t.id}-task-input`} type='checkbox' checked={t.checked ?? false} disabled={(!manager && noAccessEdit(b)) || readOnly(b)} onChange={() => { if ((manager || !noAccessEdit(b)) && !readOnly(b)) changeTask(b, {
                                    ...t,
                                    checked: !(t.checked ?? false),
                                  });
                                }}/>
                              <div data-img={t.roll_to_next_brief === true ? "roll-next-brief" : "do-not-roll-next-brief"} className={(!manager && noAccessEdit(b)) || readOnly(b) ? 'd' : ''} onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                if ((manager || !noAccessEdit(b)) && !readOnly(b)) changeTask(b, {
                                  ...t,
                                  roll_to_next_brief: !t.roll_to_next_brief
                                });
                              }}></div>
                              <div key={`${t.id}-task-text`}>{t.text}</div>
                              <div key={`${t.id}-task-type`} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                                <span>
                                  {t.task_type}
                                  {t.author_name ? <> · {translation.rich('task_created_by', { name: t.author_name, privateName })}</> : null}
                                </span>
                                {!readOnly(b) && (manager || (!noAccessEdit(b) && t.user_id === user.id)) && (
                                  <span className={modalStyles.taskActions} onClick={(e) => { e.preventDefault(); e.stopPropagation(); }}>
                                    <Button
                                      variant="ghost"
                                      size="iconSm"
                                      title={translation('edit_task')}
                                      aria-label={translation('edit_task')}
                                      onClick={(e) => {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        setShowAddTask(null);
                                        setEditingTask({
                                          id: t.id,
                                          text: t.text,
                                          taskType: t.task_type || 'Report follow-up',
                                          confirmingDelete: false,
                                        });
                                      }}
                                    >
                                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                        <path d="M12 20h9" />
                                        <path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                                      </svg>
                                    </Button>
                                  </span>
                                )}
                              </div>
                            </label>)
                          )) : (showAddTask !== b.id ? <h3>{translation('no_tasks_yet')}</h3> : null)
                          }
                          {showAddTask === b.id && (
                            <div className={modalStyles.inlineCard} key={`new-${b.id}`}>
                              <Field label={translation('task_name')}>
                                <Textarea
                                  disabled={(!manager && noAccessEdit(b)) || readOnly(b)}
                                  id={`new_t_name_${b.id}`}
                                  placeholder={translation('task_description')}
                                />
                              </Field>
                              <Field label={translation('action')}>
                                <Select
                                  disabled={(!manager && noAccessEdit(b)) || readOnly(b)}
                                  id={`new_t_type_${b.id}`}
                                  defaultValue='Report follow-up'
                                >
                                  <option value='Report follow-up'>{translation('report_follow_up')}</option>
                                  <option value='Site visit'>{translation('site_visit')}</option>
                                  <option value='Shop / vehicle'>{translation('shop_vehicle')}</option>
                                  <option value='Admin'>{translation('admin')}</option>
                                  <option value='Other'>{translation('other')}</option>
                                </Select>
                              </Field>
                              <div className={modalStyles.inlineActions}>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => setShowAddTask(null)}
                                >
                                  {translation('cancel')}
                                </Button>
                                <Button
                                  variant="primary"
                                  size="sm"
                                  disabled={(!manager && noAccessEdit(b)) || readOnly(b)}
                                  onClick={() => {
                                    const text = (document.getElementById(`new_t_name_${b.id}`) as HTMLTextAreaElement)?.value || '';
                                    const taskType = (document.getElementById(`new_t_type_${b.id}`) as HTMLSelectElement)?.value || '';
                                    const custom_id = safeUUID();
                                    addTask(b, {
                                      id: custom_id,
                                      custom_id: custom_id,
                                      task_type: taskType,
                                      text,
                                    });
                                  }}
                                >
                                  {translation('add_task')}
                                </Button>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                                          {(manager || (user.permissions.update_brief && user.permissions.handoff_brief)) && (() => {
                      const dutyUserIds = b.duties.filter(d => !d.ended_at).map(d => d.user_id);
                      const reportUserIds = b.reports.filter(r => r.holder_id && !r.checked && !r.transfer_at).map(r => r.holder_id as string);
                      const userOnDuty = b.duties.some(d => d.user_id === user.id && !d.ended_at);
                      const candidateIds = Array.from(new Set([
                        ...(userOnDuty || reportUserIds.includes(user.id) ? [user.id] : []),
                        ...dutyUserIds,
                        ...reportUserIds
                      ]));
                      if (candidateIds.length === 0) candidateIds.push(user.id);

                      const currentFromId = handoffFrom[b.id] || (candidateIds.includes(user.id) ? user.id : candidateIds[0] || user.id);
                      const isSenderOnDuty = b.duties.some(d => d.user_id === currentFromId && !d.ended_at);
                      const isDirect = manager && (currentFromId !== user.id || !isSenderOnDuty);

                      return (
                        <div className="handoff">
                          <h1>{translation('handoff')}</h1>
                          <div>
                            <div>
                              {manager && (
                                <div>
                                  <span>{translation('transfer_from')}</span>
                                  <select
                                    id={`handoff_from_${b.id}`}
                                    className={noAccessHandoff(b) ? 'd' : ''}
                                    disabled={noAccessHandoff(b)}
                                    value={currentFromId}
                                    onChange={(e) => setHandoffFrom(prev => ({...prev, [b.id]: e.target.value}))}
                                  >
                                    {candidateIds.map(uid => {
                                      const u = leads.find(l => l.id === uid) || (uid === user.id ? user : null);
                                      const name = u?.name || uid;
                                      const count = b.reports.filter(r => r.holder_id === uid && !r.checked && !r.transfer_at).length;
                                      return (
                                        <option value={uid} key={uid}>
                                          {uid === user.id ? `${name} (${translation('myself')})` : `${name} (${count} reports)`}
                                        </option>
                                      );
                                    })}
                                  </select>
                                </div>
                              )}
                              {(() => {
                                const eligibleRecipients = leads.filter(u => !u.archived && u.id !== currentFromId && (u.id === company?.main_admin_id
                                  || u.permissions.reasign_reports || (u.permissions.update_brief
                                    && (u.permissions.handoff_brief || u.permissions.see_all_briefs))));
                                const defaultRecipient = eligibleRecipients.filter(u => u.department_id === b.department_id).sort((a, b) => a.name.localeCompare(b.name))[0]
                                  || eligibleRecipients.sort((a, b) => a.name.localeCompare(b.name))[0];
                                const currentToId = handoffTo[b.id] || defaultRecipient?.id || '';
                                const isRecipientOnDuty = b.duties.some(d => d.user_id === currentToId && !d.ended_at);
                                const isHandoffDisabled = noAccessHandoff(b) || (isDirect && !isRecipientOnDuty && !handoffShift[b.id]);

                                return (
                                  <>
                                    <div>
                                      <span>{translation('recipient')}</span>
                                      <select
                                        id={`handoff_to_${b.id}`}
                                        className={noAccessHandoff(b) ? 'd' : ''}
                                        disabled={noAccessHandoff(b)}
                                        value={currentToId}
                                        onChange={(e) => setHandoffTo(prev => ({...prev, [b.id]: e.target.value}))}
                                      >
                                        {[true, false].map(local => {
                                          const group = eligibleRecipients
                                            .filter(u => (u.department_id === b.department_id) === local)
                                            .sort((a, b) => a.name.localeCompare(b.name));
                                          if (!group.length) return null;
                                          return (
                                            <optgroup key={String(local)} label={translation(local ? 'department_employees' : 'other_employees')}>
                                              {group.map(u => <option value={u.id} key={u.id}>{u.name}</option>)}
                                            </optgroup>
                                          );
                                        })}
                                      </select>
                                    </div>
                                    {isDirect && (
                                      <div>
                                        <span>{translation('shift')}</span>
                                        <select
                                          id={`handoff_shift_${b.id}`}
                                          className={noAccessHandoff(b) ? 'd' : ''}
                                          disabled={noAccessHandoff(b)}
                                          value={handoffShift[b.id] ?? ''}
                                          onChange={(e) => setHandoffShift(prev => ({...prev, [b.id]: e.target.value}))}
                                        >
                                          <option value="">{translation(!isSenderOnDuty && !isRecipientOnDuty ? 'do_not_start_duty' : isRecipientOnDuty ? 'select_shift_optional' : 'select_shift')}</option>
                                          {shifts.filter(s => !s.archived && (!s.department_id || String(s.department_id) === String(b.department_id))).map(s => (
                                            <option key={s.id} value={s.id}>{s.name}</option>
                                          ))}
                                        </select>
                                      </div>
                                    )}
                                    <div>
                                      <span>{translation('reason')}</span>
                                      <input className={noAccessHandoff(b) ? 'd' : ''} id={`handoff_reason_${b.id}`} disabled={noAccessHandoff(b)} type='text' placeholder={translation('reason')}></input>
                                    </div>
                                  </>
                                );
                              })()}
                            </div>
                            <div>
                              <span>{translation('notes')}</span>
                              <textarea className={noAccessHandoff(b) ? 'd' : ''} disabled={noAccessHandoff(b)} id={`handoff_notes_${b.id}`} placeholder={translation('anything_the_next_lead_needs_to_know')}></textarea>
                            </div>
                            {(() => {
                              const eligibleRecipients = leads.filter(u => !u.archived && u.id !== currentFromId && (u.id === company?.main_admin_id
                                || u.permissions.reasign_reports || (u.permissions.update_brief
                                  && (u.permissions.handoff_brief || u.permissions.see_all_briefs))));
                              const defaultRecipient = eligibleRecipients.filter(u => u.department_id === b.department_id).sort((a, b) => a.name.localeCompare(b.name))[0]
                                || eligibleRecipients.sort((a, b) => a.name.localeCompare(b.name))[0];
                              const currentToId = handoffTo[b.id] || defaultRecipient?.id || '';
                              const isRecipientOnDuty = b.duties.some(d => d.user_id === currentToId && !d.ended_at);
                              const reportsOnly = isDirect && !isSenderOnDuty && !isRecipientOnDuty && !handoffShift[b.id];
                              const isHandoffDisabled = noAccessHandoff(b) || (isDirect && !reportsOnly && !isRecipientOnDuty && !handoffShift[b.id]);

                              return (
                                <input
                                  className={isHandoffDisabled ? 'button-d-bl-sm tg d' : 'button-d-bl-sm tg'}
                                  type="button"
                                  disabled={isHandoffDisabled}
                                  value={translation(reportsOnly ? 'transfer_reports' : isDirect ? 'transfer_shift' : 'complete_handoff')}
                                  onClick={() => {
                                    if (isHandoffDisabled) return;
                                    const reasonInput = document.getElementById(`handoff_reason_${b.id}`) as HTMLInputElement;
                                    const notesInput = document.getElementById(`handoff_notes_${b.id}`) as HTMLTextAreaElement;
                                    const shiftVal = handoffShift[b.id];
                                    setHandoffConfirm({
                                      briefId: b.id,
                                      departmentId: b.department_id,
                                      fromUserId: currentFromId,
                                      newLeadId: currentToId,
                                      shiftId: shiftVal ? Number(shiftVal) : undefined,
                                      reason: reasonInput?.value || '',
                                      notes: notesInput?.value || '',
                                      isDirect,
                                      reportsOnly
                                    });
                                  }}
                                />
                              );
                            })()}
                          </div>
                        </div>
                      );
                    })()}
                    {(() => {
                      const userReports = b.reports.filter((r) => r.holder_id === user.id)
                      if (duties.find((d) => d.user_id === user.id)?.ended_at) return (<div></div>)
                      if (userReports.filter((r) => !r.checked).length > 0)
                        return (
                          <div className='handoff cant-submit-shift'>
                            <h1>Before your brief is submitted</h1>
                            <div>
                              <p className='round-red'>{userReports.filter((r) => !r.checked).length} reports still to do</p>
                              <p className='round-orange'>Your brief submits automatically when your last report is done · the shift auto-closes at midnight</p>
                            </div>
                            <span>Hand it off, or carry it over to tomorrow with a reason — your manager is notified. (pending confirmation)</span>
                          </div>
                        )
                      return null;
                    })()}
                    </div>
                  </div>
                )
              }
            })}
          </div>)
        }
      </div>
    </div>
  );
}