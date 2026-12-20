import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { Button, Field, Input, Modal, Select } from "@/app/src/ui";
import type { Covered, SavedBrief, User } from "@/lib/types";
import { safeUUID } from "@/lib/uuid";
import styles from "./dailyBriefModals.module.css";

interface Props {
  brief: SavedBrief;
  initialDriver: string;
  manager: boolean;
  employees: User[];
  saving: boolean;
  close: () => void;
  save: (brief: SavedBrief, cover: Covered, enableDriving: boolean) => void;
}

export default function CoverageModal({ brief, initialDriver, manager, employees, saving, close, save }: Props) {
  const t = useTranslations("DailyBrief");
  const formId = useId();
  const [driverId, setDriverId] = useState(initialDriver);
  const [employeeId, setEmployeeId] = useState("");
  const drivers = brief.duties.filter(d => !d.ended_at && (manager || d.user_id === initialDriver));
  const driver = drivers.find(d => d.user_id === driverId);
  const options = employees.filter(u => !u.archived && u.id !== driverId).sort((a, b) => a.name.localeCompare(b.name));
  const employee = options.find(u => u.id === employeeId);

  return (
    <Modal open title={t("add_coverage")} onClose={() => { if (!saving) close(); }}
      footer={<div className={styles.footerEnd}>
        <Button disabled={saving} onClick={close}>{t("cancel")}</Button>
        <Button variant="primary" type="submit" form={formId}
          disabled={saving || !driver || (!employee && employeeId !== "other")}>{t("confirm")}</Button>
      </div>}>
      <form id={formId} className={styles.stack} onSubmit={event => {
        event.preventDefault();
        if (saving || !driver) return;
        const data = new FormData(event.currentTarget);
        const value = (key: string) => String(data.get(key) ?? "").trim();
        const name = employeeId === "other" ? value("covering_for") : employee?.name;
        if (!name) return;
        save(brief, {
          id: safeUUID(),
          driver_id: driver.user_id,
          covering_for: name,
          route_zone: value("route_zone"),
          van: value("van"),
          stops: Number(value("stops")),
          windows: value("windows"),
        }, !driver.driving);
      }}>
        <Field label={t("driver")}>
          <Select className="rr-mask" value={driverId} disabled={saving || drivers.length === 1}
            onChange={event => {
              setDriverId(event.target.value);
              if (event.target.value === employeeId) setEmployeeId("");
            }}>
            {drivers.map(d => <option key={d.user_id} value={d.user_id}>{d.name}</option>)}
          </Select>
        </Field>
        {driver && !driver.driving && <div className={styles.infoBanner}>{t("cover_driving_notice")}</div>}
        <Field label={t("covering_for")}>
          <Select className="rr-mask" required disabled={saving} value={employeeId} onChange={event => setEmployeeId(event.target.value)}>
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
          <Input className="rr-mask" name="covering_for" required pattern=".*\S.*" disabled={saving} />
        </Field>}
        <div className={styles.rowTwo}>
          <Field label={t("route_zone")}><Input name="route_zone" disabled={saving} /></Field>
          <Field label={t("van_number")}><Input name="van" disabled={saving} /></Field>
          <Field label={t("stops")}><Input name="stops" type="number" min={0} step={1} disabled={saving} /></Field>
          <Field label={t("window")}><Input name="windows" disabled={saving} /></Field>
        </div>
      </form>
    </Modal>
  );
}
