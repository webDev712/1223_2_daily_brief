"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { format, isMatch, parse } from "date-fns";
import { es, enUS } from "date-fns/locale";
import { useLocale, useTranslations } from "next-intl";
import Loader from "@/app/src/components/Loader";
import UserCircle from "@/app/src/components/UserCircle";
import Gallery from "@/app/src/components/Gallery";
import { useDate } from "@/app/src/components/DateContext";
import { Department, Finding, SavedBrief, Task, User } from "@/lib/types";
import { Button, Field, Modal, PageHeader, Badge, Select } from "@/app/src/ui";
import { BRIEF_HISTORY_LEGACY_UI } from "./briefHistoryConfig";
import { ClockAlertIcon, CheckCircleIcon } from "@/app/src/ui/StatusIcons";
import { useTextTranslations } from "@/app/src/hooks/useTextTranslations";
import styles from "./briefHistory.module.css";

function getInitials(name?: string | null): string {
  const clean = (name || "").trim();
  if (!clean) return "U";
  const parts = clean.split(/\s+/);
  if (parts.length === 1) return parts[0].charAt(0).toUpperCase();
  return `${parts[0].charAt(0)}${parts[parts.length - 1].charAt(0)}`.toUpperCase();
}

function csvCell(value: string | number): string {
  const str = String(value ?? "");
  return `"${str.replace(/"/g, '""')}"`;
}

function DownloadIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="M15.75 11.25V14.25C15.75 14.6478 15.592 15.0294 15.3107 15.3107C15.0294 15.592 14.6478 15.75 14.25 15.75H3.75C3.35218 15.75 2.97064 15.592 2.68934 15.3107C2.40804 15.0294 2.25 14.6478 2.25 14.25V11.25M5.25 7.5L9 11.25M9 11.25L12.75 7.5M9 11.25V2.25"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function FilterIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="M2.25 3.75H15.75L10.5 9.945V14.25L7.5 15.75V9.945L2.25 3.75Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="M8.25 14.25C11.5637 14.25 14.25 11.5637 14.25 8.25C14.25 4.93629 11.5637 2.25 8.25 2.25C4.93629 2.25 2.25 4.93629 2.25 8.25C2.25 11.5637 4.93629 14.25 8.25 14.25Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M15.75 15.75L12.4875 12.4875"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function DocumentIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="M10.5 1.5H4.5C4.10218 1.5 3.72064 1.65804 3.43934 1.93934C3.15804 2.22064 3 2.60218 3 3V15C3 15.3978 3.15804 15.7794 3.43934 16.0607C3.72064 16.342 4.10218 16.5 4.5 16.5H13.5C13.8978 16.5 14.2794 16.342 14.5607 16.0607C14.842 15.7794 15 15.3978 15 15V6L10.5 1.5Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M10.5 1.5V6H15" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function AlertIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="M7.7175 2.89501L1.365 13.5C1.23402 13.7268 1.16472 13.984 1.16399 14.2459C1.16326 14.5078 1.23112 14.7654 1.36083 14.9929C1.49054 15.2205 1.67758 15.4099 1.90335 15.5425C2.12912 15.675 2.38575 15.7461 2.6475 15.7485H15.3525C15.6142 15.7461 15.8709 15.675 16.0966 15.5425C16.3224 15.4099 16.5095 15.2205 16.6392 14.9929C16.7689 14.7654 16.8367 14.5078 16.836 14.2459C16.8353 13.984 16.766 13.7268 16.635 13.5L10.2825 2.89501C10.1488 2.67458 9.96054 2.49235 9.73589 2.36587C9.51124 2.2394 9.25779 2.17294 9 2.17294C8.74221 2.17294 8.48876 2.2394 8.26411 2.36587C8.03946 2.49235 7.85119 2.67458 7.7175 2.89501Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M9 6.75V9.75" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M9 12.75H9.0075" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function ChevronIcon({ down = false }: { down?: boolean }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 18 18"
      fill="none"
      aria-hidden="true"
      style={down ? { transform: "rotate(90deg)" } : undefined}
    >
      <path
        d="M6.75 4.5L11.25 9L6.75 13.5"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function BriefHistory() {
  return <Suspense fallback={<Loader block />}><BriefHistoryContent /></Suspense>;
}

function BriefHistoryContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedDate = searchParams.get("date");
  const calendarDate = requestedDate && isMatch(requestedDate, "yyyy-MM-dd") ? requestedDate : null;
  const calendarDepartments = useMemo(() => [...new Set(searchParams.getAll("department_id").filter(Boolean))], [searchParams]);
  const t = useTranslations("BriefHistory");
  const locale = useLocale();
  const dfLocale = locale.startsWith("es") ? es : enUS;
  const calendarDateLabel = calendarDate ? t("calendar_date", {date: format(parse(calendarDate, "yyyy-MM-dd", new Date()), "MMM d, yyyy", {locale: dfLocale})}) : "";
  const { today: todayString, timezone } = useDate();
  const briefTime = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        timeZone: timezone,
        hour: "2-digit",
        minute: "2-digit",
      }),
    [locale, timezone]
  );

  const [loading, setLoading] = useState(true);
  const [rawBriefs, setRawBriefs] = useState<SavedBrief[]>([]);
  const [leads, setLeads] = useState<User[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [selectedDepartment, setSelectedDepartment] = useState(() => calendarDepartments.length > 1 ? "calendar" : calendarDepartments[0] ?? "");
  const [selectedLead, setSelectedLead] = useState("");
  const [days, setDays] = useState(calendarDate ? "date" : "7");
  const [status, setStatus] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [showOnlyFindings, setShowOnlyFindings] = useState(searchParams.get("findings") === "true");
  const [filterModalOpen, setFilterModalOpen] = useState(false);

  const activeFiltersCount =
    (selectedDepartment ? 1 : 0) +
    (days !== "7" ? 1 : 0) +
    (selectedLead ? 1 : 0) +
    (status ? 1 : 0);

  const resetFilters = () => {
    setSelectedDepartment("");
    setDays("7");
    setSelectedLead("");
    setStatus("");
  };

  const dateBounds = useMemo(() => {
    if (days === "date" && calendarDate) {
      const date = parse(calendarDate, "yyyy-MM-dd", new Date());
      return {baseDate: date, daysAgo: date, from: calendarDate, to: calendarDate};
    }
    const baseDate = parse(todayString, "yyyy-MM-dd", new Date());
    const daysAgo = new Date(baseDate);
    if (days !== "all") {
      daysAgo.setDate(daysAgo.getDate() - parseInt(days, 10));
    }
    return {
      baseDate,
      daysAgo,
      from: format(daysAgo, "yyyy-MM-dd"),
      to: todayString,
    };
  }, [days, todayString, calendarDate]);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const [briefsRes, usersRes, departmentsRes] = await Promise.all([
          fetch(
            days === "all"
              ? "/api/brief_history?sync=false"
              : `/api/brief_history?date_from=${dateBounds.from}&date_to=${dateBounds.to}&sync=false`
          ),
          fetch("/api/users"),
          fetch("/api/departments"),
        ]);
        if (!active || !briefsRes.ok || !usersRes.ok) return;
        const [briefsData, leadsData, departmentsData] = await Promise.all([
          briefsRes.json(),
          usersRes.json(),
          departmentsRes.ok ? departmentsRes.json() : null,
        ]);
        if (!active) return;
        setLeads(leadsData);
        if (departmentsData) {
          setDepartments(departmentsData
            .filter((d: Department) => d.is_main)
            .sort((a: Department, b: Department) => a.name.localeCompare(b.name)));
        }
        setRawBriefs(Array.isArray(briefsData) ? briefsData : []);
      } catch (error) {
        if (active) console.error(error);
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [dateBounds.from, dateBounds.to, days]);

  const getDepartmentName = useCallback((b: SavedBrief) => {
    return b.department_name ||
      leads.find((el) => el.id === b.original_lead_id)?.department ||
      leads.find((el) => el.id === b.lead_id)?.department ||
      "-";
  }, [leads]);

  const hasCompletedReport = useCallback(
    (b: SavedBrief) => (b.reports ?? []).some((r) => r.checked && !r.archived && !r.cancelled_at),
    []
  );

  const getPeopleList = useCallback((
    b: SavedBrief
  ): { id: string; name: string; covering: boolean; shift?: string | null }[] => {
    if (b.is_department_journal && b.duties?.length) {
      return b.duties.map((d) => ({
        id: d.user_id,
        name: d.handed_to ? `${d.name} → ${d.handed_to}` : d.name,
        covering: d.driving === true,
        shift: d.shift,
      }));
    }
    if (b.is_department_journal) return [];
    const list: { id: string; name: string; covering: boolean; shift?: string | null }[] = [];
    if (b.lead_id !== b.original_lead_id && b.original_lead_id) {
      const orig = leads.find((u) => u.id === b.original_lead_id)?.name || t("lead_fallback");
      list.push({ id: b.original_lead_id, name: orig, covering: false, shift: b.shift });
    }
    const current =
      leads.find((u) => u.id === b.lead_id)?.name || b.lead_name || t("lead_fallback");
    list.push({
      id: b.lead_id || current,
      name: current,
      covering: b.driving === true,
      shift: b.shift,
    });
    return list;
  }, [leads]);

  const getBriefStatus = useCallback((
    b: SavedBrief
  ): "submitted" | "progress" | "incomplete" | "not_started" => {
    const notStarted = !b.freezed && b.is_department_journal && b.duty_count === 0 && !hasCompletedReport(b);
    if (b.freezed) return "submitted";
    if (notStarted) return "not_started";
    if (b.date === todayString) return "progress";
    return "incomplete";
  }, [todayString, hasCompletedReport]);

  const translatableTexts = useMemo(() => {
    const items: string[] = [];
    for (const d of departments) {
      if (d.name) items.push(d.name);
    }
    for (const brief of rawBriefs) {
      const dept = getDepartmentName(brief);
      if (dept && dept !== "-") items.push(dept);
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
    }
    return items;
  }, [departments, rawBriefs, getDepartmentName]);

  const tr = useTextTranslations(translatableTexts);

  const allBriefs = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return rawBriefs.filter((b) => {
      if (selectedDepartment !== "") {
        const deptId =
          b.department_id ||
          leads.find((u) => u.id === b.lead_id)?.department_id;
        if (selectedDepartment === "calendar" ? !calendarDepartments.includes(String(deptId || "")) : String(deptId || "") !== selectedDepartment) return false;
      }
      if (
        selectedLead !== "" &&
        b.lead_id !== selectedLead &&
        b.original_lead_id !== selectedLead &&
        !b.duties?.some((d) => d.user_id === selectedLead)
      ) {
        return false;
      }
      if (days !== "all") {
        if (!b.date || b.date < dateBounds.from || b.date > dateBounds.to) {
          return false;
        }
      }
      if (query) {
        const rawDept = getDepartmentName(b);
        const dept = `${rawDept} ${tr(rawDept)}`.toLowerCase();
        const people = getPeopleList(b)
          .map((p) => p.name.toLowerCase())
          .join(" ");
        const shiftText =
          b.is_department_journal && b.duties?.length
            ? b.duties.map((d) => d.shift || "").join(" ").toLowerCase()
            : (b.shift || "").toLowerCase();
        const reportsText = (b.reports || [])
          .map((r) => `${r.name} ${tr(r.name)}`.toLowerCase())
          .join(" ");
        const findingsText = (b.findings || [])
          .map((f) => `${f.description} ${tr(f.description)}`.toLowerCase())
          .join(" ");
        const tasksText = (b.tasks || [])
          .map((task) => `${task.text} ${tr(task.text)} ${task.assigned_to_name || ""}`.toLowerCase())
          .join(" ");
        const haystack = `${dept} ${people} ${shiftText} ${reportsText} ${findingsText} ${tasksText}`;
        if (!haystack.includes(query)) return false;
      }
      return true;
    });
  }, [rawBriefs, selectedDepartment, calendarDepartments, selectedLead, days, dateBounds, searchQuery, leads, getDepartmentName, getPeopleList, tr]);

  const briefs = useMemo(() => {
    if (!status) return allBriefs;
    return allBriefs.filter((b) => getBriefStatus(b) === status);
  }, [allBriefs, status, getBriefStatus]);

  const { leadsCount, submittedCount, inProgressCount, incompleteCount, completionRate } = useMemo(() => {
    const ids = new Set<string>();
    const counts = { submitted: 0, progress: 0, incomplete: 0, not_started: 0 };
    let started = 0;
    for (const brief of allBriefs) {
      if (brief.is_department_journal && brief.duties?.length) {
        for (const duty of brief.duties) {
          if (duty.user_id) ids.add(duty.user_id);
        }
      } else if (brief.lead_id) {
        ids.add(brief.lead_id);
      }
      counts[getBriefStatus(brief)]++;
      if (brief.freezed || !brief.is_department_journal || brief.duty_count > 0 || hasCompletedReport(brief)) started++;
    }
    return {
      leadsCount: ids.size,
      submittedCount: counts.submitted,
      inProgressCount: counts.progress,
      incompleteCount: counts.incomplete,
      completionRate: started ? ((counts.submitted / started) * 100).toFixed(0) : "0",
    };
  }, [allBriefs, getBriefStatus, hasCompletedReport]);

  const incompleteRate = allBriefs.length
    ? ((incompleteCount / allBriefs.length) * 100).toFixed(0)
    : "0";

  const groupedByDate = useMemo(() => {
    const groups = new Map<string, SavedBrief[]>();
    const sorted = [...briefs].sort((a, b) =>
      (b.date || "").localeCompare(a.date || "")
    );
    sorted.forEach((b) => {
      const key = b.date || "unknown";
      const current = groups.get(key) || [];
      current.push(b);
      groups.set(key, current);
    });
    return Array.from(groups, ([dateKey, dayBriefs]) => {
      const parsedDay =
        dateKey !== "unknown"
          ? parse(dateKey, "yyyy-MM-dd", new Date())
          : null;
      const isTodayDay = dateKey === todayString;
      const dayLabel = parsedDay
        ? isTodayDay
          ? `${t("today")} · ${format(parsedDay, "EEE, MMM d", {
              locale: dfLocale,
            })}`
          : format(parsedDay, "EEE, MMM d", { locale: dfLocale })
        : t("unknown_date");
      const rows = dayBriefs.map((b) => {
        const st = getBriefStatus(b);
        const timeValue = st === "not_started"
          ? null
          : b.started_at || b.created_at;
        const people = getPeopleList(b);
        const doneReports = b.reports.filter((r) => r.checked).length;
        const totalReports = b.reports.length;
        const pct =
          totalReports === 0
            ? 100
            : Math.round((doneReports / totalReports) * 100);
        const allDone = totalReports === 0 || doneReports === totalReports;
        const findingsCount = b.findings?.length || 0;
        const tasksCount = b.tasks?.length || 0;
        const carriedCount = (b.tasks || []).filter(
          (task) => task.roll_to_next_brief && !task.checked
        ).length;
        const missedReports = b.reports.filter((r) => !r.checked);
        const missedReportsCount = missedReports.length;
        const briefUrl = `/daily-brief?brief_id=${b.id}${
          parsedDay
            ? `&date=${format(parsedDay, "dd-MM-yyyy")}`
            : ""
        }${b.department_id ? `&department_id=${b.department_id}` : ""}`;

        const shiftSummary =
          b.is_department_journal && b.duties?.length
            ? Array.from(
                new Set(
                  b.duties
                    .map((d) => d.shift)
                    .filter((s): s is string => Boolean(s))
                )
              ).join(", ") || "-"
            : b.shift || "-";
        return {
          b, st, timeValue, people, doneReports, totalReports, pct, allDone,
          findingsCount, tasksCount, carriedCount, missedReports, missedReportsCount, briefUrl, shiftSummary,
        };
      });
      const dayInProgress = rows.filter((row) => row.st === "progress").length;
      const daySubmitted = rows.filter((row) => row.st === "submitted").length;
      return { dateKey, dayLabel, dayInProgress, daySubmitted, rows };
    });
  }, [briefs, todayString, dfLocale, t, getBriefStatus, getPeopleList]);

  const toggleExpand = (id: number) => {
    const key = String(id);
    setExpandedIds((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleExportCsv = () => {
    const statusLabelMap: Record<string, string> = {
      submitted: t("status_submitted"),
      progress: t("status_in_progress"),
      incomplete: t("status_incomplete"),
      not_started: t("status_not_started"),
    };
    const headers = [
      t("col_date"),
      t("col_department"),
      t("col_shift"),
      t("csv.people"),
      t("csv.reports_done"),
      t("csv.reports_total"),
      t("col_findings"),
      t("col_tasks"),
      t("csv.carried_over"),
      t("col_status"),
    ];
    const rows = briefs.map((b) => {
      const done = b.reports.filter((r) => r.checked).length;
      const carried = (b.tasks || []).filter(
        (task) => task.roll_to_next_brief && !task.checked
      ).length;
      const shiftText =
        b.is_department_journal && b.duties?.length
          ? b.duties.map((d) => d.shift || "-").join("; ")
          : b.shift || "-";
      const peopleText = getPeopleList(b)
        .map((p) => p.name)
        .join("; ");
      const st = getBriefStatus(b);
      return [
        csvCell(b.date || ""),
        csvCell(tr(getDepartmentName(b))),
        csvCell(shiftText),
        csvCell(peopleText || "-"),
        csvCell(done),
        csvCell(b.reports.length),
        csvCell(b.findings?.length || 0),
        csvCell(b.tasks?.length || 0),
        csvCell(carried),
        csvCell(statusLabelMap[st] ?? st),
      ].join(",");
    });
    const csv = [headers.map(csvCell).join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `brief-history-${todayString}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleShowEarlierDays = () => {
    if (days === "7") setDays("30");
    else if (days === "30") setDays("90");
    else setDays("all");
  };

  const periodRangeText =
    days === "all"
      ? t("all_history")
      : `${format(dateBounds.daysAgo, "MMM d", { locale: dfLocale })} – ${format(
          dateBounds.baseDate,
          "MMM d",
          { locale: dfLocale }
        )}`;

  return (
    <div className={styles.page}>
      <PageHeader
        title={t("v2.title")}
        subtitle={t("v2.subtitle")}
        controls={
          <div className={styles.desktopHeaderControls}>
            {BRIEF_HISTORY_LEGACY_UI.showOnlyFindingsButton && (
              <Button
                variant="secondary"
                size="md"
                onClick={() => setShowOnlyFindings(true)}
              >
                <span>{t("v2.showOnlyFindings")}</span>
              </Button>
            )}
            <Button
              variant="secondary"
              size="md"
              onClick={handleExportCsv}
              disabled={loading || briefs.length === 0}
            >
              <DownloadIcon />
              <span>{t("v2.exportCsv")}</span>
            </Button>
          </div>
        }
      />

      <div className={`${styles.filtersRow} ${styles.mainToolbarRow}`}>
        <select
          className={`${styles.filterSelect} ${styles.desktopFilterSelect}`}
          value={selectedDepartment}
          onChange={(e) => setSelectedDepartment(e.target.value)}
          aria-label={t("all_departments")}
        >
          <option value="">{t("all_departments")}</option>
          {calendarDepartments.length > 1 && <option value="calendar">{t("calendar_departments", {count: calendarDepartments.length})}</option>}
          {departments.map((d) => (
            <option key={d.id} value={d.id}>
              {tr(d.name)}
            </option>
          ))}
        </select>

        <select
          className={`${styles.filterSelect} ${styles.desktopFilterSelect}`}
          value={days}
          onChange={(e) => setDays(e.target.value)}
          aria-label={t("all_history")}
        >
          <option value="7">{t("last_days", { days: 7 })}</option>
          {calendarDate && <option value="date">{calendarDateLabel}</option>}
          <option value="30">{t("last_days", { days: 30 })}</option>
          <option value="90">{t("last_days", { days: 90 })}</option>
          <option value="all">{t("all_history")}</option>
        </select>

        <select
          className={`${styles.filterSelect} ${styles.desktopFilterSelect}`}
          value={selectedLead}
          onChange={(e) => setSelectedLead(e.target.value)}
          aria-label={t("all_leads")}
        >
          <option value="">{t("all_leads")}</option>
          {leads.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>

        {BRIEF_HISTORY_LEGACY_UI.showStatusDropdown && (
          <select
            className={`${styles.filterSelect} ${styles.desktopFilterSelect}`}
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            aria-label={t("all_statuses")}
          >
            <option value="">{t("all_statuses")}</option>
            <option value="submitted">{t("status_submitted")}</option>
            <option value="progress">{t("status_in_progress")}</option>
            <option value="incomplete">{t("status_incomplete")}</option>
            <option value="not_started">{t("status_not_started")}</option>
          </select>
        )}

        <div className={styles.filtersSpacer} />

        <div className={styles.searchWrap}>
          <span className={styles.searchIcon}>
            <SearchIcon />
          </span>
          <input
            type="search"
            className={styles.searchInput}
            placeholder={t("v2.searchPlaceholder")}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>

        <div className={styles.mobileToolbarActions}>
          <button
            type="button"
            className={`${styles.iconActionBtn} ${
              activeFiltersCount > 0 ? styles.iconActionBtnActive : ""
            }`}
            onClick={() => setFilterModalOpen(true)}
            aria-label={t("v2.filters")}
            title={t("v2.filters")}
          >
            <FilterIcon size={16} />
            {activeFiltersCount > 0 && (
              <span className={styles.filterBadge}>{activeFiltersCount}</span>
            )}
          </button>

          {BRIEF_HISTORY_LEGACY_UI.showOnlyFindingsButton && (
            <button
              type="button"
              className={styles.iconActionBtn}
              onClick={() => setShowOnlyFindings(true)}
              aria-label={t("v2.showOnlyFindings")}
              title={t("v2.showOnlyFindings")}
            >
              <AlertIcon size={16} />
            </button>
          )}

          <button
            type="button"
            className={styles.iconActionBtn}
            onClick={handleExportCsv}
            disabled={loading || briefs.length === 0}
            aria-label={t("v2.exportCsv")}
            title={t("v2.exportCsv")}
          >
            <DownloadIcon size={16} />
          </button>
        </div>
      </div>

      <div className={styles.periodCaption}>
        <span className={styles.periodOverline}>
          {days === "date" ? calendarDateLabel : days === "all"
            ? t("v2.allHistoryCaps")
            : t("v2.lastDaysCaps", { days })}
        </span>
        <span className={styles.periodHint}>
          {periodRangeText} · {t("v2.periodCaption")}
        </span>
      </div>

      <div className={styles.kpiGrid}>
        <button
          type="button"
          onClick={() => setStatus("")}
          className={`${styles.kpiCard} ${
            status === "" ? styles.kpiCardActive : ""
          }`}
        >
          <span className={`${styles.kpiIconTile} ${styles.tileBrand}`}>
            <DocumentIcon />
          </span>
          <span className={styles.kpiText}>
            <span className={styles.kpiTop}>
              <span className={styles.kpiValue}>{allBriefs.length}</span>
              <span
                className={`${styles.kpiLabel} ${
                  status === "" ? styles.kpiLabelActive : ""
                }`}
              >
                {t("v2.allBriefs")}
              </span>
            </span>
            <span className={styles.kpiSub}>
              {days === "date" ? calendarDateLabel : days === "all"
                ? t("all_history")
                : t("last_days_leads", { days, leads: leadsCount })}
            </span>
          </span>
        </button>

        <button
          type="button"
          onClick={() =>
            setStatus((prev) => (prev === "submitted" ? "" : "submitted"))
          }
          className={`${styles.kpiCard} ${
            status === "submitted" ? styles.kpiCardActive : ""
          }`}
        >
          <span className={`${styles.kpiIconTile} ${styles.tileSuccess}`}>
            <CheckCircleIcon />
          </span>
          <span className={styles.kpiText}>
            <span className={styles.kpiTop}>
              <span className={`${styles.kpiValue} ${styles.kpiValueSuccess}`}>
                {submittedCount}
              </span>
              <span
                className={`${styles.kpiLabel} ${
                  status === "submitted" ? styles.kpiLabelActive : ""
                }`}
              >
                {t("card_submitted")}
              </span>
            </span>
            <span className={styles.kpiSub}>
              {t("completion_rate", { percent: completionRate })}
            </span>
          </span>
        </button>

        <button
          type="button"
          onClick={() =>
            setStatus((prev) => (prev === "progress" ? "" : "progress"))
          }
          className={`${styles.kpiCard} ${
            status === "progress" ? styles.kpiCardActive : ""
          }`}
        >
          <span className={`${styles.kpiIconTile} ${styles.tileWarning}`}>
            <ClockAlertIcon />
          </span>
          <span className={styles.kpiText}>
            <span className={styles.kpiTop}>
              <span className={`${styles.kpiValue} ${styles.kpiValueWarning}`}>
                {inProgressCount}
              </span>
              <span
                className={`${styles.kpiLabel} ${
                  status === "progress" ? styles.kpiLabelActive : ""
                }`}
              >
                {t("card_in_progress")}
              </span>
            </span>
            <span className={styles.kpiSub}>{t("awaiting_submission")}</span>
          </span>
        </button>

        <button
          type="button"
          onClick={() =>
            setStatus((prev) => (prev === "incomplete" ? "" : "incomplete"))
          }
          className={`${styles.kpiCard} ${
            status === "incomplete" ? styles.kpiCardActive : ""
          }`}
        >
          <span className={`${styles.kpiIconTile} ${styles.tileDanger}`}>
            <AlertIcon />
          </span>
          <span className={styles.kpiText}>
            <span className={styles.kpiTop}>
              <span className={`${styles.kpiValue} ${styles.kpiValueDanger}`}>
                {incompleteCount}
              </span>
              <span
                className={`${styles.kpiLabel} ${
                  status === "incomplete" ? styles.kpiLabelActive : ""
                }`}
              >
                {t("card_incomplete")}
              </span>
            </span>
            <span className={styles.kpiSub}>
              {t("percent_of_all", { percent: incompleteRate })}
            </span>
          </span>
        </button>
      </div>

      {loading ? (
        <div className={styles.tableCard}>
          <Loader block small />
          <Loader block />
          <Loader block />
        </div>
      ) : groupedByDate.length === 0 ? (
        <div className={styles.tableCard}>
          <div className={styles.emptyState}>{t("v2.emptyBriefs")}</div>
        </div>
      ) : (
        <>
          <div className={styles.tableCard}>
            <div className={styles.tableHeader}>
              <span className={styles.overline}>{t("col_department")}</span>
              <span className={styles.overline}>{t("col_shift")}</span>
              <span className={styles.overline}>{t("v2.colPeople")}</span>
              <span className={styles.overline}>{t("col_reports")}</span>
              <span className={styles.overline}>{t("col_findings")}</span>
              <span className={styles.overline}>{t("col_tasks")}</span>
              <span className={styles.overline}>{t("v2.colCarriedOver")}</span>
              <span className={styles.overline}>{t("col_status")}</span>
              <span className={styles.overline} />
            </div>

            {groupedByDate.map(({ dateKey, dayLabel, dayInProgress, daySubmitted, rows }) => {
              return (
                <div key={`day-group-${dateKey}`}>
                  <div className={styles.dayDivider}>
                    <span className={styles.dayDividerTitle}>{dayLabel}</span>
                    <span className={styles.dayDividerMeta}>
                      {t("v2.daySummary", {
                        inProgress: dayInProgress,
                        submitted: daySubmitted,
                      })}
                    </span>
                  </div>

                  {rows.map(({
                    b, st, timeValue, people, doneReports, totalReports, pct, allDone,
                    findingsCount, tasksCount, carriedCount, missedReports, missedReportsCount, briefUrl, shiftSummary,
                  }) => {
                    const isExpanded = Boolean(expandedIds[String(b.id)]);

                    return (
                      <div
                        key={`brief-row-${b.id}`}
                        className={`${styles.rowGroup} ${
                          isExpanded ? styles.rowGroupExpanded : ""
                        }`}
                      >
                        <div
                          className={styles.tableRow}
                          onClick={() => toggleExpand(b.id)}
                          role="button"
                          tabIndex={0}
                          aria-expanded={isExpanded}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              toggleExpand(b.id);
                            }
                          }}
                        >
                          <div className={styles.deptCell}>
                            <span className={styles.deptName}>
                              {tr(getDepartmentName(b))}
                            </span>
                          </div>

                          <div className={styles.shiftCell}>
                            <span className={styles.cellText}>{shiftSummary}</span>
                            {timeValue && (
                              <span className={styles.cellCaption}>
                                {t("v2.openedAt", {
                                  time: briefTime.format(new Date(timeValue)),
                                })}
                              </span>
                            )}
                          </div>

                          <div className={styles.peopleCell}>
                            {people.length > 0 ? (
                              <>
                                <div className={styles.avatarStack}>
                                  {people.slice(0, 3).map((person) => (
                                    <span
                                      key={`${b.id}-person-${person.id}`}
                                      className={styles.miniAvatar}
                                      title={person.name}
                                    >
                                      {getInitials(person.name)}
                                    </span>
                                  ))}
                                </div>
                                <span className={styles.cellCaptionSecondary}>
                                  {people.length === 1
                                    ? people[0].name
                                    : t("v2.peopleSubmitted", {
                                        count: people.length,
                                      })}
                                </span>
                                {people.some((p) => p.covering) && (
                                  <Badge tone="brand">{t("v2.coverBadge")}</Badge>
                                )}
                              </>
                            ) : (
                              <span className={styles.cellCaption}>—</span>
                            )}
                          </div>

                          <div className={styles.reportsCell}>
                            <span
                              className={`${styles.reportsCount} ${
                                allDone ? styles.reportsCountDone : ""
                              }`}
                            >
                              {doneReports} / {totalReports}
                            </span>
                            <div className={styles.progressTrack}>
                              <div
                                className={`${styles.progressFill} ${
                                  allDone
                                    ? styles.progressFillDone
                                    : st === "incomplete"
                                      ? styles.progressFillIncomplete
                                      : ""
                                }`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>

                          <div
                            className={`${styles.countCell} ${
                              findingsCount > 1
                                ? styles.countDanger
                                : findingsCount === 1
                                  ? styles.countWarn
                                  : styles.countMuted
                            }`}
                          >
                            {findingsCount > 0 ? (
                              <>
                                <AlertIcon size={13} />
                                <span>{findingsCount}</span>
                              </>
                            ) : (
                              <span>—</span>
                            )}
                          </div>

                          <div
                            className={`${styles.countCell} ${
                              tasksCount === 0 ? styles.countMuted : ""
                            }`}
                          >
                            <span>{tasksCount > 0 ? tasksCount : "—"}</span>
                          </div>

                          <div
                            className={`${styles.countCell} ${
                              carriedCount > 0 ? styles.countWarn : styles.countMuted
                            }`}
                          >
                            <span>{carriedCount > 0 ? carriedCount : "—"}</span>
                          </div>

                          <div
                            className={`${styles.statusCell} ${
                              st === "submitted"
                                ? styles.statusSubmitted
                                : st === "progress"
                                  ? styles.statusProgress
                                  : st === "incomplete"
                                    ? styles.statusIncomplete
                                    : styles.statusNotStarted
                            }`}
                          >
                            <span
                              className={`${styles.statusDot} ${
                                st === "submitted"
                                  ? styles.dotSubmitted
                                  : st === "progress"
                                    ? styles.dotProgress
                                    : st === "incomplete"
                                      ? styles.dotIncomplete
                                      : styles.dotNotStarted
                              }`}
                            />
                            <span>
                              {st === "submitted"
                                ? t("status_submitted")
                                : st === "progress"
                                  ? t("status_in_progress")
                                  : st === "incomplete"
                                    ? t("status_incomplete")
                                    : t("status_not_started")}
                            </span>
                          </div>

                          <button
                            type="button"
                            className={styles.detailsBtn}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleExpand(b.id);
                            }}
                          >
                            <span>
                              {isExpanded ? t("v2.hide") : t("v2.details")}
                            </span>
                            <ChevronIcon down={isExpanded} />
                          </button>
                        </div>

                        {isExpanded && (
                          <div className={styles.expandedPreview}>
                            {people.length > 0 && (
                              <div className={styles.previewSection}>
                                <span className={styles.overline}>
                                  {t("v2.colPeople")}
                                </span>
                                {people.map((person) => (
                                  <div
                                    key={`preview-person-${b.id}-${person.id}`}
                                    className={styles.peopleCell}
                                  >
                                    <span className={styles.miniAvatar}>
                                      {getInitials(person.name)}
                                    </span>
                                    <span className={styles.previewTitle}>
                                      {person.name}
                                    </span>
                                    {person.shift && (
                                      <span className={styles.previewMeta}>
                                        · {person.shift}
                                      </span>
                                    )}
                                    {person.covering && (
                                      <Badge tone="brand">{t("v2.coverBadge")}</Badge>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}
                            {!b.freezed && missedReportsCount > 0 && (
                              <div className={styles.previewSection}>
                                <span className={styles.overline}>
                                  {t("v2.whatWasMissed")} · {missedReportsCount}
                                </span>
                                {missedReports.map((report) => {
                                  const meta = [
                                    report.day_time,
                                    report.shift_name,
                                    report.holder_name || report.planned_holder_name,
                                  ].filter(Boolean).join(" · ");
                                  return (
                                    <div
                                      key={`preview-missed-${b.id}-${report.id}`}
                                      className={styles.previewLine}
                                    >
                                      <span className={styles.previewIconWarn}>
                                        <AlertIcon size={14} />
                                      </span>
                                      <div className={styles.previewTextBlock}>
                                        <span className={styles.previewTitle}>
                                          {tr(report.name)}
                                        </span>
                                        {meta && (
                                          <span className={styles.previewMeta}>
                                            {meta}
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}

                            <div className={styles.previewSection}>
                              <span className={styles.overline}>
                                {t("col_findings")}
                              </span>
                              {b.findings && b.findings.length > 0 ? (
                                b.findings.map((finding: Finding) => (
                                  <div
                                    key={`preview-finding-${finding.id}`}
                                    className={styles.previewLine}
                                  >
                                    <span className={styles.previewIconWarn}>
                                      <AlertIcon size={14} />
                                    </span>
                                    <div className={styles.previewTextBlock}>
                                      <span className={styles.previewTitle}>
                                        {tr(finding.description)}
                                      </span>
                                      <span className={styles.previewMeta}>
                                        {finding.type}
                                        {finding.created_at
                                          ? ` · ${briefTime.format(
                                              new Date(finding.created_at)
                                            )}`
                                          : ""}
                                      </span>
                                      {finding.photo &&
                                        finding.photo.length > 0 && (
                                          <Gallery
                                            imgsURLs={finding.photo}
                                            canDelete={false}
                                          />
                                        )}
                                    </div>
                                  </div>
                                ))
                              ) : (
                                <span className={styles.previewMeta}>
                                  {t("no_findings")}
                                </span>
                              )}
                            </div>

                            <div className={styles.previewSection}>
                              <span className={styles.overline}>
                                {t("col_tasks")}
                              </span>
                              {b.tasks && b.tasks.length > 0 ? (
                                b.tasks.map((task: Task) => {
                                  const taskAssignee = task.assigned_to_name
                                    || (task.assigned_to_user_id ? leads.find((u) => u.id === task.assigned_to_user_id)?.name : "")
                                    || "";
                                  const taskMeta = [
                                    task.task_type,
                                    taskAssignee ? t("assigned_to", { name: taskAssignee }) : "",
                                  ].filter(Boolean).join(" · ");
                                  return (
                                  <div
                                    key={`preview-task-${task.id}`}
                                    className={styles.previewLine}
                                  >
                                    <span
                                      className={
                                        task.checked
                                          ? styles.previewIconOk
                                          : styles.previewIconMuted
                                      }
                                    >
                                      <CheckCircleIcon />
                                    </span>
                                    <div className={styles.previewTextBlock}>
                                      <span
                                        className={`${styles.previewTitle} ${
                                          task.checked
                                            ? styles.previewTitleDone
                                            : ""
                                        }`}
                                      >
                                        {tr(task.text)}
                                      </span>
                                      {taskMeta && (
                                        <span className={styles.previewMeta}>
                                          {taskMeta}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                  );
                                })
                              ) : (
                                <span className={styles.previewMeta}>
                                  {t("no_tasks")}
                                </span>
                              )}
                            </div>

                            <div className={styles.previewActions}>
                              <Button
                                variant="primary"
                                size="sm"
                                onClick={() => router.push(briefUrl)}
                              >
                                {t("v2.openThisBrief")}
                              </Button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}

            {days !== "all" && (
              <div className={styles.loadMoreRow}>
                <button
                  type="button"
                  onClick={handleShowEarlierDays}
                  className={styles.loadMoreBtn}
                >
                  {t("v2.showEarlierDays")}
                </button>
              </div>
            )}
          </div>

          <div className={styles.mobileList}>
            {groupedByDate.map(({ dateKey, dayLabel, dayInProgress, daySubmitted, rows }) => {

              return (
                <div
                  key={`mobile-day-${dateKey}`}
                  style={{ display: "flex", flexDirection: "column", gap: 10 }}
                >
                  <div className={styles.mobileDayHeader}>
                    <span className={styles.dayDividerTitle}>{dayLabel}</span>
                    <span className={styles.dayDividerMeta}>
                      {t("v2.daySummary", {
                        inProgress: dayInProgress,
                        submitted: daySubmitted,
                      })}
                    </span>
                  </div>

                  {rows.map(({
                    b, st, timeValue, people, doneReports, totalReports, pct, allDone,
                    findingsCount, tasksCount, carriedCount, briefUrl, shiftSummary,
                  }) => {
                    const isExpanded = Boolean(expandedIds[String(b.id)]);

                    return (
                      <div
                        key={`mobile-brief-${b.id}`}
                        className={`${styles.mobileCard} ${
                          isExpanded ? styles.mobileCardExpanded : ""
                        }`}
                      >
                        <div
                          className={styles.mobileCardTop}
                          onClick={() => toggleExpand(b.id)}
                          role="button"
                          tabIndex={0}
                          aria-expanded={isExpanded}
                        >
                          <span className={styles.mobileCardTitle}>
                            {tr(getDepartmentName(b))}
                          </span>
                          <span
                            className={`${styles.statusCell} ${
                              st === "submitted"
                                ? styles.statusSubmitted
                                : st === "progress"
                                  ? styles.statusProgress
                                  : st === "incomplete"
                                    ? styles.statusIncomplete
                                    : styles.statusNotStarted
                            }`}
                          >
                            <span
                              className={`${styles.statusDot} ${
                                st === "submitted"
                                  ? styles.dotSubmitted
                                  : st === "progress"
                                    ? styles.dotProgress
                                    : st === "incomplete"
                                      ? styles.dotIncomplete
                                      : styles.dotNotStarted
                              }`}
                            />
                            <span>
                              {st === "submitted"
                                ? t("status_submitted")
                                : st === "progress"
                                  ? t("status_in_progress")
                                  : st === "incomplete"
                                    ? t("status_incomplete")
                                    : t("status_not_started")}
                            </span>
                          </span>
                          <ChevronIcon down={isExpanded} />
                        </div>

                        <span className={styles.cellCaptionSecondary}>
                          {shiftSummary}
                          {timeValue
                            ? ` · ${t("v2.openedAt", {
                                time: briefTime.format(new Date(timeValue)),
                              })}`
                            : ""}
                        </span>

                        {people.length > 0 && (
                          <div className={styles.peopleCell}>
                            <div className={styles.avatarStack}>
                              {people.slice(0, 3).map((person) => (
                                <span
                                  key={`mob-${b.id}-${person.id}`}
                                  className={styles.miniAvatar}
                                >
                                  {getInitials(person.name)}
                                </span>
                              ))}
                            </div>
                            <span className={styles.cellCaptionSecondary}>
                              {people.length === 1
                                ? people[0].name
                                : t("v2.peopleSubmitted", {
                                    count: people.length,
                                  })}
                            </span>
                            {people.some((p) => p.covering) && (
                              <Badge tone="brand">{t("v2.coverBadge")}</Badge>
                            )}
                          </div>
                        )}

                        <div className={styles.reportsCell}>
                          <span
                            className={`${styles.reportsCount} ${
                              allDone ? styles.reportsCountDone : ""
                            }`}
                          >
                            {doneReports} / {totalReports}
                          </span>
                          <div className={styles.progressTrack}>
                            <div
                              className={`${styles.progressFill} ${
                                allDone
                                  ? styles.progressFillDone
                                  : st === "incomplete"
                                    ? styles.progressFillIncomplete
                                    : ""
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>

                        <div className={styles.mobileMetaRow}>
                          <span>
                            {findingsCount} {t("col_findings").toLowerCase()}
                          </span>
                          <span>
                            {tasksCount} {t("col_tasks").toLowerCase()}
                          </span>
                          {carriedCount > 0 && (
                            <span className={styles.countWarn}>
                              {t("v2.carriedCount", { count: carriedCount })}
                            </span>
                          )}
                        </div>

                        {isExpanded && (
                          <div className={styles.mobilePreview}>
                            {people.length > 0 && (
                              <div className={styles.previewSection}>
                                <span className={styles.overline}>
                                  {t("v2.colPeople")}
                                </span>
                                {people.map((person) => (
                                  <div
                                    key={`mob-person-${b.id}-${person.id}`}
                                    className={styles.peopleCell}
                                  >
                                    <span className={styles.miniAvatar}>
                                      {getInitials(person.name)}
                                    </span>
                                    <span className={styles.previewTitle}>
                                      {person.name}
                                    </span>
                                    {person.covering && (
                                      <Badge tone="brand">{t("v2.coverBadge")}</Badge>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}
                            <div className={styles.previewSection}>
                              <span className={styles.overline}>
                                {t("col_findings")}
                              </span>
                              {b.findings && b.findings.length > 0 ? (
                                b.findings.map((finding: Finding) => (
                                  <div
                                    key={`mob-f-${finding.id}`}
                                    className={styles.previewLine}
                                  >
                                    <span className={styles.previewIconWarn}>
                                      <AlertIcon size={14} />
                                    </span>
                                    <div className={styles.previewTextBlock}>
                                      <span className={styles.previewTitle}>
                                        {tr(finding.description)}
                                      </span>
                                      {finding.photo &&
                                        finding.photo.length > 0 && (
                                          <Gallery
                                            imgsURLs={finding.photo}
                                            canDelete={false}
                                          />
                                        )}
                                    </div>
                                  </div>
                                ))
                              ) : (
                                <span className={styles.previewMeta}>
                                  {t("no_findings")}
                                </span>
                              )}
                            </div>

                            <div className={styles.previewSection}>
                              <span className={styles.overline}>
                                {t("col_tasks")}
                              </span>
                              {b.tasks && b.tasks.length > 0 ? (
                                b.tasks.map((task: Task) => {
                                  const taskAssignee = task.assigned_to_name
                                    || (task.assigned_to_user_id ? leads.find((u) => u.id === task.assigned_to_user_id)?.name : "")
                                    || "";
                                  const taskMeta = [
                                    task.task_type,
                                    taskAssignee ? t("assigned_to", { name: taskAssignee }) : "",
                                  ].filter(Boolean).join(" · ");
                                  return (
                                  <div
                                    key={`mob-t-${task.id}`}
                                    className={styles.previewLine}
                                  >
                                    <span
                                      className={
                                        task.checked
                                          ? styles.previewIconOk
                                          : styles.previewIconMuted
                                      }
                                    >
                                      <CheckCircleIcon />
                                    </span>
                                    <div className={styles.previewTextBlock}>
                                      <span
                                        className={`${styles.previewTitle} ${
                                          task.checked
                                            ? styles.previewTitleDone
                                            : ""
                                        }`}
                                      >
                                        {tr(task.text)}
                                      </span>
                                      {taskMeta && (
                                        <span className={styles.previewMeta}>
                                          {taskMeta}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                  );
                                })
                              ) : (
                                <span className={styles.previewMeta}>
                                  {t("no_tasks")}
                                </span>
                              )}
                            </div>

                            <Button
                              variant="primary"
                              size="sm"
                              onClick={() => router.push(briefUrl)}
                            >
                              {t("v2.openThisBrief")}
                            </Button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}

            {days !== "all" && (
              <div className={styles.loadMoreRow}>
                <button
                  type="button"
                  onClick={handleShowEarlierDays}
                  className={styles.loadMoreBtn}
                >
                  {t("v2.showEarlierDays")}
                </button>
              </div>
            )}
          </div>
        </>
      )}

      <Modal
        open={showOnlyFindings && !loading}
        onClose={() => setShowOnlyFindings(false)}
        title={t("list_of_findings")}
        footer={
          <Button
            variant="secondary"
            onClick={() => setShowOnlyFindings(false)}
          >
            {t("v2.close")}
          </Button>
        }
      >
        <div className={styles.filtersRow}>
          <select
            className={styles.filterSelect}
            value={selectedDepartment}
            onChange={(e) => setSelectedDepartment(e.target.value)}
            aria-label={t("all_departments")}
          >
            <option value="">{t("all_departments")}</option>
            {calendarDepartments.length > 1 && <option value="calendar">{t("calendar_departments", {count: calendarDepartments.length})}</option>}
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {tr(d.name)}
              </option>
            ))}
          </select>

          <select
            className={styles.filterSelect}
            value={selectedLead}
            onChange={(e) => setSelectedLead(e.target.value)}
            aria-label={t("all_leads")}
          >
            <option value="">{t("all_leads")}</option>
            {leads.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>

          <select
            className={styles.filterSelect}
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            aria-label={t("all_statuses")}
          >
            <option value="">{t("all_statuses")}</option>
            <option value="submitted">{t("status_submitted")}</option>
            <option value="progress">{t("status_in_progress")}</option>
            <option value="incomplete">{t("status_incomplete")}</option>
            <option value="not_started">{t("status_not_started")}</option>
          </select>

          <select
            className={styles.filterSelect}
            value={days}
            onChange={(e) => setDays(e.target.value)}
            aria-label={t("all_history")}
          >
            <option value="7">{t("last_days", { days: 7 })}</option>
            {calendarDate && <option value="date">{calendarDateLabel}</option>}
            <option value="30">{t("last_days", { days: 30 })}</option>
            <option value="90">{t("last_days", { days: 90 })}</option>
            <option value="all">{t("all_history")}</option>
          </select>
        </div>

        <div className={styles.legacyModalList}>
          {briefs.flatMap((brief) =>
            (brief.findings || [])
              .filter((f) => !selectedLead || f.user_id === selectedLead)
              .map((finding) => {
                const author = leads.find((u) => u.id === finding.user_id);
                return (
                  <div
                    key={finding.id}
                    className={styles.legacyFindingCard}
                  >
                    <div className={styles.peopleCell}>
                      {author && <UserCircle user_name={author.name} size={20} />}
                      <span className={styles.previewMeta}>
                        {author ? author.name : t("user_fallback")} · {tr(getDepartmentName(brief))}{" "}
                        {finding.created_at
                          ? format(
                              new Date(finding.created_at),
                              locale.startsWith("es") ? "dd-MM-yyyy HH:mm" : "dd-MM-yyyy hh:mm aa",
                              { locale: dfLocale }
                            )
                          : ""}
                      </span>
                    </div>
                    <span className={styles.previewTitle}>
                      {tr(finding.description)}
                    </span>
                    {finding.photo && finding.photo.length > 0 && (
                      <Gallery imgsURLs={finding.photo} canDelete={false} />
                    )}
                  </div>
                );
              })
          )}
          {!briefs.some((brief) =>
            brief.findings?.some(
              (finding) => !selectedLead || finding.user_id === selectedLead
            )
          ) && <div className={styles.emptyState}>{t("no_findings")}</div>}
        </div>
      </Modal>

      <Modal
        open={filterModalOpen}
        onClose={() => setFilterModalOpen(false)}
        title={t("v2.filters")}
        footer={
          <div className={styles.filterModalFooter}>
            <Button
              variant="ghost"
              size="md"
              onClick={resetFilters}
              disabled={activeFiltersCount === 0}
            >
              {t("v2.resetFilters")}
            </Button>
            <Button
              variant="primary"
              size="md"
              onClick={() => setFilterModalOpen(false)}
            >
              {t("v2.applyFilters")}
            </Button>
          </div>
        }
      >
        <div className={styles.filterModalBody}>
          <Field label={t("v2.filterDepartment")}>
            <Select
              value={selectedDepartment}
              onChange={(e) => setSelectedDepartment(e.target.value)}
            >
              <option value="">{t("all_departments")}</option>
              {calendarDepartments.length > 1 && <option value="calendar">{t("calendar_departments", {count: calendarDepartments.length})}</option>}
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {tr(d.name)}
                </option>
              ))}
            </Select>
          </Field>

          <Field label={t("v2.filterPeriod")}>
            <Select value={days} onChange={(e) => setDays(e.target.value)}>
              <option value="7">{t("last_days", { days: 7 })}</option>
              {calendarDate && <option value="date">{calendarDateLabel}</option>}
              <option value="30">{t("last_days", { days: 30 })}</option>
              <option value="90">{t("last_days", { days: 90 })}</option>
              <option value="all">{t("all_history")}</option>
            </Select>
          </Field>

          <Field label={t("v2.filterLead")}>
            <Select
              value={selectedLead}
              onChange={(e) => setSelectedLead(e.target.value)}
            >
              <option value="">{t("all_leads")}</option>
              {leads.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </Select>
          </Field>

          {BRIEF_HISTORY_LEGACY_UI.showStatusDropdown && (
            <Field label={t("v2.filterStatus")}>
              <Select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              >
                <option value="">{t("all_statuses")}</option>
                <option value="submitted">{t("status_submitted")}</option>
                <option value="progress">{t("status_in_progress")}</option>
                <option value="incomplete">{t("status_incomplete")}</option>
                <option value="not_started">{t("status_not_started")}</option>
              </Select>
            </Field>
          )}
        </div>
      </Modal>
    </div>
  );
}
