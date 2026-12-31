"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { Badge, Button, Card, Field, Modal, Select, StatusLabel } from "@/app/src/ui";
import { AlertTriangleIcon, CheckCircleIcon } from "@/app/src/ui/StatusIcons";
import UserCircle from "@/app/src/components/UserCircle";
import TimeOffCover from "@/app/src/components/TimeOffCover";
import { useDate } from "@/app/src/components/DateContext";
import { useTextTranslations } from "@/app/src/hooks/useTextTranslations";
import type { CompanyDayOff, Department, SavedBrief, Shift, TimeOffPeriod, User } from "@/lib/types";
import { buildAttentionAlerts } from "../dashboardAttention";
import type { AttentionAlert, AttentionSeverity, AttentionType } from "../dashboardAttention";
import styles from "./css/RequiresAttention.module.css";

interface Props {
  briefs: SavedBrief[];
  departments: Department[];
  periods: TimeOffPeriod[] | null;
  shifts: Shift[];
  daysOff: CompanyDayOff[];
  today: string;
  updatedAt: Date;
  user: User;
  onReload: () => void;
}

type AlertView = AttentionAlert & { title: string; context: string };
const SEVERITIES: AttentionSeverity[] = ["critical", "warning", "info"];
const TYPES: AttentionType[] = ["uncovered", "not_started", "not_closed", "unassigned", "overdue", "handoff", "finding", "ppoh_mention"];
const chevron = <svg width="14" height="14" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="m8 5 5 5-5 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;

function AlertIcon({ severity }: { severity: AttentionSeverity }) {
  if (severity === "warning") return <AlertTriangleIcon />;
  return severity === "critical"
    ? <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M7 2h6l5 5v6l-5 5H7l-5-5V7Z" stroke="currentColor" strokeWidth="1.5" /><path d="M10 6v5m0 3h.01" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
    : <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="8" stroke="currentColor" strokeWidth="1.5" /><path d="M10 9v5m0-8h.01" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>;
}

function AlertCard({ alert, departmentLabel, actionLabel, onOpen, onAction }: {
  alert: AlertView;
  departmentLabel: string;
  actionLabel: string;
  onOpen: () => void;
  onAction: () => void;
}) {
  const t = useTranslations("Dashboard.attention");
  return <article className={`${styles.alertCard} ${styles[alert.severity]}`}>
    <button type="button" className={styles.cardOpen} aria-label={t("open_issue", { title: alert.title, department: departmentLabel })} onClick={onOpen} />
    <div className={styles.iconTile}><AlertIcon severity={alert.severity} /></div>
    <div className={styles.body}>
      <div className={styles.titleRow}>
        <h3 className={styles.alertTitle} title={alert.title}>{alert.title}</h3>
        <StatusLabel tone={alert.severity === "critical" ? "danger" : alert.severity === "warning" ? "warning" : "brand"} className={styles.severity}>{t(alert.severity)}</StatusLabel>
      </div>
      <p className={styles.context} title={alert.context}>{alert.context}</p>
      <div className={styles.meta}>
        <UserCircle user_name={alert.owner?.name ?? alert.department.name} size={24} round />
        <span className={styles.owner}>{alert.owner ? `${alert.owner.name} · ${alert.owner.user_role}` : t("department_team")}</span>
        <Button size="sm" className={styles.action} onClick={onAction}>{actionLabel}</Button>
      </div>
    </div>
  </article>;
}

export default function RequiresAttention({ briefs, departments, periods, shifts, daysOff, today, updatedAt, user, onReload }: Props) {
  const t = useTranslations("Dashboard.attention");
  const formatter = useFormatter();
  const router = useRouter();
  const { now, timezone } = useDate();
  const [listOpen, setListOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [coverPeriodId, setCoverPeriodId] = useState<string | null>(null);
  const [severity, setSeverity] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [type, setType] = useState("");
  const [ppohAlerts, setPpohAlerts] = useState<Array<{
    id: string;
    title: string;
    body: string;
    url: string | null;
    created_at: string;
    meta?: {
      date?: string;
      employee_name?: string;
      department?: string;
      actor_name?: string;
    };
  }>>([]);
  const canManageCover = user.id === user.main_admin_id || user.role.toLowerCase() === "manager";

  useEffect(() => {
    let active = true;
    fetch("/api/notifications/alerts?event_key=mention_ppoh")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && Array.isArray(data?.alerts)) {
          setPpohAlerts(data.alerts);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [updatedAt]);

  const baseAlerts = useMemo(() => buildAttentionAlerts(briefs, departments, periods ?? [], shifts, daysOff, today, timezone, now),
    [briefs, departments, periods, shifts, daysOff, today, timezone, now]);
  const alerts = useMemo(() => {
    const mentionItems: AttentionAlert[] = ppohAlerts.map((entry) => {
      const deptName = entry.meta?.department || "Production";
      return {
        id: `ppoh_mention:${entry.id}`,
        type: "ppoh_mention",
        severity: "warning",
        department: { id: `ppoh:${deptName}`, name: deptName, is_main: false },
        briefId: 0,
        date: entry.meta?.date || today,
        reports: [],
        requestedAt: entry.created_at,
        ppohMention: {
          logId: entry.id,
          url: entry.url || "/production-dashboard",
          title: entry.title,
          body: entry.body,
          actorName: entry.meta?.actor_name,
          employeeName: entry.meta?.employee_name,
          departmentName: deptName,
        },
      };
    });
    return [...mentionItems, ...baseAlerts];
  }, [baseAlerts, ppohAlerts, today]);
  const translatableTexts = useMemo(() => {
    const items: string[] = [];
    for (const d of departments) {
      if (d.name) items.push(d.name);
    }
    for (const alert of alerts) {
      if (alert.department.name) items.push(alert.department.name);
      if (alert.finding?.description) items.push(alert.finding.description);
      for (const r of alert.reports) {
        if (r.name) items.push(r.name);
      }
    }
    return items;
  }, [departments, alerts]);
  const tr = useTextTranslations(translatableTexts);
  const items: AlertView[] = alerts.map(alert => ({
    ...alert,
    title: alert.ppohMention
      ? alert.ppohMention.title
      : alert.finding
        ? tr(alert.finding.description)
        : t(`title_${alert.type}`, { employee: alert.period?.employee_name ?? "" }),
    context: alert.ppohMention
      ? alert.ppohMention.body
      : t(alert.type === "not_closed" && !alert.reports.length ? "context_reports_complete" : `context_${alert.type}`, {
          department: tr(alert.department.name), count: alert.reports.length, from: alert.fromName ?? "", to: alert.toName ?? "",
        }),
  }));
  const selected = items.find(alert => alert.id === selectedId);
  const coverPeriod = periods?.find(period => period.id === coverPeriodId);
  const filtered = items.filter(alert => (!severity || alert.severity === severity)
    && (!departmentId || alert.department.id === departmentId) && (!type || alert.type === type));
  const alertDepartments = departments.filter(department => items.some(alert => alert.department.id === department.id));
  const checkedAt = formatter.dateTime(updatedAt, { timeZone: timezone, hour: "numeric", minute: "2-digit" });

  const actionLabel = (alert: AttentionAlert) => t(
    alert.type === "ppoh_mention"
      ? "open_production"
      : alert.type === "uncovered" && canManageCover
        ? "reassign"
        : "review"
  );
  const openAction = (alert: AttentionAlert) => {
    setSelectedId(null);
    setListOpen(false);
    if (alert.ppohMention) {
      const { logId, url } = alert.ppohMention;
      setPpohAlerts((prev) => prev.filter((item) => item.id !== logId));
      void fetch("/api/notifications/alerts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: logId }),
      }).catch(() => {});
      router.push(url);
      return;
    }
    if (alert.period && canManageCover) {
      setCoverPeriodId(alert.period.id);
      return;
    }
    const params = new URLSearchParams({ date: alert.date.split("-").reverse().join("-"), department_id: alert.department.id, brief_id: String(alert.briefId) });
    if (alert.finding?.id) params.set("finding_id", alert.finding.id);
    router.push(`/daily-brief?${params}`);
  };

  return <>
    <Card className={styles.attention}>
      <div className={styles.header}>
        <h2 className={styles.heading}>{t("title")}</h2>
        {items.length > 0 && <>
          <Badge tone="danger">{t("open_count", { count: items.length })}</Badge>
          <div className={styles.counts}>
            {SEVERITIES.map(level => <span key={level}><i className={`${styles.dot} ${styles[level]}`} />{t(`count_${level}`, { count: items.filter(alert => alert.severity === level).length })}</span>)}
          </div>
          <Button size="sm" className={styles.viewAll} onClick={() => setListOpen(true)}>{chevron}{t("view_all", { count: items.length })}</Button>
        </>}
      </div>
      {periods === null && <div className={styles.loadError} role="alert">{t("coverage_load_failed")}<Button size="sm" onClick={onReload}>{t("retry")}</Button></div>}
      {items.length > 0 ? <div className={styles.cards}>
        {items.slice(0, 3).map(alert => <AlertCard key={alert.id} alert={alert} departmentLabel={tr(alert.department.name)} actionLabel={actionLabel(alert)} onOpen={() => setSelectedId(alert.id)} onAction={() => openAction(alert)} />)}
      </div> : periods !== null && <div className={styles.allClear}><CheckCircleIcon /><span>{t("all_clear", { time: checkedAt })}</span></div>}
    </Card>
    <Modal open={listOpen && !selected} onClose={() => setListOpen(false)} title={t("all_alerts")} subtitle={t("filtered_count", { count: filtered.length, total: items.length })} mobileSheet>
      <div className={styles.filters}>
        <Field label={t("severity")}><Select id="attention-severity" value={severity} onChange={event => setSeverity(event.target.value)}>
          <option value="">{t("all_severities")}</option>
          {SEVERITIES.map(level => <option value={level} key={level}>{t(level)}</option>)}
        </Select></Field>
        <Field label={t("department")}><Select id="attention-department" value={departmentId} onChange={event => setDepartmentId(event.target.value)}>
          <option value="">{t("all_departments")}</option>
          {alertDepartments.map(department => <option value={department.id} key={department.id}>{tr(department.name)}</option>)}
        </Select></Field>
        <Field label={t("type")}><Select id="attention-type" value={type} onChange={event => setType(event.target.value)}>
          <option value="">{t("all_types")}</option>
          {TYPES.map(item => <option value={item} key={item}>{t(`type_${item}`)}</option>)}
        </Select></Field>
      </div>
      <div className={styles.fullList}>
        {filtered.map(alert => <AlertCard key={alert.id} alert={alert} departmentLabel={tr(alert.department.name)} actionLabel={actionLabel(alert)} onOpen={() => setSelectedId(alert.id)} onAction={() => openAction(alert)} />)}
        {!filtered.length && <p className={styles.empty}>{t("no_matches")}</p>}
      </div>
    </Modal>
    <Modal open={!!selected} onClose={() => setSelectedId(null)} title={t("issue_details")} mobileSheet
      subtitle={selected ? `${tr(selected.department.name)} · ${formatter.dateTime(new Date(`${selected.date}T12:00:00Z`), { dateStyle: "medium", timeZone: "UTC" })}` : undefined}
      footer={selected && <Button variant="primary" onClick={() => openAction(selected)}>{t(selected.type === "ppoh_mention" ? "open_production" : selected.type === "uncovered" && canManageCover ? "reassign" : "open_brief")}</Button>}>
      {selected && <div className={styles.detail}>
        <StatusLabel tone={selected.severity === "critical" ? "danger" : selected.severity === "warning" ? "warning" : "brand"}>{t(selected.severity)}</StatusLabel>
        <h3 className={styles.detailTitle}>{selected.title}</h3>
        <p>{selected.context}</p>
        {selected.requestedAt && <p>{t("requested_at", { time: formatter.dateTime(new Date(selected.requestedAt), { timeZone: timezone, dateStyle: "medium", timeStyle: "short" }) })}</p>}
        {selected.reports.length > 0 && <ul className={styles.reportList}>
          {selected.reports.map(report => <li key={report.id}>
            <strong>{tr(report.name)}</strong>
            <span>{report.holder_name ?? t("no_holder")}{report.check_before ? ` · ${t("deadline", { time: report.check_before })}` : ""}</span>
          </li>)}
        </ul>}
      </div>}
    </Modal>
    {coverPeriod && <TimeOffCover userId={coverPeriod.employee_id} initialPeriod={coverPeriod} onClose={() => setCoverPeriodId(null)} onSaved={() => { setCoverPeriodId(null); onReload(); }} />}
  </>;
}
