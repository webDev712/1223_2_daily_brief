"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Department, Report, ReportSchedule, Shift } from "@/lib/types";
import getReportsTypes, { getWeekDays } from "@/lib/config";
import { defaultStarterShift, starterShifts } from "@/lib/starterShifts";
import { safeUUID } from "@/lib/uuid";
import type { StarterDepartmentTemplate } from "@/lib/starterLibrary";
import { Badge, Button, Card, Field, Input, Modal, Select } from "@/app/src/ui";
import Loader from "@/app/src/components/Loader";
import { useTextTranslations } from "@/app/src/hooks/useTextTranslations";
import { sortShifts } from "../settings/page";
import styles from "./StarterReportsWizard.module.css";

interface CustomDeptDraft {
  draftId: string;
  name: string;
  selected: boolean;
}

type DraftSchedule = ReportSchedule & { starterShift?: string };
interface DraftReport extends Report {
  schedules?: DraftSchedule[];
}

interface DraftReportItem extends DraftReport {
  draftKey: string;
  included: boolean;
}

interface StarterReportsWizardProps {
  departments: Department[];
  shifts: Shift[];
  isCompanyEmpty: boolean;
  canManageDepartments: boolean;
  onCancel?: () => void;
  onCompleted: () => void;
}

type HasKey = Parameters<ReturnType<typeof useTranslations<"Reports">>["has"]>[0];

const CHECK_BEFORE_HOURS = Array.from(
  { length: 24 },
  (_, h) => `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`
);

const METRIC_OPTIONS = [
  "No Metric",
  "Count",
  "Metric",
  "Yes/No",
  "Free-text",
  "Image",
] as const;

const DAY_TIME_OPTIONS = ["opening", "midday", "closing", "ongoing"] as const;

const createSchedule = (): ReportSchedule => ({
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

const createBlankReport = (): Report => ({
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
  timestamp: "",
  edit: true,
  start_at_day: "1",
  assigned_to: {
    all: { assigned: false, list: [] },
    person: { assigned: false, list: [] },
    department: { assigned: true, list: [] },
  },
  day_time: "ongoing",
  schedules: [createSchedule()],
});

function CheckIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <path
        d="M2.5 6.2L4.9 8.6L9.5 3.8"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <path
        d="M7 2.5V11.5M2.5 7H11.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <path
        d="M3 3L9 9M9 3L3 9"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function SparklesIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M8 1.5L9.4 5.6L13.5 7L9.4 8.4L8 12.5L6.6 8.4L2.5 7L6.6 5.6L8 1.5Z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function StarterReportsWizard({
  departments,
  shifts,
  isCompanyEmpty,
  canManageDepartments,
  onCancel,
  onCompleted,
}: StarterReportsWizardProps) {
  const t = useTranslations("Reports");
  const tr = (key: string) => t(key as Parameters<typeof t>[0]);

  const [loadingTemplates, setLoadingTemplates] = useState(true);
  const [starterDepartments, setStarterDepartments] = useState<StarterDepartmentTemplate[]>([]);
  const [setupStep, setSetupStep] = useState<"departments" | "reports">("departments");
  const [selectedStarterKeys, setSelectedStarterKeys] = useState<string[]>([]);
  const [customDepts, setCustomDepts] = useState<CustomDeptDraft[]>([]);
  const [customDeptInputOpen, setCustomDeptInputOpen] = useState(false);
  const [customDeptName, setCustomDeptName] = useState("");
  const [draftReportsByDept, setDraftReportsByDept] = useState<Record<string, DraftReportItem[]>>({});
  const [shiftsByDept, setShiftsByDept] = useState<Record<string, string[]>>({});
  const [activeSetupDeptKey, setActiveSetupDeptKey] = useState("");
  const [savingSetup, setSavingSetup] = useState(false);

  const [editingDraftCtx, setEditingDraftCtx] = useState<{
    deptKey: string;
    draftKey: string | null;
  } | null>(null);
  const [draftModalOpen, setDraftModalOpen] = useState(false);
  const [draftForm, setDraftForm] = useState<DraftReport>(createBlankReport);

  useEffect(() => {
    let cancelled = false;
    async function loadStarterLibrary() {
      setLoadingTemplates(true);
      try {
        const res = await fetch("/api/starter-library");
        if (res.ok) {
          const data = await res.json();
          if (!cancelled) {
            setStarterDepartments(Array.isArray(data?.departments) ? data.departments : []);
          }
        }
      } catch {
      } finally {
        if (!cancelled) {
          setLoadingTemplates(false);
        }
      }
    }
    loadStarterLibrary();
    return () => {
      cancelled = true;
    };
  }, []);

  const weekDays = useMemo(
    () =>
      getWeekDays().map((d: { full: string; small: string }) => ({
        full: t.has(`weekday_full_${d.full}` as HasKey)
          ? t(`weekday_full_${d.full}` as Parameters<typeof t>[0])
          : d.full,
        small: t.has(`weekday_small_${d.small}` as HasKey)
          ? t(`weekday_small_${d.small}` as Parameters<typeof t>[0])
          : d.small,
      })),
    [t]
  );

  const metricLabels: Record<string, string> = {
    "No Metric": t("metric_none"),
    Count: t("metric_count"),
    Metric: t("metric_metric"),
    "Yes/No": t("metric_yes_no"),
    "Free-text": t("metric_free_text"),
    Image: t("metric_image"),
  };

  const existingDeptByName = useMemo(() => {
    const map = new Map<string, Department>();
    departments.forEach((d) => {
      map.set(d.name.trim().toLowerCase(), d);
    });
    return map;
  }, [departments]);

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

  const toggleStarterDepartment = (dept: StarterDepartmentTemplate) => {
    const existing = existingDeptByName.get(dept.name.trim().toLowerCase());
    if (existing) return;
    if (!canManageDepartments) {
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
    const duplicateExisting = existingDeptByName.has(trimmed.toLowerCase());
    if (duplicateStarter || duplicateCustom || duplicateExisting) {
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

  const activeSetupDept = useMemo(
    () =>
      selectedSetupDepartments.find((d) => d.key === activeSetupDeptKey) ??
      selectedSetupDepartments[0] ??
      null,
    [selectedSetupDepartments, activeSetupDeptKey]
  );

  const editingDeptExistingId = useMemo(() => {
    if (!editingDraftCtx) return null;
    const matched = selectedSetupDepartments.find((d) => d.key === editingDraftCtx.deptKey);
    return matched?.existingId ?? null;
  }, [editingDraftCtx, selectedSetupDepartments]);

  const sortedActiveShifts = useMemo(() => {
    const active = sortShifts(shifts.filter((shift) => !shift.archived));
    if (editingDeptExistingId) {
      return active.filter(
        (shift) => !shift.department_id || String(shift.department_id) === String(editingDeptExistingId)
      );
    }
    return active.filter((shift) => !shift.department_id);
  }, [shifts, editingDeptExistingId]);

  const activeSetupDrafts = activeSetupDept
    ? draftReportsByDept[activeSetupDept.key] ?? []
    : [];

  const translatableTexts = useMemo(() => {
    const items: string[] = [];
    for (const dept of starterDepartments) {
      if (dept.name) items.push(dept.name);
      if (dept.description) items.push(dept.description);
      for (const tpl of dept.reports) {
        if (tpl.name) items.push(tpl.name);
      }
    }
    for (const custom of customDepts) {
      if (custom.name) items.push(custom.name);
    }
    for (const list of Object.values(draftReportsByDept)) {
      for (const item of list) {
        if (item.name) items.push(item.name);
      }
    }
    return items;
  }, [starterDepartments, customDepts, draftReportsByDept]);
  const trText = useTextTranslations(translatableTexts);

  const selectedShifts = (key: string) => shiftsByDept[key] ?? [defaultStarterShift];
  const activeShifts = activeSetupDept ? selectedShifts(activeSetupDept.key) : [];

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

  const formatPeriodText = (slot: ReportSchedule): string => {
    if (slot.once_per === "week") {
      const days = weekDays
        .filter((_: { full: string; small: string }, idx: number) => Boolean((slot.weekday_mask ?? 0) & (1 << idx)))
        .map((day: { full: string; small: string }) => day.small)
        .join(" · ");
      return t("schedule_week", { holder: "", days });
    }
    if (slot.once_per === "month") {
      return t("schedule_month", { holder: "", day: slot.month_day ?? "" });
    }
    return t("schedule_day");
  };

  const openDraftEditor = (
    deptKey: string,
    existingDraft: DraftReportItem | null,
    existingDeptId: string | null
  ) => {
    setEditingDraftCtx({
      deptKey,
      draftKey: existingDraft ? existingDraft.draftKey : null,
    });
    if (existingDraft) {
      setDraftForm({
        ...existingDraft,
        schedules: (existingDraft.schedules ?? []).map((s) => ({ ...s })),
      });
    } else {
      const blank = createBlankReport();
      blank.assigned_to = {
        all: { assigned: false, list: [] },
        person: { assigned: false, list: [] },
        department: { assigned: true, list: existingDeptId ? [existingDeptId] : [] },
      };
      setDraftForm(blank);
    }
    setDraftModalOpen(true);
  };

  const updateScheduleSlot = (slotKey: string, values: Partial<DraftSchedule>) => {
    setDraftForm((prev) => ({
      ...prev,
      schedules: (prev.schedules ?? []).map((slot) =>
        slot.slot_key === slotKey ? { ...slot, ...values } : slot
      ),
    }));
  };

  const addScheduleSlot = () => {
    setDraftForm((prev) => {
      const next = [
        ...(prev.schedules ?? []),
        { ...createSchedule(), position: (prev.schedules?.length ?? 0) + 1 },
      ];
      return { ...prev, schedules: next };
    });
  };

  const removeScheduleSlot = (slotKey: string) => {
    setDraftForm((prev) => ({
      ...prev,
      schedules: (prev.schedules ?? [])
        .filter((s) => s.slot_key !== slotKey)
        .map((s, idx) => ({ ...s, position: idx + 1 })),
    }));
  };

  const saveDraftReportModal = () => {
    if (!editingDraftCtx) return;
    if (!draftForm.name.trim()) {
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
                ...draftForm,
                name: draftForm.name.trim(),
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
            ...draftForm,
            name: draftForm.name.trim(),
            draftKey: newKey,
            included: true,
          },
        ],
      }));
    }
    setEditingDraftCtx(null);
    setDraftModalOpen(false);
  };

  const submitStarterSetup = async () => {
    if (selectedSetupDepartments.length === 0) return;
    setSavingSetup(true);
    try {
      const payload = {
        departments: selectedSetupDepartments.map((dept) => ({
          departmentId: dept.existingId,
          shifts: dept.existingId ? undefined : selectedShifts(dept.key),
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
        return;
      }
      toast.success(
        t("setup.save_success", {
          departments: selectedSetupDepartments.length,
          reports: data.createdReports ?? totalSelectedReportsInSetup,
        })
      );
      onCompleted();
    } catch {
      toast.error(t("setup.save_error"));
    } finally {
      setSavingSetup(false);
    }
  };

  return (
    <>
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
          {onCancel && !isCompanyEmpty && (
            <Button variant="ghost" size="sm" onClick={onCancel}>
              {t("cancel")}
            </Button>
          )}
        </div>

        {!canManageDepartments && (
          <div className={styles.permissionNotice}>
            {t("setup.no_department_permission")}
          </div>
        )}

        {loadingTemplates ? (
          <Loader block />
        ) : setupStep === "departments" ? (
          <>
            <div className={styles.deptGrid}>
              {starterDepartments.map((dept) => {
                const selected = selectedStarterKeys.includes(dept.key);
                const existing = existingDeptByName.get(dept.name.trim().toLowerCase());
                const isAdded = Boolean(existing);
                const blocked = isAdded || !canManageDepartments;
                return (
                  <button
                    key={dept.key}
                    type="button"
                    disabled={blocked}
                    onClick={() => toggleStarterDepartment(dept)}
                    className={`${styles.deptPickCard} ${
                      selected ? styles.deptPickCardSelected : ""
                    } ${isAdded ? styles.deptPickCardAdded : ""}`}
                  >
                    <div className={styles.deptPickTop}>
                      <div className={styles.deptPickTitleRow}>
                        <span
                          className={`${styles.checkboxBox} ${
                            selected ? styles.checkboxBoxChecked : ""
                          } ${isAdded ? styles.checkboxBoxAdded : ""}`}
                        >
                          {(selected || isAdded) && <CheckIcon />}
                        </span>
                        <span className={styles.deptPickName}>{trText(dept.name)}</span>
                      </div>
                      {existing && (
                        <Badge tone="success">{t("setup.already_added")}</Badge>
                      )}
                    </div>
                    <p className={styles.deptPickDesc}>{trText(dept.description)}</p>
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
                {onCancel && departments.length > 0 && (
                  <Button variant="ghost" size="md" onClick={onCancel}>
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
                      <span className={styles.setupDeptBtnName}>{trText(dept.name)}</span>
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
                      <h3 className={styles.departmentTitle}>{trText(activeSetupDept.name)}</h3>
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

                  {!activeSetupDept.existingId && (
                    <fieldset className={styles.shiftChoices}>
                      <legend>{t("setup.shifts")}</legend>
                      {starterShifts.map(name => {
                        const selected = activeShifts.includes(name);
                        const assigned = activeSetupDrafts.some(report =>
                          report.schedules?.some(slot => slot.starterShift === name)
                        );
                        return (
                          <label key={name} title={assigned ? t("setup.shift_in_use") : undefined}>
                            <input type="checkbox" checked={selected}
                              disabled={savingSetup || assigned || (selected && activeShifts.length === 1)}
                              onChange={() => setShiftsByDept(previous => ({
                                ...previous,
                                [activeSetupDept.key]: selected
                                  ? activeShifts.filter(item => item !== name)
                                  : [...activeShifts, name],
                              }))} />
                            {name}
                          </label>
                        );
                      })}
                    </fieldset>
                  )}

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
                              <span className={styles.setupReportTitle}>{trText(item.name)}</span>
                              <div className={styles.setupReportPills}>
                                <Badge tone="neutral">{item.source}</Badge>
                                <Badge tone="brand">
                                  {metricLabels[item.metric ?? "No Metric"] ?? item.metric}
                                </Badge>
                                {item.schedules?.map((slot) => (
                                  <Badge key={slot.slot_key} tone="neutral">
                                    {formatPeriodText(slot)} · {tr("day_time_" + slot.day_time)}
                                    {slot.starterShift && ` · ${slot.starterShift}`}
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

      <Modal
        open={draftModalOpen}
        onClose={() => {
          setDraftModalOpen(false);
          setEditingDraftCtx(null);
        }}
        title={t(editingDraftCtx?.draftKey ? "edit_title" : "add_title")}
        footer={
          <div className={styles.modalFooter}>
            <Button
              variant="secondary"
              size="md"
              onClick={() => {
                setDraftModalOpen(false);
                setEditingDraftCtx(null);
              }}
            >
              {t("cancel")}
            </Button>
            <Button variant="primary" size="md" onClick={saveDraftReportModal}>
              {t("save")}
            </Button>
          </div>
        }
      >
        <div className={styles.modalForm}>
          <Field label={t("field_name")}>
            <Input
              value={draftForm.name}
              placeholder={t("placeholder_report_name")}
              onChange={(e) => setDraftForm((prev) => ({ ...prev, name: e.target.value }))}
            />
          </Field>

          <Field label={t("field_source")}>
            <Select
              value={draftForm.source}
              onChange={(e) => setDraftForm((prev) => ({ ...prev, source: e.target.value }))}
            >
              {getReportsTypes().map((sourceType: string) => (
                <option key={sourceType} value={sourceType}>
                  {sourceType}
                </option>
              ))}
            </Select>
          </Field>

          <Field label={t("field_metric")}>
            <div className={styles.metricPillRow}>
              {METRIC_OPTIONS.map((metricOpt) => (
                <button
                  key={metricOpt}
                  type="button"
                  onClick={() => setDraftForm((prev) => ({ ...prev, metric: metricOpt }))}
                  className={`${styles.pillOption} ${
                    draftForm.metric === metricOpt ? styles.pillOptionActive : ""
                  }`}
                >
                  {metricLabels[metricOpt] ?? metricOpt}
                </button>
              ))}
            </div>
          </Field>

          {draftForm.metric === "Metric" && (
            <div className={styles.metricRangeGrid}>
              <Field label={t("from")}>
                <Input
                  type="number"
                  value={draftForm.metric_range_from ?? 0}
                  onChange={(e) =>
                    setDraftForm((prev) => ({
                      ...prev,
                      metric_range_from: Number(e.target.value),
                    }))
                  }
                />
              </Field>
              <Field label={t("to")}>
                <Input
                  type="number"
                  value={draftForm.metric_range_to ?? 100}
                  onChange={(e) =>
                    setDraftForm((prev) => ({
                      ...prev,
                      metric_range_to: Number(e.target.value),
                    }))
                  }
                />
              </Field>
            </div>
          )}

          <div className={styles.slotsSection}>
            {(draftForm.schedules ?? []).map((slot, index) => (
              <div key={slot.slot_key} className={styles.slotCard}>
                <div className={styles.slotCardHeader}>
                  <span className={styles.slotCardTitle}>
                    {t("slot_title", { number: index + 1 })}
                  </span>
                  {(draftForm.schedules?.length ?? 0) > 1 && (
                    <button
                      type="button"
                      className={styles.inlineActionBtn}
                      onClick={() => removeScheduleSlot(slot.slot_key)}
                    >
                      {t("remove_slot")}
                    </button>
                  )}
                </div>

                <Field label={t("field_period")}>
                  <div className={styles.metricPillRow}>
                    {(["day", "week", "month"] as const).map((period) => (
                      <button
                        key={period}
                        type="button"
                        className={`${styles.pillOption} ${
                          slot.once_per === period ? styles.pillOptionActive : ""
                        }`}
                        onClick={() =>
                          updateScheduleSlot(slot.slot_key, {
                            once_per: period,
                            weekday_mask: period === "week" ? 1 : null,
                            month_day: period === "month" ? 1 : null,
                          })
                        }
                      >
                        {tr(`period_${period}`)}
                      </button>
                    ))}
                  </div>
                  {slot.once_per === "week" && (
                    <div className={styles.weekdayRow}>
                      {weekDays.map((day, dayIdx) => {
                        const checked = Boolean((slot.weekday_mask ?? 0) & (1 << dayIdx));
                        return (
                          <button
                            key={dayIdx}
                            type="button"
                            className={`${styles.weekdayPill} ${
                              checked ? styles.weekdayPillActive : ""
                            }`}
                            onClick={() => {
                              const currentMask = slot.weekday_mask ?? 0;
                              updateScheduleSlot(slot.slot_key, {
                                weekday_mask: checked
                                  ? currentMask & ~(1 << dayIdx)
                                  : currentMask | (1 << dayIdx),
                              });
                            }}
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
                      onChange={(e) =>
                        updateScheduleSlot(slot.slot_key, {
                          month_day: Number(e.target.value),
                        })
                      }
                    >
                      {Array.from({ length: 31 }, (_, i) => (
                        <option key={i + 1} value={i + 1}>
                          {i + 1}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>

                <Field label={t("field_day_time")}>
                  <div className={styles.metricPillRow}>
                    {DAY_TIME_OPTIONS.map((dt) => (
                      <button
                        key={dt}
                        type="button"
                        className={`${styles.pillOption} ${
                          slot.day_time === dt ? styles.pillOptionActive : ""
                        }`}
                        onClick={() => updateScheduleSlot(slot.slot_key, { day_time: dt })}
                      >
                        {tr(`day_time_${dt}`)}
                      </button>
                    ))}
                  </div>
                </Field>

                <div className={styles.slotGrid}>
                  <Field label={t("field_shift")}>
                    <Select
                      value={slot.starterShift ?? slot.shift_id ?? ""}
                      onChange={(e) =>
                        updateScheduleSlot(slot.slot_key, {
                          starterShift: activeShifts.includes(e.target.value) ? e.target.value : undefined,
                          shift_id: Number(e.target.value) || null,
                        })
                      }
                    >
                      <option value="">{t("any_shift")}</option>
                      {!editingDeptExistingId && activeShifts.map(name => (
                        <option key={name} value={name}>{name}</option>
                      ))}
                      {sortedActiveShifts.map((shift) => (
                        <option key={shift.id} value={shift.id}>
                          {shift.name}
                        </option>
                      ))}
                    </Select>
                  </Field>

                  <Field label={t("check_before")}>
                    <Select
                      value={slot.check_before ?? ""}
                      onChange={(e) =>
                        updateScheduleSlot(slot.slot_key, {
                          check_before: e.target.value || null,
                        })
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
            ))}

            <div>
              <Button variant="secondary" size="sm" onClick={addScheduleSlot}>
                <PlusIcon />
                <span>{t("add_slot")}</span>
              </Button>
            </div>
          </div>
        </div>
      </Modal>
    </>
  );
}
