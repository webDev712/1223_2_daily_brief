'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Path from "@/app/src/ui/Path";
import { format, parse, subDays, endOfMonth, startOfMonth, subMonths } from 'date-fns';
import { SavedBrief, Duty, User, ProductionRow, Task } from '@/lib/types';
import Loader from '@/app/src/components/Loader';
import { useDate } from '@/app/src/components/DateContext';
import { beforeCheckTime } from '@/lib/date';
import styles from './employee.module.css';
import UserCircle from '@/app/src/components/UserCircle';
import { Badge, Button, SegmentedTabs, Select } from '@/app/src/ui';
import capitalize from '@/lib/text';
import { Bar, BarChart, Cell, LabelList, ReferenceLine, ResponsiveContainer, XAxis, YAxis } from 'recharts';
import { useLocale, useTranslations } from 'next-intl';
import { enUS, es } from "date-fns/locale";
import dayStyles from './EmployeeDayByDay.module.css';
import notesStyles from './EmployeeNotes.module.css';

type EmployeeTab = "overview" | "kpi" | 'brief-history' | 'routines' | 'notes';

const BriefIcon = ({ size = 16 }: { size?: number }) => {
    return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M10.0003 1.3335H4.00033C3.6467 1.3335 3.30756 1.47397 3.05752 1.72402C2.80747 1.97407 2.66699 2.31321 2.66699 2.66683V13.3335C2.66699 13.6871 2.80747 14.0263 3.05752 14.2763C3.30756 14.5264 3.6467 14.6668 4.00033 14.6668H12.0003C12.3539 14.6668 12.6931 14.5264 12.9431 14.2763C13.1932 14.0263 13.3337 13.6871 13.3337 13.3335V4.66683L10.0003 1.3335Z" strokeWidth="1.66667" strokeLinecap="round" strokeLinejoin="round" stroke="#101828" />
            <path d="M9.33301 1.3335V4.00016C9.33301 4.35378 9.47348 4.69292 9.72353 4.94297C9.97358 5.19302 10.3127 5.3335 10.6663 5.3335H13.333" strokeWidth="1.66667" strokeLinecap="round" strokeLinejoin="round" stroke="#101828" />
            <path d="M6.66634 6H5.33301" strokeWidth="1.66667" strokeLinecap="round" strokeLinejoin="round" stroke="#101828" />
            <path d="M10.6663 8.6665H5.33301" strokeWidth="1.66667" strokeLinecap="round" strokeLinejoin="round" stroke="#101828" />
            <path d="M10.6663 11.3335H5.33301" strokeWidth="1.66667" strokeLinecap="round" strokeLinejoin="round" stroke="#101828" />
        </svg>
    );
};

const DoneIcon = () => {
    return (
        <svg width="32" height="32" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M0 10C0 4.47715 4.47715 0 10 0H22C27.5228 0 32 4.47715 32 10V22C32 27.5228 27.5228 32 22 32H10C4.47715 32 0 27.5228 0 22V10Z" fill="#ECFDF3"/>
            <g clipPath="url(#clip0_1019_2244)">
            <path d="M22.6663 16.0002C22.6663 19.6821 19.6816 22.6668 15.9997 22.6668C12.3178 22.6668 9.33301 19.6821 9.33301 16.0002C9.33301 12.3183 12.3178 9.3335 15.9997 9.3335C19.6816 9.3335 22.6663 12.3183 22.6663 16.0002Z" strokeWidth="1.66667" strokeLinecap="round" strokeLinejoin="round" stroke="#12B76A"/>
            <path d="M14 15.9998L15.3333 17.3332L18 14.6665" strokeWidth="1.66667" strokeLinecap="round" strokeLinejoin="round" stroke="#12B76A"/>
            </g>
            <defs>
            <clipPath id="clip0_1019_2244">
            <rect width="16" height="16" fill="white" transform="translate(8 8)"/>
            </clipPath>
            </defs>
        </svg>
    );
};

const ClockIcon = () => {
    return (
        <svg width="32" height="32" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M0 10C0 4.47715 4.47715 0 10 0H22C27.5228 0 32 4.47715 32 10V22C32 27.5228 27.5228 32 22 32H10C4.47715 32 0 27.5228 0 22V10Z" fill="#FEF3F2"/>
            <g clipPath="url(#clip0_1019_7402)">
            <path d="M22.6663 16.0002C22.6663 19.6821 19.6816 22.6668 15.9997 22.6668C12.3178 22.6668 9.33301 19.6821 9.33301 16.0002C9.33301 12.3183 12.3178 9.3335 15.9997 9.3335C19.6816 9.3335 22.6663 12.3183 22.6663 16.0002Z" strokeWidth="1.66667" strokeLinecap="round" strokeLinejoin="round" stroke="#F04438"/>
            <path d="M16 12V16L18.6667 17.3333" strokeWidth="1.66667" strokeLinecap="round" strokeLinejoin="round" stroke="#F04438"/>
            </g>
            <defs>
            <clipPath id="clip0_1019_7402">
            <rect width="16" height="16" fill="white" transform="translate(8 8)"/>
            </clipPath>
            </defs>
        </svg>
    );
};

const HandoffIcon = () => {
    return (
        <svg width="32" height="32" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M0 10C0 4.47715 4.47715 0 10 0H22C27.5228 0 32 4.47715 32 10V22C32 27.5228 27.5228 32 22 32H10C4.47715 32 0 27.5228 0 22V10Z" fill="#F3EFFA"/>
            <path d="M18.667 10L21.3337 12.6667L18.667 15.3333" strokeWidth="1.66667" strokeLinecap="round" strokeLinejoin="round" stroke="#7C5CBF"/>
            <path d="M21.3337 12.6665H10.667" strokeWidth="1.66667" strokeLinecap="round" strokeLinejoin="round" stroke="#7C5CBF"/>
            <path d="M13.3337 21.9998L10.667 19.3332L13.3337 16.6665" strokeWidth="1.66667" strokeLinecap="round" strokeLinejoin="round" stroke="#101828"/>
            <path d="M10.667 19.3335H21.3337" strokeWidth="1.66667" strokeLinecap="round" strokeLinejoin="round" stroke="#101828"/>
        </svg>
    );
};

const RoutinesIcon = () => {
    return (
        <svg width="32" height="32" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M0 10C0 4.47715 4.47715 0 10 0H22C27.5228 0 32 4.47715 32 10V22C32 27.5228 27.5228 32 22 32H10C4.47715 32 0 27.5228 0 22V10Z" fill="#FFFAEB"/>
            <path d="M10 16C10 14.4087 10.6321 12.8826 11.7574 11.7574C12.8826 10.6321 14.4087 10 16 10C17.6774 10.0063 19.2874 10.6608 20.4933 11.8267L22 13.3333" strokeWidth="1.66667" strokeLinecap="round" strokeLinejoin="round" stroke="#F79009"/>
            <path d="M22.0003 10V13.3333H18.667" strokeWidth="1.66667" strokeLinecap="round" strokeLinejoin="round" stroke="#F79009"/>
            <path d="M22 16C22 17.5913 21.3679 19.1174 20.2426 20.2426C19.1174 21.3679 17.5913 22 16 22C14.3226 21.9937 12.7126 21.3392 11.5067 20.1733L10 18.6667" strokeWidth="1.66667" strokeLinecap="round" strokeLinejoin="round" stroke="#101828"/>
            <path d="M13.3333 18.6665H10V21.9998" strokeWidth="1.66667" strokeLinecap="round" strokeLinejoin="round" stroke="#101828"/>
        </svg>
    );
};

const RoutinePendingIcon = () => {
    return (
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg">
            <circle cx="10" cy="10" r="9.25" strokeWidth="1.5" stroke="#EAECF0"/>
        </svg>
    );
};

const RoutineDoneIcon = () => {
    return (
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg">
            <g clipPath="url(#clip0_764_8860)">
            <path d="M18.3337 9.99984C18.3337 14.6022 14.6027 18.3332 10.0003 18.3332C5.39795 18.3332 1.66699 14.6022 1.66699 9.99984C1.66699 5.39746 5.39795 1.6665 10.0003 1.6665C14.6027 1.6665 18.3337 5.39746 18.3337 9.99984Z" strokeWidth="1.66667" strokeLinecap="round" strokeLinejoin="round" stroke="#12B76A"/>
            <path d="M7.5 10.0002L9.16667 11.6668L12.5 8.3335" strokeWidth="1.66667" strokeLinecap="round" strokeLinejoin="round" stroke="#12B76A"/>
            </g>
            <defs>
            <clipPath id="clip0_764_8860">
            <rect width="20" height="20" fill="white"/>
            </clipPath>
            </defs>
        </svg>
    );
};

function averageWeek(values: (number | null | undefined)[]): number | null {
    const numbers = values.filter((value) => value != null).map(Number);
    if (numbers.length === 0) return null;

    const sum = numbers.reduce((total, number) => total + number, 0);
    return sum / numbers.length;
}

function toIsoDate(date: string) {
    const match = date.match(/^(\d{2})-(\d{2})-(\d{4})/);
    return match ? `${match[3]}-${match[1]}-${match[2]}` : date.slice(0, 10);
}

function getWeeklyAverages(rows: ProductionRow[], today: Date) {
    return [6, 5, 4, 3, 2, 1, 0].map((weeksAgo) => {
        const end = subDays(today, weeksAgo * 7 + 1);
        const from = format(subDays(end, 6), 'yyyy-MM-dd');
        const to = format(end, 'yyyy-MM-dd');

        const worked = rows.filter((row) => {
            const date = toIsoDate(row.date);
            return date >= from && date <= to && Number(row.ppoh) > 0;
        });
        const targets = worked
            .map((row) => row.target_ppoh)
            .filter((target) => Number(target) > 0);

        return {
            from,
            to,
            ppoh: averageWeek(worked.map((row) => row.ppoh)),
            targetPpoh: averageWeek(targets),
        };
    });
}

function isTaskForEmployee(task: Task, employeeId: string) {
    return task.assigned_to_user_id
        ? task.assigned_to_user_id === employeeId
        : task.user_id === employeeId;
}

function getDailyBriefHref(departmentId?: string | null) {
    return departmentId
        ? `/daily-brief?department_id=${encodeURIComponent(departmentId)}`
        : `/daily-brief`;
}

function FourBlock({
    user,
    userActiveBrief,
    todayDate,
    timezone,
    now,
}: {
    user: User;
    userActiveBrief: SavedBrief | null;
    todayDate: Date;
    timezone: string;
    now: Date;
}) {
    if (!userActiveBrief) return null;
    const rs = userActiveBrief.reports.filter(r => r.holder_id === user.id && !r.cancelled_at);
    const rs_done = rs.filter(r => r.checked);
    const rs_deadline = rs.filter(r =>
        !r.checked && r.check_before && !beforeCheckTime(r.check_before, timezone, now, userActiveBrief.date)
    );
    const rs_on_time = rs_done.filter(r =>
        !r.check_before || !r.timestamp || beforeCheckTime(r.check_before, timezone, new Date(r.timestamp), userActiveBrief.date)
    );
    const handoffs = userActiveBrief.handoffs.filter(handoff => handoff.to_user_id === user.id);
    const handoffs_waiting = handoffs.filter(handoff => !handoff.responded_at);
    const ts = userActiveBrief.tasks.filter(task => isTaskForEmployee(task, user.id) && task.roll_to_next_brief);
    const ts_done = ts.filter(task => task.checked);

    return (
        <div>
            <div className={styles.today_button}>
                <h2>Today · {format(todayDate, 'EEE, MMM dd')}</h2>
                <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                        window.location.href = getDailyBriefHref(userActiveBrief?.department_id || user.department_id);
                    }}
                >
                    <div>Open brief</div>
                </Button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
                <div className={styles.four_block}>
                    <div>
                        <div>
                            <DoneIcon />
                            <div>Reports</div>
                        </div>
                        <h1><b>{rs_done.length}</b> / {rs.length} done</h1>
                        <div className='progress-bar'>
                            <span style={{ width: `${(rs.length === 0 ? 1 : rs_done.length / rs.length) * 100}%`, background: '#12B76A' }} />
                        </div>
                        <Badge tone='warning'>{rs.length - rs_done.length} open</Badge>
                    </div>
                    <div>
                        <div>
                            <ClockIcon />
                            <div>Past deadline</div>
                        </div>
                        <h1><b>{rs_deadline.length}</b> report{rs_deadline.length !== 1 ? "s" : ""}</h1>
                        <div className='progress-bar'>
                            <span style={{ width: `${(rs.length === 0 ? 0 : rs_deadline.length / rs.length) * 100}%`, background: '#F04438' }} />
                        </div>
                        <Badge tone={rs_deadline.length > 0 ? 'danger' : 'neutral'}>{rs_on_time.length} on time</Badge>
                    </div>
                    <div>
                        <div>
                            <HandoffIcon />
                            <div>Handoffs</div>
                        </div>
                        <h1><b>{handoffs_waiting.length}</b> waiting</h1>
                        <div className='progress-bar'>
                            <span style={{ width: `${(handoffs.length === 0 ? 0 : handoffs_waiting.length / handoffs.length) * 100}%`, background: '#4361EE' }} />
                        </div>
                        {handoffs_waiting.length > 0 && (
                            <Badge tone='neutral'>
                                From {handoffs_waiting[0].from_name}{handoffs_waiting.length > 1 ? `, from ...` : ""}
                            </Badge>
                        )}
                    </div>
                    <div>
                        <div>
                            <RoutinesIcon />
                            <div>Routines</div>
                        </div>
                        <h1><b>{ts_done.length}</b> / {ts.length} done</h1>
                        <div className='progress-bar'>
                            <span style={{ width: `${(ts.length === 0 ? 1 : ts_done.length / ts.length) * 100}%`, background: '#F79009' }} />
                        </div>
                        <Badge tone='neutral'>{ts.length - ts_done.length} left today</Badge>
                    </div>
                </div>
                <p className={styles.p}>
                    Brief submits automatically when the last report is done · {ts.length} routines today (don’t block the brief)
                </p>
            </div>
        </div>
    );
}

function FourBlockKPI({
    user,
    rows,
    todayDate,
    todayString,
}: {
    user: User;
    rows: ProductionRow[];
    todayDate: Date;
    todayString: string;
}) {
    const date_from = format(subDays(todayDate, 30), 'yyyy-MM-dd');
    const date_prev = format(subDays(todayDate, 60), 'yyyy-MM-dd');
    const rs = rows.filter(row => row.user_id === user.id && Number(row.ppoh) > 0);
    const ds = [...new Set(rs.map(row => toIsoDate(row.date)))].map(date => {
        const day_rows = rs.filter(row => toIsoDate(row.date) === date);
        return {
            date,
            ppoh: averageWeek(day_rows.map(row => row.ppoh)) ?? 0,
            target: averageWeek(day_rows.map(row => row.target_ppoh).filter(target => Number(target) > 0)) ?? 0,
            hours: day_rows.reduce((total, row) => total + (Number(row.hours) || 0), 0),
            notes: day_rows.map(row => row.notes).filter(Boolean).join(' · '),
        };
    });
    const ds_current = ds.filter(d => d.date >= date_from && d.date < todayString);
    const ds_prev = ds.filter(d => d.date >= date_prev && d.date < date_from);
    const ds_above = ds_current.filter(d => d.target > 0 && d.ppoh >= d.target);
    const ds_lowest = [...ds_current].sort((a, b) => a.ppoh - b.ppoh)[0];
    const ppoh = averageWeek(ds_current.map(d => d.ppoh)) ?? 0;
    const ppoh_prev = averageWeek(ds_prev.map(d => d.ppoh)) ?? 0;
    const target = averageWeek(ds_current.map(d => d.target).filter(t => t > 0)) ?? 0;
    const hours = ds_current.reduce((total, d) => total + d.hours, 0);

    return (
        <div>
            <div className={styles.four_block}>
                <div>
                    <div>
                        <DoneIcon />
                        <div>Average PPOH</div>
                    </div>
                    <h1><b>{ppoh.toFixed(1)}</b></h1>
                    <div className='progress-bar'>
                        <span style={{ width: `${(target > 0 ? Math.min(ppoh / target, 1) : 0) * 100}%`, background: '#12B76A' }} />
                    </div>
                    <p className={styles.p}>
                        {target > 0 ? `${Math.round(ppoh / target * 100)}% of target ${Math.round(target)}` : 'No target'}
                        {ppoh_prev > 0 && ppoh > 0 ? ` · ${ppoh >= ppoh_prev ? '↑' : '↓'} ${Math.abs(ppoh - ppoh_prev).toFixed(1)} vs prev 30 days` : ""}
                    </p>
                </div>
                <div>
                    <div>
                        <ClockIcon />
                        <div>Days above target</div>
                    </div>
                    <h1><b>{ds_above.length}</b></h1>
                    <div className='progress-bar'>
                        <span style={{ width: `${(ds_current.length > 0 ? ds_above.length / ds_current.length : 0) * 100}%`, background: '#12B76A' }} />
                    </div>
                    <p className={styles.p}>
                        of {ds_current.length} working days · {ds_current.length > 0 ? Math.round(ds_above.length / ds_current.length * 100) : 0}%
                    </p>
                </div>
                <div>
                    <div>
                        <HandoffIcon />
                        <div>Lowest day</div>
                    </div>
                    <h1><b>{ds_lowest ? ds_lowest.ppoh.toFixed(1) : '—'}</b></h1>
                    <div className='progress-bar'>
                        <span style={{ width: `${(ds_lowest && target > 0 ? Math.min(ds_lowest.ppoh / target, 1) : 0) * 100}%`, background: '#F04438' }} />
                    </div>
                    <p className={styles.p}>
                        {ds_lowest ? `${format(parse(ds_lowest.date, 'yyyy-MM-dd', new Date()), 'EEE, MMM d')}${ds_lowest.notes ? ` · ${ds_lowest.notes}` : ""}` : 'No data'}
                    </p>
                </div>
                <div>
                    <div>
                        <RoutinesIcon />
                        <div>Hours worked</div>
                    </div>
                    <h1><b>{Math.round(hours)}</b> h</h1>
                    <div className='progress-bar'>
                        <span style={{ width: `${(ds_current.length > 0 ? Math.min(hours / (ds_current.length * 8), 1) : 0) * 100}%`, background: '#4361EE' }} />
                    </div>
                    <p className={styles.p}>
                        {ds_current.length > 0 ? `${(hours / ds_current.length).toFixed(1)} h per working day` : 'No data'}
                    </p>
                </div>
            </div>
        </div>
    );
}

function EmployeeDayByDay({ user, rows }: { user: User; rows: ProductionRow[] }) {
    const [showAll, setShowAll] = useState(false);
    const dateLocale = useLocale().startsWith('es') ? es : enUS;

    const byDate = new Map<string, ProductionRow[]>();
    rows
        .filter((row) => row.user_id === user.id)
        .forEach((row) => {
            const date = toIsoDate(row.date);
            byDate.set(date, [...(byDate.get(date) ?? []), row]);
        });

    const days = Array.from(byDate, ([date, dayRows]) => {
        let hours = 0;
        let pieces = 0;
        let ppohSum = 0;
        let ppohCount = 0;
        let targetSum = 0;
        let targetCount = 0;

        dayRows.forEach((row) => {
            hours += Number(row.hours) || 0;
            pieces += Number(row.pieces) || 0;
            if (Number(row.ppoh) > 0) {
                ppohSum += Number(row.ppoh);
                ppohCount += 1;
                if (Number(row.target_ppoh) > 0) {
                    targetSum += Number(row.target_ppoh);
                    targetCount += 1;
                }
            }
        });

        const ppoh = ppohCount ? ppohSum / ppohCount : null;
        const target = targetCount ? targetSum / targetCount : null;

        return {
            date,
            hours,
            pieces,
            ppoh,
            vsTarget: ppoh !== null && target !== null ? Math.round((ppoh / target - 1) * 100) : null,
            note: dayRows.map((row) => row.notes).filter(Boolean).join(' · '),
        };
    })
        .filter((day) => day.hours > 0 || day.ppoh !== null)
        .sort((a, b) => b.date.localeCompare(a.date));

    const exportCsv = () => {
        const table = [
            ['Date', 'Hours', 'Pieces', 'PPOH', 'Vs target %', 'Note'],
            ...days.map((d) => [d.date, d.hours, d.pieces, d.ppoh?.toFixed(1), d.vsTarget, d.note]),
        ];
        const csv = table
            .map((line) =>
                line
                    .map((value) => {
                        let text = String(value ?? '');
                        if (typeof value === 'string' && /^[=+\-@]/.test(text)) text = `'${text}`;
                        return `"${text.replace(/"/g, '""')}"`;
                    })
                    .join(',')
            )
            .join('\n');

        const url = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = `${user.name} - day by day.csv`;
        link.click();
        URL.revokeObjectURL(url);
    };

    return (
        <section className={dayStyles.card}>
            <div className={dayStyles.header}>
                <h2 className={dayStyles.title}>Day by day</h2>
                <button type="button" className={dayStyles.textButton} disabled={!days.length} onClick={exportCsv}>
                    Export CSV
                </button>
            </div>

            {days.length === 0 ? (
                <p className={dayStyles.empty}>No production data for this period</p>
            ) : (
                <div className={dayStyles.scroll}>
                    <table className={dayStyles.table}>
                        <thead>
                            <tr>
                                <th>Date</th>
                                <th>Hours</th>
                                <th>Pieces</th>
                                <th>PPOH</th>
                                <th>Vs target</th>
                                <th>Note</th>
                            </tr>
                        </thead>
                        <tbody>
                            {(showAll ? days : days.slice(0, 7)).map((day) => (
                                <tr key={day.date}>
                                    <td className={dayStyles.date}>
                                        {format(parse(day.date, 'yyyy-MM-dd', new Date()), 'EEE, MMM d', { locale: dateLocale })}
                                    </td>
                                    <td>{day.hours.toFixed(1)}</td>
                                    <td>{day.pieces}</td>
                                    <td className={dayStyles.ppoh}>{day.ppoh?.toFixed(1) ?? '—'}</td>
                                    <td className={day.vsTarget === null ? undefined : day.vsTarget < 0 ? dayStyles.negative : dayStyles.positive}>
                                        {day.vsTarget === null ? '—' : `${day.vsTarget > 0 ? '+' : ''}${day.vsTarget}%`}
                                    </td>
                                    <td className={dayStyles.note}>{day.note || '—'}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            {days.length > 7 && (
                <div className={dayStyles.footer}>
                    <button type="button" className={dayStyles.textButton} onClick={() => setShowAll((prev) => !prev)}>
                        {showAll ? 'Show fewer days' : `Show all ${days.length} days`}
                    </button>
                </div>
            )}
        </section>
    );
}

function EmployeePPOH({
    user,
    rows,
    period,
    todayDate,
    onOpenKpi,
    height = 200,
}: {
    user: User;
    rows: ProductionRow[];
    period: 'day' | 'week';
    todayDate: Date;
    onOpenKpi: () => void;
    height?: number;
}) {
    const t = useTranslations('Dashboard');
    const dateLocale = useLocale().startsWith('es') ? es : enUS;
    const round2 = (value: number) => Math.round(value * 100) / 100;
    const userRows = rows.filter((row) => row.user_id === user.id);

    const getDays = () => [7, 6, 5, 4, 3, 2, 1].map((offset) => {
        const day = subDays(todayDate, offset);
        const isoDate = format(day, 'yyyy-MM-dd');
        const worked = userRows.filter((row) => toIsoDate(row.date) === isoDate && Number(row.ppoh) > 0);
        const targets = worked.map((row) => row.target_ppoh).filter((v) => Number(v) > 0);

        return {
            key: isoDate,
            label: format(day, 'EEE', { locale: dateLocale }),
            ppoh: Math.round(averageWeek(worked.map((row) => row.ppoh)) ?? 0),
            target: round2(averageWeek(targets) ?? 0),
        };
    });

    const getWeeks = () => getWeeklyAverages(userRows, todayDate).map((week) => ({
        key: week.from,
        label: format(parse(week.from, 'yyyy-MM-dd', new Date()), 'MMM d', { locale: dateLocale }),
        ppoh: Math.round(week.ppoh ?? 0),
        target: round2(week.targetPpoh ?? 0),
    }));

    const data = period === 'day' ? getDays() : getWeeks();
    const last = data[data.length - 1];
    const avgTarget = round2(averageWeek(data.map((d) => d.target).filter((v) => v > 0)) ?? 0);

    return (
        <div className={styles.ppoh_chart}>
            <div className={styles.header_data}>
                <p>Pieces per operator hour (PPOH)</p>
                <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                        if (period === 'day') {
                            onOpenKpi();
                        } else {
                            window.location.href = `/production-dashboard`;
                        }
                    }}
                >
                    {period === 'day' ? 'KPI history' : 'Production dashboard'}
                </Button>
            </div>

            {!data.some((d) => d.ppoh) ? (
                <p>{t('activity.status_no_data')}</p>
            ) : (
                <>
                    <h1>
                        <b>{last.ppoh}</b>
                        <div>
                            {period === 'day' ? 'yesterday' : 'last week'} · target {last.target}
                            {last.ppoh && last.target ? ` · ${Math.round(last.ppoh / last.target * 100)}%` : ''}
                        </div>
                    </h1>
                    {avgTarget > 0 && <p>{t('production.average_target_ppoh', { value: avgTarget })}</p>}

                    <div style={{ height }}>
                        <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={data} margin={{ top: 20, right: 0, bottom: 0, left: 0 }} barCategoryGap="8%">
                                <YAxis hide />
                                <XAxis dataKey="label" interval={0} axisLine={false} tickLine={false} />
                                <Bar dataKey="ppoh" radius={[6, 6, 0, 0]} isAnimationActive={false}>
                                    <LabelList dataKey="ppoh" position="insideTop" fontSize={12} fill="white" formatter={(v) => v || ''} />
                                    {data.map((d, i) => {
                                        const isLast = i === data.length - 1;
                                        const below = d.target > 0 && d.ppoh < d.target;
                                        const fill = below
                                            ? (isLast ? '#EAB308' : '#FACC15')
                                            : (isLast ? '#3d53e4' : '#c9cde8');
                                        return <Cell key={d.key} fill={fill} />;
                                    })}
                                </Bar>
                                {avgTarget > 0 && (
                                    <ReferenceLine y={avgTarget} stroke="#111827" strokeDasharray="4 4" ifOverflow="extendDomain"
                                        label={{ value: avgTarget, position: 'insideTopRight', fontSize: 12, fontWeight: 600 }} />
                                )}
                            </BarChart>
                        </ResponsiveContainer>
                    </div>
                </>
            )}
        </div>
    );
}

function BriefHistory({
    user,
    userBriefs,
    todayDate,
    todayString,
    onOpenBriefHistory,
    full = false,
}: {
    user: User;
    userBriefs: SavedBrief[];
    todayDate: Date;
    todayString: string;
    onOpenBriefHistory?: () => void;
    full?: boolean;
}) {
    const [month, setMonth] = useState(() => format(todayDate, 'yyyy-MM'));
    const [statusFilter, setStatusFilter] = useState('all');
    const [monthData, setMonthData] = useState<{ month: string; briefs: SavedBrief[]; failedDays: string[] } | null>(null);
    const statusNames = { submitted: 'Submitted', progress: 'In progress', incomplete: 'Incomplete', not_started: 'Not started' };

    useEffect(() => {
        if (!full) return;
        let active = true;
        const date = parse(month, 'yyyy-MM', new Date());
        const monthStart = startOfMonth(date);
        const monthEnd = endOfMonth(date);

        const fetchRange = async (from: string, to: string): Promise<SavedBrief[]> => {
            const res = await fetch(`/api/brief_history?date_from=${from}&date_to=${to}&sync=false`);
            if (!res.ok) throw new Error(`Failed to load brief history ${from} – ${to}`);
            return res.json();
        };

        const load = async () => {
            let data: SavedBrief[] = [];
            const failedDays: string[] = [];

            try {
                data = await fetchRange(format(monthStart, 'yyyy-MM-dd'), format(monthEnd, 'yyyy-MM-dd'));
            } catch {
                const days = Array.from({ length: monthEnd.getDate() }, (_, i) =>
                    format(new Date(monthStart.getFullYear(), monthStart.getMonth(), i + 1), 'yyyy-MM-dd')
                ).filter(day => day <= todayString);

                for (let i = 0; i < days.length && active; i += 5) {
                    const chunk = days.slice(i, i + 5);
                    const results = await Promise.allSettled(chunk.map(day => fetchRange(day, day)));
                    results.forEach((result, index) => {
                        if (result.status === 'fulfilled') data.push(...result.value);
                        else failedDays.push(chunk[index]);
                    });
                }
            }

            if (!active) return;
            const briefs = data
                .filter(b => b.duties?.some(duty => duty.user_id === user.id))
                .sort((a, b) => b.date.localeCompare(a.date));
            setMonthData({ month, briefs, failedDays });
        };

        void load();
        return () => { active = false; };
    }, [full, month, user.id, todayString]);

    const getBriefStatus = (b: SavedBrief) => {
        const notStarted = !b.freezed && b.is_department_journal && b.duty_count === 0 && b.reports.filter(report => !report.checked).length > 0;
        if (b.freezed) return "submitted";
        if (notStarted) return "not_started";
        if (b.date === todayString) return "progress";
        return "incomplete";
    };

    const months = Array.from({ length: 12 }, (_, i) => subMonths(startOfMonth(todayDate), i));
    const loadingMonth = full && monthData?.month !== month;
    let briefs = userBriefs;
    if (full) briefs = loadingMonth ? [] : (monthData?.briefs ?? []).filter(b => statusFilter === 'all' || getBriefStatus(b) === statusFilter);

    return (
        <div>
            {full && (
                <div className={styles.briefs_filters}>
                    <Select value={month} onChange={(e) => setMonth(e.target.value)}>
                        {months.map(date => (
                            <option key={format(date, 'yyyy-MM')} value={format(date, 'yyyy-MM')}>{format(date, 'MMMM yyyy')}</option>
                        ))}
                    </Select>
                    <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                        <option value="all">All statuses</option>
                        {Object.entries(statusNames).map(([value, name]) => (
                            <option key={value} value={value}>{name}</option>
                        ))}
                    </Select>
                </div>
            )}
            {loadingMonth ? (
                <Loader block />
            ) : (
                <div className={`${styles.briefs} ${full ? styles.briefs_full : ''}`}>
                    <h1>
                        {full ? (
                            <b>{format(parse(month, 'yyyy-MM', new Date()), 'MMMM yyyy')} · {briefs.length} brief{briefs.length !== 1 ? 's' : ''}</b>
                        ) : (
                            <>
                                <b>Recent briefs</b>
                                <Button variant="secondary" size="sm" onClick={onOpenBriefHistory}>
                                    <div>Brief history</div>
                                </Button>
                            </>
                        )}
                    </h1>
                    <div className={styles.briefs_table}>
                        <div className='briefs-table-header'>
                            <span>DATE</span>
                            <span>STATUS</span>
                            <span>REPORTS</span>
                            <span>FINDINGS</span>
                            <span />
                        </div>

                        {briefs.map(b => {
                            const rs = b.reports.filter(report => report.holder_id === user.id && !report.cancelled_at);
                            const rs_done = rs.filter(report => report.checked);
                            const rs_transferred = rs.filter(report => report.transfer_at);
                            const fs = b.findings?.filter(finding => finding.user_id === user.id) || [];
                            const fs_high = fs.filter(finding => finding.type.toLowerCase() === 'high');
                            const fs_medium = fs.filter(finding => finding.type.toLowerCase() === 'medium');
                            let fs_type = 'Info';
                            if (fs_medium.length > 0) fs_type = 'Medium';
                            if (fs_high.length > 0) fs_type = 'High';
                            let color = 'green';
                            const status = getBriefStatus(b);
                            if (status === 'incomplete') color = 'red';
                            if (status === 'not_started') color = 'grey';
                            if (status === 'progress') color = 'orange';

                            return (
                                <div key={`brief-row-${b.id}`} className='table-row'>
                                    <div><span>{format(parse(b.date, 'yyyy-MM-dd', new Date()), 'EEE, MMM dd')}</span></div>
                                    <div><span className={full ? styles[`status_${color}`] : color}>{statusNames[status]}</span></div>
                                    <div><span>{rs_done.length} of {rs.length} done{rs_transferred.length > 0 ? ` · ${rs_transferred.length} transferred` : ""}</span></div>
                                    <div><span>{fs.length > 0 ? `${fs.length} · ${fs_type}` : '—'}</span></div>
                                    <div onClick={() => {
                                        window.location.href = `/brief-history?date=${encodeURIComponent(b.date)}&department_id=${encodeURIComponent(String(b.department_id))}`;
                                    }}>
                                        <span>Details ›</span>
                                    </div>
                                </div>
                            );
                        })}
                    </div>

                    {full && !!monthData?.failedDays.length && (
                        <p className={styles.p}>Could not load: {monthData.failedDays.join(', ')}</p>
                    )}
                    {briefs.length === 0 && !monthData?.failedDays.length && (
                        <p className={styles.p}>No briefs found</p>
                    )}
                </div>
            )}
        </div>
    );
}

function Routines({ user, userActiveBrief }: { user: User; userActiveBrief: SavedBrief | null }) {
    let ts: Task[] = [];
    if (userActiveBrief !== null) ts = userActiveBrief.tasks.filter(task => isTaskForEmployee(task, user.id));
    return (
        <div className={styles.routines}>
            <h1>
                <b>Routines</b>
                <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                        window.location.href = getDailyBriefHref(userActiveBrief?.department_id || user.department_id);
                    }}
                >+ Add routine</Button>
            </h1>
            <p>Repeat on a schedule · don&apos;t block brief submitting</p>
            {ts.length > 0 ? (
                <div>
                    {ts.map(task => (
                        <div key={task.id}>
                            {task.checked ? <RoutineDoneIcon /> : <RoutinePendingIcon />}
                            <div>
                                <h3>{task.text}</h3>
                                <span>Daily · {task.task_type}</span>
                            </div>
                        </div>
                    ))}
                </div>
            ) : (
                <p>No routines</p>
            )}
        </div>
    );
}

function Shifts({
    user,
    userBriefs,
    todayDate,
}: {
    user: User;
    userBriefs: SavedBrief[];
    todayDate: Date;
}) {
    const days = [0, 1, 2, 3, 4, 5, 6];
    return (
        <div className={styles.schedule}>
            <h1>
                <b>Usual schedule</b>
            </h1>
            <div>
                {days.map(day => {
                    const date = subDays(todayDate, day);
                    const brief = userBriefs.find(b => b.date === format(date, 'yyyy-MM-dd'));
                    const duty = brief?.duties.find(item => item.user_id === user.id);
                    return (
                        <div key={day}>
                            <div>{format(date, 'EEE')}</div>
                            {duty ? <div>{duty.shift}</div> : <span>Day off</span>}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

function EmployeeNotes({
    user,
    rows,
    todayDate,
}: {
    user: User;
    rows: ProductionRow[];
    todayDate: Date;
}) {
    const date_from = format(subDays(todayDate, 7), 'yyyy-MM-dd');

    const ns = rows
        .filter(row => row.user_id === user.id && row.notes?.trim() && toIsoDate(row.date) >= date_from)
        .sort((a, b) => toIsoDate(b.date).localeCompare(toIsoDate(a.date)));

    return (
        <div className={notesStyles.notes}>
            <h2 className={notesStyles.title}>Notes</h2>
            {ns.length > 0 ? (
                <ul className={notesStyles.list}>
                    {ns.map(note => (
                        <li key={note.id} className={notesStyles.item}>
                            <p className={notesStyles.text}>{note.notes}</p>
                            <span className={notesStyles.meta}>{format(parse(toIsoDate(note.date), 'yyyy-MM-dd', new Date()), 'MMM d')}</span>
                        </li>
                    ))}
                </ul>
            ) : (
                <p className={notesStyles.empty}>No notes for the last 7 days</p>
            )}
        </div>
    );
}

export default function Employee() {
    return (
        <Suspense fallback={<Loader block />}>
            <EmployeeContent />
        </Suspense>
    );
}

function EmployeeContent() {
    const searchParams = useSearchParams();
    const user_id = searchParams.get('id');
    const { today: todayString, timezone, now } = useDate();
    const todayDate = useMemo(() => parse(todayString, 'yyyy-MM-dd', new Date()), [todayString]);

    const [loading, setLoading] = useState(true);
    const [userBriefs, setBriefs] = useState<SavedBrief[]>([]);
    const [user, setUser] = useState<User | null>(null);
    const [userActiveDuty, setUserActiveDuty] = useState<Duty | null>(null);
    const [userActiveBrief, setUserActiveBrief] = useState<SavedBrief | null>(null);
    const [tab, setTab] = useState<EmployeeTab>('overview');
    const [productionDashboardRows, setRows] = useState<ProductionRow[]>([]);

    useEffect(() => {
        let active = true;
        async function load() {
            setLoading(true);
            setUser(null);
            setUserActiveDuty(null);
            setUserActiveBrief(null);
            try {
                const dateStringFrom = format(subDays(todayDate, 7), "yyyy-MM-dd");
                const ppohFromDate = format(subDays(todayDate, 60), 'yyyy-MM-dd');

                const [briefsRes, usersRes, ppohRes] = await Promise.all([
                    fetch(`/api/brief_history?date_from=${dateStringFrom}&date_to=${todayString}&sync=false`),
                    fetch("/api/users"),
                    user_id
                        ? fetch(`/api/ppohMaster?page=1&page_size=10000&rows_only=true&user_id=${encodeURIComponent(user_id)}&from_date=${ppohFromDate}&to_date=${todayString}`)
                        : Promise.resolve(null),
                ]);
                if (!active) return;

                if (usersRes.ok) {
                    const usersData: User[] = await usersRes.json();
                    if (!active) return;
                    const user_data = usersData.find(item => item.id === user_id) ?? null;
                    setUser(user_data);
                }

                if (briefsRes.ok) {
                    const briefsData: SavedBrief[] = await briefsRes.json();
                    if (!active) return;
                    setBriefs(briefsData.filter(b => b.duties?.some(duty => duty.user_id === user_id)));
                    const todayBrief = briefsData.find(
                        b => b.date === todayString && b.duties?.some(d => d.user_id === user_id)
                    );
                    if (todayBrief) {
                        const found_duty = todayBrief.duties.find(d => d.user_id === user_id && !d.ended_at) ?? null;
                        setUserActiveDuty(found_duty);
                        setUserActiveBrief(todayBrief);
                    }
                } else {
                    console.error("Failed to load brief history");
                }

                if (ppohRes && ppohRes.ok) {
                    const ppoh = await ppohRes.json();
                    if (!active) return;
                    setRows(Array.isArray(ppoh.rows) ? ppoh.rows : []);
                } else {
                    setRows([]);
                }
            } finally {
                if (active) setLoading(false);
            }
        }
        void load();
        return () => { active = false; };
    }, [user_id, todayString, todayDate]);

    return (
        <div className={styles.employee} id='employee'>
            {loading ? (
                <div className={styles.employee}>
                    <Loader block />
                    <Loader block small />
                    <div className={styles.loader_block}>
                        <Loader block />
                        <Loader block small />
                    </div>
                    <Loader block />
                </div>
            ) : (
                <div>
                    {user ? (
                        <div className={styles.employee}>
                            <Path path_string={['Teams & Roles', user.department || 'Department', user.name || "User Data"]} />
                            <div className={styles.info_block}>
                                <UserCircle user_name={user.name} size={40} round />
                                <div>
                                    <div>
                                        <h1>{user.name}</h1>
                                        <Badge tone={user.user_role.toLowerCase() === 'manager' ? 'brand' : 'neutral'}>{capitalize(user.user_role)}</Badge>
                                        {userActiveDuty !== null && (<div>On shift · {userActiveDuty.shift}</div>)}
                                    </div>
                                    <span>
                                        {user.department}
                                        {user.created_at ? ` · joined ${format(new Date(user.created_at), 'MMM yyyy')}` : ''}
                                    </span>
                                    <p>{user.email}{user.phone ? ` · ${user.phone}` : ''}</p>
                                </div>
                                <div className='btns'>
                                    <Button
                                        variant="secondary"
                                        size="sm"
                                        onClick={() => {
                                            window.location.href = getDailyBriefHref(userActiveBrief?.department_id || user.department_id);
                                        }}
                                    >
                                        <BriefIcon size={14} />
                                        <div>Open today&apos;s brief</div>
                                    </Button>
                                    <Button
                                        variant="secondary"
                                        size="sm"
                                        onClick={() => {
                                            window.location.href = `/teams-and-roles?scroll_to_id=${encodeURIComponent(user.id)}&edit=1`;
                                        }}
                                    >
                                        Edit profile
                                    </Button>
                                </div>
                            </div>
                            <SegmentedTabs<EmployeeTab>
                                value={tab}
                                onChange={(mode) => {
                                    setTab(mode);
                                }}
                                options={[
                                    { value: "overview", label: 'Overview' },
                                    { value: "kpi", label: 'KPI history' },
                                    { value: "brief-history", label: 'Brief history' },
                                ]}
                            />
                            {tab === 'overview' && (
                                <div className={styles.tab_overview}>
                                    <div>
                                        <FourBlock
                                            user={user}
                                            userActiveBrief={userActiveBrief}
                                            todayDate={todayDate}
                                            timezone={timezone}
                                            now={now}
                                        />
                                        <EmployeePPOH
                                            user={user}
                                            rows={productionDashboardRows}
                                            period='day'
                                            todayDate={todayDate}
                                            onOpenKpi={() => setTab('kpi')}
                                        />
                                        <BriefHistory
                                            user={user}
                                            userBriefs={userBriefs}
                                            todayDate={todayDate}
                                            todayString={todayString}
                                            onOpenBriefHistory={() => setTab('brief-history')}
                                        />
                                    </div>
                                    <div>
                                        <Routines user={user} userActiveBrief={userActiveBrief} />
                                        <Shifts user={user} userBriefs={userBriefs} todayDate={todayDate} />
                                        <EmployeeNotes user={user} rows={productionDashboardRows} todayDate={todayDate} />
                                    </div>
                                </div>
                            )}
                            {tab === 'kpi' && (
                                <div className={styles.tab_kpi}>
                                    <h1>
                                        <b>Summary · last 7 weeks</b>
                                        <span>{format(subDays(todayDate, 7 * 7), 'MMM dd')} – {format(todayDate, 'MMM dd')}</span>
                                    </h1>
                                    <FourBlockKPI
                                        user={user}
                                        rows={productionDashboardRows}
                                        todayDate={todayDate}
                                        todayString={todayString}
                                    />
                                    <EmployeePPOH
                                        user={user}
                                        height={350}
                                        rows={productionDashboardRows}
                                        period="week"
                                        todayDate={todayDate}
                                        onOpenKpi={() => setTab('kpi')}
                                    />
                                    <EmployeeDayByDay user={user} rows={productionDashboardRows} />
                                </div>
                            )}
                            {tab === 'brief-history' && (
                                <div className={styles.tab_brief_history}>
                                    <BriefHistory
                                        user={user}
                                        userBriefs={userBriefs}
                                        todayDate={todayDate}
                                        todayString={todayString}
                                        full
                                    />
                                </div>
                            )}
                        </div>
                    ) : (
                        <div className={styles.emptyState}>No user with this id ({user_id})</div>
                    )}
                </div>
            )}
        </div>
    );
}
