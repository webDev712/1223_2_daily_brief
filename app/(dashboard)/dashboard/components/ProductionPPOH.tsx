"use client";

import { Bar, BarChart, Cell, LabelList, ReferenceLine, ResponsiveContainer, XAxis, YAxis } from "recharts";
import { ProductionRow } from "@/lib/types";
import { addDays, format, isToday, isYesterday, parse, subDays } from "date-fns";
import { enUS, es } from "date-fns/locale";
import './css/ProductionPPOH.css';
import { Dispatch, SetStateAction, useState } from "react";
import DatePicker, { registerLocale } from "react-datepicker";
import UserCircle from "@/app/src/components/UserCircle";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { Button } from "@/app/src/ui";

registerLocale("es", es);

interface Props {
    data: ProductionRow[];
    date: Date;
    setDate: Dispatch<SetStateAction<Date>>;
}

const ProductionPPOH = ({ data, date, setDate }: Props) => {
    const t = useTranslations('Dashboard');
    const locale = useLocale();
    const isEs = locale.startsWith('es');
    const dateLocale = isEs ? es : enUS;
    const formatter = useFormatter();
    const selectedRows = data.filter(row => row.date === format(date, 'MM-dd-yyyy'));
    const latestDate = data.reduce<Date | null>((latest, row) => {
        const candidate = parse(row.date, 'MM-dd-yyyy', date);
        return !latest || candidate > latest ? candidate : latest;
    }, null);
    const previousSevenDays: { date: string; rows: ProductionRow[]; avgPPOH: number, avgTarget: number }[] = [
        { date: format(subDays(date, 1), 'MM-dd-yyyy'), rows: [], avgPPOH: 0, avgTarget: 0 },
        { date: format(subDays(date, 2), 'MM-dd-yyyy'), rows: [], avgPPOH: 0, avgTarget: 0 },
        { date: format(subDays(date, 3), 'MM-dd-yyyy'), rows: [], avgPPOH: 0, avgTarget: 0 },
        { date: format(subDays(date, 4), 'MM-dd-yyyy'), rows: [], avgPPOH: 0, avgTarget: 0 },
        { date: format(subDays(date, 5), 'MM-dd-yyyy'), rows: [], avgPPOH: 0, avgTarget: 0 },
        { date: format(subDays(date, 6), 'MM-dd-yyyy'), rows: [], avgPPOH: 0, avgTarget: 0 },
        { date: format(subDays(date, 7), 'MM-dd-yyyy'), rows: [], avgPPOH: 0, avgTarget: 0 },
    ];

    const PPOHbyDepartments: Record<string, {avgPPOH: number, avgTarget: number, rows: ProductionRow[]}> = {};
    let usersDayBefore: {rows: ProductionRow[], avgPPOH: number, avgTarget: number}[] = [];
    
    data.forEach((row: ProductionRow) => {
        const day = previousSevenDays.find((d) => d.date === row.date);
        if (day) day.rows.push(row);
    });
    selectedRows.forEach((row: ProductionRow) => {
        if (!Object.keys(PPOHbyDepartments).includes(row.department)) 
            PPOHbyDepartments[row.department] = {avgPPOH: 0, avgTarget: 0, rows: []}
        PPOHbyDepartments[row.department].rows.push(row);

        const user = usersDayBefore.find((row_local) => row_local.rows.length && row_local.rows[0].employee_name === row.employee_name);
        if (!user) usersDayBefore.push({rows: [row], avgPPOH: 0, avgTarget: 0});
        else user.rows.push(row);
    })
    previousSevenDays.forEach((row) => {
        row.avgPPOH = Math.round((row.rows.reduce((acc: number, r: ProductionRow) => acc + (r.ppoh ?? 0), 0) / row.rows.filter((r: ProductionRow) => r.ppoh).length) || 0);
        row.avgTarget = Math.round((row.rows.reduce((acc: number, r: ProductionRow) => acc + (r.ppoh && r.target_ppoh ? r.target_ppoh : 0), 0) / row.rows.filter((r: ProductionRow) => r.ppoh && r.target_ppoh).length) || 0);
    });

    usersDayBefore.forEach((user) => {
        user.avgPPOH = Math.round(((user.rows.reduce((acc: number, row: ProductionRow) => acc + (row.ppoh ?? 0), 0) / user.rows.filter((row: ProductionRow) => row.ppoh).length) || 0) * 100) / 100;
        user.avgTarget = Math.round(((user.rows.reduce((acc: number, row: ProductionRow) => acc + (row.target_ppoh ?? 0), 0) / user.rows.filter((row: ProductionRow) => row.ppoh && row.target_ppoh).length) || 0) * 100) / 100;
    })
    const ratio = (u: { avgPPOH: number; avgTarget: number }) =>
        u.avgTarget ? u.avgPPOH / u.avgTarget : null;

    usersDayBefore = [...usersDayBefore].sort((a, b) => {
        const ra = ratio(a);
        const rb = ratio(b);

        if (ra === null && rb === null) return a.avgPPOH - b.avgPPOH;
        if (ra === null) return 1;
        if (rb === null) return -1;
        return ra - rb;
    });
    Object.keys(PPOHbyDepartments).forEach((department: string) => {
        PPOHbyDepartments[department].avgPPOH = Math.round((PPOHbyDepartments[department].rows.reduce((acc: number, row: ProductionRow) => acc + (row.ppoh ?? 0), 0) 
        / PPOHbyDepartments[department].rows.filter((r: ProductionRow) => r.ppoh).length || 0));
        PPOHbyDepartments[department].avgTarget = Math.round(
            (PPOHbyDepartments[department].rows.reduce((acc: number, row: ProductionRow) => acc + (row.ppoh && row.target_ppoh ? row.target_ppoh : 0), 0) 
            / PPOHbyDepartments[department].rows.filter((r: ProductionRow) => r.ppoh && r.target_ppoh).length || 0) * 100) / 100;
    })
    const avgTargetTotal = Math.round(previousSevenDays.reduce((acc: number, day: { date: string; rows: ProductionRow[]; avgPPOH: number, avgTarget: number }) => acc + day.avgTarget, 0) / previousSevenDays.length * 100) / 100;
    const avgPPOHTotal = Math.round(previousSevenDays.reduce((acc: number, day: { date: string; rows: ProductionRow[]; avgPPOH: number, avgTarget: number }) => acc + day.avgPPOH, 0) / previousSevenDays.length * 100) / 100;

    const chartData = [...previousSevenDays].reverse().map((d, i) => ({
        date: d.date,
        avgPPOH: d.avgPPOH,
        label: format(subDays(date, 7 - i), "EEE", { locale: dateLocale }),
    }));

    const usersLen = usersDayBefore.length;
    const usersBelowLen = usersDayBefore.filter((user) => user.avgPPOH < user.avgTarget).length;
    const usersNoDataLen = usersDayBefore.filter((user) => user.avgPPOH === 0 || user.avgTarget === 0).length;

    const [filter, setFilter] = useState('');
    const pickerDatePattern = isEs ? "EEE, dd MMM" : "EEE, MMM dd";
    const pickerPrefix = isToday(date)
        ? `'${t('production.today').replace(/'/g, "''")}' · `
        : isYesterday(date)
            ? `'${t('production.yesterday').replace(/'/g, "''")}' · `
            : "";

    return (
        <div className="production-ppoh-container">
            <div>
                <div>
                    <b>{t('production.title')}</b>
                    <p>{t('production.subtitle', { date: format(date, isEs ? "EEEE, d 'de' MMMM" : 'EEEE, MMMM d', { locale: dateLocale }) })}</p>
                </div>
                <div className="button-w left" onClick={() => {setDate(prev => addDays(prev, -1))}}></div>
                <DatePicker className="picker input" locale={isEs ? 'es' : undefined} selected={date} onChange={(d: Date | null) => d && setDate(d)} dateFormat={`${pickerPrefix}${pickerDatePattern}`} maxDate={new Date()}></DatePicker>
                <div className={(isToday(date) ? "d " : "") + 'button-w right'} onClick={() => {if(!isToday(date)) setDate(prev => addDays(prev, 1))}}></div>
                <div className="button-w go" onClick={() => { window.location.href = '/production-dashboard' }}>{t('production.view_all_employees')}</div>
            </div>
            <div>
                <div>
                    <div>
                        <div>
                            <p>{t('production.average_ppoh')}</p>
                            <div>
                                <div></div>
                                <div>{t('production.target')}</div>
                            </div>
                        </div>
                        <h1>{avgPPOHTotal}</h1>
                        <div>{t('production.average_target_ppoh', { value: avgTargetTotal })}</div>
                    </div>
                    <div style={{height: 200}}>
                        <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={chartData} margin={{ top: 4, right: 0, bottom: 0, left: 0 }} barCategoryGap="8%">
                                <ReferenceLine y={avgTargetTotal} stroke="#111827" strokeDasharray="4 4" ifOverflow="extendDomain"
                                    label={({ viewBox }) => (
                                        <text x={viewBox.x + viewBox.width - 10} y={viewBox.y - 6} textAnchor="end" fontSize={12} fill="black" fontWeight={600}>{avgTargetTotal}</text>
                                    )}
                                />
                                <YAxis hide />
                                <XAxis
                                    dataKey="date"
                                    interval={0}
                                    axisLine={false}
                                    tickLine={false}
                                    tick={({ x, y, index }) => {
                                        const isLast = index === chartData.length - 1;
                                        return (
                                            <text
                                                x={x}
                                                y={Number(y) + 16}
                                                textAnchor="middle"
                                                fontSize={13}
                                                fontWeight={isLast ? 500 : 400}
                                                fill={isLast ? "#111827" : "#9ca3af"}
                                            >
                                                {chartData[index].label}
                                            </text>
                                        );
                                    }}
                                />
                                <Bar dataKey="avgPPOH" radius={[6, 6, 0, 0]} isAnimationActive={false}>
                                    <LabelList
                                        dataKey="avgPPOH"
                                        position="insideTop"
                                        fontSize={12}
                                        fill="white"
                                        formatter={(v) => v || ""} />
                                    {chartData.map((d, i) => (
                                        <Cell key={d.date} fill={i === chartData.length - 1 ? '#3d53e4' : '#c9cde8'} />
                                    ))}
                                </Bar>
                            </BarChart>
                        </ResponsiveContainer>
                    </div>
                </div>
                <div className="by-departments">
                    <div>
                        <b>{t('production.output_vs_target')}</b>
                        <div>{t('production.actual_target')}</div>
                        <div>%</div>
                    </div>
                    {selectedRows.length === 0 && (
                        <div className="production-empty">
                            <p>{t('production_no_data', { date: formatter.dateTime(date, { year: 'numeric', month: 'short', day: 'numeric' }) })}</p>
                            {latestDate && (
                                <Button variant="secondary" size="sm" onClick={() => setDate(latestDate)}>
                                    {t('production_show_available', { date: formatter.dateTime(latestDate, { year: 'numeric', month: 'short', day: 'numeric' }) })}
                                </Button>
                            )}
                        </div>
                    )}
                    {Object.keys(PPOHbyDepartments).map((department: string) => {
                        const value = PPOHbyDepartments[department];
                        let width = 0;
                        if (value.avgPPOH && value.avgTarget) 
                            width = Math.round(value.avgPPOH / value.avgTarget * 10000) / 100;
                        if (value.avgPPOH > value.avgTarget)
                            width = 100;
                        return (
                            <div className="flex by-department" key={`dep-${department}`}>
                                <div>{department}</div>
                                <div className="progress-bar"><span style={{width: `${width}%`, backgroundColor: width < 100 ? "#F79009" : ""}}></span></div>
                                <div>{value.avgPPOH} / {value.avgTarget}</div>
                                <div className={width < 100 ? "orange" : ""}>{width}%</div>
                            </div>
                        )
                    })}
                </div>
            </div>
            <div>
                <div className="ppoh-employees-header">
                    <div>
                        <b>{t('production.employee_performance')}</b>
                        <p>{t('production.employee_performance_subtitle')}</p>
                    </div>
                    <div className="buttons">
                        <div className={filter === "" ? "selected" : ""} onClick={() => {setFilter('')}}>{t('production.filter_all', { count: usersLen })}</div>
                        <div className={filter === "below" ? "selected" : ""} onClick={() => {setFilter('below')}}>{t('production.filter_below', { count: usersBelowLen })}</div>
                        <div className={filter === "no-data" ? "selected" : ""} onClick={() => {setFilter('no-data')}}>{t('production.filter_no_data', { count: usersNoDataLen })}</div>
                    </div>
                </div>
                <div className="ppoh-employees">
                    <div>
                        <div className="flex ppoh-employee">
                            <div>{t('col_employee')}</div>
                            <div>{t('production.col_actual')}</div>
                            <div>{t('production.col_target')}</div>
                            <div>{t('production.col_pct_target')}</div>
                        </div>
                    </div>
                    {selectedRows.length === 0 && (
                        <div className="production-empty">
                            <p>{t('production_no_data', { date: formatter.dateTime(date, { year: 'numeric', month: 'short', day: 'numeric' }) })}</p>
                        </div>
                    )}
                    {usersDayBefore.filter((user) => {
                        return !filter ||
                                (filter === 'no-data' && (user.avgPPOH === 0 || user.avgTarget === 0)) ||
                                (filter === 'below' && user.avgPPOH < user.avgTarget) 
                        }).map((user) => {
                        let width = 0;
                        if (user.avgPPOH && user.avgTarget) 
                            width = Math.round(user.avgPPOH / user.avgTarget * 100);

                        if (user.rows.length)
                            return (
                                <div className="flex ppoh-employee" key={user.rows[0].external_id}>
                                    <UserCircle user_name={user.rows[0]?.employee_name} size={25} round={true}></UserCircle>
                                    <div>
                                        <div>{user.rows[0]?.employee_name}</div>
                                        <div>{user.rows[0]?.department}</div>
                                    </div>
                                    <div>{user.avgPPOH > 0 ? user.avgPPOH : "-"}</div>
                                    <div>{user.avgTarget > 0 ? user.avgTarget : "-"}</div>
                                    <div className="progress-bar"><span style={{width: `${width}%`, backgroundColor: width < 100 ? "#F04438" : "#12B76A"}}></span></div>
                                    <div className={width > 0 ? (width < 100 ? 'red b' : 'green b') : ""}>{width === 0 ? t('activity.status_no_data') : `${width}%`}</div>
                                </div>)
                        })}
                </div>
            </div>
        </div>
    );
};

export default ProductionPPOH;