"use client";
/** OLD VERSION */
import { interfaceFetch as fetch } from "@/lib/interfaceRequests";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import DatePicker, { registerLocale } from "react-datepicker";
import {
  differenceInCalendarDays,
  endOfDay,
  endOfMonth,
  endOfWeek,
  format,
  parse,
  startOfDay,
  startOfMonth,
  startOfWeek,
  subDays,
  subMonths,
  subWeeks,
} from "date-fns";
import { enUS, es } from "date-fns/locale";
import { useLocale, useTranslations } from "next-intl";
import {
  DateRangePicker,
  createStaticRanges,
  type Range,
  type RangeKeyDict,
} from "react-date-range";
import "react-date-range/dist/styles.css";
import "react-date-range/dist/theme/default.css";
import { toast } from "sonner";
import {
  Action,
  Company,
  DailyLogRow,
  Department,
  FiltersData,
  IdName,
  User,
} from "@/lib/types";
import { fetchCachedJson } from "@/lib/clientCache";
import capitalize from "@/lib/text";
import getColorsFromName from "@/lib/color";
import { getActionLogCategories } from "@/lib/config";
import formatDateWithoutTimezone from "@/lib/date";
import { safeUUID } from "@/lib/uuid";
import { getImageUrl, imagePattern } from "@/lib/img";
import Loader from "@/app/src/components/Loader";
import SmallLoader from "@/app/src/components/SmallLoader";
import { useUser } from "@/app/src/components/UserProvider";
import UserCircle from "@/app/src/components/UserCircle";
import { sendMessageGlobal } from "@/app/src/components/Chat";
import ImageUploader from "@/app/src/components/ImageUploader";
import MentionsHelper from "@/app/src/components/MentionsHelper";
import InvenassetSupplyPicker, {
  InvenassetSupplyDraftItem,
} from "@/app/src/components/InvenassetSupplyPicker";
import {
  useInvenassetOptions, equipmentUrl, supplyUrl, type EquipmentOptions, type SupplyOptions,
} from "./useInvenassetOptions";
import {
  Badge,
  Button,
  Modal,
  PageHeader,
  SearchSelect,
  SearchSelectOption,
} from "@/app/src/ui";
import { CalendarIcon, CheckCircleIcon, AlertTriangleIcon } from "@/app/src/ui/StatusIcons";
import { useTextTranslations } from "@/app/src/hooks/useTextTranslations";
import styles from "./actionTracker.module.css";

registerLocale("es", es);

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

function AlertCircleIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <circle cx="9" cy="9" r="7.5" stroke="currentColor" strokeWidth="1.6" />
      <path d="M9 5.5V9.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="9" cy="12.25" r="0.85" fill="currentColor" />
    </svg>
  );
}

function ClockIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <circle cx="9" cy="9" r="7.5" stroke="currentColor" strokeWidth="1.6" />
      <path
        d="M9 4.5V9L12 10.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function ActionTracker() {
  const t = useTranslations("actionTracker");
  const tBrief = useTranslations("DailyBrief");
  const tHeader = useTranslations("Header");
  const locale = useLocale();
  const isEs = locale.startsWith("es");
  const dateLocale = isEs ? es : enUS;
  const user = useUser();

  const severityLabel = (severity: string) => {
    switch (severity.toLowerCase()) {
      case "low":
        return t("severity.low");
      case "med":
        return t("severity.med");
      case "high":
        return t("severity.high");
      default:
        return capitalize(severity);
    }
  };

  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const referencesLoadedRef = useRef(false);
  const lastReloadRef = useRef(0);

  const [defaultFilters] = useState(() => ({
    fromDate: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000),
    toDate: new Date(),
    status: "",
    employee: "",
    department: "",
    severity: "",
    category: "",
  }));

  const [filters, setFilters] = useState(defaultFilters);
  const [filtersData, setFiltersData] = useState<FiltersData>();
  const [page, setPage] = useState(1);
  const pageSize = 20;

  const [auditLogData, setAuditLogData] = useState<DailyLogRow[]>([]);
  const [resultsCount, setResultsCount] = useState(0);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [users, setUsers] = useState<User[]>([]);

  const categories = useMemo(
    () =>
      getActionLogCategories().sort((a: IdName, b: IdName) =>
        a.name.localeCompare(b.name)
      ),
    []
  );
  const visibleCategories = useMemo(
    () => categories.filter((c) => c.name !== "Invenasset"),
    [categories]
  );

  const [showAdd, setShowAdd] = useState(false);
  const [showDelete, setShowDelete] = useState(false);
  const [showResolve, setShowResolve] = useState(false);
  const [rowToResolve, setRowToResolve] = useState<DailyLogRow | null>(null);
  const [showDateRange, setShowDateRange] = useState(false);
  const [draftRange, setDraftRange] = useState<Range>({
    startDate: defaultFilters.fromDate,
    endDate: defaultFilters.toDate,
    key: "selection",
  });

  const datePresets = useMemo(
    () =>
      createStaticRanges([
        {
          label: t("presets.today"),
          range: () => ({
            startDate: startOfDay(new Date()),
            endDate: endOfDay(new Date()),
          }),
        },
        {
          label: t("presets.yesterday"),
          range: () => ({
            startDate: startOfDay(subDays(new Date(), 1)),
            endDate: endOfDay(subDays(new Date(), 1)),
          }),
        },
        {
          label: t("presets.last7Days"),
          range: () => ({
            startDate: startOfDay(subDays(new Date(), 6)),
            endDate: endOfDay(new Date()),
          }),
        },
        {
          label: t("presets.lastWeek"),
          range: () => ({
            startDate: startOfWeek(subWeeks(new Date(), 1), { weekStartsOn: 1 }),
            endDate: endOfWeek(subWeeks(new Date(), 1), { weekStartsOn: 1 }),
          }),
        },
        {
          label: t("presets.last30Days"),
          range: () => ({
            startDate: startOfDay(subDays(new Date(), 29)),
            endDate: endOfDay(new Date()),
          }),
        },
        {
          label: t("presets.lastMonth"),
          range: () => ({
            startDate: startOfMonth(subMonths(new Date(), 1)),
            endDate: endOfMonth(subMonths(new Date(), 1)),
          }),
        },
      ]),
    [t]
  );

  const buildDefaultRow = (): DailyLogRow => ({
    date: new Date().toISOString(),
    user_id: user.id,
    department_id: departments[0]?.id ?? "",
    shift: "10 AM - 6 PM",
    category: visibleCategories[0]?.name ?? "",
    severity: "Low",
    date_resolved: null,
    text: "",
    status: "Unset",
    actions: null,
  });

  const [auditLogRowToAdd, setAuditLogRowToAdd] = useState<DailyLogRow>(() => ({
    date: new Date().toISOString(),
    user_id: user.id,
    department_id: "",
    shift: "10 AM - 6 PM",
    category: visibleCategories[0]?.name ?? "",
    severity: "Low",
    date_resolved: null,
    text: "",
    status: "Unset",
    actions: null,
  }));

  const [invenassetConnected, setInvenassetConnected] = useState(false);
  const [invenassetTarget, setInvenassetTarget] = useState<
    "" | "equipment" | "supply"
  >("");
  const [invenassetEquipment, setInvenassetEquipment] = useState("");
  const [invenassetType, setInvenassetType] = useState("11");
  const [invenassetAssignee, setInvenassetAssignee] = useState("");
  const [invenassetSupplyWarehouse, setInvenassetSupplyWarehouse] = useState("");
  const [invenassetSupplyItems, setInvenassetSupplyItems] = useState<
    InvenassetSupplyDraftItem[]
  >([]);

  const isInvenassetEquipment =
    invenassetConnected &&
    !auditLogRowToAdd.id &&
    invenassetTarget === "equipment";
  const isInvenassetSupply =
    invenassetConnected && !auditLogRowToAdd.id && invenassetTarget === "supply";

  const disconnect = () => {
    setInvenassetConnected(false);
    setInvenassetTarget("");
  };
  const {
    options: invenassetOptions, loading: invenassetLoading,
    error: invenassetError, clearError: clearEquipmentError,
  } = useInvenassetOptions<EquipmentOptions>(equipmentUrl, showAdd && isInvenassetEquipment, disconnect);
  const {
    options: invenassetSupplyOptions, loading: invenassetSupplyLoading,
    error: invenassetSupplyError, clearError: clearSupplyError,
  } = useInvenassetOptions<SupplyOptions>(supplyUrl, showAdd && isInvenassetSupply, disconnect, (data) => {
    if (!data.warehouses?.length) return;
    setInvenassetSupplyWarehouse((prev) =>
      prev && data.warehouses.some((w) => String(w.id) === prev)
        ? prev
        : String(data.warehouses[0].id)
    );
  });

  const resetInvenassetFields = () => {
    setInvenassetTarget("");
    setInvenassetEquipment("");
    setInvenassetType("11");
    setInvenassetAssignee("");
    clearEquipmentError();
    setInvenassetSupplyItems([]);
    clearSupplyError();
  };

  const [rowShowActions, setRowShowActions] = useState<DailyLogRow | null>(null);
  const [actionToAdd, setActionToAdd] = useState("");
  const [actionImage, setActionImage] = useState("");
  const [findingCursor, setFindingCursor] = useState(0);
  const [findingFocused, setFindingFocused] = useState(false);
  const findingTextareaRef = useRef<HTMLTextAreaElement>(null);
  const [mentionedUsers, setMentionedUsers] = useState<string[]>([]);

  const syncMentionedUsers = (text: string) => {
    const remainingUsers = users
      .filter((u) => text.includes(`@${u.name}`))
      .map((u) => u.id);
    setMentionedUsers(remainingUsers);
  };

  const sendActionTrackerRow = async (newActionTrackerRow: DailyLogRow | null) => {
    if (!newActionTrackerRow) {
      return false;
    }
    const preparedRow: DailyLogRow = {
      ...newActionTrackerRow,
      date_resolved:
        newActionTrackerRow.status === "Resolved"
          ? newActionTrackerRow.date_resolved ?? new Date().toISOString()
          : null,
      date:
        newActionTrackerRow.date.length > 10
          ? formatDateWithoutTimezone(newActionTrackerRow.date)
          : newActionTrackerRow.date,
    };

    let invenasset;
    if (!preparedRow.id && isInvenassetEquipment) {
      const assignee = invenassetOptions?.assignees.find((a) => String(a.id) === invenassetAssignee);
      preparedRow.category = "Invenasset";
      preparedRow.assigned_to_user_id = assignee?.daily_brief_user_id ?? null;
      invenasset = {
        equipment: Number(invenassetEquipment),
        type: Number(invenassetType),
        assignee: invenassetAssignee,
      };
    } else if (!preparedRow.id && isInvenassetSupply) {
      const warehouse = invenassetSupplyOptions?.warehouses.find((w) => String(w.id) === invenassetSupplyWarehouse);
      preparedRow.category = "Invenasset";
      preparedRow.assigned_to_user_id = null;
      invenasset = {
        target: "supply",
        warehouse_id: Number(invenassetSupplyWarehouse),
        warehouse_name: warehouse?.name || "",
        items: invenassetSupplyItems
          .map((item) => ({ product_id: item.product_id, qty: Number(item.qty) }))
          .filter((item) => item.product_id > 0 && item.qty > 0),
      };
    }

    setLoading(true);
    const actionTrackerRes = await fetch("/api/daily_log", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(invenasset ? { ...preparedRow, invenasset } : preparedRow),
    }).catch(() => null);

    if (!actionTrackerRes?.ok) {
      const errData = await actionTrackerRes?.json().catch(() => null);
      const key = errData?.error ? `errors.${errData.error}` : "";
      toast.error(
        key && tBrief.has(key)
          ? tBrief(key)
          : errData?.error || t("toast.sendRowError")
      );
      setLoading(false);
      return false;
    }

    if (!preparedRow.id && preparedRow.user_id !== user.id) {
      sendMessageGlobal(
        {
          text: t("actionsList.youAreActionOwner", {
            action: preparedRow.text.slice(0, 20),
          }),
          from_user: user.id,
          to_user: preparedRow.user_id,
          timestamp: new Date(),
        },
        user,
        users.find((a: User) => a.id === preparedRow.user_id)
      );
    }

    if (rowShowActions) {
      setRowShowActions(preparedRow);
      setActionToAdd("");
    }

    if (mentionedUsers.length > 0) {
      mentionedUsers.forEach((userId: string) => {
        if (userId !== user.id) {
          sendMessageGlobal(
            {
              text: t("actionsList.mentionedNotification", {
                action: preparedRow.text.slice(0, 20),
              }),
              from_user: user.id,
              to_user: userId,
              timestamp: new Date(),
            },
            user,
            users.find((a: User) => a.id === userId)
          );
        }
      });
      setMentionedUsers([]);
    }

    setLoading(false);
    setShowAdd(false);
    resetInvenassetFields();
    setReload((prev) => prev + 1);
    setShowResolve(false);
    toast.success(t("toast.updated"));
    return true;
  };

  const deleteActionTrackerRow = async (id: string | null) => {
    if (id === null) return;
    setLoading(true);
    const res = await fetch("/api/daily_log", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    }).catch(() => null);
    if (!res?.ok) {
      toast.error(t("toast.deleteRowError"));
      setLoading(false);
      return;
    }
    setLoading(false);
    setShowAdd(false);
    setShowDelete(false);
    setReload((prev) => prev + 1);
    toast.success(t("toast.deleted"));
  };

  useEffect(() => {
    let active = true;
    const query = `fromDate=${format(
      filters.fromDate,
      "yyyy-MM-dd"
    )}&toDate=${format(filters.toDate, "yyyy-MM-dd")}&status=${
      filters.status
    }&employee=${filters.employee}&department=${filters.department}&severity=${
      filters.severity
    }&category=${filters.category}&page=${page}&pageSize=${pageSize}`;
    const reloadChanged = reload !== lastReloadRef.current;
    const needReferences = !referencesLoadedRef.current;
    lastReloadRef.current = reload;

    const load = async () => {
      if (needReferences) setLoading(true);
      const rowsOnlyParam =
        !needReferences && !reloadChanged ? "&rows_only=true" : "";

      const results = await Promise.all([
        fetch(`/api/daily_log?${query}&sync=false${rowsOnlyParam}`).then(
          async (res) => {
            if (!res?.ok) throw new Error("Failed to load action_log data");
            return res.json();
          }
        ),
        needReferences
          ? fetch("/api/departments").then(async (res) => {
              if (!res?.ok) throw new Error("Failed to load departments");
              return res.json();
            })
          : Promise.resolve(null),
        needReferences
          ? fetchCachedJson<User[]>("/api/users", {
              onUpdate: (fresh) => {
                if (active) setUsers(fresh);
              },
            })
          : Promise.resolve(null),
        needReferences
          ? fetchCachedJson<Company[]>("/api/company", {
              onUpdate: (fresh) => {
                if (active)
                  setInvenassetConnected(
                    fresh[0]?.invenasset_connected === true
                  );
              },
            }).catch(() => [])
          : Promise.resolve(null),
      ]).catch(() => null);

      if (!active) return;
      if (!results) {
        setLoading(false);
        return;
      }

      const [actionLogResult, departmentsResult, usersResult, companyResult] =
        results;

      if (
        actionLogResult.filterArrays &&
        (!rowsOnlyParam || needReferences || reloadChanged)
      ) {
        setFiltersData(actionLogResult.filterArrays);
      }
      setAuditLogData(actionLogResult.rows);
      setResultsCount(actionLogResult.count);

      if (departmentsResult && usersResult) {
        const sortedDepartments = departmentsResult
          .filter((department: Department) => department.is_main)
          .sort((a: Department, b: Department) => a.name.localeCompare(b.name));
        setDepartments(sortedDepartments);
        setUsers(usersResult);
        setAuditLogRowToAdd((prev) => ({
          ...prev,
          ...(sortedDepartments.length > 0
            ? { department_id: sortedDepartments[0].id }
            : {}),
          ...(usersResult.length > 0 ? { user_id: usersResult[0].id } : {}),
        }));
      }

      const connected = companyResult
        ? companyResult[0]?.invenasset_connected === true
        : invenassetConnected;
      if (companyResult) {
        setInvenassetConnected(connected);
      }
      referencesLoadedRef.current = true;
      setLoading(false);

      if (connected) {
        fetch(`/api/daily_log?${query}&rows_only=true`)
          .then(async (res) => (res.ok ? res.json() : null))
          .then((fresh) => {
            if (!active || !fresh?.rows) return;
            setAuditLogData(fresh.rows);
            setResultsCount(fresh.count);
          })
          .catch(() => {});
      }
    };

    const timer = Promise.resolve().then(load);
    void timer;
    return () => {
      active = false;
    };
  }, [
    reload,
    page,
    filters.fromDate,
    filters.toDate,
    filters.status,
    filters.employee,
    filters.department,
    filters.severity,
    filters.category,
    invenassetConnected,
  ]);

  useEffect(() => {
    if (!invenassetConnected) return;
    const timer = setTimeout(() => {
      void fetchCachedJson(equipmentUrl).catch(() => {});
      void fetchCachedJson(supplyUrl).catch(() => {});
    }, 800);
    return () => clearTimeout(timer);
  }, [invenassetConnected]);

  const employeeOptions = useMemo<SearchSelectOption[]>(
    () =>
      (filtersData?.employees || []).map((emp: IdName) => ({
        value: String(emp.id),
        label: capitalize(emp.name),
      })),
    [filtersData?.employees]
  );

  const translatableTexts = useMemo(() => {
    const items: string[] = [];
    for (const row of auditLogData) {
      if (row.text) items.push(row.text);
    }
    if (rowShowActions?.actions) {
      for (const action of rowShowActions.actions) {
        if (!action.text) continue;
        const clean = action.text.replace(imagePattern, "");
        if (clean.trim()) items.push(clean);
      }
    }
    return items;
  }, [auditLogData, rowShowActions]);

  const tr = useTextTranslations(translatableTexts);

  const canEditTracker = user.permissions.edit_action_tracker === true;
  const unsetCount = auditLogData.filter((row) => row.status === "Unset").length;
  const inProgressCount = auditLogData.filter(
    (row) => row.status === "In progress"
  ).length;
  const resolvedCount = auditLogData.filter(
    (row) => row.status === "Resolved"
  ).length;
  const highSeverityCount = auditLogData.filter(
    (row) => row.severity === "High"
  ).length;

  const isSubmitDisabled =
    !auditLogRowToAdd.department_id ||
    (isInvenassetEquipment &&
      (invenassetLoading ||
        !!invenassetError ||
        !invenassetOptions ||
        !invenassetEquipment ||
        !auditLogRowToAdd.text.trim())) ||
    (isInvenassetSupply &&
      (invenassetSupplyLoading ||
        !!invenassetSupplyError ||
        !invenassetSupplyOptions ||
        !invenassetSupplyWarehouse ||
        !invenassetSupplyItems.some(
          (it) => it.product_id > 0 && (Number(it.qty) || 0) > 0
        )));

  return (
    <div className={styles.page}>
      <PageHeader
        title={tHeader("action_tracker")}
        badge={user?.role || undefined}
        badgeTone="neutral"
        subtitle={tHeader("see_and_edit")}
        controls={
          canEditTracker ? (
            <Button
              variant="primary"
              size="md"
              onClick={() => {
                resetInvenassetFields();
                setAuditLogRowToAdd(buildDefaultRow());
                setShowAdd(true);
              }}
            >
              {t("form.add")}
            </Button>
          ) : undefined
        }
      />

      {loading ? (
        <>
          <Loader block small />
          <Loader block />
          <Loader block />
        </>
      ) : (
        <>
          <div className={styles.kpiGrid}>
            <button
              type="button"
              className={`${styles.kpiCard} ${
                filters.status === "Unset" ? styles.kpiCardActive : ""
              }`}
              onClick={() => {
                setPage(1);
                setFilters((prev) => ({
                  ...defaultFilters,
                  status: prev.status === "Unset" ? "" : "Unset",
                }));
              }}
            >
              <span className={`${styles.kpiIconTile} ${styles.tileDanger}`}>
                <AlertCircleIcon />
              </span>
              <span className={styles.kpiText}>
                <span className={styles.kpiTop}>
                  <span className={`${styles.kpiStat} ${styles.kpiStatDanger}`}>{unsetCount}</span>
                  <span className={styles.kpiHeaderLabel}>{t("status.unset")}</span>
                </span>
                <span className={styles.kpiMeta}>
                  {t("stats.issuesObservations")}
                </span>
              </span>
            </button>

            <button
              type="button"
              className={`${styles.kpiCard} ${
                filters.status === "In progress" || filters.status === "In Progress"
                  ? styles.kpiCardActive
                  : ""
              }`}
              onClick={() => {
                setPage(1);
                setFilters((prev) => ({
                  ...defaultFilters,
                  status:
                    prev.status === "In progress" || prev.status === "In Progress"
                      ? ""
                      : "In progress",
                }));
              }}
            >
              <span className={`${styles.kpiIconTile} ${styles.tileWarning}`}>
                <ClockIcon />
              </span>
              <span className={styles.kpiText}>
                <span className={styles.kpiTop}>
                  <span className={`${styles.kpiStat} ${styles.kpiStatWarning}`}>{inProgressCount}</span>
                  <span className={styles.kpiHeaderLabel}>{t("status.inProgress")}</span>
                </span>
                <span className={styles.kpiMeta}>
                  {t("stats.issuesObservations")}
                </span>
              </span>
            </button>

            <button
              type="button"
              className={`${styles.kpiCard} ${
                filters.status === "Resolved" ? styles.kpiCardActive : ""
              }`}
              onClick={() => {
                setPage(1);
                setFilters((prev) => ({
                  ...defaultFilters,
                  status: prev.status === "Resolved" ? "" : "Resolved",
                }));
              }}
            >
              <span className={`${styles.kpiIconTile} ${styles.tileSuccess}`}>
                <CheckCircleIcon />
              </span>
              <span className={styles.kpiText}>
                <span className={styles.kpiTop}>
                  <span className={`${styles.kpiStat} ${styles.kpiStatSuccess}`}>{resolvedCount}</span>
                  <span className={styles.kpiHeaderLabel}>{t("status.resolved")}</span>
                </span>
                <span className={styles.kpiMeta}>
                  {t("stats.issuesObservations")}
                </span>
              </span>
            </button>

            <button
              type="button"
              className={`${styles.kpiCard} ${
                filters.severity === "High" ? styles.kpiCardActive : ""
              }`}
              onClick={() => {
                setPage(1);
                setFilters((prev) => ({
                  ...defaultFilters,
                  severity: prev.severity === "High" ? "" : "High",
                }));
              }}
            >
              <span className={`${styles.kpiIconTile} ${styles.tilePurple}`}>
                <AlertTriangleIcon />
              </span>
              <span className={styles.kpiText}>
                <span className={styles.kpiTop}>
                  <span className={`${styles.kpiStat} ${styles.kpiStatPurple}`}>{highSeverityCount}</span>
                  <span className={styles.kpiHeaderLabel}>{t("stats.highSeverity")}</span>
                </span>
                <span className={styles.kpiMeta}>
                  {t("stats.issuesObservations")}
                </span>
              </span>
            </button>
          </div>

          <div className={styles.surfaceCard}>
            <div className={styles.filterHeader}>
              <div className={styles.filterGrid}>
                <div className={styles.filterField}>
                  <span className={styles.filterLabel}>{t("filters.timeframe")}</span>
                  <div className={styles.dateTriggerWrap}>
                    <button
                      type="button"
                      className={styles.dateTriggerBtn}
                      onClick={() => {
                        setDraftRange({
                          startDate: filters.fromDate,
                          endDate: filters.toDate,
                          key: "selection",
                        });
                        setShowDateRange((prev) => !prev);
                      }}
                    >
                      <CalendarIcon />
                      <span>
                        {`${format(filters.fromDate, "MMM d, yyyy", {
                          locale: dateLocale,
                        })} – ${format(filters.toDate, "MMM d, yyyy", {
                          locale: dateLocale,
                        })}`}
                      </span>
                    </button>

                    {showDateRange && (
                      <>
                        <div
                          className={styles.dateRangeBackdrop}
                          onClick={() => setShowDateRange(false)}
                        />
                        <div className={styles.dateRangePopup}>
                          <DateRangePicker
                            ranges={[draftRange]}
                            onChange={(ranges: RangeKeyDict) =>
                              setDraftRange(ranges.selection)
                            }
                            locale={dateLocale}
                            months={2}
                            direction="horizontal"
                            moveRangeOnFirstSelection={false}
                            dragSelectionEnabled={true}
                            showDateDisplay={false}
                            showMonthAndYearPickers={true}
                            rangeColors={["#4361EE"]}
                            staticRanges={datePresets}
                            inputRanges={[]}
                            weekdayDisplayFormat="EEE"
                            monthDisplayFormat="MMMM yyyy"
                          />
                          <div className={styles.dateRangeFooter}>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setShowDateRange(false)}
                            >
                              {t("dateRange.cancel")}
                            </Button>
                            <Button
                              variant="primary"
                              size="sm"
                              onClick={() => {
                                const from = draftRange.startDate;
                                const to = draftRange.endDate;
                                if (!from || !to) return;
                                if (from > to) {
                                  toast.error(t("dateRange.invalidRange"));
                                  return;
                                }
                                setPage(1);
                                setFilters((prev) => ({
                                  ...prev,
                                  fromDate: from,
                                  toDate: to,
                                }));
                                setShowDateRange(false);
                              }}
                            >
                              {t("dateRange.select")}
                            </Button>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                </div>

                <div className={styles.filterField}>
                  <label className={styles.filterLabel}>{t("filters.status")}</label>
                  <select
                    className={styles.filterSelect}
                    value={filters.status}
                    onChange={(e) => {
                      setPage(1);
                      setFilters((prev) => ({ ...prev, status: e.target.value }));
                    }}
                  >
                    <option value="">{t("filters.all")}</option>
                    <option value="Unset">{t("status.unset")}</option>
                    <option value="In Progress">{t("status.inProgress")}</option>
                    <option value="Resolved">{t("status.resolved")}</option>
                  </select>
                </div>

                <div className={styles.filterField}>
                  <span className={styles.filterLabel}>{t("filters.employee")}</span>
                  <SearchSelect
                    value={filters.employee}
                    onChange={(val) => {
                      setPage(1);
                      setFilters((prev) => ({ ...prev, employee: val }));
                    }}
                    options={employeeOptions}
                    allLabel={t("filters.all")}
                    searchPlaceholder={t("filters.employee")}
                    ariaLabel={t("filters.employee")}
                  />
                </div>

                <div className={styles.filterField}>
                  <label className={styles.filterLabel}>
                    {t("filters.department")}
                  </label>
                  <select
                    className={styles.filterSelect}
                    value={filters.department}
                    onChange={(e) => {
                      setPage(1);
                      setFilters((prev) => ({
                        ...prev,
                        department: e.target.value,
                      }));
                    }}
                  >
                    <option value="">{t("filters.all")}</option>
                    {filtersData?.departments.map((department: IdName) => (
                      <option
                        value={department.id}
                        key={`department_${department.id}`}
                      >
                        {capitalize(department.name)}
                      </option>
                    ))}
                  </select>
                </div>

                <div className={styles.filterField}>
                  <label className={styles.filterLabel}>{t("filters.severity")}</label>
                  <select
                    className={styles.filterSelect}
                    value={filters.severity}
                    onChange={(e) => {
                      setPage(1);
                      setFilters((prev) => ({
                        ...prev,
                        severity: e.target.value,
                      }));
                    }}
                  >
                    <option value="">{t("filters.all")}</option>
                    {filtersData?.severities.map((severity: string) => (
                      <option value={severity} key={`severity_${severity}`}>
                        {severityLabel(severity)}
                      </option>
                    ))}
                  </select>
                </div>

                <div className={styles.filterField}>
                  <label className={styles.filterLabel}>{t("filters.category")}</label>
                  <select
                    className={styles.filterSelect}
                    value={filters.category}
                    onChange={(e) => {
                      setPage(1);
                      setFilters((prev) => ({
                        ...prev,
                        category: e.target.value,
                      }));
                    }}
                  >
                    <option value="">{t("filters.all")}</option>
                    {filtersData?.categories.map((category: string) => (
                      <option value={category} key={`category_${category}`}>
                        {capitalize(category)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {auditLogData.length === 0 ? (
              <div className={styles.emptyState}>{t("table.empty")}</div>
            ) : (
              <div className={styles.tableScroll}>
                <div className={styles.tableInner}>
                  <div
                    className={`${styles.tableHead} ${
                      !canEditTracker ? styles.tableHeadNoEdit : ""
                    }`}
                  >
                    <span className={styles.overline}>{t("table.date")}</span>
                    <span className={styles.overline}>{t("table.employee")}</span>
                    <span className={styles.overline}>
                      {t("table.departmentImpacted")}
                    </span>
                    <span className={styles.overline}>{t("table.shift")}</span>
                    <span className={styles.overline}>{t("table.category")}</span>
                    <span className={`${styles.overline} ${styles.overlineCenter}`}>
                      {t("table.severity")}
                    </span>
                    <span className={styles.overline}>
                      {t("table.issueObservation")}
                    </span>
                    <span className={`${styles.overline} ${styles.overlineCenter}`}>
                      {t("table.actions")}
                    </span>
                    <span className={`${styles.overline} ${styles.overlineCenter}`}>
                      {t("table.daysOpen")}
                    </span>
                    <span className={`${styles.overline} ${styles.overlineCenter}`}>
                      {t("table.status")}
                    </span>
                    {canEditTracker && <span className={styles.overline} />}
                  </div>

                  {auditLogData.map((row: DailyLogRow) => {
                    const startDate = new Date(row.date);
                    const endDate = row.date_resolved
                      ? new Date(row.date_resolved)
                      : new Date();
                    const daysOpen = differenceInCalendarDays(endDate, startDate);
                    const daysClass =
                      daysOpen < 3
                        ? styles.statSuccess
                        : daysOpen < 10
                        ? styles.statWarning
                        : styles.statDanger;
                    const sevTone =
                      row.severity === "High"
                        ? "danger"
                        : row.severity === "Med"
                        ? "warning"
                        : "neutral";

                    return (
                      <div
                        key={row.id}
                        className={`${styles.tableRow} ${
                          !canEditTracker ? styles.tableRowNoEdit : ""
                        }`}
                      >
                        <div className={styles.dateCell}>
                          <span className={styles.mobileLabel}>{t("table.date")}</span>
                          <span>{formatDateWithoutTimezone(row.date)}</span>
                        </div>

                        <div className={styles.employeeCell}>
                          <span className={styles.mobileLabel}>
                            {t("table.employee")}
                          </span>
                          <span className="rr-mask">
                            {row.u_name}
                            {row.assigned_to_name &&
                            row.assigned_to_name !== row.u_name
                              ? ` → ${row.assigned_to_name}`
                              : ""}
                          </span>
                        </div>

                        <div>
                          <span className={styles.mobileLabel}>
                            {t("table.departmentImpacted")}
                          </span>
                          <Link
                            className={styles.deptLink}
                            href={`/daily-brief?${
                              row.saved_brief_id
                                ? `brief_id=${row.saved_brief_id}&`
                                : ""
                            }${row.finding_id ? `finding_id=${row.finding_id}&` : ""}${
                              row.brief_date
                                ? `date=${format(
                                    parse(row.brief_date, "yyyy-MM-dd", new Date()),
                                    "dd-MM-yyyy"
                                  )}&`
                                : ""
                            }department_id=${row.brief_department_id ?? row.department_id}`}
                            style={{ color: getColorsFromName(row.d_name ?? "").dark }}
                          >
                            {row.d_name}
                          </Link>
                        </div>

                        <div className={styles.shiftCell}>
                          <span className={styles.mobileLabel}>{t("table.shift")}</span>
                          <span>{row.shift}</span>
                        </div>

                        <div
                          className={styles.categoryCell}
                          style={{
                            color: getColorsFromName(row.category ?? "").dark,
                          }}
                        >
                          <span className={styles.mobileLabel}>
                            {t("table.category")}
                          </span>
                          <span>{row.category}</span>
                        </div>

                        <div className={styles.centerCell}>
                          <div>
                            <span className={styles.mobileLabel}>
                              {t("table.severity")}
                            </span>
                            <Badge tone={sevTone}>
                              {severityLabel(row.severity)}
                            </Badge>
                          </div>
                        </div>

                        <div className={`${styles.issueCell} ${styles.mobileFullRow}`}>
                          <span className={styles.mobileLabel}>
                            {t("table.issueObservation")}
                          </span>
                          <span>{tr(row.text)}</span>
                        </div>

                        <div className={styles.centerCell}>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => setRowShowActions(row)}
                          >
                            {`${t("table.showList")}${
                              row.actions ? ` (${row.actions.length})` : ""
                            }`}
                          </Button>
                        </div>

                        <div className={styles.centerCell}>
                          <div>
                            <span className={styles.mobileLabel}>
                              {t("table.daysOpen")}
                            </span>
                            <span className={`${styles.daysOpen} ${daysClass}`}>
                              {daysOpen}
                            </span>
                          </div>
                        </div>

                        <div className={styles.centerCell}>
                          {row.status.toLowerCase() === "resolved" ? (
                            <Badge tone="success">{t("status.resolved")}</Badge>
                          ) : (
                            <select
                              className={`${styles.statusSelect} ${
                                row.status.toLowerCase() === "in progress"
                                  ? styles.statusSelectProgress
                                  : styles.statusSelectUnset
                              }`}
                              disabled={!canEditTracker}
                              defaultValue={row.status}
                              onChange={(e) => {
                                if (canEditTracker) {
                                  setRowToResolve({
                                    ...row,
                                    status: e.target.value,
                                  });
                                  setShowResolve(true);
                                  e.target.value = row.status;
                                }
                              }}
                            >
                              <option value="Unset">{t("status.unset")}</option>
                              <option value="In progress">
                                {t("status.inProgress")}
                              </option>
                              <option value="Resolved">
                                {t("status.resolved")}
                              </option>
                            </select>
                          )}
                        </div>

                        {canEditTracker && (
                          <div className={styles.centerCell}>
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => {
                                resetInvenassetFields();
                                setAuditLogRowToAdd({
                                  ...row,
                                  date: format(new Date(row.date), "MM-dd-yyyy"),
                                });
                                setShowAdd(true);
                              }}
                            >
                              {t("table.edit")}
                            </Button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className={styles.tableFooter}>
              <span className={styles.footerText}>
                {t("table.displayedRows", {
                  shown: auditLogData.length,
                  total: resultsCount,
                })}
              </span>
              <div className={styles.pagination}>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => {
                    if (page > 1) setPage((prev) => prev - 1);
                  }}
                >
                  {t("table.back")}
                </Button>
                <span className={styles.pageIndicator}>
                  {t("table.page", { page })}
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={page * pageSize >= resultsCount}
                  onClick={() => {
                    if (page * pageSize < resultsCount) {
                      setPage((prev) => prev + 1);
                    }
                  }}
                >
                  {t("table.forward")}
                </Button>
              </div>
            </div>
          </div>
        </>
      )}

      {showAdd && (
        <div
          className={styles.modalScrim}
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setShowAdd(false);
              resetInvenassetFields();
            }
          }}
          role="dialog"
          aria-modal="true"
        >
          <div className={styles.modalWide}>
            <div className={styles.modalHeader}>
              <h3 className={styles.modalTitle}>
                {!auditLogRowToAdd.id ? t("form.addTitle") : t("form.editTitle")}
              </h3>
              <button
                type="button"
                className={styles.closeBtn}
                onClick={() => {
                  setShowAdd(false);
                  resetInvenassetFields();
                }}
                aria-label={t("actionsList.close")}
              >
                <CloseIcon />
              </button>
            </div>

            <form
              id="add-action-tracker-row"
              className={styles.formGrid}
              onSubmit={(e) => {
                e.preventDefault();
                void sendActionTrackerRow(auditLogRowToAdd);
              }}
            >
              <label className={styles.formField}>
                <span className={styles.formLabel}>{t("form.employee")}</span>
                <select
                  className={styles.formSelect}
                  disabled={!!auditLogRowToAdd.finding_id}
                  value={auditLogRowToAdd.user_id}
                  onChange={(e) =>
                    setAuditLogRowToAdd({
                      ...auditLogRowToAdd,
                      user_id: e.target.value,
                    })
                  }
                >
                  {users.map((u: User) => (
                    <option value={u.id} key={`add_io_user_${u.id}`}>
                      {u.name}
                    </option>
                  ))}
                </select>
              </label>

              {!isInvenassetEquipment && !isInvenassetSupply && (
                <label className={styles.formField}>
                  <span className={styles.formLabel}>{t("form.assignee")}</span>
                  <select
                    className={styles.formSelect}
                    value={auditLogRowToAdd.assigned_to_user_id ?? ""}
                    onChange={(e) =>
                      setAuditLogRowToAdd({
                        ...auditLogRowToAdd,
                        assigned_to_user_id: e.target.value || null,
                      })
                    }
                  >
                    <option value="">-</option>
                    {users.map((u: User) => (
                      <option value={u.id} key={`add_io_assignee_${u.id}`}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {isInvenassetEquipment && (
                <label className={styles.formField}>
                  <span className={styles.formLabel}>
                    {t("form.assignee")}
                    {invenassetOptions?.assignees.find(
                      (a) => String(a.id) === invenassetAssignee
                    )?.matched
                      ? ` · ✓ ${tBrief("invenasset_matched_user")}`
                      : ""}
                  </span>
                  <select
                    className={styles.formSelect}
                    disabled={
                      invenassetLoading || !!invenassetError || !invenassetOptions
                    }
                    value={invenassetAssignee}
                    onChange={(e) => setInvenassetAssignee(e.target.value)}
                  >
                    <option value="">{tBrief("dont_assign")}</option>
                    {invenassetOptions?.assignees.map((a) => (
                      <option value={a.id} key={`add_io_ia_assignee_${a.id}`}>
                        {a.matched ? `✓ ${a.name}` : a.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label className={styles.formField}>
                <span className={styles.formLabel}>{t("form.department")}</span>
                <select
                  className={styles.formSelect}
                  value={auditLogRowToAdd.department_id}
                  onChange={(e) =>
                    setAuditLogRowToAdd({
                      ...auditLogRowToAdd,
                      department_id: e.target.value,
                    })
                  }
                >
                  {auditLogRowToAdd.id && auditLogRowToAdd.department_id &&
                    !departments.some(dept => dept.id === auditLogRowToAdd.department_id) && (
                      <option hidden value={auditLogRowToAdd.department_id}>{auditLogRowToAdd.d_name}</option>
                    )}
                  {departments.map((department: Department) => (
                    <option
                      value={department.id}
                      key={`add_io_dep_${department.id}`}
                    >
                      {department.name}
                    </option>
                  ))}
                </select>
              </label>

              <div className={`${styles.formField} ${styles.pickerWrap}`}>
                <span className={styles.formLabel}>{t("form.date")}</span>
                <DatePicker
                  locale={isEs ? "es" : undefined}
                  selected={new Date(auditLogRowToAdd.date)}
                  onChange={(d: Date | null) =>
                    d &&
                    setAuditLogRowToAdd({
                      ...auditLogRowToAdd,
                      date: format(d, "MM-dd-yyyy"),
                    })
                  }
                  dateFormat="MM-dd-yyyy"
                />
              </div>

              <label className={styles.formField}>
                <span className={styles.formLabel}>{t("form.shift")}</span>
                <select
                  className={styles.formSelect}
                  value={auditLogRowToAdd.shift ?? "-"}
                  onChange={(e) =>
                    setAuditLogRowToAdd({
                      ...auditLogRowToAdd,
                      shift: e.target.value,
                    })
                  }
                >
                  {auditLogRowToAdd.shift &&
                    !["10 AM - 6 PM", "4 PM - 10 PM", "-"].includes(
                      auditLogRowToAdd.shift
                    ) && (
                      <option value={auditLogRowToAdd.shift}>
                        {auditLogRowToAdd.shift}
                      </option>
                    )}
                  <option value="10 AM - 6 PM">10 AM - 6 PM</option>
                  <option value="4 PM - 10 PM">4 PM - 10 PM</option>
                  <option value="-">-</option>
                </select>
              </label>

              {!auditLogRowToAdd.id && invenassetConnected && (
                <label className={styles.formField}>
                  <span className={styles.formLabel}>
                    {tBrief("invenasset_target")}
                  </span>
                  <select
                    className={styles.formSelect}
                    value={invenassetTarget}
                    onChange={(e) =>
                      setInvenassetTarget(
                        e.target.value as "" | "equipment" | "supply"
                      )
                    }
                  >
                    <option value="">{tBrief("invenasset_target_none")}</option>
                    <option value="equipment">
                      {tBrief("invenasset_target_equipment")}
                    </option>
                    <option value="supply">
                      {tBrief("invenasset_target_supply")}
                    </option>
                  </select>
                </label>
              )}

              {!isInvenassetEquipment && !isInvenassetSupply && (
                <label className={styles.formField}>
                  <span className={styles.formLabel}>{t("form.category")}</span>
                  <select
                    className={styles.formSelect}
                    value={auditLogRowToAdd.category}
                    onChange={(e) =>
                      setAuditLogRowToAdd({
                        ...auditLogRowToAdd,
                        category: e.target.value,
                      })
                    }
                  >
                    {(auditLogRowToAdd.id &&
                    auditLogRowToAdd.category === "Invenasset"
                      ? categories
                      : visibleCategories
                    ).map((category: IdName) => (
                      <option
                        value={category.name}
                        key={`add_io_category_${category.id}`}
                      >
                        {category.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label className={styles.formField}>
                <span className={styles.formLabel}>{t("form.status")}</span>
                <select
                  className={styles.formSelect}
                  value={auditLogRowToAdd.status}
                  onChange={(e) =>
                    setAuditLogRowToAdd({
                      ...auditLogRowToAdd,
                      status: e.target.value,
                    })
                  }
                >
                  <option value="Unset">{t("status.unset")}</option>
                  <option value="In progress">{t("status.inProgress")}</option>
                  <option value="Resolved">{t("status.resolved")}</option>
                </select>
              </label>

              <label className={styles.formField}>
                <span className={styles.formLabel}>{t("form.severity")}</span>
                <select
                  className={styles.formSelect}
                  value={auditLogRowToAdd.severity}
                  onChange={(e) =>
                    setAuditLogRowToAdd({
                      ...auditLogRowToAdd,
                      severity: e.target.value,
                    })
                  }
                >
                  <option value="Low">{t("severity.low")}</option>
                  <option value="Med">{t("severity.med")}</option>
                  <option value="High">{t("severity.high")}</option>
                </select>
              </label>

              {isInvenassetEquipment && (
                <>
                  {invenassetLoading && (
                    <div className={styles.invenassetLoader}>
                      <SmallLoader />
                    </div>
                  )}
                  {invenassetError && (
                    <div className={styles.invenassetError}>
                      {tBrief("errors." + invenassetError)}
                    </div>
                  )}
                  {!invenassetLoading && invenassetOptions && !invenassetError && (
                    <div className={styles.invenassetRow}>
                      <label className={styles.formField}>
                        <span className={styles.formLabel}>
                          {tBrief("invenasset_equipment")}
                        </span>
                        <select
                          className={styles.formSelect}
                          value={invenassetEquipment}
                          onChange={(e) => setInvenassetEquipment(e.target.value)}
                        >
                          <option value="">
                            {tBrief("invenasset_choose_equipment")}
                          </option>
                          {invenassetOptions.equipments.map((eq) => (
                            <option value={eq.id} key={`add_io_eq_${eq.id}`}>
                              {[eq.name, eq.custom_id, eq.warehouse]
                                .filter(Boolean)
                                .join(" · ")}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className={styles.formField}>
                        <span className={styles.formLabel}>
                          {tBrief("invenasset_issue_type")}
                        </span>
                        <select
                          className={styles.formSelect}
                          value={invenassetType}
                          onChange={(e) => setInvenassetType(e.target.value)}
                        >
                          {invenassetOptions.issue_types.map((it) => (
                            <option value={it.id} key={`add_io_it_${it.id}`}>
                              {isEs ? it.name_es : it.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                  )}
                </>
              )}

              {isInvenassetSupply && (
                <div className={styles.formFieldFull}>
                  {invenassetSupplyLoading && (
                    <div className={styles.invenassetLoader}>
                      <SmallLoader />
                    </div>
                  )}
                  {invenassetSupplyError && (
                    <div className={styles.invenassetError}>
                      {tBrief("errors." + invenassetSupplyError)}
                    </div>
                  )}
                  {!invenassetSupplyLoading &&
                    invenassetSupplyOptions &&
                    !invenassetSupplyError && (
                      <InvenassetSupplyPicker
                        warehouses={invenassetSupplyOptions.warehouses || []}
                        products={invenassetSupplyOptions.products || []}
                        warehouseId={invenassetSupplyWarehouse}
                        onWarehouseChange={setInvenassetSupplyWarehouse}
                        items={invenassetSupplyItems}
                        onItemsChange={setInvenassetSupplyItems}
                      />
                    )}
                </div>
              )}

              {auditLogRowToAdd.saved_brief_id && (
                <div className={styles.formField}>
                  <span className={styles.formLabel}>{t("form.sourceBrief")}</span>
                  <Link
                    href={`/daily-brief?brief_id=${auditLogRowToAdd.saved_brief_id}${
                      auditLogRowToAdd.finding_id
                        ? `&finding_id=${auditLogRowToAdd.finding_id}`
                        : ""
                    }${
                      auditLogRowToAdd.brief_date
                        ? `&date=${format(
                            parse(
                              auditLogRowToAdd.brief_date,
                              "yyyy-MM-dd",
                              new Date()
                            ),
                            "dd-MM-yyyy"
                          )}`
                        : ""
                    }${
                      auditLogRowToAdd.brief_department_id
                        ? `&department_id=${auditLogRowToAdd.brief_department_id}`
                        : ""
                    }`}
                    className={styles.sourceBriefLink}
                  >
                    {t("form.viewSourceBrief")}
                  </Link>
                </div>
              )}

              <div className={`${styles.formField} ${styles.formFieldFull}`}>
                <label className={styles.formLabel}>
                  {isInvenassetSupply
                    ? tBrief("invenasset_supply_note")
                    : t("form.description")}
                </label>
                <div className={styles.mentionsWrap}>
                  <textarea
                    ref={findingTextareaRef}
                    className={styles.formTextarea}
                    placeholder={t("form.descriptionPlaceholder")}
                    value={auditLogRowToAdd.text}
                    onChange={(e) => {
                      setAuditLogRowToAdd((prev) => ({
                        ...prev,
                        text: e.target.value,
                      }));
                      setFindingCursor(e.target.selectionStart);
                      syncMentionedUsers(e.target.value);
                    }}
                    onClick={(e) =>
                      setFindingCursor(e.currentTarget.selectionStart)
                    }
                    onKeyUp={(e) =>
                      setFindingCursor(e.currentTarget.selectionStart)
                    }
                    onSelect={(e) =>
                      setFindingCursor(e.currentTarget.selectionStart)
                    }
                    onFocus={() => setFindingFocused(true)}
                    onBlur={() => setFindingFocused(false)}
                  />
                  <MentionsHelper
                    users={users}
                    isFocused={findingFocused}
                    value={auditLogRowToAdd.text}
                    cursorPosition={findingCursor}
                    onSelect={(selectedUser, start, end) => {
                      const mention = `@${selectedUser.name} `;
                      const newText =
                        auditLogRowToAdd.text.slice(0, start) +
                        mention +
                        auditLogRowToAdd.text.slice(end);
                      const newCursor = start + mention.length;
                      setAuditLogRowToAdd((prev) => ({ ...prev, text: newText }));
                      setFindingCursor(newCursor);
                      requestAnimationFrame(() => {
                        findingTextareaRef.current?.focus();
                        findingTextareaRef.current?.setSelectionRange(
                          newCursor,
                          newCursor
                        );
                      });
                      setMentionedUsers((prev) =>
                        prev.includes(selectedUser.id)
                          ? prev
                          : [...prev, selectedUser.id]
                      );
                    }}
                  />
                </div>
              </div>
            </form>

            <div className={styles.modalFooter}>
              {auditLogRowToAdd.id && (
                <Button
                  variant="danger"
                  size="md"
                  onClick={() => setShowDelete(true)}
                >
                  {t("form.delete")}
                </Button>
              )}
              <div className={styles.modalFooterRight}>
                <Button
                  variant="secondary"
                  size="md"
                  onClick={() => {
                    setShowAdd(false);
                    resetInvenassetFields();
                  }}
                >
                  {t("form.cancel")}
                </Button>
                <Button
                  type="submit"
                  form="add-action-tracker-row"
                  variant="primary"
                  size="md"
                  disabled={isSubmitDisabled}
                >
                  {!auditLogRowToAdd.id ? t("form.add") : t("form.save")}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {rowShowActions !== null && (
        <div
          className={styles.modalScrim}
          onClick={(e) => {
            if (e.target === e.currentTarget) setRowShowActions(null);
          }}
          role="dialog"
          aria-modal="true"
        >
          <div className={styles.modalWide}>
            <div className={styles.modalHeader}>
              <h3 className={styles.modalTitle}>{t("actionsList.title")}</h3>
              <button
                type="button"
                className={styles.closeBtn}
                onClick={() => setRowShowActions(null)}
                aria-label={t("actionsList.close")}
              >
                <CloseIcon />
              </button>
            </div>

            <div className={styles.actionsFeed}>
              {rowShowActions.actions && rowShowActions.actions.length > 0 ? (
                rowShowActions.actions.map((action: Action) => {
                  const authorName =
                    users.find((u: User) => u.id === action.user_id)?.name ??
                    t("actionsList.defaultUser");
                  const matchedImage = action.text.match(imagePattern);

                  return (
                    <div
                      key={action.id}
                      className={`${styles.actionCard} ${
                        action.user_id === user.id ? styles.actionCardMine : ""
                      }`}
                    >
                      <div className={styles.actionCardTop}>
                        <span className={styles.actionAuthor}>
                          <UserCircle user_name={authorName} size={24} round />
                          <span>{authorName}</span>
                        </span>
                        <span className={styles.actionTime}>
                          {format(new Date(action.date), isEs ? "dd-MM-yyyy HH:mm" : "MM-dd-yyyy hh:mm aa", { locale: dateLocale })}
                        </span>
                      </div>
                      <div className={styles.actionBody}>
                        {matchedImage ? (
                          <>
                            <img
                              src={getImageUrl(matchedImage[0] ?? "")}
                              alt={t("actionsList.attachmentAlt")}
                              className={styles.actionImage}
                            />
                            <div>{tr(action.text.replace(imagePattern, ""))}</div>
                          </>
                        ) : (
                          tr(action.text)
                        )}
                      </div>
                    </div>
                  );
                })
              ) : (
                <div className={styles.emptyState}>{t("actionsList.empty")}</div>
              )}
            </div>

            {auditLogData.find((r) => r.id === rowShowActions.id)?.date_resolved !==
              null && (
              <div className={styles.resolvedBanner}>
                {t("actionsList.resolvedSuccessfully")}
              </div>
            )}

            {auditLogData.find((r) => r.id === rowShowActions.id)?.date_resolved ===
              null &&
              user.permissions.add_actions_to_io === true && (
                <div className={styles.actionComposer}>
                  <textarea
                    className={styles.formTextarea}
                    placeholder={t("actionsList.newActionPlaceholder")}
                    value={actionToAdd}
                    onChange={(e) => setActionToAdd(e.target.value)}
                  />
                  {actionImage && (
                    <div className={styles.attachedImageBadge}>
                      <span>{t("actionsList.addedImage")}</span>
                      <button
                        type="button"
                        className={styles.attachedImageClear}
                        onClick={() => setActionImage("")}
                      >
                        ×
                      </button>
                    </div>
                  )}
                  <div className={styles.actionComposerControls}>
                    <div className={styles.actionComposerLeft}>
                      <ImageUploader
                        disabled={user.permissions.add_actions_to_io !== true}
                        send_url_to={(url: string) => {
                          if (url) setActionImage(url);
                        }}
                      />
                      <label className={styles.resolvedCheckbox}>
                        <input
                          type="checkbox"
                          checked={rowShowActions?.date_resolved !== null || false}
                          onChange={(e) =>
                            setRowShowActions({
                              ...rowShowActions,
                              date_resolved: e.target.checked
                                ? format(new Date(), "MM-dd-yyyy hh:mm aa")
                                : null,
                              status: e.target.checked ? "Resolved" : rowShowActions.status,
                            })
                          }
                        />
                        <span>{t("actionsList.issueResolved")}</span>
                      </label>
                    </div>
                    <Button
                      variant="primary"
                      size="md"
                      disabled={!actionToAdd.trim() && !actionImage}
                      onClick={async () => {
                        if (!actionToAdd.trim() && !actionImage) return;
                        const trimmedText = actionToAdd.trim();
                        const result = await sendActionTrackerRow({
                          ...rowShowActions,
                          actions: [
                            ...(rowShowActions.actions ?? []),
                            {
                              id: safeUUID(),
                              text:
                                (trimmedText || (actionImage ? "" : t("actionsList.noDescription"))) +
                                actionImage,
                              date: new Date().toISOString(),
                              user_id: user.id,
                            },
                          ],
                        });
                        if (result === true) {
                          setActionImage("");
                          setActionToAdd("");
                        }
                        if (result === true && user.id !== rowShowActions.user_id) {
                          sendMessageGlobal(
                            {
                              text: t("actionsList.notification", {
                                issue: rowShowActions.text.slice(0, 10),
                                action: trimmedText || t("actionsList.addedImage"),
                              }),
                              from_user: user.id,
                              to_user: rowShowActions.user_id,
                              timestamp: new Date(),
                            },
                            user,
                            users.find(
                              (a: User) => a.id === rowShowActions.user_id
                            ),
                            t("toast.ownerNotified")
                          );
                        }
                      }}
                    >
                      {t("actionsList.addAction")}
                    </Button>
                  </div>
                </div>
              )}
          </div>
        </div>
      )}

      <Modal
        open={showDelete}
        onClose={() => setShowDelete(false)}
        title={t("confirm.deleteTitle")}
        footer={
          <>
            <Button
              variant="secondary"
              size="md"
              onClick={() => setShowDelete(false)}
            >
              {t("confirm.cancel")}
            </Button>
            <Button
              variant="danger"
              size="md"
              onClick={() =>
                void deleteActionTrackerRow(
                  auditLogRowToAdd ? auditLogRowToAdd.id ?? null : null
                )
              }
            >
              {t("confirm.delete")}
            </Button>
          </>
        }
      >
        <div />
      </Modal>

      <Modal
        open={showResolve}
        onClose={() => setShowResolve(false)}
        title={t("confirm.statusTitle")}
        footer={
          <>
            <Button
              variant="secondary"
              size="md"
              onClick={() => setShowResolve(false)}
            >
              {t("confirm.cancel")}
            </Button>
            <Button
              variant="primary"
              size="md"
              onClick={() => void sendActionTrackerRow(rowToResolve)}
            >
              {t("confirm.confirm")}
            </Button>
          </>
        }
      >
        <div />
      </Modal>
    </div>
  );
}
