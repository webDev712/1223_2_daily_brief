"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import Loader from "@/app/src/components/Loader";
import getReportsTypes, { getWeekDays } from "@/lib/config";
import scrollToElement from "@/lib/html_document";
import formatTime12Hour from "@/lib/time";
import { Department, Report, ReportSchedule, Shift, User } from "@/lib/types";
import { safeUUID } from "@/lib/uuid";
import type { StarterDepartmentTemplate } from "@/lib/starterLibrary";
import {
  Badge,
  Button,
  Card,
  Field,
  Input,
  Modal,
  PageHeader,
  Select,
} from "@/app/src/ui";
import { sortShifts } from "../settings/page";
import { REPORTS_LEGACY_UI } from "./reportsConfig";
import styles from "./reports.module.css";

const CHECK_BEFORE_HOURS = Array.from(
  { length: 24 },
  (_, h) => `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`
);

const newSchedule = (): ReportSchedule => ({
  slot_key: safeUUID(),
  position: 1,
  once_per: "day",
  weekday_mask: null,
  month_day: null,
  day_time: "ongoing",
  shift_id: null,
  holder_id: null,
  check_before: null,
});

interface DraftReportItem extends Report {
  draftKey: string;
  included: boolean;
}

interface CustomDeptDraft {
  draftId: string;
  name: string;
  selected: boolean;
}

function SearchIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 18 18" fill="none" aria-hidden="true">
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

function PlusIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="M9 3.75V14.25M3.75 9H14.25"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function InfoIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <circle cx="9" cy="9" r="7.25" stroke="currentColor" strokeWidth="1.5" />
      <path d="M9 8.25V12.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="9" cy="5.75" r="0.85" fill="currentColor" />
    </svg>
  );
}

function SparklesIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="M9 2.25L10.45 6.55L14.75 8L10.45 9.45L9 13.75L7.55 9.45L3.25 8L7.55 6.55L9 2.25Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <path
        d="M2.5 7.5L5.5 10.5L11.5 3.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <path
        d="M3.5 3.5L10.5 10.5M10.5 3.5L3.5 10.5"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </svg>
  );
}

export default function Reports() {
  const t = useTranslations("Reports");
  type TranslationKey = Parameters<typeof t>[0];
  type HasKey = Parameters<typeof t.has>[0];
  const tr = (key: string) => t(key as TranslationKey);

  const [loading, setLoading] = useState(true);
  const [reports, setReports] = useState<Report[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [user, setUser] = useState<User | null>(null);
  const [leads, setLeads] = useState<User[]>([]);
  const [allUsers, setAllUsers] = useState<User[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [starterDepartments, setStarterDepartments] = useState<StarterDepartmentTemplate[]>([]);

  const [showConfirmDelete, setShowConfirmDelete] = useState(false);
  const [showAboutModal, setShowAboutModal] = useState(false);
  const [showAssigned, setShowAssigned] = useState(false);
  const [showAssignedReport, setShowAssignedReport] = useState<Report | null>(null);
  const [showAddReport, setShowAddReport] = useState(false);
  const [reportDepartmentId, setReportDepartmentId] = useState<string>();
  const [reportToDelete, setReportToDelete] = useState<Report | null>(null);
  const [showAddShift, setShowAddShift] = useState(false);
  const [shiftFrom, setShiftFrom] = useState("08:00");
  const [shiftTo, setShiftTo] = useState("16:00");
  const [reload, setReload] = useState(0);
  const scrollToIdRef = useRef<string | null>(null);
  const [reportSearch, setReportSearch] = useState("");

  const [setupOpen, setSetupOpen] = useState(false);
  const [setupDismissed, setSetupDismissed] = useState(false);
  const [setupStep, setSetupStep] = useState<"departments" | "reports">("departments");
  const [selectedStarterKeys, setSelectedStarterKeys] = useState<string[]>([]);
  const [customDepts, setCustomDepts] = useState<CustomDeptDraft[]>([]);
  const [customDeptInputOpen, setCustomDeptInputOpen] = useState(false);
  const [customDeptName, setCustomDeptName] = useState("");
  const [draftReportsByDept, setDraftReportsByDept] = useState<Record<string, DraftReportItem[]>>({});
  const [activeSetupDeptKey, setActiveSetupDeptKey] = useState<string>("");
  const [editingDraftCtx, setEditingDraftCtx] = useState<{ deptKey: string; draftKey: string | null } | null>(null);
  const [savingSetup, setSavingSetup] = useState(false);

  const [reportToAdd, setReportToAdd] = useState<Report>({
    id: 0,
    name: "",
    text: "",
    checked: false,
    saved_brief_id: 0,
    source: getReportsTypes()[0],
    metric: "No Metric",
    metric_range_from: 0,
    metric_range_to: 100,
    archived: false,
    once_per: "day",
    timestamp: new Date().toString(),
    edit: true,
    start_at_day: "1",
    assigned_to: {
      all: { assigned: true, list: [] },
      person: { assigned: true, list: [] },
      department: { assigned: true, list: [] },
    },
    day_time: "ongoing",
    schedules: [],
  });

  const weekDays = getWeekDays().map((d: { full: string; small: string }) => ({
    full: t.has(`weekday_full_${d.full}` as HasKey) ? tr(`weekday_full_${d.full}`) : d.full,
    small: t.has(`weekday_small_${d.small}` as HasKey) ? tr(`weekday_small_${d.small}`) : d.small,
  }));

  const metricLabels: Record<string, string> = {
    "No Metric": t("metric_none"),
    Count: t("metric_count"),
    Metric: t("metric_metric"),
    "Yes/No": t("metric_yes_no"),
    "Free-text": t("metric_free_text"),
    Image: t("metric_image"),
  };

  const canEditReports = Boolean(
    user && (user.id === user.main_admin_id || user.permissions.edit_reports)
  );
  const canManageDepartments = Boolean(
    user &&
      (user.id === user.main_admin_id ||
        user.role?.toLowerCase() === "manager" ||
        user.permissions.manage_configuration ||
        user.permissions.edit_app_settings ||
        user.permissions.reasign_reports ||
        (user.permissions.see_all_briefs && user.permissions.update_brief))
  );

  const existingDeptByName = useMemo(() => {
    const map = new Map<string, Department>();
    departments.forEach((d) => {
      map.set(d.name.trim().toLowerCase(), d);
    });
    return map;
  }, [departments]);

  const activeReports = useMemo(
    () => reports.filter((r) => !r.archived),
    [reports]
  );

  const isCompanyEmpty = useMemo(
    () => departments.length === 0 || activeReports.length === 0,
    [departments.length, activeReports.length]
  );

  useEffect(() => {
    async function load() {
      setLoading(true);
      const me_res = await fetch("/api/me");
      const me_user = await me_res.json();
      setUser(me_user);

      const departments_res = await fetch("/api/departments");
      if (!departments_res.ok) {
        setLoading(false);
        return;
      }
      let departments_data: Department[] = await departments_res.json();
      departments_data = departments_data
        .filter((department: Department) => department.is_main)
        .sort((a: Department, b: Department) => {
          if (a.name === me_user?.department) return -1;
          if (b.name === me_user?.department) return 1;
          return a.name.localeCompare(b.name);
        });
      setDepartments(departments_data);

      const reports_res = await fetch("/api/reports");
      if (!reports_res.ok) {
        setLoading(false);
        return;
      }
      const reports_data: Report[] = await reports_res.json();
      setReports(reports_data);

      const users_res = await fetch("/api/users");
      if (!users_res.ok) {
        setLoading(false);
        return;
      }
      const users_data: User[] = await users_res.json();
      setAllUsers(users_data);
      setLeads(users_data.filter((a: User) => a.archived !== true));

      const shifts_res = await fetch("/api/shifts");
      if (shifts_res.ok) {
        setShifts(await shifts_res.json());
      }

      const starter_res = await fetch("/api/starter-library");
      if (starter_res.ok) {
        const starter_data = await starter_res.json();
        setStarterDepartments(
          Array.isArray(starter_data?.departments) ? starter_data.departments : []
        );
      }

      setLoading(false);
      if (scrollToIdRef.current) {
        const targetId = scrollToIdRef.current;
        scrollToIdRef.current = null;
        setTimeout(() => {
          scrollToElement(targetId);
        }, 600);
      }
    }
    load();
  }, [reload]);

  const showSetupView =
    setupOpen || (!loading && Boolean(user) && canEditReports && isCompanyEmpty && !setupDismissed);

  const buildDraftsForStarter = (dept: StarterDepartmentTemplate): DraftReportItem[] =>
    dept.reports.map((tpl) => ({
      id: 0,
      draftKey: `${dept.key}:${tpl.key}`,
      included: true,
      name: tpl.name,
      text: "",
      checked: false,
      saved_brief_id: 0,
      source: tpl.source,
      metric: tpl.metric,
      metric_range_from: tpl.metric_range_from ?? 0,
      metric_range_to: tpl.metric_range_to ?? 100,
      archived: false,
      once_per: tpl.schedules[0]?.once_per ?? "day",
      timestamp: null,
      edit: false,
      start_at_day: "1",
      assigned_to: {
        all: { assigned: false, list: [] },
        person: { assigned: false, list: [] },
        department: { assigned: true, list: [] },
      },
      day_time: tpl.schedules[0]?.day_time ?? "ongoing",
      schedules: tpl.schedules.map((s, idx) => ({
        slot_key: safeUUID(),
        position: idx + 1,
        once_per: s.once_per,
        weekday_mask: s.weekday_mask,
        month_day: s.month_day,
        day_time: s.day_time,
        shift_id: null,
        holder_id: null,
        check_before: s.check_before,
      })),
    }));

  const openStarterWizard = () => {
    setSetupStep("departments");
    setSelectedStarterKeys([]);
    setCustomDepts([]);
    setCustomDeptInputOpen(false);
    setCustomDeptName("");
    setDraftReportsByDept({});
    setActiveSetupDeptKey("");
    setSetupOpen(true);
  };

  const toggleStarterDepartment = (dept: StarterDepartmentTemplate) => {
    const existing = existingDeptByName.get(dept.name.trim().toLowerCase());
    if (!existing && !canManageDepartments) {
      toast.error(t("setup.no_department_permission"));
      return;
    }
    setSelectedStarterKeys((prev) =>
      prev.includes(dept.key) ? prev.filter((k) => k !== dept.key) : [...prev, dept.key]
    );
  };

  const addCustomDepartmentDraft = () => {
    if (!canManageDepartments) {
      toast.error(t("setup.no_department_permission"));
      return;
    }
    const trimmed = customDeptName.trim();
    if (!trimmed) return;
    const duplicateStarter = starterDepartments.some(
      (d) => d.name.trim().toLowerCase() === trimmed.toLowerCase()
    );
    const duplicateCustom = customDepts.some(
      (d) => d.name.trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (duplicateStarter || duplicateCustom) {
      toast.error(t("setup.duplicate_department"));
      return;
    }
    setCustomDepts((prev) => [
      ...prev,
      { draftId: `custom:${safeUUID()}`, name: trimmed, selected: true },
    ]);
    setCustomDeptName("");
  };

  const selectedSetupDepartments = useMemo(() => {
    const list: Array<{
      key: string;
      name: string;
      isCustom: boolean;
      existingId: string | null;
    }> = [];
    starterDepartments.forEach((dept) => {
      if (selectedStarterKeys.includes(dept.key)) {
        const existing = existingDeptByName.get(dept.name.trim().toLowerCase());
        list.push({
          key: dept.key,
          name: dept.name,
          isCustom: false,
          existingId: existing?.id ?? null,
        });
      }
    });
    customDepts.forEach((custom) => {
      if (custom.selected) {
        const existing = existingDeptByName.get(custom.name.trim().toLowerCase());
        list.push({
          key: custom.draftId,
          name: custom.name,
          isCustom: true,
          existingId: existing?.id ?? null,
        });
      }
    });
    return list;
  }, [starterDepartments, selectedStarterKeys, customDepts, existingDeptByName]);

  const proceedToSetupReports = () => {
    if (selectedSetupDepartments.length === 0) return;
    setDraftReportsByDept((prev) => {
      const next = { ...prev };
      starterDepartments.forEach((dept) => {
        if (selectedStarterKeys.includes(dept.key) && !next[dept.key]) {
          next[dept.key] = buildDraftsForStarter(dept);
        }
      });
      customDepts.forEach((custom) => {
        if (custom.selected && !next[custom.draftId]) {
          next[custom.draftId] = [];
        }
      });
      return next;
    });
    setActiveSetupDeptKey((prev) =>
      selectedSetupDepartments.some((d) => d.key === prev)
        ? prev
        : selectedSetupDepartments[0].key
    );
    setSetupStep("reports");
  };

  const toggleDraftIncluded = (deptKey: string, draftKey: string) => {
    setDraftReportsByDept((prev) => ({
      ...prev,
      [deptKey]: (prev[deptKey] ?? []).map((item) =>
        item.draftKey === draftKey ? { ...item, included: !item.included } : item
      ),
    }));
  };

  const toggleAllDraftsInDept = (deptKey: string, included: boolean) => {
    setDraftReportsByDept((prev) => ({
      ...prev,
      [deptKey]: (prev[deptKey] ?? []).map((item) => ({ ...item, included })),
    }));
  };

  const totalSelectedReportsInSetup = useMemo(
    () =>
      selectedSetupDepartments.reduce((sum, dept) => {
        const list = draftReportsByDept[dept.key] ?? [];
        return sum + list.filter((item) => item.included).length;
      }, 0),
    [selectedSetupDepartments, draftReportsByDept]
  );

  const openDraftEditor = (deptKey: string, existingDraft: DraftReportItem | null, existingDeptId: string | null) => {
    setReportDepartmentId(existingDeptId ?? undefined);
    setEditingDraftCtx({
      deptKey,
      draftKey: existingDraft ? existingDraft.draftKey : null,
    });
    if (existingDraft) {
      setReportToAdd({
        ...existingDraft,
        schedules: (existingDraft.schedules ?? []).map((s) => ({ ...s })),
      });
    } else {
      setReportToAdd({
        id: 0,
        name: "",
        text: "",
        checked: false,
        saved_brief_id: 0,
        source: getReportsTypes()[0],
        metric: "Count",
        metric_range_from: 0,
        metric_range_to: 100,
        archived: false,
        once_per: "day",
        timestamp: new Date().toString(),
        edit: true,
        start_at_day: "1",
        assigned_to: {
          all: { assigned: false, list: [] },
          person: { assigned: false, list: [] },
          department: { assigned: true, list: existingDeptId ? [existingDeptId] : [] },
        },
        day_time: "ongoing",
        schedules: [newSchedule()],
      });
    }
    setShowAddReport(true);
  };

  const saveDraftReportModal = () => {
    if (!editingDraftCtx) return;
    if (!reportToAdd.name.trim()) {
      toast.error(t("setup.report_name_required"));
      return;
    }
    const { deptKey, draftKey } = editingDraftCtx;
    if (draftKey) {
      setDraftReportsByDept((prev) => ({
        ...prev,
        [deptKey]: (prev[deptKey] ?? []).map((item) =>
          item.draftKey === draftKey
            ? {
                ...reportToAdd,
                name: reportToAdd.name.trim(),
                draftKey,
                included: true,
              }
            : item
        ),
      }));
    } else {
      const newKey = `custom:${safeUUID()}`;
      setDraftReportsByDept((prev) => ({
        ...prev,
        [deptKey]: [
          ...(prev[deptKey] ?? []),
          {
            ...reportToAdd,
            name: reportToAdd.name.trim(),
            draftKey: newKey,
            included: true,
          },
        ],
      }));
    }
    setEditingDraftCtx(null);
    setShowAddReport(false);
  };

  const submitStarterSetup = async () => {
    if (selectedSetupDepartments.length === 0) return;
    setSavingSetup(true);
    try {
      const payload = {
        departments: selectedSetupDepartments.map((dept) => ({
          departmentId: dept.existingId,
          name: dept.name,
          reports: (draftReportsByDept[dept.key] ?? [])
            .filter((item) => item.included)
            .map((item) => ({
              name: item.name,
              source: item.source,
              metric: item.metric ?? "No Metric",
              metric_range_from: item.metric_range_from ?? 0,
              metric_range_to: item.metric_range_to ?? 100,
              schedules: item.schedules ?? [],
            })),
        })),
      };
      const res = await fetch("/api/starter-library", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        const key = "errors." + data.error;
        toast.error(t.has(key as HasKey) ? tr(key) : t("setup.save_error"));
        setSavingSetup(false);
        return;
      }
      toast.success(
        t("setup.save_success", {
          departments: selectedSetupDepartments.length,
          reports: data.createdReports ?? totalSelectedReportsInSetup,
        })
      );
      setSetupOpen(false);
      setSetupDismissed(true);
      setReload((prev) => prev + 1);
    } catch {
      toast.error(t("setup.save_error"));
    } finally {
      setSavingSetup(false);
    }
  };

  const changeReports = (new_report: Report) => {
    const id = new_report.id;
    setReports((prev) => prev.map((report) => (report.id === id ? new_report : report)));
  };

  const saveReport = async (r: Report) => {
    try {
      const res = await fetch("/api/report", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(r),
      });
      if (res.status === 200) {
        setReports((prev) =>
          prev.map((report) => (report.id === r.id ? { ...r, edit: false } : report))
        );
        if (r.archived !== true) toast.success(t("toast_updated"));
        return true;
      }
      const data = await res.json();
      const key = "errors." + data.error;
      toast.error(t.has(key as HasKey) ? tr(key) : t("toast_save_error"));
    } catch {
      toast.error(t("toast_save_error"));
    }
    return false;
  };

  const addReport = async (new_report: Report) => {
    const res = await fetch("/api/report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...new_report, archived: false }),
    });
    if (res.status === 200) {
      toast.success(t("toast_added"));
      const json = await res.json();
      scrollToIdRef.current = `report_${json.id}`;
      setReload((prev) => prev + 1);
      setShowAddReport(false);
    } else {
      const data = await res.json();
      const key = "errors." + data.error;
      toast.error(t.has(key as HasKey) ? tr(key) : t("toast_add_error"));
    }
  };

  const deleteReport = async (target: Report | null) => {
    if (target === null) return;
    if (await saveReport(target)) {
      changeReports(target);
      setShowConfirmDelete(false);
      toast.success(t("toast_deleted"));
    }
  };

  const addShift = async () => {
    const shift_res = await fetch("/api/shift", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: `${formatTime12Hour(shiftFrom)} - ${formatTime12Hour(shiftTo)}`,
      }),
    });
    if (!shift_res.ok) {
      toast.error(t("toast_save_error"));
      return;
    }
    const shifts_res = await fetch("/api/shifts");
    if (shifts_res.ok) {
      setShifts(await shifts_res.json());
    }
    setShowAddShift(false);
    toast.success(
      t("shiftAdded", {
        name: `${formatTime12Hour(shiftFrom)} - ${formatTime12Hour(shiftTo)}`,
      })
    );
  };

  const formatPeriodText = (s: ReportSchedule) => {
    if (s.once_per === "day") return t("schedule_day");
    if (s.once_per === "week") {
      return t("schedule_week", {
        holder: "",
        days: weekDays
          .filter((_, i) => (s.weekday_mask ?? 0) & (1 << i))
          .map((day) => day.small)
          .join(", "),
      });
    }
    return t("schedule_month", { holder: "", day: s.month_day ?? "" });
  };

  const reportMatchesSearch = (report: Report) => {
    const q = reportSearch.trim().toLowerCase();
    if (!q) return true;
    return report.name.toLowerCase().includes(q) || report.source.toLowerCase().includes(q);
  };

  const toggleAll = (checked: boolean) => {
    setShowAssignedReport((prev: Report | null) => {
      if (!prev) return null;
      return {
        ...prev,
        assigned_to: {
          all: { assigned: checked, list: [] },
          person: {
            assigned: checked,
            list: checked ? leads.map((lead: User) => String(lead.id)) : [],
          },
          department: {
            assigned: checked,
            list: checked ? departments.map((department: Department) => String(department.id)) : [],
          },
        },
      };
    });
  };

  const assignReport = (report: Report | null) => {
    if (!report) return;
    setReports((prev) => prev.map((r) => (r.id === report.id ? report : r)));
    saveReport(report);
    setShowAssigned(false);
  };

  const openNewReportForDepartment = (dep: Department) => {
    if (!canEditReports) {
      toast.error(t("no_permission"));
      return;
    }
    setEditingDraftCtx(null);
    setReportDepartmentId(dep.id);
    setReportToAdd({
      id: 0,
      name: "",
      text: "",
      checked: false,
      saved_brief_id: 0,
      source: getReportsTypes()[0],
      metric: "No Metric",
      metric_range_from: 0,
      metric_range_to: 100,
      archived: false,
      once_per: "day",
      timestamp: new Date().toString(),
      edit: true,
      start_at_day: "1",
      department_id: undefined,
      schedules: [newSchedule()],
      assigned_to: {
        all: { assigned: false, list: [] },
        person: { assigned: false, list: [] },
        department: { assigned: true, list: [dep.id] },
      },
      day_time: "ongoing",
    });
    setShowAddReport(true);
  };

  const openEditReport = (r: Report, depId: string) => {
    if (!canEditReports) {
      toast.error(t("no_permission"));
      return;
    }
    setEditingDraftCtx(null);
    setReportDepartmentId(depId);
    setReportToAdd({
      ...r,
      schedules: (r.schedules ?? []).map((s) => ({ ...s })),
    });
    setShowAddReport(true);
  };

  const activeSetupDept =
    selectedSetupDepartments.find((d) => d.key === activeSetupDeptKey) ??
    selectedSetupDepartments[0] ??
    null;

  const activeSetupDrafts = activeSetupDept
    ? draftReportsByDept[activeSetupDept.key] ?? []
    : [];

  return (
    <div className={styles.page}>
      <PageHeader
        title={t("page_title")}
        subtitle={t("page_subtitle")}
        badge={
          activeReports.length > 0
            ? t("reports_count_badge", { count: activeReports.length })
            : undefined
        }
        badgeTone="brand"
        controls={
          <div className={styles.headerControls}>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setShowAboutModal(true)}
            >
              <InfoIcon />
              <span>{t("about_reports")}</span>
            </Button>
            {canEditReports && !showSetupView && (
              <Button variant="primary" size="sm" onClick={openStarterWizard}>
                <SparklesIcon />
                <span>{t("setup.open_button")}</span>
              </Button>
            )}
          </div>
        }
      />

      {loading ? (
        <Loader />
      ) : showSetupView ? (
        <Card className={styles.setupCard}>
          <div className={styles.setupHeader}>
            <div className={styles.setupTitleBlock}>
              <div className={styles.setupStepBadge}>
                <Badge tone="brand">
                  {setupStep === "departments"
                    ? t("setup.step_1_badge")
                    : t("setup.step_2_badge")}
                </Badge>
                {isCompanyEmpty && (
                  <Badge tone="neutral">{t("setup.new_company_badge")}</Badge>
                )}
              </div>
              <h2 className={styles.setupTitle}>
                {setupStep === "departments"
                  ? t("setup.step_1_title")
                  : t("setup.step_2_title")}
              </h2>
              <p className={styles.setupSubtitle}>
                {setupStep === "departments"
                  ? t("setup.step_1_subtitle")
                  : t("setup.step_2_subtitle")}
              </p>
            </div>
            {!isCompanyEmpty && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSetupOpen(false);
                  setSetupDismissed(true);
                }}
              >
                {t("cancel")}
              </Button>
            )}
          </div>

          {!canManageDepartments && (
            <div className={styles.permissionNotice}>
              {t("setup.no_department_permission")}
            </div>
          )}

          {setupStep === "departments" ? (
            <>
              <div className={styles.deptGrid}>
                {starterDepartments.map((dept) => {
                  const selected = selectedStarterKeys.includes(dept.key);
                  const existing = existingDeptByName.get(dept.name.trim().toLowerCase());
                  const blocked = !existing && !canManageDepartments;
                  return (
                    <button
                      key={dept.key}
                      type="button"
                      disabled={blocked}
                      onClick={() => toggleStarterDepartment(dept)}
                      className={`${styles.deptPickCard} ${
                        selected ? styles.deptPickCardSelected : ""
                      }`}
                    >
                      <div className={styles.deptPickTop}>
                        <div className={styles.deptPickTitleRow}>
                          <span
                            className={`${styles.checkboxBox} ${
                              selected ? styles.checkboxBoxChecked : ""
                            }`}
                          >
                            {selected && <CheckIcon />}
                          </span>
                          <span className={styles.deptPickName}>{dept.name}</span>
                        </div>
                        {existing && (
                          <Badge tone="success">{t("setup.already_added")}</Badge>
                        )}
                      </div>
                      <p className={styles.deptPickDesc}>{dept.description}</p>
                      <div className={styles.deptPickFooter}>
                        <Badge tone={selected ? "brand" : "neutral"}>
                          {t("setup.suggested_count", { count: dept.reports.length })}
                        </Badge>
                      </div>
                    </button>
                  );
                })}

                <div className={styles.customDeptCard}>
                  <button
                    type="button"
                    className={styles.customDeptTrigger}
                    onClick={() => setCustomDeptInputOpen((prev) => !prev)}
                  >
                    <PlusIcon />
                    <span>{t("setup.create_own_title")}</span>
                  </button>
                  <p className={styles.deptPickDesc}>{t("setup.create_own_subtitle")}</p>
                  {(customDeptInputOpen || customDepts.length > 0) && (
                    <div className={styles.customDeptRow}>
                      <Input
                        value={customDeptName}
                        placeholder={t("setup.create_own_placeholder")}
                        onChange={(e) => setCustomDeptName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            addCustomDepartmentDraft();
                          }
                        }}
                      />
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={!canManageDepartments || !customDeptName.trim()}
                        onClick={addCustomDepartmentDraft}
                      >
                        {t("setup.add_custom_btn")}
                      </Button>
                    </div>
                  )}
                  {customDepts.length > 0 && (
                    <div className={styles.customDeptChips}>
                      {customDepts.map((custom) => (
                        <span key={custom.draftId} className={styles.customDeptChip}>
                          <span>{custom.name}</span>
                          <button
                            type="button"
                            className={styles.chipRemoveBtn}
                            aria-label={t("remove_slot")}
                            onClick={() =>
                              setCustomDepts((prev) =>
                                prev.filter((item) => item.draftId !== custom.draftId)
                              )
                            }
                          >
                            <CloseIcon />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className={styles.setupFooter}>
                <span className={styles.cellText}>
                  {t("setup.selected_departments_count", {
                    count: selectedSetupDepartments.length,
                  })}
                </span>
                <div className={styles.setupActionsBar}>
                  {departments.length > 0 && (
                    <Button
                      variant="ghost"
                      size="md"
                      onClick={() => {
                        setSetupOpen(false);
                        setSetupDismissed(true);
                      }}
                    >
                      {t("setup.skip_to_reports")}
                    </Button>
                  )}
                  <Button
                    variant="primary"
                    size="md"
                    disabled={selectedSetupDepartments.length === 0}
                    onClick={proceedToSetupReports}
                  >
                    {t("setup.continue_btn")}
                  </Button>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className={styles.setupSplit}>
                <div className={styles.setupSidebar}>
                  {selectedSetupDepartments.map((dept) => {
                    const list = draftReportsByDept[dept.key] ?? [];
                    const chosen = list.filter((item) => item.included).length;
                    const active = activeSetupDept?.key === dept.key;
                    return (
                      <button
                        key={dept.key}
                        type="button"
                        onClick={() => setActiveSetupDeptKey(dept.key)}
                        className={`${styles.setupDeptBtn} ${
                          active ? styles.setupDeptBtnActive : ""
                        }`}
                      >
                        <span className={styles.setupDeptBtnName}>{dept.name}</span>
                        <span className={styles.setupDeptMeta}>
                          {chosen}/{list.length}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {activeSetupDept && (
                  <div className={styles.setupMain}>
                    <div className={styles.setupDeptPanelHeader}>
                      <div className={styles.departmentTitleGroup}>
                        <h3 className={styles.departmentTitle}>{activeSetupDept.name}</h3>
                        <Badge tone={activeSetupDept.isCustom ? "purple" : "brand"}>
                          {activeSetupDept.isCustom
                            ? t("setup.custom_badge")
                            : t("setup.starter_badge")}
                        </Badge>
                      </div>
                      <div className={styles.setupActionsBar}>
                        {activeSetupDrafts.length > 0 && (
                          <>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => toggleAllDraftsInDept(activeSetupDept.key, true)}
                            >
                              {t("setup.select_all")}
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => toggleAllDraftsInDept(activeSetupDept.key, false)}
                            >
                              {t("setup.deselect_all")}
                            </Button>
                          </>
                        )}
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() =>
                            openDraftEditor(
                              activeSetupDept.key,
                              null,
                              activeSetupDept.existingId
                            )
                          }
                        >
                          <PlusIcon />
                          <span>{t("setup.add_from_scratch")}</span>
                        </Button>
                      </div>
                    </div>

                    {activeSetupDrafts.length === 0 ? (
                      <Card className={styles.emptyDepartment}>
                        <span>{t("setup.custom_empty_hint")}</span>
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() =>
                            openDraftEditor(
                              activeSetupDept.key,
                              null,
                              activeSetupDept.existingId
                            )
                          }
                        >
                          <PlusIcon />
                          <span>{t("add_report")}</span>
                        </Button>
                      </Card>
                    ) : (
                      <div className={styles.setupReportList}>
                        {activeSetupDrafts.map((item) => (
                          <div
                            key={item.draftKey}
                            className={`${styles.setupReportRow} ${
                              !item.included ? styles.setupReportRowExcluded : ""
                            }`}
                          >
                            <div
                              className={styles.setupReportLeft}
                              onClick={() =>
                                toggleDraftIncluded(activeSetupDept.key, item.draftKey)
                              }
                            >
                              <span
                                className={`${styles.checkboxBox} ${
                                  item.included ? styles.checkboxBoxChecked : ""
                                }`}
                              >
                                {item.included && <CheckIcon />}
                              </span>
                              <div className={styles.setupReportInfo}>
                                <span className={styles.setupReportTitle}>{item.name}</span>
                                <div className={styles.setupReportPills}>
                                  <Badge tone="neutral">{item.source}</Badge>
                                  <Badge tone="brand">
                                    {metricLabels[item.metric ?? "No Metric"] ?? item.metric}
                                  </Badge>
                                  {item.schedules?.map((slot) => (
                                    <Badge key={slot.slot_key} tone="neutral">
                                      {formatPeriodText(slot)} · {tr("day_time_" + slot.day_time)}
                                      {slot.check_before
                                        ? ` · ${t("before_time", { time: slot.check_before })}`
                                        : ""}
                                    </Badge>
                                  ))}
                                </div>
                              </div>
                            </div>
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() =>
                                openDraftEditor(
                                  activeSetupDept.key,
                                  item,
                                  activeSetupDept.existingId
                                )
                              }
                            >
                              {t("edit")}
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className={styles.setupFooter}>
                <Button
                  variant="secondary"
                  size="md"
                  disabled={savingSetup}
                  onClick={() => setSetupStep("departments")}
                >
                  {t("setup.back_btn")}
                </Button>
                <div className={styles.setupActionsBar}>
                  <span className={styles.cellText}>
                    {t("setup.summary_ready", {
                      departments: selectedSetupDepartments.length,
                      reports: totalSelectedReportsInSetup,
                    })}
                  </span>
                  <Button
                    variant="primary"
                    size="md"
                    disabled={savingSetup || selectedSetupDepartments.length === 0}
                    onClick={submitStarterSetup}
                  >
                    {savingSetup ? t("setup.saving_btn") : t("setup.finish_btn")}
                  </Button>
                </div>
              </div>
            </>
          )}
        </Card>
      ) : (
        <>
          <div className={styles.toolbar}>
            <div className={styles.searchWrap}>
              <span className={styles.searchIcon}>
                <SearchIcon />
              </span>
              <input
                type="text"
                className={styles.searchInput}
                placeholder={t("search_placeholder")}
                value={reportSearch}
                onChange={(e) => setReportSearch(e.target.value)}
              />
            </div>
            <div className={styles.summaryBadges}>
              <Badge tone="neutral">
                {t("departments_count_badge", { count: departments.length })}
              </Badge>
            </div>
          </div>

          {departments.length === 0 ? (
            <Card className={styles.emptyDepartment}>
              <span>{t("setup.empty_company_readonly")}</span>
              {canEditReports && (
                <Button variant="primary" size="sm" onClick={openStarterWizard}>
                  <SparklesIcon />
                  <span>{t("setup.open_button")}</span>
                </Button>
              )}
            </Card>
          ) : (
            <div className={styles.departmentList}>
              {departments.map((dep: Department) => {
                const depReports = reports.filter(
                  (r: Report) =>
                    !r.archived &&
                    ((r.assigned_to.department.assigned === true &&
                      r.assigned_to.department.list.indexOf(dep.id) !== -1) ||
                      r.assigned_to.all.assigned === true)
                );
                const visibleReports = depReports.filter(reportMatchesSearch);
                const isYourDept = user?.department === dep.name;

                return (
                  <Card
                    key={`reports_department_${dep.id}`}
                    className={styles.departmentCard}
                  >
                    <div className={styles.departmentHeader}>
                      <div className={styles.departmentTitleGroup}>
                        <h2 className={styles.departmentTitle}>{dep.name}</h2>
                        {isYourDept && <Badge tone="brand">{t("your_department")}</Badge>}
                        <Badge tone="neutral">{depReports.length}</Badge>
                      </div>
                      <div className={styles.departmentActions}>
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() => openNewReportForDepartment(dep)}
                        >
                          <PlusIcon />
                          <span>{t("add_report")}</span>
                        </Button>
                      </div>
                    </div>

                    {depReports.length === 0 ? (
                      <div className={styles.emptyDepartment}>
                        <span>{t("no_reports")}</span>
                      </div>
                    ) : visibleReports.length === 0 ? (
                      <div className={styles.emptyDepartment}>
                        <span>{t("no_search_matches")}</span>
                      </div>
                    ) : (
                      <div className={styles.tableScroll}>
                        <div className={styles.tableHeader}>
                          <span className={styles.overline}>{t("col_report")}</span>
                          <span className={styles.overline}>{t("col_source")}</span>
                          <span className={styles.overline}>{t("col_metric")}</span>
                          <span className={styles.overline}>{t("col_period")}</span>
                          <span className={styles.overline}>{t("col_day_time")}</span>
                          <span className={styles.overline}>{t("col_default_holder")}</span>
                          <span className={styles.overline} />
                        </div>

                        {visibleReports.map((r: Report) => (
                          <div
                            key={`report_${r.id}`}
                            id={`report_${r.id}`}
                            className={styles.tableRow}
                          >
                            <div>
                              <span className={styles.cellLabelMobile}>{t("col_report")}</span>
                              <div className={styles.reportName}>{r.name}</div>
                            </div>

                            <div>
                              <span className={styles.cellLabelMobile}>{t("col_source")}</span>
                              <Badge tone="neutral">{r.source}</Badge>
                            </div>

                            <div>
                              <span className={styles.cellLabelMobile}>{t("col_metric")}</span>
                              <div className={styles.cellText}>
                                {r.metric ? metricLabels[r.metric] ?? r.metric : ""}
                                {r.metric === "Metric" && (
                                  <span className={styles.metricMeta}>
                                    {t("metric_range", {
                                      from: r.metric_range_from ?? "",
                                      to: r.metric_range_to ?? "",
                                    })}
                                  </span>
                                )}
                              </div>
                            </div>

                            <div>
                              <span className={styles.cellLabelMobile}>{t("col_period")}</span>
                              <div className={styles.scheduleStack}>
                                {(r.schedules ?? []).map((s) => (
                                  <div key={s.slot_key} className={styles.scheduleEntry}>
                                    <span>{formatPeriodText(s)}</span>
                                  </div>
                                ))}
                              </div>
                            </div>

                            <div>
                              <span className={styles.cellLabelMobile}>{t("col_day_time")}</span>
                              <div className={styles.scheduleStack}>
                                {(r.schedules ?? []).map((s) => {
                                  const shiftName =
                                    s.shift_id !== null
                                      ? shifts.find((sh) => Number(sh.id) === s.shift_id)?.name
                                      : null;
                                  return (
                                    <div key={s.slot_key} className={styles.scheduleEntry}>
                                      <span className={styles.dayTimeText}>
                                        {tr("day_time_" + s.day_time)}
                                      </span>
                                      {shiftName && (
                                        <span className={styles.scheduleSubtext}>{shiftName}</span>
                                      )}
                                      {s.check_before && (
                                        <span className={styles.scheduleSubtext}>
                                          {t("before_time", { time: s.check_before })}
                                        </span>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>

                            <div>
                              <span className={styles.cellLabelMobile}>
                                {t("col_default_holder")}
                              </span>
                              <div className={styles.scheduleStack}>
                                {(r.schedules ?? []).map((s) => {
                                  const holderName = s.holder_id
                                    ? allUsers.find((lead) => lead.id === s.holder_id)?.name
                                    : null;
                                  return (
                                    <div key={s.slot_key} className={styles.scheduleEntry}>
                                      <span>{holderName || "—"}</span>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>

                            <div className={styles.rowActions}>
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => openEditReport(r, dep.id)}
                              >
                                {t("edit")}
                              </Button>
                              <Button
                                variant="danger"
                                size="sm"
                                onClick={() => {
                                  if (!canEditReports) {
                                    toast.error(t("no_permission"));
                                    return;
                                  }
                                  setReportToDelete({ ...r, archived: true });
                                  setShowConfirmDelete(true);
                                }}
                              >
                                {t("delete")}
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>
                );
              })}
            </div>
          )}
        </>
      )}

      <Modal
        open={showAddReport}
        onClose={() => {
          setShowAddReport(false);
          setEditingDraftCtx(null);
        }}
        title={t(reportToAdd.id === 0 && !editingDraftCtx?.draftKey ? "add_title" : "edit_title")}
        footer={
          <div className={styles.modalFooter}>
            <Button
              variant="secondary"
              size="md"
              onClick={() => {
                setShowAddReport(false);
                setEditingDraftCtx(null);
              }}
            >
              {t("cancel")}
            </Button>
            <Button
              variant="primary"
              size="md"
              onClick={async () => {
                if (editingDraftCtx) {
                  saveDraftReportModal();
                  return;
                }
                if (reportToAdd.id === 0) {
                  await addReport(reportToAdd);
                } else if (await saveReport(reportToAdd)) {
                  setShowAddReport(false);
                }
              }}
            >
              {t(reportToAdd.id === 0 && !editingDraftCtx ? "add_report" : "save")}
            </Button>
          </div>
        }
      >
        <div className={styles.modalForm}>
          <Field label={t("field_name")}>
            <Input
              type="text"
              placeholder={t("placeholder_report_name")}
              value={reportToAdd.name}
              onChange={(e) => setReportToAdd({ ...reportToAdd, name: e.target.value })}
            />
          </Field>

          <div className={styles.formRowTwo}>
            <Field label={t("field_source")}>
              <Select
                value={reportToAdd.source}
                onChange={(e) => setReportToAdd({ ...reportToAdd, source: e.target.value })}
              >
                {getReportsTypes().map((report_type: string) => (
                  <option key={`report_type_option_${report_type}`} value={report_type}>
                    {report_type}
                  </option>
                ))}
              </Select>
            </Field>

            <Field label={t("field_metric")}>
              <Select
                value={reportToAdd.metric ?? "No Metric"}
                onChange={(e) => {
                  setReportToAdd({ ...reportToAdd, metric: e.target.value });
                }}
              >
                <option value="No Metric">{t("metric_none")}</option>
                <option value="Count">{t("metric_count")}</option>
                <option value="Metric">{t("metric_metric")}</option>
                <option value="Yes/No">{t("metric_yes_no")}</option>
                <option value="Free-text">{t("metric_free_text")}</option>
                <option value="Image">{t("metric_image")}</option>
              </Select>
            </Field>
          </div>

          {reportToAdd.metric === "Metric" && (
            <div className={styles.metricRangeGrid}>
              <Field label={t("from")}>
                <Input
                  type="number"
                  value={reportToAdd.metric_range_from ?? 0}
                  onChange={(e) =>
                    setReportToAdd({
                      ...reportToAdd,
                      metric_range_from: Number(e.target.value),
                    })
                  }
                />
              </Field>
              <Field label={t("to")}>
                <Input
                  type="number"
                  value={reportToAdd.metric_range_to ?? 100}
                  onChange={(e) =>
                    setReportToAdd({
                      ...reportToAdd,
                      metric_range_to: Number(e.target.value),
                    })
                  }
                />
              </Field>
            </div>
          )}

          <div className={styles.slotsSection}>
            {(reportToAdd.schedules ?? []).map((slot, index) => {
              const schedules = reportToAdd.schedules ?? [];
              const updateSlot = (values: Partial<ReportSchedule>) => {
                setReportToAdd({
                  ...reportToAdd,
                  schedules: schedules.map((item, idx) =>
                    item.slot_key === slot.slot_key
                      ? { ...item, ...values, position: idx + 1 }
                      : { ...item, position: idx + 1 }
                  ),
                });
              };

              return (
                <div key={slot.slot_key} className={styles.slotCard}>
                  {schedules.length > 1 && (
                    <div className={styles.slotCardHeader}>
                      <span className={styles.overline}>
                        {t("slot_title", { number: index + 1 })}
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setReportToAdd({
                            ...reportToAdd,
                            schedules: schedules
                              .filter((s) => s.slot_key !== slot.slot_key)
                              .map((s, idx) => ({ ...s, position: idx + 1 })),
                          })
                        }
                      >
                        {t("remove_slot")}
                      </Button>
                    </div>
                  )}

                  <div className={styles.slotGrid}>
                    <Field label={t("field_period")}>
                      <Select
                        value={slot.once_per}
                        onChange={(e) =>
                          updateSlot({
                            once_per: e.target.value as ReportSchedule["once_per"],
                            weekday_mask: e.target.value === "week" ? 1 : null,
                            month_day: e.target.value === "month" ? 1 : null,
                          })
                        }
                      >
                        <option value="day">{t("period_day")}</option>
                        <option value="week">{t("period_week")}</option>
                        <option value="month">{t("period_month")}</option>
                      </Select>
                      {slot.once_per === "week" && (
                        <div className={styles.weekdayRow}>
                          {weekDays.map((day, i) => {
                            const active = Boolean((slot.weekday_mask ?? 0) & (1 << i));
                            return (
                              <button
                                key={i}
                                type="button"
                                onClick={() =>
                                  updateSlot({
                                    weekday_mask: active
                                      ? (slot.weekday_mask ?? 0) & ~(1 << i)
                                      : (slot.weekday_mask ?? 0) | (1 << i),
                                  })
                                }
                                className={`${styles.weekdayPill} ${
                                  active ? styles.weekdayPillActive : ""
                                }`}
                              >
                                {day.small}
                              </button>
                            );
                          })}
                        </div>
                      )}
                      {slot.once_per === "month" && (
                        <Select
                          value={slot.month_day ?? 1}
                          onChange={(e) => updateSlot({ month_day: Number(e.target.value) })}
                        >
                          {Array.from({ length: 31 }, (_, i) => (
                            <option key={i} value={i + 1}>
                              {i + 1}
                            </option>
                          ))}
                        </Select>
                      )}
                    </Field>

                    <Field label={t("field_day_time")}>
                      <Select
                        value={slot.day_time}
                        onChange={(e) => updateSlot({ day_time: e.target.value })}
                      >
                        <option value="opening">{t("day_time_opening")}</option>
                        <option value="midday">{t("day_time_midday")}</option>
                        <option value="closing">{t("day_time_closing")}</option>
                        <option value="ongoing">{t("day_time_ongoing")}</option>
                      </Select>
                    </Field>

                    <div className={styles.slotsSection}>
                      <div className={styles.shiftLabelRow}>
                        <span className={styles.overline}>{t("field_shift")}</span>
                        <button
                          type="button"
                          className={styles.inlineActionBtn}
                          onClick={() => setShowAddShift(true)}
                        >
                          {t("add_shift")}
                        </button>
                      </div>
                      <Select
                        value={slot.shift_id ?? ""}
                        onChange={(e) =>
                          updateSlot({
                            shift_id: e.target.value ? Number(e.target.value) : null,
                          })
                        }
                      >
                        <option value="">{t("any_shift")}</option>
                        {sortShifts(shifts.filter((shift) => !shift.archived)).map((shift) => (
                          <option key={shift.id} value={shift.id}>
                            {shift.name}
                          </option>
                        ))}
                      </Select>
                    </div>

                    <Field label={t("field_employee")}>
                      <Select
                        value={slot.holder_id ?? ""}
                        onChange={(e) =>
                          updateSlot({ holder_id: e.target.value || null })
                        }
                      >
                        <option value="">{t("any_employee")}</option>
                        {leads
                          .filter(
                            (lead) =>
                              Boolean(reportDepartmentId) &&
                              lead.department_id === reportDepartmentId
                          )
                          .map((lead) => (
                            <option key={lead.id} value={lead.id}>
                              {lead.name}
                            </option>
                          ))}
                      </Select>
                    </Field>

                    <Field label={t("check_before")}>
                      <Select
                        value={slot.check_before ?? ""}
                        onChange={(e) =>
                          updateSlot({ check_before: e.target.value || null })
                        }
                      >
                        <option value="">-</option>
                        {CHECK_BEFORE_HOURS.map((hour) => (
                          <option key={hour} value={hour}>
                            {hour}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  </div>
                </div>
              );
            })}

            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                setReportToAdd({
                  ...reportToAdd,
                  schedules: [
                    ...(reportToAdd.schedules ?? []),
                    {
                      ...newSchedule(),
                      position: (reportToAdd.schedules?.length ?? 0) + 1,
                    },
                  ],
                })
              }
            >
              <PlusIcon />
              <span>{t("add_slot")}</span>
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={showAddShift}
        onClose={() => setShowAddShift(false)}
        title={t("addTitle")}
        footer={
          <div className={styles.modalFooter}>
            <Button variant="secondary" size="md" onClick={() => setShowAddShift(false)}>
              {t("cancel")}
            </Button>
            <Button variant="primary" size="md" onClick={addShift}>
              {t("confirm")}
            </Button>
          </div>
        }
      >
        <div className={styles.formRowTwo}>
          <Field label={t("from")}>
            <Input
              type="time"
              value={shiftFrom}
              onChange={(e) => setShiftFrom(e.target.value)}
              required
            />
          </Field>
          <Field label={t("to")}>
            <Input
              type="time"
              value={shiftTo}
              onChange={(e) => setShiftTo(e.target.value)}
              required
            />
          </Field>
        </div>
      </Modal>

      <Modal
        open={showConfirmDelete}
        onClose={() => setShowConfirmDelete(false)}
        title={t("confirm_delete_title")}
        footer={
          <div className={styles.modalFooter}>
            <Button
              variant="secondary"
              size="md"
              onClick={() => setShowConfirmDelete(false)}
            >
              {t("cancel")}
            </Button>
            <Button
              variant="danger"
              size="md"
              onClick={() => deleteReport(reportToDelete)}
            >
              {t("delete_report")}
            </Button>
          </div>
        }
      >
        <div className={styles.confirmBody}>
          <p>{t.rich("delete_warning", { strong: (chunks) => <strong>{chunks}</strong> })}</p>
          <p>{t("delete_hidden")}</p>
        </div>
      </Modal>

      <Modal
        open={showAboutModal}
        onClose={() => setShowAboutModal(false)}
        title={t("about_reports")}
        footer={
          <div className={styles.modalFooter}>
            <Button variant="primary" size="md" onClick={() => setShowAboutModal(false)}>
              {t("confirm")}
            </Button>
          </div>
        }
      >
        <ul className={styles.aboutList}>
          <li>{t("about_1")}</li>
          <li>{t("about_2")}</li>
          <li>{t("about_3")}</li>
          <li>{t("about_4")}</li>
          <li>{t("about_5")}</li>
        </ul>
      </Modal>

      {REPORTS_LEGACY_UI.showAssignModal && showAssigned && (
        <Modal
          open={showAssigned}
          onClose={() => setShowAssigned(false)}
          title={t("assign_title", { name: showAssignedReport?.name ?? "" })}
          footer={
            <div className={styles.modalFooter}>
              <Button variant="secondary" size="md" onClick={() => setShowAssigned(false)}>
                {t("cancel")}
              </Button>
              <Button
                variant="primary"
                size="md"
                onClick={() => assignReport(showAssignedReport)}
              >
                {t("assign_report")}
              </Button>
            </div>
          }
        >
          <div className={styles.modalForm}>
            <label>
              <input
                type="checkbox"
                checked={Boolean(showAssignedReport?.assigned_to?.all?.assigned)}
                onChange={(e) => toggleAll(e.currentTarget.checked)}
              />{" "}
              {t("all_leads")}
            </label>
          </div>
        </Modal>
      )}
    </div>
  );
}
