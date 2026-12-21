import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { Button, Field, Input, Modal, Select } from "@/app/src/ui";
import type { Covered, SavedBrief, User } from "@/lib/types";
import { safeUUID } from "@/lib/uuid";
import styles from "./dailyBriefModals.module.css";

interface Props {
  brief: SavedBrief;
  initialDriver: string;
  initialCover?: Covered;
  manager: boolean;
  employees: User[];
  saving: boolean;
  close: () => void;
  save: (brief: SavedBrief, cover: Covered, enableDriving: boolean, reportIds: number[]) => void;
}

export default function CoverageModal({ brief, initialDriver, initialCover, manager, employees, saving, close, save }: Props) {
  const t = useTranslations("DailyBrief");
  const formId = useId();
  const [driverId, setDriverId] = useState(initialDriver);
  const [employeeId, setEmployeeId] = useState(() => {
    if (initialCover?.covering_user_id) return initialCover.covering_user_id;
    const matches = employees.filter(u => !u.archived && u.id !== initialDriver && u.name === initialCover?.covering_for);
    return matches.length === 1 ? matches[0].id : initialCover ? "other" : "";
  });
  const [selectedReports, setSelectedReports] = useState<number[]>([]);
  const drivers = brief.duties.filter(d => !d.ended_at && (manager || d.user_id === initialDriver));
  const driver = drivers.find(d => d.user_id === driverId);
  const options = employees.filter(u => !u.archived && u.id !== driverId).sort((a, b) => a.name.localeCompare(b.name));
  const employee = options.find(u => u.id === employeeId);
  const reports = employee ? brief.reports.filter(r => r.holder_id === employee.id
    && !r.checked && !r.cancelled_at && !r.transfer_at && !r.archived) : [];
  const reportIds = reports.filter(r => selectedReports.includes(r.id)).map(r => r.id);

  return (
    <Modal open mobileSheet title={t(initialCover ? "edit_coverage_title" : "add_coverage")}
      subtitle={t("cover_reports_hint")} onClose={() => { if (!saving) close(); }}
      footer={<div className={styles.footerEnd}>
        <Button disabled={saving} onClick={close}>{t("cancel")}</Button>
        <Button variant="primary" type="submit" form={formId}
          disabled={saving || !driver || (!employee && employeeId !== "other")}>{t(initialCover ? "save_coverage" : "start_covering")}</Button>
      </div>}>
      <form id={formId} className={styles.stack} onSubmit={event => {
        event.preventDefault();
        if (saving || !driver) return;
        const data = new FormData(event.currentTarget);
        const value = (key: string) => String(data.get(key) ?? "").trim();
        const name = employeeId === "other" ? value("covering_for") : employee?.name;
        if (!name) return;
        save(brief, {
          id: initialCover?.id ?? safeUUID(),
          driver_id: driver.user_id,
          covering_user_id: employee?.id ?? null,
          covering_for: name,
          route_zone: value("route_zone"),
          van: value("van"),
          stops: Number(value("stops")),
          windows: value("windows"),
        }, !driver.driving, reportIds);
      }}>
        <Field label={t("driver")}>
          <Select className="rr-mask" value={driverId} disabled={saving || drivers.length === 1}
            onChange={event => {
              setDriverId(event.target.value);
              if (event.target.value === employeeId) {
                setEmployeeId("");
                setSelectedReports([]);
              }
            }}>
            {drivers.map(d => <option key={d.user_id} value={d.user_id}>{d.name}</option>)}
          </Select>
        </Field>
        {driver && !driver.driving && <div className={styles.infoBanner}>{t("cover_driving_notice")}</div>}
        <Field label={t("covering_for")}>
          <Select className="rr-mask" required disabled={saving} value={employeeId} onChange={event => {
            setEmployeeId(event.target.value);
            setSelectedReports([]);
          }}>
            <option value="">{t("select_driver")}</option>
            {[true, false].map(local => (
              <optgroup key={String(local)} label={t(local ? "department_employees" : "other_employees")}>
                {options.filter(u => (u.department_id === brief.department_id) === local).map(u =>
                  <option key={u.id} value={u.id}>{!local && u.department ? u.name + " - " + u.department : u.name}</option>
                )}
              </optgroup>
            ))}
            <option value="other">{t("other")}</option>
          </Select>
        </Field>
        {employeeId === "other" && <Field label={t("drive_out")}>
          <Input className="rr-mask" name="covering_for" defaultValue={initialCover?.covering_for}
            required pattern=".*\S.*" disabled={saving} />
        </Field>}
        {employee && <div className={styles.coverSection}>
          <span className={styles.coverLabel}>{t("cover_reports_label")}</span>
          <div className={styles.coverReports}>
            <div className={styles.coverReportsHeader}>
              <label className={styles.coverSelectAll}>
                <input type="checkbox" className={styles.coverCheckbox} disabled={saving || reports.length === 0}
                  checked={reports.length > 0 && reportIds.length === reports.length}
                  onChange={event => setSelectedReports(event.target.checked ? reports.map(r => r.id) : [])} />
                {t("cover_select_all")}
              </label>
              <span>{t("cover_reports_selected", {selected: reportIds.length, total: reports.length})}</span>
            </div>
            <div className={styles.coverReportRows}>
              {reports.map(report => <label key={report.id} className={styles.coverReportRow}>
                <input type="checkbox" className={styles.coverCheckbox} disabled={saving}
                  checked={selectedReports.includes(report.id)} onChange={event => setSelectedReports(previous =>
                    event.target.checked ? [...previous, report.id] : previous.filter(id => id !== report.id))} />
                <span className={styles.coverReportName}>{report.name}</span>
                <span className={styles.coverReportMeta}>
                  {report.day_time}{report.check_before ? ` · ${t("check_before")} ${report.check_before}` : ""}
                </span>
              </label>)}
              {reports.length === 0 && <p className={styles.coverReportsEmpty}>{t("handoff_no_reports")}</p>}
            </div>
          </div>
        </div>}
        <div className={styles.rowTwo}>
          <Field label={t("route_zone")}><Input name="route_zone" defaultValue={initialCover?.route_zone} disabled={saving} /></Field>
          <Field label={t("van_number")}><Input name="van" defaultValue={initialCover?.van} disabled={saving} /></Field>
          <Field label={t("stops")}><Input name="stops" defaultValue={initialCover?.stops} type="number" min={0} step={1} disabled={saving} /></Field>
          <Field label={t("window")}><Input name="windows" defaultValue={initialCover?.windows} disabled={saving} /></Field>
        </div>
      </form>
    </Modal>
  );
}
