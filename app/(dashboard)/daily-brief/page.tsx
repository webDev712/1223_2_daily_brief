'use client';

import { useDate } from '../../src/components/DateContext';
import Loader from '../../src/components/Loader';
import { useEffect, useState, useRef } from 'react';
import getColorsFromName from '@/lib/color';
import { addDays, format, parse } from "date-fns";
import { toast } from 'sonner';
import { Company, Covered, Report, SavedBrief, Shift, User, IdName, DailyLogRow, Department, Finding } from '@/lib/types';
import './page.css'
import DatePicker from 'react-datepicker';
import 'react-datepicker/dist/react-datepicker.css';
import { enUS, es } from 'date-fns/locale';
import { downloadPDF, generateEmailHTML } from '@/lib/documents';
import SmallLoader from '@/app/src/components/SmallLoader';
import { useSearchParams } from 'next/navigation';
import { randomInt } from 'crypto';
import capitalize from '@/lib/text';
import UserCircle from '@/app/src/components/UserCircle';
import ImageUploader from '@/app/src/components/ImageUploader';
import isBlobLink, { getImageUrl } from '@/lib/img';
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


export default function DailyBrief() {
  const showLegacyBriefControls = false;
  const [user, setUser] = useState<User | null>(null);
  const { date, setDate, today: todayString, timezone, now } = useDate();
  const locale = useLocale();
  const briefTime = new Intl.DateTimeFormat(locale, { timeZone: timezone, hour: 'numeric', minute: '2-digit' });
  const transferDate = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', dateStyle: 'medium' });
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
  const [showAddCover, setShowAddCover] = useState(false)
  const [showCallout, setShowCallout] = useState(false)
  const [showVideoGuide, setShowVideoGuide] = useState(false)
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
  const findingTextareaRef = useRef<HTMLTextAreaElement>(null)

  const changeBrief = (b: SavedBrief, action: string, values: Record<string, unknown> = {}) => {
    const reportId = ['complete', 'undo', 'transfer', 'remove_transfer'].includes(action) ? Number(values.report_id) : null;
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
      } catch {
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
    if (await changeBrief(b, 'add_cover', {cover: covered[covered.length - 1]})) setShowAddCover(false);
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
    await changeBrief(b, 'task', {task: changes});
  };

  const addTask = async (b: SavedBrief, task: any) => {
    if (await changeBrief(b, 'add_task', {task})) setShowAddTask(false);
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
      setBriefs((briefs: SavedBrief[]) => briefs.map(brief => brief.id === b.id
        ? {...brief, reports: brief.reports.map(report => report.id === r.id ? {...report, text: r.text} : report)}
        : brief));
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
  const [briefs, setRealBriefs] = useState<SavedBrief[]>([])
  const [allBriefs, setAllBriefs] = useState<SavedBrief[]>([])
  const dateString = format(date, "yyyy-MM-dd");
  const setBriefs = (b: any, load=false) => { setRealBriefs(b) }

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
  if (!findingFormOpen || !isInvenassetEquipment) return;
  const controller = new AbortController();
    setInvenassetLoading(true);
    setInvenassetError('');
    fetch('/api/integrations/invenasset/options', {signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]), cache: 'no-store'})
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error);
        setInvenassetOptions(data);
      }).catch(error => {
        if (!controller.signal.aborted) {
          setInvenassetOptions(null);
          if (error.message === 'invenasset_not_connected') {
            setInvenassetConnected(false);
            setInvenassetTarget('');
          } else {
            setInvenassetError('invenasset_unavailable');
          }
        }
      }).finally(() => {if (!controller.signal.aborted) setInvenassetLoading(false)});
    return () => controller.abort();
  }, [showAddFinding, isInvenassetEquipment]);
  useEffect(() => {
  if (!findingFormOpen || !isInvenassetSupply) return;
    const controller = new AbortController();
    setInvenassetSupplyLoading(true);
    setInvenassetSupplyError('');
    fetch('/api/integrations/invenasset/options?target=supply', {signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]), cache: 'no-store'})
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error);
        setInvenassetSupplyOptions(data);
        if (Array.isArray(data.warehouses) && data.warehouses.length > 0) {
          setInvenassetSupplyWarehouse(prev => prev && data.warehouses.some((w: InvenassetSupplyWarehouseOption) => String(w.id) === prev) ? prev : String(data.warehouses[0].id));
        }
      }).catch(error => {
        if (!controller.signal.aborted) {
          setInvenassetSupplyOptions(null);
          if (error.message === 'invenasset_not_connected') {
            setInvenassetConnected(false);
            setInvenassetTarget('');
          } else {
            setInvenassetSupplyError('invenasset_unavailable');
          }
        }
      }).finally(() => {if (!controller.signal.aborted) setInvenassetSupplyLoading(false)});
    return () => controller.abort();
  }, [findingFormOpen, isInvenassetSupply]);
  const [showAddTask, setShowAddTask] = useState(false)
  const [shifts, setShifts] = useState<Shift[]>([])
  const [selectedDepartment, setSelectedDepartment] = useState<string | null>(null)
  const [departments, setDepartments] = useState<Department[]>([])
  const [company, setCompany] = useState<Company>();
  const translation = useTranslations('DailyBrief');
  const getReportDeadlineProps = (r: Report, b: SavedBrief, baseClass: string) => {
    const delayMinutes = r.transfer_at ? 0 : getDeadlineDelayMinutes(
      r.check_before,
      timezone,
      r.timestamp ? new Date(r.timestamp) : now,
      b.date
    );
    const group = r.checked || r.transfer_at ? 'done'
      : b.handoffs.some(h => h.from_user_id === r.holder_id) ? 'awaiting'
      : delayMinutes > 0 ? 'overdue' : !r.holder_id ? 'unassigned' : 'pending';
    const statusClass = delayMinutes <= 0 ? '' : delayMinutes < 60 ? 'orange-background' : 'red-background';
    return {
      className: `${baseClass} ${statusClass}`,
      'data-report-group': group,
      hidden: collapsedGroups[`${b.id}-${group}`] ?? group === 'done',
      'data-deadline-label': delayMinutes > 0 ? translation('past_deadline_by', { delay: formatDeadlineDelay(delayMinutes) }) : undefined,
    };
  };
  const renderReportSource = (r: Report) => r.external_source === 'invenasset' ? 'Invenasset' : r.source;
  const getInvenassetDueInfo = (r: Report, briefDate: string) => {
    if (r.external_source !== 'invenasset') return null;
    const schedTs = Number(r.external_payload?.schedule_date ?? 0);
    if (!Number.isFinite(schedTs) || schedTs <= 0) return null;
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(schedTs * 1000));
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
    const formattedDate = new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(new Date(`${dueYmd}T12:00:00Z`));
    return { formattedDate, overdueDays };
  };
  const renderReportTitle = (r: Report, b: SavedBrief) => {
    const dueInfo = getInvenassetDueInfo(r, b.date);
    return (
      <div>
        <div>{r.name}</div>
        {showLegacyBriefControls && r.transferred_from && <small className="text-muted d-block">{translation('report_transferred_from', {date: transferDate.format(new Date(r.transferred_from))})}</small>}
        {showLegacyBriefControls && dueInfo && <div className="invenasset-task-meta">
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
      <button type="button" className="report-action report-action-finding" title={translation('report_finding')} aria-label={translation('report_finding')} disabled={noAccessEdit(b)} onClick={() => addReportFinding(r, b)}>
        <img src="/brief-finding.svg" width={40} height={40} alt="" />
      </button>
      {showLegacyBriefControls && !r.transfer_at && canRescheduleReport(r, b) && (
        <button type="button" className="report-action report-action-reschedule" title={translation('transfer_report')} aria-label={translation('transfer_report')} disabled={savingReports.includes(r.id)}
          onClick={() => setReportTransfer({briefId: b.id, report: r})}><span aria-hidden="true" /></button>
      )}
    </div>
  );

  const renderReportStatus = (r: Report, b: SavedBrief) => r.transfer_at ? (
    <div className="report-rescheduled">
      <span>{translation('report_transferred_to', {date: transferDate.format(new Date(r.transfer_at))})}</span>
      {showLegacyBriefControls && canRescheduleReport(r, b) && (
        <button type="button" aria-label={translation('remove_report_transfer')} title={translation('remove_report_transfer')}
          disabled={savingReports.includes(r.id)} onClick={() => void changeBrief(b, 'remove_transfer', {report_id: r.id})}>×</button>
      )}
    </div>
  ) : (
    <span className={r.timestamp ? translation('done') : translation('pending')}>{r.timestamp ? briefTime.format(new Date(r.timestamp)) : b.freezed === true ? 'Not Done' : 'Pending'}</span>
  );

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
  

  const addShift = async () => {
    setLoading(true);
      const shift_res = await fetch('/api/shift', {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({name: `${formatTime12Hour(shiftFrom)} - ${formatTime12Hour(shiftTo)}`})
    })
    if (!shift_res.ok) {
      console.log("Error while sending shift data.");
      setLoading(false)
      return;
    }
    const data: {shift: Shift} = await shift_res.json();
    setShifts(prev => sortShifts([...prev, data.shift]));
    setShowAddShift(false);
    setReload(prev => prev + 1);
    
    toast.success(translation('shiftAdded', { name: `${formatTime12Hour(shiftFrom)} - ${formatTime12Hour(shiftTo)}` }))
    
    setLoading(false);
  }
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [filters, setFilters] = useState({
    user_id: '',
    day_time: '',
  })
  useEffect(() => {
    setActiveBriefId(param_brief_id);
  }, [param_brief_id]);
  
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    if (!loading && param_finding_id && briefs.length > 0) {
      setTimeout(() => scrollToElement(`finding_div_${param_finding_id}`), 150);
    }
  }, [loading, param_finding_id, briefs.length]);
  useEffect(() => {
    async function load() {
      try {
        const me_res = await fetch("/api/me");
        const me_user = await me_res.json();
        setUser(me_user);
        if (!(me_user.id === me_user.main_admin_id || me_user.permissions.reasign_reports === true || (me_user.permissions.see_all_briefs === true && me_user.permissions.update_brief === true))) setFilters(previous => ({...previous, user_id: me_user.id}));
        const users_res = await fetch("/api/users");
        const leads_data = await users_res.json();
        setLeads(leads_data);
        const company_res = await fetch("/api/company");
        const company_data = await company_res.json();
        setCompany(company_data[0]);
        setInvenassetConnected(company_data[0]?.invenasset_connected === true);
        const departments_res = await fetch(`/api/departments?date=${dateString}`);
        const departments_data = (await departments_res.json()).filter((d: Department) => d.is_main);
        setDepartments(departments_data);
        const department_id = param_department_id
          || leads_data.find((lead: User) => lead.id === param_lead_id)?.department_id
          || me_user.department_id;
        setSelectedDepartment(departments_data.some((d: Department) => d.id === department_id)
          ? department_id : departments_data[0]?.id ?? null);
        if (!departments_data.length) setLoading(false);
      } catch {
        toast.error(translation('load_failed'));
        setLoading(false);
      }
    }
    load();
  }, []);

  useEffect(() => {
    if (!selectedDepartment) return;
    if (activeBriefId && briefs.some(b => b.id === Number(activeBriefId) && b.date !== dateString)) {
      setActiveBriefId(null);
      return;
    }
    let active = true;
    let fetching = false;
    async function load(background = false) {
      if (fetching) return;
      fetching = true;
      const request = requestQueue.current;
      if (!background) setLoading(true);
      try {
        const deptRes = await fetch(`/api/departments?date=${dateString}`);
        if (deptRes.ok) {
          const deptData = (await deptRes.json()).filter((d: Department) => d.is_main);
          if (active) {
            setDepartments(deptData);
            if (deptData.length && selectedDepartment && !deptData.some((d: Department) => d.id === selectedDepartment)) {
              setSelectedDepartment(deptData[0].id);
              return;
            }
          }
        }
        const url = activeBriefId ? `/api/brief?id=${activeBriefId}`
          : `/api/brief_history?date_from=${dateString}&date_to=${dateString}`;
        const res = await fetch(url);
        if (!res.ok) throw new Error('load_failed');
        const data: SavedBrief[] = await res.json();
        if (!active) return;
        if (background && (savingRef.current || request !== requestQueue.current
          || document.activeElement?.matches('input, textarea, select, [contenteditable="true"]'))) return;
        setAllBriefs(data);
        if (activeBriefId) {
          if (data[0]?.department_id && data[0].department_id !== selectedDepartment) setSelectedDepartment(data[0].department_id);
          if (data[0]?.date && !param_date && data[0].date !== dateString) setDate(parse(data[0].date, "yyyy-MM-dd", new Date()));
          setBriefs(data);
        } else {
          const departmentBriefs = data.filter(b => b.department_id === selectedDepartment);
          const journals = departmentBriefs.filter(b => b.is_department_journal);
          setBriefs(journals.length ? journals : departmentBriefs);
        }
      } catch {
        if (active && !background) toast.error(translation('load_failed'));
      } finally {
        fetching = false;
        if (active && !background) setLoading(false);
      }
    }
    load();
    const refresh = () => {
      if (dateString !== todayString || document.visibilityState !== 'visible' || savingRef.current
        || document.activeElement?.matches('input, textarea, select, [contenteditable="true"]')) return;
      load(true);
    };
    const interval = dateString === todayString ? setInterval(refresh, 5000) : null;
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active = false;
      if (interval !== null) clearInterval(interval);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [date, selectedDepartment, reload, activeBriefId, todayString]);

    useEffect(() => {
      async function load() {
        const shifts_res = await fetch(`/api/shifts`)
        if (!shifts_res.ok) {
          console.log("Failed while fetching shifts")
          setLoading(false)
          return;
        }
        let shifts = await shifts_res.json()
        setShifts(sortShifts(shifts))
      }

      load();
    }, [])

  const addReportFinding = (r: Report, b: SavedBrief) => {
    // setShowAddFinding(true);
    // setTimeout(() => {
    //   scrollToElement('add-finding');
    //   setFindingText(`Finding related to report "${r.name}":`)
    // }, 300)
    setFindingReport(r);
    setFindingBrief(b);
    setShowAddReportFinding(true);
  }
  const departments_to_display = departments.filter(d => manager || user?.permissions.see_all_briefs
    || d.id === user?.department_id || allBriefs.some(b => b.department_id === d.id));
  const departmentBrief = briefs.find(b => b.is_department_journal);
  const canStart = dateString === todayString && !!selectedDepartment && (!activeBriefId || !!departmentBrief)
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

  const sendActionTrackerRow = async (b: SavedBrief, severity: string, text: string) => {
    const io_owner_top_list = leads.filter((u: User) => u.department === user?.department)
      .sort((a: User, b: User) => 
        Object.keys(b.permissions).filter((p_key: string) => 
          b.permissions[p_key] === true
        ).length - 
        Object.keys(a.permissions).filter((p_key: string) => 
          a.permissions[p_key] === true
        ).length
      )
    if (io_owner_top_list.length === 0) {
      console.log('io_owner_top_list === 0')
      return;
    }
    setLoading(true);
    const newActionTrackerRow: DailyLogRow = {
      ...defaultNewAuditLogRow,
      user_id: io_owner_top_list[0].id,
      shift: b.shift ?? "",
      severity: severity,
      text: text
    }


    const action_tracker_res = await fetch('/api/daily_log', {
      method: "POST",
      headers: {
          "Content-Type": "application/json",
      },
      body: JSON.stringify(newActionTrackerRow)
    });
    if (!action_tracker_res.ok){
      console.error('Error while sending Action Tracker Row.');
      setLoading(false);
      return false;
    }
    setLoading(false);
    return true;
  }

  useEffect(() => {
    if (!showVideoGuide) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowVideoGuide(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showVideoGuide]);

  const departmentTabs = (
                      <div className='brief-department-tabs'>
                        <span>{translation('choose_department')}</span>
                        <div className='leads'>
                          {departments_to_display.sort((a, b) => a.name.localeCompare(b.name)).map(d => (
                            <label className={'lead' + (selectedDepartment === d.id ? ' selected' : '')} key={d.id}>
                              <input type='radio' name="brief-department" checked={selectedDepartment === d.id}
                                onChange={() => {setActiveBriefId(null); setSelectedDepartment(d.id)}} />
                              {d.name}
                            </label>
                          ))}
                        </div>
                      </div>
  );

  return (
    <div className="daily-brief redesigned-brief">
      {showLegacyBriefControls && <div className="brief-breadcrumb">
        <div onClick={() => {history.back()}}>{translation('back')}</div>
        <div>{translation('daily_briefs')}</div>
      </div>}
      <div className="brief-page-content">
        {briefs.length === 0 && departments_to_display.length > 0 && departmentTabs}
        {loading ?
         (<Loader></Loader>)
         : (<div className='briefs'>
                {showVideoGuide && (
                  <div className='confirm video-modal' onClick={() => setShowVideoGuide(false)}>
                    <div onClick={(e) => e.stopPropagation()}>
                      <div className='video-modal-header'>
                        <h1>{translation('video_guide')}</h1>
                        <div className='button-w-bl video-modal-close' onClick={() => setShowVideoGuide(false)}>{translation('close')}</div>
                      </div>
                      <div className='video-modal-frame'>
                        <iframe
                          src='https://www.youtube.com/embed/IKRbK0pwmCw?autoplay=1&rel=0'
                          title={translation('video_guide')}
                          allow='accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share'
                          allowFullScreen
                        />
                      </div>
                    </div>
                  </div>
                )}
                {showSelectShift && (
                  <div className='confirm select-shift'>
                    <div>
                      <h1>{translation('select_your_shift_first')}</h1>
                      <p>{translation('selecting_shift_is')}</p>
                      <select className='shift-select input' value={selectedShift} onChange={(e) => {setSelectedShift(e.target.value)}}>
                        <option value="">Select Shift</option>
                        {shifts.map((s: Shift) => {
                          return (<option key={s.id} value={s.id}>{s.name}</option>)
                        })}
                      </select>
                      <div>
                        <div className='button-w-bl' onClick={() => {setShowSelectShift(false); setPendingHandoff(null)}}>{translation('cancel')}</div>
                        <div className="button-w-bl" onClick={() => {setShowAddShift(true)}}>{translation('add_shift')}</div>
                        <div className={selectedShift === "" ? 'button-d-bl d' : 'button-d-bl'} onClick={() => {if (selectedShift !== "") { if (pendingHandoff) handoffBrief(pendingHandoff.brief, 'accept', pendingHandoff.handoff, Number(selectedShift)); else startMyBrief(); }}}>{translation('confirm')}</div>
                      </div>
                    </div>
                  </div>
                )}
                {decliningHandoff && (
                  <div className='confirm'>
                    <div>
                      <h1>{translation('decline_handoff')}?</h1>
                      <input
                        className='input'
                        style={{width: '80%', margin: '0 auto'}}
                        type='text'
                        value={declineReason}
                        onChange={(e) => setDeclineReason(e.target.value)}
                        placeholder={translation('decline_reason')}
                      />
                      <div>
                        <div className='button-w-bl' onClick={() => {setDecliningHandoff(null); setDeclineReason("")}}>{translation('cancel')}</div>
                        <div className={declineReason.trim() === "" ? 'button-d-bl d' : 'button-d-bl'} onClick={() => {if (declineReason.trim() !== "") handoffBrief(decliningHandoff.brief, 'decline', decliningHandoff.handoff, undefined, declineReason)}}>{translation('confirm')}</div>
                      </div>
                    </div>
                  </div>
                )}
                {showAddReportFinding && findingBrief && (
                  <div className='confirm add-report-finding'>
                    <div>
                      <h1>{translation('add_finding_modal', {name: findingReport?.name?.trim() || ""})}</h1>
                      

                        <div className='add-finding' id='add-finding'>
                            <div>
                              <span>{translation('choose_status')}</span>
                              <select disabled={(!manager && noAccessEdit(findingBrief)) || readOnly(findingBrief)} id={`new_f_type_${findingBrief.id}`}>
                                <option value='high'>{translation('high')}</option>
                                <option value='moderate'>{translation('moderate')}</option>
                                <option value='info'>{translation('info')}</option>
                              </select>
                            </div>
                            {invenassetConnected && <div>
                              <span>{translation('invenasset_target')}</span>
                              <select
                                disabled={(!manager && noAccessEdit(findingBrief)) || readOnly(findingBrief)}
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
                              </select>
                            </div>}
                            <div>
                              <span>{isInvenassetSupply ? translation('invenasset_supply_note') : translation('write_description')}</span>
                              <div className="finding-description-wrapper">
                                <textarea
                                  ref={findingTextareaRef}
                                  disabled={(!manager && noAccessEdit(findingBrief)) || readOnly(findingBrief)}
                                  id={`new_f_name_${findingBrief.id}`}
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

                                    const newText =
                                      findingText.slice(0, start) +
                                      mention +
                                      findingText.slice(end);

                                    const newCursor = start + mention.length;

                                    setFindingText(newText);
                                    setFindingCursor(newCursor);

                                    setMentionedUsers(prev =>
                                      prev.includes(selectedUser.id)
                                        ? prev
                                        : [...prev, selectedUser.id]
                                    );

                                    requestAnimationFrame(() => {
                                      findingTextareaRef.current?.focus();
                                      findingTextareaRef.current?.setSelectionRange(
                                        newCursor,
                                        newCursor
                                      );
                                    });
                                  }}
                                />
                                <div className="flex gap-1 h-[55px]">
                                  <ImageUploader send_url_to={(url) => {setFindingPhotos(prev => [...prev, url])}}></ImageUploader>
                                  <Gallery imgsURLs={findingPhotos} setImgsURLs={setFindingPhotos}></Gallery>
                                </div>
                              </div>
                            </div>                            
                            {sendFindingToTracker && (
                              <>
                                {!isInvenassetEquipment && !isInvenassetSupply && <div>
                                  <span>{translation('category')}</span>
                                  <select disabled={(!manager && noAccessEdit(findingBrief)) || readOnly(findingBrief)} id={`new_f_category_${findingBrief.id}`} value={findingCategory} onChange={e => setFindingCategory(e.target.value)}>
                                    {visibleFindingCategories.map((c: IdName) => (
                                      <option key={c.id} value={c.name}>{c.name}</option>
                                    ))}
                                  </select>
                                </div>}
                                {isInvenassetSupply && (
                                  <div>
                                    {invenassetSupplyLoading && <SmallLoader />}
                                    {invenassetSupplyError && <div>{translation('errors.' + invenassetSupplyError)}</div>}
                                    {!invenassetSupplyLoading && invenassetSupplyOptions && !invenassetSupplyError && (
                                      <InvenassetSupplyPicker
                                        warehouses={invenassetSupplyOptions.warehouses || []}
                                        products={invenassetSupplyOptions.products || []}
                                        warehouseId={invenassetSupplyWarehouse}
                                        onWarehouseChange={setInvenassetSupplyWarehouse}
                                        items={invenassetSupplyItems}
                                        onItemsChange={setInvenassetSupplyItems}
                                        disabled={(!manager && noAccessEdit(findingBrief)) || readOnly(findingBrief)}
                                      />
                                    )}
                                  </div>
                                )}
                                {isInvenassetEquipment && <>
                                  {invenassetLoading && <SmallLoader />}
                                  {invenassetError && <div>{translation('errors.' + invenassetError)}</div>}
                                  {!invenassetLoading && invenassetOptions && !invenassetError && <>
                                    <div style={{ flexDirection: 'row', gap: 10 }}>
                                      <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 }}>
                                        <span style={{ fontSize: 12, color: '#9CA3AF', marginBottom: 5 }}>{translation('invenasset_equipment')}</span>
                                        <select disabled={(!manager && noAccessEdit(findingBrief)) || readOnly(findingBrief)} value={invenassetEquipment} onChange={e => setInvenassetEquipment(e.target.value)}>
                                          <option value="">{translation('invenasset_choose_equipment')}</option>
                                          {invenassetOptions.equipments.map(e => <option key={e.id} value={e.id}>{[e.name, e.custom_id, e.warehouse].filter(Boolean).join(' · ')}</option>)}
                                        </select>
                                      </div>
                                      <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 }}>
                                        <span style={{ fontSize: 12, color: '#9CA3AF', marginBottom: 5 }}>{translation('invenasset_issue_type')}</span>
                                        <select disabled={(!manager && noAccessEdit(findingBrief)) || readOnly(findingBrief)} value={invenassetType} onChange={e => setInvenassetType(e.target.value)}>
                                          {invenassetOptions.issue_types.map(t => <option key={t.id} value={t.id}>{locale === 'es' ? t.name_es : t.name}</option>)}
                                        </select>
                                      </div>
                                    </div>
                                    <div>
                                      <span>{translation('assignee')}{invenassetOptions.assignees.find(a => String(a.id) === invenassetAssignee)?.matched ? ` · ✓ ${translation('invenasset_matched_user')}` : ''}</span>
                                      <select disabled={(!manager && noAccessEdit(findingBrief)) || readOnly(findingBrief)} value={invenassetAssignee} onChange={e => setInvenassetAssignee(e.target.value)}>
                                        <option value="">{translation('dont_assign')}</option>
                                        {invenassetOptions.assignees.map(a => <option key={a.id} value={a.id}>{a.matched ? `✓ ${a.name}` : a.name}</option>)}
                                      </select>
                                    </div>
                                  </>}
                                </>}
                                {!isInvenassetEquipment && !isInvenassetSupply && <div>
                                  <span>{translation('assignee')}</span>
                                  <select disabled={(!manager && noAccessEdit(findingBrief)) || readOnly(findingBrief)} id={`new_f_assignee_${findingBrief.id}`} defaultValue={user?.id}>
                                    <option value="">{translation('dont_assign')}</option>
                                    <optgroup label={translation('department_employees')}>
                                      {leads.filter(u => !u.archived && u.department_id === findingBrief.department_id).map(u => (
                                        <option key={u.id} value={u.id}>{u.name}</option>
                                      ))}
                                    </optgroup>
                                    <optgroup label={translation('other_employees')}>
                                      {leads.filter(u => !u.archived && u.department_id !== findingBrief.department_id).map(u => (
                                        <option key={u.id} value={u.id}>{u.department ? `${u.name} - ${u.department}` : u.name}</option>
                                      ))}
                                    </optgroup>
                                  </select>
                                </div>}
                              </>
                            )}
                            <div>
                              <label className='send-to-action-tracker'>
                                <span>{translation('send_to_action_tracker')}</span>
                                <input type="checkbox" id="send-to-action-tracker" disabled={savingFinding} checked={sendFindingToTracker} onChange={(e) => { setSendFindingToTracker(e.target.checked); if (!e.target.checked) setInvenassetTarget(''); }} />
                              </label>
                              <div className={savingFinding ? 'cancel d' : 'cancel'} onClick={() => {if (savingFinding) return; setShowAddReportFinding(false); setSendFindingToTracker(false); setInvenassetTarget(''); findingDraftId.current = null; setFindingCategory(visibleFindingCategories[0]?.name ?? ''); setInvenassetEquipment(''); setInvenassetType('11'); setInvenassetAssignee(''); setInvenassetSupplyItems([]); setInvenassetSupplyError(''); setFindingText(''); setFindingCursor(0); setMentionedUsers([]); setFindingFocused(false);}}>{translation('cancel')}</div>
                              {(() => {
                                const isAddFindingDisabled = savingFinding || (!manager && noAccessEdit(findingBrief)) || readOnly(findingBrief) || (isInvenassetEquipment && (invenassetLoading || !!invenassetError || !invenassetOptions || !invenassetEquipment)) || (isInvenassetSupply && (invenassetSupplyLoading || !!invenassetSupplyError || !invenassetSupplyOptions || !invenassetSupplyWarehouse || !invenassetSupplyItems.some(it => it.product_id > 0 && (Number(it.qty) || 0) > 0)));
                                return (
                                  <button
                                    type="button"
                                    className={isAddFindingDisabled ? 'button-d-bl-sm d' : 'button-d-bl-sm'}
                                    disabled={isAddFindingDisabled}
                                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                                    onClick={() => {
                                      if (isAddFindingDisabled) return;
                                      const selectedInvenassetAssignee = invenassetOptions?.assignees.find(a => String(a.id) === invenassetAssignee);
                                      const transFinding: Finding = {
                                        type: (document.getElementById(`new_f_type_${findingBrief.id}`) as HTMLSelectElement)?.value || '',
                                        description: `Finding related to report "${findingReport?.name?.trim()}": ${findingText}`,
                                        send_to_action_tracker: sendFindingToTracker,
                                        category: sendFindingToTracker ? ((isInvenassetEquipment || isInvenassetSupply) ? 'Invenasset' : findingCategory) : undefined,
                                        assigned_to_user_id: sendFindingToTracker && !isInvenassetSupply
                                          ? (isInvenassetEquipment
                                            ? (selectedInvenassetAssignee?.daily_brief_user_id ?? null)
                                            : ((document.getElementById(`new_f_assignee_${findingBrief.id}`) as HTMLSelectElement)?.value || null))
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
                                      }
                                      if (findingPhotos.length > 0) {
                                        transFinding.photo = findingPhotos;
                                        setFindingPhotos([]);
                                      };
                                      addFinding(findingBrief, transFinding);
                                    }}
                                  >
                                    {savingFinding && <span className="spinner-border" role="status" style={{ width: 14, height: 14, borderWidth: 2 }} />}
                                    {translation('add_finding')}
                                  </button>
                                );
                              })()}
                            </div>
                          </div>
                      <div></div>
                    </div>
                  </div>
                )}

            {briefs.length == 0 || !user
              ? (<div></div>) 
              : briefs.map((b: SavedBrief, b_i) => {
                if (user){
                const duties = b.is_department_journal ? b.duties
                  : [{user_id: b.lead_id, name: b.lead_name, shift_id: b.shift_id, shift: b.shift, driving: b.driving, ended_at: null, handed_to: null}];
                const drivers = duties.filter(d => !d.ended_at && d.driving && (manager || d.user_id === user.id));
                const hasCoverage = Boolean(duties.some(d => !d.ended_at && d.driving) || (b.covered && b.covered.length > 0));
                const reports_sorted = b.reports.sort((a: Report, b: Report) => {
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
                const visibleReports = reports_sorted.filter(r => (filters.user_id === '' || filters.user_id === r.holder_id)
                  && (filters.day_time === '' || filters.day_time.toLowerCase() === r.day_time.toLowerCase()));
                const reportGroups = ['overdue', 'unassigned', 'pending', 'awaiting', 'done'].map(group => ({
                  group,
                  count: visibleReports.filter(r => getReportDeadlineProps(r, b, '')['data-report-group'] === group).length,
                }));
                const myDuty = duties.find(d => d.user_id === user.id && !d.ended_at);
                const myReports = b.reports.filter(r => r.holder_id === user.id);
                const myDone = myReports.filter(r => r.checked || r.transfer_at).length;
                const myAwaiting = b.handoffs.filter(h => h.from_user_id === user.id);
                const personalView = filters.user_id === user.id;
                const completedReports = b.reports.filter(r => r.checked || r.transfer_at).length;
                return (
                  <div className='brief' id={`b-${b.id}`} key={`b-${b.id}`}>
                    <div className='shift-info'>
                      <div className='brief-heading'>
                        <div className='brief-heading-title'>
                          <h1>{b.department_name}<span> — {translation('daily_brief_title')}</span><small>{manager ? translation('manager_view') : user.role}</small></h1>
                          <p>{b.date ? format(parse(b.date, "yyyy-MM-dd", new Date()), "EEEE, MMMM d, yyyy", {locale: locale.startsWith('es') ? es : enUS}) : translation('unknown_date')} · {new Intl.DateTimeFormat(locale, {timeZone: timezone, timeZoneName: 'longGeneric'}).formatToParts(now).find(part => part.type === 'timeZoneName')?.value}</p>
                          {(!b.date || b.date < todayString || b.freezed) && <span className='brief-frozen'>{translation(b.freezed ? 'frozen_submitted' : 'frozen_day_passed')}</span>}
                        </div>
                        <div className='brief-date-control'>
                          <DatePicker selected={date} onChange={(d: Date | null) => d && setDate(d)} locale={locale.startsWith('es') ? es : enUS} dateFormat="EEE, MMM d"
                            customInput={<button type='button' className='brief-date-button'>{dateString === todayString && <span>{translation('today_label')} · </span>}{format(date, 'EEE, MMM d', {locale: locale.startsWith('es') ? es : enUS})}<img src='/brief-chevron.svg' width={16} height={16} alt='' /></button>} />
                        </div>
                        <div className='button-w-bl video-guide-btn' onClick={() => setShowVideoGuide(true)}>
                          <img src="/brief-video-guide.svg" width={16} height={16} alt="" />
                          <span>{translation('video_guide')}</span>
                        </div>
                        <div className='button-w-bl' onClick={() => {generateEmailHTML(b)}} ><img src="/brief-copy.svg" width={16} height={16} alt="" />{translation('copy_for_email')}</div>
                        <div className='button-w-bl' onClick={() => {downloadPDF(b)}}><img src="/brief-pdf.svg" width={16} height={16} alt="" />{translation('save_as_pdf')}</div>
                        {showLegacyBriefControls && reportTransfer?.briefId === b.id && !readOnly(b) && (
                          <form className='confirm' onSubmit={async (event) => {
                            event.preventDefault();
                            const transferAt = new FormData(event.currentTarget).get('transfer_at');
                            if (await changeBrief(b, 'transfer', {report_id: reportTransfer.report.id, transfer_at: transferAt})) setReportTransfer(null);
                          }}>
                            <div>
                              <h1>{translation('transfer_report')}</h1>
                              <p>{reportTransfer.report.name}</p>
                              <label>{translation('date')}
                                <input className='input' name='transfer_at' type='date' required
                                  min={format(addDays(parse(b.date, 'yyyy-MM-dd', new Date()), 1), 'yyyy-MM-dd')} />
                              </label>
                              <div>
                                <button type='button' className='button-w-bl' disabled={savingReports.includes(reportTransfer.report.id)} onClick={() => setReportTransfer(null)}>{translation('cancel')}</button>
                                <button type='submit' className='button-d-bl' disabled={savingReports.includes(reportTransfer.report.id)}>{translation('transfer_report')}</button>
                              </div>
                            </div>
                          </form>
                        )}
                        {showLegacyBriefControls && showSubmit?.briefId === b.id && (
                          <div className='confirm'>
                            <div>
                              <h1>{translation('submit_daily_brief')}?</h1>
                              {!submitErrors.pending.length && !submitErrors.overdue.length && <p>{translation(b.reports.some(r => r.transfer_at) ? 'submit_transferred_reports' : 'submit_whole_day')}</p>}
                              <p>{translation('after_submission')} <strong>{translation('read_only')}</strong></p>
                              <p>{translation('freezed')}</p>
                              <p>{translation(showSubmit.action === 'remove_transfer' ? 'cancel_submit_transfer_notice' : 'cancel_submit_notice')}</p>
                              {submitErrors.pending.length > 0 && <div><strong>{translation('pending_reports')}</strong><ul>{submitErrors.pending.map(r => <li key={r.id}>{[r.name, capitalize(r.day_time), r.shift_name].filter(Boolean).join(', ')}</li>)}</ul></div>}
                              {submitErrors.overdue.length > 0 && <div><strong>{translation('overdue_reports')}</strong><ul>{submitErrors.overdue.map(r => <li key={r.id}>{[r.name, capitalize(r.day_time), r.shift_name, r.check_before].filter(Boolean).join(', ')}</li>)}</ul></div>}
                              <div>
                                <div className='button-w-bl' onClick={async () => {
                                  if (await changeBrief(b, showSubmit.action, {report_id: showSubmit.reportId})) setShowSubmit(null);
                                }}>{translation(showSubmit.action === 'remove_transfer' ? 'cancel_submit_transfer' : 'cancel_submit')}</div>
                                <div className={submitErrors.pending.length || submitErrors.overdue.length ? 'button-d-bl d' : 'button-d-bl'} onClick={() => {if (!submitErrors.pending.length && !submitErrors.overdue.length) submitBrief(b)}}>{translation('submit_brief')}</div>
                              </div>
                            </div>
                          </div>
                        )}
                        {showLegacyBriefControls && handoffConfirm && handoffConfirm.briefId === b.id && (
                          <div className='confirm'>
                            <div>
                              <h1>{translation(handoffConfirm.reportsOnly ? 'transfer_reports' : handoffConfirm.isDirect ? 'transfer_shift' : 'handoff_daily_brief')}?</h1>
                              <p>{translation(handoffConfirm.reportsOnly ? 'transfer_reports_only' : handoffConfirm.isDirect ? 'transfer_immediate' : 'handoff_same_day')}</p>
                              <div>
                                <div className='button-w-bl' onClick={() => setHandoffConfirm(null)}>{translation('cancel')}</div>
                                <div className='button-d-bl' onClick={() => {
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
                                }}>{translation(handoffConfirm.isDirect ? 'confirm' : 'hand_off_this_brief')}</div>
                              </div>
                            </div>
                          </div>
                        )}
                        {showLegacyBriefControls && showCallout && (
                          <div className='confirm callout'>
                            <div>
                              <h1>{translation('call_out_report')} "{reportToCallout?.name}"?</h1>
                              <p>{translation('assign_another')}</p>
                              <select className='input' style={{width: '50%', margin: '0 auto'}} id='new_holder_id'>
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
                              </select>
                              <div>
                                <div className='button-w-bl' onClick={() => {setShowCallout(false)}}>{translation('cancel')}</div>
                                <div className='button-d-bl' onClick={async () => {
                                  const holder_id = (document.getElementById('new_holder_id') as HTMLSelectElement).value;
                                  if (reportToCallout && await changeBrief(b, 'reassign', {
                                    report_id: reportToCallout.id,
                                    holder_id: holder_id === 'NULL' ? null : holder_id
                                  })) setShowCallout(false);
                                }}>{translation('confirm')}</div>
                              </div>
                            </div>
                          </div>
                        )}
                        {showLegacyBriefControls && invenassetStepModal && invenassetStepModal.brief.id === b.id && (
                          <div className='confirm callout invenasset-steps-modal'>
                            <div>
                              <h1>{translation('invenasset_complete_task')}</h1>
                              <p>{invenassetStepModal.report.name}</p>
                              <p style={{ fontSize: 13, color: '#667085' }}>{translation('invenasset_complete_description')}</p>
                              <div className='invenasset-steps-list'>
                                {(invenassetStepModal.report.external_payload?.steps ?? []).map((step, idx) => {
                                  const sid = String(step.step_id);
                                  const hasMeter = Number(step.meter_id) > 0;
                                  return (
                                    <div className='invenasset-step-item' key={`${sid}-${idx}`}>
                                      <label className='invenasset-step-row'>
                                        <input type='checkbox' checked readOnly />
                                        <span>{idx + 1}. {step.text || step.meter_name}</span>
                                      </label>
                                      {hasMeter && (
                                        <div className='invenasset-step-metric'>
                                          <span>{step.meter_name || 'Metric'}:</span>
                                          <input
                                            type='number'
                                            step='any'
                                            className='input'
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
                              <div>
                                <div className='button-w-bl' onClick={() => setInvenassetStepModal(null)}>{translation('cancel')}</div>
                                <div
                                  className={savingReports.includes(invenassetStepModal.report.id) ? 'button-d-bl d' : 'button-d-bl'}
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
                                >{translation('invenasset_confirm_complete')}</div>
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                      {departmentTabs}
                      <div className='brief-shift-strip' data-open={duties.some(d => !d.ended_at) && !b.freezed}>
                        <div className='brief-shift-tabs'>{shifts.map(shift => <button type='button' key={shift.id} disabled className={String(myDuty?.shift_id ?? b.shift_id) === String(shift.id) ? 'selected' : ''}>{shift.name} · {duties.some(d => !d.ended_at && String(d.shift_id) === String(shift.id)) ? translation('shift_open') : translation('shift_not_started')}</button>)}</div>
                        <span className={b.freezed ? 'is-closed' : ''}>{b.freezed ? translation('shift_submitted') : duties.some(d => !d.ended_at) ? translation('shift_open') : translation('shift_not_started')}</span>
                      </div>
                      {manager && <div className='brief-summary'>
                        <div className='brief-summary-progress'>
                          <span>{translation('board_completion')}</span>
                          <div><strong>{completedReports} {translation('of_label')} {b.reports.length}</strong><span>{b.reports.length ? Math.round(completedReports / b.reports.length * 100) : 0}% {translation('reviewed')}</span></div>
                          <div className='progress-bar'><span style={{width: b.reports.length ? completedReports / b.reports.length * 100 + '%' : '0%'}} /></div>
                        </div>
                        <div className='brief-summary-stats'>
                          <div data-tone='called-out'><strong>—</strong><span>{translation('called_out_label')}</span></div>
                          {reportGroups.filter(item => ['overdue', 'unassigned', 'awaiting'].includes(item.group)).map(item => (
                            <div key={item.group} data-tone={item.group}><strong>{b.reports.filter(r => getReportDeadlineProps(r, b, '')['data-report-group'] === item.group).length}</strong><span>{translation(item.group === 'unassigned' ? 'unassigned_stat_label' : 'group_' + item.group)}</span></div>
                          ))}
                          <div data-tone='findings'><strong>{b.findings?.length ?? 0}</strong><span>{translation('findings')}</span></div>
                        </div>
                      </div>}
                      {showLegacyBriefControls && <div className='brief-coverage' style={{display: hasCoverage ? 'flex' : 'none'}}>
                        {hasCoverage && (() => {
                          const canAddCover = !readOnly(b) && (manager || !noAccessEdit(b)) && drivers.length > 0;
                          return (
                            <>
                              <div style={{height: hasCoverage ? 'max-content' : 0}} className={!canAddCover ? 'shift-select d' : ''} onClick={() => {if (canAddCover) setShowAddCover(true)}}>+ {translation('add_coverage')}</div>
                              {b.covered && b.covered.length > 0 && b.covered.map((route: Covered, route_i: number) => {
                                const driver_id = route.driver_id ?? (!b.is_department_journal ? b.lead_id : '');
                                const driver_name = route.driver_name ?? (!b.is_department_journal ? b.lead_name : '');
                                const canEditCover = !readOnly(b) && (manager || (!noAccessEdit(b) && driver_id === user.id));
                                return (
                                <div style={{height: hasCoverage ? 'max-content' : 0}} key={`${b.id}_route_${route_i}`}>
                                  <div className={!canEditCover ? 'shift-select d' : ''} onClick={() => {if (canEditCover) removeCover(b, route.id)}}>
                                    <input className={!canEditCover ? 'shift-select d' : ''} type="button" />
                                  </div>
                                  <div>
                                    <span>{translation('driver')}</span>
                                    <select value={driver_id} disabled className="d">
                                      {driver_id && !drivers.some(d => d.user_id === driver_id) && <option value={driver_id} hidden>{driver_name}</option>}
                                      {drivers.map(d => <option key={d.user_id} value={d.user_id}>{d.name}</option>)}
                                    </select>
                                  </div>
                                  <div>
                                    <span>{translation('covering_for')}</span>
                                    <input type="text" className="d" placeholder={translation('drive_out')} value={route.covering_for} onChange={() => {}} disabled />
                                  </div>
                                  <div>
                                    <span>{translation('route_zone')}</span>
                                    <input type="text" className="d" placeholder={translation('route_zone')} value={route.route_zone} onChange={() => {}} disabled />
                                  </div>
                                  <div>
                                    <span>{translation('van')}</span>
                                    <input type="text" className="d" placeholder={translation('van')} value={route.van} onChange={() => {}} disabled />
                                  </div>
                                  <div>
                                    <span>{translation('stops')}</span>
                                    <input type="number" className="d" placeholder={translation('stops')} value={route.stops} onChange={() => {}} disabled />
                                  </div>
                                  <div>
                                    <span>{translation('window')}</span>
                                    <input type="text" className="d" placeholder={translation('window')} value={route.windows} onChange={() => {}} disabled />
                                  </div>
                                  <div>
                                    <div className=''></div>
                                  </div>
                                </div>);
                              })}
                              {savingCover === true && (<SmallLoader></SmallLoader>)}
                              {showAddCover ? (<div>
                                <div className={!canAddCover ? 'shift-select d' : ''} onClick={() => {if (canAddCover) setShowAddCover(false)}}>
                                  <input type="button" />
                                </div>
                                <div>
                                  <span>{translation('driver')}</span>
                                  <select id={`${b.id}_driver`} defaultValue={drivers.some(d => d.user_id === user.id) ? user.id : drivers.length === 1 ? drivers[0].user_id : ''}>
                                    <option value="" disabled>{translation('select_driver')}</option>
                                    {drivers.map(d => <option key={d.user_id} value={d.user_id}>{d.name}</option>)}
                                  </select>
                                </div>
                                <div>
                                  <span>{translation('covering_for')}</span>
                                  <input type="text" placeholder={translation('drive_out')} id={`${b.id}_covering_for`} />
                                </div>
                                <div>
                                  <span>{translation('route_zone')}</span>
                                  <input type="text" placeholder={translation('route_zone')} id={`${b.id}_route_zone`} />
                                </div>
                                <div>
                                  <span>{translation('van')}</span>
                                  <input type="text" placeholder={translation('van')} id={`${b.id}_van`} />
                                </div>
                                <div>
                                  <span>{translation('stops')}</span>
                                  <input type="number" placeholder={translation('stops')} id={`${b.id}_stops`} />
                                </div>
                                <div>
                                  <span>{translation('window')}</span>
                                  <input type="text" placeholder={translation('window')} id={`${b.id}_window`} />
                                </div>
                                <div>
                                  <span></span>
                                  <div className={!canAddCover ? 'button-d-bl-sm d' : 'button-d-bl-sm'} onClick={() => {
                                    if (!canAddCover) return;
                                    const newRoute = [...(b?.covered ?? []), {
                                      id: safeUUID(),
                                      driver_id: (document.getElementById(`${b.id}_driver`) as HTMLSelectElement)?.value || '',
                                      covering_for: (document.getElementById(`${b.id}_covering_for`) as HTMLTextAreaElement)?.value || '',
                                      route_zone: (document.getElementById(`${b.id}_route_zone`) as HTMLTextAreaElement)?.value || '',
                                      van: (document.getElementById(`${b.id}_van`) as HTMLTextAreaElement)?.value || '',
                                      stops: Number((document.getElementById(`${b.id}_stops`) as HTMLTextAreaElement)?.value) || 0,
                                      windows: (document.getElementById(`${b.id}_window`) as HTMLTextAreaElement)?.value || '',
                                    }];
                                    addCover(b, newRoute);
                                  }}>{translation('add')}</div>
                                </div>
                              </div>) : (<h3>{b?.covered.length === 0 ? translation('no_coverage_yet') : ""}</h3>)}
                            </>
                          );
                        })()}
                      </div>}
                      {showLegacyBriefControls && (() => {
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
                              <div style={{padding: '0 20px 20px', display: 'flex', justifyContent: 'flex-end'}}>
                                <div className='button-d-bl' onClick={() => {setPendingHandoff(null); setSelectedShift(""); setShowSelectShift(true)}}>{translation('start_duty')}</div>
                              </div>
                            </>
                          );
                        }
                        return closedHandoffBanner;
                      })()}
                    </div>
                    <div className='reports'>
                      <div className='brief-report-toolbar'>
                        <div className='brief-work-tabs'>
                          {(manager ? ['', user.id] : [user.id, '']).map(id => <button type='button' key={id} className={filters.user_id === id ? 'selected' : ''} onClick={() => setFilters(prev => ({...prev, user_id: id}))}>{translation(id ? manager ? 'my_brief_label' : 'my_work' : 'all_work')} · <span>{id ? myReports.length : b.reports.length}</span></button>)}
                        </div>
                        {manager && !personalView && <select className='input' aria-label={translation('assignee')} value={filters.user_id} onChange={e => setFilters(prev => ({...prev, user_id: e.target.value}))}>
                          <option value=''>{translation('all_employees')}</option>
                          {leads.filter(a => !a.archived && (a.department_id === b.department_id || b.reports.some(r => r.holder_id === a.id))).sort((a, b) => a.name.localeCompare(b.name)).map(employee => (
                            <option key={employee.id} value={employee.id}>{employee.name}</option>
                          ))}
                        </select>}
                      </div>
                      {personalView && <div className='brief-personal-progress'><span>{translation('my_work_today')}</span><div><strong>{translation('taken_label')} {myReports.length} · {translation('done')} {myDone}</strong><span> · {myReports.length - myDone} {translation('in_progress_label')}{myAwaiting.length > 0 && ` · ${myAwaiting.map(h => translation('duty_awaiting', {name: h.to_name})).join(', ')}`}</span></div><div className='progress-bar'><span style={{width: myReports.length ? `${myDone / myReports.length * 100}%` : '0%'}} /></div></div>}
                      <div className='brief-time-filters'>
                        <span>{translation('day_time_label')}</span>
                        {['', 'opening', 'midday', 'closing', 'ongoing'].map(period => (
                          <button type='button' key={period} className={filters.day_time.toLowerCase() === period ? 'selected' : ''} onClick={() => setFilters(prev => ({...prev, day_time: period}))}>
                            {translation(period ? 'period_' + period : 'any_time')}<span>{b.reports.filter(r => !period || r.day_time.toLowerCase() === period).length}</span>
                          </button>
                        ))}
                      </div>
                      <div className='brief-report-columns'><span /><span>{translation('report_label')}</span><span>{translation('when_label')}</span><span>{translation('source_label')}</span><span>{translation('assignee')}</span><span>{translation('result_label')}</span><span /><span /></div>
                      <div className={'brief-report-list' + (personalView ? ' is-personal' : '')}>
                        {manager && !personalView && <button type='button' className='brief-report-group' data-group='called-out' disabled><img src='/brief-chevron.svg' width={16} height={16} alt='' /><strong><img src='/brief-unassigned.png' width={12} height={12} alt='' />{translation('called_out_label')}</strong><span>—</span></button>}
                        {reportGroups.map(({group, count}) => (
                          <button type='button' className='brief-report-group' data-group={group} key={group}
                            aria-expanded={!(collapsedGroups[`${b.id}-${group}`] ?? group === 'done')}
                            onClick={() => setCollapsedGroups(prev => ({...prev, [`${b.id}-${group}`]: !(prev[`${b.id}-${group}`] ?? group === 'done')}))}>
                            <img src='/brief-chevron.svg' width={16} height={16} alt='' />
                            <strong><img src={group === 'unassigned' ? '/brief-unassigned.png' : `/brief-${group}.svg`} width={group === 'unassigned' || group === 'pending' ? 12 : 14} height={group === 'unassigned' || group === 'pending' ? 12 : 14} alt='' />{translation('group_' + group)}</strong><span>{count}</span>
                          </button>
                        ))}
                        {reports_sorted.filter((r: Report) => !r.holder_id && (filters.user_id === '') && (filters.day_time === '' || filters.day_time.toLowerCase() === r.day_time.toLowerCase())).map(
                          (r: Report, i: number) => (
                            <div key={r.id} {...getReportDeadlineProps(r, b, i === 0 ? 'report reports-to-assign' : 'report')}>
                              <div></div>
                              {renderReportTitle(r, b)}
                              <div>
                                <div>{capitalize(r.day_time)}</div>
                                {r.shift_name && <div style={{fontSize: 10}}>{r.shift_name}</div>}
                                {r.check_before && (<div style={{ fontSize: 10, fontWeight: 600, lineHeight: 1.2 }}>{translation('check_before')} {r.check_before}</div>)}
                              </div>
                              <div>{renderReportSource(r)}</div>
                              <div><div className=''>{leads.find((lead: User) => lead.id === r.holder_id)?.name ?? '-'}</div></div>
                              <div style={{color: '#000000', fontSize: 14, fontFamily: 'inherit'}}>{getReportMetricLabel(r)}</div>
                              {renderReportActions(r, b)}
                              {renderReportStatus(r, b)}
                              <div className={r.checked || r.transfer_at || noAccessEdit(b) || (!manager && user.department_id !== b.department_id) ? 'button-d-bl-sm d' : 'button-d-bl-sm'} onClick={() => {if (!r.checked && !r.transfer_at && !noAccessEdit(b) && (manager || user.department_id === b.department_id)) updateReports(b, {...r, holder_id: user.id}, r.checked)}}>{translation('take')}</div>

                            </div>)
                        )}
                        {reports_sorted.filter((r: Report) => r.holder_id === user.id && (filters.user_id === '' || filters.user_id === r.holder_id) && (filters.day_time === '' || filters.day_time.toLowerCase() === r.day_time.toLowerCase())).map(
                          (r: Report, i: number) => (
                            <div key={r.id} {...getReportDeadlineProps(r, b, i === 0 ? 'report border-top reports-you-took' : 'report')}>
                              <input className={savingReports.includes(r.id) || noAccessReport(b, r) ? 'd' : ''} disabled={savingReports.includes(r.id) || noAccessReport(b, r) || (!showLegacyBriefControls && ((r.metric === 'Image' || r.metric === 'Free-text') || (r.external_payload?.steps?.length ?? 0) > 1))} type='checkbox' checked={r.checked} onChange={() => {
                                if (!r.checked && r.external_source === 'invenasset' && (r.external_payload?.steps?.length ?? 0) > 1) {
                                  openInvenassetStepModal(b, r);
                                  return;
                                }
                                const metric_lowercase = r.metric?.toLowerCase();
                                if ((metric_lowercase === 'metric' || 
                                     metric_lowercase === 'count' ||
                                     metric_lowercase === 'free-text' ||
                                     metric_lowercase === 'yes/no' ||
                                     metric_lowercase === 'image'
                                ) && !r.checked && !r.text){
                                  toast.error(translation('input_report_value_first'));
                                  return;
                                }
                                updateReports(b, r, !r.checked);
                              }} />
                              {renderReportTitle(r, b)}
                              <div>
                                <div>{capitalize(r.day_time)}</div>
                                {r.shift_name && <div style={{fontSize: 10}}>{r.shift_name}</div>}
                                {r.check_before && (<div style={{ fontSize: 10, fontWeight: 600, lineHeight: 1.2 }}>{translation('check_before')} {r.check_before}</div>)}
                              </div>
                              <div>{renderReportSource(r)}</div>
                              <div><div className='green' style={{display: 'flex', gap: '5px'}}><UserCircle round user_name={leads.find((lead: User) => lead.id === r.holder_id)?.name || 'A'} size={24}></UserCircle><span>{translation('you_label')}</span></div></div>
                              <div style={{ display: 'flex', flexDirection: 'column', color: '#000000', fontSize: 14, fontFamily: 'inherit' }}>
                                <div className="flex" style={{ gap: 5, marginBottom: 5 }}>
                                  {r.external_source === 'invenasset' || r.metric ? (<div style={{ margin: 'auto 0' }}>{getReportMetricLabel(r)}</div>) : 'No Metric'}
                                  {showLegacyBriefControls && (r.metric === 'Image') && r.checked !== true && (
                                    <ImageUploader disabled={(r.checked ?? false) || noAccessReport(b, r)} send_url_to={(url) => {
                                      if (!r.checked && !noAccessReport(b, r)) {
                                          updateReports(
                                              b,
                                              {
                                                  ...r,
                                                  text: url
                                              },
                                              r.checked,
                                              true,
                                          );
                                      }
                                    }} ></ImageUploader>
                                  )}
                                </div>

                                {(r.metric === 'Metric' || r.metric === 'Count') && (
                                    <div className='brief-number-result'><input
                                        className={r.checked || noAccessReport(b, r) ? 'input d' : 'input'}
                                        value={r.text ?? ''}
                                        disabled={(r.checked ?? false) || noAccessReport(b, r)}
                                        type="number"
                                        step="any"

                                        onChange={(e) => {
                                            if (!r.checked && !noAccessReport(b, r)) {
                                                updateReports(
                                                    b,
                                                    {
                                                        ...r,
                                                        text: e.target.value
                                                    },
                                                    r.checked,
                                                    false
                                                );
                                            }
                                        }}

                                        onBlur={(e) => {
                                            if (r.checked || noAccessReport(b, r)) return;

                                            let value = e.target.value;
                                            let start_value = e.target.value;

                                            if (value !== ''){
                                              if (
                                                  r.metric_range_from != null &&
                                                  Number(value) < Number(r.metric_range_from)
                                              ) {
                                                  value = String(r.metric_range_from);
                                              }
  
                                              if (
                                                  r.metric_range_to != null &&
                                                  Number(value) > Number(r.metric_range_to)
                                              ) {
                                                  value = String(r.metric_range_to);
                                              }
                                            }

                                            updateReports(
                                                b,
                                                {
                                                    ...r,
                                                    text: r.metric === 'Metric' ? value : start_value
                                                },
                                                r.checked
                                            );
                                        }}

                                        placeholder={r.metric === 'Metric' ? `From ${r.metric_range_from} to ${r.metric_range_to}` : 'Value'}
                                    />{r.metric === 'Metric' && <button type='button' disabled aria-label={translation('confirm')}><img src='/brief-done.svg' width={14} height={14} alt='' /></button>}</div>
                                )}
                                {showLegacyBriefControls && (r.metric === 'Free-text') && (
                                  <textarea 
                                        className={r.checked || noAccessReport(b, r) ? 'input d' : 'input'}
                                        style={{ transition: 'none' }}
                                        defaultValue={r.text ?? ''}
                                        disabled={!!r.checked || noAccessReport(b, r)}
                                        onBlur={(e) => {
                                          if (r.checked || noAccessReport(b, r)) return;
                                          const text = e.currentTarget.value;
                                          if (text !== (r.text ?? '')) {
                                              updateReports(
                                                  b,
                                                  {
                                                      ...r,
                                                      text,
                                                  },
                                                  r.checked,
                                                  true
                                              );
                                          }
                                        }} 
                                        ></textarea>
                                )}
                                {(r.metric === 'Yes/No') && (
                                  <div className='flex brief-yes-no' style={{ gap: 5, padding: '0 0 0 2px' }}>
                                    <label><input
                                          className={r.checked || noAccessReport(b, r) ? 'input d' : 'input'}
                                          aria-label={translation('yes_label')}
                                          checked={r.text === "Yes"}
                                          disabled={!!r.checked || noAccessReport(b, r)}
                                          type="checkbox"
  
                                          onChange={(e) => {
                                              if (!r.checked && !noAccessReport(b, r)) {
                                                  updateReports(
                                                      b,
                                                      {
                                                          ...r,
                                                          text: e.target.checked ? 'Yes' : ''
                                                      },
                                                      r.checked,
                                                      true,
                                                  );
                                              }
                                          }} /><span>{translation('yes_label')}</span></label>
                                    <label><input
                                          className={r.checked || noAccessReport(b, r) ? 'input d' : 'input'}
                                          aria-label={translation('no_label')}
                                          checked={r.text === "No"}
                                          disabled={!!r.checked || noAccessReport(b, r)}
                                          type="checkbox"
  
                                          onChange={(e) => {
                                              if (!r.checked && !noAccessReport(b, r)) {
                                                  updateReports(
                                                      b,
                                                      {
                                                          ...r,
                                                          text: e.target.checked ? 'No' : ''
                                                      },
                                                      r.checked,
                                                      true,
                                                  );
                                              }
                                          }} /><span>{translation('no_label')}</span></label>
                                  </div>
                                
                                )}
                                
                                {showLegacyBriefControls && r.metric === 'Image' && r.text && isBlobLink(r.text) === true &&
                                  (<div style={{ position: 'relative' }}>
                                    {r.checked !== true && !noAccessReport(b, r) && (
                                      <div className="x" style={{ position: 'absolute', right: 5, top: 5 }} onClick={() => {
                                        updateReports(
                                              b,
                                              {
                                                  ...r,
                                                  text: ''
                                              },
                                              r.checked,
                                              true,
                                          );
                                      }}>x</div>
                                    )}
                                    {r.text && (
                                      <label>
                                        <input type="checkbox" style={{ display: 'none' }} />

                                        <img src={getImageUrl(r.text)}  alt='Image' className='input' />
                                        <div style={{position: 'relative'}}>
                                          <div className="x" style={{ position: 'absolute', right: 5, top: 5 }}   onClick={(e) => {
                                              e.preventDefault();
                                              e.stopPropagation();

                                              const checkbox = e.currentTarget
                                                .closest('label')
                                                ?.querySelector<HTMLInputElement>('input[type="checkbox"]');

                                              if (checkbox) checkbox.checked = false;
                                            }}>x</div>
                                          <img className='img-fullscreen input ' src={getImageUrl(r.text)} alt='Image' />
                                        </div>

                                      </label>
                                    )}
                                  </div>) }
                                {r.checked && r.external_source === 'invenasset' && r.metric === 'No Metric' && r.text && (
                                  <strong>{r.text}</strong>
                                )}
                                
                            </div>
                              {renderReportActions(r, b)}

                              {renderReportStatus(r, b)}
                              {showLegacyBriefControls ? (
                              <div className={r.checked || noAccessReport(b, r) ? 'button-d-bl-sm d' : 'button-d-bl-sm'}
                                onClick={() => {if (!r.checked && !noAccessReport(b, r) ) updateReports(b, {...r, holder_id: null}, r.checked)}}
                              >{translation('withdraw')}</div>
                              ) : (<button type='button' className='brief-handoff-button' disabled>{translation('hand_off_label')}</button>)}
                            </div>)
                        )}
                        {reports_sorted.filter((r: Report) => r.holder_id && r.holder_id !== user.id && (filters.user_id === '' || filters.user_id === r.holder_id) && (filters.day_time === '' || filters.day_time.toLowerCase() === r.day_time.toLowerCase())).map(
                          (r: Report, i: number) => (
                            <div key={r.id} {...getReportDeadlineProps(r, b, i === 0 ? 'report border-top reports-other-users-took' : 'report')}>
                              <div></div>
                              {renderReportTitle(r, b)}
                              <div>
                                <div>{capitalize(r.day_time)}</div>
                                {r.shift_name && <div style={{fontSize: 10}}>{r.shift_name}</div>}
                                {r.check_before && (<div style={{ fontSize: 10, fontWeight: 600, lineHeight: 1.2 }}>{translation('check_before')} {r.check_before}</div>)}
                              </div>
                              <div>{renderReportSource(r)}</div>
                              <div><div className='' style={{display: 'flex', gap: '5px'}}><UserCircle round user_name={leads.find((lead: User) => lead.id === r.holder_id)?.name || 'A'} size={24}></UserCircle><span>{leads.find((lead: User) => lead.id === r.holder_id)?.name}</span></div></div>
                              <div style={{ display: 'flex', flexDirection: 'column', color: '#000000', fontSize: 14, fontFamily: 'inherit' }}><div>{getReportMetricLabel(r)}</div>{showLegacyBriefControls && r.checked && r.metric === 'Image' && r.text && isBlobLink(r.text) === true &&
                                  (<div style={{ position: 'relative' }}>
                                    {r.text && (
                                      <label>
                                        <input type="checkbox" style={{ display: 'none' }} />

                                        <img src={getImageUrl(r.text)}  alt='Image' />
                                        <div style={{position: 'relative'}}>
                                          <div className="x" style={{ position: 'absolute', right: 5, top: 5 }}   onClick={(e) => {
                                              e.preventDefault();
                                              e.stopPropagation();

                                              const checkbox = e.currentTarget
                                                .closest('label')
                                                ?.querySelector<HTMLInputElement>('input[type="checkbox"]');

                                              if (checkbox) checkbox.checked = false;
                                            }}>x</div>
                                          <img className='img-fullscreen input ' src={getImageUrl(r.text)} alt='Image' />
                                        </div>

                                      </label>
                                    )}
                                  </div>) }
                              {r.checked && r.metric !== 'Image' && (<strong>{r.text}</strong>)}
                              </div>
                              {renderReportActions(r, b)}
                              {renderReportStatus(r, b)}
                              {showLegacyBriefControls ? (
                                manager && !readOnly(b) && !r.checked && !r.transfer_at ? (
                                  <div className={readOnly(b) ? 'button-d-bl-sm d' : 'button-d-bl-sm'}
                                    onClick={() => {if (!readOnly(b)) {setReportToCallout({...r}); setShowCallout(true); }}}
                                  >{translation('call-out')}</div>
                                ) : (<div></div>)
                              ) : (<button type='button' className='brief-handoff-button' disabled>{translation('hand_off_label')}</button>)}
                            </div>)
                        )}
                        </div>
                    </div>

                    <aside className={'brief-side-panel' + (personalView ? ' is-personal' : ' is-board')}>
                      {personalView && <section className='brief-panel brief-my-shift'>
                        <div className='brief-panel-heading'><h2>{translation('my_shift_label')}</h2></div>
                        <dl><dt>{translation('shift')}</dt><dd><select value={myDuty?.shift_id ?? ''} disabled={!myDuty || readOnly(b) || (!manager && noAccessEditShort(b))} onChange={e => changeShift(b, e.target.value, user.id)}><option value=''>—</option>{shifts.map(shift => <option key={shift.id} value={shift.id}>{shift.name}</option>)}</select></dd>
                          <dt>{translation('position_label')}</dt><dd>—</dd><dt>{translation('equipment_label')}</dt><dd>—</dd><dt>{translation('hours_label')}</dt><dd>—</dd><dt>{translation('lead')}</dt><dd>—</dd></dl>
                        <div className='brief-shift-detail'><div><strong>{translation('usual_schedule_label')}</strong><p>—</p></div><button type='button' disabled>{translation('edit_label')}</button></div>
                        <div className='brief-shift-detail'><div><strong>{translation('covering_today_label')}</strong><p>{translation('covering_description')}</p></div><button type='button' disabled>{translation('cover_someone_label')}</button></div>
                      </section>}
                      <section className={'brief-panel brief-routines' + (personalView ? '' : ' brief-missed-routines')}>
                        <div className='brief-panel-heading'><h2>{translation(personalView ? 'my_routines_label' : 'missed_routines_label')}</h2>{personalView && <button type='button' disabled>+ {translation('add_routine_label')}</button>}</div>
                        <p className='brief-panel-description'>{translation(personalView ? 'routines_description' : 'missed_routines_description')}</p><p className='brief-unavailable'>—</p>
                      </section>
                      {!personalView && <section className='brief-panel brief-handoffs-today'>
                        <div className='brief-panel-heading'><h2>{translation('handoffs_today_label')}</h2><button type='button' disabled>{translation('view_history_label')}</button></div>
                        {b.handoffs.map(h => <div className='brief-handoff-item' key={h.id}><span>⇄</span><div><strong>{h.from_name} → {h.to_name}</strong><p>{[h.reason, h.notes, h.requested_at && briefTime.format(new Date(h.requested_at))].filter(Boolean).join(' · ')}</p></div><small>{translation('awaiting_label')}</small></div>)}
                        {!b.handoffs.length && <p className='brief-unavailable'>—</p>}
                      </section>}

                      <div className="findings">
                        <div>
                          <h1>{translation(personalView ? 'station_findings_label' : 'open_findings_label')}</h1>
                          <div className={(!manager && noAccessEdit(b)) || readOnly(b) ? 'd' : ''} onClick={() => {if ((manager || !noAccessEdit(b)) && !readOnly(b)) setShowAddFinding(true)}}>+ {translation('add_finding')}</div>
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
                              <span className='brief-finding-symbol' aria-hidden='true'>△</span>
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <div className={f.type}>{translation.has(f.type) ? translation(f.type) : f.type}</div>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                  {showFindingText && <div className='brief-finding-description' title={f.description}>{f.description}</div>}
                                  {showLegacyBriefControls && showFindingText && f.photo && f.photo.length > 0 && <div>
                                    <Gallery imgsURLs={f.photo} canDelete={false}></Gallery>
                                  </div>}
                                  {showLegacyBriefControls && f.invenasset && (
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
                              <div className='brief-finding-meta'>{[userLabel, f.created_at && briefTime.format(new Date(f.created_at))].filter(Boolean).join(' · ')}</div>
                            </div>
                          );
                        }) : (<h3>{!showAddFinding ? translation('no_findings_yet') : ''}</h3>)}
                          {showAddFinding && <div className='add-finding' id='add-finding'>
                            <div>
                              <span>{translation('choose_status')}</span>
                              <select disabled={(!manager && noAccessEdit(b)) || readOnly(b)} id={`new_f_type_${b.id}`}>
                                <option value='high'>{translation('high')}</option>
                                <option value='moderate'>{translation('moderate')}</option>
                                <option value='info'>{translation('info')}</option>
                              </select>
                            </div>
                            {invenassetConnected && <div>
                              <span>{translation('invenasset_target')}</span>
                              <select
                                disabled={(!manager && noAccessEdit(b)) || readOnly(b)}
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
                              </select>
                            </div>}
                            <div>
                              <span>{isInvenassetSupply ? translation('invenasset_supply_note') : translation('write_description')}</span>
                              <div className="finding-description-wrapper">
                                <textarea
                                  ref={findingTextareaRef}
                                  disabled={(!manager && noAccessEdit(b)) || readOnly(b)}
                                  id={`new_f_name_${b.id}`}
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

                                    const newText =
                                      findingText.slice(0, start) +
                                      mention +
                                      findingText.slice(end);

                                    const newCursor = start + mention.length;

                                    setFindingText(newText);
                                    setFindingCursor(newCursor);

                                    setMentionedUsers(prev =>
                                      prev.includes(selectedUser.id)
                                        ? prev
                                        : [...prev, selectedUser.id]
                                    );

                                    requestAnimationFrame(() => {
                                      findingTextareaRef.current?.focus();
                                      findingTextareaRef.current?.setSelectionRange(
                                        newCursor,
                                        newCursor
                                      );
                                    });
                                  }}
                                />
                                <div className="flex gap-1 h-[55px]">
                                  <ImageUploader send_url_to={(url) => {setFindingPhotos(prev => [...prev, url])}}></ImageUploader>
                                  <Gallery imgsURLs={findingPhotos} setImgsURLs={setFindingPhotos}></Gallery>
                                </div>

                              </div>
                            </div>
                            {sendFindingToTracker && (
                              <>
                                {!isInvenassetEquipment && !isInvenassetSupply && <div>
                                  <span>{translation('category')}</span>
                                  <select disabled={(!manager && noAccessEdit(b)) || readOnly(b)} id={`new_f_category_${b.id}`} value={findingCategory} onChange={e => setFindingCategory(e.target.value)}>
                                    {visibleFindingCategories.map((c: IdName) => (
                                      <option key={c.id} value={c.name}>{c.name}</option>
                                    ))}
                                  </select>
                                </div>}
                                {isInvenassetSupply && (
                                  <div>
                                    {invenassetSupplyLoading && <SmallLoader />}
                                    {invenassetSupplyError && <div>{translation('errors.' + invenassetSupplyError)}</div>}
                                    {!invenassetSupplyLoading && invenassetSupplyOptions && !invenassetSupplyError && (
                                      <InvenassetSupplyPicker
                                        warehouses={invenassetSupplyOptions.warehouses || []}
                                        products={invenassetSupplyOptions.products || []}
                                        warehouseId={invenassetSupplyWarehouse}
                                        onWarehouseChange={setInvenassetSupplyWarehouse}
                                        items={invenassetSupplyItems}
                                        onItemsChange={setInvenassetSupplyItems}
                                        disabled={(!manager && noAccessEdit(b)) || readOnly(b)}
                                      />
                                    )}
                                  </div>
                                )}
                                {isInvenassetEquipment && <>
                                  {invenassetLoading && <SmallLoader />}
                                  {invenassetError && <div>{translation('errors.' + invenassetError)}</div>}
                                  {!invenassetLoading && invenassetOptions && !invenassetError && <>
                                    <div style={{ flexDirection: 'row', gap: 10 }}>
                                      <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 }}>
                                        <span style={{ fontSize: 12, color: '#9CA3AF', marginBottom: 5 }}>{translation('invenasset_equipment')}</span>
                                        <select disabled={(!manager && noAccessEdit(b)) || readOnly(b)} value={invenassetEquipment} onChange={e => setInvenassetEquipment(e.target.value)}>
                                          <option value="">{translation('invenasset_choose_equipment')}</option>
                                          {invenassetOptions.equipments.map(e => <option key={e.id} value={e.id}>{[e.name, e.custom_id, e.warehouse].filter(Boolean).join(' · ')}</option>)}
                                        </select>
                                      </div>
                                      <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 }}>
                                        <span style={{ fontSize: 12, color: '#9CA3AF', marginBottom: 5 }}>{translation('invenasset_issue_type')}</span>
                                        <select disabled={(!manager && noAccessEdit(b)) || readOnly(b)} value={invenassetType} onChange={e => setInvenassetType(e.target.value)}>
                                          {invenassetOptions.issue_types.map(t => <option key={t.id} value={t.id}>{locale === 'es' ? t.name_es : t.name}</option>)}
                                        </select>
                                      </div>
                                    </div>
                                    <div>
                                      <span>{translation('assignee')}{invenassetOptions.assignees.find(a => String(a.id) === invenassetAssignee)?.matched ? ` · ✓ ${translation('invenasset_matched_user')}` : ''}</span>
                                      <select disabled={(!manager && noAccessEdit(b)) || readOnly(b)} value={invenassetAssignee} onChange={e => setInvenassetAssignee(e.target.value)}>
                                        <option value="">{translation('dont_assign')}</option>
                                        {invenassetOptions.assignees.map(a => <option key={a.id} value={a.id}>{a.matched ? `✓ ${a.name}` : a.name}</option>)}
                                      </select>
                                    </div>
                                  </>}
                                </>}
                                {!isInvenassetEquipment && !isInvenassetSupply && <div>
                                  <span>{translation('assignee')}</span>
                                  <select disabled={(!manager && noAccessEdit(b)) || readOnly(b)} id={`new_f_assignee_${b.id}`} defaultValue={user.id}>
                                    <option value="">{translation('dont_assign')}</option>
                                    <optgroup label={translation('department_employees')}>
                                      {leads.filter(u => !u.archived && u.department_id === b.department_id).map(u => (
                                        <option key={u.id} value={u.id}>{u.name}</option>
                                      ))}
                                    </optgroup>
                                    <optgroup label={translation('other_employees')}>
                                      {leads.filter(u => !u.archived && u.department_id !== b.department_id).map(u => (
                                        <option key={u.id} value={u.id}>{u.department ? `${u.name} - ${u.department}` : u.name}</option>
                                      ))}
                                    </optgroup>
                                  </select>
                                </div>}
                              </>
                            )}
                            <div>
                              <label className='send-to-action-tracker'>
                                <span>{translation('send_to_action_tracker')}</span>
                                <input type="checkbox" id="send-to-action-tracker" disabled={savingFinding} checked={sendFindingToTracker} onChange={(e) => { setSendFindingToTracker(e.target.checked); if (!e.target.checked) setInvenassetTarget(''); }} />
                              </label>
                              <div className={savingFinding ? 'cancel d' : 'cancel'} onClick={() => {if (savingFinding) return; setShowAddFinding(false); setSendFindingToTracker(false); setInvenassetTarget(''); findingDraftId.current = null; setFindingCategory(visibleFindingCategories[0]?.name ?? ''); setInvenassetEquipment(''); setInvenassetType('11'); setInvenassetAssignee(''); setInvenassetSupplyItems([]); setInvenassetSupplyError(''); setFindingText(''); setFindingCursor(0); setMentionedUsers([]); setFindingFocused(false);}}>{translation('cancel')}</div>
                              {(() => {
                                const isAddFindingDisabled = savingFinding || (!manager && noAccessEdit(b)) || readOnly(b) || (isInvenassetEquipment && (invenassetLoading || !!invenassetError || !invenassetOptions || !invenassetEquipment)) || (isInvenassetSupply && (invenassetSupplyLoading || !!invenassetSupplyError || !invenassetSupplyOptions || !invenassetSupplyWarehouse || !invenassetSupplyItems.some(it => it.product_id > 0 && (Number(it.qty) || 0) > 0)));
                                return (
                                  <button
                                    type="button"
                                    className={isAddFindingDisabled ? 'button-d-bl-sm d' : 'button-d-bl-sm'}
                                    disabled={isAddFindingDisabled}
                                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                                    onClick={() => {
                                      if (isAddFindingDisabled) return;
                                      const selectedInvenassetAssignee = invenassetOptions?.assignees.find(a => String(a.id) === invenassetAssignee);
                                      addFinding(b, {
                                        type: (document.getElementById(`new_f_type_${b.id}`) as HTMLSelectElement)?.value || '',
                                        description: findingText,
                                        send_to_action_tracker: sendFindingToTracker,
                                        category: sendFindingToTracker ? ((isInvenassetEquipment || isInvenassetSupply) ? 'Invenasset' : findingCategory) : undefined,
                                        assigned_to_user_id: sendFindingToTracker && !isInvenassetSupply
                                          ? (isInvenassetEquipment
                                            ? (selectedInvenassetAssignee?.daily_brief_user_id ?? null)
                                            : ((document.getElementById(`new_f_assignee_${b.id}`) as HTMLSelectElement)?.value || null))
                                          : undefined,
                                        invenasset: isInvenassetEquipment ? {
                                          equipment: Number(invenassetEquipment), type: Number(invenassetType), assignee: invenassetAssignee,
                                          equipment_name: invenassetOptions?.equipments.find(e => e.id === Number(invenassetEquipment))?.name,
                                        } : (isInvenassetSupply ? {
                                          target: 'supply',
                                          warehouse_id: Number(invenassetSupplyWarehouse),
                                          warehouse_name: invenassetSupplyOptions?.warehouses.find(w => String(w.id) === invenassetSupplyWarehouse)?.name || '',
                                          items: invenassetSupplyItems
                                            .map(it => ({ product_id: it.product_id, qty: Number(it.qty) }))
                                            .filter(it => it.product_id > 0 && it.qty > 0),
                                        } : undefined),
                                        photo: findingPhotos ?? [],
                                      });
                                    }}
                                  >
                                    {savingFinding && <span className="spinner-border" role="status" style={{ width: 14, height: 14, borderWidth: 2 }} />}
                                    {translation('add_finding')}
                                  </button>
                                );
                              })()}
                            </div>
                          </div>}
                        </div>
                      </div>
                      <div className='tasks'>
                        <div>
                          <h1>{translation(personalView ? 'my_tasks_label' : 'tasks')}</h1>
                          <div className={(!manager && noAccessEdit(b)) || readOnly(b) ? 'd' : ''} onClick={() => {if((manager || !noAccessEdit(b)) && !readOnly(b)) setShowAddTask(true)}}>+ {translation('add_task')}</div>
                        </div>
                        <p className='brief-panel-description'>{translation('tasks_description')}</p>
                        <div>
                          {b.tasks && b.tasks?.length > 0 ? b.tasks.map(t => (
                            <label key={`task_label_${t.id || safeUUID()}`} id={`task_label_${t.id || safeUUID()}`} className={(!manager && noAccessEdit(b)) || readOnly(b) ? 'task d' : 'task'}>
                              <input key={`${t.id}-task-input`} type='checkbox' checked={t.checked ?? false} disabled={(!manager && noAccessEdit(b)) || readOnly(b)} onChange={() => { if ((manager || !noAccessEdit(b)) && !readOnly(b)) changeTask(b, {
                                    ...t,
                                    checked: !(t.checked ?? false),
                                  });
                                }}/>
                              {showLegacyBriefControls && <div data-img={t.roll_to_next_brief === true ? "roll-next-brief" : "do-not-roll-next-brief"} className={(!manager && noAccessEdit(b)) || readOnly(b) ? 'd' : ''} onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                if ((manager || !noAccessEdit(b)) && !readOnly(b)) changeTask(b, {
                                  ...t,
                                  roll_to_next_brief: !t.roll_to_next_brief
                                });
                              }}></div>}
                              <div key={`${t.id}-task-text`}>{t.text}</div>
                              {showLegacyBriefControls && <div key={`${t.id}-task-type`}>{t.task_type}</div>}
                            </label>)) : (<h3>{!showAddTask ? translation('no_tasks_yet') : ""}</h3>)
                          }
                        </div>
                        {showAddTask && (<div className='add-task'>
                            <div className='cancel' onClick={() => {setShowAddTask(false)}}></div>
                            <div>
                              <span>{translation('task_name')}</span>
                              <input disabled={(!manager && noAccessEdit(b)) || readOnly(b)} id={`new_t_name_${b.id}`} type='text' placeholder={translation('task_description')} />
                            </div>
                            {showLegacyBriefControls && <div>
                              <span>{translation('action')}</span>
                              <select disabled={(!manager && noAccessEdit(b)) || readOnly(b)} id={`new_t_type_${b.id}`}>
                                <option value='Report follow-up'>{translation('report_follow_up')}</option>
                                <option value='Site visit'>{translation('site_visit')}</option>
                                <option value='Shop / vehicle'>{translation('shop_vehicle')}</option>
                                <option value='Admin'>{translation('admin')}</option>
                                <option value='Other'>{translation('other')}</option>
                              </select>
                            </div>}
                            <input disabled={(!manager && noAccessEdit(b)) || readOnly(b)} type="button" value="Add" className='button-d-bl-sm' onClick={() => {
                              const custom_id = safeUUID();
                              addTask(b, {
                                id: custom_id,
                                custom_id: custom_id,
                                task_type: (document.getElementById(`new_t_type_${b.id}`) as HTMLTextAreaElement)?.value || 'Report follow-up',
                                text: (document.getElementById(`new_t_name_${b.id}`) as HTMLTextAreaElement)?.value || '',
                              });
                            }}/>

                          </div>
                        )}
                        {showAddShift && (
                          <div className="confirm add-shift">
                            <div>
                              <h1>{translation('addTitle')}</h1>

                              <div>
                                <div>
                                  <span>{translation('from')}</span>
                                  <input
                                    type="time"
                                    className="input"
                                    value={shiftFrom}
                                    onChange={(e) => setShiftFrom(e.target.value)}
                                    required
                                  />
                                </div>

                                <div>
                                  <span>{translation('to')}</span>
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
                                  {translation('cancel')}
                                </div>

                                <div
                                  className="button-d-bl"
                                  onClick={() => {
                                    addShift();
                                  }}
                                >
                                  {translation('confirm')}
                                </div>
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                      <section className='brief-team-card'>
                        <div className='brief-panel-heading'><h2>{translation(personalView ? 'on_shift_today_label' : 'team_on_shift')}</h2>{personalView ? <span>{format(date, 'EEE, MMM d')}</span> : <button type='button' disabled>{translation('cover_someone_label')}</button>}</div>
                        {duties.map(d => {
                          const reports = b.reports.filter(r => r.holder_id === d.user_id);
                          const done = reports.filter(r => r.checked || r.transfer_at).length;
                          const pending = b.handoffs.find(h => h.from_user_id === d.user_id);
                          const canEditDutyShift = !readOnly(b) && !d.ended_at && (manager || (!noAccessEditShort(b) && d.user_id === user.id));
                          const canEditDriving = !readOnly(b) && !d.ended_at && (manager || (!noAccessEdit(b) && d.user_id === user.id));
                          const completed = reports.length > 0 && done === reports.length;
                          return <div className='brief-team-member' key={d.user_id}>
                            <div className='brief-team-person'>
                              <UserCircle round user_name={d.name} size={32} />
                              <div><strong>{d.name}</strong><span>{d.shift}</span></div>
                              <div className={'brief-team-progress' + (completed ? ' is-complete' : '')}>
                                <span>{d.ended_at ? translation('duty_transferred', {name: d.handed_to ?? ''})
                                  : pending ? translation('duty_awaiting', {name: pending.to_name})
                                  : !reports.length ? translation('duty_pending')
                                  : completed ? translation('duty_completed') : translation('duty_in_progress')}</span>
                                <strong>{done} / {reports.length}</strong>
                                <div className='progress-bar'><span style={{width: reports.length ? done / reports.length * 100 + '%' : '0%'}} /></div>
                              </div>
                            </div>
                            {showLegacyBriefControls && <div className='brief-team-controls'>
                              <label><span>{translation('shift')}</span>
                                <select className={!canEditDutyShift ? 'shift-select d' : 'shift-select'} disabled={!canEditDutyShift}
                                  onChange={e => changeShift(b, e.target.value, d.user_id)} value={d.shift_id ?? ''}>
                                  {shifts.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                                </select>
                              </label>
                              <label className='brief-work-assignment'><span>{translation('work_assignment')}</span>
                                <span><input type='checkbox' disabled={!canEditDriving} checked={d.driving}
                                  onChange={e => changeDrivingStatus(b, e.target.checked, d.user_id)} />
                                  {d.driving ? translation('driving') : translation('floor')}</span>
                              </label>
                            </div>}
                          </div>;
                        })}
                        {duties.length === 0 && <p className='brief-empty'>{translation('no_active_shifts')}</p>}
                      </section>
                      {personalView && <section className='brief-panel brief-before-submit'>
                        <h2>{translation('before_submit_label')}</h2><p><i />{translation('reports_remaining_label', {count: myReports.length - myDone})}</p>
                        {myAwaiting.map(h => <p key={h.id}><i />{translation('duty_awaiting', {name: h.to_name})}</p>)}
                        <button type='button' disabled>{translation('cant_finish_label')}</button>
                      </section>}
                    </aside>
                    {showLegacyBriefControls && (manager || (user.permissions.update_brief && user.permissions.handoff_brief)) && (() => {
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
                          <h1>{translation('handoff')}:</h1>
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
                                          {shifts.filter(s => !s.archived).map(s => (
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
