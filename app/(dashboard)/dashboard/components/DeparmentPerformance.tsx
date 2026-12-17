import { useEffect, useState } from 'react';
import Loader from '@/app/src/components/Loader';
import { useTranslations } from 'next-intl';
import './css/DepartmentPerformance.css';
import { differenceInCalendarDays, format, isToday, parse, subDays } from 'date-fns';
import { Report, SavedBrief } from '@/lib/types';

interface BriefExtended extends SavedBrief{
    doneReportsPercent: number;
}

interface BriefsExtended{
    doneReportsPercent: number;
    briefs: BriefExtended[];
    prevDoneReportsPercent?: number | null;
    missedReports?: Record<string, number>;
}

const dayColor = (value: number) => {
    let isColorTotal = "";
    if (value && value > 0) {
        if (value > 90) isColorTotal = "green green-background";
        if (value < 90) isColorTotal = "orange orange-background";
        if (value < 70) isColorTotal = "red red-background";
    }
    return isColorTotal;
}

const Delta = ({ cur, prev }: { cur: number; prev?: number | null }) => {
    if (prev == null) return <div>—</div>;
    const diff = cur - prev;
    return (
        <div className={diff > 0 ? "green" : diff < 0 ? "red" : ""}>
            {diff > 0 ? "+" : ""}{diff}%
        </div>
    );
};
const DepartmentPerformance = ({refreshKey = 0}: {refreshKey?: number}) => {
    const t = useTranslations('Dashboard');
    const [loading, setLoading] = useState(true);
    const [briefs, setBriefs] = useState<SavedBrief[]>();
    const days = Array.from({ length: 7 }, (_, i) => subDays(new Date(), 6 - i));
    const [briefsByDep, setBriefsByDep] = useState<Record<string, BriefsExtended>>();
    useEffect(() => {
        let active = true;
        const load = async () => {
            const today = new Date();
            const twoWeeksAgo = subDays(today, 13);
            const res = await fetch(`/api/brief_history?date_from=${format(twoWeeksAgo, "yyyy-MM-dd")}&date_to=${format(today, "yyyy-MM-dd")}&sync=false`);
            if (!res.ok) {
                console.error('Error while fetching briefs for last two weeks');
                return;
            }
            const briefsData = await res.json();
            if (!active) return;
            setBriefs(briefsData);
            console.log('briefsData')
            console.log(briefsData)
            const briefsByDepLocal: typeof briefsByDep = {};
            await briefsData.map((b: SavedBrief) => {
                if (differenceInCalendarDays(today, parse(b.date, 'yyyy-MM-dd', new Date())) <= 6) {
                    if (!briefsByDepLocal[b.department_name]){
                        briefsByDepLocal[b.department_name] = {doneReportsPercent: 0, briefs: []}
                    }
                    if (b.duties.length > 0) briefsByDepLocal[b.department_name].briefs.push({...b, doneReportsPercent: Math.round((b.reports.length > 0 ? b.reports.filter((rep: Report) => rep.checked).length / b.reports.length : 0) * 100)});
                }
            })
            
            Object.keys(briefsByDepLocal).forEach((dep: string) => {
                const bs = briefsByDepLocal[dep];
                if (bs && bs.briefs.length > 0) {
                    briefsByDepLocal[dep].doneReportsPercent = Math.round(bs.briefs.reduce((acc: number, b: SavedBrief) => acc + (b.reports.length ? b.reports.filter((rep: Report) => rep.checked).length / b.reports.length : 0) , 0) / bs.briefs.length * 100);
                }
            })
            const pct = (b: SavedBrief) =>
                b.reports.length ? b.reports.filter((r: Report) => r.checked).length / b.reports.length : 0;

            Object.keys(briefsByDepLocal).forEach((dep: string) => {
                const prev = briefsData.filter((b: SavedBrief) => {
                    const diff = differenceInCalendarDays(today, parse(b.date, 'yyyy-MM-dd', new Date()));
                    return b.department_name === dep && diff >= 7 && diff <= 13 && b.duties.length > 0;
                });
                briefsByDepLocal[dep].prevDoneReportsPercent = prev.length
                    ? Math.round((prev.reduce((acc: number, b: SavedBrief) => acc + pct(b), 0) / prev.length) * 100)
                    : null;
            });
            const todayKey = format(today, 'yyyy-MM-dd');

            Object.keys(briefsByDepLocal).forEach((dep: string) => {
                const counts: Record<string, number> = {};

                briefsByDepLocal[dep].briefs.forEach((b) => {
                    if (b.date === todayKey) return; // сегодняшний бриф ещё не закончен
                    b.reports.forEach((r: Report) => {
                        if (!r.checked && !r.cancelled_at && !r.archived) {
                            counts[r.name] = (counts[r.name] ?? 0) + 1;
                        }
                    });
                });

                briefsByDepLocal[dep].missedReports = Object.fromEntries(
                    Object.entries(counts).filter(([, n]) => n > 2)
                );
            });
            if (!active) return;
            setBriefsByDep(briefsByDepLocal);

            console.log('briefsByDepLocal')
            console.log(briefsByDepLocal)
        }
        setLoading(true);
        load().catch(error => console.error(error)).finally(() => { if (active) setLoading(false); });
        return () => { active = false; };
    }, [refreshKey])
    return (
        <div>
            {briefs && briefsByDep ? (
                <div className="department-performance input">
                    <div className='department-performance-header'>
                        <b>Department Performance</b>
                        <p>Board completion · last 7 closed days</p>
                    </div>
                    <table>
                        <thead>
                            <tr>
                                <th>DEPARTMENT</th>
                                {days.map((d) => (
                                    <th key={format(d, 'yyyy-MM-dd')}>
                                        <div>{isToday(d) ? `Today` : format(d, 'EEE')}</div>
                                        <div>{isToday(d) ? `${format(d, 'dd')}` : format(d, 'dd')}</div>

                                        </th>
                                ))}
                                <th>7-DAY AVG</th>
                                <th>VS PREV 7D</th>
                            </tr>
                        </thead>
                        <tbody>
                            {Object.keys(briefsByDep).map((dep) => {
                                return (
                                <tr key={dep}>
                                    <td style={{ width: 200 }}>{dep}</td>
                                    {days.map((d) => {
                                        const key = format(d, 'yyyy-MM-dd');
                                        const dayBriefs = briefsByDep[dep].briefs.filter((b) => b.date === key);
                                        return (
                                        <td key={key}>
                                            {dayBriefs.length ? (
                                                dayBriefs.map((b) => (
                                                    <div key={b.id} className={isToday(d) ? 'blue' : dayColor(b.doneReportsPercent)}>
                                                        {b.doneReportsPercent}%
                                                    </div>
                                                ))
                                            ) : (
                                                <div className={isToday(d) ? 'blue' : ""}>—</div>
                                            )}
                                        </td>
                                        );
                                    })}
                                    <td><div className={dayColor(briefsByDep[dep].doneReportsPercent)}>{briefsByDep[dep].doneReportsPercent + "%" || "—"}</div></td>
                                    <td><Delta cur={briefsByDep[dep].doneReportsPercent} prev={briefsByDep[dep].prevDoneReportsPercent} /></td>
                                </tr>
                            )})}
                        </tbody>
                    </table>
                    <div className="missed-reports">
                        <div className='missed-reports-header'>
                            <b>Frequently missed board items</b>
                            <p>Last 14 days</p>
                        </div>
                        {Object.keys(briefsByDep).map((dep) => {
                            const missed = Object.entries(briefsByDep[dep].missedReports ?? {}).sort((a, b) => b[1] - a[1]);
                            if (!missed.length) return null;
                            return missed.map(([name, n]) => (
                                <div key={name} className={'missed-report'}>
                                    <div>
                                        <b>{dep}</b>
                                        <div>{name}</div>
                                    </div>
                                    <div className={n > 3 ? 'red red-background' : 'orange orange-background'}>Missed {n} times</div>
                                </div>
                            ));
                        })}
                    </div>
                    <div className='department-performance-footer'>
                        <div>
                            <div>
                                <div className="dp-legend">
                                <span><i className="dp-green" />≥ 90%</span>
                                <span><i className="dp-yellow" />70–89%</span>
                                <span><i className="dp-red" />&lt; 70%</span>
                                <span><i className="dp-gray" />Day off</span>
                            </div></div>
                            <p style={{textAlign: 'right'}}>Hover a day for details · dots mark call-outs, unassigned or manager-covered work</p>
                        </div>
                        <p>Average uses working days with a closed shift · today and days off are excluded · one target for all departments (pending approval)</p>
                    </div>
                </div>
            ) : loading ? <Loader block className="dashboard-history-skeleton" /> : <p role="alert">{t('load_failed')}</p>}
        </div>
    )
}

export default DepartmentPerformance;