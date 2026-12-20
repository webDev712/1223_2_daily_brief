"use client";
import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { useUser } from "@/app/src/components/UserProvider";
import type { Company, CompanyDayOff, Department, Shift } from "@/lib/types";
import { maskToWorkingDays } from "@/lib/date";
import { canManageConfiguration } from "@/lib/permissions";
import { interfaceFetch as fetch } from "@/lib/interfaceRequests";
import formatTime12Hour from "@/lib/time";
import styles from "../styles/schedule.module.css";
type DayOffForm = Omit<CompanyDayOff, "id"> & {
    id?: string;
};
const emptyDayOff = (): DayOffForm => ({ name: "", date: "", repeats: "none", scope: "company", departmentIds: [], shiftIds: [] });
export default function ScheduleSettings() {
    const user = useUser();
    const t = useTranslations("settings");
    const labels = useTranslations("InterfaceSwitcher");
    const locale = useLocale();
    const [departments, setDepartments] = useState<Department[]>([]);
    const [shifts, setShifts] = useState<Shift[]>([]);
    const [daysOff, setDaysOff] = useState<CompanyDayOff[]>([]);
    const [company, setCompany] = useState<Company>();
    const [selectedDepartment, setSelectedDepartment] = useState("");
    const [departmentName, setDepartmentName] = useState("");
    const [from, setFrom] = useState("08:00");
    const [to, setTo] = useState("16:00");
    const [dayOff, setDayOff] = useState<DayOffForm | null>(null);
    const [busy, setBusy] = useState(false);
    const [reload, setReload] = useState(0);
    const allowed = canManageConfiguration(user);
    const selected = departments.find(d => d.id === selectedDepartment);
    const departmentShifts = shifts.filter(s => !s.archived && (!s.department_id || s.department_id === selectedDepartment));
    const dayNames = Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2026, 0, 5 + i))));
    useEffect(() => {
        let active = true;
        Promise.all(["/api/departments", "/api/shifts", "/api/days-off", "/api/company"].map(async (url) => {
            const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
            if (!response.ok)
                throw new Error("load");
            return response.json();
        })).then(([deps, shiftRows, offRows, companies]) => {
            if (!active)
                return;
            const main = (deps as Department[]).filter(d => d.is_main);
            setDepartments(main);
            setShifts(shiftRows);
            setDaysOff(offRows);
            setCompany(companies[0]);
            setSelectedDepartment(current => main.some(d => d.id === current) ? current : main[0]?.id ?? "");
        }).catch(() => { if (active)
            toast.error(labels("loadError")); });
        return () => { active = false; };
    }, [reload, labels]);
    async function save(url: string, method: string, body: unknown) {
        if (!allowed || busy)
            return false;
        setBusy(true);
        try {
            const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
            if (!response.ok)
                throw new Error("save");
            setReload(value => value + 1);
            return true;
        }
        catch {
            toast.error(labels("saveError"));
            return false;
        }
        finally {
            setBusy(false);
        }
    }
    function days(mask: number | undefined, onChange: (next: boolean[]) => void) {
        const values = maskToWorkingDays(mask);
        return <div className={styles.days}>{dayNames.map((name, index) => <label key={index}>
      <input type="checkbox" checked={values[index]} disabled={busy || !allowed} onChange={() => onChange(values.map((value, i) => i === index ? !value : value))}/>{name}
    </label>)}</div>;
    }
    function scopeSelection(kind: "departmentIds" | "shiftIds", id: string) {
        setDayOff(current => current ? { ...current, [kind]: current[kind].includes(id) ? current[kind].filter(value => value !== id) : [...current[kind], id] } : null);
    }
    return <div className={styles.schedule}>
    <section>
      <h2>{t("lists.departments")}</h2>
      <form className={styles.row} onSubmit={async (event) => {
            event.preventDefault();
            if (await save("/api/departments", "POST", { name: departmentName.trim() }))
                setDepartmentName("");
        }}>
        <input className="input" required value={departmentName} onChange={event => setDepartmentName(event.target.value)} placeholder={t("department.namePlaceholder")} disabled={!allowed || busy}/>
        <button className="button-d-bl-sm" disabled={!allowed || busy}>{t("lists.addDepartment")}</button>
      </form>
      <select className="input" value={selectedDepartment} onChange={event => setSelectedDepartment(event.target.value)} aria-label={t("v2.department")}>
        {departments.map(department => <option key={department.id} value={department.id}>{department.name}</option>)}
      </select>
      {selected && <>
        <div className={styles.row}><h3>{t("v2.workingDaysTitle")}</h3><button type="button" className="button-w-r" disabled={!allowed || busy || !!selected.users?.length} onClick={() => void save("/api/departments", "PATCH", { id: selected.id, is_main: false })}>{t("common.delete")}</button></div>
        {days(selected.working_days_mask, values => void save("/api/departments", "PATCH", { id: selected.id, working_days: values }))}
      </>}
    </section>
    {selected && <section>
      <h2>{t("v2.shiftsTitle")} · {selected.name}</h2>
      <form className={styles.row} onSubmit={async (event) => {
                event.preventDefault();
                await save("/api/shift", "POST", { name: `${formatTime12Hour(from)} - ${formatTime12Hour(to)}`, department_id: selected.id });
            }}>
        <label>{t("shift.from")}<input type="time" className="input" required value={from} onChange={event => setFrom(event.target.value)} disabled={!allowed || busy}/></label>
        <label>{t("shift.to")}<input type="time" className="input" required value={to} onChange={event => setTo(event.target.value)} disabled={!allowed || busy}/></label>
        <button className="button-d-bl-sm" disabled={!allowed || busy}>{t("lists.addShift")}</button>
      </form>
      {departmentShifts.length ? departmentShifts.map(shift => <div key={shift.id} className={styles.shift}>
        <div className={styles.row}><strong>{shift.name}</strong><button type="button" className="button-w-r" disabled={!allowed || busy} onClick={() => void save("/api/shift", "PATCH", { id: shift.id, archived: true })}>{t("common.delete")}</button></div>
        {days(shift.working_days_mask, values => void save("/api/shift", "PATCH", { id: shift.id, working_days: values }))}
      </div>) : <p>{t("v2.noShifts")}</p>}
      <label className={styles.row}><input type="checkbox" checked={company?.leads_can_edit_schedule !== false} disabled={!allowed || busy} onChange={event => void save("/api/company", "PATCH", { leads_can_edit_schedule: event.target.checked })}/>{t("v2.leadsEditSchedule")}</label>
    </section>}
    <section>
      <div className={styles.row}><h2>{t("v2.daysOffTitle", { years: new Date().getFullYear() })}</h2><button type="button" className="button-d-bl-sm" disabled={!allowed || busy} onClick={() => setDayOff(emptyDayOff())}>{t("v2.addDayOff")}</button></div>
      {daysOff.length ? daysOff.map(entry => <div key={entry.id} className={styles.shift}>
        <div className={styles.row}><strong>{entry.date} · {entry.name}</strong><span>{t(entry.scope === "company" ? "v2.wholeCompany" : entry.scope === "departments" ? "v2.someDepartments" : "v2.someShifts")}</span>
          <button type="button" className="button-w-bl" disabled={!allowed || busy} onClick={() => setDayOff({ ...entry })}>{t("v2.edit")}</button>
          <button type="button" className="button-w-r" disabled={!allowed || busy} onClick={() => void save("/api/days-off", "DELETE", { id: entry.id })}>{t("common.delete")}</button></div>
      </div>) : <p>{t("v2.noDaysOff")}</p>}
    </section>
    {dayOff && <div className="confirm"><form className={styles.offForm} onSubmit={async (event) => {
                event.preventDefault();
                if (await save("/api/days-off", dayOff.id ? "PATCH" : "POST", dayOff))
                    setDayOff(null);
            }}>
      <h2>{t(dayOff.id ? "v2.dayOffModalEditTitle" : "v2.dayOffModalAddTitle")}</h2>
      <label>{t("v2.dayOffName")}<input className="input" required value={dayOff.name} onChange={event => setDayOff({ ...dayOff, name: event.target.value })}/></label>
      <label>{t("v2.dayOffDate")}<input className="input" type="date" required value={dayOff.date} onChange={event => setDayOff({ ...dayOff, date: event.target.value })}/></label>
      <label>{t("v2.dayOffRepeats")}<select className="input" value={dayOff.repeats} onChange={event => setDayOff({ ...dayOff, repeats: event.target.value as DayOffForm["repeats"] })}>
        <option value="none">{t("v2.repeatNone")}</option><option value="yearly">{t("v2.repeatYearly")}</option><option value="monthly">{t("v2.repeatMonthly")}</option>
      </select></label>
      <label>{t("v2.whoIsOff")}<select className="input" value={dayOff.scope} onChange={event => setDayOff({ ...dayOff, scope: event.target.value as DayOffForm["scope"] })}>
        <option value="company">{t("v2.wholeCompany")}</option><option value="departments">{t("v2.someDepartments")}</option><option value="shifts">{t("v2.someShifts")}</option>
      </select></label>
      {dayOff.scope === "departments" && departments.map(department => <label key={department.id}><input type="checkbox" checked={dayOff.departmentIds.includes(department.id)} onChange={() => scopeSelection("departmentIds", department.id)}/> {department.name}</label>)}
      {dayOff.scope === "shifts" && shifts.map(shift => <label key={shift.id}><input type="checkbox" checked={dayOff.shiftIds.includes(String(shift.id))} onChange={() => scopeSelection("shiftIds", String(shift.id))}/> {departments.find(d => d.id === shift.department_id)?.name} · {shift.name}</label>)}
      <div className={styles.row}><button type="button" className="button-w-bl" disabled={busy} onClick={() => setDayOff(null)}>{t("common.cancel")}</button><button className="button-d-bl" disabled={busy}>{t("v2.saveDayOff")}</button></div>
    </form></div>}
  </div>;
}
