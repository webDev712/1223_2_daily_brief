"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocale, useTranslations } from "next-intl";
import { useUser } from "@/app/src/components/UserProvider";
import { Badge, Button } from "@/app/src/ui";
import Below90DayReview from "./Below90DayReview";
import styles from "./below90.module.css";

type OperationSummary = {
  department: string | null;
  cases: number;
  excused: number;
  unexcused: number;
};

type EmployeeSummary = {
  external_id: number;
  employee_name: string;
  cases: number;
  excused: number;
  unexcused: number;
  operations: OperationSummary[];
};

export type BelowDay = {
  id: string;
  date: string;
  department: string | null;
  ppoh: number | null;
  target_ppoh: number;
  efficiency: number;
  notes: string | null;
  below_excused: boolean | null;
};

function ReportChartIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="M10.5 1.5H4.5C4.10218 1.5 3.72064 1.65804 3.43934 1.93934C3.15804 2.22064 3 2.60218 3 3V15C3 15.3978 3.15804 15.7794 3.43934 16.0607C3.72064 16.342 4.10218 16.5 4.5 16.5H13.5C13.8978 16.5 14.2794 16.342 14.5607 16.0607C14.842 15.7794 15 15.3978 15 15V6L10.5 1.5Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M10.5 1.5V6H15"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M6.75 12.75V10.5M9 12.75V8.25M11.25 12.75V9.75"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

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

export default function Below90Report({ onSaved }: { onSaved: () => void }) {
  const t = useTranslations("ProductionDashboard.below90");
  const locale = useLocale();
  const user = useUser();
  const dialog = useRef<HTMLDialogElement>(null);
  const detailsDialog = useRef<HTMLDialogElement>(null);
  const [opened, setOpened] = useState(false);
  const [year, setYear] = useState(() =>
    Number(new Intl.DateTimeFormat("en", { timeZone: user.timezone, year: "numeric" }).format(new Date()))
  );
  const [half, setHalf] = useState(() =>
    Number(new Intl.DateTimeFormat("en", { timeZone: user.timezone, month: "numeric" }).format(new Date())) <= 6
      ? 1
      : 2
  );
  const [years, setYears] = useState<number[]>([]);
  const [summary, setSummary] = useState<EmployeeSummary[]>([]);
  const [selected, setSelected] = useState<EmployeeSummary | null>(null);
  const [days, setDays] = useState<BelowDay[]>([]);
  const [reviewDay, setReviewDay] = useState<BelowDay | null>(null);
  const [hiddenOperations, setHiddenOperations] = useState<(string | null)[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingDays, setLoadingDays] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [reload, setReload] = useState(0);
  const detailsOpened = opened && selected !== null;
  const visibleDays = days.filter((day) => !hiddenOperations.includes(day.department));
  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" });

  useEffect(() => {
    if (!opened) return;
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, [opened]);

  useEffect(() => {
    if (!detailsOpened) return;
    const element = detailsDialog.current;
    element?.showModal();
    return () => element?.close();
  }, [detailsOpened]);

  useEffect(() => {
    if (!opened) return;
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      setError("");
      try {
        const response = await fetch(`/api/ppohMaster/below90?year=${year}&half=${half}`, {
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("loadError");
        const result = await response.json();
        if (!controller.signal.aborted) {
          setSummary(result.rows);
          setYears(result.years);
        }
      } catch {
        if (!controller.signal.aborted) {
          setSummary([]);
          setError("loadError");
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    load();
    return () => controller.abort();
  }, [opened, year, half, reload]);

  useEffect(() => {
    if (!opened || !selected) return;
    const controller = new AbortController();
    const params = new URLSearchParams({
      year: String(year),
      half: String(half),
      employee: String(selected.external_id),
    });
    async function load() {
      setLoadingDays(true);
      setDays([]);
      setError("");
      try {
        const response = await fetch(`/api/ppohMaster/below90?${params}`, {
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("loadError");
        const result = await response.json();
        if (!controller.signal.aborted) setDays(result.rows);
      } catch {
        if (!controller.signal.aborted) setError("loadError");
      } finally {
        if (!controller.signal.aborted) setLoadingDays(false);
      }
    }
    load();
    return () => controller.abort();
  }, [opened, year, half, selected]);

  if (
    user.id !== user.main_admin_id &&
    user.role.toLowerCase() !== "manager" &&
    !user.permissions.see_production_dashboard
  ) {
    return null;
  }

  return (
    <>
      <button
        type="button"
        className={styles.reportIconBtn}
        aria-label={t("title")}
        title={t("title")}
        onClick={() => {
          setSelected(null);
          setError("");
          setStatus("");
          setOpened(true);
        }}
      >
        <ReportChartIcon />
      </button>

      {opened &&
        createPortal(
          <dialog
            ref={dialog}
            className={styles.modalDialog}
            aria-labelledby="below90-title"
            onCancel={() => setOpened(false)}
            onClick={(event) => {
              if (event.target === event.currentTarget) setOpened(false);
            }}
          >
            <div className={styles.dialogHeader}>
              <div className={styles.dialogTitleBlock}>
                <h2 id="below90-title" className={styles.dialogTitle}>
                  {t("title")}
                </h2>
              </div>
              <button
                type="button"
                className={styles.closeBtn}
                aria-label={t("close")}
                onClick={() => setOpened(false)}
              >
                <CloseIcon />
              </button>
            </div>

            <div className={styles.dialogBody}>
              <div className={styles.controlsRow}>
                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel}>{t("year")}</label>
                  <select
                    className={styles.selectInput}
                    value={year}
                    onChange={(event) => {
                      setYear(Number(event.target.value));
                      setSummary([]);
                      setSelected(null);
                      setStatus("");
                    }}
                  >
                    {[...new Set([year, ...years])]
                      .sort((a, b) => b - a)
                      .map((value) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                  </select>
                </div>

                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel}>{t("period")}</label>
                  <select
                    className={styles.selectInput}
                    value={half}
                    onChange={(event) => {
                      setHalf(Number(event.target.value));
                      setSummary([]);
                      setSelected(null);
                      setStatus("");
                    }}
                  >
                    <option value={1}>{t("firstHalf")}</option>
                    <option value={2}>{t("secondHalf")}</option>
                  </select>
                </div>
              </div>

              <p className={styles.infoBanner}>{t("countingRule")}</p>

              {!selected && error && (
                <div role="alert" className={styles.errorBox}>
                  <span>{t(error)}</span>
                  {error === "loadError" && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setReload((value) => value + 1)}
                    >
                      {t("retry")}
                    </Button>
                  )}
                </div>
              )}

              {loading && !summary.length ? (
                <div className={styles.loadingBox} role="status">
                  <span className={styles.spinner} aria-hidden="true" />
                  <span>{t("loading")}</span>
                </div>
              ) : summary.length ? (
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>{t("employee")}</th>
                        <th>{t("cases")}</th>
                        <th>{t("excused")}</th>
                        <th>{t("unexcused")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.map((row) => (
                        <tr key={row.external_id}>
                          <td>
                            <button
                              type="button"
                              className={styles.nameBtn}
                              aria-expanded={selected?.external_id === row.external_id}
                              onClick={() => {
                                setSelected(
                                  selected?.external_id === row.external_id ? null : row
                                );
                                setHiddenOperations([]);
                                setStatus("");
                              }}
                            >
                              {row.employee_name}
                            </button>
                          </td>
                          <td>{row.cases}</td>
                          <td>
                            <Badge tone={row.excused > 0 ? "success" : "neutral"}>
                              {String(row.excused)}
                            </Badge>
                          </td>
                          <td>
                            <Badge tone={row.unexcused > 0 ? "danger" : "neutral"}>
                              {String(row.unexcused)}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                !error && <p className={styles.emptyText}>{t("empty")}</p>
              )}
            </div>
          </dialog>,
          document.body
        )}

      {opened &&
        selected &&
        createPortal(
          <dialog
            ref={detailsDialog}
            className={`${styles.modalDialog} ${styles.modalDialogWide}`}
            aria-labelledby="below90-details-title"
            onCancel={() => {
              setSelected(null);
              setError("");
              setStatus("");
            }}
            onClick={(event) => {
              if (event.target === event.currentTarget) {
                setSelected(null);
                setError("");
                setStatus("");
              }
            }}
          >
            <div className={styles.dialogHeader}>
              <div className={styles.dialogTitleBlock}>
                <h2 id="below90-details-title" className={styles.dialogTitle}>
                  {t("detailsFor", { name: selected.employee_name })}
                </h2>
                <p className={styles.dialogSubtitle}>
                  {year} · {t(half === 1 ? "firstHalf" : "secondHalf")}
                </p>
              </div>
              <button
                type="button"
                className={styles.closeBtn}
                aria-label={t("closeDetails")}
                onClick={() => {
                  setSelected(null);
                  setError("");
                  setStatus("");
                }}
              >
                <CloseIcon />
              </button>
            </div>

            <div className={styles.dialogBody}>
              {error && (
                <div role="alert" className={styles.errorBox}>
                  <span>{t(error)}</span>
                  {error === "loadError" && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setReload((value) => value + 1);
                        setSelected({ ...selected });
                      }}
                    >
                      {t("retry")}
                    </Button>
                  )}
                </div>
              )}

              {status && (
                <p role="status" className={styles.statusMessage}>
                  {t(status)}
                </p>
              )}

              <section className={styles.detailsGrid}>
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>{t("department")}</th>
                        <th>{t("cases")}</th>
                        <th>{t("excused")}</th>
                        <th>{t("unexcused")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary
                        .find((row) => row.external_id === selected.external_id)
                        ?.operations.map((operation) => (
                          <tr key={operation.department}>
                            <td>
                              <label className={styles.operationCheck}>
                                <input
                                  type="checkbox"
                                  checked={!hiddenOperations.includes(operation.department)}
                                  onChange={(event) =>
                                    setHiddenOperations((previous) =>
                                      event.target.checked
                                        ? previous.filter((dep) => dep !== operation.department)
                                        : [...previous, operation.department]
                                    )
                                  }
                                />
                                <span>{operation.department}</span>
                              </label>
                            </td>
                            <td>{operation.cases}</td>
                            <td>{operation.excused}</td>
                            <td>{operation.unexcused}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>

                {loadingDays ? (
                  <div className={styles.loadingBox} role="status">
                    <span className={styles.spinner} aria-hidden="true" />
                    <span>{t("loading")}</span>
                  </div>
                ) : visibleDays.length ? (
                  <div className={styles.tableWrap}>
                    <table className={styles.table}>
                      <thead>
                        <tr>
                          <th>{t("date")}</th>
                          <th>{t("department")}</th>
                          <th>PPOH</th>
                          <th>{t("target")}</th>
                          <th>{t("efficiency")}</th>
                          <th>{t("review")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleDays.map((day) => (
                          <tr key={day.id}>
                            <td>{dateFormat.format(new Date(`${day.date}T00:00:00Z`))}</td>
                            <td>{day.department}</td>
                            <td>{day.ppoh}</td>
                            <td>{day.target_ppoh}</td>
                            <td>
                              <Badge tone="danger">{`${day.efficiency}%`}</Badge>
                            </td>
                            <td>
                              <Button
                                variant="secondary"
                                size="sm"
                                aria-label={t("openReview", {
                                  date: day.date,
                                  operation: day.department || "",
                                })}
                                onClick={() => setReviewDay(day)}
                              >
                                {t("review")}
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  !error && (
                    <p className={styles.emptyText}>
                      {t(days.length ? "noOperations" : "empty")}
                    </p>
                  )
                )}
              </section>
            </div>
          </dialog>,
          document.body
        )}

      {opened && selected && reviewDay && (
        <Below90DayReview
          key={reviewDay.id}
          day={reviewDay}
          employeeName={selected.employee_name}
          onClose={() => setReviewDay(null)}
          onSaved={(updated) => {
            setDays((previous) =>
              previous.map((day) => (day.id === updated.id ? updated : day))
            );
            setReviewDay(null);
            setStatus("saved");
            setReload((value) => value + 1);
            onSaved();
          }}
        />
      )}
    </>
  );
}
