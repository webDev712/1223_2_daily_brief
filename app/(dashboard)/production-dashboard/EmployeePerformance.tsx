"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocale, useTranslations } from "next-intl";
import { parse } from "date-fns";
import type { EmployeePerformance as Performance } from "@/lib/smrtSync.mjs";
import type { ProductionRow } from "@/lib/types";
import UserCircle from "@/app/src/components/UserCircle";
import { Badge, Button, SegmentedTabs } from "@/app/src/ui";
import styles from "./employeePerformance.module.css";

interface PerformanceData {
  employee_name: string;
  department: string;
  target_ppoh: number;
  manual_target_ppoh: number | null;
  smrt_target_ppoh: number;
  can_edit_target: boolean;
  notes: string;
  performance: Performance;
  history: { date: string; ppoh: number }[];
}

function CloseIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="M4.5 4.5L13.5 13.5M13.5 4.5L4.5 13.5"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </svg>
  );
}

function EditIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="M12.75 2.25a2.121 2.121 0 0 1 3 3L6.375 14.625l-4.125 1.125 1.125-4.125L12.75 2.25Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function EmployeePerformance({
  row,
  onClose,
  onSaved,
}: {
  row: ProductionRow;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations("ProductionDashboard.performance");
  const locale = useLocale();
  const dialog = useRef<HTMLDialogElement>(null);
  const plot = useRef<HTMLDivElement>(null);
  const [data, setData] = useState<PerformanceData | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [cumulative, setCumulative] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const [width, setWidth] = useState(640);
  const [manualTarget, setManualTarget] = useState("");
  const [recalculateHistory, setRecalculateHistory] = useState(false);
  const [savingTarget, setSavingTarget] = useState(false);
  const [targetStatus, setTargetStatus] = useState("");

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort();
      setError("loadError");
    }, 65000);
    fetch(`/api/ppohMaster/employee?id=${encodeURIComponent(row.id)}`, {
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(
            response.status === 503
              ? "integrationError"
              : response.status === 422
              ? "unsupported"
              : "loadError"
          );
        }
        return response.json();
      })
      .then((result) => {
        if (!controller.signal.aborted) {
          setData(result);
          setManualTarget(
            result.manual_target_ppoh ? String(result.manual_target_ppoh) : ""
          );
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      })
      .finally(() => clearTimeout(timeout));
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [row.id, retry]);

  useEffect(() => {
    if (!plot.current) return;
    const observer = new ResizeObserver((entries) => {
      if (entries[0]?.contentRect.width > 0) {
        setWidth(entries[0].contentRect.width);
      }
    });
    observer.observe(plot.current);
    return () => observer.disconnect();
  }, [data]);

  const number = (value: number, digits = 2) =>
    new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value);
  const performance = data?.performance;
  const target =
    data?.manual_target_ppoh || data?.smrt_target_ppoh || data?.target_ppoh || 0;
  const timeline = performance?.timeline || [];
  const time = (timestamp: number) =>
    new Intl.DateTimeFormat(locale, {
      timeZone: performance?.timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(timestamp);
  const interval = cumulative ? 900000 : 3600000;
  const first = Math.floor(timeline[0]?.timestamp / interval) * interval;
  const last = Math.floor(timeline[timeline.length - 1]?.timestamp / interval) * interval;
  const points: { timestamp: number; pieces: number; target: number }[] = [];
  let total = 0;
  let targetTotal = 0;
  if (timeline.length) {
    const values = new Map<number, { pieces: number; intervals: number }>();
    for (const point of timeline) {
      const timestamp = Math.floor(point.timestamp / interval) * interval;
      const value = values.get(timestamp);
      values.set(timestamp, {
        pieces: (value?.pieces || 0) + point.pieces,
        intervals: (value?.intervals || 0) + 1,
      });
    }
    for (
      let timestamp = first - interval;
      timestamp <= last + interval;
      timestamp += interval
    ) {
      const value = values.get(timestamp);
      const pieces = value?.pieces || 0;
      total += pieces;
      targetTotal += (target * (value?.intervals || 0)) / 4;
      points.push({
        timestamp,
        pieces: cumulative
          ? total
          : value
          ? pieces / (value.intervals / 4)
          : 0,
        target: cumulative ? targetTotal : target,
      });
    }
  }
  const peak = (cumulative ? timeline : points).reduce<{
    timestamp: number;
    pieces: number;
  } | null>(
    (best, point) => (!best || point.pieces > best.pieces ? point : best),
    null
  );
  const max = Math.max(
    4,
    Math.ceil(
      Math.max(
        ...points.map((point) => Math.max(point.pieces, point.target)),
        0
      ) / 4
    ) * 4
  );
  const x = (i: number) => 40 + (i / Math.max(1, points.length - 1)) * (width - 60);
  const y = (value: number) => 196 - (value / max) * 172;
  const path = points
    .map((point, i) => `${i ? "L" : "M"}${x(i)},${y(point.pieces)}`)
    .join(" ");
  const targetPath = points
    .map((point, i) => `${i ? "L" : "M"}${x(i)},${y(point.target)}`)
    .join(" ");
  const ticks = Math.min(5, points.length);
  const selected = hover === null ? null : points[hover];
  const history =
    data?.history.map((day) => ({
      ...day,
      ppoh: day.date === performance?.date ? performance.ppoh : day.ppoh,
    })) || [];
  const previous = history.filter((day) => day.date !== performance?.date).at(-1);
  const change =
    performance && previous && previous.ppoh > 0
      ? (performance.ppoh / previous.ppoh - 1) * 100
      : null;
  const efficiency =
    performance && target > 0 ? (performance.ppoh / target) * 100 : null;
  const historyMax = Math.max(1, ...history.map((day) => day.ppoh));
  const displayDate = performance
    ? parse(performance.date, "yyyy-MM-dd", new Date())
    : parse(String(row.date), "MM-dd-yyyy", new Date());

  return createPortal(
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby="employee-performance-title"
      onCancel={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={styles.content}>
        <header className={styles.header}>
          <div className={styles.identity}>
            <UserCircle user_name={row.employee_name} size={48} round />
            <div className={styles.identityText}>
              <p className={styles.eyebrow}>
                <span>{t("title")}</span>
                <Badge tone="brand">SMRT</Badge>
              </p>
              <h2 id="employee-performance-title" className={`${styles.title} rr-mask`}>
                {data?.employee_name || row.employee_name}
              </h2>
              <p className={styles.subtitle}>
                {data?.department || row.department}
                <span className={styles.subtitleDot}>·</span>
                {new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(
                  displayDate
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            className={styles.closeBtn}
            aria-label={t("close")}
            onClick={onClose}
          >
            <CloseIcon />
          </button>
        </header>

        {error ? (
          <div className={styles.stateBox} role="alert">
            <p>
              {t(
                ["integrationError", "unsupported"].includes(error)
                  ? error
                  : "loadError"
              )}
            </p>
            <Button
              variant="secondary"
              size="md"
              onClick={() => {
                setError("");
                setData(null);
                setRetry((value) => value + 1);
              }}
            >
              {t("retry")}
            </Button>
          </div>
        ) : !data || !performance ? (
          <div className={styles.stateBox} role="status">
            <span className={styles.spinner} />
            <span>{t("loading")}</span>
          </div>
        ) : (
          <>
            <div className={styles.statsGrid}>
              <section className={styles.statCard}>
                <p className={styles.statLabel}>{t("pieces")}</p>
                <strong className={styles.statValue}>
                  {number(performance.pieces, 0)}
                </strong>
                <span className={styles.statMeta}>{data?.department}</span>
              </section>

              <section className={styles.statCard}>
                <p className={styles.statLabel}>{t("hours")}</p>
                <strong className={styles.statValue}>
                  {number(performance.hours)}
                  <small className={styles.statUnit}> {t("hoursUnit")}</small>
                </strong>
                <span className={styles.statMeta}>{t("activeIntervals")}</span>
              </section>

              <section className={`${styles.statCard} ${styles.statCardPrimary}`}>
                <p className={styles.statLabel}>{t("ppoh")}</p>
                <strong className={styles.statValue}>
                  {number(performance.ppoh)}
                </strong>
                <span
                  className={`${styles.statMeta} ${
                    change === null
                      ? ""
                      : change >= 0
                      ? styles.positive
                      : styles.negative
                  }`}
                >
                  {change === null
                    ? t("piecesPerHour")
                    : `${change >= 0 ? "+" : ""}${number(change, 1)}% ${t(
                        "previousDay"
                      )}`}
                </span>
              </section>

              <section className={styles.statCard}>
                <p className={styles.statLabel}>{t("targetLabel")}</p>
                <strong className={styles.statValue}>
                  {target > 0 ? number(target) : "—"}
                </strong>
                <span className={styles.statMeta}>
                  {t("smrtTarget")}:{" "}
                  {data.smrt_target_ppoh > 0
                    ? number(data.smrt_target_ppoh)
                    : t("targetNotSet")}
                </span>
                {data.can_edit_target && (
                  <details
                    className={styles.targetEditor}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        event.preventDefault();
                        event.stopPropagation();
                        event.currentTarget.open = false;
                      }
                    }}
                  >
                    <summary
                      className={styles.targetEditorSummary}
                      aria-label={t("editTarget")}
                      title={t("editTarget")}
                    >
                      <EditIcon />
                    </summary>
                    <section className={styles.targetSettings}>
                      <div className={styles.targetSettingsHead}>
                        <h3 className={styles.sectionTitle}>
                          {t("targetSettings")}
                        </h3>
                        <button
                          type="button"
                          className={styles.closeBtn}
                          aria-label={t("closeTargetSettings")}
                          onClick={(event) => {
                            const det = event.currentTarget.closest(
                              "details"
                            ) as HTMLDetailsElement | null;
                            if (det) det.open = false;
                          }}
                        >
                          <CloseIcon />
                        </button>
                      </div>
                      <p className={styles.targetSettingsText}>
                        {t("smrtTarget")}:{" "}
                        <strong>
                          {data.smrt_target_ppoh > 0
                            ? number(data.smrt_target_ppoh)
                            : t("targetNotSet")}
                        </strong>
                      </p>
                      <form
                        className={styles.targetForm}
                        onSubmit={async (event) => {
                          event.preventDefault();
                          const editor = event.currentTarget.closest(
                            "details"
                          ) as HTMLDetailsElement;
                          if (savingTarget) return;
                          setSavingTarget(true);
                          setTargetStatus("");
                          try {
                            const response = await fetch(
                              "/api/ppohMaster/employee",
                              {
                                method: "PATCH",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({
                                  id: row.id,
                                  target_ppoh: Number(manualTarget),
                                  recalculate_history: recalculateHistory,
                                }),
                              }
                            );
                            if (!response.ok) throw new Error("targetSaveError");
                            const result = await response.json();
                            setData((prev) =>
                              prev ? { ...prev, ...result } : prev
                            );
                            setManualTarget(
                              result.manual_target_ppoh
                                ? String(result.manual_target_ppoh)
                                : ""
                            );
                            setRecalculateHistory(false);
                            setTargetStatus("targetSaved");
                            editor.open = false;
                            onSaved();
                          } catch {
                            setTargetStatus("targetSaveError");
                          } finally {
                            setSavingTarget(false);
                          }
                        }}
                      >
                        <label
                          className={styles.targetField}
                          htmlFor="employee-target-ppoh"
                        >
                          {t("manualTarget")}
                          <input
                            id="employee-target-ppoh"
                            className={styles.targetInput}
                            type="number"
                            min="0"
                            step="any"
                            value={manualTarget}
                            placeholder={
                              data.smrt_target_ppoh > 0
                                ? String(data.smrt_target_ppoh)
                                : "0"
                            }
                            disabled={savingTarget}
                            onChange={(event) => {
                              setManualTarget(event.target.value);
                              setTargetStatus("");
                            }}
                          />
                        </label>
                        <Button
                          type="submit"
                          variant="primary"
                          size="md"
                          disabled={savingTarget}
                        >
                          {t(savingTarget ? "targetSaving" : "saveTarget")}
                        </Button>
                        <p className={styles.targetHint}>
                          {t("manualTargetHint")}
                        </p>
                        <label className={styles.recalcLabel}>
                          <input
                            type="checkbox"
                            checked={recalculateHistory}
                            disabled={savingTarget}
                            onChange={(event) =>
                              setRecalculateHistory(event.target.checked)
                            }
                          />
                          <span>{t("recalculateHistory")}</span>
                        </label>
                        {targetStatus && (
                          <p
                            className={`${styles.statusMessage} ${
                              targetStatus === "targetSaveError"
                                ? styles.statusError
                                : ""
                            }`}
                            role={
                              targetStatus === "targetSaveError"
                                ? "alert"
                                : "status"
                            }
                          >
                            {t(targetStatus)}
                          </p>
                        )}
                      </form>
                    </section>
                  </details>
                )}
              </section>
            </div>

            {efficiency !== null && (
              <div className={styles.targetProgressBlock}>
                <div className={styles.targetProgressHead}>
                  <span>{t("target", { target: number(target) })}</span>
                  <strong className={efficiency >= 100 ? styles.positive : ""}>
                    {number(efficiency, 1)}%
                  </strong>
                </div>
                <div
                  className={styles.targetTrack}
                  role="progressbar"
                  aria-label={t("targetProgress")}
                  aria-valuenow={Math.min(100, efficiency)}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuetext={`${number(efficiency, 1)}%`}
                >
                  <span
                    className={styles.targetFill}
                    style={{ width: `${Math.min(100, efficiency)}%` }}
                  />
                </div>
              </div>
            )}

            <section className={styles.activitySection}>
              <div className={styles.sectionHeading}>
                <div>
                  <h3 className={styles.sectionTitle}>{t("activity")}</h3>
                  <p className={styles.sectionSubtitle}>
                    {performance.timeZone} ·{" "}
                    {t(cumulative ? "interval" : "hourly")}
                  </p>
                </div>
                <SegmentedTabs<"intervals" | "cumulative">
                  value={cumulative ? "cumulative" : "intervals"}
                  onChange={(mode) => {
                    setCumulative(mode === "cumulative");
                    setHover(null);
                  }}
                  options={[
                    { value: "intervals", label: t("intervals") },
                    { value: "cumulative", label: t("cumulative") },
                  ]}
                />
              </div>

              {!points.length ? (
                <div className={styles.stateBox}>{t("empty")}</div>
              ) : (
                <>
                  <div className={styles.chartReadout}>
                    {selected ? (
                      <span>
                        {time(selected.timestamp)} ·{" "}
                        <strong>
                          {number(selected.pieces, cumulative ? 0 : 2)}{" "}
                          {cumulative ? t("piecesUnit") : "PPOH"}
                        </strong>
                      </span>
                    ) : (
                      peak && (
                        <span>
                          {t(cumulative ? "peak" : "peakHour")}{" "}
                          <strong>
                            {number(peak.pieces, cumulative ? 0 : 2)}
                          </strong>{" "}
                          {cumulative ? t("piecesUnit") : "PPOH"} ·{" "}
                          {time(peak.timestamp)}
                        </span>
                      )
                    )}
                    <span className={styles.chartMetaRight}>
                      {cumulative ? t("cumulative") : t("intervals")}
                      {target > 0 && (
                        <span className={styles.chartTargetLegend}>
                          <span className={styles.chartTargetLine} />
                          {t("target", { target: number(target) })}
                        </span>
                      )}
                    </span>
                  </div>
                  <div ref={plot} className={styles.plot}>
                    <svg
                      viewBox={`0 0 ${width} 232`}
                      role="img"
                      tabIndex={0}
                      aria-label={t("chartDescription", {
                        pieces: number(performance.pieces, 0),
                        ppoh: number(performance.ppoh),
                      })}
                      onPointerMove={(event) => {
                        const bounds =
                          event.currentTarget.getBoundingClientRect();
                        setHover(
                          Math.max(
                            0,
                            Math.min(
                              points.length - 1,
                              Math.round(
                                ((((event.clientX - bounds.left) /
                                  bounds.width) *
                                  width -
                                  40) /
                                  Math.max(1, width - 60)) *
                                  (points.length - 1)
                              )
                            )
                          )
                        );
                      }}
                      onPointerLeave={() => setHover(null)}
                      onFocus={() => setHover(1)}
                      onBlur={() => setHover(null)}
                      onKeyDown={(event) => {
                        if (
                          event.key === "ArrowRight" ||
                          event.key === "ArrowLeft"
                        ) {
                          event.preventDefault();
                          setHover((value) =>
                            Math.max(
                              0,
                              Math.min(
                                points.length - 1,
                                (value || 0) +
                                  (event.key === "ArrowRight" ? 1 : -1)
                              )
                            )
                          );
                        }
                      }}
                    >
                      <defs>
                        <linearGradient
                          id="ep-area-fill"
                          x1="0"
                          y1="0"
                          x2="0"
                          y2="1"
                        >
                          <stop
                            offset="0%"
                            stopColor="#4361EE"
                            stopOpacity="0.24"
                          />
                          <stop
                            offset="100%"
                            stopColor="#4361EE"
                            stopOpacity="0.015"
                          />
                        </linearGradient>
                      </defs>
                      {[0, 1, 2, 3, 4].map((tick) => (
                        <g key={tick}>
                          <line
                            x1="40"
                            x2={width - 20}
                            y1={y((max * tick) / 4)}
                            y2={y((max * tick) / 4)}
                            className={styles.gridLine}
                          />
                          <text
                            x="30"
                            y={y((max * tick) / 4) + 4}
                            textAnchor="end"
                            className={styles.axisLabel}
                          >
                            {number((max * tick) / 4, 1)}
                          </text>
                        </g>
                      ))}
                      <path
                        d={`${path} L${x(points.length - 1)},196 L40,196 Z`}
                        fill="url(#ep-area-fill)"
                      />
                      <path
                        d={path}
                        fill="none"
                        stroke="#4361EE"
                        strokeWidth="2.75"
                        strokeLinejoin="round"
                        strokeLinecap="round"
                      />
                      {target > 0 && (
                        <path
                          d={targetPath}
                          fill="none"
                          stroke="#F79009"
                          strokeWidth="1.5"
                          strokeDasharray="5 5"
                        >
                          <title>{t("target", { target: number(target) })}</title>
                        </path>
                      )}
                      {Array.from({ length: ticks }, (_, tick) => {
                        const i = Math.round(
                          ((points.length - 1) * tick) / Math.max(1, ticks - 1)
                        );
                        return (
                          <text
                            key={tick}
                            x={x(i)}
                            y="220"
                            textAnchor={
                              tick === 0
                                ? "start"
                                : tick === ticks - 1
                                ? "end"
                                : "middle"
                            }
                            className={styles.axisLabel}
                          >
                            {time(points[i].timestamp)}
                          </text>
                        );
                      })}
                      {selected && hover !== null && (
                        <g>
                          <line
                            x1={x(hover)}
                            x2={x(hover)}
                            y1="20"
                            y2="196"
                            className={styles.cursorLine}
                          />
                          <circle
                            cx={x(hover)}
                            cy={y(selected.pieces)}
                            r="5"
                            fill="#4361EE"
                            stroke="#FFFFFF"
                            strokeWidth="2"
                          />
                        </g>
                      )}
                    </svg>
                  </div>
                </>
              )}
            </section>

            <section className={styles.historySection}>
              <div className={styles.sectionHeading}>
                <div>
                  <h3 className={styles.sectionTitle}>{t("trend")}</h3>
                  <p className={styles.sectionSubtitle}>{t("trendSource")}</p>
                </div>
                <span className={styles.unitLabel}>PPOH</span>
              </div>
              {history.length < 2 ? (
                <p className={styles.historyEmpty}>{t("noHistory")}</p>
              ) : (
                <div
                  className={styles.historyChart}
                  role="img"
                  aria-label={t("trend")}
                >
                  {history.map((day) => (
                    <div className={styles.historyDay} key={day.date}>
                      <span className={styles.historyValue}>
                        {number(day.ppoh, 1)}
                      </span>
                      <div className={styles.historyBarSpace}>
                        <div
                          className={`${styles.historyBar} ${
                            day.date === performance.date
                              ? styles.historyBarCurrent
                              : ""
                          }`}
                          style={{
                            height: `${(day.ppoh / historyMax) * 100}%`,
                          }}
                        />
                      </div>
                      <time className={styles.historyDate} dateTime={day.date}>
                        {new Intl.DateTimeFormat(locale, {
                          month: "short",
                          day: "numeric",
                        }).format(parse(day.date, "yyyy-MM-dd", new Date()))}
                      </time>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {data?.notes && (
              <section className={styles.notesBox}>
                <h3 className={styles.sectionTitle}>{t("notes")}</h3>
                <p className={styles.notesText}>{data.notes}</p>
              </section>
            )}

            <footer className={styles.footer}>
              <span>{t("source")}</span>
              <span>{t("hoursNote")}</span>
            </footer>
          </>
        )}
      </div>
    </dialog>,
    document.body
  );
}
