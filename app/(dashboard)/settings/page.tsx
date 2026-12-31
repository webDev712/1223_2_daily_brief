"use client";
/** OLD VERSION */
import { canEditOwnProfile, canManageConfiguration as hasConfigurationAccess } from "@/lib/permissions";
/** OLD VERSION */
import { interfaceFetch as fetch } from "@/lib/interfaceRequests";

import { useState, useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { User, CompanyToDisplay, Department, Shift, CompanyDayOff, DayOffRepeat } from "@/lib/types";
import { maskToWorkingDays } from "@/lib/date";
import Loader from "@/app/src/components/Loader";
import { useUser } from "@/app/src/components/UserProvider";
import { getRoles } from "@/lib/config";
import generatePhoneNumber from "@/lib/phone";
import { toast } from "sonner";
import capitalize from "@/lib/text";
import { format } from "date-fns";
import { enUS, es } from "date-fns/locale";
import Link from "next/link";
import formatTime12Hour from "@/lib/time";
import {
  Badge,
  Button,
  Card,
  Field,
  Input,
  Modal,
  PageHeader,
  SegmentedTabs,
  Select,
  StatusLabel,
  Switch,
} from "@/app/src/ui";
import { SETTINGS_LEGACY_UI } from "./settingsConfig";
import NotificationSettingsTab from "./NotificationSettingsTab";
import { useTextTranslations } from "@/app/src/hooks/useTextTranslations";
import { useInvenasset } from "./useInvenasset";
import styles from "./settings.module.css";

export function sortShifts(shifts: Shift[]): Shift[] {
  return [...shifts].sort((a: Shift, b: Shift) => {
    const toMinutes = (name: string) => {
      const [time, period] = name.split(" ");
      const [hour, minutes] = time.split(":").map(Number);
      let hours = hour;

      if (period === "PM" && hours !== 12) hours += 12;
      if (period === "AM" && hours === 12) hours = 0;

      return hours * 60 + minutes;
    };

    return toMinutes(a.name) - toMinutes(b.name);
  });
}

type SettingsTab = "notifications" | "departments" | "days_off" | "my" | "company" | "data";

const DAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
const DEFAULT_WORKING_DAYS = [true, true, true, true, true, true, false];

function getInitials(name?: string | null): string {
  const clean = (name || "").trim();
  if (!clean) return "U";
  const parts = clean.split(/\s+/);
  if (parts.length === 1) return parts[0].charAt(0).toUpperCase();
  return `${parts[0].charAt(0)}${parts[parts.length - 1].charAt(0)}`.toUpperCase();
}

function getLatestShiftAutoCloseTime(shifts: Shift[]): string | null {
  if (!shifts.length) return null;
  let maxEndMinutes = -1;

  for (const shift of shifts) {
    const parts = shift.name.split("-").map((s) => s.trim());
    const endPart = parts[1] || parts[0];
    if (!endPart) continue;
    const match = endPart.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
    if (!match) continue;
    let hours = Number(match[1]);
    const minutes = Number(match[2]);
    const period = match[3].toUpperCase();
    if (period === "PM" && hours !== 12) hours += 12;
    if (period === "AM" && hours === 12) hours = 0;
    const total = hours * 60 + minutes + 15;
    if (total > maxEndMinutes) maxEndMinutes = total;
  }

  if (maxEndMinutes < 0) return null;
  const wrapped = maxEndMinutes % (24 * 60);
  const h24 = Math.floor(wrapped / 60);
  const mins = wrapped % 60;
  const period = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(mins).padStart(2, "0")} ${period}`;
}

function formatDayRangeSummary(
  days: boolean[],
  dayShortNames: string[],
  allLabel: string,
  noneLabel: string,
  template: (days: string) => string
): string {
  const activeIndices = days.map((on, i) => (on ? i : -1)).filter((i) => i >= 0);
  if (activeIndices.length === 7) return allLabel;
  if (activeIndices.length === 0) return noneLabel;
  const names = activeIndices.map((i) => dayShortNames[i]);
  return template(names.join(", "));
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

function TrashIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="M2.25 4.5H15.75M6 4.5V3C6 2.58579 6.33579 2.25 6.75 2.25H11.25C11.6642 2.25 12 2.58579 12 3V4.5M14.25 4.5V15C14.25 15.4142 13.9142 15.75 13.5 15.75H4.5C4.08579 15.75 3.75 15.4142 3.75 15V4.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ClockIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="M9 16.5C13.1421 16.5 16.5 13.1421 16.5 9C16.5 4.85786 13.1421 1.5 9 1.5C4.85786 1.5 1.5 4.85786 1.5 9C1.5 13.1421 4.85786 16.5 9 16.5Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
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

function ShieldIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="M9 16.5C9 16.5 15 13.5 15 9V3.75L9 1.5L3 3.75V9C3 13.5 9 16.5 9 16.5Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function KeyIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="M11.625 6.375H11.6325M1.875 13.5L7.05 8.325C6.81951 7.66956 6.75902 6.96658 6.87425 6.28204C6.98948 5.5975 7.27664 4.9539 7.70875 4.41172C8.14086 3.86954 8.70371 3.44658 9.34436 3.18259C9.98501 2.91861 10.6824 2.82231 11.3711 2.90273C12.0598 2.98316 12.717 3.23764 13.281 3.64227C13.845 4.04689 14.2974 4.58829 14.5957 5.21565C14.8941 5.84301 15.0285 6.5359 14.9866 7.22929C14.9447 7.92268 14.7279 8.59394 14.3565 9.18001C13.8543 9.97355 13.1162 10.5934 12.2449 10.9531C11.3736 11.3127 10.4133 11.3941 9.495 11.1863L7.875 12.75H6V14.625H4.125V16.125H1.875V13.5Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function PlugIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="M9 16.5V12.75M6.75 6V2.25M11.25 6V2.25M5.25 6H12.75V9C12.75 9.99456 12.3549 10.9484 11.6517 11.6517C10.9484 12.3549 9.99456 12.75 9 12.75C8.00544 12.75 7.05161 12.3549 6.34835 11.6517C5.64509 10.9484 5.25 9.99456 5.25 9V6Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function AlertIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="M7.7175 2.89501L1.365 13.5C1.23402 13.7268 1.16472 13.984 1.16399 14.2459C1.16326 14.5078 1.23112 14.7654 1.36083 14.9929C1.49054 15.2205 1.67758 15.4099 1.90335 15.5425C2.12912 15.675 2.38575 15.7461 2.6475 15.7485H15.3525C15.6142 15.7461 15.8709 15.675 16.0966 15.5425C16.3224 15.4099 16.5095 15.2205 16.6392 14.9929C16.7689 14.7654 16.8367 14.5078 16.836 14.2459C16.8353 13.984 16.766 13.7268 16.635 13.5L10.2825 2.89501C10.1488 2.67458 9.96054 2.49235 9.73589 2.36587C9.51124 2.2394 9.25779 2.17294 9 2.17294C8.74221 2.17294 8.48876 2.2394 8.26411 2.36587C8.03946 2.49235 7.85119 2.67458 7.7175 2.89501Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M9 6.75V9.75" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="9" cy="12.375" r="0.75" fill="currentColor" />
    </svg>
  );
}

export default function Settings() {
  const router = useRouter();
  const t = useTranslations("settings");
  const locale = useLocale();
  const dateLocale = locale.startsWith("es") ? es : enUS;
  const dayLetters = DAY_KEYS.map((key) => t(`v2.dayLetter.${key}`));
  const dayShortNames = DAY_KEYS.map((key) => t(`v2.dayShort.${key}`));
  const strong = (chunks: React.ReactNode) => <strong>{chunks}</strong>;

  const initialUser = useUser();
  const [user, setUser] = useState<User | null>(initialUser);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [showSubmitArchive, setShowSubmitArchive] = useState(false);
  const [dataChanged, setDataChanged] = useState(false);
  const [company, setCompany] = useState<CompanyToDisplay>();
  const [showAssignAnotherAdmin, setShowAssignAnotherAdmin] = useState(false);
  const [users, setUsers] = useState<User[]>([]);
  const [selectedNewAdmin, setSelectedNewAdmin] = useState<string>();
  const [companyName, setCompanyName] = useState<string>();
  const [smrtApiKey, setSmrtApiKey] = useState("");
  const [subscriptionInfo, setSubscriptionInfo] = useState<{
    billingExempt: boolean;
    status: string;
    cancelAtPeriodEnd: boolean;
    dateTo: string | null;
    planName: string | null;
    isOwner: boolean;
  } | null>(null);
  const [billingBusy, setBillingBusy] = useState(false);
  const [allowSave, setAllowSave] = useState(false);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [selectedDepartmentId, setSelectedDepartmentId] = useState<string>("");
  const [showDeleteDepartment, setShowDeleteDepartment] = useState(false);
  const [showDeleteShift, setShowDeleteShift] = useState(false);
  const [departmentToDelete, setDepartmentToDelete] = useState<Department>();
  const [shiftToDelete, setShiftToDelete] = useState<Shift>();
  const [showAddDepartment, setShowAddDepartment] = useState(false);
  const [showAddShift, setShowAddShift] = useState(false);
  const [newDeparmentName, setNewDeparmentName] = useState("");
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [shiftFrom, setShiftFrom] = useState("08:00");
  const [shiftTo, setShiftTo] = useState("16:00");

  const [selectedSettings, setSelectedSettings] = useState<SettingsTab>("my");
  const [savingFinishTime, setSavingFinishTime] = useState(false);
  const [finishTimeDraft, setFinishTimeDraft] = useState<Record<string, string>>({});

  const [deptWorkingDays, setDeptWorkingDays] = useState<Record<string, boolean[]>>({});
  const [shiftDaysMap, setShiftDaysMap] = useState<Record<string, boolean[]>>({});
  const [editingShiftDays, setEditingShiftDays] = useState<Shift | null>(null);
  const [leadsCanEditSchedule, setLeadsCanEditSchedule] = useState(true);
  const [showAllMembers, setShowAllMembers] = useState(false);

  const [daysOff, setDaysOff] = useState<CompanyDayOff[]>([]);
  const [showDayOffModal, setShowDayOffModal] = useState(false);
  const [editingDayOffId, setEditingDayOffId] = useState<string | null>(null);
  const [dayOffForm, setDayOffForm] = useState<Omit<CompanyDayOff, "id">>({
    name: "",
    date: new Date().toISOString().slice(0, 10),
    repeats: "none",
    scope: "company",
    departmentIds: [],
    shiftIds: [],
  });

  const isCompanyOwner = Boolean(company && user && company.main_admin_id === user.id);

  const isManager = !!user && hasConfigurationAccess(user);

  const canSeeProfile = Boolean(user);
  const canEditBasicProfile = Boolean(user);
  const canEditFullProfile = Boolean(user && canEditOwnProfile(user));
  const canManageConfiguration = Boolean(
    user?.permissions.manage_configuration || isManager
  );
  const canSeeDataSecurity = Boolean(
    user?.permissions.see_app_settings ||
      user?.permissions.edit_app_settings ||
      isManager
  );
  const canEditAppSettings = Boolean(
    user?.permissions.edit_app_settings || isManager
  );

  const {
    invenasset, invenassetBusy, invenassetError, connectInvenasset, disconnectInvenasset,
    tone, label, description,
  } = useInvenasset(isManager ? user?.id : undefined, canEditAppSettings, reload);

  useEffect(() => {
    const url = new URL(window.location.href);
    const tabParam = url.searchParams.get("tab");
    if (tabParam === "notifications") {
      setSelectedSettings("notifications");
    }
    const result = url.searchParams.get("invenasset");
    if (!["connected", "cancelled", "error"].includes(result || "")) return;
    if (SETTINGS_LEGACY_UI.showDataSecurityTab && canSeeDataSecurity) {
      setSelectedSettings("data");
    }
    if (result === "connected") toast.success(t("invenasset.connected"));
    if (result === "error") toast.error(t("invenasset.error"));
    url.searchParams.delete("invenasset");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  }, [canSeeDataSecurity, t]);

  const changeUser = (nextUser: User) => {
    if (dataChanged === false) setDataChanged(true);
    setUser(nextUser);
  };

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const [company_res, users_res, billings_res, departments_res, shifts_res, days_off_res] = await Promise.all([
          fetch("/api/company"),
          fetch("/api/users"),
          fetch("/api/billing"),
          fetch("/api/departments"),
          fetch("/api/shifts"),
          fetch("/api/days-off"),
        ]);
        if (!active) return;
        if (!departments_res.ok || !shifts_res.ok) {
          setLoading(false);
          return;
        }
        const [company_data, users_raw, billings_data, departments_raw, shifts_raw, days_off_raw] = await Promise.all([
          company_res.json(),
          users_res.json(),
          billings_res.json().catch(() => null),
          departments_res.json(),
          shifts_res.json(),
          days_off_res.ok ? days_off_res.json().catch(() => []) : Promise.resolve([]),
        ]);
        if (!active) return;
        setSubscriptionInfo(billings_res.ok ? billings_data : null);
        const users_data = [...users_raw].sort((a: User, b: User) =>
          b.user_role.localeCompare(a.user_role)
        );
        const departments_data = departments_raw
          .filter((dep: Department) => dep.is_main === true)
          .sort((a: Department, b: Department) => a.name.localeCompare(b.name));
        setDepartments(departments_data);
        const nextDeptDays: Record<string, boolean[]> = {};
        for (const dep of departments_data) {
          nextDeptDays[String(dep.id)] =
            Array.isArray(dep.working_days) && dep.working_days.length === 7
              ? dep.working_days
              : maskToWorkingDays(dep.working_days_mask);
        }
        setDeptWorkingDays(nextDeptDays);
        setSelectedDepartmentId((prev) =>
          prev && departments_data.some((d: Department) => String(d.id) === prev)
            ? prev
            : departments_data[0]
              ? String(departments_data[0].id)
              : ""
        );
        const shifts_data = sortShifts(
          shifts_raw.filter((shift: Shift) => shift.archived != true)
        );
        setShifts(shifts_data);
        const nextShiftDays: Record<string, boolean[]> = {};
        for (const sh of shifts_data) {
          nextShiftDays[String(sh.id)] =
            Array.isArray(sh.working_days) && sh.working_days.length === 7
              ? sh.working_days
              : maskToWorkingDays(sh.working_days_mask);
        }
        setShiftDaysMap(nextShiftDays);
        setDaysOff(Array.isArray(days_off_raw) ? days_off_raw : []);
        setUsers(users_data);
        setCompany(company_data[0]);
        setCompanyName(company_data[0]?.name);
        setSelectedNewAdmin(company_data[0]?.main_admin_id);
        setLeadsCanEditSchedule(company_data[0]?.leads_can_edit_schedule !== false);
        setAllowSave(false);
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => { active = false; };
  }, [reload]);

  const handleSubscriptionAction = async (action: "cancel" | "resume") => {
    if (billingBusy) return;
    setBillingBusy(true);
    try {
      const res = await fetch("/api/billing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || t("v2.subscriptionUpdateFailed"));
        return;
      }
      setSubscriptionInfo(data);
      toast.success(
        action === "cancel"
          ? t("v2.subscriptionStatusCancelsOn", { date: data.dateTo || "" })
          : t("v2.subscriptionStatusActive")
      );
    } catch {
      toast.error(t("v2.subscriptionUpdateFailed"));
    } finally {
      setBillingBusy(false);
    }
  };

  const saveUser = () => {
    if (!canEditBasicProfile || !user) return;
    setLoading(true);
    fetch("/api/user", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...user,
        department: user?.department_id ?? null,
        archived: false,
      }),
    }).then((res) => {
      if (res.status === 200) {
        setReload((prev) => prev + 1);
        toast.success(t("toast.userSaved"));
      } else {
        toast.error(t("toast.userSaveError"));
      }
      setLoading(false);
      setDataChanged(false);
    });
  };

  const archiveUserAccount = (targetUser: User | null | undefined) => {
    if (!targetUser || !canEditFullProfile) return;
    fetch("/api/user", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...targetUser,
        department: targetUser.department_id ?? null,
        archived: true,
      }),
    }).then((res) => {
      if (res.status === 200) {
        toast.success(t("toast.accountArchived"));
        setTimeout(() => {
          window.location.href = "/landing";
        }, 5000);
      }
    });
  };

  const updateCompany = async (changes: CompanyToDisplay | { smrt_api_key: string }) => {
    setLoading(true);
    try {
      const response = await fetch("/api/company", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(changes),
      });
      if (response.ok) {
        setReload((prev) => prev + 1);
        return true;
      }
    } catch (error) {
      console.error(error);
    }
    toast.error(t("toast.companySaveError"));
    setLoading(false);
    return false;
  };

  const sendCompany = (nextCompany: CompanyToDisplay | undefined) => {
    if (!nextCompany || !isCompanyOwner) return;
    setShowAssignAnotherAdmin(false);
    void updateCompany(nextCompany);
  };

  const saveIntegration = async () => {
    const key = smrtApiKey.trim();
    if (!canEditAppSettings || !key) return;
    if (await updateCompany({ smrt_api_key: key })) setSmrtApiKey("");
  };

  const addDepartment = async () => {
    if (!canManageConfiguration) return;
    const trimmed = newDeparmentName.trim();
    if (!trimmed) return;
    setLoading(true);
    const department_res = await fetch("/api/departments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: trimmed }),
    });
    if (!department_res.ok) {
      setLoading(false);
      return;
    }
    setShowAddDepartment(false);
    setNewDeparmentName("");
    setReload((prev) => prev + 1);
    toast.success(t("toast.departmentAdded", { name: trimmed }));
    setLoading(false);
  };

  const editDepartment = async (dep: Department) => {
    if (!canManageConfiguration) return;
    setLoading(true);
    const department_res = await fetch("/api/departments", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(dep),
    });
    if (!department_res.ok) {
      setLoading(false);
      return;
    }
    setShowDeleteDepartment(false);
    toast.info(t("toast.departmentDeleted", { name: dep.name }));
    if (dep.is_main === false) {
      setDepartments((prev) =>
        prev.filter((department: Department) => dep.id !== department.id)
      );
      if (String(dep.id) === selectedDepartmentId) {
        setSelectedDepartmentId("");
      }
    } else {
      setDepartments((prev) =>
        prev.map((department: Department) =>
          department.id === dep.id ? dep : department
        )
      );
    }
    setLoading(false);
  };

  const addShift = async () => {
    if (!canManageConfiguration) return;
    setLoading(true);
    const formattedName = `${formatTime12Hour(shiftFrom)} - ${formatTime12Hour(shiftTo)}`;
    const shift_res = await fetch("/api/shift", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: formattedName,
        department_id: selectedDepartment?.id || undefined,
      }),
    });
    if (!shift_res.ok) {
      setLoading(false);
      return;
    }
    setShowAddShift(false);
    setReload((prev) => prev + 1);
    toast.success(t("toast.shiftAdded", { name: formattedName }));
    setLoading(false);
  };

  const editShift = async (shift: Shift) => {
    if (!canManageConfiguration) return;
    setLoading(true);
    const shift_res = await fetch("/api/shift", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(shift),
    });
    if (!shift_res.ok) {
      setLoading(false);
      return;
    }
    setShowDeleteShift(false);
    if (shift.archived === true) {
      toast.info(t("toast.shiftDeleted", { name: shift.name }));
      setShifts((prev) =>
        sortShifts(prev.filter((shiftLocal: Shift) => shift.id !== shiftLocal.id))
      );
    } else {
      setShifts((prev) =>
        sortShifts(
          prev.map((shiftLocal: Shift) =>
            shiftLocal.id === shift.id ? shift : shiftLocal
          )
        )
      );
    }
    setReload((prev) => prev + 1);
    setLoading(false);
  };

  const selectedDepartment = useMemo(
    () =>
      departments.find((dep) => String(dep.id) === selectedDepartmentId) ||
      departments[0],
    [departments, selectedDepartmentId]
  );

  const deptNameById = useMemo(
    () => new Map(departments.map((d) => [String(d.id), d.name])),
    [departments]
  );

  const translatableTexts = useMemo(() => {
    const items: string[] = [];
    for (const dep of departments) {
      if (dep.name) items.push(dep.name);
    }
    if (user?.department) items.push(user.department);
    return items;
  }, [departments, user?.department]);
  const tr = useTextTranslations(translatableTexts);

  const departmentShifts = useMemo(() => {
    if (!selectedDepartment) return [];
    const depId = String(selectedDepartment.id);
    return shifts.filter((s) => !s.department_id || String(s.department_id) === depId);
  }, [shifts, selectedDepartment]);

  const selectedWorkingDays = useMemo(() => {
    if (!selectedDepartment) return DEFAULT_WORKING_DAYS;
    return deptWorkingDays[String(selectedDepartment.id)] || DEFAULT_WORKING_DAYS;
  }, [deptWorkingDays, selectedDepartment]);

  const toggleWorkingDay = async (dayIdx: number) => {
    if (!selectedDepartment || !canManageConfiguration) return;
    const key = String(selectedDepartment.id);
    const current = deptWorkingDays[key] || DEFAULT_WORKING_DAYS;
    const next = current.map((val, idx) => (idx === dayIdx ? !val : val));
    setDeptWorkingDays((prev) => ({ ...prev, [key]: next }));
    try {
      const res = await fetch("/api/departments", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: selectedDepartment.id, working_days: next }),
      });
      if (!res.ok) throw new Error("save_failed");
      const data = await res.json();
      if (data?.department) {
        setDepartments((prev) =>
          prev.map((d) => (String(d.id) === key ? { ...d, ...data.department } : d))
        );
      }
    } catch {
      setDeptWorkingDays((prev) => ({ ...prev, [key]: current }));
      toast.error(t("toast.companySaveError"));
    }
  };

  const getShiftDays = (shiftId: string | number) =>
    shiftDaysMap[String(shiftId)] || DEFAULT_WORKING_DAYS;

  const toggleShiftDay = async (shiftId: string | number, dayIdx: number) => {
    if (!canManageConfiguration) return;
    const key = String(shiftId);
    const current = shiftDaysMap[key] || DEFAULT_WORKING_DAYS;
    const next = current.map((val, idx) => (idx === dayIdx ? !val : val));
    setShiftDaysMap((prev) => ({ ...prev, [key]: next }));
    try {
      const res = await fetch("/api/shift", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: Number(shiftId), working_days: next }),
      });
      if (!res.ok) throw new Error("save_failed");
      const data = await res.json();
      if (data?.shift) {
        setShifts((prev) =>
          sortShifts(prev.map((s) => (String(s.id) === key ? { ...s, ...data.shift } : s)))
        );
      }
    } catch {
      setShiftDaysMap((prev) => ({ ...prev, [key]: current }));
      toast.error(t("toast.companySaveError"));
    }
  };

  const toggleLeadsCanEditSchedule = async (next: boolean) => {
    if (!canManageConfiguration) return;
    const prevVal = leadsCanEditSchedule;
    setLeadsCanEditSchedule(next);
    try {
      const res = await fetch("/api/company", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leads_can_edit_schedule: next }),
      });
      if (!res.ok) throw new Error("save_failed");
      setCompany((prev) => (prev ? { ...prev, leads_can_edit_schedule: next } : prev));
    } catch {
      setLeadsCanEditSchedule(prevVal);
      toast.error(t("toast.companySaveError"));
    }
  };

  const departmentMembers = useMemo(() => {
    if (!selectedDepartment) return [];
    const userMap = new Map(users.map((u) => [String(u.id), u]));
    return (selectedDepartment.users || []).map((member) => {
      const full = userMap.get(String(member.id));
      return {
        id: String(member.id),
        name: full?.name || member.name,
        role: full?.user_role || full?.role || "",
      };
    });
  }, [selectedDepartment, users]);

  const visibleMembers = showAllMembers
    ? departmentMembers
    : departmentMembers.slice(0, 5);

  const autoCloseTime = useMemo(
    () => getLatestShiftAutoCloseTime(departmentShifts),
    [departmentShifts]
  );

  const updateDepartmentFinishTime = async (nextTime: string | null) => {
    if (!selectedDepartment || !canManageConfiguration || savingFinishTime) return;
    const deptId = String(selectedDepartment.id);
    const prevTime = selectedDepartment.finish_time ?? null;
    setDepartments((prev) =>
      prev.map((d) => (String(d.id) === deptId ? { ...d, finish_time: nextTime } : d))
    );
    setSavingFinishTime(true);
    try {
      const res = await fetch("/api/departments", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: deptId, finish_time: nextTime }),
      });
      if (!res.ok) throw new Error("save_failed");
      const data = await res.json();
      if (data?.department) {
        setDepartments((prev) =>
          prev.map((d) => (String(d.id) === deptId ? { ...d, ...data.department } : d))
        );
      }
      toast.success(t("v2.finishTimeSaved"));
    } catch {
      setDepartments((prev) =>
        prev.map((d) => (String(d.id) === deptId ? { ...d, finish_time: prevTime } : d))
      );
      toast.error(t("toast.companySaveError"));
    } finally {
      setSavingFinishTime(false);
    }
  };

  const tabOptions = useMemo(() => {
    const base: { value: SettingsTab; label: string }[] = [];
    if (SETTINGS_LEGACY_UI.showMyProfileTab && canSeeProfile) {
      base.push({ value: "my", label: t("tabs.myProfile") });
    }
    base.push({ value: "notifications", label: t("tabs.notifications") });
    if (SETTINGS_LEGACY_UI.showCompanyTab && isCompanyOwner) {
      base.push({ value: "company", label: t("tabs.company") });
    }
    if (canManageConfiguration) {
      base.push({ value: "departments", label: t("tabs.departmentsShifts") });
      base.push({ value: "days_off", label: t("tabs.companyDaysOff") });
    }
    if (SETTINGS_LEGACY_UI.showDataSecurityTab && canSeeDataSecurity) {
      base.push({ value: "data", label: t("tabs.dataSecurity") });
    }
    return base;
  }, [canManageConfiguration, canSeeDataSecurity, canSeeProfile, isCompanyOwner, t]);

  useEffect(() => {
    if (loading || !user || tabOptions.length === 0) return;
    if (!tabOptions.some((tab) => tab.value === selectedSettings)) {
      setSelectedSettings(tabOptions[0].value);
    }
  }, [loading, selectedSettings, tabOptions, user]);

  const sortedDaysOff = useMemo(
    () => [...daysOff].sort((a, b) => a.date.localeCompare(b.date)),
    [daysOff]
  );

  const nextDayOffId = useMemo(() => {
    const todayIso = new Date().toISOString().slice(0, 10);
    return sortedDaysOff.find((d) => d.date >= todayIso)?.id || null;
  }, [sortedDaysOff]);

  const openAddDayOffModal = () => {
    setEditingDayOffId(null);
    setDayOffForm({
      name: "",
      date: new Date().toISOString().slice(0, 10),
      repeats: "none",
      scope: "company",
      departmentIds: [],
      shiftIds: [],
    });
    setShowDayOffModal(true);
  };

  const openEditDayOffModal = (entry: CompanyDayOff) => {
    setEditingDayOffId(entry.id);
    setDayOffForm({
      name: entry.name,
      date: entry.date,
      repeats: entry.repeats,
      scope: entry.scope,
      departmentIds: [...entry.departmentIds],
      shiftIds: [...entry.shiftIds],
    });
    setShowDayOffModal(true);
  };

  const saveDayOff = async () => {
    const trimmedName = dayOffForm.name.trim();
    if (!trimmedName || !dayOffForm.date) return;
    if (dayOffForm.scope === "departments" && !dayOffForm.departmentIds.length) {
      toast.error(t("v2.departmentsOff"));
      return;
    }
    if (dayOffForm.scope === "shifts" && !dayOffForm.shiftIds.length) {
      toast.error(t("v2.shiftsOff"));
      return;
    }
    try {
      const res = await fetch("/api/days-off", {
        method: editingDayOffId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          editingDayOffId
            ? { id: editingDayOffId, ...dayOffForm, name: trimmedName }
            : { ...dayOffForm, name: trimmedName }
        ),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.id) {
        toast.error(data?.error || t("toast.companySaveError"));
        return;
      }
      if (editingDayOffId) {
        setDaysOff((prev) => prev.map((item) => (item.id === editingDayOffId ? data : item)));
      } else {
        setDaysOff((prev) => [...prev, data]);
      }
      setShowDayOffModal(false);
    } catch {
      toast.error(t("toast.companySaveError"));
    }
  };

  const deleteDayOff = async (id: string) => {
    if (!canManageConfiguration) return;
    try {
      const res = await fetch(`/api/days-off?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        toast.error(t("toast.companySaveError"));
        return;
      }
      setDaysOff((prev) => prev.filter((item) => item.id !== id));
    } catch {
      toast.error(t("toast.companySaveError"));
    }
  };

  const toggleDayOffDepartment = (depId: string) => {
    setDayOffForm((prev) => {
      const exists = prev.departmentIds.includes(depId);
      return {
        ...prev,
        departmentIds: exists
          ? prev.departmentIds.filter((id) => id !== depId)
          : [...prev.departmentIds, depId],
      };
    });
  };

  const toggleDayOffShift = (shiftId: string) => {
    setDayOffForm((prev) => {
      const exists = prev.shiftIds.includes(shiftId);
      return {
        ...prev,
        shiftIds: exists
          ? prev.shiftIds.filter((id) => id !== shiftId)
          : [...prev.shiftIds, shiftId],
      };
    });
  };

  if (loading || !user) {
    return (
      <div className={styles.page}>
        <Loader block small />
        <Loader block />
        <Loader block />
      </div>
    );
  }

  const roleBadgeLabel =
    company?.main_admin_id === user.id ? t("v2.ownerBadge") : getRoles(user.role);

  return (
    <div className={styles.page}>
      <PageHeader
        title={t("v2.pageTitle")}
        badge={roleBadgeLabel}
        subtitle={t("v2.pageSubtitle")}
      />

      {tabOptions.length > 0 ? (
        <SegmentedTabs
          options={tabOptions}
          value={selectedSettings}
          onChange={(next) => setSelectedSettings(next)}
        />
      ) : (
        <Card className={styles.sectionCard}>
          <div className={styles.cardLeadGroup}>
            <span className={`${styles.iconTile} ${styles.iconTileDanger}`}>
              <AlertIcon />
            </span>
            <div className={styles.cardHeaderText}>
              <h3 className={styles.cardTitle}>{t("v2.noAccessTitle")}</h3>
              <p className={styles.caption}>{t("v2.noAccessDescription")}</p>
            </div>
          </div>
        </Card>
      )}

      {selectedSettings === "notifications" && <NotificationSettingsTab />}

      {selectedSettings === "departments" && canManageConfiguration && (
        <div className={styles.splitLayout}>
          <Card className={styles.departmentsCard}>
            <div className={styles.departmentsHeader}>
              <span className={styles.overline}>{t("v2.departmentsLabel")}</span>
              {canManageConfiguration && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setNewDeparmentName("");
                    setShowAddDepartment(true);
                  }}
                >
                  <PlusIcon />
                  <span>{t("v2.addDepartmentShort")}</span>
                </Button>
              )}
            </div>

            {departments.map((dep) => {
              const isActive = selectedDepartment?.id === dep.id;
              const memberCount = dep.users?.length ?? 0;
              const depShiftCount = shifts.filter(
                (s) => !s.department_id || String(s.department_id) === String(dep.id)
              ).length;
              return (
                <div
                  key={`dep-nav-${dep.id}`}
                  className={`${styles.deptRow} ${isActive ? styles.deptRowActive : ""}`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDepartmentId(String(dep.id));
                      setShowAllMembers(false);
                    }}
                    className={styles.deptSelectBtn}
                  >
                    <span className={styles.deptName}>{tr(dep.name)}</span>
                    <span className={styles.deptMeta}>
                      {t("v2.departmentMeta", {
                        shifts: depShiftCount,
                        people: memberCount,
                      })}
                    </span>
                  </button>

                  {canManageConfiguration && (
                    <button
                      type="button"
                      onClick={() => {
                        setDepartmentToDelete(dep);
                        setShowDeleteDepartment(true);
                      }}
                      className={styles.deptDeleteBtn}
                      aria-label={t("common.delete")}
                    >
                      <TrashIcon />
                    </button>
                  )}
                </div>
              );
            })}
          </Card>

          {selectedDepartment && (
            <div className={styles.detailColumn}>
              <div className={styles.detailTitleRow}>
                <h3 className={styles.detailTitle}>{tr(selectedDepartment.name)}</h3>
                <p className={styles.caption}>
                  {t("v2.membersSubtitle", { count: departmentMembers.length })}
                </p>
              </div>

              <Card className={styles.sectionCard}>
                <div className={styles.cardHeader}>
                  <div className={styles.cardHeaderText}>
                    <h3 className={styles.cardTitle}>{t("v2.shiftsTitle")}</h3>
                    <p className={styles.caption}>{t("v2.shiftsSubtitle")}</p>
                  </div>
                  {canManageConfiguration && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setShowAddShift(true)}
                    >
                      <PlusIcon />
                      <span>{t("v2.addShift")}</span>
                    </Button>
                  )}
                </div>

                {departmentShifts.length === 0 ? (
                  <div className={styles.emptyState}>{t("v2.noShifts")}</div>
                ) : (
                  <div>
                    <div className={`${styles.tableColumns} ${styles.shiftsGrid}`}>
                      <span className={styles.overline}>{t("v2.colShift")}</span>
                      <span className={styles.overline}>{t("v2.colHours")}</span>
                      <span className={styles.overline}>{t("v2.colDays")}</span>
                      <span className={styles.overline}>{t("v2.colUsuallyOnIt")}</span>
                      <span className={styles.overline} />
                    </div>

                    {departmentShifts.map((shift, index) => {
                      const shiftDays = getShiftDays(shift.id);
                      return (
                        <div
                          key={`shift-row-${shift.id}`}
                          className={`${styles.tableRow} ${styles.shiftsGrid}`}
                        >
                          <span className={styles.rowTitle}>
                            {t("v2.colShift").charAt(0) +
                              t("v2.colShift").slice(1).toLowerCase()}{" "}
                            #{index + 1}
                          </span>
                          <span className={styles.rowText}>{shift.name}</span>
                          <div className={styles.daysRow}>
                            {dayLetters.map((letter, idx) => (
                              <button
                                key={`${shift.id}-day-${idx}`}
                                type="button"
                                disabled={!canManageConfiguration}
                                onClick={() => toggleShiftDay(shift.id, idx)}
                                className={`${styles.dayPill} ${
                                  shiftDays[idx] ? styles.dayPillActive : ""
                                }`}
                                aria-label={dayShortNames[idx]}
                                aria-pressed={shiftDays[idx]}
                              >
                                {letter}
                              </button>
                            ))}
                          </div>
                          <span className={styles.rowMeta}>
                            {t("v2.departmentMeta", {
                              shifts: 1,
                              people: departmentMembers.length,
                            })
                              .split("·")[1]
                              ?.trim()}
                          </span>
                          <div className={styles.rowActions}>
                            {canManageConfiguration && (
                              <>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => setEditingShiftDays(shift)}
                                >
                                  {t("v2.edit")}
                                </Button>
                                <Button
                                  variant="secondary"
                                  size="iconSm"
                                  aria-label={t("common.delete")}
                                  onClick={() => {
                                    setShiftToDelete(shift);
                                    setShowDeleteShift(true);
                                  }}
                                >
                                  <TrashIcon />
                                </Button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className={styles.autoCloseNote}>
                  <span className={styles.autoCloseIcon}>
                    <ClockIcon />
                  </span>
                  <span>
                    {t("v2.autoCloseNote", {
                      time: autoCloseTime ?? t("v2.autoCloseFallback"),
                    })}
                  </span>
                </div>

                <div className={styles.finishTimeRow}>
                  <div className={styles.cardHeaderText}>
                    <strong className={styles.finishTimeTitle}>
                      {t("v2.finishTimeTitle")}
                    </strong>
                    <p className={styles.caption}>{t("v2.finishTimeSubtitle")}</p>
                  </div>
                  <div className={styles.finishTimeControls}>
                    <Input
                      type="time"
                      aria-label={t("v2.finishTimeTitle")}
                      disabled={!canManageConfiguration}
                      value={finishTimeDraft[String(selectedDepartment.id)] ?? selectedDepartment.finish_time ?? ""}
                      onChange={(e) => {
                        const deptId = String(selectedDepartment.id);
                        setFinishTimeDraft((prev) => ({ ...prev, [deptId]: e.target.value }));
                      }}
                      onBlur={() => {
                        const deptId = String(selectedDepartment.id);
                        const draft = finishTimeDraft[deptId];
                        if (draft === undefined) return;
                        const normalized = draft.trim() || null;
                        setFinishTimeDraft((prev) => {
                          const next = { ...prev };
                          delete next[deptId];
                          return next;
                        });
                        if (normalized !== (selectedDepartment.finish_time ?? null)) {
                          void updateDepartmentFinishTime(normalized);
                        }
                      }}
                      className={styles.finishTimeInput}
                    />
                    {(finishTimeDraft[String(selectedDepartment.id)] ?? selectedDepartment.finish_time) && canManageConfiguration && (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={savingFinishTime}
                        onClick={() => {
                          const deptId = String(selectedDepartment.id);
                          setFinishTimeDraft((prev) => {
                            const next = { ...prev };
                            delete next[deptId];
                            return next;
                          });
                          void updateDepartmentFinishTime(null);
                        }}
                      >
                        {t("v2.finishTimeClear")}
                      </Button>
                    )}
                  </div>
                </div>
              </Card>

              <Card className={styles.sectionCard}>
                <div className={styles.cardHeader}>
                  <div className={styles.cardHeaderText}>
                    <h3 className={styles.cardTitle}>{t("v2.workingDaysTitle")}</h3>
                    <p className={styles.caption}>{t("v2.workingDaysSubtitle")}</p>
                  </div>
                </div>

                <div className={styles.workingDaysRow}>
                  <div className={styles.daysRow}>
                    {dayLetters.map((letter, idx) => (
                      <button
                        key={`working-day-${idx}`}
                        type="button"
                        disabled={!canManageConfiguration}
                        onClick={() => toggleWorkingDay(idx)}
                        className={`${styles.dayPill} ${styles.dayPillLg} ${
                          selectedWorkingDays[idx] ? styles.dayPillActive : ""
                        }`}
                        aria-label={dayShortNames[idx]}
                        aria-pressed={selectedWorkingDays[idx]}
                      >
                        {letter}
                      </button>
                    ))}
                  </div>
                  <p className={styles.captionSecondary}>
                    {formatDayRangeSummary(
                      selectedWorkingDays,
                      dayShortNames,
                      t("v2.workingDaysAll"),
                      t("v2.workingDaysNone"),
                      (days) => t("v2.workingDaysSummary", { days })
                    )}
                  </p>
                </div>
              </Card>

              <Card className={styles.sectionCard}>
                <div className={styles.cardHeader}>
                  <div className={styles.cardHeaderText}>
                    <h3 className={styles.cardTitle}>{t("v2.peopleTitle")}</h3>
                    <p className={styles.caption}>{t("v2.peopleSubtitle")}</p>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => router.push("/teams-and-roles")}
                  >
                    <PlusIcon />
                    <span>{t("v2.addPerson")}</span>
                  </Button>
                </div>

                <div className={styles.toggleBox}>
                  <Switch
                    checked={leadsCanEditSchedule}
                    onChange={toggleLeadsCanEditSchedule}
                    disabled={!canManageConfiguration}
                    ariaLabel={t("v2.leadsEditSchedule")}
                  />
                  <div className={styles.cardHeaderText}>
                    <span className={styles.toggleTitle}>
                      {t("v2.leadsEditSchedule")}
                    </span>
                    <span className={styles.caption}>
                      {t("v2.leadsEditScheduleHelp")}
                    </span>
                  </div>
                </div>

                {departmentMembers.length === 0 ? (
                  <div className={styles.emptyState}>{t("v2.noMembers")}</div>
                ) : (
                  <div>
                    {visibleMembers.map((member) => (
                      <div key={`member-${member.id}`} className={styles.personRow}>
                        <span className={styles.personAvatar}>
                          {getInitials(member.name)}
                        </span>
                        <div className={styles.personInfo}>
                          <span className={styles.personName}>{member.name}</span>
                          <span className={styles.caption}>
                            {member.role ? getRoles(member.role) : t("v2.defaultSchedule")}
                          </span>
                        </div>
                        <span className={styles.personSchedule}>
                          {departmentShifts[0]?.name || t("v2.defaultSchedule")}
                        </span>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() =>
                            router.push(`/teams-and-roles?scroll_to_id=${member.id}`)
                          }
                        >
                          {t("v2.edit")}
                        </Button>
                      </div>
                    ))}

                    {departmentMembers.length > 5 && (
                      <button
                        type="button"
                        onClick={() => setShowAllMembers((prev) => !prev)}
                        className={styles.showMoreBtn}
                      >
                        {showAllMembers
                          ? t("v2.showFewerPeople")
                          : t("v2.showAllPeople", { count: departmentMembers.length })}
                      </button>
                    )}
                  </div>
                )}
              </Card>
            </div>
          )}
        </div>
      )}

      {selectedSettings === "days_off" && canManageConfiguration && (
        <Card className={styles.sectionCard}>
          <div className={styles.cardHeader}>
            <div className={styles.cardHeaderText}>
              <h3 className={styles.cardTitle}>
                {t("v2.daysOffTitle", { years: "2026–2027" })}
              </h3>
              <p className={styles.caption}>{t("v2.daysOffSubtitle")}</p>
            </div>
            {canManageConfiguration && (
              <Button variant="primary" size="sm" onClick={openAddDayOffModal}>
                <PlusIcon />
                <span>{t("v2.addDayOff")}</span>
              </Button>
            )}
          </div>

          {sortedDaysOff.length === 0 ? (
            <div className={styles.emptyState}>{t("v2.noDaysOff")}</div>
          ) : (
            <div>
              <div className={`${styles.tableColumns} ${styles.daysOffGrid}`}>
                <span className={styles.overline}>{t("v2.colDate")}</span>
                <span className={styles.overline}>{t("v2.colName")}</span>
                <span className={styles.overline}>{t("v2.colWhoIsOff")}</span>
                <span className={styles.overline} />
              </div>

              {sortedDaysOff.map((entry) => {
                const isNext = entry.id === nextDayOffId;
                const parsedDate = new Date(`${entry.date}T12:00:00`);
                const displayDate = Number.isNaN(parsedDate.getTime())
                  ? entry.date
                  : format(parsedDate, "EEE, MMM d, yyyy", { locale: dateLocale });

                let scopeText = t("v2.wholeCompany");
                let scopeTone: "success" | "warning" = "success";
                if (entry.scope === "departments") {
                  scopeTone = "warning";
                  scopeText = t("v2.departmentsOffSummary", {
                    count: entry.departmentIds.length,
                    total: departments.length,
                  });
                } else if (entry.scope === "shifts") {
                  scopeTone = "warning";
                  scopeText = t("v2.shiftsOffSummary", {
                    count: entry.shiftIds.length,
                    total: shifts.length,
                  });
                }

                return (
                  <div
                    key={entry.id}
                    className={`${styles.tableRow} ${styles.daysOffGrid}`}
                  >
                    <div className={styles.dateCell}>
                      <span className={styles.rowTitle}>{displayDate}</span>
                      {isNext && <Badge tone="success">{t("v2.nextBadge")}</Badge>}
                    </div>
                    <span className={styles.rowText}>{entry.name}</span>
                    <StatusLabel tone={scopeTone}>{scopeText}</StatusLabel>
                    <div className={styles.rowActions}>
                      {canManageConfiguration && (
                        <>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => openEditDayOffModal(entry)}
                          >
                            {t("v2.edit")}
                          </Button>
                          <Button
                            variant="secondary"
                            size="iconSm"
                            aria-label={t("common.delete")}
                            onClick={() => deleteDayOff(entry.id)}
                          >
                            <TrashIcon />
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <p className={styles.caption}>{t("v2.daysOffFooter")}</p>
        </Card>
      )}

      {SETTINGS_LEGACY_UI.showMyProfileTab &&
        selectedSettings === "my" &&
        canSeeProfile && (
        <div className={styles.tabStack}>
          <Card className={styles.sectionCard}>
            <div className={styles.profileHeader}>
              <div className={styles.profileIdentity}>
                <span className={styles.profileAvatar}>{getInitials(user.name)}</span>
                <div className={styles.profileMeta}>
                  <div className={styles.profileNameRow}>
                    <h2 className={styles.profileName}>{user.name}</h2>
                    <Badge tone="brand">{getRoles(user.role)}</Badge>
                  </div>
                  <p className={styles.caption}>
                    {user.email} · {user.department ? tr(user.department) : t("v2.unassignedDepartment")}
                  </p>
                </div>
              </div>
              <Button
                variant="primary"
                size="sm"
                disabled={!dataChanged || !canEditBasicProfile}
                onClick={saveUser}
              >
                {t("common.saveChanges")}
              </Button>
            </div>
          </Card>

          <Card className={styles.sectionCard}>
            <div className={styles.cardHeader}>
              <div className={styles.cardHeaderText}>
                <h3 className={styles.cardTitle}>{t("v2.personalInfoTitle")}</h3>
                <p className={styles.caption}>{t("v2.personalInfoSubtitle")}</p>
              </div>
            </div>

            <div className={styles.formGrid}>
              <Field label={t("v2.fullName")}>
                <Input
                  value={user.name}
                  disabled={!canEditBasicProfile}
                  onChange={(e) => changeUser({ ...user, name: e.target.value })}
                />
              </Field>
              <Field label={t("v2.role")}>
                <Input value={getRoles(user.role)} disabled />
              </Field>
              <Field label={t("v2.email")}>
                <Input
                  value={user.email}
                  disabled={!canEditFullProfile}
                  onChange={(e) => changeUser({ ...user, email: e.target.value })}
                />
              </Field>
              <Field label={t("v2.phone")}>
                <Input
                  type="tel"
                  inputMode="tel"
                  placeholder={t("profile.phonePlaceholder")}
                  value={user?.phone ?? ""}
                  disabled={!canEditBasicProfile}
                  onChange={(e) =>
                    changeUser({
                      ...user,
                      phone: generatePhoneNumber(e.target.value),
                    })
                  }
                />
              </Field>
              <Field label={t("v2.department")}>
                <Input
                  value={user.department ? tr(user.department) : ""}
                  placeholder={t("v2.unassignedDepartment")}
                  disabled
                />
              </Field>
            </div>
          </Card>

          {canEditFullProfile && (
            <Card className={`${styles.sectionCard} ${styles.dangerCard}`}>
              <div className={styles.dangerBanner}>
                <div className={styles.cardLeadGroup}>
                  <span className={`${styles.iconTile} ${styles.iconTileDanger}`}>
                    <AlertIcon />
                  </span>
                  <div className={styles.cardHeaderText}>
                    <h3 className={styles.cardTitle}>{t("profile.dangerZone")}</h3>
                    <p className={styles.caption}>{t("profile.dangerDescription")}</p>
                  </div>
                </div>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => setShowSubmitArchive(true)}
                >
                  {t("profile.archiveButton")}
                </Button>
              </div>
            </Card>
          )}
        </div>
      )}

      {SETTINGS_LEGACY_UI.showCompanyTab &&
        selectedSettings === "company" &&
        isCompanyOwner &&
        company && (
          <div className={styles.tabStack}>
            <Card className={styles.sectionCard}>
              <div className={styles.cardHeader}>
                <div className={styles.cardLeadGroup}>
                  <span className={`${styles.iconTile} ${styles.iconTileBrand}`}>
                    <ShieldIcon />
                  </span>
                  <div className={styles.cardHeaderText}>
                    <h3 className={styles.cardTitle}>{t("v2.mainAdminTitle")}</h3>
                    <p className={styles.caption}>
                      {t("v2.mainAdminSubtitle", { company: companyName ?? "" })}
                    </p>
                  </div>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setShowAssignAnotherAdmin(true)}
                >
                  {t("company.assignAdmin")}
                </Button>
              </div>

              <div className={styles.ownerBar}>
                <div className={styles.ownerIdentity}>
                  <span className={styles.personAvatar}>
                    {getInitials(company.admin_name)}
                  </span>
                  <div className={styles.cardHeaderText}>
                    <span className={styles.rowTitle}>{company.admin_name}</span>
                    <span className={styles.caption}>{t("v2.currentOwnerLabel")}</span>
                  </div>
                </div>
                <Badge tone="brand">{t("v2.ownerBadge")}</Badge>
              </div>
            </Card>

            <Card className={styles.sectionCard}>
              <div className={styles.cardHeader}>
                <div className={styles.cardHeaderText}>
                  <h3 className={styles.cardTitle}>{t("v2.companyDataTitle")}</h3>
                  <p className={styles.caption}>{t("v2.companyDataSubtitle")}</p>
                </div>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={!allowSave}
                  onClick={() => sendCompany(company)}
                >
                  {t("common.saveChanges")}
                </Button>
              </div>
              <div className={styles.formGrid}>
                <Field label={t("v2.companyName")}>
                  <Input
                    value={company.name}
                    onChange={(e) => {
                      setCompany({ ...company, name: e.target.value });
                      setAllowSave(true);
                    }}
                  />
                </Field>
                <Field label={t("v2.companyPlan")}>
                  <Input value={company.plan_name} disabled />
                </Field>
                <Field label={t("v2.companyCreatedAt")}>
                  <Input
                    value={format(new Date(company.created_at), "MMM d, yyyy", { locale: dateLocale })}
                    disabled
                  />
                </Field>
              </div>
            </Card>

            <Card className={styles.sectionCard}>
              <div className={styles.cardHeader}>
                <div className={styles.cardHeaderText}>
                  <h3 className={styles.cardTitle}>{t("v2.subscriptionTitle")}</h3>
                  <p className={styles.caption}>{t("v2.subscriptionSubtitle")}</p>
                </div>
                {subscriptionInfo &&
                  !subscriptionInfo.billingExempt &&
                  subscriptionInfo.isOwner &&
                  (subscriptionInfo.status === "active" ||
                  subscriptionInfo.status === "trialing" ? (
                    subscriptionInfo.cancelAtPeriodEnd ? (
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={billingBusy}
                        onClick={() => handleSubscriptionAction("resume")}
                      >
                        {billingBusy
                          ? t("v2.subscriptionUpdating")
                          : t("v2.subscriptionResume")}
                      </Button>
                    ) : (
                      <Button
                        variant="danger"
                        size="sm"
                        disabled={billingBusy}
                        onClick={() => handleSubscriptionAction("cancel")}
                      >
                        {billingBusy
                          ? t("v2.subscriptionUpdating")
                          : t("v2.subscriptionCancel")}
                      </Button>
                    )
                  ) : subscriptionInfo.status === "canceled" &&
                    subscriptionInfo.cancelAtPeriodEnd ? (
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={billingBusy}
                      onClick={() => handleSubscriptionAction("resume")}
                    >
                      {billingBusy
                        ? t("v2.subscriptionUpdating")
                        : t("v2.subscriptionResume")}
                    </Button>
                  ) : null)}
              </div>
              <div className={styles.formGrid}>
                <Field label={t("v2.companyPlan")}>
                  <Input
                    value={subscriptionInfo?.planName || company.plan_name || "—"}
                    disabled
                  />
                </Field>
                <Field label={t("v2.subscriptionStatus")}>
                  <Input
                    value={
                      !subscriptionInfo
                        ? "—"
                        : subscriptionInfo.billingExempt
                          ? t("v2.subscriptionStatusExempt")
                          : subscriptionInfo.cancelAtPeriodEnd &&
                              (subscriptionInfo.status === "active" ||
                                subscriptionInfo.status === "trialing")
                            ? t("v2.subscriptionStatusCancelsOn", {
                                date: subscriptionInfo.dateTo || "",
                              })
                            : subscriptionInfo.status === "active"
                              ? t("v2.subscriptionStatusActive")
                              : subscriptionInfo.status === "trialing"
                                ? t("v2.subscriptionStatusTrialing")
                                : subscriptionInfo.status === "canceled"
                                  ? t("v2.subscriptionStatusCanceled")
                                  : subscriptionInfo.status === "past_due"
                                    ? t("v2.subscriptionStatusPastDue")
                                    : t("v2.subscriptionStatusNone")
                    }
                    disabled
                  />
                </Field>
              </div>
            </Card>
          </div>
        )}

      {SETTINGS_LEGACY_UI.showDataSecurityTab &&
        selectedSettings === "data" &&
        canSeeDataSecurity && (
        <div className={styles.tabStack}>
          <Card className={styles.sectionCard}>
            <div className={styles.cardHeader}>
              <div className={styles.cardLeadGroup}>
                <span className={`${styles.iconTile} ${styles.iconTileBrand}`}>
                  <KeyIcon />
                </span>
                <div className={styles.cardHeaderText}>
                  <div className={styles.cardTitleRow}>
                    <h3 className={styles.cardTitle}>{t("v2.smrtTitle")}</h3>
                    {!canEditAppSettings && (
                      <Badge tone="neutral">{t("v2.dataReadonlyNote")}</Badge>
                    )}
                  </div>
                  <p className={styles.caption}>{t("v2.smrtSubtitle")}</p>
                </div>
              </div>
              <Button
                variant="primary"
                size="sm"
                disabled={!canEditAppSettings || !smrtApiKey.trim()}
                onClick={saveIntegration}
              >
                {t("common.saveChanges")}
              </Button>
            </div>

            <Field label={t("v2.smrtKeyLabel")} helper={t("v2.smrtKeyHelper")}>
              <Input
                type="password"
                value={smrtApiKey}
                autoComplete="new-password"
                disabled={!canEditAppSettings}
                placeholder={t("company.smrtApiKeyPlaceholder")}
                onChange={(e) => setSmrtApiKey(e.target.value)}
              />
            </Field>
          </Card>

          <Card className={styles.sectionCard}>
            <div className={styles.cardHeader}>
              <div className={styles.cardLeadGroup}>
                <span className={`${styles.iconTile} ${styles.iconTileBrand}`}>
                  <PlugIcon />
                </span>
                <div className={styles.cardHeaderText}>
                  <div className={styles.cardTitleRow}>
                    <h3 className={styles.cardTitle}>{t("v2.invenassetTitle")}</h3>
                    {isManager && invenasset?.connection?.company_name && (
                      <Badge tone="neutral">
                        {invenasset.connection.company_name}
                      </Badge>
                    )}
                    {isManager ? (
                      <StatusLabel tone={tone}>{t(label)}</StatusLabel>
                    ) : (
                      <Badge tone="neutral">{t("v2.dataReadonlyNote")}</Badge>
                    )}
                  </div>
                  <p className={styles.caption}>
                    {isManager ? t(description) : t("v2.invenassetManagerOnly")}
                  </p>
                </div>
              </div>
              {isManager && (
                <div className={styles.rowActions}>
                  {!invenasset?.connection?.active && (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={
                        !canEditAppSettings ||
                        !invenasset?.configured ||
                        invenassetBusy ||
                        invenassetError
                      }
                      onClick={connectInvenasset}
                    >
                      {t(
                        invenasset?.connection
                          ? "invenasset.reconnect"
                          : "invenasset.connect"
                      )}
                    </Button>
                  )}
                  {invenasset?.connection && (
                    <Button
                      variant="danger"
                      size="sm"
                      disabled={!canEditAppSettings || invenassetBusy}
                      onClick={disconnectInvenasset}
                    >
                      {t("invenasset.disconnect")}
                    </Button>
                  )}
                </div>
              )}
            </div>
          </Card>
        </div>
      )}

      <Modal
        open={Boolean(showAddDepartment && canManageConfiguration)}
        onClose={() => setShowAddDepartment(false)}
        title={t("department.addTitle")}
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowAddDepartment(false)}>
              {t("common.cancel")}
            </Button>
            <Button variant="primary" onClick={addDepartment}>
              {t("common.confirm")}
            </Button>
          </>
        }
      >
        <Field label={t("department.nameLabel")}>
          <Input
            placeholder={t("department.namePlaceholder")}
            value={newDeparmentName}
            onChange={(e) => setNewDeparmentName(e.target.value)}
          />
        </Field>
      </Modal>

      <Modal
        open={Boolean(
          showDeleteDepartment && departmentToDelete?.users && canManageConfiguration
        )}
        onClose={() => setShowDeleteDepartment(false)}
        title={t("department.deleteTitle", { name: tr(departmentToDelete?.name ?? "") })}
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowDeleteDepartment(false)}>
              {t("common.cancel")}
            </Button>
            {departmentToDelete?.users?.length === 0 && (
              <Button
                variant="danger"
                onClick={() =>
                  editDepartment({ ...departmentToDelete, is_main: false })
                }
              >
                {t("common.delete")}
              </Button>
            )}
          </>
        }
      >
        {departmentToDelete?.users && departmentToDelete.users.length > 0 ? (
          <div className={styles.sectionCard}>
            <p className={styles.rowText}>{t("department.usersRemain")}</p>
            <div>
              {departmentToDelete.users.map((member: User) => (
                <Link
                  href={`/teams-and-roles?scroll_to_id=${member.id}`}
                  key={`dep-delete-user-${member.id}`}
                  className={styles.userListLink}
                >
                  {member.name}
                </Link>
              ))}
            </div>
            <p className={styles.captionSecondary}>{t("department.changeFirst")}</p>
          </div>
        ) : (
          <p className={styles.rowText}>{t.rich("department.afterDelete", { strong })}</p>
        )}
      </Modal>

      <Modal
        open={Boolean(showAddShift && canManageConfiguration)}
        onClose={() => setShowAddShift(false)}
        title={t("shift.addTitle")}
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowAddShift(false)}>
              {t("common.cancel")}
            </Button>
            <Button variant="primary" onClick={addShift}>
              {t("common.confirm")}
            </Button>
          </>
        }
      >
        <div className={styles.modalRow}>
          <Field label={t("shift.from")}>
            <Input
              type="time"
              value={shiftFrom}
              onChange={(e) => setShiftFrom(e.target.value)}
              required
            />
          </Field>
          <Field label={t("shift.to")}>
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
        open={Boolean(showDeleteShift && shiftToDelete && canManageConfiguration)}
        onClose={() => setShowDeleteShift(false)}
        title={t("shift.deleteTitle", { name: shiftToDelete?.name ?? "" })}
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowDeleteShift(false)}>
              {t("common.cancel")}
            </Button>
            {shiftToDelete && (
              <Button
                variant="danger"
                onClick={() => editShift({ ...shiftToDelete, archived: true })}
              >
                {t("common.delete")}
              </Button>
            )}
          </>
        }
      >
        <p className={styles.rowText}>{t("shift.afterDelete")}</p>
      </Modal>

      <Modal
        open={Boolean(editingShiftDays && canManageConfiguration)}
        onClose={() => setEditingShiftDays(null)}
        title={t("v2.editShiftDaysTitle")}
        subtitle={editingShiftDays?.name}
        footer={
          <Button variant="primary" onClick={() => setEditingShiftDays(null)}>
            {t("common.close")}
          </Button>
        }
      >
        {editingShiftDays && (
          <div className={styles.sectionCard}>
            <p className={styles.captionSecondary}>{t("v2.editShiftDaysSubtitle")}</p>
            <div className={styles.daysRow}>
              {dayLetters.map((letter, idx) => {
                const days = getShiftDays(editingShiftDays.id);
                return (
                  <button
                    key={`modal-shift-day-${idx}`}
                    type="button"
                    onClick={() => toggleShiftDay(editingShiftDays.id, idx)}
                    className={`${styles.dayPill} ${styles.dayPillLg} ${
                      days[idx] ? styles.dayPillActive : ""
                    }`}
                    aria-label={dayShortNames[idx]}
                    aria-pressed={days[idx]}
                  >
                    {letter}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(showDayOffModal && canManageConfiguration)}
        onClose={() => setShowDayOffModal(false)}
        title={editingDayOffId ? t("v2.dayOffModalEditTitle") : t("v2.dayOffModalAddTitle")}
        subtitle={t("v2.dayOffModalSubtitle")}
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowDayOffModal(false)}>
              {t("common.cancel")}
            </Button>
            <Button variant="primary" onClick={saveDayOff}>
              {editingDayOffId ? t("v2.saveDayOff") : t("v2.addDayOff")}
            </Button>
          </>
        }
      >
        <Field label={t("v2.dayOffName")}>
          <Input
            placeholder={t("v2.dayOffNamePlaceholder")}
            value={dayOffForm.name}
            onChange={(e) => setDayOffForm({ ...dayOffForm, name: e.target.value })}
          />
        </Field>

        <div className={styles.modalRow}>
          <Field label={t("v2.dayOffDate")}>
            <Input
              type="date"
              value={dayOffForm.date}
              onChange={(e) => setDayOffForm({ ...dayOffForm, date: e.target.value })}
            />
          </Field>
          <Field label={t("v2.dayOffRepeats")}>
            <Select
              value={dayOffForm.repeats}
              onChange={(e) =>
                setDayOffForm({
                  ...dayOffForm,
                  repeats: e.target.value as DayOffRepeat,
                })
              }
            >
              <option value="none">{t("v2.repeatNone")}</option>
              <option value="yearly">{t("v2.repeatYearly")}</option>
              <option value="monthly">{t("v2.repeatMonthly")}</option>
            </Select>
          </Field>
        </div>

        <Field label={t("v2.whoIsOff")}>
          <SegmentedTabs
            fullWidth
            value={dayOffForm.scope}
            onChange={(scope) => setDayOffForm({ ...dayOffForm, scope })}
            options={[
              { value: "company", label: t("v2.wholeCompany") },
              { value: "departments", label: t("v2.someDepartments") },
              { value: "shifts", label: t("v2.someShifts") },
            ]}
          />
        </Field>

        {dayOffForm.scope === "departments" && (
          <Field label={t("v2.departmentsOff")}>
            <div className={styles.checklistGrid}>
              {departments.map((dep) => {
                const depId = String(dep.id);
                return (
                  <label key={`dayoff-dep-${depId}`} className={styles.checkOption}>
                    <input
                      type="checkbox"
                      checked={dayOffForm.departmentIds.includes(depId)}
                      onChange={() => toggleDayOffDepartment(depId)}
                    />
                    <span>{tr(dep.name)}</span>
                  </label>
                );
              })}
            </div>
          </Field>
        )}

        {dayOffForm.scope === "shifts" && (
          <Field label={t("v2.shiftsOff")}>
            <div className={styles.checklistGrid}>
              {shifts.map((shift) => {
                const shiftId = String(shift.id);
                const depName = shift.department_id
                  ? deptNameById.get(String(shift.department_id))
                  : "";
                return (
                  <label key={`dayoff-shift-${shiftId}`} className={styles.checkOption}>
                    <input
                      type="checkbox"
                      checked={dayOffForm.shiftIds.includes(shiftId)}
                      onChange={() => toggleDayOffShift(shiftId)}
                    />
                    <span>{depName ? `${shift.name} — ${tr(depName)}` : shift.name}</span>
                  </label>
                );
              })}
            </div>
          </Field>
        )}
      </Modal>

      <Modal
        open={Boolean(showSubmitArchive && canEditFullProfile)}
        onClose={() => setShowSubmitArchive(false)}
        title={t("archive.title")}
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowSubmitArchive(false)}>
              {t("common.cancel")}
            </Button>
            <Button variant="danger" onClick={() => archiveUserAccount(user)}>
              {t("archive.confirmButton")}
            </Button>
          </>
        }
      >
        <p className={styles.rowText}>{t.rich("archive.warning", { strong })}</p>
        <p className={styles.captionSecondary}>{t("archive.managerOnly")}</p>
      </Modal>

      <Modal
        open={Boolean(showAssignAnotherAdmin && isCompanyOwner)}
        onClose={() => setShowAssignAnotherAdmin(false)}
        title={t("assignAdmin.title")}
        subtitle={t("v2.assignAdminSubtitle")}
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setShowAssignAnotherAdmin(false)}
            >
              {t("common.close")}
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                if (selectedNewAdmin && company) {
                  sendCompany({ ...company, main_admin_id: selectedNewAdmin });
                }
              }}
            >
              {t("common.confirm")}
            </Button>
          </>
        }
      >
        <div className={styles.radioList}>
          {users.map((member: User) => {
            const isSelected = member.id === selectedNewAdmin;
            return (
              <label
                key={`assign_another_user_${member.id}`}
                className={`${styles.radioOption} ${
                  isSelected ? styles.radioOptionActive : ""
                }`}
              >
                <span className={styles.radioOptionLeft}>
                  <input
                    type="radio"
                    className={styles.radioInput}
                    checked={isSelected}
                    onChange={() => setSelectedNewAdmin(member.id)}
                    name="select-another-admin"
                  />
                  <span className={styles.personAvatar}>
                    {getInitials(member.name)}
                  </span>
                  <span className={styles.rowTitle}>{member.name}</span>
                </span>
                <Badge tone={isSelected ? "brand" : "neutral"}>
                  {capitalize(member.user_role)}
                </Badge>
              </label>
            );
          })}
        </div>
      </Modal>
    </div>
  );
}
