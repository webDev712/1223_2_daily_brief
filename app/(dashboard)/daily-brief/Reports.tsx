import ImageUploader from "@/app/src/components/ImageUploader";
import UserCircle from "@/app/src/components/UserCircle";
import { beforeCheckTime } from "@/lib/date";
import isBlobLink, { getImageUrl } from "@/lib/img";
import capitalize from "@/lib/text";
import { Duty, Report, SavedBrief, User } from "@/lib/types";
import { _Translator } from "next-intl";
import { SetStateAction, useMemo } from "react";
import { toast } from "sonner";

interface ReportsProps {
    reports_sorted: Report[];
    b: SavedBrief;
    leads: User[];
    manager: boolean;
    readOnly: (b: SavedBrief) => boolean;
    getReportDeadlineProps: (r: Report, date: string, cls: string) => { className: string; 'data-deadline-label'?: string };
    renderReportTitle: (r: Report, b: SavedBrief) => React.ReactNode;
    renderReportSource: (r: Report) => React.ReactNode;
    renderReportActions: (r: Report, b: SavedBrief) => React.ReactNode;
    renderReportStatus: (r: Report, b: SavedBrief) => React.ReactNode;
    getReportMetricLabel: (r: Report) => string;
    reportPassesFilter: (r: Report, day_time?: string, duty?: { user_id: string; } | Duty | null, user_id?: string) => boolean;
    translation: _Translator<Record<string, any>, "DailyBrief">;
    setReportToCallout: (value: SetStateAction<Report | undefined>) => void;
    setShowCallout: (value: SetStateAction<boolean>) => void;
    user: User;
    savingReports: number[];
    timezone: string;
    noAccessReport: (b: SavedBrief, r: Report) => boolean;
    now: Date;
    updateReports: (b: SavedBrief, r: Report, checked: boolean, send?: boolean) => Promise<void>;
    noAccessEdit: (b: SavedBrief) => boolean;
    addReportFinding: (r: Report, b: SavedBrief) => void;
    openInvenassetStepModal: (b: SavedBrief, r: Report) => void;
    briefTime: Intl.DateTimeFormat;
}

const privateName = (name: React.ReactNode) => <span className="rr-mask">{name}</span>;

const Reports = ({ reports_sorted, b, leads, manager, readOnly, getReportDeadlineProps,
    renderReportTitle, renderReportSource, renderReportActions, renderReportStatus,
    getReportMetricLabel, reportPassesFilter, translation, setReportToCallout,
    setShowCallout, user, savingReports, timezone, noAccessReport, now, updateReports, 
    noAccessEdit, addReportFinding, openInvenassetStepModal, briefTime }: ReportsProps) => {
    
    const leadsById = useMemo(() => new Map(leads.map((lead) => [lead.id, lead])), [leads]);
    const reportsToShow = reports_sorted.filter((r: Report) => reportPassesFilter(r));
    return (
        <div>
            {reportsToShow.length > 0 ? 
                reportsToShow.map(
                    (r: Report, i: number) => {
                    if (r.holder_id === user.id) {
                        const deadlineProps = getReportDeadlineProps(r, b.date, i === 0 ? 'report reports-you-took' : 'report');
                        return (
                            <div key={r.id + "1"} {...deadlineProps}>
                              <label key={r.id + "2"}>
                                <input className={(savingReports.includes(r.id) || noAccessReport(b, r) ? 'd' : '') + (r.checked ? ' selected' : '')} disabled={savingReports.includes(r.id) || noAccessReport(b, r)} type='checkbox' checked={r.checked} onChange={() => {
                                if (!r.checked && r.external_source === 'invenasset' && (r.external_payload?.steps?.length ?? 0) > 1) {
                                  openInvenassetStepModal(b, r);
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
                                updateReports(b, r, !r.checked);
                              }} />
                              </label>
                              {renderReportTitle(r, b)}
                              <div>
                                <div>{capitalize(r.day_time)}</div>
                                {r.shift_name && <div style={{fontSize: 10}}>{r.shift_name}</div>}
                                {r.check_before && (<div className="check_before-b">{translation('check_before')}: {r.check_before}</div>)}
                              </div>
                              <div>{renderReportSource(r)}</div>
                              <div>
                                <div style={{display: 'flex', gap: '5px'}}><UserCircle round user_name={(r.holder_id && leadsById.get(r.holder_id)?.name) || 'A'} size={25}></UserCircle><span>{privateName(r.holder_id ? leadsById.get(r.holder_id)?.name : undefined)} (You)</span></div>
                                {r.is_time_off_cover && r.planned_holder_name && <div className="time-off-assignment">{translation.rich('time_off_covers', { name: r.planned_holder_name, privateName })}</div>}
                              </div>
                              <div>
                              <div style={{ display: 'flex', flexDirection: 'column', color: '#000000', fontSize: 14, fontFamily: 'inherit', margin: "auto 0" }}>
                                <div className="flex metric-container" style={{ gap: 5, marginBottom: 5 }}>
                                  {r.external_source === 'invenasset' || r.metric ? (<div style={{ margin: 'auto 0' }}>{getReportMetricLabel(r)}</div>) : 'No Metric'}
                                  {(r.metric === 'Image') && r.checked !== true && (
                                    <ImageUploader disabled={(r.checked ?? false) || noAccessReport(b, r)} send_url_to={(url) => {
                                      if (!r.checked && !noAccessReport(b, r)) {
                                          updateReports(
                                              b,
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
                                    <input
                                        className={r.checked || noAccessReport(b, r) ? 'input d' : 'input'}
                                        value={r.text ?? ''}
                                        disabled={(r.checked ?? false) || noAccessReport(b, r)}
                                        type="number"
                                        step="any"

                                        onChange={(e) => {
                                            if (!r.checked && !noAccessReport(b, r)) {
                                                updateReports(
                                                    b,
                                                    {
                                                        ...r,
                                                        text: e.target.value
                                                    },
                                                    r.checked,
                                                    false
                                                );
                                            }
                                        }}

                                        onBlur={(e) => {
                                            if (r.checked || noAccessReport(b, r)) return;

                                            let value = e.target.value;
                                            const start_value = e.target.value;

                                            if (value !== ''){
                                              if (
                                                  r.metric_range_from != null &&
                                                  Number(value) < Number(r.metric_range_from)
                                              ) {
                                                  value = String(r.metric_range_from);
                                              }
  
                                              if (
                                                  r.metric_range_to != null &&
                                                  Number(value) > Number(r.metric_range_to)
                                              ) {
                                                  value = String(r.metric_range_to);
                                              }
                                            }

                                            updateReports(
                                                b,
                                                {
                                                    ...r,
                                                    text: r.metric === 'Metric' ? value : start_value
                                                },
                                                r.checked
                                            );
                                        }}

                                        placeholder={r.metric === 'Metric' ? `From ${r.metric_range_from} to ${r.metric_range_to}` : 'Value'}
                                    />
                                )}
                                {(r.metric === 'Free-text') && (
                                  <textarea 
                                        className={r.checked || noAccessReport(b, r) ? 'input d' : 'input'}
                                        style={{ transition: 'none' }}
                                        defaultValue={r.text ?? ''}
                                        disabled={!!r.checked || noAccessReport(b, r)}
                                        onBlur={(e) => {
                                          if (r.checked || noAccessReport(b, r)) return;
                                          const text = e.currentTarget.value;
                                          if (text !== (r.text ?? '')) {
                                              updateReports(
                                                  b,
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
                                  <div className='flex' style={{ gap: 5, padding: '0 0 0 2px' }}>
                                    <input
                                          className={r.checked || noAccessReport(b, r) ? 'input d' : 'input'}
                                          checked={r.text === "Yes"}
                                          disabled={!!r.checked || noAccessReport(b, r)}
                                          type="checkbox"
  
                                          onChange={(e) => {
                                              if (!r.checked && !noAccessReport(b, r)) {
                                                  updateReports(
                                                      b,
                                                      {
                                                          ...r,
                                                          text: e.target.checked ? 'Yes' : ''
                                                      },
                                                      r.checked,
                                                      true,
                                                  );
                                              }
                                          }} />
                                    <div style={{padding: '0 3px'}}>/</div>
                                    <input
                                          className={r.checked || noAccessReport(b, r) ? 'input d' : 'input'}
                                          checked={r.text === "No"}
                                          disabled={!!r.checked || noAccessReport(b, r)}
                                          type="checkbox"
  
                                          onChange={(e) => {
                                              if (!r.checked && !noAccessReport(b, r)) {
                                                  updateReports(
                                                      b,
                                                      {
                                                          ...r,
                                                          text: e.target.checked ? 'No' : ''
                                                      },
                                                      r.checked,
                                                      true,
                                                  );
                                              }
                                          }} />
                                  </div>
                                
                                )}
                                
                                {r.metric === 'Image' && r.text && isBlobLink(r.text) === true && 
                                  (<div style={{ position: 'relative' }}>
                                    {r.checked !== true && !noAccessReport(b, r) && (
                                      <div className="x" style={{ position: 'absolute', right: 5, top: 5 }} onClick={() => {
                                        updateReports(
                                              b,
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

                                        <img src={getImageUrl(r.text)}  alt='Image' className='input' />
                                        <div style={{position: 'relative'}}>
                                          <div className="x" style={{ position: 'absolute', right: 5, top: 5 }}   onClick={(e) => {
                                              e.preventDefault();
                                              e.stopPropagation();

                                              const checkbox = e.currentTarget
                                                .closest('label')
                                                ?.querySelector<HTMLInputElement>('input[type="checkbox"]');

                                              if (checkbox) checkbox.checked = false;
                                            }}>x</div>
                                          <img className='img-fullscreen input ' src={getImageUrl(r.text)} alt='Image' />
                                        </div>

                                      </label>
                                    )}
                                  </div>) }
                                {r.checked && r.external_source === 'invenasset' && r.metric === 'No Metric' && r.text && (
                                  <strong>{r.text}</strong>
                                )}
                                
                                </div>
                                  {renderReportStatus(r, b)}

                                {renderReportActions(r, b)}

                                <div className={r.checked || noAccessReport(b, r) || savingReports.includes(r.id) ? 'button-w d' : 'button-w'}
                                    onClick={() => {if (!r.checked && !noAccessReport(b, r) && !savingReports.includes(r.id)) updateReports(b, {...r, holder_id: null}, r.checked)}}
                                >{translation('withdraw')}</div>
                              </div>
                            </div>)
                    }
                    return(
                    <div key={`${r.id}-1`} {...getReportDeadlineProps(r, b.date, i === 0 ? 'report' : 'report')}>
                        <div key={`${r.id}-10`}></div>
                        {renderReportTitle(r, b)}
                        <div>
                            <div>{capitalize(r.day_time)}</div>
                            {r.shift_name && <div style={{fontSize: 10}}>{r.shift_name}</div>}
                            {r.check_before && (<div className="check_before-b">{translation('check_before')}: {r.check_before}</div>)}
                        </div>
                        <div>{renderReportSource(r)}</div>
                        {r.holder_id ? (<div><div className='' style={{display: 'flex', gap: '5px'}}><UserCircle round user_name={leadsById.get(r.holder_id)?.name || 'A'} size={25}></UserCircle><span>{privateName(leadsById.get(r.holder_id)?.name)}</span></div>{r.is_time_off_cover && r.planned_holder_name && <div className="time-off-assignment">{translation.rich('time_off_covers', { name: r.planned_holder_name, privateName })}</div>}</div>) : (<div>—</div>)}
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

                                <img src={getImageUrl(r.text)}  alt='Image' />
                                <div style={{position: 'relative'}}>
                                    <div className="x" style={{ position: 'absolute', right: 5, top: 5 }}   onClick={(e) => {
                                        e.preventDefault();
                                        e.stopPropagation();

                                        const checkbox = e.currentTarget
                                        .closest('label')
                                        ?.querySelector<HTMLInputElement>('input[type="checkbox"]');

                                        if (checkbox) checkbox.checked = false;
                                    }}>x</div>
                                    <img className='img-fullscreen input ' src={getImageUrl(r.text)} alt='Image' />
                                </div>

                                </label>
                            )}
                            </div>) }
                            {r.checked && r.metric !== 'Image' && (<strong>{r.text}</strong>)}
                        </div>
                        </div>
                        {renderReportStatus(r, b)}
                        {renderReportActions(r, b)}
                        {!r.holder_id ? (
                            <div className={r.checked || r.transfer_at || noAccessEdit(b) || (!manager && user.department_id !== b.department_id) || savingReports.includes(r.id) ? 'button-w d' : 'button-w'}
                            onClick={() => {if (!r.checked && !r.transfer_at && !noAccessEdit(b) && (manager || user.department_id === b.department_id) && !savingReports.includes(r.id)) updateReports(b, {...r, holder_id: user.id}, r.checked)}}
                            >{translation('take')}</div>
                        ) : manager && !readOnly(b) && !r.checked && !r.transfer_at ? (
                            <div className={readOnly(b) ? 'button-w d' : 'button-w'}
                            onClick={() => {if (!readOnly(b)) {setReportToCallout({...r}); setShowCallout(true); }}}
                            >{translation('call-out')}</div>
                        ) : (<div></div>) }
                        </div>
                    </div>)}
                )
             : (
                <i>No reports</i>
            )}
            
        </div>
    )
}

export default Reports;
