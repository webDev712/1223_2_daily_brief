"use client";
import { canViewProduction } from "@/lib/productionAccess";
import { interfaceFetch as fetch } from "@/lib/interfaceRequests";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocale, useTranslations } from "next-intl";
import { useUser } from "@/app/src/components/UserProvider";
import Below90DayReview from './Below90DayReview';
type OperationSummary = {
    department: string | null;
    cases: number;
    excused: number;
    unexcused: number;
};
type EmployeeSummary = {
    external_id: number;
    employee_name: string;
    cases: number;
    excused: number;
    unexcused: number;
    operations: OperationSummary[];
};
export type BelowDay = {
    id: string;
    date: string;
    department: string | null;
    ppoh: number | null;
    target_ppoh: number;
    efficiency: number;
    notes: string | null;
    below_excused: boolean | null;
};
export default function Below90Report({ triggerTargets, onSaved }: {
    triggerTargets: (HTMLElement | null)[];
    onSaved: () => void;
}) {
    const t = useTranslations('ProductionDashboard.below90');
    const locale = useLocale();
    const user = useUser();
    const dialog = useRef<HTMLDialogElement>(null);
    const detailsDialog = useRef<HTMLDialogElement>(null);
    const [opened, setOpened] = useState(false);
    const [summary, setSummary] = useState<EmployeeSummary[]>([]);
    const [selected, setSelected] = useState<EmployeeSummary | null>(null);
    const [days, setDays] = useState<BelowDay[]>([]);
    const [reviewDay, setReviewDay] = useState<BelowDay | null>(null);
    const [hiddenOperations, setHiddenOperations] = useState<(string | null)[]>([]);
    const [loading, setLoading] = useState(false);
    const [loadingDays, setLoadingDays] = useState(false);
    const [error, setError] = useState('');
    const [status, setStatus] = useState('');
    const [reload, setReload] = useState(0);
    const detailsOpened = opened && selected !== null;
    const visibleDays = days.filter(day => !hiddenOperations.includes(day.department));
    const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' });
    useEffect(() => {
        if (!opened)
            return;
        const element = dialog.current;
        element?.showModal();
        return () => element?.close();
    }, [opened]);
    useEffect(() => {
        if (!detailsOpened)
            return;
        const element = detailsDialog.current;
        element?.showModal();
        return () => element?.close();
    }, [detailsOpened]);
    useEffect(() => {
        if (!opened)
            return;
        const controller = new AbortController();
        async function load() {
            setLoading(true);
            setError('');
            try {
                const response = await fetch(`/api/ppohMaster/below90?months=6`, { signal: controller.signal });
                if (!response.ok)
                    throw new Error('loadError');
                const result = await response.json();
                if (!controller.signal.aborted) {
                    setSummary(result.rows);
                }
            }
            catch {
                if (!controller.signal.aborted) {
                    setSummary([]);
                    setError('loadError');
                }
            }
            finally {
                if (!controller.signal.aborted)
                    setLoading(false);
            }
        }
        load();
        return () => controller.abort();
    }, [opened, reload]);
    useEffect(() => {
        if (!opened || !selected)
            return;
        const controller = new AbortController();
        const params = new URLSearchParams({ months: "6", employee: String(selected.external_id) });
        async function load() {
            setLoadingDays(true);
            setDays([]);
            setError('');
            try {
                const response = await fetch(`/api/ppohMaster/below90?${params}`, { signal: controller.signal });
                if (!response.ok)
                    throw new Error('loadError');
                const result = await response.json();
                if (!controller.signal.aborted)
                    setDays(result.rows);
            }
            catch {
                if (!controller.signal.aborted)
                    setError('loadError');
            }
            finally {
                if (!controller.signal.aborted)
                    setLoadingDays(false);
            }
        }
        load();
        return () => controller.abort();
    }, [opened, selected]);
    if (!canViewProduction(user))
        return null;
    return <>
        {triggerTargets.map((target, index) => target && createPortal(<button type="button" className={"button-w-bl"} onClick={() => {
                setSelected(null);
                setError('');
                setStatus('');
                setOpened(true);
            }}>{t('button')}</button>, target, String(index)))}
        {opened && createPortal(<dialog ref={dialog} className={"below90-dialog"} aria-labelledby="below90-title" onCancel={() => setOpened(false)} onClick={event => {
                if (event.target === event.currentTarget)
                    setOpened(false);
            }}>
            <div className={"below90-content"}>
                <div className={"below90-heading"}><h2 id="below90-title">{t('title')}</h2>
                    <button type="button" className={"x"} aria-label={t('close')} onClick={() => setOpened(false)}>×</button>
                </div>
                <p>{t("lastMonths", { months: 6 })}</p>
                <p>{t('countingRule')}</p>
                {!selected && error && <p role="alert" className={"below90-error"}>{t(error)} {error === 'loadError' && <button type="button" onClick={() => setReload(value => value + 1)}>{t('retry')}</button>}</p>}
                {loading && !summary.length ? <div className={"below90-loading"} role="status"><span className={"spinner-border"} aria-hidden="true"/><span>{t('loading')}</span></div> : summary.length ? <div className={"below90-table-scroll"}><table>
                    <thead><tr><th>{t('employee')}</th><th>{t('cases')}</th><th>{t('excused')}</th><th>{t('unexcused')}</th></tr></thead>
                    <tbody>{summary.map(row => <tr key={row.external_id}>
                        <td><button type="button" className={"below90-name rr-mask"} aria-expanded={selected?.external_id === row.external_id} onClick={() => { setSelected(selected?.external_id === row.external_id ? null : row); setHiddenOperations([]); setStatus(''); }}>{row.employee_name}</button></td>
                        <td>{row.cases}</td><td>{row.excused}</td><td>{row.unexcused}</td>
                    </tr>)}</tbody>
                </table></div> : !error && <p>{t('empty')}</p>}
            </div>
        </dialog>, (document.getElementById("legacy-content") ?? document.body))}
        {opened && selected && createPortal(<dialog ref={detailsDialog} className={"below90-dialog below90-detail-dialog"} aria-labelledby="below90-details-title" onCancel={() => { setSelected(null); setError(''); setStatus(''); }} onClick={event => {
                if (event.target === event.currentTarget) {
                    setSelected(null);
                    setError('');
                    setStatus('');
                }
            }}>
            <div className={"below90-content"}>
                <div className={"below90-heading"}><h2 id="below90-details-title" className={"rr-mask"}>{t('detailsFor', { name: selected.employee_name })}</h2>
                    <button type="button" className={"x"} aria-label={t('closeDetails')} onClick={() => { setSelected(null); setError(''); setStatus(''); }}>×</button>
                </div>
                <p>{t("lastMonths", { months: 6 })}</p>
                {error && <p role="alert" className={"below90-error"}>{t(error)} {error === 'loadError' && <button type="button" onClick={() => {
                        setReload(value => value + 1);
                        setSelected({ ...selected });
                    }}>{t('retry')}</button>}</p>}
                {status && <p role="status">{t(status)}</p>}
                <section className={"below90-details"}>
                    <div className={"below90-table-scroll below90-operations"}><table>
                        <thead><tr><th>{t('department')}</th><th>{t('cases')}</th><th>{t('excused')}</th><th>{t('unexcused')}</th></tr></thead>
                        <tbody>{summary.find(row => row.external_id === selected.external_id)?.operations.map(operation => <tr key={operation.department}>
                            <td><label className={"below90-operation-choice"}><input type="checkbox" checked={!hiddenOperations.includes(operation.department)} onChange={event => setHiddenOperations(previous => event.target.checked
                    ? previous.filter(department => department !== operation.department) : [...previous, operation.department])}/>{operation.department}</label></td>
                            <td>{operation.cases}</td><td>{operation.excused}</td><td>{operation.unexcused}</td>
                        </tr>)}</tbody>
                    </table></div>
                    {loadingDays ? <div className={"below90-loading"} role="status"><span className={"spinner-border"} aria-hidden="true"/><span>{t('loading')}</span></div> : visibleDays.length ? <div className={"below90-table-scroll below90-days"}><table>
                        <thead><tr><th>{t('date')}</th><th>{t('department')}</th><th>PPOH</th><th>{t('target')}</th><th>{t('efficiency')}</th><th>{t('review')}</th></tr></thead>
                        <tbody>{visibleDays.map(day => <tr key={day.id}>
                            <td>{dateFormat.format(new Date(`${day.date}T00:00:00Z`))}</td><td>{day.department}</td><td>{day.ppoh}</td><td>{day.target_ppoh}</td><td>{day.efficiency}%</td>
                            <td><button type="button" className={"button-w-bl below90-review-trigger"} aria-label={t('openReview', { date: day.date, operation: day.department || '' })} onClick={() => setReviewDay(day)}>{t('review')}</button></td>
                        </tr>)}</tbody>
                    </table></div> : !error && <p>{t(days.length ? 'noOperations' : 'empty')}</p>}
                </section>
            </div>
        </dialog>, (document.getElementById("legacy-content") ?? document.body))}
        {opened && selected && reviewDay && <Below90DayReview key={reviewDay.id} day={reviewDay} employeeName={selected.employee_name} onClose={() => setReviewDay(null)} onSaved={updated => {
                setDays(previous => previous.map(day => day.id === updated.id ? updated : day));
                setReviewDay(null);
                setStatus('saved');
                setReload(value => value + 1);
                onSaved();
            }}/>}
    </>;
}
