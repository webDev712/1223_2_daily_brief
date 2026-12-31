"use client";

import { useTranslations } from "next-intl";
import Loader from "@/app/src/components/Loader";
import UserCircle from "@/app/src/components/UserCircle";
import { Badge, SegmentedTabs } from "@/app/src/ui";
import type { Department, SavedBrief, User } from "@/lib/types";
import {
  UNASSIGNED_EMPLOYEE_ID,
  type BriefViewMode,
  type EmployeeOption,
} from "./employeeBriefHelpers";
import styles from "./briefViewBar.module.css";

interface Props {
  viewMode: BriefViewMode;
  onChangeViewMode: (mode: BriefViewMode) => void;
  loading: boolean;
  departmentsLoading: boolean;
  departmentsToDisplay: Department[];
  selectedDepartment: string | null;
  onSelectDepartment: (departmentId: string) => void;
  allBriefs: SavedBrief[];
  dateString: string;
  user: User;
  manager: boolean;
  employees: EmployeeOption[];
  selectedEmployeeId: string;
  onSelectEmployee: (employeeId: string) => void;
  unassignedCount: number;
  showCantSeeDepartment?: boolean;
  onCantSeeDepartment?: () => void;
  tr?: (text?: string | null) => string;
}

export default function BriefViewBar({
  viewMode,
  onChangeViewMode,
  loading,
  departmentsLoading,
  departmentsToDisplay,
  selectedDepartment,
  onSelectDepartment,
  allBriefs,
  dateString,
  user,
  manager,
  employees,
  selectedEmployeeId,
  onSelectEmployee,
  unassignedCount,
  showCantSeeDepartment = false,
  onCantSeeDepartment,
  tr = (text) => text ?? "",
}: Props) {
  const t = useTranslations("DailyBrief");
  const sortedDepartments = [...departmentsToDisplay].sort((a, b) => a.name.localeCompare(b.name));
  const cantSeeButton = showCantSeeDepartment && onCantSeeDepartment ? (
    <button
      type="button"
      className={`${styles.pill} ${styles.pillDashed}`}
      onClick={onCantSeeDepartment}
    >
      Can&apos;t see your department?
    </button>
  ) : null;

  return (
    <div className={styles.bar}>
      <div className={styles.modeRow}>
        <SegmentedTabs<BriefViewMode>
          value={viewMode}
          onChange={onChangeViewMode}
          options={[
            { value: "department", label: t("view_by_departments") },
            { value: "employee", label: t("view_by_employees") },
          ]}
        />
      </div>

      {viewMode === "department" ? (
        departmentsLoading ? (
          <div className={styles.selectorRow}>
            <span className={styles.label}>{t("choose_department")}</span>
            {cantSeeButton}
            <Loader block small className="brief-leads-skeleton" />
          </div>
        ) : (
          <div className={styles.selectorRow}>
            {sortedDepartments.length > 0 && (
              <span className={styles.label}>{t("choose_department")}</span>
            )}
            {sortedDepartments.map(d => {
              const departmentBriefs = allBriefs.filter(b => b.department_id === d.id && b.date === dateString);
              const journals = departmentBriefs.filter(b => b.is_department_journal);
              const assignedReports = new Map(
                (journals.length ? journals : departmentBriefs)
                  .flatMap(b => b.reports)
                  .filter(r => r.holder_id === user.id && !r.archived && !r.cancelled_at && !r.transfer_at)
                  .map(r => [r.id, r])
              );
              const assigned = assignedReports.size;
              const done = [...assignedReports.values()].filter(r => r.checked).length;
              const progressLabel = !loading && assigned > 0
                ? t("my_assigned_report_progress", { done, assigned })
                : undefined;
              const selected = selectedDepartment === d.id;

              return (
                <button
                  key={d.id}
                  type="button"
                  aria-pressed={selected}
                  title={progressLabel}
                  aria-label={progressLabel ? `${tr(d.name)}: ${progressLabel}` : tr(d.name)}
                  className={`${styles.pill} ${selected ? styles.pillSelected : ""}`}
                  onClick={() => onSelectDepartment(d.id)}
                >
                  <span>{tr(d.name)}</span>
                  {progressLabel && (
                    <Badge tone={done === assigned ? "success" : "warning"} className={styles.counter}>
                      {done}/{assigned}
                    </Badge>
                  )}
                </button>
              );
            })}
            {cantSeeButton}
          </div>
        )
      ) : departmentsLoading ? (
        <div className={`${styles.selectorRow} ${styles.employeeSelectorRow}`}>
          <span className={styles.label}>{t("choose_employee")}</span>
          <Loader block small className="brief-leads-skeleton" />
        </div>
      ) : (
        <div className={`${styles.selectorRow} ${styles.employeeSelectorRow}`}>
          <span className={styles.label}>{t("choose_employee")}</span>
          {employees.map(emp => {
            const selected = selectedEmployeeId === emp.id;
            const progressLabel = !loading && emp.assigned > 0
              ? t("my_assigned_report_progress", { done: emp.done, assigned: emp.assigned })
              : undefined;

            return (
              <button
                key={emp.id}
                type="button"
                aria-pressed={selected}
                title={progressLabel}
                aria-label={progressLabel ? `${emp.name}: ${progressLabel}` : emp.name}
                className={`${styles.pill} ${selected ? styles.pillSelected : ""}`}
                onClick={() => onSelectEmployee(emp.id)}
              >
                <UserCircle round user_name={emp.name} size={20} />
                <span className="rr-mask">{emp.name}</span>
                {emp.isCurrentUser && <span className={styles.youTag}>({t("shift_you")})</span>}
                {emp.onDuty && <span className={styles.dutyDot} aria-hidden="true" />}
                {progressLabel && (
                  <Badge tone={emp.done === emp.assigned ? "success" : "warning"} className={styles.counter}>
                    {emp.done}/{emp.assigned}
                  </Badge>
                )}
              </button>
            );
          })}
          {manager && !loading && unassignedCount > 0 && (
            <button
              type="button"
              aria-pressed={selectedEmployeeId === UNASSIGNED_EMPLOYEE_ID}
              className={`${styles.pill} ${styles.pillUnassigned} ${selectedEmployeeId === UNASSIGNED_EMPLOYEE_ID ? styles.pillUnassignedSelected : ""}`}
              onClick={() => onSelectEmployee(UNASSIGNED_EMPLOYEE_ID)}
            >
              <span>{t("group_unassigned_name")}</span>
              <Badge tone="warning" className={styles.counter}>
                {unassignedCount}
              </Badge>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
