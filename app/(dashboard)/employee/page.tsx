'use client';

import { useSearchParams } from 'next/navigation';
import Path from "@/app/src/ui/Path";
import { useEffect, useState } from 'react';
import { format, parse, subDays, endOfMonth, startOfMonth, subMonths } from 'date-fns';
import { SavedBrief, Duty, User, ProductionRow, Task } from '@/lib/types';
import Loader from '@/app/src/components/Loader';
import styles from './employee.module.css';
import UserCircle from '@/app/src/components/UserCircle';
import { Badge, Button, SegmentedTabs, Select } from '@/app/src/ui';
import { BriefIcon, ChevronIcon } from '../brief-history/page';
import capitalize from '@/lib/text';
import { formatInTimeZone, toZonedTime } from 'date-fns-tz';
import { Bar, BarChart, Cell, LabelList, ReferenceLine, ResponsiveContainer, XAxis, YAxis } from 'recharts';
import { useLocale } from 'next-intl';
import { enUS, es } from "date-fns/locale";
import { useTranslations } from 'use-intl';
import dayStyles from './EmployeeDayByDay.module.css';
import notesStyles from './EmployeeNotes.module.css';

const DoneIcon = () => {
    return (
        <svg width="32" height="32" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M0 10C0 4.47715 4.47715 0 10 0H22C27.5228 0 32 4.47715 32 10V22C32 27.5228 27.5228 32 22 32H10C4.47715 32 0 27.5228 0 22V10Z" fill="#ECFDF3"/>
            <g clip-path="url(#clip0_1019_2244)">
            <path d="M22.6663 16.0002C22.6663 19.6821 19.6816 22.6668 15.9997 22.6668C12.3178 22.6668 9.33301 19.6821 9.33301 16.0002C9.33301 12.3183 12.3178 9.3335 15.9997 9.3335C19.6816 9.3335 22.6663 12.3183 22.6663 16.0002Z" strokeWidth="1.66667" strokeLinecap="round" strokeLinejoin="round" stroke="#12B76A"/>
            <path d="M14 15.9998L15.3333 17.3332L18 14.6665" strokeWidth="1.66667" strokeLinecap="round" strokeLinejoin="round" stroke="#12B76A"/>
            </g>
            <defs>
            <clipPath id="clip0_1019_2244">
            <rect width="16" height="16" fill="white" transform="translate(8 8)"/>
            </clipPath>
            </defs>
        </svg>
    )
}

const ClockIcon = () => {
    return(
        <svg width="32" height="32" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M0 10C0 4.47715 4.47715 0 10 0H22C27.5228 0 32 4.47715 32 10V22C32 27.5228 27.5228 32 22 32H10C4.47715 32 0 27.5228 0 22V10Z" fill="#FEF3F2"/>
            <g clip-path="url(#clip0_1019_7402)">
            <path d="M22.6663 16.0002C22.6663 19.6821 19.6816 22.6668 15.9997 22.6668C12.3178 22.6668 9.33301 19.6821 9.33301 16.0002C9.33301 12.3183 12.3178 9.3335 15.9997 9.3335C19.6816 9.3335 22.6663 12.3183 22.6663 16.0002Z" strokeWidth="1.66667" strokeLinecap="round" strokeLinejoin="round" stroke="#F04438"/>
            <path d="M16 12V16L18.6667 17.3333" strokeWidth="1.66667" strokeLinecap="round" strokeLinejoin="round" stroke="#F04438"/>
            </g>
            <defs>
            <clipPath id="clip0_1019_7402">
            <rect width="16" height="16" fill="white" transform="translate(8 8)"/>
            </clipPath>
            </defs>
        </svg>
    )
}

const HandoffIcon = () => {
    return (
        <svg width="32" height="32" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M0 10C0 4.47715 4.47715 0 10 0H22C27.5228 0 32 4.47715 32 10V22C32 27.5228 27.5228 32 22 32H10C4.47715 32 0 27.5228 0 22V10Z" fill="#F3EFFA"/>
            <path d="M18.667 10L21.3337 12.6667L18.667 15.3333" strokeWidth="1.66667" strokeLinecap="round" strokeLinejoin="round" stroke="#7C5CBF"/>
            <path d="M21.3337 12.6665H10.667" strokeWidth="1.66667" strokeLinecap="round" strokeLinejoin="round" stroke="#7C5CBF"/>
            <path d="M13.3337 21.9998L10.667 19.3332L13.3337 16.6665" strokeWidth="1.66667" strokeLinecap="round" strokeLinejoin="round" stroke="#101828"/>
            <path d="M10.667 19.3335H21.3337" strokeWidth="1.66667" strokeLinecap="round" strokeLinejoin="round" stroke="#101828"/>
        </svg>
    )
}

const RoutinesIcon = () => {
    return (
        <svg width="32" height="32" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M0 10C0 4.47715 4.47715 0 10 0H22C27.5228 0 32 4.47715 32 10V22C32 27.5228 27.5228 32 22 32H10C4.47715 32 0 27.5228 0 22V10Z" fill="#FFFAEB"/>
            <path d="M10 16C10 14.4087 10.6321 12.8826 11.7574 11.7574C12.8826 10.6321 14.4087 10 16 10C17.6774 10.0063 19.2874 10.6608 20.4933 11.8267L22 13.3333" strokeWidth="1.66667" strokeLinecap="round" strokeLinejoin="round" stroke="#F79009"/>
            <path d="M22.0003 10V13.3333H18.667" strokeWidth="1.66667" strokeLinecap="round" strokeLinejoin="round" stroke="#F79009"/>
            <path d="M22 16C22 17.5913 21.3679 19.1174 20.2426 20.2426C19.1174 21.3679 17.5913 22 16 22C14.3226 21.9937 12.7126 21.3392 11.5067 20.1733L10 18.6667" strokeWidth="1.66667" strokeLinecap="round" strokeLinejoin="round" stroke="#101828"/>
            <path d="M13.3333 18.6665H10V21.9998" strokeWidth="1.66667" strokeLinecap="round" strokeLinejoin="round" stroke="#101828"/>
        </svg>
    )
}

const RoutinePendingIcon = () => {
    return (
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg">
            <circle cx="10" cy="10" r="9.25" stroke-width="1.5" stroke="#EAECF0"/>
        </svg>
    )
}

const RoutineDoneIcon = () => {
    return (
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg">
            <g clip-path="url(#clip0_764_8860)">
            <path d="M18.3337 9.99984C18.3337 14.6022 14.6027 18.3332 10.0003 18.3332C5.39795 18.3332 1.66699 14.6022 1.66699 9.99984C1.66699 5.39746 5.39795 1.6665 10.0003 1.6665C14.6027 1.6665 18.3337 5.39746 18.3337 9.99984Z" stroke-width="1.66667" stroke-linecap="round" stroke-linejoin="round" stroke="#12B76A"/>
            <path d="M7.5 10.0002L9.16667 11.6668L12.5 8.3335" stroke-width="1.66667" stroke-linecap="round" stroke-linejoin="round" stroke="#12B76A"/>
            </g>
            <defs>
            <clipPath id="clip0_764_8860">
            <rect width="20" height="20" fill="white"/>
            </clipPath>
            </defs>
        </svg>
    )
}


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

const DEV_EMPLOYEE = false;

export default function Employee () {
    const searchParams = useSearchParams();
    const user_id = searchParams.get('id');

    const [reload, setReload] = useState(0);
    const [loading, setLoading] = useState(true);
    const [userBriefs, setBriefs] = useState<SavedBrief[]>([]);
    const [user, setUser] = useState<User | null>(null);
    const [userActiveDuty, setUserActiveDuty] = useState<Duty | null>(null);
    const [userActiveBrief, setUserActiveBrief] = useState<SavedBrief | null>(null);
    const [tab, setTab] = useState<"overview" | "kpi" | 'brief-history' | 'routines' | 'notes'>('overview');
    const [productionDashboardRows, setRows] = useState<ProductionRow[]>([]);
    const [productionDashboardRowsWeeks, setRowsWeeks] = useState<ProductionRow[]>([]);
    const [todayLA] = useState(() => toZonedTime(new Date(), 'America/Los_Angeles'));
    const todayString = format(todayLA, 'yyyy-MM-dd');

    useEffect(() => {
        let active = true;
        async function load() {
            try {
                const daysAgo = new Date();
                daysAgo.setDate(daysAgo.getDate() - 7);
                const dateStringFrom = format(daysAgo, "yyyy-MM-dd");
                const dateStringTo = format(new Date(), "yyyy-MM-dd");

                const [briefsRes, usersRes, ppohRes, ppohResWeeks] = await Promise.all([
                    fetch(`/api/brief_history?date_from=${dateStringFrom}&date_to=${dateStringTo}&sync=false`),
                    fetch("/api/users"),
                    fetch(`/api/ppohMaster?page=1&page_size=1000000&rows_only=true&from_date=${format(subDays(todayLA, 7), 'yyyy-MM-dd')}&to_date=${todayString}`),
                    fetch(`/api/ppohMaster?page=1&page_size=1000000&rows_only=true&from_date=${format(subDays(todayLA, 7 * 7), 'yyyy-MM-dd')}&to_date=${todayString}`),
                ]);
                if (!active) return;

                if (!briefsRes.ok) {
                    console.error("Failed to load brief history");
                    setLoading(false);
                    return;
                }
                const briefsData: SavedBrief[] = await briefsRes.json();

                const usersData: User[] = await usersRes.json();

                if (!active) return;
                setBriefs(briefsData.filter(b => b.duties.some(dutie => dutie.user_id === user_id)));
                briefsData.map(b => {
                    if (b.date === formatInTimeZone(new Date(), 'America/Los_Angeles', 'yyyy-MM-dd')){
                        const found_duty = b.duties.find(d => d.user_id === user_id);
                        if (found_duty) {
                            setUserActiveDuty(found_duty);
                            setUserActiveBrief(b);
                        }
                    }
                })
                if (!ppohRes.ok || !ppohResWeeks.ok) {
                    console.error("Failed to load ppoh data");
                    setLoading(false);
                    return;
                }

                const ppoh = await ppohRes.json();
                const ppohWeeks = await ppohResWeeks.json();
                setRows(ppoh.rows);
                setRowsWeeks(ppohWeeks.rows);
                const user_data = usersData.find(user => user.id === user_id);
                if (user_data) {
                    setUser(user_data);
                }
            } finally {
                if (active) setLoading(false);
            }
        }
        load();
        return () => { active = false; };
    }, [reload, user_id]);
    
    const FourBlock = () => {
        if (!user || userActiveBrief === null) return;
        return (
            <div>
                <div className={styles.today_button}>
                    <h2>Today · {format(new Date(), 'EEE, MMM dd')}</h2>
                        <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                                window.location.href = `/daily-brief?department_id=${user.department_id}`
                            }}
                        >
                            <div>Open brief</div>
                        </Button>
                </div>
            <div style={{display: 'flex', flexDirection: 'column', gap: 20}}>
                {(() => {
                    if (userActiveBrief !== null) {
                        const rs = userActiveBrief.reports.filter(r => r.holder_id === user_id);
                        const rs_done = rs.filter(r => r.holder_id === user_id);
                        const rs_deadline = rs.filter(r => r.transfer_at);
                        const handoffs = userActiveBrief.handoffs.filter(handoff => handoff.to_user_id === user_id);
                        const handoffs_waiting = handoffs.filter(handoff => !handoff.responded_at);
                        const ts = userActiveBrief.tasks.filter(task => task.user_id === user_id && task.roll_to_next_brief);
                        const ts_done = ts.filter(task => task.checked);
                        return (<div className={styles.four_block}>
                            <div>
                                <div>
                                    <DoneIcon></DoneIcon>
                                    <div>Reports</div></div>
                                <h1><b>{rs_done.length}</b> / {rs.length} done</h1>
                                <div className='progress-bar'>
                                    {(() => {
                                        let width = 0;
                                        width = rs_done.length / rs.length;
                                        if (rs.length === 0) width = 1;
                                        return (<span style={{width: width * 100 + "%", background: '#12B76A'}}></span>)
                                    })()}
                                </div>
                                <Badge tone='warning'>{rs.length - rs_done.length} open</Badge>
                            </div>
                            <div>
                                <div>
                                    <ClockIcon></ClockIcon>
                                    <div>Past deadline</div>
                                    </div>
                                <h1><b>{rs_deadline.length}</b> report{rs_deadline.length !== 1 ? "s" : ""}</h1>
                                <div className='progress-bar'>
                                    {(() => {
                                        let width = 0;
                                        width = rs_deadline.length / rs.length;
                                        if (rs.length === 0) width = 1;
                                        return (<span style={{width: width * 100 + "%", background: '#F04438'}}></span>)
                                    })()}
                                </div>
                                <Badge tone='danger'>{rs_done.length - rs_deadline.length} on time</Badge>
                            </div>
                            <div>
                                <div>
                                    <HandoffIcon></HandoffIcon>
                                    <div>Handoffs</div></div>
                                <h1><b>{handoffs_waiting.length}</b> waiting</h1>
                                <div className='progress-bar'>
                                    {(() => {
                                        let width = 0;
                                        width = handoffs_waiting.length / handoffs.length;
                                        if (handoffs.length === 0) width = 1;
                                        return (<span style={{width: width * 100 + "%", background: '#4361EE'}}></span>)
                                    })()}
                                </div>
                                {handoffs_waiting.length > 0 && (<Badge tone='neutral'>From {handoffs_waiting[0].from_name}{handoffs_waiting.length > 1 ? `, from ...` : ""}</Badge>)}
                            </div>
                            <div>
                                <div>
                                    <RoutinesIcon></RoutinesIcon>
                                    <div>Routines</div></div>
                                <h1><b>{ts_done.length}</b> / {ts.length} done</h1>
                                <div className='progress-bar'>
                                    {(() => {
                                        let width = 0;
                                        width = ts_done.length / ts.length;
                                        if (ts.length === 0) width = 1;
                                        return (<span style={{width: width * 100 + "%", background: '#F79009'}}></span>)
                                    })()}
                                </div>
                                <Badge tone='neutral'>{ts.length - ts_done.length} left today</Badge>
                            </div>
                        </div>)
                    }
                })()}
                {userActiveBrief !== null && userActiveBrief !== null && (<p className={styles.p}>Brief submits automatically when the last report is done · {userActiveBrief.tasks.filter(task => task.user_id === user_id && task.roll_to_next_brief).length} routines today (don’t block the brief)</p>)}
            </div>
            </div>
        )
    }

    const FourBlockKPI = () => {
        if (!user) return;
        return (
            <div>
                {(() => {
                    const date_from = format(subDays(todayLA, 30), 'yyyy-MM-dd');
                    const date_prev = format(subDays(todayLA, 60), 'yyyy-MM-dd');
                    const rs = productionDashboardRowsWeeks.filter(row => (DEV_EMPLOYEE || row.user_id === user_id) && Number(row.ppoh) > 0);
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

                    return (<div className={styles.four_block}>
                        <div>
                            <div>
                                <DoneIcon></DoneIcon>
                                <div>Average PPOH</div></div>
                            <h1><b>{ppoh.toFixed(1)}</b></h1>
                            <div className='progress-bar'>
                                {(() => {
                                    let width = 0;
                                    if (target > 0) width = Math.min(ppoh / target, 1);
                                    return (<span style={{width: width * 100 + "%", background: '#12B76A'}}></span>)
                                })()}
                            </div>
                            <p className={styles.p}>{target > 0 ? `${Math.round(ppoh / target * 100)}% of target ${Math.round(target)}` : 'No target'}{ppoh_prev > 0 && ppoh > 0 ? ` · ${ppoh >= ppoh_prev ? '↑' : '↓'} ${Math.abs(ppoh - ppoh_prev).toFixed(1)} vs prev 30 days` : ""}</p>
                        </div>
                        <div>
                            <div>
                                <ClockIcon></ClockIcon>
                                <div>Days above target</div></div>
                            <h1><b>{ds_above.length}</b></h1>
                            <div className='progress-bar'>
                                {(() => {
                                    let width = 0;
                                    if (ds_current.length > 0) width = ds_above.length / ds_current.length;
                                    return (<span style={{width: width * 100 + "%", background: '#12B76A'}}></span>)
                                })()}
                            </div>
                            <p className={styles.p}>of {ds_current.length} working days · {ds_current.length > 0 ? Math.round(ds_above.length / ds_current.length * 100) : 0}%</p>
                        </div>
                        <div>
                            <div>
                                <HandoffIcon></HandoffIcon>
                                <div>Lowest day</div></div>
                            <h1><b>{ds_lowest ? ds_lowest.ppoh.toFixed(1) : '—'}</b></h1>
                            <div className='progress-bar'>
                                {(() => {
                                    let width = 0;
                                    if (ds_lowest && target > 0) width = Math.min(ds_lowest.ppoh / target, 1);
                                    return (<span style={{width: width * 100 + "%", background: '#F04438'}}></span>)
                                })()}
                            </div>
                            <p className={styles.p}>{ds_lowest ? `${format(parse(ds_lowest.date, 'yyyy-MM-dd', new Date()), 'EEE, MMM d')}${ds_lowest.notes ? ` · ${ds_lowest.notes}` : ""}` : 'No data'}</p>
                        </div>
                        <div>
                            <div>
                                <RoutinesIcon></RoutinesIcon>
                                <div>Hours worked</div></div>
                            <h1><b>{Math.round(hours)}</b> h</h1>
                            <div className='progress-bar'>
                                {(() => {
                                    let width = 0;
                                    if (ds_current.length > 0) width = Math.min(hours / (ds_current.length * 8), 1);
                                    return (<span style={{width: width * 100 + "%", background: '#4361EE'}}></span>)
                                })()}
                            </div>
                            <p className={styles.p}>{ds_current.length > 0 ? `${(hours / ds_current.length).toFixed(1)} h per working day` : 'No data'}</p>
                        </div>
                    </div>)
                })()}
            </div>
        )
    }
    function EmployeeDayByDay({ user, rows }: { user: User; rows: ProductionRow[] }) {
        const [showAll, setShowAll] = useState(false);
        const dateLocale = useLocale().startsWith('es') ? es : enUS;

        const byDate = new Map<string, ProductionRow[]>();
        rows
            .filter((row) => DEV_EMPLOYEE || row.user_id === user.id)
            .forEach((row) => {
                const match = row.date.match(/^(\d{2})-(\d{2})-(\d{4})/);
                const date = match ? `${match[3]}-${match[1]}-${match[2]}` : row.date.slice(0, 10);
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
    function EmployeePPOH({ user, rows, period, height = 200 }: {
        user: User;
        rows: ProductionRow[];
        period: 'day' | 'week';
        height?: number;
    }) {
        const t = useTranslations('Dashboard');
        const dateLocale = useLocale().startsWith('es') ? es : enUS;
        const [today] = useState(() => toZonedTime(new Date(), 'America/Los_Angeles'));
        const round2 = (value: number) => Math.round(value * 100) / 100;
        const userRows = rows.filter((row) => DEV_EMPLOYEE || row.user_id === user.id);

        const getDays = () => [7, 6, 5, 4, 3, 2, 1].map((offset) => {
            const day = subDays(today, offset);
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

        const getWeeks = () => getWeeklyAverages(userRows, today).map((week) => ({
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
                    <Button variant="secondary" size="sm" onClick={() => { window.location.href = `/production-dashboard`; }}>
                        KPI history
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
    function BriefHistory({ user, full = false }: {user: User, full?: boolean}) {
        const [month, setMonth] = useState(() => format(todayLA, 'yyyy-MM'));
        const [statusFilter, setStatusFilter] = useState('all');
        const [monthData, setMonthData] = useState<{month: string, briefs: SavedBrief[], failedDays: string[]} | null>(null);
        const statusNames = {submitted: 'Submitted', progress: 'In progress', incomplete: 'Incomplete', not_started: 'Not started'};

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

            load();
            return () => { active = false; };
        }, [full, month, user.id, todayString]);

        const getBriefStatus = (b: SavedBrief) => {
            const notStarted = !b.freezed && b.is_department_journal && b.duty_count === 0 && b.reports.filter(report => !report.checked).length > 0;
            if (b.freezed) return "submitted";
            if (notStarted) return "not_started";
            if (b.date === todayString) return "progress";
            return "incomplete";
        }

        const months = Array.from({ length: 12 }, (_, i) => subMonths(startOfMonth(todayLA), i));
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
                                    <Button variant="secondary" size="sm" onClick={() => { window.location.href = `/brief-history`; }}>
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
                                const rs = b.reports.filter(report => report.holder_id === user_id);
                                const rs_done = rs.filter(report => report.checked);
                                const rs_transferred = rs.filter(report => report.transfer_at);
                                const fs = b.findings?.filter(finding => finding.user_id === user_id) || [];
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
                                        <div><span>Details ›</span></div>
                                    </div>
                                );
                            })}
                        </div>

                        {full && !!monthData?.failedDays.length && (
                            <p className={styles.p}>Could not load: {monthData.failedDays.join(', ')}</p>
                        )}
                        {full && briefs.length === 0 && !monthData?.failedDays.length && (
                            <p className={styles.p}>No briefs found</p>
                        )}
                    </div>
                )}
            </div>
        );
    }

    function Routines({user}: {user: User}) {
        if (!user) return;
        let ts: Task[] = [];
        if (userActiveBrief !== null) ts = userActiveBrief.tasks.filter(task => task.user_id === user_id);
        return (
            <div className={styles.routines}>
                <h1>
                    <b>Routines</b>
                    <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                            window.location.href = `/daily-brief?department_id=${user.department_id}`
                        }}
                    >+ Add routine</Button>
                </h1>
                <p>Repeat on a schedule · don't block brief submitting</p>
                {ts.length > 0 ? (
                    <div>
                        {
                            ts.map(task => (
                                <div>
                                    {task.checked ? (<RoutineDoneIcon></RoutineDoneIcon>) : (<RoutinePendingIcon></RoutinePendingIcon>)}
                                    <div>
                                        <h3>{task.text}</h3>
                                        <span>Daily · {task.task_type}</span>
                                    </div>
                                </div>
                            ))
                        }
                    </div>
                ) : (
                    <p>No routines</p>
                )}
            </div>
        )
    }
    function Shifts({user}: {user: User}){
        const [todayLA] = useState(() => toZonedTime(new Date(), 'America/Los_Angeles'));

        const days = [0, 1, 2, 3, 4, 5, 6];
        return (
            <div className={styles.schedule}>
                <h1>
                    <b>Usual schedule</b>
                </h1>
                <div>
                    {days.map(day => {
                        const date = subDays(todayLA, day);
                        const brief = userBriefs.find(b => b.date === format(date, 'yyyy-MM-dd'));
                        const dutie = brief?.duties.find(dutie => dutie.user_id === user.id);
                        return (
                            <div>
                                <div>{format(date, 'EEE')}</div>
                                {dutie ? (<div>{dutie.shift}</div>) : (<span>Day off</span>)}
                            </div>)
                    })}
                </div>
            </div>
        )
    }
    function EmployeeNotes({ user, rows }: {user: User, rows: ProductionRow[]}) {
        const [todayLA] = useState(() => toZonedTime(new Date(), 'America/Los_Angeles'));
        const date_from = format(subDays(todayLA, 7), 'yyyy-MM-dd');

        const ns = rows
            .filter(row => (DEV_EMPLOYEE || row.user_id === user.id) && row.notes?.trim() && toIsoDate(row.date) >= date_from)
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
        )
    }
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
                            <Path path_string={['Teams & Roles', user?.department || 'Department', user?.name || "User Data"]}></Path>
                            <div className={styles.info_block}>
                                <UserCircle user_name={user.name} size={40} round></UserCircle>
                                <div>
                                    <div>
                                        <h1>{user.name}</h1>
                                        <Badge tone={user.user_role.toLowerCase() === 'manager' ? 'brand' : 'neutral'}>{capitalize(user.user_role)}</Badge>
                                        {userActiveDuty !== null && (<div>On shift · {userActiveDuty.shift}</div>)}
                                    </div>
                                    <span>{user.department}{user.created_at && user.created_at !== null && (` · joined ${format(user.created_at, 'MMM yyyy')}`)}</span>
                                    <p>{user.email} · {user.phone}</p>
                                </div>
                                <div className='btns'>
                                    <Button
                                        variant="secondary"
                                        size="sm"
                                        onClick={() => {
                                            window.location.href = `/daily-brief?department_id=${user.department_id}`
                                        }}
                                    >
                                        <BriefIcon size={14}></BriefIcon>
                                        <div>Open today's brief</div>
                                    </Button>
                                    <Button
                                        variant="secondary"
                                        size="sm"
                                        onClick={() => {}}
                                    >
                                        Edit profile
                                    </Button>
                                </div>
                            </div>
                            <SegmentedTabs<"overview" | "kpi" | 'brief-history' | 'routines' | 'notes'>
                                value={tab}
                                onChange={(mode) => {
                                    setTab(mode);
                                }}
                                options={[
                                    { value: "overview", label: 'Overview' },
                                    { value: "kpi", label: 'KPI history' },
                                    { value: "brief-history", label: 'Brief history' },
                                    // { value: "routines", label: 'Routines' },
                                    // { value: "notes", label: 'Notes' },
                                ]}
                            />
                            {tab === 'overview' && (
                                <div className={styles.tab_overview}>
                                    <div>
                                        <FourBlock></FourBlock>
                                        <EmployeePPOH user={user} rows={productionDashboardRows} period='day'></EmployeePPOH>
                                        <BriefHistory user={user}></BriefHistory>
                                    </div>
                                    <div>
                                        <Routines user={user}></Routines>
                                        <Shifts user={user}></Shifts>
                                        <EmployeeNotes user={user} rows={productionDashboardRows}></EmployeeNotes>
                                    </div>
                                </div>
                            )}
                            {tab === 'kpi' && (
                                <div className={styles.tab_kpi}>
                                    <h1>
                                        <b>Summary · last 7 weeks</b>
                                        <span>{format(subDays(todayLA, 7 * 7), 'MMM dd')} – {format(todayLA, 'MMM dd')}</span>
                                    </h1>
                                    <FourBlockKPI></FourBlockKPI>
                                    <EmployeePPOH user={user} height={350} rows={productionDashboardRowsWeeks} period="week"></EmployeePPOH>
                                    <EmployeeDayByDay user={user} rows={productionDashboardRowsWeeks} />
                                </div>
                            )}
                            {tab === 'brief-history' && (
                                <div className={styles.tab_brief_history}>
                                    <BriefHistory user={user} full></BriefHistory>
                                </div>
                            )}
                        </div>
                    ) : (
                        <div className={styles.emptyState}>No user with this id ({user_id}) {JSON.stringify(user)}</div>
                    )}
                </div>
            )}
        </div>
    )
}