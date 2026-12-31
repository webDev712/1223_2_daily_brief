"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { addMonths, eachDayOfInterval, endOfMonth, endOfWeek, format, isSameMonth, startOfMonth, startOfWeek, subMonths } from "date-fns";
import { Badge, Button, Card, Modal, StatusLabel } from "@/app/src/ui";
import { CheckCircleIcon } from "@/app/src/ui/StatusIcons";
import Gallery from "@/app/src/components/Gallery";
import Loader from "@/app/src/components/Loader";
import UserCircle from "@/app/src/components/UserCircle";
import { useTextTranslations } from "@/app/src/hooks/useTextTranslations";
import type { CompanyDayOff, Department, SavedBrief, Shift, User } from "@/lib/types";
import { briefHistoryHref, buildCalendarDays, getDepartmentActivities, hasDepartmentEmployees, summarizeBrief } from "../dashboardActivity";
import type { BriefCalendarSummary, DayStatus } from "../dashboardActivity";
import styles from "./css/ActivityCalendar.module.css";

interface Props {
  month: Date;
  onMonthChange: (month: Date) => void;
  selectedDate: Date;
  onSelectDate: (date: Date) => void;
  today: string;
  summaries: BriefCalendarSummary[];
  departments: Department[];
  daysOff: CompanyDayOff[];
  shifts: Shift[];
  briefs: SavedBrief[];
  leads: User[];
  loading: boolean;
  calendarLoading: boolean;
  dayError: boolean;
  calendarError: boolean;
}

const DOT_CLASS: Record<DayStatus, string> = {
  progress: styles.dotProgress, ok: styles.dotOk, warn: styles.dotWarn, error: styles.dotError,
};
const chevronRight = <svg width="14" height="14" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="m8 5 5 5-5 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;

export default function ActivityCalendar({month, onMonthChange, selectedDate, onSelectDate, today, summaries, departments, daysOff, shifts, briefs, leads, loading, calendarLoading, dayError, calendarError}: Props) {
  const t = useTranslations("Dashboard.activity");
  const tKpi = useTranslations("Dashboard.kpi");
  const formatter = useFormatter();
  const locale = useLocale();
  const router = useRouter();
  const [monthOpen, setMonthOpen] = useState(false);
  const [activeMetric, setActiveMetric] = useState<"departments" | "reports" | "findings" | null>(null);
  const selectedDay = useRef<HTMLButtonElement>(null);
  const dateStrip = useRef<HTMLDivElement>(null);
  const selected = format(selectedDate, "yyyy-MM-dd");
  const activeDepartments = departments.filter(hasDepartmentEmployees);
  const inactiveDepartments = departments.filter(department => !hasDepartmentEmployees(department));
  const days = useMemo(() => buildCalendarDays(summaries, departments, month, today, daysOff, shifts), [summaries, departments, month, today, daysOff, shifts]);
  const cells = useMemo(() => eachDayOfInterval({start: startOfWeek(startOfMonth(month)), end: endOfWeek(endOfMonth(month))}), [month]);
  const stripDays = useMemo(() => eachDayOfInterval({start: startOfMonth(month), end: endOfMonth(month)}), [month]);
  const rows = useMemo(() => getDepartmentActivities(briefs.map(summarizeBrief), departments, selected, today, daysOff, shifts)
    .sort((a, b) => Number(b.critical) - Number(a.critical) || Number(b.warning) - Number(a.warning) || a.department.name.localeCompare(b.department.name, locale)), [briefs, departments, selected, today, daysOff, shifts, locale]);
  const visibleRows = rows.filter(row => row.reports > 0);
  const completedDepartments = visibleRows.filter(row => row.status === "submitted" && row.completed === row.reports && !row.critical && !row.warning);
  const fullyCompletedReports = completedDepartments.reduce((sum, row) => sum + row.reports, 0);
  const reviewRows = visibleRows.filter(row => !completedDepartments.includes(row));
  const participating = visibleRows.filter(row => ["not_started", "progress", "submitted", "incomplete"].includes(row.status));
  const started = participating.filter(row => row.status !== "not_started");
  const submitted = participating.filter(row => row.status === "submitted").length;
  const notStarted = participating.filter(row => row.status === "not_started").length;
  const unclosed = started.length - submitted;
  const reports = started.reduce((sum, row) => sum + row.reports, 0);
  const completed = started.reduce((sum, row) => sum + row.completed, 0);
  const findings = briefs
    .filter(brief => activeDepartments.some(department => department.id === brief.department_id))
    .flatMap(brief => (brief.findings ?? []).map(finding => ({brief, finding})));
  const startedDepartmentIds = new Set(started.map(row => row.department.id));
  const selectedDayReports = briefs
    .filter(brief => startedDepartmentIds.has(brief.department_id))
    .flatMap(brief => (brief.reports ?? [])
      .filter(report => !report.archived && !report.cancelled_at)
      .map(report => ({brief, report})))
    .sort((a, b) => Number(a.report.checked) - Number(b.report.checked)
      || Number(Boolean(a.report.holder_id)) - Number(Boolean(b.report.holder_id))
      || a.brief.department_name.localeCompare(b.brief.department_name)
      || a.report.name.localeCompare(b.report.name));
  const translatableTexts = useMemo(() => {
    const items: string[] = [];
    for (const d of departments) {
      if (d.name) items.push(d.name);
    }
    for (const brief of briefs) {
      if (brief.department_name) items.push(brief.department_name);
      for (const finding of brief.findings ?? []) {
        if (finding.description) items.push(finding.description);
      }
      if (activeMetric === "reports") {
        for (const report of brief.reports ?? []) {
          if (report.name) items.push(report.name);
        }
      }
    }
    return items;
  }, [departments, briefs, activeMetric]);
  const tr = useTextTranslations(translatableTexts);
  const highFindings = rows.reduce((sum, row) => sum + row.highFindings, 0);
  const off = rows.filter(row => row.status === "off").length;
  const incompleteDays = Object.values(days).filter(day => day.incomplete).length;
  const historyHref = briefHistoryHref(selected, activeDepartments);
  const monthTitle = formatter.dateTime(month, {month: "long", year: "numeric"});
  const selectedTitle = formatter.dateTime(new Date(`${selected}T12:00:00Z`), {dateStyle: "full", timeZone: "UTC"});

  useEffect(() => {
    const strip = dateStrip.current;
    const day = selectedDay.current;
    if (strip && day) strip.scrollLeft = day.offsetLeft - (strip.clientWidth - day.offsetWidth) / 2;
  }, [selected, month, calendarLoading]);

  const renderDay = (day: Date, strip = false) => {
    const date = format(day, "yyyy-MM-dd");
    const inMonth = isSameMonth(day, month);
    const info = days[date];
    const selectedCell = date === selected;
    const dateLabel = formatter.dateTime(new Date(`${date}T12:00:00Z`), {dateStyle: "full", timeZone: "UTC"});
    const statusLabels = info?.statuses.map(status => t(`legend_${status}`)).join(" · ");
    return <button
      key={date}
      type="button"
      ref={strip && selectedCell ? selectedDay : undefined}
      className={[styles.day, strip && styles.stripDay, !inMonth && styles.outside, info && !info.working && styles.offDay, date === today && styles.today, selectedCell && styles.selected].filter(Boolean).join(" ")}
      disabled={!inMonth}
      aria-pressed={selectedCell}
      aria-current={date === today ? "date" : undefined}
      aria-label={`${dateLabel}${statusLabels ? ` · ${statusLabels}` : ""}`}
      title={`${dateLabel}${statusLabels ? ` · ${statusLabels}` : ""}`}
      onClick={() => onSelectDate(day)}
    >
      {strip && <span className={styles.stripWeekday}>{formatter.dateTime(day, {weekday: "short"})}</span>}
      <span>{format(day, "d")}</span>
      <span className={styles.dots} aria-hidden="true">{inMonth && info?.statuses.map(status => <i key={status} className={`${styles.dot} ${DOT_CLASS[status]}`} />)}</span>
    </button>;
  };

  return (
    <Card className={styles.activity}>
      <section className={styles.calendar} aria-label={t("title")}>
        <div className={styles.header}>
          <div>
            <h2 className={styles.title}>{t("title")}</h2>
            <div className={styles.subtitle}>{t("subtitle")}</div>
          </div>
          <Button size="sm" className={styles.compactButton} onClick={() => router.push(historyHref)}>{chevronRight}{t("brief_history")}</Button>
        </div>
        <div className={styles.calendarToolbar}>
          <span className={styles.mobileMonth}>{monthTitle}</span>
          <Button size="sm" className={styles.compactButton} onClick={() => {const date = new Date(`${today}T12:00:00`); onMonthChange(date); onSelectDate(date);}}>{t("today")}</Button>
          <Button size="sm" className={styles.monthToggle} aria-expanded={monthOpen} onClick={() => setMonthOpen(open => !open)}>{t("month_view")}</Button>
        </div>
        {calendarError ? <div role="alert" className={styles.empty}>{t("load_failed")}</div> : calendarLoading ? <Loader block /> : <>
          <div ref={dateStrip} className={styles.dateStrip} aria-label={t("choose_date")}>{stripDays.map(day => renderDay(day, true))}</div>
          <div className={`${styles.monthView} ${monthOpen ? styles.monthOpen : ""}`}>
            <div className={styles.monthNav}>
              <Button size="iconSm" className={styles.previousMonth} aria-label={t("previous_month")} onClick={() => onMonthChange(subMonths(month, 1))}>{chevronRight}</Button>
              <Button size="iconSm" aria-label={t("next_month")} onClick={() => onMonthChange(addMonths(month, 1))}>{chevronRight}</Button>
              <span>{monthTitle}</span>
              <Button size="sm" className={`${styles.compactButton} ${styles.desktopToday}`} onClick={() => {const date = new Date(`${today}T12:00:00`); onMonthChange(date); onSelectDate(date);}}>{t("today")}</Button>
            </div>
            <div className={styles.monthGrid} role="group" aria-label={monthTitle}>
              {cells.slice(0, 7).map(day => <span className={styles.weekday} key={format(day, "yyyy-MM-dd")} aria-hidden="true">{formatter.dateTime(day, {weekday: "short"})}</span>)}
              {cells.map(day => renderDay(day))}
            </div>
          </div>
          <div className={styles.monthSummary}>{t("month_summary", {count: incompleteDays})}</div>
        </>}
        <div className={styles.legend}>
          {(["progress", "ok", "warn", "error"] as DayStatus[]).map(status => <span key={status}><i className={`${styles.dot} ${DOT_CLASS[status]}`} />{t(`legend_${status}`)}</span>)}
          <span><i className={styles.offSwatch} />{t("non_working")}</span>
          <span><i className={styles.todaySwatch} />{t("today")}</span>
        </div>
        <div className={styles.note}>{t("schedule_note")}</div>
      </section>
      <section className={styles.details} aria-label={t("selected_day")} aria-busy={loading}>
        <div className={styles.header}>
          <div>
            <div className={styles.eyebrow}>{t("selected_day")}</div>
            <h2 className={styles.title}>{selectedTitle}</h2>
            <div className={styles.subtitle}>{t("department_count", {count: visibleRows.length})}</div>
          </div>
          <Button variant="primary" size="sm" className={styles.compactButton} onClick={() => router.push(historyHref)}>
            <svg width="14" height="14" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="m6 14 8-8M6 6h8v8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
            {t("open_history")}
          </Button>
        </div>
        {dayError ? <div role="alert" className={styles.empty}>{t("load_failed")}</div> : loading ? <Loader block /> : selected > today ? <div className={styles.empty}>{t("future_day")}</div> : <>
          <div className={styles.metrics}>
            <button type="button" className={styles.metricButton} onClick={() => setActiveMetric("departments")}>
              <span>{t("departments_started")}</span>
              <strong>{participating.length ? `${started.length} / ${participating.length}` : "—"}</strong>
              <small>{t("department_states", {notStarted, unclosed, submitted, state: t(selected === today ? "working" : "unfinished")})}</small>
            </button>
            <button type="button" className={styles.metricButton} onClick={() => setActiveMetric("reports")}>
              <span>{t("reports")}</span>
              <strong>{reports ? `${Math.round(completed / reports * 100)}%` : "—"}</strong>
              <small>{t("completed_reports", {completed, total: reports})} · {t("started_briefs_only")}</small>
            </button>
            <button type="button" className={styles.metricButton} onClick={() => setActiveMetric("findings")}>
              <span>{t("findings")}</span>
              <strong>{findings.length}</strong>
              <small>{t("recorded_on_day")} · {t("high_findings", {count: highFindings})}</small>
            </button>
          </div>
          {off > 0 && <div className={styles.neutralSummary}>
            <span>{t("off_count", {count: off})}</span>
          </div>}
          <div className={styles.sectionHeader}>
            <h2 className={styles.sectionTitle}>{t("departments_review")}</h2>
            <Button size="sm" className={styles.compactButton} onClick={() => router.push(historyHref)}>{chevronRight}{t("all_briefs")}</Button>
          </div>
          <div className={styles.departmentList}>
            {!visibleRows.length && <div className={styles.empty}>{t("no_briefs_with_reports")}</div>}
            {reviewRows.map(row => {
              const params = new URLSearchParams({date: selected.split("-").reverse().join("-"), department_id: row.department.id});
              if (row.briefId) params.set("brief_id", String(row.briefId));
              const issues: string[] = [];
              if (row.status === "not_started") issues.push(t("department_not_started"));
              if (row.status === "incomplete") issues.push(t("brief_not_submitted"));
              if (row.unassigned > 0) issues.push(t("unassigned", {count: row.unassigned}));
              if (row.highFindings > 0) issues.push(t("high_findings", {count: row.highFindings}));
              if (row.openFindings > row.highFindings) issues.push(t("other_findings", {count: row.openFindings - row.highFindings}));
              if (row.status !== "not_started" && row.completed < row.reports) issues.push(t("reports_remaining", {count: row.reports - row.completed}));
              const explanation = issues.length ? issues.join(" · ") : `${t(`status_${row.status}`)} · ${t("completed_reports", {completed: row.completed, total: row.reports})}`;
              const content = <>
                <i className={styles.departmentDot} aria-hidden="true" />
                <strong className={styles.departmentName}>{tr(row.department.name)}</strong>
                <span className={styles.issues}>{explanation}</span>
                <div className={styles.reportProgress}>
                  <span>{t("report_progress_counts", {completed: row.completed, remaining: row.reports - row.completed})}</span>
                  <div className={styles.progressTrack} role="progressbar" aria-label={`${tr(row.department.name)} · ${t("reports")}`} aria-valuemin={0} aria-valuemax={row.reports} aria-valuenow={row.completed}>
                    <span className={row.completed === row.reports ? styles.completeFill : styles.pendingFill} style={{width: `${row.completed / row.reports * 100}%`}} />
                  </div>
                </div>
                {chevronRight}
              </>;
              const className = `${styles.departmentRow} ${row.critical ? styles.criticalRow : row.warning || row.status === "progress" ? styles.warningRow : ""}`;
              return row.briefId || ["progress", "submitted", "incomplete", "not_started"].includes(row.status)
                ? <Link href={`/daily-brief?${params}`} key={row.department.id} className={className}>{content}</Link>
                : <div key={row.department.id} className={className}>{content}</div>;
            })}
            {completedDepartments.length > 0 && <div className={styles.completedDepartments}>
              <CheckCircleIcon />
              <span>{t("departments_completed", {count: completedDepartments.length})} · {completedDepartments.map(row => tr(row.department.name)).join(", ")}</span>
              <div className={styles.reportProgress}>
                <span>{t("report_progress_counts", {completed: fullyCompletedReports, remaining: 0})}</span>
                <div className={styles.progressTrack} role="progressbar" aria-label={t("reports")} aria-valuemin={0} aria-valuemax={fullyCompletedReports} aria-valuenow={fullyCompletedReports}>
                  <span className={styles.completeFill} style={{width: "100%"}} />
                </div>
              </div>
            </div>}
          </div>
          {inactiveDepartments.length > 0 && <div className={styles.inactiveDepartments}>
            <div className={styles.note}>{t("inactive_departments")}</div>
            {inactiveDepartments.map(department => <div className={styles.inactiveRow} key={department.id}>
              <i className={styles.departmentDot} aria-hidden="true" />
              <strong className={styles.departmentName}>{tr(department.name)}</strong>
              <span>{t("no_employees")}</span>
            </div>)}
          </div>}
          <div className={styles.sectionHeader}>
            <h2 className={styles.sectionTitle}>{t("day_findings")}</h2>
            {findings.length > 0 && <Button size="sm" className={styles.compactButton} onClick={() => router.push(briefHistoryHref(selected, activeDepartments, true))}>{chevronRight}{t("view_all")}</Button>}
          </div>
          <div className={styles.findingList}>
            {!findings.length && <div className={styles.empty}>{t("no_findings")}</div>}
            {findings.map(({brief, finding}, index) => {
              const author = leads.find(user => user.id === finding.user_id)?.name;
              const params = new URLSearchParams({brief_id: String(brief.id), date: selected.split("-").reverse().join("-"), department_id: brief.department_id});
              if (finding.id) params.set("finding_id", finding.id);
              return <Link className={styles.findingRow} href={`/daily-brief?${params}`} key={`${brief.id}-${finding.id ?? index}`}>
                <svg className={styles.findingFlag} width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M4 17V3m0 1c4-3 8 3 12 0v8c-4 3-8-3-12 0" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
                <div className={styles.findingText}>
                  <strong>{tr(finding.description)}</strong>
                  <div className={styles.findingMeta}>{tr(brief.department_name)}{author ? ` · ${author}` : ""}</div>
                </div>
                <div className={styles.findingStatus}>
                  {author && <UserCircle user_name={author} size={24} round />}
                  <StatusLabel tone={finding.resolved ? "success" : finding.type === "high" ? "danger" : finding.type === "moderate" ? "warning" : "neutral"}>{finding.resolved ? t("resolved") : t.has(`priority_${finding.type}`) ? t(`priority_${finding.type}`) : finding.type}</StatusLabel>
                </div>
              </Link>;
            })}
          </div>
          <div className={styles.note}>{t("history_note")}</div>
        </>}
      </section>
      <Modal
        open={activeMetric !== null}
        onClose={() => setActiveMetric(null)}
        title={
          activeMetric === "departments"
            ? tKpi("modal_departments_title", {count: participating.length})
            : activeMetric === "reports"
              ? tKpi("modal_reports_title", {count: selectedDayReports.length})
              : activeMetric === "findings"
                ? tKpi("modal_findings_title", {count: findings.length})
                : ""
        }
        subtitle={selectedTitle}
        mobileSheet
      >
        <div className={styles.modalList}>
          {activeMetric === "departments" && (
            participating.length > 0 ? participating.map(row => {
              const params = new URLSearchParams({date: selected.split("-").reverse().join("-"), department_id: row.department.id});
              if (row.briefId) params.set("brief_id", String(row.briefId));
              const tone = row.status === "submitted"
                ? "success"
                : row.status === "progress"
                  ? "brand"
                  : row.status === "incomplete"
                    ? "danger"
                    : "neutral";
              return (
                <Link key={row.department.id} href={`/daily-brief?${params}`} className={styles.modalItemLink} onClick={() => setActiveMetric(null)}>
                  <div className={styles.modalItemTop}>
                    <span className={styles.modalItemTitle}>{tr(row.department.name)}</span>
                    <Badge tone={tone}>{t(`status_${row.status}`)}</Badge>
                  </div>
                  <div className={styles.modalItemMeta}>
                    <span>{t("completed_reports", {completed: row.completed, total: row.reports})}</span>
                    {row.openFindings > 0 && <span>· {row.openFindings} {t("findings").toLowerCase()}</span>}
                  </div>
                </Link>
              );
            }) : <p className={styles.modalEmpty}>{t("no_briefs_with_reports")}</p>
          )}
          {activeMetric === "reports" && (
            selectedDayReports.length > 0 ? selectedDayReports.map(({brief, report}) => {
              const params = new URLSearchParams({date: selected.split("-").reverse().join("-"), department_id: brief.department_id, brief_id: String(brief.id)});
              const holder = report.holder_name || report.planned_holder_name;
              const tone = report.checked ? "success" : !report.holder_id ? "warning" : "neutral";
              const statusLabel = report.checked
                ? tKpi("status_completed")
                : !report.holder_id
                  ? tKpi("status_unassigned")
                  : tKpi("status_remaining");
              return (
                <Link key={`${brief.id}-${report.id}`} href={`/daily-brief?${params}`} className={styles.modalItemLink} onClick={() => setActiveMetric(null)}>
                  <div className={styles.modalItemTop}>
                    <span className={styles.modalItemTitle}>{tr(report.name)}</span>
                    <Badge tone={tone}>{statusLabel}</Badge>
                  </div>
                  <div className={styles.modalItemMeta}>
                    <span>{tr(brief.department_name)}</span>
                    {holder && <span>· {holder}</span>}
                    {report.check_before && <span>· {report.check_before}</span>}
                  </div>
                </Link>
              );
            }) : <p className={styles.modalEmpty}>{tKpi("empty_reports")}</p>
          )}
          {activeMetric === "findings" && (
            findings.length > 0 ? findings.map(({brief, finding}, index) => {
              const author = leads.find(user => user.id === finding.user_id)?.name;
              const params = new URLSearchParams({brief_id: String(brief.id), date: selected.split("-").reverse().join("-"), department_id: brief.department_id});
              if (finding.id) params.set("finding_id", finding.id);
              const href = `/daily-brief?${params}`;
              const tone = finding.resolved ? "success" : finding.type === "high" ? "danger" : finding.type === "moderate" ? "warning" : "neutral";
              const badgeText = finding.resolved ? t("resolved") : t.has(`priority_${finding.type}`) ? t(`priority_${finding.type}`) : finding.type;
              return (
                <div key={`${brief.id}-${finding.id ?? index}`} className={styles.modalItem}>
                  <div className={styles.modalItemTop}>
                    <Link href={href} className={styles.modalItemTitleLink} onClick={() => setActiveMetric(null)}>
                      {tr(finding.description)}
                    </Link>
                    <Badge tone={tone}>{badgeText}</Badge>
                  </div>
                  <div className={styles.modalItemMeta}>
                    <span>{tr(brief.department_name)}</span>
                    {author && <span>· {author}</span>}
                    <Link href={href} className={styles.modalOpenLink} onClick={() => setActiveMetric(null)}>
                      {tKpi("open_brief")}
                    </Link>
                  </div>
                  {finding.photo && finding.photo.length > 0 && (
                    <Gallery imgsURLs={finding.photo} canDelete={false} />
                  )}
                </div>
              );
            }) : <p className={styles.modalEmpty}>{t("no_findings")}</p>
          )}
        </div>
      </Modal>
    </Card>
  );
}
