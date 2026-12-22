import { useState, type InputHTMLAttributes } from "react";
import s from "./briefIcons.module.css";

const ring = <circle cx="12" cy="12" r="10" />;
const check = <path d="m7.5 12 3 3 6-6" />;
const glyphs = {
  deadline: <>{ring}<path d="M12 6v6l4 2" /></>,
  pending: ring,
  unassigned: <circle cx="12" cy="12" r="10" pathLength="60" strokeDasharray="0.5 4.5" />,
  done: <>{ring}{check}</>,
  checked: <><circle cx="12" cy="12" r="11" fill="currentColor" stroke="none" /><g stroke="var(--db-text-inverse)" strokeWidth="2.4">{check}</g></>,
  chevron: <path d="m6 9 6 6 6-6" />,
  handoff: <path d="M3 7h18l-4-4m4 4-4 4M21 17H3l4 4m-4-4 4-4" />,
  finding: <><path d="M10.3 4a2 2 0 0 1 3.4 0l8 14a2 2 0 0 1-1.7 3H4a2 2 0 0 1-1.7-3Z" /><path d="M12 9v4m0 4h.01" /></>,
  calendar: <path d="M9 21H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v5M7 2v4m10-4v4M3 9h18m-9 8h10l-4-4m4 4-4 4" />,
  plus: <path d="M5 12h14M12 5v14" />,
  info: <>{ring}<path d="M12 11v5m0-9h.01" /></>,
  mail: <><rect x="2" y="4" width="20" height="16" rx="3"/><path d="m3 6 9 7 9-7"/></>,
  file: <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Zm0 0v6h6M8 13h8m-8 4h6" />,
  repeat: <path d="M20 10a8 8 0 0 0-14-3L3 10m0-6v6h6m-5 4a8 8 0 0 0 14 3l3-3m0 6v-6h-6" />,
};

export function BriefIcon({name, size = 16}: {name: keyof typeof glyphs; size?: number}) {
  return <svg aria-hidden="true" className={s.icon} width={size} height={size} viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    {glyphs[name]}
  </svg>;
}

export function ReportMark({checked, unassigned}: {checked: boolean; unassigned?: boolean}) {
  return <span className={checked ? s.complete : s.open}>
    <BriefIcon name={checked ? "checked" : unassigned ? "unassigned" : "pending"} size={24} />
  </span>;
}

export function RoundCheck({checked, ...props}: Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "checked"> & {checked: boolean}) {
  return <span className={s.control}>
    <input {...props} type="checkbox" checked={checked} />
    <ReportMark checked={checked} />
  </span>;
}

type Group = "deadline" | "pending" | "unassigned" | "done";

type GroupTone = Group | "partial" | "notStarted" | "allDone" | "muted";

export function ReportGroupHeader({group, tone, label, count, meta}: {group?: Group; tone?: GroupTone; label: string; count: number; meta?: string}) {
  const [collapsed, setCollapsed] = useState(false);
  const empty = count === 0;
  const badgeClass = group ? s[group] : (tone ? s[tone] : s.custom);
  return <button type="button" aria-expanded={!empty && !collapsed} disabled={empty}
    className={s.toggle} onClick={() => setCollapsed(previous => !previous)}>
    <BriefIcon name="chevron" />
    <span className={s.badge + " " + badgeClass}>
      {group && <BriefIcon name={group} size={14} />}
      {label}
    </span>
    <span>{count}</span>
    {meta && <span className={s.meta}>{meta}</span>}
  </button>;
}
