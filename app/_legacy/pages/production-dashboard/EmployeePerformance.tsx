"use client";
import { interfaceFetch as fetch } from "@/lib/interfaceRequests";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocale, useTranslations } from "next-intl";
import { parse } from "date-fns";
import type { EmployeePerformance as Performance } from "@/lib/smrtSync.mjs";
import type { ProductionRow } from "@/lib/types";
import UserCircle from "@/app/_legacy/components/UserCircle";
interface PerformanceData {
    employee_name: string;
    department: string;
    target_ppoh: number;
    manual_target_ppoh: number | null;
    smrt_target_ppoh: number;
    can_edit_target: boolean;
    notes: string;
    performance: Performance;
    history: {
        date: string;
        ppoh: number;
    }[];
}
export default function EmployeePerformance({ row, onClose, onSaved }: {
    row: ProductionRow;
    onClose: () => void;
    onSaved: () => void;
}) {
    const t = useTranslations('ProductionDashboard.performance');
    const locale = useLocale();
    const dialog = useRef<HTMLDialogElement>(null);
    const plot = useRef<HTMLDivElement>(null);
    const [data, setData] = useState<PerformanceData | null>(null);
    const [error, setError] = useState('');
    const [retry, setRetry] = useState(0);
    const [cumulative, setCumulative] = useState(false);
    const [hover, setHover] = useState<number | null>(null);
    const [width, setWidth] = useState(640);
    const [manualTarget, setManualTarget] = useState('');
    const [recalculateHistory, setRecalculateHistory] = useState(false);
    const [savingTarget, setSavingTarget] = useState(false);
    const [targetStatus, setTargetStatus] = useState('');
    useEffect(() => {
        const element = dialog.current;
        element?.showModal();
        return () => element?.close();
    }, []);
    useEffect(() => {
        const controller = new AbortController();
        const timeout = setTimeout(() => { controller.abort(); setError('loadError'); }, 65000);
        fetch(`/api/ppohMaster/employee?id=${encodeURIComponent(row.id)}`, { signal: controller.signal })
            .then(async (response) => {
            if (!response.ok)
                throw new Error(response.status === 503 ? 'integrationError' : response.status === 422 ? 'unsupported' : 'loadError');
            return response.json();
        })
            .then(result => {
            if (!controller.signal.aborted) {
                setData(result);
                setManualTarget(result.manual_target_ppoh ? String(result.manual_target_ppoh) : '');
            }
        })
            .catch(e => {
            if (!controller.signal.aborted)
                setError(e.message);
        })
            .finally(() => clearTimeout(timeout));
        return () => { clearTimeout(timeout); controller.abort(); };
    }, [row.id, retry]);
    useEffect(() => {
        if (!plot.current)
            return;
        const observer = new ResizeObserver(entries => setWidth(entries[0].contentRect.width));
        observer.observe(plot.current);
        return () => observer.disconnect();
    }, [data]);
    const number = (value: number, digits = 2) => new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value);
    const performance = data?.performance;
    const target = data?.manual_target_ppoh || data?.smrt_target_ppoh || data?.target_ppoh || 0;
    const timeline = performance?.timeline || [];
    const time = (timestamp: number) => new Intl.DateTimeFormat(locale, { timeZone: performance?.timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(timestamp);
    const interval = cumulative ? 900000 : 3600000;
    const first = Math.floor(timeline[0]?.timestamp / interval) * interval;
    const last = Math.floor(timeline[timeline.length - 1]?.timestamp / interval) * interval;
    const points: {
        timestamp: number;
        pieces: number;
        target: number;
    }[] = [];
    let total = 0;
    let targetTotal = 0;
    if (timeline.length) {
        const values = new Map<number, {
            pieces: number;
            intervals: number;
        }>();
        for (const point of timeline) {
            const timestamp = Math.floor(point.timestamp / interval) * interval;
            const value = values.get(timestamp);
            values.set(timestamp, { pieces: (value?.pieces || 0) + point.pieces, intervals: (value?.intervals || 0) + 1 });
        }
        for (let timestamp = first - interval; timestamp <= last + interval; timestamp += interval) {
            const value = values.get(timestamp);
            const pieces = value?.pieces || 0;
            total += pieces;
            targetTotal += target * (value?.intervals || 0) / 4;
            points.push({ timestamp, pieces: cumulative ? total : value ? pieces / (value.intervals / 4) : 0, target: cumulative ? targetTotal : target });
        }
    }
    const peak = (cumulative ? timeline : points).reduce<{
        timestamp: number;
        pieces: number;
    } | null>((best, point) => !best || point.pieces > best.pieces ? point : best, null);
    const max = Math.max(4, Math.ceil(Math.max(...points.map(point => Math.max(point.pieces, point.target)), 0) / 4) * 4);
    const x = (i: number) => 40 + i / Math.max(1, points.length - 1) * (width - 60);
    const y = (value: number) => 196 - value / max * 172;
    const path = points.map((point, i) => `${i ? 'L' : 'M'}${x(i)},${y(point.pieces)}`).join(' ');
    const targetPath = points.map((point, i) => `${i ? 'L' : 'M'}${x(i)},${y(point.target)}`).join(' ');
    const ticks = Math.min(5, points.length);
    const selected = hover === null ? null : points[hover];
    const history = data?.history.map(day => ({ ...day, ppoh: day.date === performance?.date ? performance.ppoh : day.ppoh })) || [];
    const previous = history.filter(day => day.date !== performance?.date).at(-1);
    const change = performance && previous && previous.ppoh > 0 ? (performance.ppoh / previous.ppoh - 1) * 100 : null;
    const efficiency = performance && target > 0 ? performance.ppoh / target * 100 : null;
    const historyMax = Math.max(1, ...history.map(day => day.ppoh));
    const displayDate = performance ? parse(performance.date, 'yyyy-MM-dd', new Date()) : parse(String(row.date).slice(0, 10), String(row.date).includes('-') && String(row.date).slice(0, 4).match(/^\d{4}$/) ? 'yyyy-MM-dd' : 'MM-dd-yyyy', new Date());
    return createPortal(<dialog ref={dialog} className={"employee-performance"} aria-labelledby="employee-performance-title" onCancel={onClose} onClick={event => {
            if (event.target === event.currentTarget)
                onClose();
        }}>
            <div className={"ep-content"}>
                <header className={"ep-header"}>
                    <div className={"ep-identity"}>
                        <UserCircle user_name={row.employee_name} size={48} round/>
                        <div>
                            <p className={"ep-eyebrow"}>{t('title')} <span>SMRT</span></p>
                            <h2 id="employee-performance-title" className={"rr-mask"}>{data?.employee_name || row.employee_name}</h2>
                            <p className={"ep-subtitle"}>{data?.department || row.department} <span>·</span> {new Intl.DateTimeFormat(locale, { dateStyle: 'long' }).format(displayDate)}</p>
                        </div>
                    </div>
                    <button type="button" className={"ep-close"} aria-label={t('close')} onClick={onClose}>×</button>
                </header>

                {error ? <div className={"ep-state"} role="alert"><p>{t(['integrationError', 'unsupported'].includes(error) ? error : 'loadError')}</p><button type="button" className={"button-w-bl"} onClick={() => { setError(''); setData(null); setRetry(value => value + 1); }}>{t('retry')}</button></div>
            : !data || !performance ? <div className={"ep-state"} role="status"><span className={"ep-loading"}/>{t('loading')}</div>
                : <>
                        <div className={"ep-stats"}>
                            <section className={"ep-stat"}><p>{t('pieces')}</p><strong>{number(performance.pieces, 0)}</strong><span>{data?.department}</span></section>
                            <section className={"ep-stat"}><p>{t('hours')}</p><strong>{number(performance.hours)}<small> {t('hoursUnit')}</small></strong><span>{t('activeIntervals')}</span></section>
                            <section className={"ep-stat ep-stat-primary"}><p>{t('ppoh')}</p><strong>{number(performance.ppoh)}</strong>
                                <span className={change === null ? '' : change >= 0 ? 'ep-positive' : 'ep-negative'}>{change === null ? t('piecesPerHour') : `${change >= 0 ? '+' : ''}${number(change, 1)}% ${t('previousDay')}`}</span>
                            </section>
                            <section className={"ep-stat ep-target-stat"}>
                                <p>{t('targetLabel')}</p><strong>{target > 0 ? number(target) : '—'}</strong>
                                <span>{t('smrtTarget')}: {data.smrt_target_ppoh > 0 ? number(data.smrt_target_ppoh) : t('targetNotSet')}</span>
                                {data.can_edit_target && <details className={"ep-target-editor"} onKeyDown={event => {
                            if (event.key === 'Escape') {
                                event.preventDefault();
                                event.stopPropagation();
                                event.currentTarget.open = false;
                            }
                        }}>
                                    <summary aria-label={t('editTarget')} title={t('editTarget')}/>
                                    <section className={"ep-target-settings"}>
                                        <div><h3>{t('targetSettings')}</h3><button type="button" className={"ep-close"} aria-label={t('closeTargetSettings')} onClick={event => { (event.currentTarget.closest("details") as HTMLDetailsElement).open = false; }}>×</button></div>
                                        <p>{t('smrtTarget')}: <strong>{data.smrt_target_ppoh > 0 ? number(data.smrt_target_ppoh) : t('targetNotSet')}</strong></p>
                                        <form onSubmit={async (event) => {
                            event.preventDefault();
                            const editor = event.currentTarget.closest("details") as HTMLDetailsElement;
                            if (savingTarget)
                                return;
                            setSavingTarget(true);
                            setTargetStatus('');
                            try {
                                const response = await fetch('/api/ppohMaster/employee', {
                                    method: 'PATCH',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({ id: row.id, target_ppoh: Number(manualTarget), recalculate_history: recalculateHistory }),
                                });
                                if (!response.ok)
                                    throw new Error('targetSaveError');
                                const result = await response.json();
                                setData(previous => previous ? { ...previous, ...result } : previous);
                                setManualTarget(result.manual_target_ppoh ? String(result.manual_target_ppoh) : '');
                                setRecalculateHistory(false);
                                setTargetStatus('targetSaved');
                                editor.open = false;
                                onSaved();
                            }
                            catch {
                                setTargetStatus('targetSaveError');
                            }
                            finally {
                                setSavingTarget(false);
                            }
                        }}>
                                            <label className={"ep-target-field"} htmlFor="employee-target-ppoh">{t('manualTarget')}
                                                <input id="employee-target-ppoh" className={"input"} type="number" min="0" step="any" value={manualTarget} placeholder={data.smrt_target_ppoh > 0 ? String(data.smrt_target_ppoh) : '0'} disabled={savingTarget} onChange={event => { setManualTarget(event.target.value); setTargetStatus(''); }}/>
                                            </label>
                                            <button type="submit" className={"button-d-bl"} disabled={savingTarget}>{t(savingTarget ? 'targetSaving' : 'saveTarget')}</button>
                                            <p className={"ep-target-hint"}>{t('manualTargetHint')}</p>
                                            <label className={"ep-recalculate"}><input type="checkbox" checked={recalculateHistory} disabled={savingTarget} onChange={event => setRecalculateHistory(event.target.checked)}/>{t('recalculateHistory')}</label>
                                            {targetStatus && <p role={targetStatus === 'targetSaveError' ? 'alert' : 'status'}>{t(targetStatus)}</p>}
                                        </form>
                                    </section>
                                </details>}
                            </section>
                        </div>

                        {efficiency !== null && <div className={"ep-target"}>
                            <div><span>{t('target', { target: number(target) })}</span><strong className={efficiency >= 100 ? 'ep-positive' : ''}>{number(efficiency, 1)}%</strong></div>
                            <div className={"ep-target-track"} role="progressbar" aria-label={t('targetProgress')} aria-valuenow={Math.min(100, efficiency)} aria-valuemin={0} aria-valuemax={100} aria-valuetext={`${number(efficiency, 1)}%`}><span style={{ width: `${Math.min(100, efficiency)}%` }}/></div>
                        </div>}

                        <section className={"ep-activity"}>
                            <div className={"ep-section-heading"}>
                                <div><h3>{t('activity')}</h3><p>{performance.timeZone} · {t(cumulative ? 'interval' : 'hourly')}</p></div>
                                <div className={"ep-switch"} aria-label={t('chartMode')}><button type="button" aria-pressed={!cumulative} onClick={() => { setCumulative(false); setHover(null); }}>{t('intervals')}</button><button type="button" aria-pressed={cumulative} onClick={() => { setCumulative(true); setHover(null); }}>{t('cumulative')}</button></div>
                            </div>
                            {!points.length ? <div className={"ep-state"}>{t('empty')}</div> : <>
                                <div className={"ep-chart-readout"}>
                                    {selected ? <span>{time(selected.timestamp)} · <strong>{number(selected.pieces, cumulative ? 0 : 2)} {cumulative ? t('piecesUnit') : 'PPOH'}</strong></span>
                            : peak && <span>{t(cumulative ? 'peak' : 'peakHour')} <strong>{number(peak.pieces, cumulative ? 0 : 2)}</strong> {cumulative ? t('piecesUnit') : 'PPOH'} · {time(peak.timestamp)}</span>}
                                    <span>{cumulative ? t('cumulative') : t('intervals')}{target > 0 && <span className={"ep-chart-target"}>{t('target', { target: number(target) })}</span>}</span>
                                </div>
                                <div ref={plot} className={"ep-plot"}>
                                    <svg viewBox={`0 0 ${width} 232`} role="img" tabIndex={0} aria-label={t('chartDescription', { pieces: number(performance.pieces, 0), ppoh: number(performance.ppoh) })} onPointerMove={event => { const bounds = event.currentTarget.getBoundingClientRect(); setHover(Math.max(0, Math.min(points.length - 1, Math.round(((event.clientX - bounds.left) / bounds.width * width - 40) / (width - 60) * (points.length - 1))))); }} onPointerLeave={() => setHover(null)} onFocus={() => setHover(1)} onBlur={() => setHover(null)} onKeyDown={event => {
                            if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
                                event.preventDefault();
                                setHover(value => Math.max(0, Math.min(points.length - 1, (value || 0) + (event.key === 'ArrowRight' ? 1 : -1))));
                            }
                        }}>
                                        <defs><linearGradient id="ep-area-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#2563eb" stopOpacity=".25"/><stop offset="100%" stopColor="#2563eb" stopOpacity=".015"/></linearGradient></defs>
                                        {[0, 1, 2, 3, 4].map(tick => <g key={tick}><line x1="40" x2={width - 20} y1={y(max * tick / 4)} y2={y(max * tick / 4)} className={"ep-grid-line"}/><text x="30" y={y(max * tick / 4) + 4} textAnchor="end" className={"ep-axis"}>{number(max * tick / 4, 1)}</text></g>)}
                                        <path d={`${path} L${x(points.length - 1)},196 L40,196 Z`} fill="url(#ep-area-fill)"/>
                                        <path d={path} fill="none" stroke="#2563eb" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round"/>
                                        {target > 0 && <path d={targetPath} fill="none" stroke="#b7791f" strokeWidth="1.5" strokeDasharray="5 5"><title>{t('target', { target: number(target) })}</title></path>}
                                        {Array.from({ length: ticks }, (_, tick) => { const i = Math.round((points.length - 1) * tick / (ticks - 1)); return <text key={tick} x={x(i)} y="220" textAnchor={tick === 0 ? 'start' : tick === ticks - 1 ? 'end' : 'middle'} className={"ep-axis"}>{time(points[i].timestamp)}</text>; })}
                                        {selected && hover !== null && <g><line x1={x(hover)} x2={x(hover)} y1="20" y2="196" className={"ep-cursor-line"}/><circle cx={x(hover)} cy={y(selected.pieces)} r="5" fill="#2563eb" stroke="white" strokeWidth="2"/></g>}
                                    </svg>
                                </div>
                            </>}
                        </section>

                        <section className={"ep-history"}>
                            <div className={"ep-section-heading"}><div><h3>{t('trend')}</h3><p>{t('trendSource')}</p></div><span className={"ep-unit"}>PPOH</span></div>
                            {history.length < 2 ? <p className={"ep-history-empty"}>{t('noHistory')}</p> : <div className={"ep-history-chart"} role="img" aria-label={t('trend')}>
                                {history.map(day => <div className={"ep-history-day"} key={day.date}>
                                    <span>{number(day.ppoh, 1)}</span>
                                    <div className={"ep-history-bar-space"}><div className={day.date === performance.date ? 'ep-history-bar ep-current' : 'ep-history-bar'} style={{ height: `${day.ppoh / historyMax * 100}%` }}/></div>
                                    <time dateTime={day.date}>{new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(parse(day.date, 'yyyy-MM-dd', new Date()))}</time>
                                </div>)}
                            </div>}
                        </section>
                        {data?.notes && <section className={"ep-notes"}><h3>{t('notes')}</h3><p>{data.notes}</p></section>}
                        <footer className={"ep-footer"}><span>{t('source')}</span><span>{t('hoursNote')}</span></footer>
                    </>}
            </div>
        </dialog>, (document.getElementById("legacy-content") ?? document.body));
}
