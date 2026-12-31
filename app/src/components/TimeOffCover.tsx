'use client';
/** OLD VERSION */
import { interfaceFetch as fetch } from "@/lib/interfaceRequests";

import { useEffect, useMemo, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { TimeOffPeriod, TimeOffReport } from '@/lib/types';
import { useTextTranslations } from '@/app/src/hooks/useTextTranslations';

import { Button, Field, Input, Modal, Select } from '@/app/src/ui';
import styles from '@/app/(dashboard)/daily-brief/dailyBriefModals.module.css';

type TimeOffData = {
    scope: string;
    can_manage: boolean;
    today: string;
    employees: { id: string; name: string }[];
    periods: TimeOffPeriod[];
    reports: TimeOffReport[];
    unavailable: { employee_id: string; date: string }[];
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

export default function TimeOffCover({ userId, onSaved, initialPeriod, onClose }: {
    userId: string;
    onSaved: () => void;
    initialPeriod?: TimeOffPeriod;
    onClose?: () => void;
}) {
    const t = useTranslations('TimeOff');
    const locale = useLocale();
    const [opened, setOpened] = useState(Boolean(initialPeriod));
    const [data, setData] = useState<TimeOffData | null>(null);
    const [draft, setDraft] = useState<TimeOffDraft | null>(initialPeriod ? {
        id: initialPeriod.id,
        employee_id: initialPeriod.employee_id,
        start_date: initialPeriod.start_date,
        end_date: initialPeriod.end_date,
        replacements: Object.fromEntries(initialPeriod.reports.map(report => [assignmentKey(report), report.replacement_user_id || '']))
    } : null);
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
        if (!opened) return;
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
                if (!response.ok) throw new Error(result.error);
                if (!controller.signal.aborted) setData({ ...result, scope: JSON.stringify([employeeId, startDate, endDate]) });
            } catch {
                if (!controller.signal.aborted) setError('load_failed');
            } finally {
                if (!controller.signal.aborted) setLoading(false);
            }
        }
        load();
        return () => controller.abort();
    }, [opened, employeeId, startDate, endDate, refresh]);

    useEffect(() => {
        if (!opened || saving) return;
        const close = (event: KeyboardEvent) => {
            if (event.key === 'Escape') { setOpened(false); onClose?.(); }
        };
        window.addEventListener('keydown', close);
        return () => window.removeEventListener('keydown', close);
    }, [opened, saving, onClose]);

    async function save(periodToDelete?: TimeOffPeriod) {
        if (!data || !ready || (!draft && !periodToDelete)) return;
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
        } catch {
            setError('save_failed');
        } finally {
            setSaving(false);
        }
    }

    const reports = useMemo(() => (ready ? data?.reports ?? [] : []), [ready, data]);
    const translatableTexts = useMemo(() => {
        const items: string[] = [];
        for (const r of reports) {
            if (r.name) items.push(r.name);
            if (r.department_name) items.push(r.department_name);
        }
        return items;
    }, [reports]);
    const tr = useTextTranslations(translatableTexts);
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
        if (!draft || !data) return null;
        const editable = occurrences.filter(r => !r.locked);
        const assignments = new Set((editable.length ? editable : occurrences).map(r => draft.replacements[assignmentKey(r)] || ''));
        const value = assignments.size > 1 ? 'mixed' : [...assignments][0] ?? '';
        return <Select className={`${styles.timeOffSelect} rr-private`} disabled={!editable.length} value={value} aria-label={ariaLabel}
            onChange={event => {
                const replacements = { ...draft.replacements };
                for (const occurrence of editable) replacements[assignmentKey(occurrence)] = event.target.value;
                setDraft({ ...draft, replacements });
            }}>
            {value === 'mixed' && <option value="mixed" disabled>{t(mixedLabel)}</option>}
            {value && value !== 'mixed' && !data.employees.some(u => u.id === value)
                && <option value={value} disabled>{original?.reports.find(r => r.replacement_user_id === value)?.replacement_name}</option>}
            <option value="">{t('no_cover')}</option>
            {data.employees.filter(u => u.id !== draft.employee_id).map(u => <option key={u.id} value={u.id} disabled={editable.some(r => unavailable(u.id, r.date))}>
                {u.name}{editable.some(r => unavailable(u.id, r.date)) ? ` (${t('unavailable')})` : ''}
            </option>)}
        </Select>;
    }

    return <>
        {!initialPeriod && <button type="button" className="button-w time-off-cover-btn" title={t('title')} aria-label={t('title')} onClick={() => { setDraft(null); setExpandedDays([]); setOpened(true); }}>
            <svg className="time-off-cover-icon" width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
                <rect x="2.25" y="3" width="13.5" height="12.75" rx="2" stroke="currentColor" strokeWidth="1.6" />
                <path d="M2.25 7.5H15.75" stroke="currentColor" strokeWidth="1.6" />
                <path d="M6 1.5V4.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                <path d="M12 1.5V4.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                <path d="M6.5 11.75H11.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
            <span className="time-off-cover-label">{t('title')}</span>
        </button>}
        <Modal
            open={opened}
            onClose={() => { if (!saving) { setOpened(false); onClose?.(); } }}
            title={t(draft ? (draft.id ? 'edit' : 'schedule') : 'title')}
            footer={
                draft && data ? (
                    <div className={styles.footerEnd}>
                        <Button variant="secondary" size="md" disabled={saving} onClick={() => { setDraft(null); setError(''); }}>{t('cancel')}</Button>
                        <Button variant="primary" size="md" type="submit" form="time-off-cover-form" disabled={saving || !ready || unavailableSelection || !draft.start_date || !draft.end_date}>{t(saving ? 'saving' : 'save')}</Button>
                    </div>
                ) : data ? (
                    <div className={styles.footerEnd}>
                        <Button variant="primary" size="md" disabled={saving || !ready} onClick={() => {
                            setError('');
                            setExpandedDays([]);
                            setDraft({ employee_id: userId, start_date: data.today, end_date: data.today, replacements: {} });
                        }}>{t('schedule')}</Button>
                    </div>
                ) : null
            }
        >
            <div className={styles.stack}>
                {error && <div role="alert" className={styles.dangerBanner}>{t(error)}</div>}
                {draft && data ? <form id="time-off-cover-form" className={styles.stack} onSubmit={event => { event.preventDefault(); save(); }}>
                    <Field label={t('employee')}>
                        <Select className="rr-private" value={draft.employee_id} disabled={saving || !data.can_manage || !!draft.id}
                            onChange={event => { setDraft({ ...draft, employee_id: event.target.value, replacements: {} }); setExpandedDays([]); }}>
                            {original && !data.employees.some(u => u.id === original.employee_id)
                                && <option value={original.employee_id}>{original.employee_name}</option>}
                            {data.employees.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
                        </Select>
                    </Field>
                    <div className={styles.rowTwo}>
                        <Field label={t('from')}><Input type="date" required value={draft.start_date} min={data.today} disabled={saving || started}
                            onChange={event => setDraft({ ...draft, start_date: event.target.value })} /></Field>
                        <Field label={t('through')}><Input type="date" required value={draft.end_date} min={draft.start_date > data.today ? draft.start_date : data.today} disabled={saving}
                            onChange={event => setDraft({ ...draft, end_date: event.target.value })} /></Field>
                    </div>
                    {reports.length > 0 ? <>
                        <div className={styles.timeOffGroupBar} role="group" aria-label={t('group_by')}>
                            <button type="button" className={styles.timeOffGroupBtn} aria-pressed={groupBy === 'day'} disabled={saving || !ready} onClick={() => setGroupBy('day')}>{t('group_by_day')}</button>
                            <button type="button" className={styles.timeOffGroupBtn} aria-pressed={groupBy === 'reports'} disabled={saving || !ready} onClick={() => setGroupBy('reports')}>{t('group_by_reports')}</button>
                        </div>
                        <div className={styles.timeOffDayHeader}>
                            <span className={styles.timeOffDayToggle}>{t('assign_all')}</span>
                            {renderReplacement(reports)}
                        </div>
                        <div className={styles.timeOffReports}>
                            {groups.map(group => <section key={group.key}>
                                {group.title && <div className={styles.timeOffDayHeader}>
                                    <button type="button" className={styles.timeOffDayToggle} aria-expanded={expandedDays.includes(group.key)}
                                        aria-controls={`time-off-day-${group.key}`} onClick={() => setExpandedDays(previous => previous.includes(group.key)
                                            ? previous.filter(day => day !== group.key) : [...previous, group.key])}>{expandedDays.includes(group.key) ? '▾ ' : '▸ '}{group.title}</button>
                                    {renderReplacement(group.reports, 'different_assignments', group.title)}
                                </div>}
                                <div id={`time-off-day-${group.key}`} hidden={groupBy === 'day' && !expandedDays.includes(group.key)}>
                                {group.reports.map(report => {
                                    const occurrences = groupBy === 'reports' ? reports.filter(r => r.report_id === report.report_id) : [report];
                                    return <div className={styles.timeOffReportRow} key={groupBy === 'reports' ? report.report_id : assignmentKey(report)}>
                                    <div className={styles.timeOffReportMeta}>
                                        <span>{tr(report.name)}</span>
                                        <span className={styles.timeOffReportSub}>{groupBy === 'reports'
                                            ? [...new Set(occurrences.map(r => r.department_name ? tr(r.department_name) : '').filter(Boolean))].join(', ')
                                            : [report.department_name ? tr(report.department_name) : '', report.day_time, report.shift_name,
                                                report.check_before ? t('check_before', { time: report.check_before }) : ''].filter(Boolean).join(' · ')}</span>
                                        {occurrences.some(r => r.locked) && <span className={styles.timeOffReportSub}>{t('protected_report')}</span>}
                                    </div>
                                    {renderReplacement(occurrences, 'different_by_day')}
                                </div>;
                                })}
                                </div>
                            </section>)}
                        </div>
                    </> : <p className={styles.modalBodyText}>{t(loading ? 'loading' : 'no_reports')}</p>}
                    {reports.length > 0 && <p className={styles.modalBodyText}>{t(groupBy === 'reports' ? 'scope_by_reports' : 'scope')}</p>}
                    {missingCount > 0 && <div role="status" className={styles.warningBanner}>{t('missing_cover', { count: missingCount })}</div>}
                    {unavailableSelection && <div role="alert" className={styles.dangerBanner}>{t('time_off_unavailable')}</div>}
                </form> : data ? (
                    <div className={styles.stack}>
                        {data.periods.length ? data.periods.map(period => <div key={period.id} className={styles.timeOffPeriodCard}>
                            <div className={styles.timeOffReportMeta}>
                                <strong className="rr-mask">{period.employee_name}</strong>
                                <span className={styles.timeOffReportSub}>{dateFormat.format(new Date(`${period.start_date}T00:00:00Z`))} – {dateFormat.format(new Date(`${period.end_date}T00:00:00Z`))}</span>
                                <span className={`${styles.timeOffReportSub} rr-mask`}>{[...new Set(period.reports.map(r => r.replacement_name).filter(Boolean))].join(', ') || t('no_cover')}</span>
                            </div>
                            <div className={styles.inlineActions}>
                                <Button variant="secondary" size="sm" disabled={saving || !ready} onClick={() => {
                                    setError('');
                                    setExpandedDays([]);
                                    setDraft({ id: period.id, employee_id: period.employee_id, start_date: period.start_date, end_date: period.end_date,
                                        replacements: Object.fromEntries(period.reports.map(r => [assignmentKey(r), r.replacement_user_id || ''])) });
                                }}>{t('edit')}</Button>
                                <Button variant="danger" size="sm" disabled={saving || !ready} onClick={() => { if (window.confirm(t('cancel_confirm'))) save(period); }}>{t('cancel_period')}</Button>
                            </div>
                        </div>) : <p className={styles.modalBodyText}>{t('empty')}</p>}
                    </div>
                ) : <p className={styles.modalBodyText}>{t('loading')}</p>}
            </div>
        </Modal>
    </>;
}
