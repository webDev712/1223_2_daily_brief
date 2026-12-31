"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { format } from "date-fns";
import Gallery from "@/app/src/components/Gallery";
import { Button, Card, Field, Input, Select, Textarea } from "@/app/src/ui";
import type { Company, Covered, Finding, Handoff, Report, SavedBrief, Shift, Task, User } from "@/lib/types";
import { safeUUID } from "@/lib/uuid";
import { BriefIcon, ReportGroupHeader, RoundCheck } from "./BriefIcon";
import EmployeeShiftCard from "./EmployeeShiftCard";
import GroupBySelect from "./GroupBySelect";
import Reports from "./Reports";
import {
  getDepartmentShiftOptions,
  getEmployeeRelevantBriefs,
  getEmployeeReportEntries,
  groupReportEntries,
  groupReportEntriesBy,
  type EmployeeOption,
  type EmployeeReportGroupBy,
  type UnjoinedBriefTarget,
} from "./employeeBriefHelpers";
import groupByStyles from "./reportGroupBy.module.css";
import modalStyles from "./dailyBriefModals.module.css";
import styles from "./employeeBriefView.module.css";

interface Props {
  user: User;
  leads: User[];
  shifts: Shift[];
  company?: Company;
  manager: boolean;
  dateString: string;
  todayString: string;
  timezone: string;
  locale: string;
  dayBriefs: SavedBrief[];
  selectedEmployeeId: string;
  selectedEmployee: EmployeeOption | null;
  isUnassignedView: boolean;
  unjoinedTargets: UnjoinedBriefTarget[];
  briefTime: Intl.DateTimeFormat;
  tr: (text?: string | null) => string;
  privateName: (name: ReactNode) => ReactNode;
  readOnly: (b: SavedBrief) => boolean;
  noAccessEditShort: (b: SavedBrief) => boolean;
  noAccessEdit: (b: SavedBrief) => boolean;
  noAccessHandoff: (b: SavedBrief) => boolean;
  noAccessReport: (b: SavedBrief, r: Report) => boolean;
  reportDelay: (r: Report, date: string) => number;
  renderReportDeadline: (r: Report, date: string) => ReactNode;
  renderReportTitle: (r: Report, b: SavedBrief) => ReactNode;
  renderReportSource: (r: Report) => ReactNode;
  renderReportActions: (r: Report, b: SavedBrief) => ReactNode;
  renderReportStatus: (r: Report, b: SavedBrief) => ReactNode;
  getReportMetricLabel: (r: Report) => string;
  savingReports: number[];
  savingCover: boolean;
  savingFinding: boolean;
  updateReports: (b: SavedBrief, r: Report, checked: boolean, send?: boolean) => Promise<void>;
  openInvenassetStepModal: (b: SavedBrief, r: Report) => void;
  onCallout: (report: Report, brief: SavedBrief) => void;
  changeShift: (brief: SavedBrief, shiftId: string, userId?: string) => void;
  changeDriving: (brief: SavedBrief, driving: boolean, userId?: string) => void;
  addCover: (brief: SavedBrief, driverId: string) => void;
  editCover: (brief: SavedBrief, cover: Covered) => void;
  removeCover: (brief: SavedBrief, coverId: string) => void;
  onJoinShift: (departmentId?: string) => void;
  onAcceptHandoff: (brief: SavedBrief, handoff: Handoff, defaultShift: string) => void;
  onDeclineHandoff: (brief: SavedBrief, handoff: Handoff) => void;
  onOpenDepartment: (departmentId: string) => void;
  canEditFinding: (b: SavedBrief, f: Finding) => boolean;
  editingFinding: { id: string; text: string; type: string; confirmingDelete?: boolean } | null;
  setEditingFinding: React.Dispatch<React.SetStateAction<{ id: string; text: string; type: string; confirmingDelete?: boolean } | null>>;
  saveFinding: (b: SavedBrief, f: Finding) => void;
  deleteFinding: (b: SavedBrief, f: Finding) => void;
  showAddFinding: boolean;
  setShowAddFinding: React.Dispatch<React.SetStateAction<boolean>>;
  resetFindingForm: () => void;
  renderFindingFormFields: (targetBrief: SavedBrief, idSuffix: "inline" | "modal") => ReactNode;
  isFindingSubmitDisabled: (targetBrief: SavedBrief) => boolean;
  submitFindingForm: (targetBrief: SavedBrief, idSuffix: "inline" | "modal", descriptionPrefix?: string) => void;
  showAddTask: number | null;
  setShowAddTask: React.Dispatch<React.SetStateAction<number | null>>;
  editingTask: { id: string; text: string; taskType: string; assignedToUserId: string; confirmingDelete?: boolean } | null;
  setEditingTask: React.Dispatch<React.SetStateAction<{ id: string; text: string; taskType: string; assignedToUserId: string; confirmingDelete?: boolean } | null>>;
  changeTask: (b: SavedBrief, task: Task) => Promise<boolean>;
  addTask: (b: SavedBrief, task: Pick<Task, "id" | "text" | "task_type" | "created_at" | "assigned_to_user_id"> & { custom_id: string }) => Promise<void>;
  deleteTask: (b: SavedBrief, taskId: string) => Promise<void>;
  handoffFrom: Record<string, string>;
  setHandoffFrom: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  handoffTo: Record<string, string>;
  setHandoffTo: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  handoffShift: Record<string, string>;
  setHandoffShift: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  onRequestHandoffConfirm: (payload: {
    briefId: string | number;
    departmentId?: string;
    fromUserId: string;
    newLeadId: string;
    shiftId?: number;
    reason: string;
    notes: string;
    isDirect: boolean;
    reportsOnly: boolean;
  }) => void;
}

export default function EmployeeBriefView({
  user,
  leads,
  shifts,
  company,
  manager,
  dateString,
  todayString,
  timezone,
  locale,
  dayBriefs,
  selectedEmployeeId,
  selectedEmployee,
  isUnassignedView,
  unjoinedTargets,
  briefTime,
  tr,
  privateName,
  readOnly,
  noAccessEditShort,
  noAccessEdit,
  noAccessHandoff,
  noAccessReport,
  reportDelay,
  renderReportDeadline,
  renderReportTitle,
  renderReportSource,
  renderReportActions,
  renderReportStatus,
  getReportMetricLabel,
  savingReports,
  savingCover,
  savingFinding,
  updateReports,
  openInvenassetStepModal,
  onCallout,
  changeShift,
  changeDriving,
  addCover,
  editCover,
  removeCover,
  onJoinShift,
  onAcceptHandoff,
  onDeclineHandoff,
  onOpenDepartment,
  canEditFinding,
  editingFinding,
  setEditingFinding,
  saveFinding,
  deleteFinding,
  showAddFinding,
  setShowAddFinding,
  resetFindingForm,
  renderFindingFormFields,
  isFindingSubmitDisabled,
  submitFindingForm,
  showAddTask,
  setShowAddTask,
  editingTask,
  setEditingTask,
  changeTask,
  addTask,
  deleteTask,
  handoffFrom,
  setHandoffFrom,
  handoffTo,
  setHandoffTo,
  handoffShift,
  setHandoffShift,
  onRequestHandoffConfirm,
}: Props) {
  const t = useTranslations("DailyBrief");
  const tDashboard = useTranslations("Dashboard");
  const tReports = useTranslations("Reports");

  const [dayTime, setDayTime] = useState("");
  const [groupBy, setGroupBy] = useState<EmployeeReportGroupBy>("status");
  const [findingDeptId, setFindingDeptId] = useState("");
  const [taskDeptId, setTaskDeptId] = useState("");
  const [handoffDeptId, setHandoffDeptId] = useState("");
  const [handoffReason, setHandoffReason] = useState("");
  const [handoffNotes, setHandoffNotes] = useState("");

  const isCurrentUser = !isUnassignedView && selectedEmployeeId === user.id;
  const employeeName = (selectedEmployee?.name || (isCurrentUser ? user.name : "")).trim();
  const employeeDeptId = selectedEmployee?.departmentId ?? (isCurrentUser ? (user.department_id ?? null) : null);

  const employeeBriefs = isUnassignedView
    ? []
    : getEmployeeRelevantBriefs({
        dayBriefs,
        employeeId: selectedEmployeeId,
        employeeDepartmentId: employeeDeptId,
      });

  const allEntries = getEmployeeReportEntries({
    dayBriefs,
    employeeId: selectedEmployeeId,
    employeeDepartmentId: employeeDeptId,
    isUnassignedView,
  });

  const briefByReportId = new Map<number, SavedBrief>(allEntries.map(entry => [entry.report.id, entry.brief]));
  const fallbackBrief = employeeBriefs[0] ?? dayBriefs[0];

  const isOverdueEntry = (entry: { report: Report; brief: SavedBrief }) => reportDelay(entry.report, entry.brief.date) > 0;
  const filteredEntries = allEntries.filter(
    entry => !dayTime || dayTime.toLowerCase() === (entry.report.day_time || "").toLowerCase()
  );

  const statusGroups = groupReportEntries(allEntries, dayTime, isOverdueEntry);
  const customGroups = groupBy === "status"
    ? []
    : groupReportEntriesBy(allEntries, groupBy, dayTime, isOverdueEntry, {
        noSource: t("group_no_source"),
        dayTimes: {
          opening: tReports("day_time_opening"),
          midday: tReports("day_time_midday"),
          closing: tReports("day_time_closing"),
          ongoing: tReports("day_time_ongoing"),
        },
      });

  const takenCount = filteredEntries.filter(e => !!e.report.holder_id).length;
  const doneCount = filteredEntries.filter(e => e.report.checked).length;
  const inProgressCount = filteredEntries.filter(e => !!e.report.holder_id && !e.report.checked).length;
  const unassignedCount = filteredEntries.filter(e => !e.report.holder_id).length;
  const progressRatio = filteredEntries.length === 0 ? 1 : doneCount / filteredEntries.length;

  const dayTimeOptions = [
    { value: "", label: t("any_time") },
    { value: "Ongoing", label: tReports("day_time_ongoing") },
    { value: "Opening", label: tReports("day_time_opening") },
    { value: "Midday", label: tReports("day_time_midday") },
    { value: "Closing", label: tReports("day_time_closing") },
  ];

  const renderReportsList = (entries: { report: Report; brief: SavedBrief }[]) => {
    if (!fallbackBrief) return <i>{t("no_reports")}</i>;
    return (
      <Reports
        reports={entries.map(e => e.report)}
        b={fallbackBrief}
        briefForReport={r => briefByReportId.get(r.id) ?? fallbackBrief}
        showDepartmentColumn
        onOpenDepartment={onOpenDepartment}
        leads={leads}
        manager={manager}
        user={user}
        groupBy={groupBy}
        isOverdue={r => {
          const b = briefByReportId.get(r.id) ?? fallbackBrief;
          return reportDelay(r, b.date) > 0;
        }}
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
        onCallout={onCallout}
      />
    );
  };

  const renderStatusGroup = (group: keyof typeof statusGroups) => (
    <div className={`reports-type-container ${group}`}>
      <ReportGroupHeader group={group} count={statusGroups[group].length} label={t(`group_${group}`)} />
      {renderReportsList(statusGroups[group])}
    </div>
  );

  const employeeBriefIds = new Set(employeeBriefs.map(b => b.id));
  const editableEmployeeBriefs = employeeBriefs.filter(b => !readOnly(b) && (manager || !noAccessEdit(b)));
  const editableOtherBriefs = dayBriefs.filter(
    b => !employeeBriefIds.has(b.id) && !readOnly(b) && (manager || !noAccessEdit(b))
  );
  const editableBriefs = [...editableEmployeeBriefs, ...editableOtherBriefs];
  const findingTargetBrief = editableBriefs.find(b => b.department_id === findingDeptId) ?? editableBriefs[0] ?? null;
  const taskTargetBrief = editableBriefs.find(b => b.department_id === taskDeptId) ?? editableBriefs[0] ?? null;
  const allFindings = employeeBriefs.flatMap(brief => (brief.findings ?? []).map(finding => ({ brief, finding })));
  const allTasks = employeeBriefs.flatMap(brief => (brief.tasks ?? []).map(task => ({ brief, task })));
  const showDeptBadge = employeeBriefs.length > 1;

  const handoffCandidateBriefs = employeeBriefs.filter(b => !readOnly(b));
  const handoffBrief = handoffCandidateBriefs.find(b => b.department_id === handoffDeptId) ?? handoffCandidateBriefs[0] ?? null;
  const showHandoffPanel = !isUnassignedView && !!handoffBrief && (manager || (user.permissions.update_brief && user.permissions.handoff_brief));

  const remainingOwnReports = isCurrentUser
    ? employeeBriefs
        .filter(b => !readOnly(b) && (b.duties ?? []).some(d => d.user_id === user.id && !d.ended_at))
        .flatMap(b => (b.reports ?? []).filter(r => r.holder_id === user.id && !r.checked && !r.cancelled_at && !r.transfer_at))
        .length
    : 0;

  return (
    <div className={styles.container}>
      <div className={styles.mainColumn}>
        <div className={styles.reportsCard}>
          <div className={styles.progressBlock}>
            <p className={styles.progressLabel}>
              {isUnassignedView
                ? t("group_unassigned_name")
                : isCurrentUser
                  ? t("my_work_today")
                  : t("employee_work_today", { name: employeeName })}
            </p>
            <div className={styles.progressCounts}>
              <h1 className={styles.progressPrimary}>
                {t("taken_done_counts", { taken: takenCount, done: doneCount })}
              </h1>
              <span className={styles.progressSecondary}>
                {t("progress_unassigned_counts", { inProgress: inProgressCount, unassigned: unassignedCount })}
              </span>
            </div>
            <div className={styles.progressTrack}>
              <span className={styles.progressFill} style={{ width: `${progressRatio * 100}%` }} />
            </div>
          </div>

          <div className={groupByStyles.controlsRow}>
            <div className={styles.dayTimeBar}>
              <span className={styles.dayTimeLabel}>{tReports("col_day_time")}</span>
              {dayTimeOptions.map(opt => {
                const count = allEntries.filter(
                  e => !opt.value || opt.value.toLowerCase() === (e.report.day_time || "").toLowerCase()
                ).length;
                const selected = dayTime === opt.value;
                return (
                  <button
                    key={opt.value || "all"}
                    type="button"
                    aria-pressed={selected}
                    className={`${styles.dayTimeChip} ${selected ? styles.dayTimeChipSelected : ""}`}
                    onClick={() => setDayTime(opt.value)}
                  >
                    <span>{opt.label}</span>
                    <span className={styles.dayTimeCount}>{count}</span>
                  </button>
                );
              })}
            </div>
            <GroupBySelect
              id="group-by-employee-view"
              label={t("group_by")}
              value={groupBy}
              onChange={setGroupBy}
              options={[
                { value: "status", label: t("group_by_status") },
                { value: "department", label: t("group_by_department") },
                { value: "day_time", label: t("group_by_day_time") },
                { value: "source", label: t("group_by_source") },
              ]}
            />
          </div>

          {allEntries.length === 0 ? (
            <div className={styles.emptyState}>{t("no_brief_for_employee")}</div>
          ) : (
            <>
              <div className="reports-type-container-header">
                <div />
                <div>{tReports("col_report").toUpperCase()}</div>
                <div>{groupBy === "day_time" ? tDashboard("col_status").toUpperCase() : t("col_when")}</div>
                <div>{groupBy === "source" ? tDashboard("col_status").toUpperCase() : tReports("col_source").toUpperCase()}</div>
                <div>{groupBy === "department" ? tDashboard("col_status").toUpperCase() : t("col_department")}</div>
                <div>{t("col_result")}</div>
              </div>

              {groupBy === "status" ? (
                <>
                  {!isUnassignedView && renderStatusGroup("deadline")}
                  {!isUnassignedView && renderStatusGroup("pending")}
                  {(Boolean(employeeDeptId) || isUnassignedView) && renderStatusGroup("unassigned")}
                  {!isUnassignedView && renderStatusGroup("done")}
                </>
              ) : (
                customGroups.map(section => {
                  const tone = section.done === section.entries.length && section.entries.length > 0
                    ? "allDone"
                    : section.done > 0
                      ? "partial"
                      : "notStarted";
                  return (
                    <div className="reports-type-container" key={section.key}>
                      <ReportGroupHeader
                        tone={tone}
                        label={groupBy === "department" ? tr(section.label) : section.label}
                        count={section.entries.length}
                        meta={t("group_done_summary", { done: section.done, total: section.entries.length })}
                      />
                      {renderReportsList(section.entries)}
                    </div>
                  );
                })
              )}
            </>
          )}
        </div>
      </div>

      <div className={styles.sideColumn}>
        <EmployeeShiftCard
          employeeId={selectedEmployeeId}
          employeeName={employeeName}
          isCurrentUser={isCurrentUser}
          isUnassignedView={isUnassignedView}
          dayBriefs={dayBriefs}
          employeeBriefs={employeeBriefs}
          unjoinedTargets={unjoinedTargets}
          shifts={shifts}
          userId={user.id}
          dateString={dateString}
          todayString={todayString}
          timezone={timezone}
          manager={manager}
          leadsCanEditSchedule={company?.leads_can_edit_schedule !== false}
          savingCover={savingCover}
          readOnly={readOnly}
          noAccessEditShort={noAccessEditShort}
          noAccessEdit={noAccessEdit}
          changeShift={(b, shiftId, uid) => changeShift(b, shiftId, uid)}
          changeDriving={(b, driving, uid) => changeDriving(b, driving, uid)}
          addCover={addCover}
          editCover={editCover}
          removeCover={removeCover}
          onJoinShift={onJoinShift}
          onAcceptHandoff={onAcceptHandoff}
          onDeclineHandoff={onDeclineHandoff}
          onOpenDepartment={onOpenDepartment}
          tr={tr}
        />

        {!isUnassignedView && employeeBriefs.length > 0 && (
          <Card className={styles.sideCard}>
            <div className={styles.sideHeader}>
              <h2 className={styles.sideTitle}>{t("findings")}</h2>
              <Button
                size="sm"
                variant="secondary"
                className={styles.sideActionButton}
                disabled={!findingTargetBrief}
                onClick={() => {
                  if (!findingTargetBrief) return;
                  setFindingDeptId(findingTargetBrief.department_id);
                  setShowAddFinding(true);
                }}
              >
                <BriefIcon name="plus" size={14} />
                <span>{t("add_finding")}</span>
              </Button>
            </div>

            <div className={styles.itemList}>
              {allFindings.length > 0 ? allFindings.map(({ brief, finding }) => {
                const authorName = (finding.user_id && leads.find(u => u.id === finding.user_id)?.name)
                  || (!brief.is_department_journal ? (leads.find(u => u.id === brief.lead_id)?.name || brief.lead_name) : "");
                const assigneeName = finding.assigned_to_user_id
                  ? leads.find(u => u.id === finding.assigned_to_user_id)?.name
                  : "";
                const userLabel = authorName && assigneeName && assigneeName !== authorName
                  ? `${authorName} → ${assigneeName}`
                  : (authorName || assigneeName || "");
                const supplyRequests = finding.invenasset?.target === "supply" && Array.isArray(finding.invenasset.requests)
                  ? finding.invenasset.requests
                  : [];
                const supplyAutoSummary = finding.invenasset?.target === "supply"
                  ? `${finding.invenasset.warehouse_name ? `${finding.invenasset.warehouse_name}: ` : ""}${supplyRequests.map(rq => `${rq.product_name} (${rq.qty}${rq.unit ? ` ${rq.unit}` : ""})`).join(", ")}`
                  : "";
                const showFindingText = !finding.invenasset || finding.invenasset.target !== "supply"
                  || (Boolean(finding.description?.trim()) && finding.description.trim() !== supplyAutoSummary.trim());

                if (editingFinding && editingFinding.id === String(finding.id) && canEditFinding(brief, finding)) {
                  const confirming = Boolean(editingFinding.confirmingDelete);
                  return (
                    <div className={modalStyles.inlineCard} key={`emp_edit_finding_${brief.id}_${finding.id}`}>
                      {confirming && <div className={modalStyles.dangerBanner}>{t("confirm_delete_finding")}</div>}
                      <Field label={t("choose_status")}>
                        <Select
                          disabled={confirming}
                          value={editingFinding.type}
                          onChange={e => setEditingFinding(prev => prev ? { ...prev, type: e.target.value } : prev)}
                        >
                          <option value="high">{t("high")}</option>
                          <option value="moderate">{t("moderate")}</option>
                          <option value="info">{t("info")}</option>
                        </Select>
                      </Field>
                      <Field label={t("write_description")}>
                        <Textarea
                          disabled={confirming}
                          value={editingFinding.text}
                          onChange={e => setEditingFinding(prev => prev ? { ...prev, text: e.target.value } : prev)}
                        />
                      </Field>
                      {confirming ? (
                        <div className={modalStyles.inlineActions}>
                          <Button variant="secondary" size="sm" onClick={() => setEditingFinding(prev => prev ? { ...prev, confirmingDelete: false } : prev)}>
                            {t("cancel")}
                          </Button>
                          <Button variant="danger" size="sm" onClick={() => deleteFinding(brief, finding)}>
                            {t("delete_finding")}
                          </Button>
                        </div>
                      ) : (
                        <div className={modalStyles.footerBetween}>
                          <Button variant="danger" size="sm" onClick={() => setEditingFinding(prev => prev ? { ...prev, confirmingDelete: true } : prev)}>
                            {t("delete_finding")}
                          </Button>
                          <div className={modalStyles.inlineActions}>
                            <Button variant="secondary" size="sm" onClick={() => setEditingFinding(null)}>
                              {t("cancel")}
                            </Button>
                            <Button variant="primary" size="sm" disabled={!editingFinding.text.trim()} onClick={() => saveFinding(brief, finding)}>
                              {t("save_task")}
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                }

                const sevClass = finding.type === "high"
                  ? styles.severityHigh
                  : finding.type === "moderate"
                    ? styles.severityModerate
                    : styles.severityInfo;

                return (
                  <div key={`emp_finding_${brief.id}_${finding.id}`} id={`finding_div_${finding.id}`} className={styles.findingItem}>
                    <div className={styles.findingMain}>
                      <span className={sevClass} role="img" aria-label={t(finding.type === "high" ? "high" : finding.type === "moderate" ? "moderate" : "info")}>
                        <BriefIcon name={finding.type === "info" ? "info" : "finding"} size={18} />
                      </span>
                      <div className={styles.findingBody}>
                        {showDeptBadge && (
                          <div className={styles.deptMetaBadge}>
                            <button
                              type="button"
                              className={styles.deptChipButton}
                              onClick={() => onOpenDepartment(brief.department_id)}
                            >
                              {tr(brief.department_name)}
                            </button>
                          </div>
                        )}
                        {showFindingText && <div>{tr(finding.description)}</div>}
                        {showFindingText && finding.photo && finding.photo.length > 0 && (
                          <Gallery imgsURLs={finding.photo} canDelete={false} />
                        )}
                        {finding.invenasset && (
                          finding.invenasset.target === "supply" ? (
                            <>
                              <div className={styles.findingSub}>
                                InvenAsset · {t("invenasset_target_supply")}
                                {finding.invenasset.warehouse_name ? ` · ${finding.invenasset.warehouse_name}` : ""}
                                {" · "}
                                {t(finding.invenasset.status === "Ordered" ? "invenasset_supply_ordered" : "invenasset_supply_requested")}
                                {finding.invenasset.resolved_at && ` · ${new Date(finding.invenasset.resolved_at).toLocaleString(locale, { timeZone: timezone })}`}
                              </div>
                              {supplyRequests.map(rq => (
                                <div key={rq.request_id} className={styles.findingSub}>
                                  • {rq.product_name} — {rq.qty} {(rq.unit || "").trim() || t("unit_pcs")}
                                </div>
                              ))}
                            </>
                          ) : (
                            <div className={styles.findingSub}>
                              InvenAsset · {finding.invenasset.equipment_name} · {t(finding.invenasset.status === "Resolved" ? "invenasset_resolved" : "invenasset_open")}
                              {finding.invenasset.resolved_at && ` · ${new Date(finding.invenasset.resolved_at).toLocaleString(locale, { timeZone: timezone })}`}
                            </div>
                          )
                        )}
                      </div>
                    </div>
                    <div className={styles.findingMeta}>
                      <span>{[userLabel, finding.created_at && briefTime.format(new Date(finding.created_at))].filter(Boolean).join(", ")}</span>
                      {canEditFinding(brief, finding) && (
                        <Button
                          variant="ghost"
                          size="iconSm"
                          title={t("edit_finding")}
                          aria-label={t("edit_finding")}
                          onClick={() => setEditingFinding({ id: String(finding.id), text: finding.description, type: finding.type })}
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M12 20h9" />
                            <path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                          </svg>
                        </Button>
                      )}
                    </div>
                  </div>
                );
              }) : (!showAddFinding ? <p className={styles.emptyMuted}>{t("no_findings_yet")}</p> : null)}

              {showAddFinding && findingTargetBrief && (
                <div className={modalStyles.inlineCard} id="add-finding">
                  <Field label={t("department_label")}>
                    <Select
                      value={findingTargetBrief.department_id}
                      disabled={savingFinding || editableBriefs.length <= 1}
                      onChange={e => setFindingDeptId(e.target.value)}
                    >
                      {editableBriefs.map(b => (
                        <option key={b.id} value={b.department_id}>{tr(b.department_name)}</option>
                      ))}
                    </Select>
                  </Field>
                  {renderFindingFormFields(findingTargetBrief, "inline")}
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
                      {t("cancel")}
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={isFindingSubmitDisabled(findingTargetBrief)}
                      onClick={() => submitFindingForm(findingTargetBrief, "inline")}
                    >
                      {t("add_finding")}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </Card>
        )}

        {!isUnassignedView && employeeBriefs.length > 0 && (
          <Card className={styles.sideCard}>
            <div className={styles.sideHeader}>
              <h2 className={styles.sideTitle}>{t("tasks")}</h2>
              <Button
                size="sm"
                variant="secondary"
                className={styles.sideActionButton}
                disabled={!taskTargetBrief}
                onClick={() => {
                  if (!taskTargetBrief) return;
                  setEditingTask(null);
                  setTaskDeptId(taskTargetBrief.department_id);
                  setShowAddTask(taskTargetBrief.id);
                }}
              >
                <BriefIcon name="plus" size={14} />
                <span>{t("add_task")}</span>
              </Button>
            </div>

            <div className={styles.itemList}>
              {allTasks.length > 0 ? allTasks.map(({ brief, task }) => {
                const taskReadOnly = (!manager && noAccessEdit(brief)) || readOnly(brief);
                const taskAssigneeName = task.assigned_to_name
                  || (task.assigned_to_user_id ? leads.find(u => u.id === task.assigned_to_user_id)?.name : "")
                  || "";
                if (editingTask?.id === task.id) {
                  const archivedTaskAssignee = editingTask.assignedToUserId
                    && !leads.some(u => !u.archived && u.id === editingTask.assignedToUserId)
                    ? (leads.find(u => u.id === editingTask.assignedToUserId)?.name || task.assigned_to_name || "")
                    : "";
                  return (
                    <div className={modalStyles.inlineCard} key={`emp_edit_task_${brief.id}_${task.id}`}>
                      {editingTask.confirmingDelete && (
                        <div className={modalStyles.dangerBanner}>{t("confirm_delete_task")}</div>
                      )}
                      <Field label={t("task_name")}>
                        <Textarea
                          disabled={Boolean(editingTask.confirmingDelete) || taskReadOnly}
                          value={editingTask.text}
                          onChange={e => setEditingTask(prev => prev ? { ...prev, text: e.target.value } : prev)}
                          placeholder={t("task_description")}
                        />
                      </Field>
                      <Field label={t("action")}>
                        <Select
                          disabled={Boolean(editingTask.confirmingDelete) || taskReadOnly}
                          value={editingTask.taskType}
                          onChange={e => setEditingTask(prev => prev ? { ...prev, taskType: e.target.value } : prev)}
                        >
                          <option value="Report follow-up">{t("report_follow_up")}</option>
                          <option value="Site visit">{t("site_visit")}</option>
                          <option value="Shop / vehicle">{t("shop_vehicle")}</option>
                          <option value="Admin">{t("admin")}</option>
                          <option value="Other">{t("other")}</option>
                        </Select>
                      </Field>
                      <Field label={t("assignee")}>
                        <Select
                          disabled={Boolean(editingTask.confirmingDelete) || taskReadOnly}
                          value={editingTask.assignedToUserId}
                          onChange={e => setEditingTask(prev => prev ? { ...prev, assignedToUserId: e.target.value } : prev)}
                        >
                          <option value="">{t("dont_assign")}</option>
                          {archivedTaskAssignee && (
                            <option value={editingTask.assignedToUserId}>{archivedTaskAssignee}</option>
                          )}
                          <optgroup label={t("department_employees")}>
                            {leads.filter(u => !u.archived && u.department_id === brief.department_id).map(u => (
                              <option key={u.id} value={u.id}>{u.name}</option>
                            ))}
                          </optgroup>
                          <optgroup label={t("other_employees")}>
                            {leads.filter(u => !u.archived && u.department_id !== brief.department_id).map(u => (
                              <option key={u.id} value={u.id}>{u.department ? `${u.name} - ${tr(u.department)}` : u.name}</option>
                            ))}
                          </optgroup>
                        </Select>
                      </Field>
                      {editingTask.confirmingDelete ? (
                        <div className={modalStyles.inlineActions}>
                          <Button variant="secondary" size="sm" onClick={() => setEditingTask(prev => prev ? { ...prev, confirmingDelete: false } : prev)}>
                            {t("cancel")}
                          </Button>
                          <Button variant="danger" size="sm" onClick={() => deleteTask(brief, task.id)}>
                            {t("delete_task")}
                          </Button>
                        </div>
                      ) : (
                        <div className={modalStyles.footerBetween}>
                          <Button variant="danger" size="sm" disabled={taskReadOnly} onClick={() => setEditingTask(prev => prev ? { ...prev, confirmingDelete: true } : prev)}>
                            {t("delete_task")}
                          </Button>
                          <div className={modalStyles.inlineActions}>
                            <Button variant="secondary" size="sm" onClick={() => setEditingTask(null)}>
                              {t("cancel")}
                            </Button>
                            <Button
                              variant="primary"
                              size="sm"
                              disabled={!editingTask.text.trim() || taskReadOnly}
                              onClick={async () => {
                                const ok = await changeTask(brief, {
                                  ...task,
                                  text: editingTask.text,
                                  task_type: editingTask.taskType,
                                  assigned_to_user_id: editingTask.assignedToUserId || null,
                                });
                                if (ok) setEditingTask(null);
                              }}
                            >
                              {t("save_task")}
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                }

                return (
                  <label key={`emp_task_${brief.id}_${task.id}`} id={`task_label_${task.id}`} className={`${styles.taskRow} ${taskReadOnly ? styles.taskDisabled : ""}`}>
                    <RoundCheck
                      aria-label={task.text}
                      checked={task.checked ?? false}
                      disabled={taskReadOnly}
                      onChange={() => {
                        if (!taskReadOnly) {
                          changeTask(brief, { ...task, checked: !(task.checked ?? false) });
                        }
                      }}
                    />
                    <button
                      type="button"
                      disabled={taskReadOnly}
                      className={`${styles.rollBtn} ${task.roll_to_next_brief ? styles.rollActive : ""}`}
                      onClick={e => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (!taskReadOnly) {
                          changeTask(brief, { ...task, roll_to_next_brief: !task.roll_to_next_brief });
                        }
                      }}
                    >
                      <BriefIcon name="repeat" size={16} />
                    </button>
                    <div className={styles.taskContent}>
                      {showDeptBadge && (
                        <div>
                          <button
                            type="button"
                            className={styles.deptChipButton}
                            onClick={e => {
                              e.preventDefault();
                              e.stopPropagation();
                              onOpenDepartment(brief.department_id);
                            }}
                          >
                            {tr(brief.department_name)}
                          </button>
                        </div>
                      )}
                      <div className={styles.taskText}>{tr(task.text)}</div>
                      <div className={styles.taskMetaRow}>
                        <span>
                          {task.task_type}
                          {taskAssigneeName ? <> · {t.rich("task_assigned_to", { name: taskAssigneeName, privateName })}</> : null}
                          {task.author_name ? <> · {t.rich("task_created_by", { name: task.author_name, privateName })}</> : null}
                          {task.created_at ? <> · {format(task.created_at, "hh:mm aa")}</> : null}
                        </span>
                        {!readOnly(brief) && (manager || (!noAccessEdit(brief) && task.user_id === user.id)) && (
                          <span className={modalStyles.taskActions} onClick={e => { e.preventDefault(); e.stopPropagation(); }}>
                            <Button
                              variant="ghost"
                              size="iconSm"
                              title={t("edit_task")}
                              aria-label={t("edit_task")}
                              onClick={e => {
                                e.preventDefault();
                                e.stopPropagation();
                                setShowAddTask(null);
                                setEditingTask({
                                  id: task.id,
                                  text: task.text,
                                  taskType: task.task_type || "Report follow-up",
                                  assignedToUserId: task.assigned_to_user_id ?? "",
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
                    </div>
                  </label>
                );
              }) : (showAddTask === null ? <p className={styles.emptyMuted}>{t("no_tasks_yet")}</p> : null)}

              {showAddTask !== null && taskTargetBrief && (() => {
                const defaultTaskAssignee = !isUnassignedView && leads.some(u => !u.archived && u.id === selectedEmployeeId)
                  ? selectedEmployeeId
                  : "";
                return (
                <div className={modalStyles.inlineCard} key={`emp-new-task-${taskTargetBrief.id}-${selectedEmployeeId}`}>
                  <Field label={t("department_label")}>
                    <Select
                      value={taskTargetBrief.department_id}
                      disabled={editableBriefs.length <= 1}
                      onChange={e => {
                        setTaskDeptId(e.target.value);
                        const nextBrief = editableBriefs.find(b => b.department_id === e.target.value);
                        if (nextBrief) setShowAddTask(nextBrief.id);
                      }}
                    >
                      {editableBriefs.map(b => (
                        <option key={b.id} value={b.department_id}>{tr(b.department_name)}</option>
                      ))}
                    </Select>
                  </Field>
                  <Field label={t("task_name")}>
                    <Textarea id={`emp_new_t_name_${taskTargetBrief.id}`} placeholder={t("task_description")} />
                  </Field>
                  <Field label={t("action")}>
                    <Select id={`emp_new_t_type_${taskTargetBrief.id}`} defaultValue="Report follow-up">
                      <option value="Report follow-up">{t("report_follow_up")}</option>
                      <option value="Site visit">{t("site_visit")}</option>
                      <option value="Shop / vehicle">{t("shop_vehicle")}</option>
                      <option value="Admin">{t("admin")}</option>
                      <option value="Other">{t("other")}</option>
                    </Select>
                  </Field>
                  <Field label={t("assignee")}>
                    <Select id={`emp_new_t_assignee_${taskTargetBrief.id}`} defaultValue={defaultTaskAssignee}>
                      <option value="">{t("dont_assign")}</option>
                      <optgroup label={t("department_employees")}>
                        {leads.filter(u => !u.archived && u.department_id === taskTargetBrief.department_id).map(u => (
                          <option key={u.id} value={u.id}>{u.name}</option>
                        ))}
                      </optgroup>
                      <optgroup label={t("other_employees")}>
                        {leads.filter(u => !u.archived && u.department_id !== taskTargetBrief.department_id).map(u => (
                          <option key={u.id} value={u.id}>{u.department ? `${u.name} - ${tr(u.department)}` : u.name}</option>
                        ))}
                      </optgroup>
                    </Select>
                  </Field>
                  <div className={modalStyles.inlineActions}>
                    <Button variant="secondary" size="sm" onClick={() => setShowAddTask(null)}>
                      {t("cancel")}
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => {
                        const text = (document.getElementById(`emp_new_t_name_${taskTargetBrief.id}`) as HTMLTextAreaElement)?.value || "";
                        const taskType = (document.getElementById(`emp_new_t_type_${taskTargetBrief.id}`) as HTMLSelectElement)?.value || "";
                        const assignedToUserId = (document.getElementById(`emp_new_t_assignee_${taskTargetBrief.id}`) as HTMLSelectElement)?.value || "";
                        const customId = safeUUID();
                        addTask(taskTargetBrief, {
                          id: customId,
                          custom_id: customId,
                          task_type: taskType,
                          text,
                          assigned_to_user_id: assignedToUserId || null,
                          created_at: new Date(),
                        });
                      }}
                    >
                      {t("add_task")}
                    </Button>
                  </div>
                </div>
                );
              })()}
            </div>
          </Card>
        )}

        {showHandoffPanel && handoffBrief && (() => {
          const dutyUserIds = (handoffBrief.duties ?? []).filter(d => !d.ended_at).map(d => d.user_id);
          const reportUserIds = (handoffBrief.reports ?? [])
            .filter(r => r.holder_id && !r.checked && !r.transfer_at)
            .map(r => r.holder_id as string);
          const userOnDuty = (handoffBrief.duties ?? []).some(d => d.user_id === user.id && !d.ended_at);
          const candidateIds = Array.from(new Set([
            ...(manager && (dutyUserIds.includes(selectedEmployeeId) || reportUserIds.includes(selectedEmployeeId)) ? [selectedEmployeeId] : []),
            ...(userOnDuty || reportUserIds.includes(user.id) ? [user.id] : []),
            ...dutyUserIds,
            ...reportUserIds,
          ]));
          if (candidateIds.length === 0) candidateIds.push(user.id);

          const defaultFromId = manager && candidateIds.includes(selectedEmployeeId)
            ? selectedEmployeeId
            : (candidateIds.includes(user.id) ? user.id : candidateIds[0] || user.id);
          const currentFromId = handoffFrom[handoffBrief.id] || defaultFromId;
          const isSenderOnDuty = (handoffBrief.duties ?? []).some(d => d.user_id === currentFromId && !d.ended_at);
          const isDirect = manager && (currentFromId !== user.id || !isSenderOnDuty);

          const eligibleRecipients = leads
            .filter(u => !u.archived && u.id !== currentFromId && (
              u.id === company?.main_admin_id || u.permissions.reasign_reports
              || (u.permissions.update_brief && (u.permissions.handoff_brief || u.permissions.see_all_briefs))
            ))
            .sort((a, b) => a.name.localeCompare(b.name));
          const defaultRecipient = eligibleRecipients.find(u => u.department_id === handoffBrief.department_id) ?? eligibleRecipients[0];
          const currentToId = handoffTo[handoffBrief.id] || defaultRecipient?.id || "";
          const isRecipientOnDuty = (handoffBrief.duties ?? []).some(d => d.user_id === currentToId && !d.ended_at);
          const needsShift = isDirect && !isRecipientOnDuty && !handoffShift[handoffBrief.id];
          const reportsOnly = needsShift && !isSenderOnDuty;
          const isHandoffDisabled = noAccessHandoff(handoffBrief) || (needsShift && isSenderOnDuty) || !currentToId;
          const deptShifts = getDepartmentShiftOptions(shifts, handoffBrief.department_id);

          return (
            <Card className={styles.sideCard}>
              <div className={styles.sideHeader}>
                <h2 className={styles.sideTitle}>
                  <BriefIcon name="handoff" /> {t("handoff")}
                </h2>
              </div>
              <div className={styles.handoffForm}>
                <Field label={t("department_label")}>
                  <Select
                    value={handoffBrief.department_id}
                    disabled={handoffCandidateBriefs.length <= 1}
                    onChange={e => setHandoffDeptId(e.target.value)}
                  >
                    {handoffCandidateBriefs.map(b => (
                      <option key={b.id} value={b.department_id}>{tr(b.department_name)}</option>
                    ))}
                  </Select>
                </Field>

                {manager && (
                  <Field label={t("transfer_from")}>
                    <Select
                      disabled={noAccessHandoff(handoffBrief)}
                      value={currentFromId}
                      onChange={e => setHandoffFrom(prev => ({ ...prev, [handoffBrief.id]: e.target.value }))}
                    >
                      {candidateIds.map(uid => {
                        const u = leads.find(l => l.id === uid) || (uid === user.id ? user : null);
                        const name = u?.name || uid;
                        const count = (handoffBrief.reports ?? []).filter(r => r.holder_id === uid && !r.checked && !r.transfer_at).length;
                        return (
                          <option value={uid} key={uid}>
                            {uid === user.id ? `${name} (${t("myself")})` : t("handoff_reports_count", { name, count })}
                          </option>
                        );
                      })}
                    </Select>
                  </Field>
                )}

                <Field label={t("recipient")}>
                  <Select
                    disabled={noAccessHandoff(handoffBrief)}
                    value={currentToId}
                    onChange={e => setHandoffTo(prev => ({ ...prev, [handoffBrief.id]: e.target.value }))}
                  >
                    {[true, false].map(local => {
                      const group = eligibleRecipients.filter(u => (u.department_id === handoffBrief.department_id) === local);
                      if (!group.length) return null;
                      return (
                        <optgroup key={String(local)} label={t(local ? "department_employees" : "other_employees")}>
                          {group.map(u => <option value={u.id} key={u.id}>{u.name}</option>)}
                        </optgroup>
                      );
                    })}
                  </Select>
                </Field>

                {isDirect && (
                  <Field label={t("shift")}>
                    <Select
                      disabled={noAccessHandoff(handoffBrief)}
                      value={handoffShift[handoffBrief.id] ?? ""}
                      onChange={e => setHandoffShift(prev => ({ ...prev, [handoffBrief.id]: e.target.value }))}
                    >
                      <option value="">
                        {t(!isSenderOnDuty && !isRecipientOnDuty ? "do_not_start_duty" : isRecipientOnDuty ? "select_shift_optional" : "select_shift")}
                      </option>
                      {deptShifts.map(s => (
                        <option key={s.id} value={s.id}>{s.name}</option>
                      ))}
                    </Select>
                  </Field>
                )}

                <Field label={t("reason")}>
                  <Input
                    disabled={noAccessHandoff(handoffBrief)}
                    value={handoffReason}
                    onChange={e => setHandoffReason(e.target.value)}
                    placeholder={t("reason")}
                  />
                </Field>

                <Field label={t("notes")}>
                  <Textarea
                    disabled={noAccessHandoff(handoffBrief)}
                    value={handoffNotes}
                    onChange={e => setHandoffNotes(e.target.value)}
                    placeholder={t("anything_the_next_lead_needs_to_know")}
                  />
                </Field>

                <Button
                  variant="primary"
                  size="md"
                  disabled={isHandoffDisabled}
                  onClick={() => {
                    if (isHandoffDisabled) return;
                    const shiftVal = handoffShift[handoffBrief.id];
                    onRequestHandoffConfirm({
                      briefId: handoffBrief.id,
                      departmentId: handoffBrief.department_id,
                      fromUserId: currentFromId,
                      newLeadId: currentToId,
                      shiftId: shiftVal ? Number(shiftVal) : undefined,
                      reason: handoffReason,
                      notes: handoffNotes,
                      isDirect,
                      reportsOnly,
                    });
                  }}
                >
                  {t(reportsOnly ? "transfer_reports" : isDirect ? "transfer_shift" : "complete_handoff")}
                </Button>
              </div>
            </Card>
          );
        })()}

        {remainingOwnReports > 0 && (
          <Card className={styles.reminderCard}>
            <h2 className={styles.sideTitle}>{t("before_submit_title")}</h2>
            <p className={styles.reminderItem}>
              <span className={styles.dotDanger} aria-hidden="true" />
              <span>{t("reports_still_to_do", { count: remainingOwnReports })}</span>
            </p>
            <p className={styles.reminderItem}>
              <span className={styles.dotWarning} aria-hidden="true" />
              <span>{t("auto_submit_note")}</span>
            </p>
            <span className={styles.reminderFoot}>{t("carry_over_note")}</span>
          </Card>
        )}
      </div>
    </div>
  );
}
