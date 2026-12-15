import { SavedBrief } from "@/lib/types";
import { format, parse } from "date-fns";
import { _Translator } from "next-intl";

type Props = {
    b: SavedBrief;
    translation: _Translator<Record<string, any>, "DailyBrief">;
    readOnly: (b: SavedBrief) => boolean;
    todayString: string;
    reportTransfer: { briefId: number; report: Report; } | null;
    changeBrief: (b: SavedBrief, action: string, values?: Record<string, unknown>) => Promise<boolean>;
}

const BriefDisplay = ({b, translation, readOnly, todayString, reportTransfer, changeBrief}: Props) => {
    return (
        <div className='brief' id={`b-${b.id}`} key={`b-${b.id}`}>
        <div className='shift-info'>
            <div>
            <h1>{b.department_name} {translation('brief')}, {b.date ? format(parse(b.date, "yyyy-MM-dd", new Date()), "MMMM d, yyyy") : translation('unknown_date')}{(!b.date || b.date < todayString || b.freezed) && <> ({translation(b.freezed ? 'frozen_submitted' : 'frozen_day_passed')})</>}</h1>
            {reportTransfer?.briefId === b.id && !readOnly(b) && (
                <form className='confirm' onSubmit={async (event) => {
                event.preventDefault();
                const transferAt = new FormData(event.currentTarget).get('transfer_at');
                if (await changeBrief(b, 'transfer', {report_id: reportTransfer.report.id, transfer_at: transferAt})) setReportTransfer(null);
                }}>
                <div>
                    <h1>{translation('transfer_report')}</h1>
                    <p>{reportTransfer.report.name}</p>
                    <label>{translation('date')}
                    <input className='input' name='transfer_at' type='date' required
                        min={format(addDays(parse(b.date, 'yyyy-MM-dd', new Date()), 1), 'yyyy-MM-dd')} />
                    </label>
                    <div>
                    <button type='button' className='button-w-bl' disabled={savingReports.includes(reportTransfer.report.id)} onClick={() => setReportTransfer(null)}>{translation('cancel')}</button>
                    <button type='submit' className='button-d-bl' disabled={savingReports.includes(reportTransfer.report.id)}>{translation('transfer_report')}</button>
                    </div>
                </div>
                </form>
            )}
            {showSubmit?.briefId === b.id && (
                <div className='confirm'>
                <div>
                    <h1>{translation('submit_daily_brief')}?</h1>
                    {!submitErrors.pending.length && !submitErrors.overdue.length && <p>{translation(b.reports.some(r => r.transfer_at) ? 'submit_transferred_reports' : 'submit_whole_day')}</p>}
                    <p>{translation('after_submission')} <strong>{translation('read_only')}</strong></p>
                    <p>{translation('freezed')}</p>
                    <p>{translation(showSubmit.action === 'remove_transfer' ? 'cancel_submit_transfer_notice' : 'cancel_submit_notice')}</p>
                    {submitErrors.pending.length > 0 && <div><strong>{translation('pending_reports')}</strong><ul>{submitErrors.pending.map(r => <li key={r.id}>{[r.name, capitalize(r.day_time), r.shift_name].filter(Boolean).join(', ')}</li>)}</ul></div>}
                    {submitErrors.overdue.length > 0 && <div><strong>{translation('overdue_reports')}</strong><ul>{submitErrors.overdue.map(r => <li key={r.id}>{[r.name, capitalize(r.day_time), r.shift_name, r.check_before].filter(Boolean).join(', ')}</li>)}</ul></div>}
                    <div>
                    <div className='button-w-bl' onClick={async () => {
                        if (await changeBrief(b, showSubmit.action, {report_id: showSubmit.reportId})) setShowSubmit(null);
                    }}>{translation(showSubmit.action === 'remove_transfer' ? 'cancel_submit_transfer' : 'cancel_submit')}</div>
                    <div className={submitErrors.pending.length || submitErrors.overdue.length ? 'button-d-bl d' : 'button-d-bl'} onClick={() => {if (!submitErrors.pending.length && !submitErrors.overdue.length) submitBrief(b)}}>{translation('submit_brief')}</div>
                    </div>
                </div>
                </div>
            )}
            {handoffConfirm && handoffConfirm.briefId === b.id && (
                <div className='confirm'>
                <div>
                    <h1>{translation(handoffConfirm.reportsOnly ? 'transfer_reports' : handoffConfirm.isDirect ? 'transfer_shift' : 'handoff_daily_brief')}?</h1>
                    <p>{translation(handoffConfirm.reportsOnly ? 'transfer_reports_only' : handoffConfirm.isDirect ? 'transfer_immediate' : 'handoff_same_day')}</p>
                    <div>
                    <div className='button-w-bl' onClick={() => setHandoffConfirm(null)}>{translation('cancel')}</div>
                    <div className='button-d-bl' onClick={() => {
                        handoffBrief(
                        b,
                        handoffConfirm.isDirect ? 'direct_transfer' : 'request',
                        undefined,
                        handoffConfirm.shiftId,
                        undefined,
                        handoffConfirm.fromUserId,
                        handoffConfirm.newLeadId,
                        handoffConfirm.reason,
                        handoffConfirm.notes,
                        handoffConfirm.reportsOnly
                        );
                        setHandoffConfirm(null);
                    }}>{translation(handoffConfirm.isDirect ? 'confirm' : 'hand_off_this_brief')}</div>
                    </div>
                </div>
                </div>
            )}
            {showCallout && (
                <div className='confirm callout'>
                <div>
                    <h1>{translation('call_out_report')} "{reportToCallout?.name}"?</h1>
                    <p>{translation('assign_another')}</p>
                    <select className='input' style={{width: '50%', margin: '0 auto'}} id='new_holder_id'>
                    <option value="NULL">{translation('dont_assign')}</option>
                    {[true, false].map(local => (
                        <optgroup key={String(local)} label={translation(local ? 'department_employees' : 'other_employees')}>
                        {leads.filter(u => !u.archived && (u.permissions.update_brief || u.id === company?.main_admin_id)
                            && (u.department_id === b.department_id) === local)
                            .sort((a, b) => a.name.localeCompare(b.name)).map(u => (
                            <option value={u.id} key={u.id}>{u.name}</option>
                            ))}
                        </optgroup>
                    ))}
                    </select>
                    <div>
                    <div className='button-w-bl' onClick={() => {setShowCallout(false)}}>{translation('cancel')}</div>
                    <div className='button-d-bl' onClick={async () => {
                        const holder_id = (document.getElementById('new_holder_id') as HTMLSelectElement).value;
                        if (reportToCallout && await changeBrief(b, 'reassign', {
                        report_id: reportToCallout.id,
                        holder_id: holder_id === 'NULL' ? null : holder_id
                        })) setShowCallout(false);
                    }}>{translation('confirm')}</div>
                    </div>
                </div>
                </div>
            )}
            {invenassetStepModal && invenassetStepModal.brief.id === b.id && (
                <div className='confirm callout invenasset-steps-modal'>
                <div>
                    <h1>{translation('invenasset_complete_task')}</h1>
                    <p>{invenassetStepModal.report.name}</p>
                    <p style={{ fontSize: 13, color: '#667085' }}>{translation('invenasset_complete_description')}</p>
                    <div className='invenasset-steps-list'>
                    {(invenassetStepModal.report.external_payload?.steps ?? []).map((step, idx) => {
                        const sid = String(step.step_id);
                        const hasMeter = Number(step.meter_id) > 0;
                        return (
                        <div className='invenasset-step-item' key={`${sid}-${idx}`}>
                            <label className='invenasset-step-row'>
                            <input type='checkbox' checked readOnly />
                            <span>{idx + 1}. {step.text || step.meter_name}</span>
                            </label>
                            {hasMeter && (
                            <div className='invenasset-step-metric'>
                                <span>{step.meter_name || 'Metric'}:</span>
                                <input
                                type='number'
                                step='any'
                                className='input'
                                placeholder='Value'
                                value={invenassetStepModal.values[sid] ?? ''}
                                onChange={(e) => {
                                    const val = e.target.value;
                                    setInvenassetStepModal(prev => prev ? ({
                                    ...prev,
                                    values: { ...prev.values, [sid]: val },
                                    }) : null);
                                }}
                                />
                            </div>
                            )}
                        </div>
                        );
                    })}
                    </div>
                    <div>
                    <div className='button-w-bl' onClick={() => setInvenassetStepModal(null)}>{translation('cancel')}</div>
                    <div
                        className={savingReports.includes(invenassetStepModal.report.id) ? 'button-d-bl d' : 'button-d-bl'}
                        onClick={async () => {
                        if (savingReports.includes(invenassetStepModal.report.id)) return;
                        const modal = invenassetStepModal;
                        const steps = modal.report.external_payload?.steps ?? [];
                        const meterSteps = steps.filter(s => Number(s.meter_id) > 0);
                        for (const s of meterSteps) {
                            const val = (modal.values[String(s.step_id)] ?? '').trim();
                            if (!val || !Number.isFinite(Number(val))) {
                            toast.error(translation('invenasset_enter_all_metrics'));
                            return;
                            }
                        }
                        const summary = meterSteps
                            .map(s => `${s.meter_name || 'Metric'}: ${(modal.values[String(s.step_id)] ?? '').trim()}`)
                            .join(', ');
                        const ok = await changeBrief(modal.brief, 'complete', {
                            report_id: modal.report.id,
                            text: summary,
                            step_values: modal.values,
                        });
                        if (ok) setInvenassetStepModal(null);
                        }}
                    >{translation('invenasset_confirm_complete')}</div>
                    </div>
                </div>
                </div>
            )}
            </div>
            <div>
            <div style={{display: 'flex', justifyContent: 'left', gap: 32, width: '100%'}}>
            <div style={{flex: 1}}>
                <span>{translation('lead')}</span>
                {duties.map((d, i) => {
                let AB_name = "";
                try{
                    AB_name += d.name.split(" ")[0][0];
                    if (d.name.split(" ")[1]) AB_name += d.name.split(" ")[1][0];
                }catch{}
                return <div style={{display: 'flex', gap: 10, height: 25, marginBottom: i < duties.length - 1 ? 10 : 0}} key={d.user_id}>
                    <div className='user' style={{ backgroundColor: getColorsFromName(d.name).medium }}><div>{AB_name}</div></div>
                    <div>{d.name} - {b.department_name}</div>
                </div>;
                })}
            </div>
            <div>
                <span>{translation('duty_status')}</span>
                {duties.map((d, i) => {
                const reports = b.reports.filter(r => r.holder_id === d.user_id);
                const pending = b.handoffs.find(h => h.from_user_id === d.user_id);
                return <div key={d.user_id} style={{height: 25, marginBottom: i < duties.length - 1 ? 10 : 0, whiteSpace: 'nowrap'}}>
                    {d.ended_at ? translation('duty_transferred', {name: d.handed_to ?? ''})
                    : pending ? translation('duty_awaiting', {name: pending.to_name})
                    : !reports.length ? translation('duty_pending')
                    : reports.every(r => r.checked || r.transfer_at) ? translation('duty_completed') : translation('duty_in_progress')}
                </div>;
                })}
            </div>
            <div>
                <span>{translation('shift')}</span>
                {duties.map((d, i) => {
                const canEditDutyShift = !readOnly(b) && !d.ended_at && (manager || (!noAccessEditShort(b) && d.user_id === user.id));
                return <select key={d.user_id} style={{display: 'block', height: 25, marginBottom: i < duties.length - 1 ? 10 : 0}} className={(!canEditDutyShift ? 'shift-select d' : '') + (!d.shift ? 'pulse-shift' : '')} disabled={!canEditDutyShift} onChange={(e) => {changeShift(b, e.target.value, d.user_id)}} value={d.shift_id ?? ''}>
                    {shifts.map((s: Shift) => {
                    return (<option key={s.id} value={s.id}>{s.name}</option>)
                    })}
                </select>;
                })}
            </div>
            <div style={{width: 150}}>
                <span>{translation('personal_reports')}</span>
                {duties.map((d, i) => {
                const reports = b.reports.filter(r => r.holder_id === d.user_id);
                const done = reports.filter(r => r.checked || r.transfer_at).length;
                return <div key={d.user_id} style={{height: 25, marginBottom: i < duties.length - 1 ? 10 : 0}}>
                    <div style={{fontSize: 12, lineHeight: '18px'}}>{translation('personal_report_counts', {taken: reports.length, done})}</div>
                    <div className='progress-bar' style={{width: '100%', margin: 0}}>
                    <span style={{width: reports.length ? done / reports.length * 100 + '%' : '0%', backgroundColor: reports.length > 0 && done === reports.length ? '#059669' : undefined}}></span>
                    </div>
                </div>;
                })}
            </div>
            <div>
                <span>{translation('work_assignment')}</span>
                {duties.map((d, i) => {
                    const canEditDriving = !readOnly(b) && !d.ended_at && (manager || (!noAccessEdit(b) && d.user_id === user.id));
                    return (
                    <label key={d.user_id} style={{height: 25, marginBottom: i < duties.length - 1 ? 10 : 0}} className={(d.driving ? 'driving' : '') + (!canEditDriving ? ' d' : '')}>
                        <input
                        type="checkbox"
                        className={!canEditDriving ? "d" : ""}
                        disabled={!canEditDriving}
                        checked={d.driving}
                        onChange={(e) => changeDrivingStatus(b, e.target.checked, d.user_id)}
                        />
                        <div>{d.driving ? translation('driving') : translation('floor')}</div>
                    </label>
                    );
                })}
            </div>
            </div>
            {duties.length === 0 && (
                <div className='no-duty-block'>
                {translation('no_active_shifts')}
                </div>
            )}
            </div>
            <div style={{display: hasCoverage ? 'flex' : 'none', height: 'max-content', padding: '10px 0 15px', margin: '15px', border: '1px solid #c7d2fe'}}>
            {hasCoverage && (() => {
                const canAddCover = !readOnly(b) && (manager || !noAccessEdit(b)) && drivers.length > 0;
                return (
                <>
                    <div style={{height: hasCoverage ? 'max-content' : 0}} className={!canAddCover ? 'shift-select d' : ''} onClick={() => {if (canAddCover) setShowAddCover(true)}}>+ {translation('add_coverage')}</div>
                    {b.covered && b.covered.length > 0 && b.covered.map((route: Covered, route_i: number) => {
                    const driver_id = route.driver_id ?? (!b.is_department_journal ? b.lead_id : '');
                    const driver_name = route.driver_name ?? (!b.is_department_journal ? b.lead_name : '');
                    const canEditCover = !readOnly(b) && (manager || (!noAccessEdit(b) && driver_id === user.id));
                    return (
                    <div style={{height: hasCoverage ? 'max-content' : 0}} key={`${b.id}_route_${route_i}`}>
                        <div className={!canEditCover ? 'shift-select d' : ''} onClick={() => {if (canEditCover) removeCover(b, route.id)}}>
                        <input className={!canEditCover ? 'shift-select d' : ''} type="button" />
                        </div>
                        <div>
                        <span>{translation('driver')}</span>
                        <select value={driver_id} disabled className="d">
                            {driver_id && !drivers.some(d => d.user_id === driver_id) && <option value={driver_id} hidden>{driver_name}</option>}
                            {drivers.map(d => <option key={d.user_id} value={d.user_id}>{d.name}</option>)}
                        </select>
                        </div>
                        <div>
                        <span>{translation('covering_for')}</span>
                        <input type="text" className="d" placeholder={translation('drive_out')} value={route.covering_for} onChange={() => {}} disabled />
                        </div>
                        <div>
                        <span>{translation('route_zone')}</span>
                        <input type="text" className="d" placeholder={translation('route_zone')} value={route.route_zone} onChange={() => {}} disabled />
                        </div>
                        <div>
                        <span>{translation('van')}</span>
                        <input type="text" className="d" placeholder={translation('van')} value={route.van} onChange={() => {}} disabled />
                        </div>
                        <div>
                        <span>{translation('stops')}</span>
                        <input type="number" className="d" placeholder={translation('stops')} value={route.stops} onChange={() => {}} disabled />
                        </div>
                        <div>
                        <span>{translation('window')}</span>
                        <input type="text" className="d" placeholder={translation('window')} value={route.windows} onChange={() => {}} disabled />
                        </div>
                        <div>
                        <div className=''></div>
                        </div>
                    </div>);
                    })}
                    {savingCover === true && (<SmallLoader></SmallLoader>)}
                    {showAddCover ? (<div>
                    <div className={!canAddCover ? 'shift-select d' : ''} onClick={() => {if (canAddCover) setShowAddCover(false)}}>
                        <input type="button" />
                    </div>
                    <div>
                        <span>{translation('driver')}</span>
                        <select id={`${b.id}_driver`} defaultValue={drivers.some(d => d.user_id === user.id) ? user.id : drivers.length === 1 ? drivers[0].user_id : ''}>
                        <option value="" disabled>{translation('select_driver')}</option>
                        {drivers.map(d => <option key={d.user_id} value={d.user_id}>{d.name}</option>)}
                        </select>
                    </div>
                    <div>
                        <span>{translation('covering_for')}</span>
                        <input type="text" placeholder={translation('drive_out')} id={`${b.id}_covering_for`} />
                    </div>
                    <div>
                        <span>{translation('route_zone')}</span>
                        <input type="text" placeholder={translation('route_zone')} id={`${b.id}_route_zone`} />
                    </div>
                    <div>
                        <span>{translation('van')}</span>
                        <input type="text" placeholder={translation('van')} id={`${b.id}_van`} />
                    </div>
                    <div>
                        <span>{translation('stops')}</span>
                        <input type="number" placeholder={translation('stops')} id={`${b.id}_stops`} />
                    </div>
                    <div>
                        <span>{translation('window')}</span>
                        <input type="text" placeholder={translation('window')} id={`${b.id}_window`} />
                    </div>
                    <div>
                        <span></span>
                        <div className={!canAddCover ? 'button-d-bl-sm d' : 'button-d-bl-sm'} onClick={() => {
                        if (!canAddCover) return;
                        const newRoute = [...(b?.covered ?? []), {
                            id: safeUUID(),
                            driver_id: (document.getElementById(`${b.id}_driver`) as HTMLSelectElement)?.value || '',
                            covering_for: (document.getElementById(`${b.id}_covering_for`) as HTMLTextAreaElement)?.value || '',
                            route_zone: (document.getElementById(`${b.id}_route_zone`) as HTMLTextAreaElement)?.value || '',
                            van: (document.getElementById(`${b.id}_van`) as HTMLTextAreaElement)?.value || '',
                            stops: Number((document.getElementById(`${b.id}_stops`) as HTMLTextAreaElement)?.value) || 0,
                            windows: (document.getElementById(`${b.id}_window`) as HTMLTextAreaElement)?.value || '',
                        }];
                        addCover(b, newRoute);
                        }}>{translation('add')}</div>
                    </div>
                    </div>) : (<h3>{b?.covered.length === 0 ? translation('no_coverage_yet') : ""}</h3>)}
                </>
                );
            })()}
            </div>
            {(() => {
            const myHandoffs = !readOnly(b) ? b.handoffs.filter(h => h.to_user_id === user.id) : [];
            const closedHandoffBanner = !readOnly(b) && b.closed_handoff && !duties.some(d => d.user_id === user.id && !d.ended_at) ? (
                <div style={{margin: '0 20px 16px', padding: '12px 16px', borderRadius: 8, backgroundColor: '#FEF3C7', border: '1px solid #F59E0B', color: '#92400E', fontSize: 14, fontWeight: 500}}>
                {b.closed_handoff.transferred_by
                    ? translation('shift_closed_by_manager', {by: b.closed_handoff.transferred_by, to: b.closed_handoff.to_name})
                    : translation('shift_closed_handoff', {to: b.closed_handoff.to_name})}
                </div>
            ) : null;
            if (myHandoffs.length > 0) {
                return (
                <>
                    {closedHandoffBanner}
                    <div style={{padding: '0 20px 20px', display: 'flex', flexDirection: 'column', gap: 10}}>
                    {myHandoffs.map(h => {
                        const senderReports = b.reports.filter(r => r.holder_id === h.from_user_id && !r.transfer_at);
                        const senderDone = senderReports.filter(r => r.checked).length;
                        const defaultShift = String(h.from_shift_id ?? duties.find(d => d.user_id === h.from_user_id)?.shift_id ?? "");
                        return (
                        <div key={h.id} style={{display: 'flex', flexDirection: 'column', gap: 10}}>
                            <div style={{fontSize: 14, fontWeight: 500, color: '#101828'}}>
                            {translation('handoff_review', {name: h.from_name, done: senderDone, taken: senderReports.length})}
                            </div>
                            {h.reason && <div style={{fontSize: 13, color: '#667085'}}><strong>{translation('reason')}: </strong>{h.reason}</div>}
                            {h.notes && <div style={{fontSize: 13, color: '#667085', whiteSpace: 'pre-wrap'}}><strong>{translation('notes')}: </strong>{h.notes}</div>}
                            <div style={{display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10}}>
                            <div className='button-d-bl' onClick={() => {
                                setPendingHandoff({brief: b, handoff: h});
                                setSelectedShift(defaultShift);
                                setShowSelectShift(true);
                            }}>{translation('accept_handoff')}</div>
                            <div className='button-w-bl' onClick={() => {
                                setDecliningHandoff({brief: b, handoff: h});
                                setDeclineReason("");
                            }}>{translation('decline_handoff')}</div>
                            </div>
                        </div>
                        );
                    })}
                    </div>
                </>
                );
            }
            if (canStart && !duties.some(d => d.user_id === user.id && !d.ended_at)) {
                return (
                <>
                    {closedHandoffBanner}
                    <div style={{padding: '0 20px 20px', display: 'flex', justifyContent: 'flex-end'}}>
                    <div className='button-d-bl' onClick={() => {setPendingHandoff(null); setSelectedShift(""); setShowSelectShift(true)}}>{translation('start_duty')}</div>
                    </div>
                </>
                );
            }
            return closedHandoffBanner;
            })()}
        </div>
        <div className='reports'>
            <div className='flex'>{translation('reports_of_department')} "{b.department_name}": <span>{b.reports.filter((r: Report) => (r.checked || r.transfer_at) && (filters.user_id === '' || filters.user_id === r.holder_id)).length} of {b.reports.filter((r: Report) => filters.user_id === '' || filters.user_id === r.holder_id).length} {translation('reviewed')} ({translation('yours')} {b.reports.filter((r: Report) => r.holder_id === user.id && (r.checked || r.transfer_at)).length} / {b.reports.filter((r: Report) => r.holder_id === user.id).length})</span>
            <div className='flex ms-auto gap-2 fs-8'>
            <select className='input' value={filters.user_id} onChange={(e) => {setFilters(prev => {return {...prev, user_id: e.target.value}})}}>
                <option value="">All Employees</option>
                {leads.sort((a: User, b: User) => a.name.localeCompare(b.name)).filter((a: User) => a.department_id === b.department_id || b.reports.find((report_local: Report) => report_local.holder_id === a.id)).map((user: User) => {
                if (user.archived !== true)
                return (
                    <option key={`daily-brief-filters-sort-user-${user.id}`} value={user.id}>{user.name}</option>
                )})}
            </select>
            <select className='input' value={filters.day_time} onChange={(e) => {setFilters(prev => {return {...prev, day_time: e.target.value}})}}>
                <option value="">Any Day Time</option>
                <option value="Ongoing">Ongoing</option>
                <option value="Opening">Opening</option>
                <option value="Midday">Midday</option>
                <option value="Closing">Closing</option>
            </select>
            </div>
            </div>
            <div>
            <div className='progress-bar'>
                <span style={{width: b.reports.length === 0 ? '100%' : b.reports.filter(r => r.checked || r.transfer_at).length / b.reports.length * 100 + "%"}}></span>
            </div>
            {reports_sorted.filter((r: Report) => !r.holder_id && (filters.user_id === '') && (filters.day_time === '' || filters.day_time.toLowerCase() === r.day_time.toLowerCase())).map(
                (r: Report, i: number) => (
                <div {...getReportDeadlineProps(r, b.date, i === 0 ? 'report reports-to-assign' : 'report')} key={`${r.id}+${crypto.randomUUID()}`}>
                    <div></div>
                    {renderReportTitle(r, b)}
                    <div>
                    <div>{capitalize(r.day_time)}</div>
                    {r.shift_name && <div style={{fontSize: 10}}>{r.shift_name}</div>}
                    {r.check_before && (<div style={{ fontSize: 10, fontWeight: 600, lineHeight: 1.2 }}>{translation('check_before')}: {r.check_before}</div>)}
                    </div>
                    <div>{renderReportSource(r)}</div>
                    <div>{translation('assignee')}: <div className=''>{leads.find((lead: User) => lead.id === r.holder_id)?.name ?? '-'}</div></div>
                    <div style={{color: '#000000', fontSize: 14, fontFamily: 'inherit'}}>{getReportMetricLabel(r)}</div>
                    {renderReportActions(r, b)}
                    {renderReportStatus(r, b)}
                    <div className={r.checked || r.transfer_at || noAccessEdit(b) || (!manager && user.department_id !== b.department_id) ? 'button-d-bl-sm d' : 'button-d-bl-sm'} onClick={() => {if (!r.checked && !r.transfer_at && !noAccessEdit(b) && (manager || user.department_id === b.department_id)) updateReports(b, {...r, holder_id: user.id}, r.checked)}}>{translation('take')}</div>

                </div>)
            )}
            {reports_sorted.filter((r: Report) => r.holder_id === user.id && (filters.user_id === '' || filters.user_id === r.holder_id) && (filters.day_time === '' || filters.day_time.toLowerCase() === r.day_time.toLowerCase())).map(
                (r: Report, i: number) => (
                <div {...getReportDeadlineProps(r, b.date, i === 0 ? 'report border-top reports-you-took' : 'report')} key={`${r.id}_${crypto.randomUUID()}`}>
                    <input className={savingReports.includes(r.id) || noAccessReport(b, r) ? 'd' : ''} disabled={savingReports.includes(r.id) || noAccessReport(b, r)} type='checkbox' checked={r.checked} onChange={() => {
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
                        toast.error(translation('input_report_value_first'));
                        return;
                    }
                    updateReports(b, r, !r.checked);
                    }} />
                    {renderReportTitle(r, b)}
                    <div>
                    <div>{capitalize(r.day_time)}</div>
                    {r.shift_name && <div style={{fontSize: 10}}>{r.shift_name}</div>}
                    {r.check_before && (<div style={{ fontSize: 10, fontWeight: 600, lineHeight: 1.2 }}>{translation('check_before')}: {r.check_before}</div>)}
                    </div>
                    <div>{renderReportSource(r)}</div>
                    <div>{translation('assignee')}: <div className='green' style={{display: 'flex', gap: '5px'}}><UserCircle user_name={leads.find((lead: User) => lead.id === r.holder_id)?.name || 'A'} size={15}></UserCircle><span>{leads.find((lead: User) => lead.id === r.holder_id)?.name} (You)</span></div></div>
                    <div style={{ display: 'flex', flexDirection: 'column', color: '#000000', fontSize: 14, fontFamily: 'inherit' }}>
                    <div className="flex" style={{ gap: 5, marginBottom: 5 }}>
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
                                let start_value = e.target.value;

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

                            <img src={`/api/blob_image?pathname=${r.text.slice(57)}`}  alt='Image' className='input' />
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
                    {r.checked && r.external_source === 'invenasset' && r.metric === 'No Metric' && r.text && (
                        <strong>{r.text}</strong>
                    )}
                    
                </div>
                    {renderReportActions(r, b)}

                    {renderReportStatus(r, b)}
                    <div className={r.checked || noAccessReport(b, r) ? 'button-d-bl-sm d' : 'button-d-bl-sm'}
                    onClick={() => {if (!r.checked && !noAccessReport(b, r) ) updateReports(b, {...r, holder_id: null}, r.checked)}}
                    >{translation('withdraw')}</div>
                </div>)
            )}
            {reports_sorted.filter((r: Report) => r.holder_id && r.holder_id !== user.id && (filters.user_id === '' || filters.user_id === r.holder_id) && (filters.day_time === '' || filters.day_time.toLowerCase() === r.day_time.toLowerCase())).map(
                (r: Report, i: number) => (
                <div {...getReportDeadlineProps(r, b.date, i === 0 ? 'report border-top reports-other-users-took' : 'report')} key={`${r.id}-${crypto.randomUUID()}`}>
                    <div></div>
                    {renderReportTitle(r, b)}
                    <div>
                    <div>{capitalize(r.day_time)}</div>
                    {r.shift_name && <div style={{fontSize: 10}}>{r.shift_name}</div>}
                    {r.check_before && (<div style={{ fontSize: 10, fontWeight: 600, lineHeight: 1.2 }}>{translation('check_before')}: {r.check_before}</div>)}
                    </div>
                    <div>{renderReportSource(r)}</div>
                    <div>{translation('assignee')}: <div className='' style={{display: 'flex', gap: '5px'}}><UserCircle user_name={leads.find((lead: User) => lead.id === r.holder_id)?.name || 'A'} size={15}></UserCircle><span>{leads.find((lead: User) => lead.id === r.holder_id)?.name}</span></div></div>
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
                    {renderReportStatus(r, b)}
                    {
                    manager && !readOnly(b) && !r.checked && !r.transfer_at ? (
                        <div className={readOnly(b) ? 'button-d-bl-sm d' : 'button-d-bl-sm'}
                        onClick={() => {if (!readOnly(b)) {setReportToCallout({...r}); setShowCallout(true); }}}
                        >{translation('call-out')}</div>
                    ) : (<div></div>)
                    }
                </div>)
            )}
            </div>
        </div>

        <div style={{ display: 'flex', gap: 10 }}>
            <div className="findings">
            <div>
                <h1>{translation('findings')}:</h1>
                <div className={(!manager && noAccessEdit(b)) || readOnly(b) ? 'd' : ''} onClick={() => {if ((manager || !noAccessEdit(b)) && !readOnly(b)) setShowAddFinding(true)}}>+ {translation('add_finding')}</div>
            </div>
            <div>{b.findings && b.findings?.length > 0 ? b.findings.map(f => {
                const authorName = (f.user_id && leads.find((u: User) => u.id === f.user_id)?.name)
                || (!b.is_department_journal ? (leads.find((u: User) => u.id === b.lead_id)?.name || b.lead_name) : '');
                const assigneeName = f.assigned_to_user_id ? leads.find((u: User) => u.id === f.assigned_to_user_id)?.name : '';
                const userLabel = authorName && assigneeName && assigneeName !== authorName
                ? `${authorName} → ${assigneeName}`
                : (authorName || assigneeName || '');
                const supplyRequests = f.invenasset?.target === 'supply' && Array.isArray(f.invenasset.requests)
                ? f.invenasset.requests
                : [];
                const supplyAutoSummary = f.invenasset?.target === 'supply'
                ? `${f.invenasset.warehouse_name ? `${f.invenasset.warehouse_name}: ` : ''}${supplyRequests.map(rq => `${rq.product_name} (${rq.qty}${rq.unit ? ` ${rq.unit}` : ''})`).join(', ')}`
                : '';
                const showFindingText = !f.invenasset || f.invenasset.target !== 'supply'
                || (Boolean(f.description?.trim()) && f.description.trim() !== supplyAutoSummary.trim());
                return (
                <div key={`finding_div_${f.id}`} id={`finding_div_${f.id}`} className={`finding ${f.type}-container`}>
                    <div style={{ flex: 1, minWidth: 0, paddingRight: 12 }}>
                    <div className={f.type}>{f.type}</div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        {showFindingText && <div>{f.description}</div>}
                        {showFindingText && f.photo && f.photo.length > 0 && <div>
                        <Gallery imgsURLs={f.photo} canDelete={false}></Gallery>
                        </div>}
                        {f.invenasset && (
                        f.invenasset.target === 'supply' ? (
                            <>
                            <div style={{ fontSize: 12, color: '#6B7280' }}>
                                InvenAsset · {translation('invenasset_target_supply')}
                                {f.invenasset.warehouse_name ? ` · ${f.invenasset.warehouse_name}` : ''}
                                {' · '}
                                {translation(f.invenasset.status === 'Ordered' ? 'invenasset_supply_ordered' : 'invenasset_supply_requested')}
                                {f.invenasset.resolved_at && ` · ${new Date(f.invenasset.resolved_at).toLocaleString(locale, {timeZone: timezone})}`}
                            </div>
                            {supplyRequests.map(rq => (
                                <div key={rq.request_id} style={{ fontSize: 13, color: '#374151' }}>
                                • {rq.product_name} — {rq.qty} {(rq.unit || '').trim() || 'pcs'}
                                </div>
                            ))}
                            </>
                        ) : (
                            <div style={{ fontSize: 12, color: '#6B7280' }}>
                            InvenAsset · {f.invenasset.equipment_name} · {translation(f.invenasset.status === 'Resolved' ? 'invenasset_resolved' : 'invenasset_open')}
                            {f.invenasset.resolved_at && ` · ${new Date(f.invenasset.resolved_at).toLocaleString(locale, {timeZone: timezone})}`}
                            </div>
                        )
                        )}
                    </div>
                    </div>
                    <div>{[userLabel, f.created_at && briefTime.format(new Date(f.created_at))].filter(Boolean).join(', ')}</div>
                </div>
                );
            }) : (<h3>{!showAddFinding ? translation('no_findings_yet') : ''}</h3>)}
                {showAddFinding && <div className='add-finding' id='add-finding'>
                <div>
                    <span>{translation('choose_status')}</span>
                    <select disabled={(!manager && noAccessEdit(b)) || readOnly(b)} id={`new_f_type_${b.id}`}>
                    <option value='high'>{translation('high')}</option>
                    <option value='moderate'>{translation('moderate')}</option>
                    <option value='info'>{translation('info')}</option>
                    </select>
                </div>
                {invenassetConnected && <div>
                    <span>{translation('invenasset_target')}</span>
                    <select
                    disabled={(!manager && noAccessEdit(b)) || readOnly(b)}
                    value={invenassetTarget}
                    onChange={e => {
                        const next = e.target.value as '' | 'equipment' | 'supply';
                        setInvenassetTarget(next);
                        if (next === 'equipment' || next === 'supply') setSendFindingToTracker(true);
                    }}
                    >
                    <option value="">{translation('invenasset_target_none')}</option>
                    <option value="equipment">{translation('invenasset_target_equipment')}</option>
                    <option value="supply">{translation('invenasset_target_supply')}</option>
                    </select>
                </div>}
                <div>
                    <span>{isInvenassetSupply ? translation('invenasset_supply_note') : translation('write_description')}</span>
                    <div className="finding-description-wrapper">
                    <textarea
                        ref={findingTextareaRef}
                        disabled={(!manager && noAccessEdit(b)) || readOnly(b)}
                        id={`new_f_name_${b.id}`}
                        placeholder={translation('anything_the_next_lead_needs_to_know')}
                        value={findingText}
                        onChange={e => {
                        const newText = e.target.value;

                        setFindingText(newText);
                        setFindingCursor(e.target.selectionStart);

                        setMentionedUsers(
                            leads
                            .filter(u => !u.archived && newText.includes(`@${u.name}`))
                            .map(u => u.id)
                        );
                        }}
                        onClick={e => setFindingCursor(e.currentTarget.selectionStart)}
                        onKeyUp={e => setFindingCursor(e.currentTarget.selectionStart)}
                        onSelect={e => setFindingCursor(e.currentTarget.selectionStart)}
                        onFocus={() => setFindingFocused(true)}
                        onBlur={() => setFindingFocused(false)}
                    />

                    <MentionsHelper
                        users={leads.filter(u => !u.archived)}
                        isFocused={findingFocused}
                        value={findingText}
                        cursorPosition={findingCursor}
                        onSelect={(selectedUser, start, end) => {
                        const mention = `@${selectedUser.name} `;

                        const newText =
                            findingText.slice(0, start) +
                            mention +
                            findingText.slice(end);

                        const newCursor = start + mention.length;

                        setFindingText(newText);
                        setFindingCursor(newCursor);

                        setMentionedUsers(prev =>
                            prev.includes(selectedUser.id)
                            ? prev
                            : [...prev, selectedUser.id]
                        );

                        requestAnimationFrame(() => {
                            findingTextareaRef.current?.focus();
                            findingTextareaRef.current?.setSelectionRange(
                            newCursor,
                            newCursor
                            );
                        });
                        }}
                    />
                    <div className="flex gap-1 h-[55px]">
                        <ImageUploader send_url_to={(url) => {setFindingPhotos(prev => [...prev, url])}}></ImageUploader>
                        <Gallery imgsURLs={findingPhotos} setImgsURLs={setFindingPhotos}></Gallery>
                    </div>

                    </div>
                </div>
                {sendFindingToTracker && (
                    <>
                    {!isInvenassetEquipment && !isInvenassetSupply && <div>
                        <span>{translation('category')}</span>
                        <select disabled={(!manager && noAccessEdit(b)) || readOnly(b)} id={`new_f_category_${b.id}`} value={findingCategory} onChange={e => setFindingCategory(e.target.value)}>
                        {visibleFindingCategories.map((c: IdName) => (
                            <option key={c.id} value={c.name}>{c.name}</option>
                        ))}
                        </select>
                    </div>}
                    {isInvenassetSupply && (
                        <div>
                        {invenassetSupplyLoading && <SmallLoader />}
                        {invenassetSupplyError && <div>{translation('errors.' + invenassetSupplyError)}</div>}
                        {!invenassetSupplyLoading && invenassetSupplyOptions && !invenassetSupplyError && (
                            <InvenassetSupplyPicker
                            warehouses={invenassetSupplyOptions.warehouses || []}
                            products={invenassetSupplyOptions.products || []}
                            warehouseId={invenassetSupplyWarehouse}
                            onWarehouseChange={setInvenassetSupplyWarehouse}
                            items={invenassetSupplyItems}
                            onItemsChange={setInvenassetSupplyItems}
                            disabled={(!manager && noAccessEdit(b)) || readOnly(b)}
                            />
                        )}
                        </div>
                    )}
                    {isInvenassetEquipment && <>
                        {invenassetLoading && <SmallLoader />}
                        {invenassetError && <div>{translation('errors.' + invenassetError)}</div>}
                        {!invenassetLoading && invenassetOptions && !invenassetError && <>
                        <div style={{ flexDirection: 'row', gap: 10 }}>
                            <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 }}>
                            <span style={{ fontSize: 12, color: '#9CA3AF', marginBottom: 5 }}>{translation('invenasset_equipment')}</span>
                            <select disabled={(!manager && noAccessEdit(b)) || readOnly(b)} value={invenassetEquipment} onChange={e => setInvenassetEquipment(e.target.value)}>
                                <option value="">{translation('invenasset_choose_equipment')}</option>
                                {invenassetOptions.equipments.map(e => <option key={e.id} value={e.id}>{[e.name, e.custom_id, e.warehouse].filter(Boolean).join(' · ')}</option>)}
                            </select>
                            </div>
                            <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 }}>
                            <span style={{ fontSize: 12, color: '#9CA3AF', marginBottom: 5 }}>{translation('invenasset_issue_type')}</span>
                            <select disabled={(!manager && noAccessEdit(b)) || readOnly(b)} value={invenassetType} onChange={e => setInvenassetType(e.target.value)}>
                                {invenassetOptions.issue_types.map(t => <option key={t.id} value={t.id}>{locale === 'es' ? t.name_es : t.name}</option>)}
                            </select>
                            </div>
                        </div>
                        <div>
                            <span>{translation('assignee')}{invenassetOptions.assignees.find(a => String(a.id) === invenassetAssignee)?.matched ? ` · ✓ ${translation('invenasset_matched_user')}` : ''}</span>
                            <select disabled={(!manager && noAccessEdit(b)) || readOnly(b)} value={invenassetAssignee} onChange={e => setInvenassetAssignee(e.target.value)}>
                            <option value="">{translation('dont_assign')}</option>
                            {invenassetOptions.assignees.map(a => <option key={a.id} value={a.id}>{a.matched ? `✓ ${a.name}` : a.name}</option>)}
                            </select>
                        </div>
                        </>}
                    </>}
                    {!isInvenassetEquipment && !isInvenassetSupply && <div>
                        <span>{translation('assignee')}</span>
                        <select disabled={(!manager && noAccessEdit(b)) || readOnly(b)} id={`new_f_assignee_${b.id}`} defaultValue={user.id}>
                        <option value="">{translation('dont_assign')}</option>
                        <optgroup label={translation('department_employees')}>
                            {leads.filter(u => !u.archived && u.department_id === b.department_id).map(u => (
                            <option key={u.id} value={u.id}>{u.name}</option>
                            ))}
                        </optgroup>
                        <optgroup label={translation('other_employees')}>
                            {leads.filter(u => !u.archived && u.department_id !== b.department_id).map(u => (
                            <option key={u.id} value={u.id}>{u.department ? `${u.name} - ${u.department}` : u.name}</option>
                            ))}
                        </optgroup>
                        </select>
                    </div>}
                    </>
                )}
                <div>
                    <label className='send-to-action-tracker'>
                    <span>{translation('send_to_action_tracker')}</span>
                    <input type="checkbox" id="send-to-action-tracker" disabled={savingFinding} checked={sendFindingToTracker} onChange={(e) => { setSendFindingToTracker(e.target.checked); if (!e.target.checked) setInvenassetTarget(''); }} />
                    </label>
                    <div className={savingFinding ? 'cancel d' : 'cancel'} onClick={() => {if (savingFinding) return; setShowAddFinding(false); setSendFindingToTracker(false); setInvenassetTarget(''); findingDraftId.current = null; setFindingCategory(visibleFindingCategories[0]?.name ?? ''); setInvenassetEquipment(''); setInvenassetType('11'); setInvenassetAssignee(''); setInvenassetSupplyItems([]); setInvenassetSupplyError(''); setFindingText(''); setFindingCursor(0); setMentionedUsers([]); setFindingFocused(false);}}>{translation('cancel')}</div>
                    {(() => {
                    const isAddFindingDisabled = savingFinding || (!manager && noAccessEdit(b)) || readOnly(b) || (isInvenassetEquipment && (invenassetLoading || !!invenassetError || !invenassetOptions || !invenassetEquipment)) || (isInvenassetSupply && (invenassetSupplyLoading || !!invenassetSupplyError || !invenassetSupplyOptions || !invenassetSupplyWarehouse || !invenassetSupplyItems.some(it => it.product_id > 0 && (Number(it.qty) || 0) > 0)));
                    return (
                        <button
                        type="button"
                        className={isAddFindingDisabled ? 'button-d-bl-sm d' : 'button-d-bl-sm'}
                        disabled={isAddFindingDisabled}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                        onClick={() => {
                            if (isAddFindingDisabled) return;
                            const selectedInvenassetAssignee = invenassetOptions?.assignees.find(a => String(a.id) === invenassetAssignee);
                            addFinding(b, {
                            type: (document.getElementById(`new_f_type_${b.id}`) as HTMLSelectElement)?.value || '',
                            description: findingText,
                            send_to_action_tracker: sendFindingToTracker,
                            category: sendFindingToTracker ? ((isInvenassetEquipment || isInvenassetSupply) ? 'Invenasset' : findingCategory) : undefined,
                            assigned_to_user_id: sendFindingToTracker && !isInvenassetSupply
                                ? (isInvenassetEquipment
                                ? (selectedInvenassetAssignee?.daily_brief_user_id ?? null)
                                : ((document.getElementById(`new_f_assignee_${b.id}`) as HTMLSelectElement)?.value || null))
                                : undefined,
                            invenasset: isInvenassetEquipment ? {
                                equipment: Number(invenassetEquipment), type: Number(invenassetType), assignee: invenassetAssignee,
                                equipment_name: invenassetOptions?.equipments.find(e => e.id === Number(invenassetEquipment))?.name,
                            } : (isInvenassetSupply ? {
                                target: 'supply',
                                warehouse_id: Number(invenassetSupplyWarehouse),
                                warehouse_name: invenassetSupplyOptions?.warehouses.find(w => String(w.id) === invenassetSupplyWarehouse)?.name || '',
                                items: invenassetSupplyItems
                                .map(it => ({ product_id: it.product_id, qty: Number(it.qty) }))
                                .filter(it => it.product_id > 0 && it.qty > 0),
                            } : undefined),
                            photo: findingPhotos ?? [],
                            });
                        }}
                        >
                        {savingFinding && <span className="spinner-border" role="status" style={{ width: 14, height: 14, borderWidth: 2 }} />}
                        {translation('add_finding')}
                        </button>
                    );
                    })()}
                </div>
                </div>}
            </div>
            </div>
            <div className='tasks'>
            <div>
                <h1>{translation('tasks')}:</h1>
                <div className={(!manager && noAccessEdit(b)) || readOnly(b) ? 'd' : ''} onClick={() => {if((manager || !noAccessEdit(b)) && !readOnly(b)) setShowAddTask(true)}}>+ {translation('add_task')}</div>
            </div>
            <div>
                {b.tasks && b.tasks?.length > 0 ? b.tasks.map(t => (
                <label key={`task_label_${t.id || safeUUID()}`} id={`task_label_${t.id || safeUUID()}`} className={(!manager && noAccessEdit(b)) || readOnly(b) ? 'task d' : 'task'}>
                    <input key={`${t.id}-task-input`} type='checkbox' checked={t.checked ?? false} disabled={(!manager && noAccessEdit(b)) || readOnly(b)} onChange={() => { if ((manager || !noAccessEdit(b)) && !readOnly(b)) changeTask(b, {
                        ...t,
                        checked: !(t.checked ?? false),
                        });
                    }}/>
                    <div data-img={t.roll_to_next_brief === true ? "roll-next-brief" : "do-not-roll-next-brief"} className={(!manager && noAccessEdit(b)) || readOnly(b) ? 'd' : ''} onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if ((manager || !noAccessEdit(b)) && !readOnly(b)) changeTask(b, {
                        ...t,
                        roll_to_next_brief: !t.roll_to_next_brief
                    });
                    }}></div>
                    <div key={`${t.id}-task-text`}>{t.text}</div>
                    <div key={`${t.id}-task-type`}>{t.task_type}</div>
                </label>)) : (<h3>{!showAddTask ? translation('no_tasks_yet') : ""}</h3>)
                }
            </div>
            {showAddTask && (<div className='add-task'>
                <div className='cancel' onClick={() => {setShowAddTask(false)}}></div>
                <div>
                    <span>{translation('task_name')}</span>
                    <input disabled={(!manager && noAccessEdit(b)) || readOnly(b)} id={`new_t_name_${b.id}`} type='text' placeholder={translation('task_description')} />
                </div>
                <div>
                    <span>{translation('action')}</span>
                    <select disabled={(!manager && noAccessEdit(b)) || readOnly(b)} id={`new_t_type_${b.id}`}>
                    <option value='Report follow-up'>{translation('report_follow_up')}</option>
                    <option value='Site visit'>{translation('site_visit')}</option>
                    <option value='Shop / vehicle'>{translation('shop_vehicle')}</option>
                    <option value='Admin'>{translation('admin')}</option>
                    <option value='Other'>{translation('other')}</option>
                    </select>
                </div>
                <input disabled={(!manager && noAccessEdit(b)) || readOnly(b)} type="button" value="Add" className='button-d-bl-sm' onClick={() => {
                    const custom_id = safeUUID();
                    addTask(b, {
                    id: custom_id,
                    custom_id: custom_id,
                    task_type: (document.getElementById(`new_t_type_${b.id}`) as HTMLTextAreaElement)?.value || '',
                    text: (document.getElementById(`new_t_name_${b.id}`) as HTMLTextAreaElement)?.value || '',
                    });
                }}/>

                </div>
            )}
            {showAddShift && (
                <div className="confirm add-shift">
                <div>
                    <h1>{translation('addTitle')}</h1>

                    <div>
                    <div>
                        <span>{translation('from')}</span>
                        <input
                        type="time"
                        className="input"
                        value={shiftFrom}
                        onChange={(e) => setShiftFrom(e.target.value)}
                        required
                        />
                    </div>

                    <div>
                        <span>{translation('to')}</span>
                        <input
                        type="time"
                        className="input"
                        value={shiftTo}
                        onChange={(e) => setShiftTo(e.target.value)}
                        required
                        />
                    </div>
                    </div>
                    <div>
                    <div
                        className="button-w-bl"
                        onClick={() => setShowAddShift(false)}
                    >
                        {translation('cancel')}
                    </div>

                    <div
                        className="button-d-bl"
                        onClick={() => {
                        addShift();
                        }}
                    >
                        {translation('confirm')}
                    </div>
                    </div>
                </div>
                </div>
            )}
            </div>
        </div>
        {(manager || (user.permissions.update_brief && user.permissions.handoff_brief)) && (() => {
            const dutyUserIds = b.duties.filter(d => !d.ended_at).map(d => d.user_id);
            const reportUserIds = b.reports.filter(r => r.holder_id && !r.checked && !r.transfer_at).map(r => r.holder_id as string);
            const userOnDuty = b.duties.some(d => d.user_id === user.id && !d.ended_at);
            const candidateIds = Array.from(new Set([
            ...(userOnDuty || reportUserIds.includes(user.id) ? [user.id] : []),
            ...dutyUserIds,
            ...reportUserIds
            ]));
            if (candidateIds.length === 0) candidateIds.push(user.id);

            const currentFromId = handoffFrom[b.id] || (candidateIds.includes(user.id) ? user.id : candidateIds[0] || user.id);
            const isSenderOnDuty = b.duties.some(d => d.user_id === currentFromId && !d.ended_at);
            const isDirect = manager && (currentFromId !== user.id || !isSenderOnDuty);

            return (
            <div className="handoff">
                <h1>{translation('handoff')}:</h1>
                <div>
                <div>
                    {manager && (
                    <div>
                        <span>{translation('transfer_from')}</span>
                        <select
                        id={`handoff_from_${b.id}`}
                        className={noAccessHandoff(b) ? 'd' : ''}
                        disabled={noAccessHandoff(b)}
                        value={currentFromId}
                        onChange={(e) => setHandoffFrom(prev => ({...prev, [b.id]: e.target.value}))}
                        >
                        {candidateIds.map(uid => {
                            const u = leads.find(l => l.id === uid) || (uid === user.id ? user : null);
                            const name = u?.name || uid;
                            const count = b.reports.filter(r => r.holder_id === uid && !r.checked && !r.transfer_at).length;
                            return (
                            <option value={uid} key={uid}>
                                {uid === user.id ? `${name} (${translation('myself')})` : `${name} (${count} reports)`}
                            </option>
                            );
                        })}
                        </select>
                    </div>
                    )}
                    {(() => {
                    const eligibleRecipients = leads.filter(u => !u.archived && u.id !== currentFromId && (u.id === company?.main_admin_id
                        || u.permissions.reasign_reports || (u.permissions.update_brief
                        && (u.permissions.handoff_brief || u.permissions.see_all_briefs))));
                    const defaultRecipient = eligibleRecipients.filter(u => u.department_id === b.department_id).sort((a, b) => a.name.localeCompare(b.name))[0]
                        || eligibleRecipients.sort((a, b) => a.name.localeCompare(b.name))[0];
                    const currentToId = handoffTo[b.id] || defaultRecipient?.id || '';
                    const isRecipientOnDuty = b.duties.some(d => d.user_id === currentToId && !d.ended_at);
                    const isHandoffDisabled = noAccessHandoff(b) || (isDirect && !isRecipientOnDuty && !handoffShift[b.id]);

                    return (
                        <>
                        <div>
                            <span>{translation('recipient')}</span>
                            <select
                            id={`handoff_to_${b.id}`}
                            className={noAccessHandoff(b) ? 'd' : ''}
                            disabled={noAccessHandoff(b)}
                            value={currentToId}
                            onChange={(e) => setHandoffTo(prev => ({...prev, [b.id]: e.target.value}))}
                            >
                            {[true, false].map(local => {
                                const group = eligibleRecipients
                                .filter(u => (u.department_id === b.department_id) === local)
                                .sort((a, b) => a.name.localeCompare(b.name));
                                if (!group.length) return null;
                                return (
                                <optgroup key={String(local)} label={translation(local ? 'department_employees' : 'other_employees')}>
                                    {group.map(u => <option value={u.id} key={u.id}>{u.name}</option>)}
                                </optgroup>
                                );
                            })}
                            </select>
                        </div>
                        {isDirect && (
                            <div>
                            <span>{translation('shift')}</span>
                            <select
                                id={`handoff_shift_${b.id}`}
                                className={noAccessHandoff(b) ? 'd' : ''}
                                disabled={noAccessHandoff(b)}
                                value={handoffShift[b.id] ?? ''}
                                onChange={(e) => setHandoffShift(prev => ({...prev, [b.id]: e.target.value}))}
                            >
                                <option value="">{translation(!isSenderOnDuty && !isRecipientOnDuty ? 'do_not_start_duty' : isRecipientOnDuty ? 'select_shift_optional' : 'select_shift')}</option>
                                {shifts.filter(s => !s.archived).map(s => (
                                <option key={s.id} value={s.id}>{s.name}</option>
                                ))}
                            </select>
                            </div>
                        )}
                        <div>
                            <span>{translation('reason')}</span>
                            <input className={noAccessHandoff(b) ? 'd' : ''} id={`handoff_reason_${b.id}`} disabled={noAccessHandoff(b)} type='text' placeholder={translation('reason')}></input>
                        </div>
                        </>
                    );
                    })()}
                </div>
                <div>
                    <span>{translation('notes')}</span>
                    <textarea className={noAccessHandoff(b) ? 'd' : ''} disabled={noAccessHandoff(b)} id={`handoff_notes_${b.id}`} placeholder={translation('anything_the_next_lead_needs_to_know')}></textarea>
                </div>
                {(() => {
                    const eligibleRecipients = leads.filter(u => !u.archived && u.id !== currentFromId && (u.id === company?.main_admin_id
                    || u.permissions.reasign_reports || (u.permissions.update_brief
                        && (u.permissions.handoff_brief || u.permissions.see_all_briefs))));
                    const defaultRecipient = eligibleRecipients.filter(u => u.department_id === b.department_id).sort((a, b) => a.name.localeCompare(b.name))[0]
                    || eligibleRecipients.sort((a, b) => a.name.localeCompare(b.name))[0];
                    const currentToId = handoffTo[b.id] || defaultRecipient?.id || '';
                    const isRecipientOnDuty = b.duties.some(d => d.user_id === currentToId && !d.ended_at);
                    const reportsOnly = isDirect && !isSenderOnDuty && !isRecipientOnDuty && !handoffShift[b.id];
                    const isHandoffDisabled = noAccessHandoff(b) || (isDirect && !reportsOnly && !isRecipientOnDuty && !handoffShift[b.id]);

                    return (
                    <input
                        className={isHandoffDisabled ? 'button-d-bl-sm tg d' : 'button-d-bl-sm tg'}
                        type="button"
                        disabled={isHandoffDisabled}
                        value={translation(reportsOnly ? 'transfer_reports' : isDirect ? 'transfer_shift' : 'complete_handoff')}
                        onClick={() => {
                        if (isHandoffDisabled) return;
                        const reasonInput = document.getElementById(`handoff_reason_${b.id}`) as HTMLInputElement;
                        const notesInput = document.getElementById(`handoff_notes_${b.id}`) as HTMLTextAreaElement;
                        const shiftVal = handoffShift[b.id];
                        setHandoffConfirm({
                            briefId: b.id,
                            departmentId: b.department_id,
                            fromUserId: currentFromId,
                            newLeadId: currentToId,
                            shiftId: shiftVal ? Number(shiftVal) : undefined,
                            reason: reasonInput?.value || '',
                            notes: notesInput?.value || '',
                            isDirect,
                            reportsOnly
                        });
                        }}
                    />
                    );
                })()}
                </div>
            </div>
            );
        })()}
        </div>
    )
}