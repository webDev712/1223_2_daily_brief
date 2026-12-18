"use client";

import { useMemo } from "react";
import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameDay,
  isSameMonth,
  parse,
  startOfMonth,
  startOfWeek,
  subMonths,
} from "date-fns";
import "./css/ActivityCalendar.css";
import { Finding, Report, SavedBrief, User } from "@/lib/types";
import UserCircle from "@/app/src/components/UserCircle";
import Gallery from "@/app/src/components/Gallery";
import { useDate } from "@/app/src/components/DateContext";
import capitalize from "@/lib/text";

export type DayStatus = "ok" | "warn" | "error";

export interface CalendarDayInfo {
  working: boolean;
  statuses: DayStatus[];
}

export interface ActivityCalendarLabels {
  title: string;
  subtitle: string;
  briefHistory: string;
  today: string;
  legendOk: string;
  legendWarn: string;
  legendError: string;
  legendNonWorking: string;
  legendToday: string;
  footnote?: string;
  summary: (month: string, review: number, total: number) => string;
}

const DEFAULT_LABELS: ActivityCalendarLabels = {
  title: "Activity Calendar",
  subtitle: "All departments · selecting a date does not change today's KPIs",
  briefHistory: "Brief History",
  today: "Today",
  legendOk: "All shifts closed",
  legendWarn: "Board / routines incomplete",
  legendError: "Shift not closed or uncovered",
  legendNonWorking: "Non-working day",
  legendToday: "Today",
  summary: (month, review, total) =>
    `${month} so far: ${review} of ${total} working days need review`,
};

const STATUS_ORDER: DayStatus[] = ["ok", "warn", "error"];
const key = (d: Date) => format(d, "yyyy-MM-dd");

interface Props {
  month: Date;
  onMonthChange: (month: Date) => void;
  selectedDate: Date | null;
  onSelectDate: (date: Date) => void;
  today: Date;
  days: Record<string, CalendarDayInfo>;
  onOpenBriefHistory?: () => void;
  labels?: Partial<ActivityCalendarLabels>;
  locale?: string;
  briefs: SavedBrief[];
  leads: User[];
  fs: Finding[];
  fs_high: Finding[];
}

function findErrors (b: SavedBrief): string {
  const errors = [];
  const unassignedReports = b.reports.filter((report: Report) => !report.holder_id);
  const unfinishedReports = b.reports.filter((report: Report) => !report.checked);
  const findingsHigh = b.findings?.filter((finding: Finding) => finding.type === 'high') ?? null;
  if (unassignedReports.length > 0)
    errors.push(`${unassignedReports.length} item${unassignedReports.length !== 1 ? "s" : ""} had no one on the position`);
  if (unfinishedReports.length > 0)
    errors.push(`${unfinishedReports.length} item${unfinishedReports.length !== 1 ? "s" : ""} left unfinished`);
  if (findingsHigh && findingsHigh?.length > 0)
    errors.push(`${findingsHigh.length} finding${findingsHigh.length !== 1 ? "s" : ""} with high priority`)
  
  if (errors.length > 0) return errors.join(", ");
  else return "";
}

export default function ActivityCalendar({
  month,
  onMonthChange,
  selectedDate,
  onSelectDate,
  today,
  days,
  onOpenBriefHistory,
  labels: labelsProp,
  locale = "en-US",
  briefs,
  leads,
  fs,
  fs_high
}: Props) {
  const shiftsStarted = briefs.reduce((acc: number, b: SavedBrief) => acc + b.duties.length, 0);
  const shiftsFinished = briefs.reduce(
      (acc: number, b: SavedBrief) =>
          acc + (
              b.reports.length > 0 &&
              b.reports.every((report: Report) => report.checked)
                  ? b.duties.length
                  : 0
          ),
      0
  );
  const shiftsNotFinishedObject = briefs.filter(
      (b: SavedBrief) =>
          b.reports.length > 0 &&
          b.duties.length > 0 &&
          b.reports.some((report: Report) => !report.checked)
  );
  const reports = briefs.flatMap((b: SavedBrief) => b.reports);
  const reportsFinished = briefs.flatMap((b: SavedBrief) => b.reports.filter((r: Report) => r.checked));
  const reportsUnassigned = briefs.flatMap((b: SavedBrief) => b.reports.filter((r: Report) => !r.holder_id));

  const labels = { ...DEFAULT_LABELS, ...labelsProp };

  const cells = useMemo(
    () =>
      eachDayOfInterval({
        start: startOfWeek(startOfMonth(month), { weekStartsOn: 0 }),
        end: endOfWeek(endOfMonth(month), { weekStartsOn: 0 }),
      }),
    [month]
  );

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

  const weekdays = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(locale, { weekday: "short" });
    return cells.slice(0, 7).map((d) => fmt.format(d));
  }, [cells, locale]);

  const monthTitle = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(month);
  const monthName = new Intl.DateTimeFormat(locale, { month: "long" }).format(month);

  const { total, review } = useMemo(() => {
    let total = 0;
    let review = 0;
    for (const d of cells) {
      if (!isSameMonth(d, month) || d > today) continue;
      const info = days[key(d)];
      if (info && !info.working) continue;
      total++;
      if (info?.statuses.some((s) => s !== "ok")) review++;
    }
    return { total, review };
  }, [cells, days, month, today]);
  const sortedBriefs = [...briefs].sort((a: SavedBrief, b: SavedBrief) => a.department_name.localeCompare(b.department_name));
  const briefsWithErrors = sortedBriefs.filter((b: SavedBrief) => findErrors(b));
  const briefsCompleted = sortedBriefs.filter((b: SavedBrief) => !briefsWithErrors.includes(b));
  return (
    <div className="ac-container">
      <section className="ac" aria-label={labels.title}>
      <header className="ac-head">
        <div>
          <div>
            <h3 className="ac-title">{labels.title}</h3>
            <p className="ac-subtitle">{labels.subtitle}</p>
          </div>
          <div onClick={onOpenBriefHistory} className="ac-btn">Brief History</div>
        </div>
      </header>

      <div className="ac-nav">
        <div className="ac-nav-left">
          <button type="button" className="ac-btn ac-btn-icon" aria-label="Previous month" onClick={() => onMonthChange(subMonths(month, 1))}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg>
          </button>
          <button type="button" className="ac-btn ac-btn-icon" aria-label="Next month" onClick={() => onMonthChange(addMonths(month, 1))}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6" /></svg>
          </button>
          <span className="ac-month">{monthTitle}</span>
        </div>
        <button
          type="button"
          className="ac-btn ac-btn-outline"
          onClick={() => {
            onMonthChange(today);
            onSelectDate(today);
          }}
        >
          {labels.today}
        </button>
      </div>

      <div className="ac-grid" role="grid">
        {weekdays.map((w) => (
          <div key={w} className="ac-weekday" role="columnheader">
            {w}
          </div>
        ))}

        {cells.map((d) => {
          const inMonth = isSameMonth(d, month);
          const info = days[key(d)];
          const working = info ? info.working : true;
          const isToday = isSameDay(d, today);
          const isSelected = !!selectedDate && isSameDay(d, selectedDate);
          const statuses = (info?.statuses ?? []).slice().sort((a, b) => STATUS_ORDER.indexOf(a) - STATUS_ORDER.indexOf(b));

          const cls = [
            "ac-day",
            !inMonth && "is-outside",
            inMonth && !working && "is-off",
            isToday && "is-today",
            isSelected && "is-selected",
          ]
            .filter(Boolean)
            .join(" ");

          return (
            <button
              key={key(d)}
              type="button"
              role="gridcell"
              className={cls}
              disabled={!inMonth}
              aria-selected={isSelected}
              aria-current={isToday ? "date" : undefined}
              onClick={() => onSelectDate(d)}
            >
              <span className="ac-num">{format(d, "d")}</span>
              {inMonth && (
                <span className="ac-dots">
                  {statuses.map((s) => (
                    <i key={s} className={`ac-dot ac-dot-${s}`} />
                  ))}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <p className="ac-summary">{labels.summary(monthName, review, total)}</p>

      <ul className="ac-legend">
        <li><i className="ac-dot ac-dot-ok" />{labels.legendOk}</li>
        <li><i className="ac-dot ac-dot-warn" />{labels.legendWarn}</li>
        <li><i className="ac-dot ac-dot-error" />{labels.legendError}</li>
        <li><i className="ac-swatch" />{labels.legendNonWorking}</li>
        <li><i className="ac-ring" />{labels.legendToday}</li>
      </ul>

      {labels.footnote && <p className="ac-footnote">{labels.footnote}</p>}
    </section>
    <div className="ac-data-container">
      <div className="ac-data">
        <div className="data-header">
          <div>
            <div>SELECTED DAY </div>
            <div>{format(selectedDate ?? new Date(), "EEEE, MMMM d, yyyy")}</div>
            <div>{briefs.length} departments · {leads.length} shifts</div>
          </div>
          <div className="button-d-bl-sm" onClick={onOpenBriefHistory}>Open in Brief History</div>
        </div>
        <div className="blocks">
          <div>
            <h1>Shifts closed</h1>
            <div className="red">{shiftsFinished} of {leads.length}</div>
            <div className="flex gap-1" style={{flexWrap: 'wrap'}}>
                <div>{shiftsNotFinishedObject.length} not closed</div>
                {shiftsNotFinishedObject.map((b: SavedBrief) => (<div key={b.id}>· {b.department_name}</div>))}
            </div>
          </div>
          <div>
            <h1>Work completed</h1>
            <div>{Math.round(reportsFinished.length / reports.length * 100) || 0}%</div>
            <div>{reportsFinished.length} / {reports.length} board items</div>
          </div>
          <div>
            <h1>Open Findings</h1>
            <div className="red">{fs.length}</div>
            <div>{fs_high.length} high priority</div>
          </div>
        </div>
        <div className="errors-cont">
          <div className="errors-header">
            <b>Departments that need a look</b>
            <div className="button-w" onClick={() => { window.location.href = '/brief-history' }}>All briefs of the day</div>
          </div>
          <div className="errors-list">
            {briefsWithErrors.map((b: SavedBrief) => {
              const href = `/daily-brief?date=${selectedDate && format(selectedDate, 'dd-MM-yyyy')}&department_id=${b.department_id}`;
              return (
                <div className="department-error red-background red" key={`brief_with_error_${b.id}`} onClick={() => {window.location.href = href}}>
                  <span>
                    <b>{b.department_name}</b>
                  </span> <div>{findErrors(b)}</div>
                </div>)
            })}
            <div className="department-compelete green green-background">
              {briefsCompleted.length} department{briefsCompleted.length !== 1 ? "s" : ""} fully completed · {briefsCompleted.map((b: SavedBrief) => b.department_name).join(", ")}
            </div>
          </div>
          {fs.length > 0 && <div className="errors-header">
            <b>Open findings from this day</b>
            <div className="button-w">View all</div>
          </div>}
          <div className="errors-findings">
            {briefs.map((b: SavedBrief) => {
              return b.findings?.map((finding: Finding) => {
                const user_name = leads.find((user: User) => user.id === finding.user_id)?.name || "";
                return (
                  <div className={`${finding.type === 'high' ? "high " : ""}error-finding flex`} key={`dashboard-finding-${finding.id}`}>
                    <div>
                      <div>{finding.description}</div>
                      <div>{b.department_name} · {user_name}</div>
                    </div>
                    <div className="flex">
                      <UserCircle user_name={user_name} size={24} round={true}></UserCircle>
                      <div>{capitalize(finding.type)}</div>
                    </div>
                  </div>
                )
              })
            })}
          </div>
          <p>Passes, tasks, coverage and queue details for this day are in Brief History.</p>
        </div>
      </div>
    </div>
  </div>
  );
}