import { useLocale, useTranslations } from "next-intl";
import { parseISO } from "date-fns";
import type { ReactNode } from "react";
import type { Covered, Duty, SavedBrief, Shift } from "@/lib/types";
import { BriefIcon } from "./BriefIcon";
import { Button, Card, Select, StatusLabel, Switch } from "@/app/src/ui";
import UserCircle from "@/app/src/components/UserCircle";
import s from "./shiftCards.module.css";

type Member = Pick<Duty, "user_id" | "name" | "driving" | "ended_at" | "handed_to"> & {
  shift_id: number | null;
  shift: string | null;
  started_at?: string | null;
};

interface Props {
  brief: SavedBrief;
  duties: Member[];
  shifts: Shift[];
  userId: string;
  today: string;
  timezone: string;
  manager: boolean;
  readOnly: boolean;
  editOwnShift: boolean;
  editOwnDriving: boolean;
  savingCover: boolean;
  changeShift: (shiftId: string, userId: string) => void;
  changeDriving: (driving: boolean, userId: string) => void;
  addCover: (driverId: string) => void;
  editCover: (cover: Covered) => void;
  removeCover: (coverId: string) => void;
  children?: ReactNode;
}

function groupDuties(duties: Member[], shifts: Shift[]) {
  const groups = new Map<string, Member[]>();
  for (const duty of duties) {
    const key = String(duty.shift_id ?? duty.shift ?? "");
    const members = groups.get(key) ?? [];
    members.push(duty);
    groups.set(key, members);
  }
  const order = new Map(shifts.map((shift, index) => [String(shift.id), index]));
  return [...groups].sort(([a], [b]) => (order.get(a) ?? shifts.length) - (order.get(b) ?? shifts.length));
}

export default function ShiftCards({
  brief, duties, shifts, userId, today, timezone, manager, readOnly, editOwnShift,
  editOwnDriving, savingCover, changeShift, changeDriving, addCover, editCover, removeCover, children,
}: Props) {
  const t = useTranslations("DailyBrief");
  const locale = useLocale();
  const mine = duties.find(d => d.user_id === userId && !d.ended_at);
  const groups = groupDuties(duties, shifts);
  const date = new Intl.DateTimeFormat(locale, { weekday: "short", month: "short", day: "numeric" });
  const time = new Intl.DateTimeFormat(locale, { timeZone: timezone, hour: "numeric", minute: "2-digit" });
  const start = mine?.started_at ? new Date(mine.started_at) : null;
  const progress = new Map<string, { total: number; done: number }>();
  for (const report of brief.reports) {
    if (!report.holder_id) continue;
    const counts = progress.get(report.holder_id) ?? { total: 0, done: 0 };
    counts.total++;
    if (report.checked || report.transfer_at) counts.done++;
    progress.set(report.holder_id, counts);
  }

  function status(d: Member) {
    const counts = progress.get(d.user_id);
    const pending = brief.handoffs.find(h => h.from_user_id === d.user_id);
    const text = d.ended_at
      ? d.handed_to ? t("duty_transferred", {name: d.handed_to}) : t("shift_ended")
      : pending ? t("duty_awaiting", {name: pending.to_name})
      : !counts ? t("duty_pending")
      : counts.done === counts.total ? t("duty_completed") : t("duty_in_progress");
    const tone = d.ended_at ? s.warning : pending ? s.awaiting
      : !counts ? s.pending : counts.done === counts.total ? s.success : s.active;
    return <span className={s.status + " " + tone} title={text}>
      {pending && !d.ended_at && <BriefIcon name="handoff" size={14} />}
      <span className={d.ended_at || pending ? "rr-mask" : undefined}>{text}</span>
    </span>;
  }

  function meter(d: Member, personal = false) {
    const { total, done } = progress.get(d.user_id) ?? { total: 0, done: 0 };
    const label = t("personal_report_counts", { taken: total, done });
    return <div className={personal ? s.personalMeter : s.meter}>
      {personal ? <span>{label}</span> : <div className={s.statusLine}>
        {status(d)}<span className={s.count}>{done + " / " + total}</span>
      </div>}
      <div className={s.track} role="img" aria-label={label}>
        <span className={total && done === total ? s.complete : s.fill}
          style={{ width: (total ? 100 * done / total : 0) + "%" }} />
      </div>
    </div>;
  }

  function coversFor(d: Member) {
    return (brief.covered ?? []).filter(route =>
      (route.driver_id ?? (!brief.is_department_journal ? brief.lead_id : "")) === d.user_id);
  }

  function controls(d: Member) {
    const own = d.user_id === userId;
    const editable = !readOnly && !d.ended_at;
    const canShift = editable && (manager || (own && editOwnShift));

    const options = shifts.filter(shift =>
      (!shift.archived && (!shift.department_id || shift.department_id === brief.department_id))
      || String(shift.id) === String(d.shift_id));
    return <div className={s.controls}>
      <div className={s.field}>
        <span>{t("shift")}</span>
        {canShift ? <Select className={s.select} value={d.shift_id ?? ""} aria-label={t("shift")}
          onChange={e => changeShift(e.target.value, d.user_id)}>
          {!options.some(shift => String(shift.id) === String(d.shift_id)) &&
            <option value={d.shift_id ?? ""} disabled>{d.shift || t("select_shift")}</option>}
          {options.map(shift => <option key={shift.id} value={shift.id}>{shift.name}</option>)}
        </Select> : <strong>{d.shift || "—"}</strong>}
      </div>
    </div>;
  }

  function assignment(d: Member) {
    return <div className={s.field}>
      <span>{t("work_assignment")}</span>
      <div className={s.assignment}>
        <Switch checked={d.driving} ariaLabel={t("work_assignment")}
          onChange={checked => changeDriving(checked, d.user_id)} />
        {t(d.driving ? "driving" : "floor")}
      </div>
    </div>;
  }

  function routeDetails(route: SavedBrief["covered"][number]) {
    return [
      route.route_zone && t("route_zone") + " " + route.route_zone,
      route.van && t("van") + " " + route.van,
      route.stops > 0 && t("stops") + " " + route.stops,
      route.windows && t("window") + " " + route.windows,
    ].filter(Boolean).join(" · ");
  }

  function coverage(d: Member) {
    const canDrive = !readOnly && !d.ended_at && (manager || (d.user_id === userId && editOwnDriving));
    const covers = coversFor(d);
    if (!canDrive && !covers.length) return null;
    return <div className={s.coverage}>
      {canDrive && <div className={s.coverPrompt}>
        <div>
          <strong>{t("cover_today")}</strong>
          <p>{t("cover_hint")}</p>
        </div>
        <Button size="sm" disabled={savingCover}
          onClick={() => addCover(d.user_id)}>{t("cover_someone")}</Button>
      </div>}
      {covers.length > 0 && <div className={s.covers}>
        {covers.map(route => <span key={route.id} className={s.chip}>
          <button type="button" className={s.editCover} disabled={!canDrive || savingCover}
            aria-label={t("edit_coverage", {name: route.covering_for})} onClick={() => editCover(route)}>
            {t("covering_for")} <span className="rr-mask">{route.covering_for}</span>
            <span className={s.routeDetails}>{routeDetails(route)}</span>
          </button>
          {canDrive && <button type="button" disabled={savingCover} aria-label={t("remove_coverage", {name: route.covering_for})}
            onClick={() => removeCover(route.id)}>×</button>}
        </span>)}
      </div>}
    </div>;
  }

  function member(d: Member) {
    const own = d.user_id === userId;
    const editable = !readOnly && !d.ended_at && (manager || (own && editOwnDriving));
    const covers = coversFor(d);
    const row = <div className={s.row}>
      <UserCircle round user_name={d.name} size={30} />
      <div className={s.identity}>
        <strong><span className="rr-mask">{d.name}</span>{d.user_id === userId && <span className={s.you}> ({t("shift_you")})</span>}</strong>
        <span>{t(d.driving ? "driving" : "floor")}</span>
        {covers.length > 0 && <span>{t("covering_for")} <span className="rr-mask">{covers.map(c => c.covering_for).join(", ")}</span></span>}
      </div>
      <div className={s.result}>{meter(d)}</div>
      {editable && <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M3 6l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.6" />
      </svg>}
    </div>;
    return editable ? <details key={d.user_id} className={s.member}>
      <summary title={t("shift_manage")}>{row}</summary>
      <div className={s.controls}>
        {!own && controls(d)}
        {assignment(d)}
        {!own && coverage(d)}
      </div>
    </details> : <div className={s.member} key={d.user_id}>
      {row}
      {!own && covers.map(route => <span className={s.routeDetails} key={route.id}>{routeDetails(route)}</span>)}
    </div>;
  }

  return <>
    {mine && <Card className={s.card}>
      <div className={s.heading}><h2>{t("my_shift")}</h2>{status(mine)}</div>
      {controls(mine)}
      {start && !Number.isNaN(start.getTime()) && <div className={s.field}>
        <span>{t("shift_joined")}</span><time dateTime={start.toISOString()}>{time.format(start)}</time>
      </div>}
      {meter(mine, true)}
      {coverage(mine)}
    </Card>}
    <Card className={s.card}>
      <div className={s.heading}>
        <h2>{t(brief.date === today ? "on_shift_today" : "on_shift_day")}</h2>
        <time dateTime={brief.date}>{date.format(parseISO(brief.date))}</time>
      </div>
      {children}
      {!groups.length && <div className={s.empty}>{t("no_active_shifts")}</div>}
      {groups.map(([key, members]) => {
        const active = members.filter(d => !d.ended_at).length;
        return <section className={s.group} key={key}>
          <div className={s.groupHeading}>
            <StatusLabel tone={active && !readOnly ? "success" : "neutral"}>
              {members[0].shift || t("shift_unknown")}
            </StatusLabel>
            <span>{readOnly ? t("shift_members", {count:members.length}) : t("shift_active", {count:active})}</span>
          </div>
          {members.map(member)}
        </section>;
      })}
    </Card>
  </>;
}
