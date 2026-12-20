'use client';
import { interfaceFetch as fetch } from "@/lib/interfaceRequests";
import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { TimeOffPeriod, TimeOffReport } from '@/lib/types';
type TimeOffData = {
    scope: string;
    can_manage: boolean;
    today: string;
    employees: {
        id: string;
        name: string;
    }[];
    periods: TimeOffPeriod[];
    reports: TimeOffReport[];
    unavailable: {
        employee_id: string;
        date: string;
    }[];
};
type TimeOffDraft = {
    id?: string;
    employee_id: string;
    start_date: string;
    end_date: string;
    replacements: Record<string, string>;
};
function assignmentKey(report: TimeOffReport) {
    return JSON.stringify([report.date, report.report_id, report.slot_key, report.department_id]);
}
export default function TimeOffCover({ userId, onSaved }: {
    userId: string;
    onSaved: () => void;
}) {
    const t = useTranslations('TimeOff');
    const locale = useLocale();
    const [opened, setOpened] = useState(false);
    const [data, setData] = useState<TimeOffData | null>(null);
    const [draft, setDraft] = useState<TimeOffDraft | null>(null);
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [refresh, setRefresh] = useState(0);
    const [groupBy, setGroupBy] = useState<'day' | 'reports'>('day');
    const [expandedDays, setExpandedDays] = useState<string[]>([]);
    const employeeId = draft?.employee_id ?? userId;
    const startDate = draft?.start_date ?? '';
    const endDate = draft?.end_date ?? '';
    const scope = JSON.stringify([employeeId, startDate, endDate]);
    const ready = data?.scope === scope;
    const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' });
    const weekdayFormat = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' });
    useEffect(() => {
        if (!opened)
            return;
        const controller = new AbortController();
        const params = new URLSearchParams({ employee_id: employeeId });
        if (startDate && endDate) {
            params.set('start_date', startDate);
            params.set('end_date', endDate);
        }
        async function load() {
            setLoading(true);
            setError('');
            try {
                const response = await fetch(`/api/time_off?${params}`, { signal: controller.signal });
                const result = await response.json();
                if (!response.ok)
                    throw new Error(result.error);
                if (!controller.signal.aborted)
                    setData({ ...result, scope: JSON.stringify([employeeId, startDate, endDate]) });
            }
            catch {
                if (!controller.signal.aborted)
                    setError('load_failed');
            }
            finally {
                if (!controller.signal.aborted)
                    setLoading(false);
            }
        }
        load();
        return () => controller.abort();
    }, [opened, employeeId, startDate, endDate, refresh]);
    useEffect(() => {
        if (!opened || saving)
            return;
        const close = (event: KeyboardEvent) => {
            if (event.key === 'Escape')
                setOpened(false);
        };
        window.addEventListener('keydown', close);
        return () => window.removeEventListener('keydown', close);
    }, [opened, saving]);
    async function save(periodToDelete?: TimeOffPeriod) {
        if (!data || !ready || (!draft && !periodToDelete))
            return;
        setSaving(true);
        setError('');
        try {
            const response = await fetch('/api/time_off', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(periodToDelete ? { id: periodToDelete.id, action: 'delete' } : {
                    id: draft!.id,
                    employee_id: draft!.employee_id,
                    start_date: draft!.start_date,
                    end_date: draft!.end_date,
                    reports: data.reports.map(r => ({ report_id: r.report_id, date: r.date,
                        slot_key: r.slot_key, department_id: r.department_id,
                        replacement_user_id: draft!.replacements[assignmentKey(r)] || null }))
                })
            });
            const result = await response.json();
            if (!response.ok) {
                setError(t.has(result.error) ? result.error : 'save_failed');
                return;
            }
            setDraft(null);
            setRefresh(previous => previous + 1);
            onSaved();
        }
        catch {
            setError('save_failed');
        }
        finally {
            setSaving(false);
        }
    }
    const reports = ready ? data?.reports ?? [] : [];
    const dates = [...new Set(reports.map(r => r.date))];
    const unavailable = (id: string, date: string) => data?.unavailable.some(p => p.employee_id === id && p.date === date) ?? false;
    const unavailableSelection = !!draft && reports.some(r => unavailable(draft.replacements[assignmentKey(r)], r.date));
    const missingCount = draft ? reports.filter(r => !r.locked && !draft.replacements[assignmentKey(r)]).length : 0;
    const original = data?.periods.find(p => p.id === draft?.id);
    const started = !!original && original.start_date < (data?.today ?? '');
    const groups = groupBy === 'day'
        ? dates.map(date => ({ key: date, title: `${weekdayFormat.format(new Date(`${date}T00:00:00Z`))}, ${dateFormat.format(new Date(`${date}T00:00:00Z`))}`,
            reports: reports.filter(r => r.date === date) }))
        : [{ key: 'reports', title: '', reports: [...new Map(reports.map(r => [r.report_id, r])).values()] }];
    function renderReplacement(occurrences: TimeOffReport[], mixedLabel = 'different_assignments', ariaLabel?: string) {
        if (!draft || !data)
            return null;
        const editable = occurrences.filter(r => !r.locked);
        const assignments = new Set((editable.length ? editable : occurrences).map(r => draft.replacements[assignmentKey(r)] || ''));
        const value = assignments.size > 1 ? 'mixed' : [...assignments][0] ?? '';
        return <select className={"input rr-private"} disabled={!editable.length} value={value} aria-label={ariaLabel} onChange={event => {
                const replacements = { ...draft.replacements };
                for (const occurrence of editable)
                    replacements[assignmentKey(occurrence)] = event.target.value;
                setDraft({ ...draft, replacements });
            }}>
            {value === 'mixed' && <option value="mixed" disabled>{t(mixedLabel)}</option>}
            {value && value !== 'mixed' && !data.employees.some(u => u.id === value)
                && <option value={value} disabled>{original?.reports.find(r => r.replacement_user_id === value)?.replacement_name}</option>}
            <option value="">{t('no_cover')}</option>
            {data.employees.filter(u => u.id !== draft.employee_id).map(u => <option key={u.id} value={u.id} disabled={editable.some(r => unavailable(u.id, r.date))}>
                {u.name}{editable.some(r => unavailable(u.id, r.date)) ? ` (${t('unavailable')})` : ''}
            </option>)}
        </select>;
    }
    return <>
        <button type="button" className={"button-w-bl time-off-trigger"} onClick={() => { setDraft(null); setExpandedDays([]); setOpened(true); }}>{t('title')}</button>
        {opened && <div className={"confirm time-off-modal"} onClick={() => {
                if (!saving)
                    setOpened(false);
            }}>
            <div role="dialog" aria-modal="true" aria-labelledby="time-off-title" onClick={event => event.stopPropagation()}>
                <div className={"time-off-heading"}>
                    <h1 id="time-off-title">{t(draft ? (draft.id ? 'edit' : 'schedule') : 'title')}</h1>
                    <button type="button" className={"x"} aria-label={t('close')} disabled={saving} onClick={() => setOpened(false)}>×</button>
                </div>
                {error && <p role="alert" className={"time-off-error"}>{t(error)}</p>}
                {draft && data ? <form onSubmit={event => { event.preventDefault(); save(); }}>
                    <fieldset disabled={saving}>
                        <label>{t('employee')}
                            <select className={"input rr-private"} value={draft.employee_id} disabled={!data.can_manage || !!draft.id} onChange={event => { setDraft({ ...draft, employee_id: event.target.value, replacements: {} }); setExpandedDays([]); }}>
                                {original && !data.employees.some(u => u.id === original.employee_id)
                    && <option value={original.employee_id}>{original.employee_name}</option>}
                                {data.employees.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
                            </select>
                        </label>
                        <div className={"time-off-dates"}>
                            <label>{t('from')}<input className={"input"} type="date" required value={draft.start_date} min={data.today} disabled={started} onChange={event => setDraft({ ...draft, start_date: event.target.value })}/></label>
                            <label>{t('through')}<input className={"input"} type="date" required value={draft.end_date} min={draft.start_date > data.today ? draft.start_date : data.today} onChange={event => setDraft({ ...draft, end_date: event.target.value })}/></label>
                        </div>
                    </fieldset>
                    <fieldset disabled={saving || !ready} className={"time-off-plan"}>
                        {reports.length > 0 ? <>
                        <div className={"time-off-grouping"} role="group" aria-label={t('group_by')}>
                            <button type="button" aria-pressed={groupBy === 'day'} onClick={() => setGroupBy('day')}>{t('group_by_day')}</button>
                            <button type="button" aria-pressed={groupBy === 'reports'} onClick={() => setGroupBy('reports')}>{t('group_by_reports')}</button>
                        </div>
                        <label className={"time-off-all-assignment"}>
                            <span>{t('assign_all')}</span>
                            {renderReplacement(reports)}
                        </label>
                        <div className={"time-off-reports"}>
                            {groups.map(group => <section className={"time-off-day"} key={group.key}>
                                {group.title && <div className={"time-off-day-heading time-off-day-assignment"}>
                                    <button type="button" className={"time-off-day-toggle"} aria-expanded={expandedDays.includes(group.key)} aria-controls={`time-off-day-${group.key}`} onClick={() => setExpandedDays(previous => previous.includes(group.key)
                                ? previous.filter(day => day !== group.key) : [...previous, group.key])}>{group.title}</button>
                                    {renderReplacement(group.reports, 'different_assignments', group.title)}
                                </div>}
                                <div className={"time-off-day-reports"} id={`time-off-day-${group.key}`} hidden={groupBy === 'day' && !expandedDays.includes(group.key)}>
                                {group.reports.map(report => {
                            const occurrences = groupBy === 'reports' ? reports.filter(r => r.report_id === report.report_id) : [report];
                            return <label className={"time-off-report"} key={groupBy === 'reports' ? report.report_id : assignmentKey(report)}>
                                    <span>{report.name}<small>{groupBy === 'reports'
                                    ? [...new Set(occurrences.map(r => r.department_name).filter(Boolean))].join(', ')
                                    : [report.department_name, report.day_time, report.shift_name,
                                        report.check_before ? t('check_before', { time: report.check_before }) : ''].filter(Boolean).join(' · ')}</small>
                                        {occurrences.some(r => r.locked) && <small>{t('protected_report')}</small>}
                                    </span>
                                    {renderReplacement(occurrences, 'different_by_day')}
                                </label>;
                        })}
                                </div>
                            </section>)}
                        </div>
                        </> : <p>{t(loading ? 'loading' : 'no_reports')}</p>}
                    </fieldset>
                    {reports.length > 0 && <p className={"time-off-note"}>{t(groupBy === 'reports' ? 'scope_by_reports' : 'scope')}</p>}
                    {missingCount > 0 && <p role="status" className={"time-off-warning"}>{t('missing_cover', { count: missingCount })}</p>}
                    {unavailableSelection && <p role="alert" className={"time-off-error"}>{t('time_off_unavailable')}</p>}
                    <div className={"time-off-actions"}>
                        <button type="button" className={"button-w-bl"} disabled={saving} onClick={() => { setDraft(null); setError(''); }}>{t('cancel')}</button>
                        <button type="submit" className={"button-d-bl"} disabled={saving || !ready || unavailableSelection || !draft.start_date || !draft.end_date}>{t(saving ? 'saving' : 'save')}</button>
                    </div>
                </form> : data ? <>
                    <div className={"time-off-periods"}>
                        {data.periods.length ? data.periods.map(period => <div key={period.id} className={"time-off-period"}>
                            <div>
                                <strong className={"rr-mask"}>{period.employee_name}</strong>
                                <div>{dateFormat.format(new Date(`${period.start_date}T00:00:00Z`))} – {dateFormat.format(new Date(`${period.end_date}T00:00:00Z`))}</div>
                                <div className={"time-off-note rr-mask"}>{[...new Set(period.reports.map(r => r.replacement_name).filter(Boolean))].join(', ') || t('no_cover')}</div>
                            </div>
                            <div className={"time-off-actions"}>
                                <button type="button" className={"button-w-bl"} disabled={saving || !ready} onClick={() => {
                        setError('');
                        setExpandedDays([]);
                        setDraft({ id: period.id, employee_id: period.employee_id, start_date: period.start_date, end_date: period.end_date,
                            replacements: Object.fromEntries(period.reports.map(r => [assignmentKey(r), r.replacement_user_id || ''])) });
                    }}>{t('edit')}</button>
                                <button type="button" className={"button-w-bl"} disabled={saving || !ready} onClick={() => {
                        if (window.confirm(t('cancel_confirm')))
                            save(period);
                    }}>{t('cancel_period')}</button>
                            </div>
                        </div>) : <p>{t('empty')}</p>}
                    </div>
                    <div className={"time-off-actions"}>
                        <button type="button" className={"button-d-bl"} disabled={saving || !ready} onClick={() => {
                    setError('');
                    setExpandedDays([]);
                    setDraft({ employee_id: userId, start_date: data.today, end_date: data.today, replacements: {} });
                }}>{t('schedule')}</button>
                    </div>
                </> : <p>{t('loading')}</p>}
            </div>
        </div>}
    </>;
}
