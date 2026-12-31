"use client";

import { useLocale, useTranslations } from "next-intl";
import { parseISO } from "date-fns";
import { Badge, Button, Card, Select, Switch } from "@/app/src/ui";
import type { Covered, Duty, Handoff, SavedBrief, Shift } from "@/lib/types";
import { BriefIcon } from "./BriefIcon";
import { getDepartmentShiftOptions, type UnjoinedBriefTarget } from "./employeeBriefHelpers";
import styles from "./employeeShiftCard.module.css";

interface Props {
  employeeId: string;
  employeeName: string;
  isCurrentUser: boolean;
  isUnassignedView: boolean;
  dayBriefs: SavedBrief[];
  employeeBriefs: SavedBrief[];
  unjoinedTargets: UnjoinedBriefTarget[];
  shifts: Shift[];
  userId: string;
  dateString: string;
  todayString: string;
  timezone: string;
  manager: boolean;
  leadsCanEditSchedule: boolean;
  savingCover: boolean;
  readOnly: (brief: SavedBrief) => boolean;
  noAccessEditShort: (brief: SavedBrief) => boolean;
  noAccessEdit: (brief: SavedBrief) => boolean;
  changeShift: (brief: SavedBrief, shiftId: string, userId: string) => void;
  changeDriving: (brief: SavedBrief, driving: boolean, userId: string) => void;
  addCover: (brief: SavedBrief, driverId: string) => void;
  editCover: (brief: SavedBrief, cover: Covered) => void;
  removeCover: (brief: SavedBrief, coverId: string) => void;
  onJoinShift: (departmentId?: string) => void;
  onAcceptHandoff: (brief: SavedBrief, handoff: Handoff, defaultShift: string) => void;
  onDeclineHandoff: (brief: SavedBrief, handoff: Handoff) => void;
  onOpenDepartment: (departmentId: string) => void;
  tr: (text?: string | null) => string;
}

export default function EmployeeShiftCard({
  employeeId,
  employeeName,
  isCurrentUser,
  isUnassignedView,
  dayBriefs,
  employeeBriefs,
  unjoinedTargets,
  shifts,
  userId,
  dateString,
  todayString,
  timezone,
  manager,
  leadsCanEditSchedule,
  savingCover,
  readOnly,
  noAccessEditShort,
  noAccessEdit,
  changeShift,
  changeDriving,
  addCover,
  editCover,
  removeCover,
  onJoinShift,
  onAcceptHandoff,
  onDeclineHandoff,
  onOpenDepartment,
  tr,
}: Props) {
  const t = useTranslations("DailyBrief");
  const locale = useLocale();
  const dateFmt = new Intl.DateTimeFormat(locale, { weekday: "short", month: "short", day: "numeric" });
  const timeFmt = new Intl.DateTimeFormat(locale, { timeZone: timezone, hour: "numeric", minute: "2-digit" });

  if (isUnassignedView) {
    const byDepartment = dayBriefs
      .map(brief => ({
        brief,
        count: (brief.reports ?? []).filter(r => !r.holder_id && !r.checked && !r.archived && !r.cancelled_at && !r.transfer_at).length,
      }))
      .filter(item => item.count > 0);

    return (
      <Card className={styles.card}>
        <div className={styles.heading}>
          <h2>{t("unassigned_overview")}</h2>
          <time dateTime={dateString}>{dateFmt.format(parseISO(dateString))}</time>
        </div>
        {byDepartment.length === 0 ? (
          <div className={styles.empty}>{t("no_reports")}</div>
        ) : (
          <div>
            {byDepartment.map(({ brief, count }) => (
              <div key={brief.id} className={styles.unassignedRow}>
                <div className={styles.unassignedMeta}>
                  <span className={styles.unassignedName}>{tr(brief.department_name)}</span>
                  <span className={styles.unassignedCount}>{t("unassigned_dept_count", { count })}</span>
                </div>
                <Button size="sm" variant="secondary" onClick={() => onOpenDepartment(brief.department_id)}>
                  {t("open_department")}
                </Button>
              </div>
            ))}
          </div>
        )}
      </Card>
    );
  }

  const incomingHandoffs = isCurrentUser
    ? dayBriefs
        .filter(b => !readOnly(b))
        .flatMap(brief =>
          (brief.handoffs ?? [])
            .filter(h => h.to_user_id === userId)
            .map(handoff => ({ brief, handoff }))
        )
    : [];

  const closedHandoffs = isCurrentUser
    ? employeeBriefs.filter(
        b => !readOnly(b) && b.closed_handoff && !(b.duties ?? []).some(d => d.user_id === userId && !d.ended_at)
      )
    : [];

  const multiDept = employeeBriefs.length > 1 || unjoinedTargets.length > 1;
  const unjoinedByDept = new Map(unjoinedTargets.map(target => [target.departmentId, target]));

  function getProgress(brief: SavedBrief) {
    let total = 0;
    let done = 0;
    for (const report of brief.reports ?? []) {
      if (report.cancelled_at || report.archived || report.holder_id !== employeeId) continue;
      total++;
      if (report.checked || report.transfer_at) done++;
    }
    return { total, done };
  }

  function renderStatus(brief: SavedBrief, duty: Duty) {
    const counts = getProgress(brief);
    const pending = (brief.handoffs ?? []).find(h => h.from_user_id === duty.user_id);
    const text = duty.ended_at
      ? (duty.handed_to ? t("duty_transferred", { name: duty.handed_to }) : t("shift_ended"))
      : pending ? t("duty_awaiting", { name: pending.to_name })
      : counts.total === 0 ? t("duty_pending")
      : counts.done === counts.total ? t("duty_completed") : t("duty_in_progress");
    const tone = duty.ended_at ? styles.warning
      : pending ? styles.awaiting
      : counts.total === 0 ? styles.pending
      : counts.done === counts.total ? styles.success : styles.active;
    return (
      <span className={`${styles.status} ${tone}`} title={text}>
        {pending && !duty.ended_at && <BriefIcon name="handoff" size={14} />}
        <span className={duty.ended_at || pending ? "rr-mask" : undefined}>{text}</span>
      </span>
    );
  }

  function routeDetails(route: Covered) {
    return [
      route.route_zone && `${t("route_zone")} ${route.route_zone}`,
      route.van && `${t("van")} ${route.van}`,
      route.stops > 0 && `${t("stops")} ${route.stops}`,
      route.windows && `${t("window")} ${route.windows}`,
    ].filter(Boolean).join(" · ");
  }

  const extraUnjoinedWithoutBrief = isCurrentUser
    ? unjoinedTargets.filter(target => !employeeBriefs.some(b => b.department_id === target.departmentId))
    : [];

  return (
    <Card className={styles.card}>
      <div className={styles.heading}>
        <h2>{isCurrentUser ? t("my_shift") : t("employee_shift_title", { name: employeeName })}</h2>
        <time dateTime={dateString}>{dateFmt.format(parseISO(dateString))}</time>
      </div>

      {closedHandoffs.map(brief => (
        <div key={`closed-${brief.id}`} className={styles.closed}>
          {multiDept && <strong>{tr(brief.department_name)}: </strong>}
          {brief.closed_handoff?.transferred_by
            ? t("shift_closed_by_manager", { by: brief.closed_handoff.transferred_by, to: brief.closed_handoff.to_name })
            : t("shift_closed_handoff", { to: brief.closed_handoff?.to_name ?? "" })}
        </div>
      ))}

      {incomingHandoffs.length > 0 && (
        <div className={styles.requests}>
          {incomingHandoffs.map(({ brief, handoff }) => {
            const senderReports = (brief.reports ?? []).filter(r => r.holder_id === handoff.from_user_id && !r.transfer_at);
            const senderDone = senderReports.filter(r => r.checked).length;
            const defaultShift = String(
              handoff.from_shift_id ?? (brief.duties ?? []).find(d => d.user_id === handoff.from_user_id)?.shift_id ?? ""
            );
            return (
              <div key={`${brief.id}-${handoff.id}`} className={styles.request}>
                <div className={styles.requestTop}>
                  <span className={styles.requestTitle}>
                    <BriefIcon name="handoff" />
                    {t("handoff_review", { name: handoff.from_name, done: senderDone, taken: senderReports.length })}
                  </span>
                  {brief.department_name && <Badge tone="brand">{tr(brief.department_name)}</Badge>}
                </div>
                {handoff.reason && <div className={styles.reason}><strong>{t("reason")}: </strong>{tr(handoff.reason)}</div>}
                {handoff.notes && <div className={styles.notes}><strong>{t("notes")}: </strong>{tr(handoff.notes)}</div>}
                <div className={styles.actions}>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => onAcceptHandoff(brief, handoff, defaultShift)}
                  >
                    {t("accept_handoff")}
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => onDeclineHandoff(brief, handoff)}
                  >
                    {t("decline_handoff")}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {employeeBriefs.map(brief => {
        const briefDuties: Duty[] = brief.is_department_journal
          ? (brief.duties ?? [])
          : (brief.lead_id ? [{
              user_id: brief.lead_id,
              name: brief.lead_name,
              shift_id: brief.shift_id ?? 0,
              shift: brief.shift ?? "",
              started_at: brief.started_at ?? "",
              driving: brief.driving,
              ended_at: null,
              handed_to: null,
            }] : []);
        const activeDuty = briefDuties.find(d => d.user_id === employeeId && !d.ended_at);
        const endedDuty = activeDuty ? undefined : briefDuties.find(d => d.user_id === employeeId);
        const duty = activeDuty ?? endedDuty;
        const briefReadOnly = readOnly(brief);
        const { total, done } = getProgress(brief);
        const canJoinThis = isCurrentUser && unjoinedByDept.has(brief.department_id);

        if (!duty && !canJoinThis && total === 0) return null;

        const own = employeeId === userId;
        const editable = !briefReadOnly && !!duty && !duty.ended_at;
        const canEditShift = editable && (manager || (own && leadsCanEditSchedule && !noAccessEditShort(brief)));
        const canEditDriving = editable && (manager || (own && !noAccessEdit(brief)));
        const shiftOptions = getDepartmentShiftOptions(shifts, brief.department_id);
        const optionsWithCurrent = duty && duty.shift_id && !shiftOptions.some(s => String(s.id) === String(duty.shift_id))
          ? shiftOptions
          : shiftOptions;
        const covers = (brief.covered ?? []).filter(
          route => (route.driver_id ?? (!brief.is_department_journal ? brief.lead_id : "")) === employeeId
        );
        const start = duty?.started_at ? new Date(duty.started_at) : null;
        const progressLabel = t("personal_report_counts", { taken: total, done });

        return (
          <section key={brief.id} className={styles.deptSection}>
            <div className={styles.deptHeader}>
              {multiDept ? (
                <span className={styles.deptTitle}>
                  <Badge tone="brand">{tr(brief.department_name)}</Badge>
                </span>
              ) : <span />}
              {duty && renderStatus(brief, duty)}
            </div>

            {duty ? (
              <>
                <div className={styles.field}>
                  <span>{t("shift")}</span>
                  {canEditShift ? (
                    <Select
                      className={styles.select}
                      value={duty.shift_id ?? ""}
                      aria-label={t("shift")}
                      onChange={e => changeShift(brief, e.target.value, duty.user_id)}
                    >
                      {!optionsWithCurrent.some(s => String(s.id) === String(duty.shift_id)) && (
                        <option value={duty.shift_id ?? ""} disabled>{duty.shift || t("select_shift")}</option>
                      )}
                      {optionsWithCurrent.map(s => (
                        <option key={s.id} value={s.id}>{s.name}</option>
                      ))}
                    </Select>
                  ) : (
                    <strong>{duty.shift || "—"}</strong>
                  )}
                </div>

                {start && !Number.isNaN(start.getTime()) && (
                  <div className={styles.field}>
                    <span>{t("shift_joined")}</span>
                    <time dateTime={start.toISOString()}>{timeFmt.format(start)}</time>
                  </div>
                )}

                <div className={styles.field}>
                  <span>{t("work_assignment")}</span>
                  {canEditDriving ? (
                    <div className={styles.assignment}>
                      <Switch
                        checked={duty.driving}
                        ariaLabel={t("work_assignment")}
                        onChange={checked => changeDriving(brief, checked, duty.user_id)}
                      />
                      <span>{t(duty.driving ? "driving" : "floor")}</span>
                    </div>
                  ) : (
                    <strong>{t(duty.driving ? "driving" : "floor")}</strong>
                  )}
                </div>

                <div className={styles.meter}>
                  <span>{progressLabel}</span>
                  <div className={styles.track} role="img" aria-label={progressLabel}>
                    <span
                      className={total > 0 && done === total ? styles.complete : styles.fill}
                      style={{ width: `${total > 0 ? (100 * done) / total : 0}%` }}
                    />
                  </div>
                </div>

                {(canEditDriving || covers.length > 0) && (
                  <div className={styles.coverage}>
                    {canEditDriving && (
                      <div className={styles.coverPrompt}>
                        <div>
                          <strong>{t("cover_today")}</strong>
                          <p>{t("cover_hint")}</p>
                        </div>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={savingCover}
                          onClick={() => addCover(brief, duty.user_id)}
                        >
                          {t("cover_someone")}
                        </Button>
                      </div>
                    )}
                    {covers.length > 0 && (
                      <div className={styles.covers}>
                        {covers.map(route => (
                          <span key={route.id} className={styles.chip}>
                            <button
                              type="button"
                              className={styles.editCover}
                              disabled={!canEditDriving || savingCover}
                              aria-label={t("edit_coverage", { name: route.covering_for })}
                              onClick={() => editCover(brief, route)}
                            >
                              {t("covering_for")} <span className="rr-mask">{route.covering_for}</span>
                              <span className={styles.routeDetails}>{routeDetails(route)}</span>
                            </button>
                            {canEditDriving && (
                              <button
                                type="button"
                                disabled={savingCover}
                                aria-label={t("remove_coverage", { name: route.covering_for })}
                                onClick={() => removeCover(brief, route.id)}
                              >
                                ×
                              </button>
                            )}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </>
            ) : canJoinThis ? (
              <div className={styles.joinRow}>
                <span className={styles.joinText}>
                  {t("join_shift_dept_prompt", { department: tr(brief.department_name) })}
                </span>
                <Button variant="primary" size="sm" onClick={() => onJoinShift(brief.department_id)}>
                  {t("start_duty")}
                </Button>
              </div>
            ) : (
              <div className={styles.empty}>{t("no_active_shifts_employee")}</div>
            )}
          </section>
        );
      })}

      {extraUnjoinedWithoutBrief.map(target => (
        <section key={`unjoined-${target.departmentId}`} className={styles.deptSection}>
          <div className={styles.joinRow}>
            <span className={styles.joinText}>
              {t("join_shift_dept_prompt", { department: tr(target.departmentName) })}
            </span>
            <Button variant="primary" size="sm" onClick={() => onJoinShift(target.departmentId)}>
              {t("start_duty")}
            </Button>
          </div>
        </section>
      ))}

      {employeeBriefs.length === 0 && extraUnjoinedWithoutBrief.length === 0 && dateString === todayString && (
        <div className={styles.empty}>{t("no_active_shifts_employee")}</div>
      )}
    </Card>
  );
}
