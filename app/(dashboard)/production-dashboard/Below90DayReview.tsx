"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { useLocale, useTranslations } from "next-intl";
import type { EmployeeDayPerformance } from "@/lib/smrtSync.mjs";
import getColorsFromName from "@/lib/color";
import { Badge, Button } from "@/app/src/ui";
import type { BelowDay } from "./Below90Report";
import styles from "./below90.module.css";

type DayActivity = EmployeeDayPerformance & {
  saved: {
    id: string;
    department: string;
    pieces: number | null;
    hours: number | null;
    ppoh: number | null;
    target_ppoh: number | null;
    efficiency: number | null;
  }[];
};

type ChartSeries = { name: string; values: number[] };

function CloseIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="M4.5 4.5L13.5 13.5M13.5 4.5L4.5 13.5"
        stroke="currentColor"
        strokeWidth="1.66667"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ActivityChart({
  hours,
  series,
  timeZone,
  title,
  unit,
  target,
}: {
  hours: number[];
  series: ChartSeries[];
  timeZone: string;
  title: string;
  unit: string;
  target?: { value: number; label: string };
}) {
  const locale = useLocale();
  const t = useTranslations("ProductionDashboard.below90");
  const plot = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(460);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    if (!plot.current) return;
    const observer = new ResizeObserver((entries) => {
      if (entries[0]?.contentRect.width > 0) {
        setWidth(entries[0].contentRect.width);
      }
    });
    observer.observe(plot.current);
    return () => observer.disconnect();
  }, []);

  const number = (value: number) =>
    new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value);
  const time = (timestamp: number) =>
    new Intl.DateTimeFormat(locale, {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(timestamp);

  const maximum = Math.max(
    4,
    Math.ceil(Math.max(target?.value || 0, ...series.flatMap((row) => row.values)) / 4) * 4
  );
  const x = (index: number) => 40 + (index / Math.max(1, hours.length - 1)) * (width - 60);
  const y = (value: number) => 176 - (value / maximum) * 148;

  const inspect = (event: PointerEvent<SVGSVGElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    setHover(
      Math.max(
        0,
        Math.min(
          hours.length - 1,
          Math.round(((event.clientX - bounds.left - 40) / Math.max(1, bounds.width - 60)) * (hours.length - 1))
        )
      )
    );
  };

  return (
    <section className={styles.chartCard}>
      <div className={styles.chartHeader}>
        <h3 className={styles.chartTitle}>{title}</h3>
        <div className={styles.chartLegend}>
          {series.map((row) => {
            const color = getColorsFromName(row.name).dark;
            return (
              <span key={row.name} className={styles.legendChip} style={{ color }}>
                <span className={styles.legendDot} style={{ backgroundColor: color }} />
                {row.name}
              </span>
            );
          })}
        </div>
      </div>

      {target && (
        <p className={styles.chartTargetNote}>
          {target.label}: {number(target.value)}
        </p>
      )}

      <div className={styles.plotWrap} ref={plot}>
        <svg
          viewBox={`0 0 ${width} 210`}
          role="img"
          aria-label={`${title} · ${unit}`}
          tabIndex={0}
          onPointerMove={inspect}
          onPointerDown={inspect}
          onPointerLeave={() => setHover(null)}
          onFocus={() => setHover(0)}
          onBlur={() => setHover(null)}
          onKeyDown={(event) => {
            if (["ArrowLeft", "ArrowRight"].includes(event.key)) {
              event.preventDefault();
              setHover((value) =>
                Math.max(0, Math.min(hours.length - 1, (value ?? 0) + (event.key === "ArrowRight" ? 1 : -1)))
              );
            }
          }}
        >
          {[0, 1, 2, 3, 4].map((tick) => (
            <g key={tick}>
              <line
                x1="40"
                x2={width - 20}
                y1={y((maximum * tick) / 4)}
                y2={y((maximum * tick) / 4)}
                className={styles.gridLine}
              />
              <text x="32" y={y((maximum * tick) / 4) + 4} textAnchor="end" className={styles.axisText}>
                {number((maximum * tick) / 4)}
              </text>
            </g>
          ))}

          {target && (
            <line
              x1="40"
              x2={width - 20}
              y1={y(target.value)}
              y2={y(target.value)}
              stroke="#F79009"
              strokeWidth="1.5"
              strokeDasharray="5 5"
            />
          )}

          {series.map((row) => {
            const color = getColorsFromName(row.name).dark;
            return (
              <g key={row.name}>
                <path
                  d={row.values
                    .map((value, index) => `${index ? "L" : "M"}${x(index)},${y(value)}`)
                    .join(" ")}
                  fill="none"
                  stroke={color}
                  strokeWidth="2"
                />
                {row.values.map((value, index) => (
                  <circle key={hours[index]} cx={x(index)} cy={y(value)} r="3.2" fill={color}>
                    <title>{`${time(hours[index])} · ${row.name}: ${number(value)} ${unit}`}</title>
                  </circle>
                ))}
              </g>
            );
          })}

          {[...new Set([0, Math.floor((hours.length - 1) / 2), hours.length - 1])].map((index) => (
            <text
              key={index}
              x={x(index)}
              y="200"
              textAnchor={index === 0 ? "start" : index === hours.length - 1 ? "end" : "middle"}
              className={styles.axisText}
            >
              {time(hours[index])}
            </text>
          ))}

          {hover !== null && (
            <line x1={x(hover)} x2={x(hover)} y1="22" y2="176" className={styles.cursorLine} />
          )}
        </svg>
      </div>

      <p className={styles.chartReadout}>
        {hover === null
          ? t("inspectHour")
          : `${time(hours[hover])} · ${series
              .map((row) => `${row.name}: ${number(row.values[hover])} ${unit}`)
              .join(" · ")}`}
      </p>
    </section>
  );
}

export default function Below90DayReview({
  day,
  employeeName,
  onClose,
  onSaved,
}: {
  day: BelowDay;
  employeeName: string;
  onClose: () => void;
  onSaved: (day: BelowDay) => void;
}) {
  const t = useTranslations("ProductionDashboard.below90");
  const locale = useLocale();
  const dialog = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<DayActivity | null>(null);
  const [activityError, setActivityError] = useState("");
  const [retry, setRetry] = useState(0);
  const [notes, setNotes] = useState(day.notes || "");
  const [excused, setExcused] = useState(day.below_excused);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort();
      setActivityError("activityError");
    }, 65000);
    fetch(`/api/ppohMaster/employee?id=${encodeURIComponent(day.id)}&view=day`, {
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(response.status === 503 ? "integrationError" : "activityError");
        }
        return response.json();
      })
      .then((result) => {
        if (!controller.signal.aborted) setData(result);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setActivityError(error.message);
      })
      .finally(() => clearTimeout(timeout));
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [day.id, retry]);

  const number = (value: number | null) =>
    value === null ? "—" : new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value);
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(
    new Date(`${day.date}T00:00:00Z`)
  );

  const operations =
    data?.operations.filter((operation) => operation.pieces > 0 || operation.timeline.length > 0) || [];
  const eventTypes = new Map<string, { count: number; first: number; last: number }>();
  const eventsByHour = new Map<number, Map<string, number>>();
  for (const event of data?.events || []) {
    const previous = eventTypes.get(event.operation);
    eventTypes.set(event.operation, {
      count: (previous?.count || 0) + 1,
      first: previous ? Math.min(previous.first, event.timestamp) : event.timestamp,
      last: previous ? Math.max(previous.last, event.timestamp) : event.timestamp,
    });
    const hour = Math.floor(event.timestamp / 3600000) * 3600000;
    if (!eventsByHour.has(hour)) eventsByHour.set(hour, new Map());
    const values = eventsByHour.get(hour)!;
    values.set(event.operation, (values.get(event.operation) || 0) + 1);
  }

  const hourly = new Map<number, Map<string, { pieces: number; minutes: number }>>();
  for (const operation of operations) {
    for (const point of operation.timeline) {
      const hour = Math.floor(point.timestamp / 3600000) * 3600000;
      if (!hourly.has(hour)) hourly.set(hour, new Map());
      const values = hourly.get(hour)!;
      const previous = values.get(operation.department);
      values.set(operation.department, {
        pieces: (previous?.pieces || 0) + point.pieces,
        minutes: (previous?.minutes || 0) + 15,
      });
    }
  }

  const timestamps = [...new Set([...hourly.keys(), ...eventsByHour.keys()])].sort((a, b) => a - b);
  const hours: number[] = [];
  if (timestamps.length) {
    for (let hour = timestamps[0]; hour <= timestamps[timestamps.length - 1]; hour += 3600000) {
      hours.push(hour);
    }
  }
  const eventSeries = [...eventTypes.keys()].sort().map((name) => ({
    name,
    values: hours.map((hour) => eventsByHour.get(hour)?.get(name) || 0),
  }));
  const rateSeries = operations.map((operation) => ({
    name: operation.department,
    values: hours.map((hour) => {
      const value = hourly.get(hour)?.get(operation.department);
      return value ? value.pieces / (value.minutes / 60) : 0;
    }),
  }));
  const reviewedOperation = ["Finishing", "Steam Tunnel / PFF Sankosha"].includes(day.department || "")
    ? "Press"
    : day.department;
  const time = (timestamp: number) =>
    new Intl.DateTimeFormat(locale, {
      timeZone: data?.timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(timestamp);

  return createPortal(
    <dialog
      ref={dialog}
      className={`${styles.modalDialog} ${styles.modalDialogWide}`}
      aria-labelledby="below90-review-title"
      onCancel={(event) => {
        if (saving) event.preventDefault();
        else onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
    >
      <header className={styles.dialogHeader}>
        <div className={styles.dialogTitleBlock}>
          <h2 id="below90-review-title" className={styles.dialogTitle}>
            {t("reviewDayTitle", { name: employeeName })}
          </h2>
          <p className={styles.dialogSubtitle}>
            {date} · {day.department}
          </p>
        </div>
        <button
          type="button"
          className={styles.closeBtn}
          aria-label={t("closeReview")}
          disabled={saving}
          onClick={onClose}
        >
          <CloseIcon />
        </button>
      </header>

      <div className={styles.dialogBody}>
        <div className={styles.caseSummaryBar}>
          <span className={styles.caseSummaryItem}>
            {t("savedCase")}: PPOH <strong className={styles.caseSummaryStrong}>{number(day.ppoh)}</strong>
          </span>
          <span className={styles.caseSummaryItem}>
            {t("target")} <strong className={styles.caseSummaryStrong}>{number(day.target_ppoh)}</strong>
          </span>
          <Badge tone="danger">{`${t("efficiency")} ${number(day.efficiency)}%`}</Badge>
        </div>

        {activityError ? (
          <div role="alert" className={styles.errorBox}>
            <span>{t(activityError === "integrationError" ? "integrationError" : "activityError")}</span>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setActivityError("");
                setData(null);
                setRetry((value) => value + 1);
              }}
            >
              {t("retry")}
            </Button>
          </div>
        ) : !data ? (
          <div className={styles.loadingBox} role="status">
            <span className={styles.spinner} aria-hidden="true" />
            <span>{t("loadingActivity")}</span>
          </div>
        ) : (
          <>
            <section className={styles.sectionBlock}>
              <h3 className={styles.sectionTitle}>{t("smrtOperations")}</h3>
              <p className={styles.helperHint}>{t("compareHint")}</p>
              {!eventTypes.size ? (
                <p className={styles.emptyText}>{t("noActivity")}</p>
              ) : (
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>{t("operationEvent")}</th>
                        <th>{t("events")}</th>
                        <th>{t("firstEvent")}</th>
                        <th>{t("lastEvent")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...eventTypes]
                        .sort(([a], [b]) => a.localeCompare(b))
                        .map(([operation, value]) => (
                          <tr key={operation}>
                            <td>{operation}</td>
                            <td>{value.count}</td>
                            <td>{time(value.first)}</td>
                            <td>{time(value.last)}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {hours.length > 0 && (
              <>
                <div className={styles.chartsGrid}>
                  {eventSeries.length > 0 && (
                    <ActivityChart
                      hours={hours}
                      series={eventSeries}
                      timeZone={data.timeZone}
                      title={t("eventsByHour")}
                      unit={t("eventsUnit")}
                    />
                  )}
                  {rateSeries.length > 0 && (
                    <ActivityChart
                      hours={hours}
                      series={rateSeries}
                      timeZone={data.timeZone}
                      title={t("ppohByHour")}
                      unit="PPOH"
                      target={
                        day.target_ppoh > 0 &&
                        operations.some((operation) => operation.department === reviewedOperation)
                          ? {
                              value: day.target_ppoh,
                              label: t("caseTarget", { operation: day.department || "" }),
                            }
                          : undefined
                      }
                    />
                  )}
                </div>

                <details className={styles.disclosure}>
                  <summary>{t("hourlyEvents")}</summary>
                  <div className={styles.disclosureInner}>
                    <div className={styles.tableWrap}>
                      <table className={styles.table}>
                        <thead>
                          <tr>
                            <th>{t("hour")}</th>
                            <th>{t("operationEvent")}</th>
                            <th>{t("events")}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {hours.map((hour) =>
                            eventsByHour.get(hour)?.size ? (
                              [...eventsByHour.get(hour)!].map(([operation, count]) => (
                                <tr key={`${hour}-${operation}`}>
                                  <td>{time(hour)}</td>
                                  <td>{operation}</td>
                                  <td>{count}</td>
                                </tr>
                              ))
                            ) : (
                              <tr key={hour}>
                                <td>{time(hour)}</td>
                                <td colSpan={2}>{t("noEvents")}</td>
                              </tr>
                            )
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </details>

                <details className={styles.disclosure}>
                  <summary>{t("hourlyFigures")}</summary>
                  <div className={styles.disclosureInner}>
                    <div className={styles.tableWrap}>
                      <table className={styles.table}>
                        <thead>
                          <tr>
                            <th>{t("hour")}</th>
                            <th>{t("department")}</th>
                            <th>{t("pieces")}</th>
                            <th>{t("activeMinutes")}</th>
                            <th>PPOH</th>
                          </tr>
                        </thead>
                        <tbody>
                          {hours.map((hour) =>
                            hourly.get(hour)?.size ? (
                              [...hourly.get(hour)!].map(([department, value]) => (
                                <tr key={`${hour}-${department}`}>
                                  <td>{time(hour)}</td>
                                  <td>{department}</td>
                                  <td>{number(value.pieces)}</td>
                                  <td>{value.minutes}</td>
                                  <td>{number(value.pieces / (value.minutes / 60))}</td>
                                </tr>
                              ))
                            ) : (
                              <tr key={hour}>
                                <td>{time(hour)}</td>
                                <td colSpan={4}>{t("noHourActivity")}</td>
                              </tr>
                            )
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </details>
              </>
            )}

            <details className={styles.disclosure}>
              <summary>{t("productionFigures")}</summary>
              <div className={styles.disclosureInner}>
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>{t("department")}</th>
                        <th>{t("pieces")}</th>
                        <th>{t("activeHours")}</th>
                        <th>PPOH</th>
                      </tr>
                    </thead>
                    <tbody>
                      {operations.map((operation) => (
                        <tr key={operation.department}>
                          <td>{operation.department}</td>
                          <td>{number(operation.pieces)}</td>
                          <td>{number(operation.hours)}</td>
                          <td>{number(operation.ppoh)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </details>

            <p className={styles.helperHint}>{t("eventCountHint")}</p>

            <details className={styles.disclosure}>
              <summary>{t("savedFigures")}</summary>
              <div className={styles.disclosureInner}>
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>{t("department")}</th>
                        <th>{t("pieces")}</th>
                        <th>{t("activeHours")}</th>
                        <th>PPOH</th>
                        <th>{t("target")}</th>
                        <th>{t("efficiency")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.saved.map((row) => (
                        <tr key={row.id}>
                          <td>{row.department}</td>
                          <td>{number(row.pieces)}</td>
                          <td>{number(row.hours)}</td>
                          <td>{number(row.ppoh)}</td>
                          <td>{number(row.target_ppoh)}</td>
                          <td>{number(row.efficiency)}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </details>

            {data.saved.some((row) =>
              ["Finishing", "Steam Tunnel / PFF Sankosha"].includes(row.department)
            ) && <p className={styles.helperHint}>{t("operationMapping")}</p>}
            <p className={styles.helperHint}>
              {data.timeZone} · {t("activityHoursHint")}
            </p>
          </>
        )}

        <form
          className={styles.reviewForm}
          onSubmit={async (event) => {
            event.preventDefault();
            setSaving(true);
            setSaveError(false);
            try {
              const response = await fetch("/api/ppohMaster/below90", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ id: day.id, below_excused: excused, notes }),
              });
              if (!response.ok) throw new Error("saveError");
              onSaved({ ...day, below_excused: excused, notes });
            } catch {
              setSaveError(true);
            } finally {
              setSaving(false);
            }
          }}
        >
          <div className={styles.fieldGroup}>
            <label className={styles.fieldLabel}>
              {t("reviewFor", { date: day.date, operation: day.department || "" })}
            </label>
            <select
              className={styles.selectInput}
              disabled={saving}
              value={excused === null ? "" : String(excused)}
              onChange={(event) =>
                setExcused(event.target.value === "" ? null : event.target.value === "true")
              }
            >
              <option value="">{t("unreviewed")}</option>
              <option value="true">{t("excused")}</option>
              <option value="false">{t("unexcused")}</option>
            </select>
          </div>

          <div className={styles.fieldGroup}>
            <label className={styles.fieldLabel}>{t("notes")}</label>
            <textarea
              className={styles.textArea}
              rows={3}
              disabled={saving}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
          </div>

          {saveError && (
            <div className={styles.errorBox} role="alert">
              <span>{t("saveError")}</span>
            </div>
          )}

          <div className={styles.reviewActions}>
            <Button variant="secondary" size="md" disabled={saving} onClick={onClose}>
              {t("cancel")}
            </Button>
            <Button type="submit" variant="primary" size="md" disabled={saving}>
              {t(saving ? "saving" : "save")}
            </Button>
          </div>
        </form>
      </div>
    </dialog>,
    document.body
  );
}
