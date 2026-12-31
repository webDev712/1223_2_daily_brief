'use client';
import VideoGuide from "@/app/src/components/VideoGuide";
/** OLD VERSION */
import { interfaceFetch as fetch } from "@/lib/interfaceRequests";

import { useDate } from '../../src/components/DateContext';
import { useUser } from '../../src/components/UserProvider';
import Loader from '../../src/components/Loader';
import { fetchCachedJson, getCachedJson, invalidateClientCache } from '@/lib/clientCache';
import { useEffect, useMemo, useState, useRef } from 'react';
import { addDays, format, isToday, isYesterday, parse } from "date-fns";
import { enUS, es } from "date-fns/locale";
import { toast } from 'sonner';
import { Covered, Report, SavedBrief, Shift, User, IdName, Finding, Duty, Task } from '@/lib/types';
import { isDepartmentWorkingOn } from '@/lib/date';
import './page.css'
import Link from "next/link";
import { BriefIcon, ReportGroupHeader, ReportMark, RoundCheck } from "./BriefIcon";
import icons from "./briefIcons.module.css";
import CoverageModal from "./CoverageModal";
import ShiftCards from "./ShiftCards";
import shiftStyles from "./shiftCards.module.css";
import setupStyles from "./reportSetup.module.css";
import coverNoticeStyles from "./timeOffCoverNotice.module.css";
import groupByStyles from "./reportGroupBy.module.css";
import GroupBySelect from "./GroupBySelect";
import modalStyles from './dailyBriefModals.module.css';
import BriefViewBar from './BriefViewBar';
import EmployeeBriefView from './EmployeeBriefView';
import {
  type BriefViewMode,
  UNASSIGNED_EMPLOYEE_ID,
  getDayJournalBriefs,
  getDepartmentShiftOptions,
  getEmployeeOptions,
  getEmployeeRelevantBriefs,
  getUnjoinedBriefTargets,
  resolveMultiDeptShiftMatches,
} from './employeeBriefHelpers';
import { Button, Field, Input, Modal, Select, Switch, Textarea } from '@/app/src/ui';
import TimeOffCover from '@/app/src/components/TimeOffCover';
import { downloadPDF, generateEmailHTML } from '@/lib/documents';
import SmallLoader from '@/app/src/components/SmallLoader';
import capitalize from '@/lib/text';
import ImageUploader from '@/app/src/components/ImageUploader';
import scrollToElement from '@/lib/html_document';
import { useLocale, useTranslations } from 'next-intl';
import { getActionLogCategories } from '@/lib/config';
import { formatDeadlineDelay, getDeadlineDelayMinutes } from '@/lib/date';
import { safeUUID } from '@/lib/uuid';
import MentionsHelper from '@/app/src/components/MentionsHelper';
import { useTextTranslations } from '@/app/src/hooks/useTextTranslations';
import InvenassetSupplyPicker, {
  InvenassetSupplyDraftItem,
  InvenassetSupplyProductOption,
  InvenassetSupplyWarehouseOption,
} from '@/app/src/components/InvenassetSupplyPicker';
import formatTime12Hour from '@/lib/time';
import { sortShifts } from '../settings/page';
import Gallery from '@/app/src/components/Gallery';
import DatePicker, { registerLocale } from 'react-datepicker';
import Reports, { groupReports, groupReportsBy, type ReportGroupBy } from './Reports';
import { useBriefData } from './useBriefData';
import ShiftDialogs from './ShiftDialogs';
import { canCreateShift } from '@/lib/permissions';

registerLocale('es', es);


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
    () => new Intl.DateTimeFormat(locale, { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' }),
    [locale]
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
  const noAccessReport = (b: SavedBrief, r: Report) => readOnly(b) || !user || !!r.transfer_at
    || (!manager && (noAccessEditShort(b) || !(user.permissions.update_brief && (user.department_id === b.department_id || r.holder_id === user.id))));
  const {
    allBriefs, briefs, leads, company, shifts, setShifts, daysOff, departments, departmentsLoading,
    selectedDepartment, setSelectedDepartment, activeBriefId, setActiveBriefId, param_finding_id, param_task_id,
    param_brief_id, param_department_id, param_lead_id,
    dateString, loading, setLoading, updating, reloadBriefs, changeBrief, updateReports, savingRef,
    savingReports, showSubmit, setShowSubmit, submitErrors, invenassetConnected, setInvenassetConnected,
    departmentsWithoutBrief
  } = useBriefData();
  const [viewMode, setViewMode] = useState<BriefViewMode>(() => {
    if (param_brief_id || param_department_id) return 'department';
    if (param_lead_id) return 'employee';
    return manager ? 'department' : 'employee';
  });
  const effectiveViewMode: BriefViewMode = activeBriefId ? 'department' : viewMode;
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>(() => param_lead_id || user.id);
  const [joinTargetDeptId, setJoinTargetDeptId] = useState<string | null>(null);
  const [extraShifts, setExtraShifts] = useState<Record<string, string>>({});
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
  const [savingCover, setSavingCover] = useState(false)
  const [savingFinding, setSavingFinding] = useState(false)
  const [coverModal, setCoverModal] = useState<{ brief: SavedBrief; driverId: string; cover?: Covered } | null>(null)
  const [calloutTarget, setCalloutTarget] = useState<{ brief: SavedBrief; report: Report } | null>(null)
  const [exportingPDF, setExportingPDF] = useState<number | null>(null)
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

  const addCover = async (b: SavedBrief, cover: Covered, enableDriving: boolean, reportIds: number[]) => {
    setSavingCover(true);
    const action = b.covered.some(item => item.id === cover.id) ? 'update_cover' : 'add_cover';
    if (await changeBrief(b, action, {cover, enable_driving: enableDriving, report_ids: reportIds})) {
      setCoverModal(null);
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
      let payload: Record<string, unknown>;
      if (effectiveViewMode === 'employee' && joinShiftTargets.length > 0 && joinPrimaryDeptId) {
        const entries: { department_id: string; shift_id: number; manual: boolean }[] = [
          {
            department_id: joinPrimaryDeptId,
            shift_id: Number(selectedShift),
            manual: joinShiftTargets[0]?.manual === true,
          },
          ...multiShiftResolution.matched.map(m => ({
            department_id: m.departmentId,
            shift_id: Number(m.shiftId),
            manual: m.manual,
          })),
          ...multiShiftResolution.unmatched
            .filter(u => extraShifts[u.departmentId])
            .map(u => ({
              department_id: u.departmentId,
              shift_id: Number(extraShifts[u.departmentId]),
              manual: u.manual,
            })),
        ];
        payload = { date: dateString, entries };
      } else {
        payload = {
          department_id: departmentBrief?.department_id ?? selectedDepartment,
          shift_id: Number(selectedShift),
          date: dateString,
          manual: departmentsWithoutBrief.some(d => d.id === selectedDepartment),
        };
      }
      const res = await fetch("/api/brief", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        toast.error(translation('start_failed'));
        return;
      }
      setShowSelectShift(false);
      setSelectedShift("");
      setJoinTargetDeptId(null);
      setExtraShifts({});
      reloadBriefs();
    } catch {
      toast.error(translation('start_failed'));
    } finally {
      setLoading(false);
    }
  };

  const submitBrief = async (b: SavedBrief) => {
    if (await changeBrief(b, 'submit', showSubmit?.action === 'remove_transfer' ? {report_id: showSubmit.reportId} : {})) setShowSubmit(null);
  };

  const addFinding = async (b: SavedBrief, finding: Finding) => {
    if (savingFinding) return;
    setSavingFinding(true);
    findingDraftId.current ??= safeUUID();
    const ok = await changeBrief(b, 'finding', {
      finding: {id: findingDraftId.current, ...finding},
      mentioned_user_ids: mentionedUsers.filter(user_id => user_id !== user?.id),
    });
    setSavingFinding(false);
    if (ok) {
      if (mentionedUsers.length > 0) toast.success(translation('mentioned_users_notified'))
      toast.success(translation('added_new_finding'))
      findingDraftId.current = null;
      setShowAddFinding(false);
      setShowAddReportFinding(false);
      resetFindingForm();
    }
  };

  const changeTask = async (b: SavedBrief, task: Task) => {
    const previous = b.tasks.find(item => item.id === task.id);
    const changes: Record<string, unknown> = {id: task.id};
    if (task.text !== undefined && task.text !== previous?.text) changes.text = task.text;
    if (task.checked !== previous?.checked) changes.checked = task.checked;
    if (task.roll_to_next_brief !== previous?.roll_to_next_brief) changes.roll_to_next_brief = task.roll_to_next_brief;
    if (task.task_type !== undefined && task.task_type !== previous?.task_type) changes.task_type = task.task_type;
    if (task.assigned_to_user_id !== undefined && (task.assigned_to_user_id ?? null) !== (previous?.assigned_to_user_id ?? null)) {
      changes.assigned_to_user_id = task.assigned_to_user_id ?? null;
    }
    return await changeBrief(b, 'task', {task: changes});
  };

  const addTask = async (b: SavedBrief, task: Pick<Task, 'id' | 'text' | 'task_type' | 'created_at' | 'assigned_to_user_id'> & {custom_id: string}) => {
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

  const canEditFinding = (b: SavedBrief, f: Finding) => !readOnly(b) && !f.invenasset
    && (manager || (!noAccessEdit(b) && f.user_id === user.id));

  const saveFinding = async (b: SavedBrief, f: Finding) => {
    if (!editingFinding?.text.trim()) return;
    if (await changeBrief(b, 'edit_finding', {
      finding: {id: f.id, description: editingFinding.text.trim(), type: editingFinding.type},
    })) setEditingFinding(null);
  };

  const deleteFinding = async (b: SavedBrief, f: Finding) => {
    if (await changeBrief(b, 'delete_finding', {finding_id: f.id})) setEditingFinding(null);
  };
  const changeShift = async (b: SavedBrief, shift: string, user_id?: string) => {
    await changeBrief(b, 'shift', {shift_id: Number(shift), user_id});
  };

  const changeDrivingStatus = async (b: SavedBrief, driving_status: boolean, user_id?: string) => {
    await changeBrief(b, 'driving', {driving: driving_status, user_id});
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
        reloadBriefs();
      } else {
        const data = await res.json();
        const key = 'errors.' + data.error;
        toast.error(translation.has(key) ? translation(key) : (translation.has(data.error) ? translation(data.error) : translation('handoff_failed')));
        reloadBriefs();
      }
    } catch {
      toast.error(translation('handoff_failed'));
    } finally {
      savingRef.current = false;
    }
  };
  const duties = briefs.flatMap((b: SavedBrief) => b.duties ?? []);

  const [showAddFinding, setShowAddFinding] = useState(false)
  const [sendFindingToTracker, setSendFindingToTracker] = useState(false)
  const [invenassetTarget, setInvenassetTarget] = useState<'' | 'equipment' | 'supply'>('')
  const actionLogCategories = getActionLogCategories().sort((a: IdName, b: IdName) => a.name.localeCompare(b.name));
  const visibleFindingCategories = actionLogCategories.filter(c => c.name !== 'Invenasset');
  const findingDraftId = useRef<string | null>(null);
  const [findingCategory, setFindingCategory] = useState(visibleFindingCategories[0]?.name ?? '');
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
  const [showCreateBrief, setShowCreateBrief] = useState(false);
  const [newBriefDepartment, setNewBriefDepartment] = useState('');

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
  }, [findingFormOpen, isInvenassetEquipment, setInvenassetConnected]);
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
  }, [findingFormOpen, isInvenassetSupply, setInvenassetConnected]);
  const [showAddTask, setShowAddTask] = useState<number | null>(null);
  const [editingTask, setEditingTask] = useState<{id: string; text: string; taskType: string; assignedToUserId: string; confirmingDelete?: boolean} | null>(null);
  const [editingFinding, setEditingFinding] = useState<{id: string; text: string; type: string; confirmingDelete?: boolean} | null>(null);
  const [calloutHolderId, setCalloutHolderId] = useState<string>('NULL');
  const privateName = (name: React.ReactNode) => <span className="rr-mask">{name}</span>;
  const translation = useTranslations('DailyBrief');
  const tDashboard = useTranslations('Dashboard');
  const tReports = useTranslations('Reports');
  const tSidebar = useTranslations('Sidebar');
  const isEs = locale.startsWith('es');
  const dateLocale = isEs ? es : enUS;
  const taskTypeLabel = (raw?: string | null) => {
    switch (raw) {
      case 'Report follow-up': return translation('report_follow_up');
      case 'Site visit': return translation('site_visit');
      case 'Shop / vehicle': return translation('shop_vehicle');
      case 'Admin': return translation('admin');
      case 'Other': return translation('other');
      default: return raw || '';
    }
  };
  const reportDelay = (r: Report, date: string) => r.transfer_at ? 0 :
    getDeadlineDelayMinutes(r.check_before, timezone, r.timestamp ? new Date(r.timestamp) : now, date);

  const renderReportDeadline = (r: Report, briefDate: string) => {
    if (!r.check_before) return null;
    const delay = reportDelay(r, briefDate);
    return (
      <div className={delay > 0 ? 'check_before-b overdue' : 'check_before-b'}>
        {translation('check_before')} <span>{r.check_before}</span>
        {delay > 0 && <div>{translation('late_by', { delay: formatDeadlineDelay(delay) })}</div>}
      </div>
    );
  };
  const renderReportSource = (r: Report) => r.external_source === 'invenasset' ? 'InvenAsset' : r.source;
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
    const completedBy = r.checked
      ? (r.completed_by_name
        || (r.completed_by ? leads.find(u => u.id === r.completed_by)?.name : null)
        || r.holder_name
        || (r.holder_id ? leads.find(u => u.id === r.holder_id)?.name : null))
      : null;
    const completedAt = r.checked && r.timestamp ? briefTime.format(new Date(r.timestamp)) : null;
    return (
      <div className="report-name" key={`invenasset_info_${r.id}`}>
        <div>
          {tr(r.name)}
          {r.description && <details className="report-description"
            onToggle={event => {
              if (event.currentTarget.open) document.querySelectorAll('.report-description[open]').forEach(node => { if (node !== event.currentTarget) node.removeAttribute('open'); });
            }}>
            <summary aria-label={translation('report_description')} aria-describedby={`report-description-${b.id}-${r.id}`}>
              <BriefIcon name="info" size={18} />
            </summary>
            <span role="tooltip" id={`report-description-${b.id}-${r.id}`}>{tr(r.description)}</span>
          </details>}
        </div>
        {r.transferred_from && <small className="text-muted d-block"><BriefIcon name="calendar" size={14} /> {translation('report_transferred_from', {date: transferDate.format(new Date(r.transferred_from))})}</small>}
        {dueInfo && <div className="invenasset-task-meta">
          <span className="invenasset-due-date">{translation('invenasset_due_date', { date: dueInfo.formattedDate })}</span>
          {dueInfo.overdueDays > 0 && (
            <span className="invenasset-overdue-badge">{translation('invenasset_overdue_days', { days: dueInfo.overdueDays })}</span>
          )}
        </div>}
        {(completedBy || completedAt) && (
          <div className="report-completed-meta">
            {completedBy && translation.rich('report_completed_by', { name: completedBy, privateName })}
            {completedBy && completedAt ? ' · ' : ''}
            {completedAt}
          </div>
        )}
      </div>
    );
  };
  const canRescheduleReport = (r: Report, b: SavedBrief) => !r.external_source && !r.checked
    && (manager ? !readOnly(b) : !noAccessEditShort(b)
      && (r.holder_id ? r.holder_id === user?.id : b.department_id === user?.department_id));

  const renderReportActions = (r: Report, b: SavedBrief) => (
    <div className="report-actions">
      <button type="button" className={icons.action + " " + icons.warning} title={translation('report_finding_tooltip')} aria-label={translation('report_finding_tooltip')} disabled={readOnly(b) || (!manager && noAccessEdit(b))} onClick={() => addReportFinding(r, b)}><BriefIcon name="finding" size={17} /></button>
      {!r.transfer_at && canRescheduleReport(r, b) && (
        <button type="button" className={icons.action} title={translation('transfer_report')} aria-label={translation('transfer_report')} disabled={savingReports.includes(r.id)}
          onClick={() => setReportTransfer({briefId: b.id, report: r})}><BriefIcon name="calendar" /></button>
      )}
    </div>
  );

  const renderReportStatus = (r: Report, b: SavedBrief) => r.transfer_at ? (
    <div className="report-rescheduled">
      <span><BriefIcon name="calendar" size={14} /> {translation('report_transferred_to', {date: transferDate.format(new Date(r.transfer_at))})}</span>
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
        return meterSteps[0].meter_name || r.metric || tReports('metric_metric');
      }
    }
    return r.metric ?? tReports('metric_none');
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

  const [findingReport, setFindingReport] = useState<Report>();
  const [findingBrief, setFindingBrief] = useState<SavedBrief>();
  const reportPassesFilter = (r: Report, day_time = filters.day_time, duty: {user_id: string} | null = filters.duty, user_id = filters.user_id) => {
    const matchesUser = !user_id || r.holder_id === user_id || (user_id === user.id && !r.holder_id);
    return (!day_time || day_time.toLowerCase() === r.day_time.toLowerCase()) && (!duty || duty.user_id === r.holder_id) && matchesUser;
  }

  const departmentBrief = briefs.find(b => b.is_department_journal);
  const dayBriefs = useMemo(() => getDayJournalBriefs(allBriefs, dateString), [allBriefs, dateString]);
  const translatableTexts = useMemo(() => {
    const items: string[] = [];
    for (const dep of departments) {
      if (dep.name) items.push(dep.name);
    }
    for (const dep of departmentsWithoutBrief) {
      if (dep.name) items.push(dep.name);
    }
    if (user.department) items.push(user.department);
    for (const lead of leads) {
      if (lead.department) items.push(lead.department);
    }
    const sourceBriefs = effectiveViewMode === 'employee' ? dayBriefs : briefs;
    for (const brief of sourceBriefs) {
      if (brief.department_name) items.push(brief.department_name);
      for (const r of brief.reports ?? []) {
        if (r.name) items.push(r.name);
        if (r.description) items.push(r.description);
      }
      for (const f of brief.findings ?? []) {
        if (f.description) items.push(f.description);
      }
      for (const task of brief.tasks ?? []) {
        if (task.text) items.push(task.text);
      }
      for (const h of brief.handoffs ?? []) {
        if (h.reason) items.push(h.reason);
        if (h.notes) items.push(h.notes);
      }
      if (brief.notes) items.push(brief.notes);
    }
    return items;
  }, [briefs, dayBriefs, departments, departmentsWithoutBrief, effectiveViewMode, leads, user.department]);
  const tr = useTextTranslations(translatableTexts);
  const localizeBriefForExport = (brief?: SavedBrief) => {
    if (!brief) return brief;
    return {
      ...brief,
      department_name: brief.department_name ? tr(brief.department_name) : brief.department_name,
      notes: brief.notes ? tr(brief.notes) : brief.notes,
      reports: brief.reports?.map((r) => ({
        ...r,
        name: tr(r.name),
        description: r.description ? tr(r.description) : r.description,
      })) ?? brief.reports,
      findings: brief.findings?.map((f) => ({ ...f, description: tr(f.description) })) ?? brief.findings,
      tasks: brief.tasks?.map((task) => ({ ...task, text: tr(task.text) })) ?? brief.tasks,
    };
  };
  const activeDeptId = departmentBrief?.department_id ?? selectedDepartment;
  const departmentShifts = shifts.filter(s => !s.archived &&
    (!s.department_id || !activeDeptId || String(s.department_id) === String(activeDeptId)));
  const canAddShift = canCreateShift(user, company?.leads_can_edit_schedule !== false);

  const addShift = async (from: string, to: string) => {
    if (!canAddShift) return false;
    const name = `${formatTime12Hour(from)} - ${formatTime12Hour(to)}`;
    setLoading(true);
    try {
      const response = await fetch('/api/shift', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, department_id: joinPrimaryDeptId || activeDeptId || undefined }),
      });
      if (!response.ok) throw new Error('shift');
      const { shift }: { shift: Shift } = await response.json();
      invalidateClientCache('/api/shifts');
      setShifts(prev => sortShifts([...prev, shift]));
      reloadBriefs();
      toast.success(translation('shiftAdded', { name }));
      return true;
    } catch {
      toast.error(translation('load_failed'));
      return false;
    } finally {
      setLoading(false);
    }
  };
  const [filters, setFilters] = useState<{user_id: string, day_time: string, duty: Duty | null}>({
    user_id: '',
    day_time: '',
    duty: null,
  })
  const [groupBy, setGroupBy] = useState<ReportGroupBy>('status');
  const defaultFilterKeyRef = useRef<string>('');
  useEffect(() => {
    if (loading || !briefs.length) return;
    const key = `${selectedDepartment ?? ''}|${dateString}|${activeBriefId ?? ''}`;
    if (defaultFilterKeyRef.current === key) return;
    defaultFilterKeyRef.current = key;
    const hasMyReports = briefs.some(b => b.reports.some(r =>
      r.holder_id === user.id && !r.archived && !r.cancelled_at && !r.transfer_at
    ));
    setFilters(prev => ({ ...prev, user_id: hasMyReports ? user.id : '' }));
  }, [loading, briefs, selectedDepartment, dateString, activeBriefId, user.id]);
  useEffect(() => {
    if (!loading && param_finding_id && briefs.length > 0) {
      setTimeout(() => scrollToElement(`finding_div_${param_finding_id}`), 150);
    }
  }, [loading, param_finding_id, briefs.length]);
  useEffect(() => {
    if (!loading && param_task_id && briefs.length > 0) {
      setTimeout(() => scrollToElement(`task_label_${param_task_id}`), 150);
    }
  }, [loading, param_task_id, briefs.length]);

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
  const departments_to_display = useMemo(
    () => departments.filter(d => manager || user?.permissions.see_all_briefs
      || d.id === user?.department_id || allBriefs.some(b => b.department_id === d.id)),
    [departments, manager, user, allBriefs]
  );
  const { employees: employeeOptions, unassignedCount } = useMemo(
    () => getEmployeeOptions({ leads, currentUser: user, dayBriefs, departmentsToDisplay: departments_to_display }),
    [leads, user, dayBriefs, departments_to_display]
  );
  const isUnassignedView = effectiveViewMode === 'employee' && manager
    && selectedEmployeeId === UNASSIGNED_EMPLOYEE_ID && unassignedCount > 0;
  const activeEmployeeId = isUnassignedView
    ? UNASSIGNED_EMPLOYEE_ID
    : (employeeOptions.some(e => e.id === selectedEmployeeId) ? selectedEmployeeId : user.id);
  const selectedEmployee = isUnassignedView
    ? null
    : (employeeOptions.find(e => e.id === activeEmployeeId) ?? null);
  const unjoinedTargets = useMemo(
    () => getUnjoinedBriefTargets({
      dayBriefs,
      departments,
      departmentsWithoutBrief,
      daysOff,
      shifts,
      user,
      manager,
      dateString,
      todayString,
    }),
    [dayBriefs, departments, departmentsWithoutBrief, daysOff, shifts, user, manager, dateString, todayString]
  );
  const joinShiftTargets = effectiveViewMode !== 'employee' || pendingHandoff
    ? []
    : (joinTargetDeptId
      ? unjoinedTargets.filter(t => t.departmentId === joinTargetDeptId)
      : unjoinedTargets);
  const joinPrimaryDeptId = pendingHandoff?.brief.department_id
    ?? (effectiveViewMode === 'employee' ? joinShiftTargets[0]?.departmentId : null)
    ?? departmentBrief?.department_id
    ?? selectedDepartment;
  const joinModalShifts = getDepartmentShiftOptions(shifts, joinPrimaryDeptId);
  const multiShiftResolution = (effectiveViewMode !== 'employee' || pendingHandoff || joinShiftTargets.length <= 1 || !selectedShift || !joinPrimaryDeptId)
    ? { matched: [], unmatched: [] }
    : resolveMultiDeptShiftMatches({
        primaryShiftId: selectedShift,
        primaryDepartmentId: joinPrimaryDeptId,
        targets: joinShiftTargets,
        shifts,
      });
  const openEmployeeJoinShift = (deptId?: string) => {
    setPendingHandoff(null);
    setJoinTargetDeptId(deptId ?? null);
    setExtraShifts({});
    const targetDeptId = deptId ?? unjoinedTargets[0]?.departmentId ?? null;
    const activeOwnDuty = dayBriefs
      .flatMap(b => b.duties ?? [])
      .find(d => d.user_id === user.id && !d.ended_at && d.shift);
    let initialShift = "";
    if (targetDeptId && activeOwnDuty?.shift) {
      const deptOptions = getDepartmentShiftOptions(shifts, targetDeptId);
      const matched = deptOptions.find(s => s.name.trim().toLowerCase() === activeOwnDuty.shift.trim().toLowerCase());
      if (matched) initialShift = String(matched.id);
    }
    setSelectedShift(initialShift);
    setShowSelectShift(true);
  };
  const exportTargetBrief = effectiveViewMode === 'employee'
    ? (isUnassignedView ? undefined : getEmployeeRelevantBriefs({
        dayBriefs,
        employeeId: activeEmployeeId,
        employeeDepartmentId: selectedEmployee?.departmentId ?? user.department_id ?? null,
      })[0])
    : briefs.find(b => b.department_id === selectedDepartment);
  const selectedDepObj = departments.find((d) => String(d.id) === String(selectedDepartment));
  const timeOffCoverNotices = loading || dateString !== todayString ? [] : departments
    .filter(d => d.id !== selectedDepartment)
    .map(d => {
      const journals = allBriefs.filter(b => b.department_id === d.id && b.date === dateString && b.is_department_journal);
      const covered = journals.flatMap(b => b.reports).filter(r => r.holder_id === user.id && r.is_time_off_cover
        && !r.checked && !r.archived && !r.cancelled_at && !r.transfer_at);
      const names = [...new Set(covered.map(r => r.planned_holder_name).filter((name): name is string => !!name))];
      return { department: d, count: covered.length, names: names.join(', ') };
    })
    .filter(notice => notice.count > 0);
  const depWorkingToday = !selectedDepObj || isDepartmentWorkingOn(dateString, selectedDepObj, daysOff, departmentShifts);
  const canStart = dateString === todayString && !!selectedDepartment && (!activeBriefId || !!departmentBrief)
    && (!!departmentBrief || depWorkingToday)
    && (!departmentBrief || !readOnly(departmentBrief)) && (manager
      || (user?.permissions.update_brief && (user.department_id === (departmentBrief?.department_id ?? selectedDepartment)
        || departmentBrief?.reports.some(r => r.holder_id === user.id))));

  function getGreeting() {
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', hourCycle: 'h23' }).format(now));

    if (hour >= 5 && hour < 12) return tDashboard('good_morning')
    if (hour >= 12 && hour < 18) return tDashboard('good_afternoon')
    if (hour >= 18 && hour < 22) return tDashboard('good_evening')
    return tDashboard('good_night')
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
                      <option key={u.id} value={u.id}>{u.department ? `${u.name} - ${tr(u.department)}` : u.name}</option>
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
  
  const canSetUpReports = user.id === user.main_admin_id || (user.permissions.edit_reports && user.permissions.see_reports_page);
  const needsReports = dateString === todayString && !activeBriefId && !loading && company?.has_reports === false
    && !allBriefs.some(b => b.date === todayString && b.reports?.length);

  const showCantSeeDepartment = !allBriefs.some(b =>
    b.date === todayString && (
      b.is_department_journal
        ? b.duties?.some(d => d.user_id === user.id)
        : b.lead_id === user.id
    )
  ) && !loading && canStart && departmentsWithoutBrief.length > 0;
  return (
    <div className="daily-brief">
      <div className='db-header flex _1'>
        <div>
          <div className='flex _2'>
            <h1>
              {effectiveViewMode === 'employee'
                ? (isUnassignedView
                  ? translation('group_unassigned_name')
                  : (activeEmployeeId === user.id ? translation('my_work') : (selectedEmployee?.name || translation('daily_work'))))
                : (tr(departments.find((dep) => dep.id === selectedDepartment)?.name ?? (selectedDepartment === user.department_id ? user.department : null)) || translation('daily_work'))}
              {' '}<span style={{ color: '#98A2B3' }}>— {tSidebar('daily_brief')}</span>
            </h1>
            <div className='role'>{user?.role && capitalize(user?.role)}</div>
          </div>
          <div className='time'>{format(date, isEs ? "EEEE, d 'de' MMMM 'de' yyyy" : 'EEEE, MMMM dd, yyyy', { locale: dateLocale })} · {getGreeting()}, {user?.name}{updating && <span className='spinner-border brief-updating' role='status' aria-label={translation('updating')} />}</div>
        </div>
        <div className='flex _3'>
          <DatePicker className="picker input button-w" locale={isEs ? 'es' : undefined} selected={date} onChange={(d: Date | null) => d && setDate(d)} dateFormat={`${isToday(date) ? `'${tDashboard('production.today').replace(/'/g, "''")}' · ` : isYesterday(date) ? `'${tDashboard('production.yesterday').replace(/'/g, "''")}' · ` : ""}${isEs ? 'EEE, dd MMM' : 'EEE, MMM dd'}`} maxDate={new Date()}></DatePicker>
          <VideoGuide />
          {user && <TimeOffCover userId={user.id} onSaved={reloadBriefs} />}
          <div className={'button-w email' + (!exportTargetBrief ? ' d' : '')} onClick={() => { if (exportTargetBrief) generateEmailHTML(localizeBriefForExport(exportTargetBrief)); }} ><BriefIcon name="mail" /> {translation('copy_for_email')}</div>
          <div className={'button-w pdf' + (!exportTargetBrief || exportingPDF !== null ? ' d' : '')} aria-busy={exportingPDF !== null && exportingPDF === exportTargetBrief?.id} onClick={async () => {
            if (!exportTargetBrief || exportingPDF !== null) return;
            setExportingPDF(exportTargetBrief.id);
            try { await downloadPDF(localizeBriefForExport(exportTargetBrief)!); } finally { setExportingPDF(null); }
          }}>{exportingPDF !== null && exportingPDF === exportTargetBrief?.id ? <span className='spinner-border brief-updating' role='status' aria-label={translation('updating')} /> : <BriefIcon name="file" />} {translation('save_as_pdf')}</div>
          {effectiveViewMode === 'employee'
            ? (unjoinedTargets.length > 0 && (
              <div className='button-w join-shift' onClick={() => openEmployeeJoinShift()}>{translation('start_duty')}</div>
            ))
            : (canStart && user && !((departmentBrief?.duties ?? duties).some((d) => d.user_id === user.id && !d.ended_at)) && (
              <div className='button-w join-shift' onClick={() => {setPendingHandoff(null); setJoinTargetDeptId(null); setExtraShifts({}); setSelectedShift(""); setShowSelectShift(true)}}>{translation('start_duty')}</div>
            ))}
        </div>
      </div>
      <div>
      {needsReports && <section className={setupStyles.setup} aria-labelledby="brief-setup-title">
        <div className={setupStyles.icon}>
          <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="5" y="4" width="14" height="18" rx="3"/>
            <rect x="9" y="2" width="6" height="4" rx="1" fill="var(--db-brand-tint)"/>
            <path d="m8.5 13 2.5 2.5 4.5-5"/>
          </svg>
        </div>
        <div className={setupStyles.copy}>
          <h2 id="brief-setup-title">{translation(canSetUpReports ? "setup_title" : "setup_waiting")}</h2>
          <p>{translation(canSetUpReports ? "setup_explain" : "setup_readonly")}</p>
        </div>
        {canSetUpReports && <Link className={setupStyles.link} href="/reports">{translation("setup_reports")} <span aria-hidden="true">→</span></Link>}
      </section>}
        <BriefViewBar
          viewMode={effectiveViewMode}
          onChangeViewMode={next => {
            setActiveBriefId(null);
            setViewMode(next);
            setShowAddFinding(false);
            setShowAddTask(null);
            setEditingTask(null);
            setEditingFinding(null);
          }}
          loading={loading}
          departmentsLoading={departmentsLoading}
          departmentsToDisplay={departments_to_display}
          selectedDepartment={selectedDepartment}
          onSelectDepartment={deptId => {
            setActiveBriefId(null);
            setSelectedDepartment(deptId);
            setFilters(prev => ({ ...prev, duty: null, user_id: '', day_time: '' }));
          }}
          allBriefs={allBriefs}
          dateString={dateString}
          user={user}
          manager={manager}
          employees={employeeOptions}
          selectedEmployeeId={activeEmployeeId}
          onSelectEmployee={empId => {
            setSelectedEmployeeId(empId);
            setShowAddFinding(false);
            setShowAddTask(null);
            setEditingTask(null);
            setEditingFinding(null);
          }}
          unassignedCount={unassignedCount}
          showCantSeeDepartment={showCantSeeDepartment}
          onCantSeeDepartment={() => setShowCreateBrief(true)}
          tr={tr}
        />
        {effectiveViewMode === 'department' && !loading && briefs.length > 0 && (<div style={{display: 'flex', justifyContent: 'space-between'}}>
          <div className='duties-filter'>
            {(departmentBrief?.duties ?? duties).map((duty) => {
              return (
                <div
                  className={'duty-filter' + (filters.duty && filters.duty.user_id === duty.user_id ? " selected" : "")} 
                  key={`duty-filter-${duty.user_id}-${duty.shift_id}`} 
                  onClick={() => (setFilters(prev => {return {...prev, duty: duty}}))}
                >{duty.shift} · {!isToday(date) || duty.ended_at ? translation('duty_closed') : translation('duty_open')}</div>
              )})}
              <div className={!filters.duty ? " selected" : ""} onClick={() => { setFilters(prev => {return {...prev, duty: null}}) }} >{translation('all_shifts')}</div>
          </div>
          <div className='opened-at'>
            {filters.duty && translation('duty_opened_at', { time: briefTime.format(new Date(filters.duty.started_at)), name: leads?.find((user: User) => filters.duty && user.id === filters.duty.user_id)?.name ?? '' })}
          </div>
        </div>)}
        {(effectiveViewMode === 'department' || activeEmployeeId !== user.id) && timeOffCoverNotices.map(notice => (
          <section className={coverNoticeStyles.notice} key={notice.department.id}>
            <svg className={coverNoticeStyles.icon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 7v5l3 2" />
            </svg>
            <div className={coverNoticeStyles.content}>
              <p className={coverNoticeStyles.title}>
                {translation('time_off_cover_title', { count: notice.count, department: tr(notice.department.name) })}
              </p>
              <p className={coverNoticeStyles.body}>
                {translation.rich('time_off_cover_body', { count: notice.count, name: notice.names, department: tr(notice.department.name), privateName })}
              </p>
            </div>
            <Button variant="primary" size="sm" className={coverNoticeStyles.open} onClick={() => {
              setActiveBriefId(null);
              setViewMode('department');
              setSelectedDepartment(notice.department.id);
              setFilters(prev => ({ ...prev, duty: null, user_id: '', day_time: '' }));
            }}>{translation('time_off_cover_open', { department: tr(notice.department.name) })}</Button>
          </section>
        ))}
        {loading ?
         (<div className='briefs brief-loading-skeleton' aria-busy='true'><Loader block /><Loader block small /><div className='brief-loading-columns'><Loader block /><div><Loader block /><Loader block /><Loader block /></div></div></div>)
         : (<div className='briefs'>
                <ShiftDialogs
                  open={showSelectShift}
                  shifts={joinModalShifts}
                  selectedShift={selectedShift}
                  setSelectedShift={value => {
                    setSelectedShift(value);
                    setExtraShifts({});
                  }}
                  onClose={() => { setShowSelectShift(false); setPendingHandoff(null); setJoinTargetDeptId(null); setExtraShifts({}); }}
                  onAdd={canAddShift ? addShift : undefined}
                  autoMatchedDepartments={multiShiftResolution.matched.map(m => tr(m.departmentName))}
                  unmatchedDepartments={multiShiftResolution.unmatched.map(u => ({ ...u, departmentName: tr(u.departmentName) }))}
                  extraShifts={extraShifts}
                  onExtraShiftChange={(deptId, shiftId) => setExtraShifts(prev => ({ ...prev, [deptId]: shiftId }))}
                  onConfirm={() => {
                    if (pendingHandoff) handoffBrief(pendingHandoff.brief, 'accept', pendingHandoff.handoff, Number(selectedShift));
                    else startMyBrief();
                  }}
                />
                {(() => {
                  const transferBrief = reportTransfer ? allBriefs.find(b => b.id === reportTransfer.briefId) : undefined;
                  const submitBriefTarget = showSubmit ? allBriefs.find(b => b.id === showSubmit.briefId) : undefined;
                  const handoffConfirmBrief = handoffConfirm ? allBriefs.find(b => String(b.id) === String(handoffConfirm.briefId)) : undefined;
                  const calloutBrief = calloutTarget ? (allBriefs.find(b => b.id === calloutTarget.brief.id) ?? calloutTarget.brief) : undefined;
                  return (
                    <>
                      <Modal
                        open={Boolean(reportTransfer && transferBrief && !readOnly(transferBrief))}
                        onClose={() => setReportTransfer(null)}
                        title={translation('transfer_report')}
                        subtitle={tr(reportTransfer?.report.name)}
                        footer={
                          transferBrief ? (
                            <div className={modalStyles.footerEnd}>
                              <Button variant="secondary" size="md" disabled={reportTransfer ? savingReports.includes(reportTransfer.report.id) : false} onClick={() => setReportTransfer(null)}>{translation('cancel')}</Button>
                              <Button variant="primary" size="md" type="submit" form={`transfer-report-form-${transferBrief.id}`} disabled={reportTransfer ? savingReports.includes(reportTransfer.report.id) : false}>{translation('transfer_report')}</Button>
                            </div>
                          ) : null
                        }
                      >
                        {reportTransfer && transferBrief && (
                          <form id={`transfer-report-form-${transferBrief.id}`} className={modalStyles.stack} onSubmit={async (event) => {
                            event.preventDefault();
                            const transferAt = new FormData(event.currentTarget).get('transfer_at');
                            if (await changeBrief(transferBrief, 'transfer', {report_id: reportTransfer.report.id, transfer_at: transferAt})) setReportTransfer(null);
                          }}>
                            <Field label={translation('date')}>
                              <Input name='transfer_at' type='date' required
                                min={format(addDays(parse(transferBrief.date, 'yyyy-MM-dd', new Date()), 1), 'yyyy-MM-dd')} />
                            </Field>
                          </form>
                        )}
                      </Modal>
                      <Modal
                        open={Boolean(showSubmit && submitBriefTarget)}
                        onClose={async () => {
                          if (showSubmit && submitBriefTarget && await changeBrief(submitBriefTarget, showSubmit.action, {report_id: showSubmit.reportId})) setShowSubmit(null);
                        }}
                        title={`${translation('submit_daily_brief')}?`}
                        footer={
                          showSubmit && submitBriefTarget ? (
                            <div className={modalStyles.footerEnd}>
                              <Button variant="secondary" size="md" onClick={async () => {
                                if (await changeBrief(submitBriefTarget, showSubmit.action, {report_id: showSubmit.reportId})) setShowSubmit(null);
                              }}>{translation(showSubmit.action === 'remove_transfer' ? 'cancel_submit_transfer' : 'cancel_submit')}</Button>
                              <Button
                                variant="primary"
                                size="md"
                                disabled={Boolean(submitErrors.pending.length || submitErrors.overdue.length)}
                                onClick={() => {if (!submitErrors.pending.length && !submitErrors.overdue.length) submitBrief(submitBriefTarget)}}
                              >
                                {translation('submit_brief')}
                              </Button>
                            </div>
                          ) : null
                        }
                      >
                        {showSubmit && submitBriefTarget && (
                          <div className={modalStyles.stack}>
                            {!submitErrors.pending.length && !submitErrors.overdue.length && (
                              <p className={modalStyles.modalBodyText}>{translation(submitBriefTarget.reports.some(r => r.transfer_at) ? 'submit_transferred_reports' : 'submit_whole_day')}</p>
                            )}
                            <div className={modalStyles.warningBanner}>
                              <div>{translation('after_submission')} <strong>{translation('read_only')}</strong></div>
                              <div>{translation('freezed')}</div>
                              <div>{translation(showSubmit.action === 'remove_transfer' ? 'cancel_submit_transfer_notice' : 'cancel_submit_notice')}</div>
                            </div>
                            {submitErrors.pending.length > 0 && (
                              <div className={modalStyles.warningBanner}>
                                <strong>{translation('pending_reports')}</strong>
                                <ul className={modalStyles.reportList}>{submitErrors.pending.map(r => <li key={r.id}>{[tr(r.name), capitalize(r.day_time), r.shift_name].filter(Boolean).join(', ')}</li>)}</ul>
                              </div>
                            )}
                            {submitErrors.overdue.length > 0 && (
                              <div className={modalStyles.dangerBanner}>
                                <strong>{translation('overdue_reports')}</strong>
                                <ul className={modalStyles.reportList}>{submitErrors.overdue.map(r => <li key={r.id}>{[tr(r.name), capitalize(r.day_time), r.shift_name, r.check_before].filter(Boolean).join(', ')}</li>)}</ul>
                              </div>
                            )}
                          </div>
                        )}
                      </Modal>
                      <Modal
                        open={Boolean(handoffConfirm && handoffConfirmBrief)}
                        onClose={() => setHandoffConfirm(null)}
                        title={handoffConfirm ? `${translation(handoffConfirm.reportsOnly ? 'transfer_reports' : handoffConfirm.isDirect ? 'transfer_shift' : 'handoff_daily_brief')}?` : ''}
                        footer={
                          handoffConfirm && handoffConfirmBrief ? (
                            <div className={modalStyles.footerEnd}>
                              <Button variant="secondary" size="md" onClick={() => setHandoffConfirm(null)}>{translation('cancel')}</Button>
                              <Button
                                variant="primary"
                                size="md"
                                onClick={() => {
                                  handoffBrief(
                                    handoffConfirmBrief,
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
                        open={Boolean(calloutTarget && calloutBrief)}
                        onClose={() => setCalloutTarget(null)}
                        title={`${translation('call_out_report')} "${tr(calloutTarget?.report.name ?? '')}"?`}
                        subtitle={translation('assign_another')}
                        footer={
                          calloutTarget && calloutBrief ? (
                            <div className={modalStyles.footerEnd}>
                              <Button variant="secondary" size="md" onClick={() => setCalloutTarget(null)}>{translation('cancel')}</Button>
                              <Button
                                variant="primary"
                                size="md"
                                onClick={async () => {
                                  if (await changeBrief(calloutBrief, 'reassign', {
                                    report_id: calloutTarget.report.id,
                                    holder_id: calloutHolderId === 'NULL' ? null : calloutHolderId
                                  })) setCalloutTarget(null);
                                }}
                              >
                                {translation('confirm')}
                              </Button>
                            </div>
                          ) : null
                        }
                      >
                        {calloutBrief && (
                          <Field label={translation('assignee')}>
                            <Select id='new_holder_id' value={calloutHolderId} onChange={(e) => setCalloutHolderId(e.target.value)}>
                              <option value="NULL">{translation('dont_assign')}</option>
                              {[true, false].map(local => (
                                <optgroup key={String(local)} label={translation(local ? 'department_employees' : 'other_employees')}>
                                  {leads.filter(u => !u.archived && (u.permissions.update_brief || u.id === company?.main_admin_id)
                                    && (u.department_id === calloutBrief.department_id) === local)
                                    .sort((a, b) => a.name.localeCompare(b.name)).map(u => (
                                      <option value={u.id} key={u.id}>{u.name}</option>
                                    ))}
                                </optgroup>
                              ))}
                            </Select>
                          </Field>
                        )}
                      </Modal>
                      <Modal
                        open={Boolean(invenassetStepModal)}
                        onClose={() => setInvenassetStepModal(null)}
                        title={translation('invenasset_complete_task')}
                        subtitle={tr(invenassetStepModal?.report.name)}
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
                                    .map(s => `${s.meter_name || tReports('metric_metric')}: ${(modal.values[String(s.step_id)] ?? '').trim()}`)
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
                                      <ReportMark checked />
                                      <span>{idx + 1}. {step.text || step.meter_name}</span>
                                    </label>
                                    {hasMeter && (
                                      <div className={modalStyles.stepMetric}>
                                        <span className={modalStyles.stepMetricLabel}>{step.meter_name || tReports('metric_metric')}:</span>
                                        <Input
                                          type='number'
                                          step='any'
                                          placeholder={translation('metric_value_placeholder')}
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
                    </>
                  );
                })()}
                {coverModal && (
                  <CoverageModal
                    brief={allBriefs.find(b => b.id === coverModal.brief.id) ?? coverModal.brief}
                    initialDriver={coverModal.driverId}
                    initialCover={coverModal.cover}
                    manager={manager}
                    employees={leads}
                    saving={savingCover}
                    close={() => setCoverModal(null)}
                    save={addCover}
                  />
                )}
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
                  title={translation('add_finding_modal', {name: tr(findingReport?.name?.trim() || "")})}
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
                            onClick={() => submitFindingForm(findingBrief, 'modal', translation('finding_related_to_report', { name: tr(findingReport?.name?.trim() || '') }))}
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
            <Modal
              open={!loading && showCreateBrief}
              onClose={() => {setShowCreateBrief(false)}}
              title={"Start your department's brief manually:"}
              footer={
                <div className={modalStyles.footerEnd}>
                  <Button
                    variant="secondary"
                    size="md"
                    disabled={savingFinding}
                    onClick={() => { setShowCreateBrief(false) }}
                  >
                    {translation('cancel')}
                  </Button>
                  <Button
                    variant="primary"
                    size="md"
                    disabled={newBriefDepartment === ""}
                    onClick={() => {
                      setShowCreateBrief(false);
                      setActiveBriefId(null);
                      setSelectedDepartment(newBriefDepartment);
                      setPendingHandoff(null);
                      setSelectedShift("");
                      setShowSelectShift(true);
                    }}
                  >
                    {translation('start_my_brief')}
                  </Button>
                </div>
              }
            >
              <Select id={`start_new_brief`} value={newBriefDepartment} onChange={(e) => setNewBriefDepartment(e.target.value)}>
                <option value="">Select department</option>
                {departmentsWithoutBrief.map(d => (<option key={d.id} value={d.id}>{tr(d.name)}</option>))}
              </Select>
            </Modal>
            {effectiveViewMode === 'employee' && user ? (
              <EmployeeBriefView
                user={user}
                leads={leads}
                shifts={shifts}
                company={company}
                manager={manager}
                dateString={dateString}
                todayString={todayString}
                timezone={timezone}
                locale={locale}
                dayBriefs={dayBriefs}
                selectedEmployeeId={activeEmployeeId}
                selectedEmployee={selectedEmployee}
                isUnassignedView={isUnassignedView}
                unjoinedTargets={unjoinedTargets}
                briefTime={briefTime}
                tr={tr}
                privateName={privateName}
                readOnly={readOnly}
                noAccessEditShort={noAccessEditShort}
                noAccessEdit={noAccessEdit}
                noAccessHandoff={noAccessHandoff}
                noAccessReport={noAccessReport}
                reportDelay={reportDelay}
                renderReportDeadline={renderReportDeadline}
                renderReportTitle={renderReportTitle}
                renderReportSource={renderReportSource}
                renderReportActions={renderReportActions}
                renderReportStatus={renderReportStatus}
                getReportMetricLabel={getReportMetricLabel}
                savingReports={savingReports}
                savingCover={savingCover}
                savingFinding={savingFinding}
                updateReports={updateReports}
                openInvenassetStepModal={openInvenassetStepModal}
                onCallout={(report, brief) => {
                  setCalloutTarget({ brief, report });
                  setCalloutHolderId('NULL');
                }}
                changeShift={changeShift}
                changeDriving={changeDrivingStatus}
                addCover={(brief, driverId) => setCoverModal({ brief, driverId })}
                editCover={(brief, cover) => setCoverModal({ brief, driverId: cover.driver_id ?? user.id, cover })}
                removeCover={removeCover}
                onJoinShift={openEmployeeJoinShift}
                onAcceptHandoff={(brief, handoff, defaultShift) => {
                  setPendingHandoff({ brief, handoff });
                  setJoinTargetDeptId(null);
                  setExtraShifts({});
                  setSelectedShift(defaultShift);
                  setShowSelectShift(true);
                }}
                onDeclineHandoff={(brief, handoff) => {
                  setDecliningHandoff({ brief, handoff });
                  setDeclineReason("");
                }}
                onOpenDepartment={deptId => {
                  setActiveBriefId(null);
                  setViewMode('department');
                  setSelectedDepartment(deptId);
                  setFilters(prev => ({ ...prev, duty: null, user_id: '', day_time: '' }));
                }}
                canEditFinding={canEditFinding}
                editingFinding={editingFinding}
                setEditingFinding={setEditingFinding}
                saveFinding={saveFinding}
                deleteFinding={deleteFinding}
                showAddFinding={showAddFinding}
                setShowAddFinding={setShowAddFinding}
                resetFindingForm={resetFindingForm}
                renderFindingFormFields={renderFindingFormFields}
                isFindingSubmitDisabled={isFindingSubmitDisabled}
                submitFindingForm={submitFindingForm}
                showAddTask={showAddTask}
                setShowAddTask={setShowAddTask}
                editingTask={editingTask}
                setEditingTask={setEditingTask}
                changeTask={changeTask}
                addTask={addTask}
                deleteTask={deleteTask}
                handoffFrom={handoffFrom}
                setHandoffFrom={setHandoffFrom}
                handoffTo={handoffTo}
                setHandoffTo={setHandoffTo}
                handoffShift={handoffShift}
                setHandoffShift={setHandoffShift}
                onRequestHandoffConfirm={setHandoffConfirm}
              />
            ) : briefs.length == 0 || !user
              ? (<div></div>) 
              : briefs.map((b: SavedBrief) => {
                if (user){
                const duties = b.is_department_journal ? b.duties
                  : [{user_id: b.lead_id, name: b.lead_name, shift_id: b.shift_id, shift: b.shift, driving: b.driving, ended_at: null, handed_to: null}];
                const groups = groupReports(b.reports, reportPassesFilter, r => reportDelay(r, b.date) > 0);
                const leadsById = new Map(leads.map(lead => [lead.id, lead]));
                const customGroups = groupBy === 'status' ? [] : groupReportsBy(
                  b.reports,
                  groupBy,
                  reportPassesFilter,
                  r => reportDelay(r, b.date) > 0,
                  leadsById,
                  {
                    unassigned: translation('group_unassigned_name'),
                    noSource: translation('group_no_source'),
                    you: translation('shift_you'),
                    currentUserId: user.id,
                    dayTimes: {
                      opening: tReports('day_time_opening'),
                      midday: tReports('day_time_midday'),
                      closing: tReports('day_time_closing'),
                      ongoing: tReports('day_time_ongoing'),
                    },
                  }
                );
                const renderReportsList = (list: Report[]) => (
                    <Reports
                      reports={list}
                      b={b}
                      leads={leads}
                      manager={manager}
                      user={user}
                      groupBy={groupBy}
                      isOverdue={r => reportDelay(r, b.date) > 0}
                      readOnly={readOnly}
                      noAccessReport={noAccessReport}
                      noAccessEdit={noAccessEdit}
                      renderReportDeadline={renderReportDeadline}
                      renderReportTitle={renderReportTitle}
                      renderReportSource={renderReportSource}
                      renderReportActions={renderReportActions}
                      renderReportStatus={renderReportStatus}
                      getReportMetricLabel={getReportMetricLabel}
                      savingReports={savingReports}
                      updateReports={updateReports}
                      openInvenassetStepModal={openInvenassetStepModal}
                      tr={tr}
                      onCallout={(report, brief) => {
                        setCalloutTarget({ brief, report });
                        setCalloutHolderId('NULL');
                      }}
                    />
                );
                const renderGroup = (group: keyof typeof groups) => (
                  <div className={`reports-type-container ${group}`}>
                    <ReportGroupHeader group={group} count={groups[group].length} label={translation(`group_${group}`)} />
                    {renderReportsList(groups[group])}
                  </div>
                );
                return (
                  <div className='brief' id={`b-${b.id}`} key={`b-${b.id}`}>
                    <div className='reports'>
                      <div className='flex'>
                        <div className='duties-filter'>
                          {[...leads].sort((a: User, b: User) => a.name.localeCompare(b.name)).filter((a: User) => a.department_id === b.department_id || b.reports.find((report_local: Report) => report_local.holder_id === a.id)).sort((a: User, b: User) => (b.id === user.id ? 1 : 0) - (a.id === user.id ? 1 : 0)).map((user_local: User) => {
                            if (user.archived !== true)
                            return (
                              <div className={filters.user_id === user_local.id ? "selected" : ""} key={`daily-brief-filters-filter-user-${user_local.id}`} onClick={() => {setFilters(prev => {return {...prev, user_id: user_local.id}})}}>{user_local.id === user.id ? translation('my_work') : user_local.name}{duties.find((d) => d.user_id === user_local.id) ? "" : ` (${translation('inactive')})`} · {briefs.flatMap((b) => b.reports.filter((r) => reportPassesFilter(r, undefined, undefined, user_local.id))).length}</div>
                            )})}
                          <div className={filters.user_id === '' ? "selected" : ""} onClick={() => {setFilters(prev => {return {...prev, user_id: ''}})}}>{translation('all_work')} · {briefs.flatMap((b) => b.reports.filter((r) => reportPassesFilter(r, undefined, undefined, ''))).length}</div>
                        </div>
                      </div>
                      <div className='progress-container'>
                        <p>{translation('my_work_today')}</p>
                        <div className='info-count'>
                          <h1>{translation('taken_done_counts', { taken: b.reports.filter((r) => reportPassesFilter(r) && r.holder_id).length, done: b.reports.filter((r) => reportPassesFilter(r) && r.checked).length })}</h1>
                          <div>{translation('progress_unassigned_counts', { inProgress: b.reports.filter((r) => reportPassesFilter(r) && r.holder_id && !r.checked).length, unassigned: b.reports.filter((r) => reportPassesFilter(r) && !r.holder_id).length })}</div>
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
                        <div className={groupByStyles.controlsRow}>
                          <div className='choose leads day-time'>
                            <span>{tReports('col_day_time').toUpperCase()}</span>
                            <div className={'lead' + (filters.day_time === '' ? ' selected' : '')} onClick={() => setFilters((prev) => {return {...prev, day_time: ''}})} >{translation('any_time')} {briefs.flatMap((b) => b.reports.filter((r) => reportPassesFilter(r, ''))).length}</div>
                            <div className={'lead' + (filters.day_time === 'Ongoing' ? ' selected' : '')} onClick={() => setFilters((prev) => {return {...prev, day_time: 'Ongoing'}})}>{tReports('day_time_ongoing')} {briefs.flatMap((b) => b.reports.filter((r) => reportPassesFilter(r, 'ongoing'))).length}</div>
                            <div className={'lead' + (filters.day_time === 'Opening' ? ' selected' : '')} onClick={() => setFilters((prev) => {return {...prev, day_time: 'Opening'}})}>{tReports('day_time_opening')} {briefs.flatMap((b) => b.reports.filter((r) => reportPassesFilter(r, 'opening'))).length}</div>
                            <div className={'lead' + (filters.day_time === 'Midday' ? ' selected' : '')} onClick={() => setFilters((prev) => {return {...prev, day_time: 'Midday'}})}>{tReports('day_time_midday')} {briefs.flatMap((b) => b.reports.filter((r) => reportPassesFilter(r, 'midday'))).length}</div>
                            <div className={'lead' + (filters.day_time === 'Closing' ? ' selected' : '')} onClick={() => setFilters((prev) => {return {...prev, day_time: 'Closing'}})}>{tReports('day_time_closing')} {briefs.flatMap((b) => b.reports.filter((r) => reportPassesFilter(r, 'closing'))).length}</div>
                          </div>
                          <GroupBySelect
                            id={`group-by-${b.id}`}
                            label={translation('group_by')}
                            value={groupBy}
                            onChange={setGroupBy}
                            options={[
                              { value: 'status', label: translation('group_by_status') },
                              { value: 'assignee', label: translation('group_by_assignee') },
                              { value: 'day_time', label: translation('group_by_day_time') },
                              { value: 'source', label: translation('group_by_source') },
                            ]}
                          />
                        </div>
                        <div className='reports-type-container-header'>
                          <div></div>
                          <div>{tReports('col_report').toUpperCase()}</div>
                          <div>{groupBy === 'day_time' ? tDashboard('col_status').toUpperCase() : translation('col_when')}</div>
                          <div>{groupBy === 'source' ? tDashboard('col_status').toUpperCase() : tReports('col_source').toUpperCase()}</div>
                          <div>{groupBy === 'assignee' ? tDashboard('col_status').toUpperCase() : translation('assignee').toUpperCase()}</div>
                          <div>{translation('col_result')}</div>
                        </div>
                        {groupBy === 'status'
                          ? renderGroup('deadline')
                          : customGroups.map(section => {
                              const tone = section.key === '__unassigned__'
                                ? 'muted'
                                : section.done === section.reports.length && section.reports.length > 0
                                  ? 'allDone'
                                  : section.done > 0
                                    ? 'partial'
                                    : 'notStarted';
                              return (
                                <div className='reports-type-container' key={section.key}>
                                  <ReportGroupHeader
                                    tone={tone}
                                    label={section.label}
                                    count={section.reports.length}
                                    meta={translation('group_done_summary', { done: section.done, total: section.reports.length })}
                                  />
                                  {renderReportsList(section.reports)}
                                </div>
                              );
                            })}
                      </div>
                      {groupBy === 'status' && renderGroup('pending')}
                      {groupBy === 'status' && renderGroup('unassigned')}
                      {groupBy === 'status' && renderGroup('done')}
                    </div>
                    <div style={{ display: 'flex', gap: 10 }} className='findings-etc'>
                      <ShiftCards
                        key={b.id}
                        brief={b}
                        duties={duties}
                        shifts={shifts}
                        userId={user.id}
                        timezone={timezone}
                        today={todayString}
                        manager={manager}
                        readOnly={readOnly(b)}
                        editOwnShift={company?.leads_can_edit_schedule !== false && !noAccessEditShort(b)}
                        editOwnDriving={!noAccessEdit(b)}
                        savingCover={savingCover}
                        changeShift={(shiftId, userId) => changeShift(b, shiftId, userId)}
                        changeDriving={(driving, userId) => changeDrivingStatus(b, driving, userId)}
                        addCover={driverId => setCoverModal({brief: b, driverId})}
                        editCover={cover => setCoverModal({brief: b, driverId: cover.driver_id ?? user.id, cover})}
                        removeCover={id => removeCover(b, id)}
                      >
                        {(() => {
                          const myHandoffs = !readOnly(b) ? b.handoffs.filter(h => h.to_user_id === user.id) : [];
                          const closedHandoffBanner = !readOnly(b) && b.closed_handoff && !duties.some(d => d.user_id === user.id && !d.ended_at) ? (
                            <div className={shiftStyles.closed}>
                              {b.closed_handoff.transferred_by
                                ? translation('shift_closed_by_manager', {by: b.closed_handoff.transferred_by, to: b.closed_handoff.to_name})
                                : translation('shift_closed_handoff', {to: b.closed_handoff.to_name})}
                            </div>
                          ) : null;
                          if (myHandoffs.length > 0) {
                            return (
                              <>
                                {closedHandoffBanner}
                                <div className={shiftStyles.requests}>
                                  {myHandoffs.map(h => {
                                    const senderReports = b.reports.filter(r => r.holder_id === h.from_user_id && !r.transfer_at);
                                    const senderDone = senderReports.filter(r => r.checked).length;
                                    const defaultShift = String(h.from_shift_id ?? duties.find(d => d.user_id === h.from_user_id)?.shift_id ?? "");
                                    return (
                                      <div key={h.id} className={shiftStyles.request}>
                                        <div className={shiftStyles.requestTitle}>
                                          <BriefIcon name="handoff" /> {translation('handoff_review', {name: h.from_name, done: senderDone, taken: senderReports.length})}
                                        </div>
                                        {h.reason && <div className={shiftStyles.reason}><strong>{translation('reason')}: </strong>{tr(h.reason)}</div>}
                                        {h.notes && <div className={shiftStyles.notes}><strong>{translation('notes')}: </strong>{tr(h.notes)}</div>}
                                        <div className={shiftStyles.actions}>
                                          <Button variant="primary" size="sm" onClick={() => {
                                            setPendingHandoff({brief: b, handoff: h});
                                            setSelectedShift(defaultShift);
                                            setShowSelectShift(true);
                                          }}>{translation('accept_handoff')}</Button>
                                          <Button size="sm" onClick={() => {
                                            setDecliningHandoff({brief: b, handoff: h});
                                            setDeclineReason("");
                                          }}>{translation('decline_handoff')}</Button>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </>
                            );
                          }
                          return closedHandoffBanner;
                        })()}
                      </ShiftCards>
                      <div className="findings">
                        <div>
                          <h1>{translation('findings')}</h1>
                          <div className={(!manager && noAccessEdit(b)) || readOnly(b) ? 'd button-w' : 'button-w'} onClick={() => {if ((manager || !noAccessEdit(b)) && !readOnly(b)) setShowAddFinding(true)}}><BriefIcon name="plus" size={14} /> {translation('add_finding')}</div>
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
                          if (editingFinding && editingFinding.id === String(f.id) && canEditFinding(b, f)) {
                            const confirming = Boolean(editingFinding.confirmingDelete);
                            return (
                              <div className={modalStyles.inlineCard} key={`edit_finding_${f.id}`} id={`finding_div_${f.id}`}>
                                {confirming && <div className={modalStyles.dangerBanner}>{translation('confirm_delete_finding')}</div>}
                                <Field label={translation('choose_status')}>
                                  <Select disabled={confirming} value={editingFinding.type}
                                    onChange={e => setEditingFinding(prev => prev ? {...prev, type: e.target.value} : prev)}>
                                    <option value='high'>{translation('high')}</option>
                                    <option value='moderate'>{translation('moderate')}</option>
                                    <option value='info'>{translation('info')}</option>
                                  </Select>
                                </Field>
                                <Field label={translation('write_description')}>
                                  <Textarea disabled={confirming} value={editingFinding.text}
                                    onChange={e => setEditingFinding(prev => prev ? {...prev, text: e.target.value} : prev)} />
                                </Field>
                                {confirming ? (
                                  <div className={modalStyles.inlineActions}>
                                    <Button variant="secondary" size="sm"
                                      onClick={() => setEditingFinding(prev => prev ? {...prev, confirmingDelete: false} : prev)}>
                                      {translation('cancel')}
                                    </Button>
                                    <Button variant="danger" size="sm" onClick={() => deleteFinding(b, f)}>
                                      {translation('delete_finding')}
                                    </Button>
                                  </div>
                                ) : (
                                  <div className={modalStyles.footerBetween}>
                                    <Button variant="danger" size="sm"
                                      onClick={() => setEditingFinding(prev => prev ? {...prev, confirmingDelete: true} : prev)}>
                                      {translation('delete_finding')}
                                    </Button>
                                    <div className={modalStyles.inlineActions}>
                                      <Button variant="secondary" size="sm" onClick={() => setEditingFinding(null)}>
                                        {translation('cancel')}
                                      </Button>
                                      <Button variant="primary" size="sm" disabled={!editingFinding.text.trim()}
                                        onClick={() => saveFinding(b, f)}>
                                        {translation('save_task')}
                                      </Button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          }
                          return (
                            <div key={`finding_div_${f.id}`} id={`finding_div_${f.id}`} className={`finding ${f.type}-container`}>
                              <div style={{ flex: 1, minWidth: 0, paddingRight: 12 }}>
                                <div className={f.type} role="img" aria-label={translation(f.type === "high" ? "high" : f.type === "moderate" ? "moderate" : "info")}>
                                  <BriefIcon name={f.type === "info" ? "info" : "finding"} size={18} />
                                </div>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                  {showFindingText && <div>{tr(f.description)}</div>}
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
                                            • {rq.product_name} — {rq.qty} {(rq.unit || '').trim() || translation('unit_pcs')}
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
                              <div>
                                {[userLabel, f.created_at && briefTime.format(new Date(f.created_at))].filter(Boolean).join(', ')}
                                {canEditFinding(b, f) && (
                                  <Button variant="ghost" size="iconSm"
                                    title={translation('edit_finding')} aria-label={translation('edit_finding')}
                                    onClick={() => setEditingFinding({id: String(f.id), text: f.description, type: f.type})}>
                                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                        <path d="M12 20h9" />
                                        <path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                                      </svg>
                                  </Button>
                                )}
                              </div>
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
                          <div className={(!manager && noAccessEdit(b)) || readOnly(b) ? 'd button-w' : 'button-w'} onClick={() => {if((manager || !noAccessEdit(b)) && !readOnly(b)) { setEditingTask(null); setShowAddTask(b.id); }}}><BriefIcon name="plus" size={14} /> {translation('add_task')}</div>
                        </div>
                        <div>
                          {b.tasks && b.tasks?.length > 0 ? b.tasks.map(t => {
                            const taskAssigneeName = t.assigned_to_name || (t.assigned_to_user_id ? leads.find((u: User) => u.id === t.assigned_to_user_id)?.name : '') || '';
                            if (editingTask?.id === t.id) {
                              const archivedTaskAssignee = editingTask.assignedToUserId
                                && !leads.some(u => !u.archived && u.id === editingTask.assignedToUserId)
                                ? (leads.find(u => u.id === editingTask.assignedToUserId)?.name || t.assigned_to_name || '')
                                : '';
                              return (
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
                                <Field label={translation('assignee')}>
                                  <Select
                                    disabled={Boolean(editingTask.confirmingDelete) || (!manager && noAccessEdit(b)) || readOnly(b)}
                                    value={editingTask.assignedToUserId}
                                    onChange={(e) => setEditingTask(prev => prev ? { ...prev, assignedToUserId: e.target.value } : prev)}
                                  >
                                    <option value="">{translation('dont_assign')}</option>
                                    {archivedTaskAssignee && (
                                      <option value={editingTask.assignedToUserId}>{archivedTaskAssignee}</option>
                                    )}
                                    <optgroup label={translation('department_employees')}>
                                      {leads.filter(u => !u.archived && u.department_id === b.department_id).map(u => (
                                        <option key={u.id} value={u.id}>{u.name}</option>
                                      ))}
                                    </optgroup>
                                    <optgroup label={translation('other_employees')}>
                                      {leads.filter(u => !u.archived && u.department_id !== b.department_id).map(u => (
                                        <option key={u.id} value={u.id}>{u.department ? `${u.name} - ${tr(u.department)}` : u.name}</option>
                                      ))}
                                    </optgroup>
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
                                            assigned_to_user_id: editingTask.assignedToUserId || null,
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
                              );
                            }
                            return (
                            <label key={`task_label_${t.id || safeUUID()}`} id={`task_label_${t.id || safeUUID()}`} className={(!manager && noAccessEdit(b)) || readOnly(b) ? 'task d' : 'task'}>
                              <RoundCheck aria-label={t.text} checked={t.checked ?? false} disabled={(!manager && noAccessEdit(b)) || readOnly(b)} onChange={() => { if ((manager || !noAccessEdit(b)) && !readOnly(b)) changeTask(b, {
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
                              }}><BriefIcon name="repeat" size={18} /></div>
                              <div key={`${t.id}-task-text`}>{tr(t.text)}</div>
                              <div key={`${t.id}-task-type`} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                                <span>
                                  {t.task_type}
                                  {taskAssigneeName ? <> · {translation.rich('task_assigned_to', { name: taskAssigneeName, privateName })}</> : null}
                                  {t.author_name ? <> · {translation.rich('task_created_by', { name: t.author_name, privateName })}</> : null}
                                  {t.created_at ? <> · {format(t.created_at, 'hh:mm aa')}</> : null}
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
                                          assignedToUserId: t.assigned_to_user_id ?? '',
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
                            </label>);
                          }) : (showAddTask !== b.id ? <h3>{translation('no_tasks_yet')}</h3> : null)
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
                              <Field label={translation('assignee')}>
                                <Select
                                  disabled={(!manager && noAccessEdit(b)) || readOnly(b)}
                                  id={`new_t_assignee_${b.id}`}
                                  defaultValue=""
                                >
                                  <option value="">{translation('dont_assign')}</option>
                                  <optgroup label={translation('department_employees')}>
                                    {leads.filter(u => !u.archived && u.department_id === b.department_id).map(u => (
                                      <option key={u.id} value={u.id}>{u.name}</option>
                                    ))}
                                  </optgroup>
                                  <optgroup label={translation('other_employees')}>
                                    {leads.filter(u => !u.archived && u.department_id !== b.department_id).map(u => (
                                      <option key={u.id} value={u.id}>{u.department ? `${u.name} - ${tr(u.department)}` : u.name}</option>
                                    ))}
                                  </optgroup>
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
                                    const assignedToUserId = (document.getElementById(`new_t_assignee_${b.id}`) as HTMLSelectElement)?.value || '';
                                    const custom_id = safeUUID();
                                    addTask(b, {
                                      id: custom_id,
                                      custom_id: custom_id,
                                      task_type: taskType,
                                      text,
                                      assigned_to_user_id: assignedToUserId || null,
                                      created_at: new Date(),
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

                      const eligibleRecipients = leads.filter(u => !u.archived && u.id !== currentFromId && (
                        u.id === company?.main_admin_id || u.permissions.reasign_reports ||
                        (u.permissions.update_brief && (u.permissions.handoff_brief || u.permissions.see_all_briefs))
                      )).sort((a, b) => a.name.localeCompare(b.name));
                      const defaultRecipient = eligibleRecipients.find(u => u.department_id === b.department_id) ?? eligibleRecipients[0];
                      const currentToId = handoffTo[b.id] || defaultRecipient?.id || '';
                      const isRecipientOnDuty = b.duties.some(d => d.user_id === currentToId && !d.ended_at);
                      const needsShift = isDirect && !isRecipientOnDuty && !handoffShift[b.id];
                      const reportsOnly = needsShift && !isSenderOnDuty;
                      const isHandoffDisabled = noAccessHandoff(b) || (needsShift && isSenderOnDuty);

                      return (
                        <div className="handoff">
                          <h1><BriefIcon name="handoff" /> {translation('handoff')}</h1>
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
                                          {uid === user.id ? `${name} (${translation('myself')})` : translation('handoff_reports_count', { name, count })}
                                        </option>
                                      );
                                    })}
                                  </select>
                                </div>
                              )}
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
                                      .filter(u => (u.department_id === b.department_id) === local);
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
                            </div>
                            <div>
                              <span>{translation('notes')}</span>
                              <textarea className={noAccessHandoff(b) ? 'd' : ''} disabled={noAccessHandoff(b)} id={`handoff_notes_${b.id}`} placeholder={translation('anything_the_next_lead_needs_to_know')}></textarea>
                            </div>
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
                            <h1>{translation('before_submit_title')}</h1>
                            <div>
                              <p className='round-red'>{translation('reports_still_to_do', { count: userReports.filter((r) => !r.checked).length })}</p>
                              <p className='round-orange'>{translation('auto_submit_note')}</p>
                            </div>
                            <span>{translation('carry_over_note')}</span>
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
