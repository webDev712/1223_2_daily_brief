import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Button, Field, Input, Modal, SegmentedTabs, Select, Textarea } from "@/app/src/ui";
import getReportsTypes from "@/lib/config";
import type { Department, Report, ReportSchedule, Shift, User } from "@/lib/types";
import { safeUUID } from "@/lib/uuid";
import { REPORTS_LEGACY_UI as options } from "./reportsConfig";
import styles from "./ReportModal.module.css";

const hours = Array.from({ length: 24 }, (_, h) => `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`);

export function newSchedule(): ReportSchedule {
  return {
    slot_key: safeUUID(), position: 1, once_per: "day", weekday_mask: null, month_day: null,
    day_time: "ongoing", shift_id: null, holder_id: null, check_before: null,
  };
}

type Props = {
  report: Report;
  departmentId: string;
  departments: Department[];
  shifts: Shift[];
  leads: User[];
  metricLabels: Record<string, string>;
  weekDays: { full: string; small: string }[];
  tr?: (text?: string | null) => string;
  onDelete: () => void;
  onChange: (report: Report) => void;
  onAddShift: (slotKey: string) => void;
  onClose: () => void;
  onSave: () => Promise<void>;
};

export default function ReportModal({
  report, departmentId, departments, shifts, leads, weekDays, metricLabels, tr = (text) => text ?? "", onDelete,
  onChange, onAddShift, onClose, onSave,
}: Props) {
  const t = useTranslations("Reports");
  const addedCheck = useRef<string | null>(null);
  const [saving, setSaving] = useState(false);
  const department = departments.find(d => String(d.id) === departmentId);
  const metric = report.metric ?? "No Metric";
  const min = report.metric_range_from ?? 0;
  const max = report.metric_range_to ?? 100;
  const results = Object.entries(metricLabels)
    .filter(([value]) => options.extraResults || (value !== "No Metric" && value !== "Image"))
    .map(([value, label]) => ({ value, label }));
  const schedules = report.schedules ?? [];
  const employees = leads.filter(lead => lead.department_id === departmentId);
  const shiftsFor = (id: string) => shifts.filter(shift => !shift.department_id || String(shift.department_id) === id);
  const availableShifts = shiftsFor(departmentId);
  const update = (changes: Partial<Report>) => onChange({ ...report, ...changes });
  const setSchedules = (slots: ReportSchedule[]) => update({
    schedules: slots.map((slot, index) => ({ ...slot, position: index + 1 })),
  });

  function addCheck() {
    const slot = newSchedule();
    addedCheck.current = slot.slot_key;
    setSchedules([...schedules, slot]);
  }

  function changeDepartment(id: string) {
    const validShifts = new Set(shiftsFor(id).map(shift => Number(shift.id)));
    update({
      assigned_to: {
        all: { assigned: false, list: [] },
        person: { assigned: false, list: [] },
        department: { assigned: true, list: [id] },
      },
      schedules: schedules.map(slot => ({
        ...slot,
        shift_id: slot.shift_id && validShifts.has(slot.shift_id) ? slot.shift_id : null,
        holder_id: leads.some(lead => lead.department_id === id && lead.id === slot.holder_id) ? slot.holder_id : null,
      })),
    });
  }

  async function save() {
    setSaving(true);
    try {
      await onSave();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      mobileSheet
      title={report.id ? t("edit_title") : t("add_title")}
      subtitle={[department?.name ? tr(department.name) : "", t("board_update")].filter(Boolean).join(" · ")}
      onClose={() => { if (!saving) onClose(); }}
      footer={<>
        <Button className={styles.addCheck} disabled={saving} onClick={addCheck}>
          + {t("add_slot")}
        </Button>
        {report.id !== 0 && (
          <button className={styles.remove} type="button" disabled={saving} onClick={onDelete}>
            {t("delete_report")}
          </button>
        )}
        <Button className={styles.cancel} disabled={saving} onClick={onClose}>{t("cancel")}</Button>
        <Button variant="primary" disabled={saving} onClick={save}>
          {t("save_changes")}
        </Button>
      </>}
    >
      <div className={styles.fields} inert={saving}>
        <Field label={t("report_name")}>
          <Input value={report.name} placeholder={t("placeholder_report_name")}
            onChange={e => update({ name: e.target.value })} />
        </Field>
        <div className={styles.pair}>
          <Field label={t("field_department")}>
            <Select value={departmentId} onChange={e => changeDepartment(e.target.value)}>
              {departments.map(d => <option key={d.id} value={d.id}>{tr(d.name)}</option>)}
            </Select>
          </Field>
          <Field label={t("field_source")}>
            <Select value={report.source} onChange={e => update({ source: e.target.value })}>
              {getReportsTypes().map(source => <option key={source}>{source}</option>)}
            </Select>
          </Field>
        </div>
        <fieldset className={styles.group}>
          <legend>{t("field_metric")}</legend>
          <SegmentedTabs className={styles.results} value={metric} options={results} onChange={metric => update({ metric })} />
        </fieldset>
        {metric === "Metric" && options.customRange && (
          <div className={styles.pair}>
            <Field label={t("from")}>
              <Input type="number" value={min}
                onChange={e => update({ metric_range_from: Number(e.target.value) })} />
            </Field>
            <Field label={t("to")}>
              <Input type="number" value={max}
                onChange={e => update({ metric_range_to: Number(e.target.value) })} />
            </Field>
          </div>
        )}
        {(metric === "Metric" || metric === "Count") && (
          <div className={styles.pair}>
            <Field label={t("target_from")} helper={t("target_hint")}>
              <Input
                type="number"
                step="any"
                placeholder="—"
                value={report.target_from ?? ""}
                onChange={e => update({ target_from: e.target.value === "" ? null : Number(e.target.value) })}
              />
            </Field>
            <Field label={t("target_to")}>
              <Input
                type="number"
                step="any"
                placeholder="—"
                value={report.target_to ?? ""}
                onChange={e => update({ target_to: e.target.value === "" ? null : Number(e.target.value) })}
              />
            </Field>
          </div>
        )}
        <Field label={t("field_description")}>
          <Textarea rows={2} value={report.description ?? ""}
            onChange={e => update({ description: e.target.value })} />
        </Field>
        {schedules.map((slot, index) => {
          const change = (values: Partial<ReportSchedule>) =>
            setSchedules(schedules.map(s => s === slot ? { ...s, ...values } : s));
          const mask = slot.weekday_mask ?? 0;
          return (
            <section
              key={slot.slot_key}
              className={styles.check}
              ref={node => {
                if (node && addedCheck.current === slot.slot_key) {
                  addedCheck.current = null;
                  node.scrollIntoView({ block: "start" });
                }
              }}
            >
              <div className={styles.heading}>
                <strong>{t("slot_title", { number: index + 1 })}</strong>
                {schedules.length > 1 && (
                  <button type="button" className={styles.removeCheck}
                    onClick={() => setSchedules(schedules.filter(s => s !== slot))}>
                    {t("remove_slot")}
                  </button>
                )}
              </div>
              <fieldset className={styles.group}>
                <legend>{t("repeats")}</legend>
                <SegmentedTabs<ReportSchedule["once_per"]> value={slot.once_per}
                  options={[
                    { value: "day", label: t("period_day") },
                    { value: "week", label: t("period_week") },
                    ...(options.monthly ? [{ value: "month" as const, label: t("period_month") }] : []),
                  ]}
                  onChange={once_per => once_per !== slot.once_per && change({
                    once_per, weekday_mask: once_per === "week" ? 1 : null, month_day: once_per === "month" ? 1 : null,
                  })} />
              </fieldset>
              {slot.once_per === "week" && (
                <div className={styles.days}>
                  {weekDays.map((day, i) => (
                    <button key={day.full} type="button" aria-label={day.full} aria-pressed={Boolean(mask & (1 << i))}
                      onClick={() => change({ weekday_mask: mask ^ (1 << i) })}>{day.small}</button>
                  ))}
                </div>
              )}
              {slot.once_per === "month" && (
                <Field label={t("month_day")}>
                  <Select value={slot.month_day ?? 1} onChange={e => change({ month_day: Number(e.target.value) })}>
                    {Array.from({ length: 31 }, (_, i) => <option key={i}>{i + 1}</option>)}
                  </Select>
                </Field>
              )}
              <fieldset className={styles.group}>
                <legend>{t("field_day_time")}</legend>
                <SegmentedTabs value={slot.day_time}
                  options={["opening", "midday", "closing", "ongoing"].map(value => ({ value, label: t(`day_time_${value}`) }))}
                  onChange={day_time => change({ day_time })} />
              </fieldset>
              <div className={styles.pair}>
                <div className={styles.shift}>
                  <label htmlFor={slot.slot_key}>{t("field_shift")}</label>
                  {options.addShift && <button type="button" onClick={() => onAddShift(slot.slot_key)}>+ {t("add_shift")}</button>}
                  <Select id={slot.slot_key} value={slot.shift_id ?? ""}
                    onChange={e => change({ shift_id: e.target.value ? Number(e.target.value) : null })}>
                    <option value="">{t("any_shift")}</option>
                    {availableShifts.map(shift => <option key={shift.id} value={shift.id}>{shift.name}</option>)}
                  </Select>
                </div>
                <Field label={t("check_before")}>
                  <Select value={slot.check_before ?? ""} onChange={e => change({ check_before: e.target.value || null })}>
                    <option value="">—</option>
                    {hours.map(hour => <option key={hour} value={hour}>{hour}</option>)}
                  </Select>
                </Field>
              </div>
              <Field label={t("field_employee")}
                helper={department ? t("shared_hint", { department: tr(department.name) }) : undefined}>
                <Select value={slot.holder_id ?? ""} onChange={e => change({ holder_id: e.target.value || null })}>
                  <option value="">{t("any_employee")}</option>
                  {employees.map(lead => <option key={lead.id} value={lead.id}>{lead.name}</option>)}
                </Select>
              </Field>
            </section>
          );
        })}
      </div>
    </Modal>
  );
}
