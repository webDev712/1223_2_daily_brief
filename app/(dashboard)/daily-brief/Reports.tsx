import UserCircle from "@/app/src/components/UserCircle";
import isBlobLink from "@/lib/img";
import capitalize from "@/lib/text";
import { Duty, Report, SavedBrief } from "@/lib/types";
import { User } from "next-auth";
import { _Translator } from "next-intl";
import { SetStateAction } from "react";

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
}

const Reports = ({ reports_sorted, b, leads, manager, readOnly, getReportDeadlineProps,
    renderReportTitle, renderReportSource, renderReportActions, renderReportStatus,
    getReportMetricLabel, reportPassesFilter, translation, setReportToCallout,
    setShowCallout }: ReportsProps) => {
    
    const reportsToShow = reports_sorted.filter((r: Report) => reportPassesFilter(r));
    return (
        <div>
            {reportsToShow.length > 0 ? 
                reportsToShow.map(
                    (r: Report, i: number) => (
                    <div {...getReportDeadlineProps(r, b.date, i === 0 ? 'report border-top_' : 'report')} key={`${r.id}-1`}>
                        <div></div>
                        {renderReportTitle(r, b)}
                        <div>
                        <div>{capitalize(r.day_time)}</div>
                        {r.shift_name && <div style={{fontSize: 10}}>{r.shift_name}</div>}
                        {r.check_before && (<div style={{ fontSize: 10, fontWeight: 600, lineHeight: 1.2 }}>{translation('check_before')}: {r.check_before}</div>)}
                        </div>
                        <div>{renderReportSource(r)}</div>
                        {r.holder_id ? (<div>{translation('assignee')}: <div className='' style={{display: 'flex', gap: '5px'}}><UserCircle user_name={leads.find((lead: User) => lead.id === r.holder_id)?.name || 'A'} size={15}></UserCircle><span>{leads.find((lead: User) => lead.id === r.holder_id)?.name}</span></div></div>) : (<div></div>)}
                        <div style={{ display: 'flex', flexDirection: 'column', color: '#000000', fontSize: 14, fontFamily: 'inherit' }}><div>{getReportMetricLabel(r)}</div>{r.checked && r.metric === 'Image' && r.text && isBlobLink(r.text) === true && 
                            (<div style={{ position: 'relative' }}>
                            {r.text && (
                                <label>
                                <input type="checkbox" style={{ display: 'none' }} />

                                <img src={`/api/blob_image?pathname=${r.text.slice(57)}`}  alt='Image' />
                                <div style={{position: 'relative'}}>
                                    <div className="x" style={{ position: 'absolute', right: 5, top: 5 }}   onClick={(e) => {
                                        e.preventDefault();
                                        e.stopPropagation();

                                        const checkbox = e.currentTarget
                                        .closest('label')
                                        ?.querySelector<HTMLInputElement>('input[type="checkbox"]');

                                        if (checkbox) checkbox.checked = false;
                                    }}>x</div>
                                    <img className='img-fullscreen input ' src={`/api/blob_image?pathname=${r.text.slice(57)}`} alt='Image' />
                                </div>

                                </label>
                            )}
                            </div>) }
                        {r.checked && r.metric !== 'Image' && (<strong>{r.text}</strong>)}
                        </div>
                        {renderReportActions(r, b)}
                        {/* {renderReportStatus(r, b)} */}
                        {
                        manager && !readOnly(b) && !r.checked && !r.transfer_at ? (
                            <div className={readOnly(b) ? 'button-w d' : 'button-w'}
                            onClick={() => {if (!readOnly(b)) {setReportToCallout({...r}); setShowCallout(true); }}}
                            >{translation('call-out')}</div>
                        ) : (<div></div>)
                        }
                    </div>)
                )
             : (
                <i>No reports</i>
            )}
            
        </div>
    )
}

export default Reports;