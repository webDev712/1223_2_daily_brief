import { BriefIcon, ReportMark, RoundCheck } from "./BriefIcon";
import icons from "./briefIcons.module.css";
import ImageUploader from "@/app/src/components/ImageUploader";
import UserCircle from "@/app/src/components/UserCircle";
import { Badge } from "@/app/src/ui";
import isBlobLink, { getImageUrl } from "@/lib/img";
import capitalize from "@/lib/text";
import { isTargetValueOutOfRange } from "@/lib/notificationEvents";
import { Report, SavedBrief, User } from "@/lib/types";
import { useTranslations } from "next-intl";
import { useRef, useMemo } from "react";
import { toast } from "sonner";

interface ReportsProps {
    reports: Report[];
    onCallout: (report: Report, brief: SavedBrief) => void;
    b: SavedBrief;
    briefForReport?: (r: Report) => SavedBrief;
    showDepartmentColumn?: boolean;
    onOpenDepartment?: (departmentId: string) => void;
    leads: User[];
    manager: boolean;
    readOnly: (b: SavedBrief) => boolean;
    renderReportDeadline: (r: Report, date: string) => React.ReactNode;
    renderReportTitle: (r: Report, b: SavedBrief) => React.ReactNode;
    renderReportSource: (r: Report) => React.ReactNode;
    renderReportActions: (r: Report, b: SavedBrief) => React.ReactNode;
    renderReportStatus: (r: Report, b: SavedBrief) => React.ReactNode;
    getReportMetricLabel: (r: Report) => string;
    user: User;
    savingReports: number[];
    noAccessReport: (b: SavedBrief, r: Report) => boolean;
    updateReports: (b: SavedBrief, r: Report, checked: boolean, send?: boolean) => Promise<void>;
    noAccessEdit: (b: SavedBrief) => boolean;
    openInvenassetStepModal: (b: SavedBrief, r: Report) => void;
    groupBy?: ReportGroupBy;
    isOverdue?: (r: Report) => boolean;
    tr?: (text?: string | null) => string;
}

export type ReportGroupBy = 'status' | 'assignee' | 'department' | 'day_time' | 'source';

export type ReportStatusKey = 'deadline' | 'pending' | 'unassigned' | 'done';

const statusOrder: Record<ReportStatusKey, number> = {
    deadline: 0,
    pending: 1,
    unassigned: 2,
    done: 3,
};

const statusBadgeTone: Record<ReportStatusKey, 'danger' | 'neutral' | 'warning' | 'success'> = {
    deadline: 'danger',
    pending: 'neutral',
    unassigned: 'warning',
    done: 'success',
};

export function getReportStatusKey(report: Report, overdue: (report: Report) => boolean): ReportStatusKey {
    if (report.checked) return 'done';
    if (!report.holder_id) return 'unassigned';
    if (overdue(report)) return 'deadline';
    return 'pending';
}

export function groupReportsBy(
    reports: Report[],
    mode: ReportGroupBy,
    visible: (report: Report) => boolean,
    overdue: (report: Report) => boolean,
    leadsById: Map<string, User>,
    labels: { unassigned: string; noSource: string; you: string; currentUserId: string; dayTimes?: Record<string, string> }
): { key: string; label: string; reports: Report[]; done: number; overdueCount: number }[] {
    const filtered = reports.filter(report => visible(report));
    const buckets = new Map<string, { key: string; label: string; order: number; reports: Report[] }>();
    for (const r of filtered) {
        let key = '';
        let label = '';
        let order = 1;
        if (mode === 'assignee') {
            if (!r.holder_id) {
                key = '__unassigned__';
                label = labels.unassigned;
                order = 2;
            } else {
                const name = leadsById.get(r.holder_id)?.name || labels.unassigned;
                key = r.holder_id;
                label = r.holder_id === labels.currentUserId ? `${name} (${labels.you})` : name;
                order = r.holder_id === labels.currentUserId ? 0 : 1;
            }
        } else if (mode === 'day_time') {
            const raw = (r.day_time || '').toLowerCase();
            key = raw || '__other__';
            label = raw ? (labels.dayTimes?.[raw] || capitalize(raw)) : '—';
            const idx = dayTimes.indexOf(raw);
            order = idx >= 0 ? idx : dayTimes.length;
        } else if (mode === 'source') {
            const raw = (r.source || '').trim();
            key = raw ? raw.toLowerCase() : '__none__';
            label = raw || labels.noSource;
            order = raw ? 0 : 1;
        }
        const existing = buckets.get(key);
        if (existing) existing.reports.push(r);
        else buckets.set(key, { key, label, order, reports: [r] });
    }
    return [...buckets.values()]
        .sort((a, b) => a.order - b.order || a.label.localeCompare(b.label))
        .map(bucket => {
            const sorted = [...bucket.reports].sort((a, b) => {
                const stDiff = statusOrder[getReportStatusKey(a, overdue)] - statusOrder[getReportStatusKey(b, overdue)];
                if (stDiff) return stDiff;
                const dtDiff = dayTimes.indexOf(a.day_time) - dayTimes.indexOf(b.day_time);
                if (dtDiff || !a.check_before || !b.check_before) return dtDiff;
                return checkHour(a.check_before) - checkHour(b.check_before);
            });
            return {
                key: bucket.key,
                label: bucket.label,
                reports: sorted,
                done: sorted.filter(r => r.checked).length,
                overdueCount: sorted.filter(r => !r.checked && r.holder_id && overdue(r)).length,
            };
        });
}

const privateName = (name: React.ReactNode) => <span className="rr-mask">{name}</span>;

const dayTimes = ['opening', 'midday', 'closing', 'ongoing'];

function checkHour(time: string) {
  const [hour, period] = time.split(' ');
  if (period === 'AM' && hour === '12') return 0;
  if (period === 'PM' && hour !== '12') return Number(hour) + 12;
  return Number(hour);
}

export function groupReports(reports: Report[], visible: (report: Report) => boolean, overdue: (report: Report) => boolean) {
  const groups: Record<'deadline' | 'pending' | 'unassigned' | 'done', Report[]> = {
    deadline: [], pending: [], unassigned: [], done: [],
  };
  const sorted = [...reports].sort((a, b) => {
    const order = dayTimes.indexOf(a.day_time) - dayTimes.indexOf(b.day_time);
    if (order || !a.check_before || !b.check_before) return order;
    return checkHour(a.check_before) - checkHour(b.check_before);
  });
  for (const report of sorted) {
    if (!visible(report)) continue;
    if (report.checked) groups.done.push(report);
    else if (!report.holder_id) groups.unassigned.push(report);
    else if (overdue(report)) groups.deadline.push(report);
    else groups.pending.push(report);
  }
  return groups;
}

function NumericResult({ report, disabled, saving, onChange }: {
  report: Report;
  disabled: boolean;
  saving: boolean;
  onChange: (value: string, save: boolean) => void;
}) {
  const t = useTranslations('DailyBrief');
  const input = useRef<HTMLInputElement>(null);
  const { metric, metric_range_from: min, metric_range_to: max, target_from: targetFrom, target_to: targetTo } = report;
  const outOfTarget = isTargetValueOutOfRange(report.text, targetFrom, targetTo);

  function save(value: string) {
    if (disabled) return;
    if (metric === 'Metric' && value !== '') {
      if (min != null && Number(value) < Number(min)) value = String(min);
      if (max != null && Number(value) > Number(max)) value = String(max);
    }
    onChange(value, true);
  }

  return (
    <div className={icons.numericWrap}>
      <div className={icons.numeric}>
        <input
          ref={input}
          className={`${disabled ? 'input d' : 'input'}${outOfTarget ? ` ${icons.outOfTargetInput}` : ''}`}
          value={report.text ?? ''}
          disabled={disabled}
          type="number"
          step="any"
          onKeyDown={event => {
            if (event.key === 'Enter') {
              event.preventDefault();
              event.currentTarget.blur();
            }
          }}
          onChange={event => onChange(event.currentTarget.value, false)}
          onBlur={event => save(event.currentTarget.value)}
          placeholder={metric === 'Metric' ? t('metric_range_placeholder', { from: min ?? '', to: max ?? '' }) : t('metric_value_placeholder')}
        />
        {!disabled && (
          <button type="button" tabIndex={-1} aria-label={t("save_value")} title={t("save_value")}
            disabled={saving} onMouseDown={event => event.preventDefault()} onClick={() => input.current?.blur()}>
            <BriefIcon name="done" />
          </button>
        )}
      </div>
      {(targetFrom != null || targetTo != null) && (
        <span className={outOfTarget ? icons.targetAlertText : icons.targetHintText}>
          {targetFrom != null && targetTo != null
            ? `${targetFrom}–${targetTo}`
            : targetFrom != null
              ? `≥ ${targetFrom}`
              : `≤ ${targetTo}`}
        </span>
      )}
    </div>
  );
}

const Reports = ({ reports, b, briefForReport, showDepartmentColumn = false, onOpenDepartment, leads, manager, readOnly, renderReportDeadline,
    renderReportTitle, renderReportSource, renderReportActions, renderReportStatus,
    getReportMetricLabel, onCallout, user, savingReports, noAccessReport, updateReports,
    noAccessEdit, openInvenassetStepModal, groupBy = 'status', isOverdue, tr = (text) => text ?? "" }: ReportsProps) => {
    const translation = useTranslations('DailyBrief');
    const tReports = useTranslations('Reports');
    const leadsById = useMemo(() => new Map(leads.map(lead => [lead.id, lead])), [leads]);
    const dayTimeLabel = (raw?: string | null) => {
        const key = (raw || '').toLowerCase();
        if (key === 'opening') return tReports('day_time_opening');
        if (key === 'midday') return tReports('day_time_midday');
        if (key === 'closing') return tReports('day_time_closing');
        if (key === 'ongoing') return tReports('day_time_ongoing');
        return capitalize(raw || '');
    };
    const renderStatusBadge = (r: Report) => {
        const key = getReportStatusKey(r, report => isOverdue ? isOverdue(report) : false);
        return <Badge tone={statusBadgeTone[key]}>{translation(`group_${key}`)}</Badge>;
    };
    const renderWhenCell = (r: Report, rowBrief: SavedBrief) => (
        <div>
            <div>{dayTimeLabel(r.day_time)}</div>
            {r.shift_name && <div style={{fontSize: 10}}>{r.shift_name}</div>}
            {renderReportDeadline(r, rowBrief.date)}
        </div>
    );
    const renderDepartmentCell = (r: Report, rowBrief: SavedBrief) => {
        const label = rowBrief.department_name ? tr(rowBrief.department_name) : '—';
        return (
            <div>
                <div>
                    {onOpenDepartment && rowBrief.department_id ? (
                        <button
                            type="button"
                            className={icons.departmentButton}
                            title={translation('time_off_cover_open', { department: label })}
                            onClick={() => onOpenDepartment(rowBrief.department_id)}
                        >
                            {label}
                        </button>
                    ) : (
                        <Badge tone="neutral">{label}</Badge>
                    )}
                </div>
                {r.is_time_off_cover && r.planned_holder_name && <div className="time-off-assignment">{translation.rich('time_off_covers', { name: r.planned_holder_name, privateName })}</div>}
            </div>
        );
    };
    const renderAssigneeCell = (r: Report, isMe: boolean) => r.holder_id ? (
        <div>
            <div style={{display: 'flex', gap: '5px'}}>
                <UserCircle round user_name={leadsById.get(r.holder_id)?.name || 'A'} size={25}></UserCircle>
                <span>{privateName(leadsById.get(r.holder_id)?.name)}{isMe ? ` (${translation('shift_you')})` : ''}</span>
            </div>
            {r.is_time_off_cover && r.planned_holder_name && <div className="time-off-assignment">{translation.rich('time_off_covers', { name: r.planned_holder_name, privateName })}</div>}
        </div>
    ) : (<div>—</div>);
    return (
        <div>
            {reports.length > 0 ?
                reports.map(
                    (r: Report, i: number) => {
                    const rowBrief = briefForReport ? briefForReport(r) : b;
                    if (r.holder_id === user.id) {
                        return (
                            <div key={r.id + "1"} className={i === 0 ? 'report reports-you-took' : 'report'}>
                              <label key={r.id + "2"}>
                                <RoundCheck aria-label={tr(r.name)} disabled={savingReports.includes(r.id) || noAccessReport(rowBrief, r)} checked={!!r.checked} onChange={() => {
                                if (!r.checked && r.external_source === 'invenasset' && (r.external_payload?.steps?.length ?? 0) > 1) {
                                  openInvenassetStepModal(rowBrief, r);
                                  return;
                                }
                                const metric_lowercase = r.metric?.toLowerCase();
                                if ((metric_lowercase === 'metric' || 
                                     metric_lowercase === 'count' ||
                                     metric_lowercase === 'free-text' ||
                                     metric_lowercase === 'yes/no' ||
                                     metric_lowercase === 'image'
                                ) && !r.checked && !r.text){
                                  toast.error(translation('input_report_value_first'), {
                                    id: 'input_report_value_first',
                                  });
                                  return;
                                }
                                updateReports(rowBrief, r, !r.checked);
                              }} />
                              </label>
                              {renderReportTitle(r, rowBrief)}
                              {groupBy === 'day_time' ? <div>{renderStatusBadge(r)}</div> : renderWhenCell(r, rowBrief)}
                              <div>{groupBy === 'source' ? renderStatusBadge(r) : renderReportSource(r)}</div>
                              {showDepartmentColumn
                                ? (groupBy === 'department' ? <div>{renderStatusBadge(r)}</div> : renderDepartmentCell(r, rowBrief))
                                : (groupBy === 'assignee' ? <div>{renderStatusBadge(r)}</div> : renderAssigneeCell(r, true))}
                              <div>
                              <div style={{ display: 'flex', flexDirection: 'column', color: '#000000', fontSize: 14, fontFamily: 'inherit', margin: "auto 0" }}>
                                <div className="flex metric-container" style={{ gap: 5, marginBottom: 5 }}>
                                  {r.external_source === 'invenasset' || r.metric ? (<div style={{ margin: 'auto 0' }}>{getReportMetricLabel(r)}</div>) : tReports('metric_none')}
                                  {(r.metric === 'Image') && r.checked !== true && (
                                    <ImageUploader disabled={(r.checked ?? false) || noAccessReport(rowBrief, r)} send_url_to={(url) => {
                                      if (!r.checked && !noAccessReport(rowBrief, r)) {
                                          updateReports(
                                              rowBrief,
                                              {
                                                  ...r,
                                                  text: url
                                              },
                                              r.checked,
                                              true,
                                          );
                                      }
                                    }} ></ImageUploader>
                                  )}
                                </div>
                                {(r.metric === 'Metric' || r.metric === 'Count') && (
                                  <NumericResult
                                    report={r}
                                    disabled={!!r.checked || noAccessReport(rowBrief, r)}
                                    saving={savingReports.includes(r.id)}
                                    onChange={(text, save) => updateReports(rowBrief, { ...r, text }, r.checked, save)}
                                  />
                                )}
                                {(r.metric === 'Free-text') && (
                                  <textarea 
                                        className={r.checked || noAccessReport(rowBrief, r) ? 'input d' : 'input'}
                                        style={{ transition: 'none' }}
                                        defaultValue={r.text ?? ''}
                                        disabled={!!r.checked || noAccessReport(rowBrief, r)}
                                        onBlur={(e) => {
                                          if (r.checked || noAccessReport(rowBrief, r)) return;
                                          const text = e.currentTarget.value;
                                          if (text !== (r.text ?? '')) {
                                              updateReports(
                                                  rowBrief,
                                                  {
                                                      ...r,
                                                      text,
                                                  },
                                                  r.checked,
                                                  true
                                              );
                                          }
                                        }} 
                                        ></textarea>
                                )}
                                {(r.metric === 'Yes/No') && (
                                  <div className={icons.answers}>
                                    {(["Yes", "No"] as const).map(answer => (
                                      <button key={answer} type="button" aria-pressed={r.text === answer}
                                        disabled={!!r.checked || noAccessReport(rowBrief, r) || savingReports.includes(r.id)}
                                        onClick={() => updateReports(rowBrief, {...r, text: r.text === answer ? "" : answer}, r.checked, true)}>
                                        {translation(answer === "Yes" ? "answer_yes" : "answer_no")}
                                      </button>
                                    ))}
                                  </div>
                                )}
                                {r.metric === 'Image' && r.text && isBlobLink(r.text) === true && 
                                  (<div style={{ position: 'relative' }}>
                                    {r.checked !== true && !noAccessReport(rowBrief, r) && (
                                      <div className="x" style={{ position: 'absolute', right: 5, top: 5 }} onClick={() => {
                                        updateReports(
                                              rowBrief,
                                              {
                                                  ...r,
                                                  text: ''
                                              },
                                              r.checked,
                                              true,
                                          );
                                      }}>x</div>
                                    )}
                                    {r.text && (
                                      <label>
                                        <input type="checkbox" style={{ display: 'none' }} />

                                        <img src={getImageUrl(r.text)}  alt={translation('image_alt')} className='input' />
                                        <div style={{position: 'relative'}}>
                                          <div className="x" style={{ position: 'absolute', right: 5, top: 5 }}   onClick={(e) => {
                                              e.preventDefault();
                                              e.stopPropagation();

                                              const checkbox = e.currentTarget
                                                .closest('label')
                                                ?.querySelector<HTMLInputElement>('input[type="checkbox"]');

                                              if (checkbox) checkbox.checked = false;
                                            }}>x</div>
                                          <img className='img-fullscreen input ' src={getImageUrl(r.text)} alt={translation('image_alt')} />
                                        </div>

                                      </label>
                                    )}
                                  </div>) }
                                {r.checked && r.external_source === 'invenasset' && r.metric === 'No Metric' && r.text && (
                                  <strong>{r.text}</strong>
                                )}
                                
                                </div>
                                  {renderReportStatus(r, rowBrief)}

                                {renderReportActions(r, rowBrief)}

                                <div className={r.checked || noAccessReport(rowBrief, r) || savingReports.includes(r.id) ? 'button-w d' : 'button-w'}
                                    onClick={() => {if (!r.checked && !noAccessReport(rowBrief, r) && !savingReports.includes(r.id)) updateReports(rowBrief, {...r, holder_id: null}, r.checked)}}
                                >{translation('withdraw')}</div>
                              </div>
                            </div>)
                    }
                    return(
                    <div key={`${r.id}-1`} className="report">
                        <div key={`${r.id}-10`}><ReportMark checked={!!r.checked} unassigned={!r.holder_id} /></div>
                        {renderReportTitle(r, rowBrief)}
                        {groupBy === 'day_time' ? <div>{renderStatusBadge(r)}</div> : renderWhenCell(r, rowBrief)}
                        <div>{groupBy === 'source' ? renderStatusBadge(r) : renderReportSource(r)}</div>
                        {showDepartmentColumn
                          ? (groupBy === 'department' ? <div>{renderStatusBadge(r)}</div> : renderDepartmentCell(r, rowBrief))
                          : (groupBy === 'assignee' ? <div>{renderStatusBadge(r)}</div> : renderAssigneeCell(r, false))}
                        <div>
                        <div style={{ display: 'flex', flexDirection: 'column', color: '#000000', fontSize: 14, fontFamily: 'inherit' }}>
                        <div className="metric-container">
                            {getReportMetricLabel(r)}
                        </div>
                        <div className="metrics-input">
                            {r.checked && r.metric === 'Image' && r.text && isBlobLink(r.text) === true && 
                            (<div style={{ position: 'relative' }}>
                            {r.text && (
                                <label>
                                <input type="checkbox" style={{ display: 'none' }} />

                                <img src={getImageUrl(r.text)}  alt={translation('image_alt')} />
                                <div style={{position: 'relative'}}>
                                    <div className="x" style={{ position: 'absolute', right: 5, top: 5 }}   onClick={(e) => {
                                        e.preventDefault();
                                        e.stopPropagation();

                                        const checkbox = e.currentTarget
                                        .closest('label')
                                        ?.querySelector<HTMLInputElement>('input[type="checkbox"]');

                                        if (checkbox) checkbox.checked = false;
                                    }}>x</div>
                                    <img className='img-fullscreen input ' src={getImageUrl(r.text)} alt={translation('image_alt')} />
                                </div>

                                </label>
                            )}
                            </div>) }
                            {r.checked && r.metric !== 'Image' && (
                              <strong className={isTargetValueOutOfRange(r.text, r.target_from, r.target_to) ? icons.outOfTargetValue : undefined}>
                                {r.text}
                              </strong>
                            )}
                        </div>
                        </div>
                        {renderReportStatus(r, rowBrief)}
                        {renderReportActions(r, rowBrief)}
                        {!r.holder_id ? (
                            <div className={r.checked || r.transfer_at || (manager ? readOnly(rowBrief) : noAccessEdit(rowBrief)) || (!manager && user.department_id !== rowBrief.department_id) || savingReports.includes(r.id) ? 'button-w d' : 'button-w'}
                            onClick={() => {if (!r.checked && !r.transfer_at && !(manager ? readOnly(rowBrief) : noAccessEdit(rowBrief)) && (manager || user.department_id === rowBrief.department_id) && !savingReports.includes(r.id)) updateReports(rowBrief, {...r, holder_id: user.id}, r.checked)}}
                            >{translation('take')}</div>
                        ) : manager && !readOnly(rowBrief) && !r.checked && !r.transfer_at ? (
                            <div className={readOnly(rowBrief) ? 'button-w d' : 'button-w'}
                            onClick={() => {if (!readOnly(rowBrief)) {onCallout({...r}, rowBrief); }}}
                            >{translation('call-out')}</div>
                        ) : (<div></div>) }
                        </div>
                    </div>)}
                )
             : (
                <i>{translation('no_reports')}</i>
            )}
            
        </div>
    )
}

export default Reports;
