'use client';

import Loader from "@/app/src/components/Loader";
import { useEffect, useState } from "react";
import { addDays, format, isToday, parse } from "date-fns";
import { es, enUS } from "date-fns/locale";
import './page.css'
import UserCircle from "@/app/src/components/UserCircle";
import { Department, Finding, Report, SavedBrief, Task, User } from "@/lib/types";
import { useLocale, useTranslations } from "next-intl";
import { useDate } from "@/app/src/components/DateContext";
import Link from "next/link";
import Gallery from "@/app/src/components/Gallery";
import capitalize from "@/lib/text";


export default function BriefHistory() {
  const t = useTranslations('BriefHistory');
  const locale = useLocale();
  const dfLocale = locale.startsWith('es') ? es : enUS;
  const { today: todayString, timezone } = useDate();
  const briefTime = new Intl.DateTimeFormat(locale, { timeZone: timezone, hour: '2-digit', minute: '2-digit' });

  const [loading, setLoading] = useState(true)
  const [briefs, setBriefs] = useState<SavedBrief[]>([]);
  const [allBriefs, setAllBriefs] = useState<SavedBrief[]>([]);
  const [leads, setLeads] = useState<User[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [selectedDepartment, setSelectedDepartment] = useState('');
  const [selectedLead, setSelectedLead] = useState('');
  const [days, setDays] = useState('7');
  const [status, setStatus] = useState('');
  const [leadsCount, setLeadsCount] = useState(0);
  const [showOnlyFindings, setShowOnlyFindings] = useState(false);

  const today_date = new Date();

  const COLUMNS = [
    ["date", "Date"], ["department_name", "Department"], ["lead_name", "Employee name"],
    ["name", "Name"], ["day_time", "Day Time"], ["holder_name", "Holder"],
    ["checked", "Checked"], ["text", "Text"], ["check_before", "Check before"],
  ];

  function downloadCsv(briefs: SavedBrief[], filename = "daily_briefs.csv") {
    const esc = (v: string) => `"${String(v ?? "").trim().replace(/"/g, '""')}"`;
    const rows = briefs.flatMap((b) =>
      (b.reports ?? []).map((r) => ({ ...r, department_name: b.department_name, lead_name: b.lead_name }))
    );
    const lines = [COLUMNS.map(([, h]) => h), ...rows.map((r: any) => COLUMNS.map(([k]) => r[k]))]
      .map((cells) => cells.map(esc).join(","));

    const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement("a"), { href: url, download: filename });
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }
  useEffect(() => {
      async function load() {
        setLoading(true)
        const baseDate = parse(todayString, "yyyy-MM-dd", new Date());
        const daysAgo = new Date(baseDate);
        if (days !== 'all') {
          daysAgo.setDate(daysAgo.getDate() - parseInt(days));
        }

        let dateStringFrom = format(daysAgo, "yyyy-MM-dd");
        let dateStringTo = todayString;

        const [briefs_res, users_res, departments_res] = await Promise.all([
          fetch(days === 'all' ? `/api/brief_history` : `/api/brief_history?date_from=${dateStringFrom}&date_to=${dateStringTo}`),
          fetch(`/api/users`),
          fetch(`/api/departments`)
        ]);

        if (!briefs_res.ok) {
          console.error("Failed to load brief history");
          setLoading(false)
          return;
        }
        if (!users_res.ok) {
          console.error("Failed to load leads");
          setLoading(false)
          return;
        }
        let leads_data = await users_res.json();
        setLeads(leads_data);
        if (departments_res.ok) {
          const departments_data = (await departments_res.json()).filter((d: Department) => d.is_main);
          setDepartments(departments_data);
        }

        let briefs_data = await briefs_res.json();
        briefs_data = briefs_data.filter((b: SavedBrief) => {
          if (days !== 'all') {
            if (!b.date || b.date < dateStringFrom || b.date > dateStringTo) return false;
          }
          return true;
        });
        setAllBriefs(briefs_data);
        briefs_data = briefs_data
        console.log('briefs_data')
        console.log(briefs_data)
        setBriefs(briefs_data)
        const unique_leads: string[] = [];
        briefs_data.forEach((brief: SavedBrief) => {
          const ids = brief.is_department_journal && brief.duties?.length
            ? brief.duties.map(d => d.user_id)
            : [brief.lead_id];
          ids.forEach(id => {
            if (id && unique_leads.indexOf(id) === -1) unique_leads.push(id);
          });
        })
        setLeadsCount(unique_leads.length)
        setLoading(false)
      }
      load();
    }, [days]);

  const briefs_after_department_and_lead = briefs.filter((b) => {
    let passed_filters = true;
    if (selectedDepartment !== '' && selectedDepartment !== b.department_id) passed_filters = false;
    if (selectedLead !== '' && !b.duties.some((d) => d.user_id === selectedLead)) passed_filters = false;
    return passed_filters;

  })
  const briefs_submitted = briefs_after_department_and_lead.filter((b: SavedBrief) => { 
    return b.freezed === true })
  const briefs_incomplete = briefs_after_department_and_lead.filter((b: SavedBrief) => { 
    return b.freezed === false && b.date && b.date < todayString
      && (!b.is_department_journal || b.duty_count > 0) })
  const briefs_in_progress = briefs_after_department_and_lead.filter(b => !b.freezed && b.date === todayString
    && (!b.is_department_journal || b.duty_count > 0));
  const startedBriefs = briefs_after_department_and_lead.filter(b => b.freezed || !b.is_department_journal || b.duty_count > 0);
  const completionRate = startedBriefs.length
    ? (startedBriefs.filter(b => b.freezed).length / startedBriefs.length * 100).toFixed(0) : '0';
  const days_array: SavedBrief[][] = [];

  return (
    <div className="brief-history">
      {showOnlyFindings && !loading && (
        <div className="confirm">
          <div>
            <span className="x" onClick={() => {setShowOnlyFindings(false)}}>x</span>
            <h1>{t('list_of_findings')}</h1>
            <div className="filters">
              <select value={selectedDepartment} onChange={(e) => setSelectedDepartment(e.target.value)}>
                    <option value="">{t("all_departments")}</option>
                    {departments.map((d: Department) => (<option key={d.id} value={d.id}>{d.name}</option>))}
                  </select>
                  <select value={selectedLead} onChange={(e) => setSelectedLead(e.target.value)}>
                    <option value="">{t("all_leads")}</option>
                    {leads.map((l: User) => (<option key={l.id} value={l.id}>{l.name}</option>))}
                  </select>
                  <select value={status} onChange={(e) => setStatus(e.target.value)}>
                    <option value="">{t("all_statuses")}</option>
                    <option value="submitted">{t("status_submitted")}</option>
                    <option value="progress">{t("status_in_progress")}</option>
                    <option value="incomplete">{t("status_incomplete")}</option>
                    <option value="not_started">{t("status_not_started")}</option>
                  </select>
                  <select value={days} onChange={(e) => setDays(e.target.value)} style={{marginLeft: "0px"}}>
                    <option value="7">{t("last_days", { days: 7 })}</option>
                    <option value="30">{t("last_days", { days: 30 })}</option>
                    <option value="90">{t("last_days", { days: 90 })}</option>
                    <option value="all">{t("all_history")}</option>
                  </select>
            </div>
            <div>
              {briefs.map((brief: SavedBrief) => {
                if (brief.findings && brief.findings.length > 0) {
                  return brief.findings.map((finding: Finding) => {
                    let user: User | undefined;
                    if (leads) user = leads.find((user: User) => user.id === finding.user_id);

                    if (!selectedLead || finding.user_id === selectedLead)
                      return (
                        <div key={finding.id} className="finding-list-finding">
                          <div>
                            {t('created_by')}
                            <div className="flex gap-1">{user && <UserCircle user_name={user.name} size={20} />}
                            {user ? user.name : 'user'}</div> ({t('department')} {brief.department_name}) {t('at')} {finding.created_at && format(new Date(finding.created_at), 'dd-MM-yyyy hh:mm aa')}:
                          </div>
                          <div><b>{finding.description}</b></div>
                        </div>
                      );
                  });
                }
              })}

              {!briefs.some(brief =>
                brief.findings?.some(finding =>
                  !selectedLead || finding.user_id === selectedLead
                )
              ) && <div>No findings</div>}
            </div>
          </div>
        </div>
      )}
      {loading ?
        (<Loader></Loader>) : (
          <div>
              <div>
                <div className="daily-brief-header">
                  <div>
                    <h1>Brief History</h1>
                    <p>Every submitted brief by day, department and shift. Open one to see it read-only.</p>
                  </div>
                  <div className="button-w csv" onClick={() => {downloadCsv(briefs)}}>Export CSV</div>
                </div>
                <div className="filters">
                  <select value={selectedDepartment} name="departments" id="departments" onChange={(e) => setSelectedDepartment(e.target.value)}>
                    <option value="">{t("all_departments")}</option>
                    {departments.map((d: Department) => (<option key={d.id} value={d.id}>{d.name}</option>))}
                  </select>
                  <select value={selectedLead} name="leads" id="leads" onChange={(e) => setSelectedLead(e.target.value)}>
                    <option value="">{t("all_leads")}</option>
                    {leads.map((l: User) => (<option key={l.id} value={l.id}>{l.name}</option>))}
                  </select>
                  <select name="days" id="days" value={days} onChange={(e) => setDays(e.target.value)}>
                    <option value="7">{t("last_days", { days: 7 })}</option>
                    <option value="30">{t("last_days", { days: 30 })}</option>
                    <option value="90">{t("last_days", { days: 90 })}</option>
                    <option value="all">{t("all_history")}</option>
                  </select>
                  <div className="button-w" onClick={() => {setShowOnlyFindings(true)}}>Show Only Findings</div>
                </div>
                <p><b>{days === 'all' ? `ALL HISTORY` : `LAST ${days} DAYS`}</b> {parseInt(days) ? format(addDays(today_date, -days), 'MMM dd') : ""} {parseInt(days) ? "-" : ""} {parseInt(days) ? format(today_date, 'MMM dd') : ""} · tap a card to filter the list</p>
                <div className="four-block">
                  <div img-id="document" onClick={() => setStatus('')} className={status === '' ? " selected" : ""}>
                    <h1>{briefs_after_department_and_lead.length}</h1>
                    <div>{t("total_briefs")}</div>
                    <span>{days === 'all' ? t("all_history") : t("last_days_leads", { days, leads: leadsCount })}</span>
                  </div>
                  <div img-id="done" onClick={() => setStatus('submitted')} className={status === 'submitted' ? " selected" : ""}>
                    <h1>{briefs_submitted.length}</h1>
                    <div>{t("card_submitted")}</div>
                    <span>{t("completion_rate", { percent: completionRate })}</span>
                  </div>
                  <div img-id="clock" onClick={() => setStatus('progress')} className={status === 'progress' ? " selected" : ""}>
                    <h1 className="orange">{briefs_in_progress.length}</h1>
                    <div>{t("card_in_progress")}</div>
                    <span>{t("awaiting_submission")}</span>
                  </div>
                  <div img-id="error" onClick={() => setStatus('incomplete')} className={status === 'incomplete' ? " selected" : ""}>
                    <h1>{briefs_incomplete.length}</h1>
                    <div>{t("card_incomplete")}</div>
                    <span>{t("percent_of_all", { percent: briefs_after_department_and_lead.length ? (briefs_incomplete.length / briefs_after_department_and_lead.length * 100).toFixed(0) : '0' })}</span>
                  </div>
                </div>
              </div>
              <div></div>
              <div className="table-wrapper">
                <div className="table">
                  <label className="brief">
                    <div></div>
                    {/* <div>{t("col_date")}</div> */}
                    <div>{t("col_department")}</div>
                    <div>{t("col_employee")}</div>
                    <div>{t("col_shift")}</div>
                    <div>{t("col_work_status")}</div>
                    <div>{t("col_reports")}</div>
                    <div>{t("col_findings")}</div>
                    <div>{t("col_tasks")}</div>
                    <div>{t("col_status")}</div>
                    <div></div>
                  </label>
                  {briefs.flatMap((b: SavedBrief) => {
                    const isToday = b.date === todayString;
                    const notStarted = !b.freezed && b.is_department_journal && b.duty_count === 0;
                    let passed_filters = true;
                    if (status !== ''){
                      if (status === 'progress' && (!isToday || b.freezed || notStarted)) passed_filters = false;
                      if (status === 'submitted' && !b.freezed) passed_filters = false;
                      if (status === 'incomplete' && (!b.date || b.date >= todayString || b.freezed || notStarted)) passed_filters = false;
                      if (status === 'not_started' && !notStarted) passed_filters = false;
                    }
                    if (selectedDepartment !== '' && selectedDepartment !== b.department_id) passed_filters = false;
                    if (selectedLead !== '' && !b.duties.some((d) => d.user_id === selectedLead)) passed_filters = false;
                    if (passed_filters){
                      const last = days_array[days_array.length - 1];
                      if (days_array.length > 0 && last.length > 0 && last[0].date === b.date) last.push(b);
                      else days_array.push([b]);
                    }
                    return []
                  })}
                  {days_array.map((dayBriefs) => {
                    const briefs_not_started = dayBriefs.filter(b => !b.freezed && b.is_department_journal && b.duty_count === 0);
                    return (
                    <div key={dayBriefs[0].date} className="day-briefs-container">
                      <div className="day-header">
                        <b>{isToday(new Date(dayBriefs[0].date)) ? "Today · " : ""}{format(new Date(dayBriefs[0].date), 'eee, MMM dd')}</b>
                        <p>{dayBriefs.filter(b => ((b.date === todayString) && !b.freezed && (!b.is_department_journal || b.duty_count !== 0))).length} in progress · {dayBriefs.filter(b => b.freezed).length} submitted</p>
                      </div>
                      {dayBriefs.map((b) => {
                        const briefDate = b.date ? parse(b.date, "yyyy-MM-dd", new Date()) : null;
                        const isToday = b.date === todayString;
                        const notStarted = !b.freezed && b.is_department_journal && b.duty_count === 0;
                        const reportsPercentage = b.reports.length === 0 ? '100%' : b.reports.filter((r: any) => r.checked === true).length / b.reports.length * 100;
                        const departmentName = b.department_name
                          || leads.find((el: User) => el.id === b.original_lead_id)?.department
                          || leads.find((el: User) => el.id === b.lead_id)?.department
                          || '-';
                        const originalLeadName = leads.find((el: User) => el.id === b.original_lead_id)?.name || '';
                        const currentLeadName = leads.find((el: User) => el.id === b.lead_id)?.name || b.lead_name || '';

                        const employeesTooltip = b.is_department_journal
                          ? (b.duties?.length
                              ? b.duties.map(d => d.handed_to ? `${d.name} → ${d.handed_to}` : d.name).join(', ')
                              : '')
                          : (b.lead_id !== b.original_lead_id && originalLeadName
                              ? `${originalLeadName} → ${currentLeadName}`
                              : currentLeadName);
                        if (!notStarted)
                        return (
                          <label key={b.id} className="brief">
                            {/* 1 date */}
                            <div></div>
                            {/* <div className="flex">
                              <div className="mobile">{t("col_date")}</div>
                              <div>
                                <div>{briefDate ? (isToday ? t("today") : format(briefDate, t.raw("date_short"), { locale: dfLocale })) : t("unknown_date")} {timeValue && briefTime.format(new Date(timeValue))}</div>
                                <span className={briefDate && isToday ? 'today' : ''}>{briefDate ? format(briefDate, t.raw("date_long"), { locale: dfLocale }) : '-'}</span>
                              </div>
                            </div> */}
                            {/* 2 department */}
                            <div className="flex">
                              <div className="mobile">{t("col_department")}</div>
                              <div>{departmentName}{b.started_at ? (<span>{`Opened ${format(new Date(b.started_at), 'hh:mm aa')}`}</span>) : ""}</div>
                            </div>
                            {/* 3 employees */}
                            <div className={b.is_department_journal && b.duties?.length ? "duty-employees flex" : "flex"}>
                              <div className="mobile">{t("col_employee")}</div>
                              <div className="employees-cell" data-before={employeesTooltip || undefined}>
                                {b.is_department_journal && b.duties?.length ? (
                                  b.duties.map(d => (
                                    <div key={d.user_id} className="duty-employee-item">
                                      <UserCircle user_name={d.name} round size={25} />
                                    </div>
                                  ))
                                ) : b.is_department_journal ? '-' : (
                                  <>
                                    {b.lead_id !== b.original_lead_id && (
                                      <div className="duty-employee-item">
                                        <UserCircle round user_name={leads.find((el: User) => el.id === b.original_lead_id)?.['name'] || 's'} size={25} />
                                        {/* <div>{leads.find((el: User) => el.id === b.original_lead_id)?.['name'] || 's'}</div> */}
                                      </div>
                                    )}
                                    {b.lead_id !== b.original_lead_id && (<div className="arrow-right"></div>)}
                                    <div className="duty-employee-item">
                                      <UserCircle round user_name={leads.find((el: User) => el.id === b.lead_id)?.['name'] || b.lead_name || 's'} size={25} />
                                      {/* <div>{leads.find((el: User) => el.id === b.lead_id)?.['name'] || b.lead_name || 's'}</div> */}
                                    </div>
                                  </>
                                )}
                              {/* 
                                max: должно быть вот так, но сейчас d.ended_at не записывается и нельзя так посчитать
                                <div>{b.duties.filter(d => d.ended_at).length} of {b.duties.length} submitted</div>
                              */}
                              {/* <span>{(() => {
                                const reports_by_users: Record<string, Report[]> = {};
                                leads.map(user => reports_by_users[user.name] = []);

                                b.reports.map(r => {
                                  if (r.holder_id && r.checked) {
                                    if (!reports_by_users[r.holder_id]) reports_by_users[r.holder_id] = [];
                                    reports_by_users[r.holder_id].push(r);
                                  }
                                })
                                const duties_done_count = Object.keys(reports_by_users).filter(key => reports_by_users[key].length > 0).length;
                                return duties_done_count > b.duties.length ? b.duties.length : duties_done_count;
                              })()} of {b.duties.length} submitted</span> */}
                              </div>
                            </div>
                            {/* 4 shift */}
                            <div>
                              <div className="mobile">{t("col_shift")}</div>
                              <div>
                                {b.is_department_journal && b.duties?.length ? (
                                  b.duties.map(d => <div key={d.user_id}>{d.shift || "-"}</div>)
                                ) : (
                                  b.shift || "-"
                                )}
                              </div>
                            </div>
                            {/* 5 WORK STATUS */}
                            <div style={!b.is_department_journal ? {color: (b.driving === true ? '#4361EE' : '')} : undefined} className="flex">
                              <div className="mobile">{t("col_work_status")}</div>
                              <div>
                                {b.is_department_journal && b.duties?.length ? (
                                  b.duties.map(d => (
                                    <div key={d.user_id} style={{color: (d.driving === true ? '#4361EE' : '')}}>
                                      {d.driving === true ? t("work_driving") : t("work_floor")}
                                    </div>
                                  ))
                                ) : (
                                  b.is_department_journal ? '-' : b.driving === true ? t("work_driving") : t("work_floor")
                                )}
                              </div>
                            </div>
                            {/* 6 REPORTS */}
                            <div className="flex">
                              <div className="mobile">{t("col_reports")}</div>
                              <div>
                                <div style={{color: (reportsPercentage === 100 || b.reports.length === 0  ? '#12B76A' : '')}}>{b.reports.filter(r => r.checked === true).length}/{b.reports.length}</div>
                                <div className="progress-bar">
                                  <span style={{ width: reportsPercentage + "%", backgroundColor: (reportsPercentage === 100 || b.reports.length === 0  ? '#12B76A' : '') }}></span>
                                </div>
                              </div>
                            </div>
                            {/* 7 FINDINGS */}
                            <div className={'flex'}>
                                <div className="mobile">{t("col_findings")}</div>
                                {b.findings?.length ? (
                                  <div className={(b.findings ? (b.findings.length > 1 ? 'red' : 'yellow') : '')}>
                                    {b.findings ? b.findings.length : t("none")}
                                  </div>
                                ) : (
                                  <div style={{paddingLeft: 5}}>—</div>
                                )}
                            </div>
                            {/* 8 TASKS */}
                            <div className="flex">
                              <div className="mobile">{t("col_tasks")}</div>
                              {b.tasks.length ? (
                                <div>{b.tasks.length}</div>
                              ) : (
                                <div style={{backgroundImage: 'none', paddingLeft: 5}}>—</div>
                              )}
                            </div>
                            {/* 9 STATUS */}
                            <div className="flex">
                              <div className="mobile">{t("col_status")}</div>
                              <div style={{color: (b.freezed ? '#027A48' : notStarted ? '#98A2B3' :
                                                      (isToday ? '#4361EE' : '#F04438'))}}>
                                ● {b.freezed ? t("status_submitted") : notStarted ? t("status_not_started") :
                                                      (isToday ? t("status_in_progress") : t("status_incomplete"))}
                              </div>
                            </div>
                            <div>
                              <div className="details">Details</div>
                              <div className="hide">Hide</div>
                            </div>
                            <input type="checkbox" />
                            <b>
                              <div>WHAT WAS MISSED</div>
                              <div>
                                {b.reports.filter(r => !r.checked).length > 0 ? b.reports.map(r => {
                                  if (!r.checked)
                                    return (
                                      <div className="report_not_done">{r.name} — not done</div>
                                  )
                                }) : (<h1>Nothing was missed in this brief</h1>)}
                                {!b.freezed && b.duties.map(d => {
                                  if (b.reports.filter(r => r.holder_id === d.user_id && !r.checked).length > 0)
                                    return (
                                      <div className="not_submitted_brief">{leads.find(user => user.id === d.user_id)?.name} didn't submit their brief</div>
                                )})}
                              </div>
                              <div>FINDINGS</div>
                              <div>{b.findings && b.findings?.length > 0 ? b.findings.map((finding: Finding) => (
                                <div key={`finding_show_${finding.id}`}>
                                  <div className={finding.type}></div>
                                  <div>{finding.description}{finding.photo && finding.photo.length > 0 && <div>
                                    <Gallery imgsURLs={finding.photo} canDelete={false}></Gallery>
                                  </div>}
                                  </div>
                                  
                                  <div>{capitalize(finding.type)} · {finding.category} · {finding.created_at ? briefTime.format(new Date(finding.created_at)) : ''}</div>

                                </div>
                              )) : (
                                <h1>{t("no_findings")}</h1>
                              )}</div>
                              <div>TASKS</div>
                              <div>{b.tasks && b.tasks?.length > 0 ? b.tasks.map((task: Task) => (
                                <div key={`task_show_${task.id}`} className={task.checked ? 'checked' : ''}>
                                  <div className={task.roll_to_next_brief === true ? 'roll-next-brief' : 'do-not-roll-next-brief'}></div>
                                  <div>{task.text}</div>
                                  <div>{task.task_type}</div>
                                </div>
                              )) : (
                                <h1>{t("no_tasks")}</h1>
                              )}</div>
                              <div>
                                <Link
                                  href={`/daily-brief?brief_id=${b.id}${briefDate ? `&date=${format(briefDate, 'dd-MM-yyyy')}` : ''}${b.department_id ? `&department_id=${b.department_id}` : ''}`}
                                  className="button-d-bl-sm view-brief-link"
                                >
                                  Open this brief
                                </Link>
                              </div>
                            </b>
                          </label>
                        )
                      })}
                    {briefs_not_started.length > 0 && (
                      <div className="day-footer">Not opened: {briefs_not_started.map(b => b.department_name).join(', ')}</div>
                    )}
                    </div>
                  )})}
                </div>
              </div>
          </div>
        )}
    </div>
  );
}