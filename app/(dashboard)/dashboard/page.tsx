"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useUser } from "../../src/components/UserProvider";
import { useDate } from "../../src/components/DateContext";
import Loader from "@/app/src/components/Loader";
import DashboardHeader from "./components/DashboardHeader";
import DashboardFourBlock from "./components/DashboardFourBlock";
import ActivityCalendar from "./components/ActivityCalendar";
import RequiresAttention from "./components/RequiresAttention";
import ProductionPPOH from "./components/ProductionPPOH";
import DepartmentPerformance from "./components/DeparmentPerformance";
import { useDashboardData } from "./useDashboardData";
import "./page.css";

export default function Dashboard() {
  const user = useUser();
  const { today, timezone } = useDate();
  const locale = useLocale();
  const t = useTranslations("Dashboard");
  const [month, setMonth] = useState(() => new Date(`${today}T12:00:00`));
  const [selected, setSelected] = useState(() => new Date(`${today}T12:00:00`));
  const [productionSelected, setProductionSelected] = useState(() => new Date(`${today}T12:00:00`));
  const [filters, setFilters] = useState<{ department: string[] }>({ department: [] });
  const {
    leads, briefs, company, shifts, kpis, departments, daysOff, calendarBriefs, historyRefresh,
    loading, kpiLoading, companyLoading, productionLoading, calendarLoading, updating, loadErrors,
    showProduction, productionDashboardRows, reload,
  } = useDashboardData(user, selected, month, today, productionSelected);

  const visibleBriefs = briefs.filter(b => !filters.department.length || filters.department.includes(b.department_id));
  const fs = visibleBriefs.flatMap(b => b.findings ?? []);
  const fs_high = fs.filter(f => f.type === "high");
  const fs_moderate = fs.filter(f => f.type === "moderate");
  const kpiDepartments = kpis?.departments.filter(d => !filters.department.length || filters.department.includes(d.id)) ?? [];
  const kpiBriefs = kpis?.briefs.filter(b => !filters.department.length || filters.department.includes(b.department_id)) ?? [];
  const calendarDepartments = departments.filter(d => !filters.department.length || filters.department.includes(d.id));

  return (
    <div className="dashboard new">
        <div className="flex" aria-busy={updating}>
          {loadErrors.kpis || loadErrors.references ? <p role="alert">{t('load_failed')}</p> : kpiLoading || !kpis ? <Loader block small /> : <DashboardHeader
            company={company}
            filters={filters}
            setFilters={setFilters}
            departments={kpis.departments}
            user={user}
            t={t}
            locale={locale}
            reload={reload}
            briefs={kpis.briefs}
            fs={fs}
            fs_high={fs_high}
            fs_moderate={fs_moderate}
            updating={updating} />}
          {loadErrors.kpis || loadErrors.references ? <p role="alert">{t('load_failed')}</p> : kpiLoading || !kpis ? <div className="dashboard-summary-skeleton"><Loader block /><Loader block /><Loader block /><Loader block /></div> : (
          <DashboardFourBlock
            updatedAt={kpis.updatedAt}
            date={today}
            timezone={timezone}
            briefs={kpiBriefs}
            departments={kpiDepartments}
            daysOff={kpis.daysOff}
            shifts={shifts}
            leads={leads}
          />)}
          <ActivityCalendar
            month={month}
            onMonthChange={setMonth}
            selectedDate={selected}
            onSelectDate={setSelected}
            today={today}
            summaries={calendarBriefs}
            departments={calendarDepartments}
            daysOff={daysOff}
            shifts={shifts}
            briefs={visibleBriefs}
            leads={leads}
            loading={loading || companyLoading}
            calendarLoading={calendarLoading || companyLoading}
            dayError={loadErrors.briefs || loadErrors.references || loadErrors.calendarReferences}
            calendarError={loadErrors.calendar || loadErrors.references || loadErrors.calendarReferences}
          />
          {loadErrors.kpis || loadErrors.references ? <p role="alert">{t('load_failed')}</p> : kpiLoading || !kpis ? <Loader block /> : <RequiresAttention
            briefs={kpiBriefs}
            departments={kpiDepartments}
            periods={kpis.coveragePeriods}
            shifts={shifts}
            daysOff={kpis.daysOff}
            today={today}
            updatedAt={kpis.updatedAt}
            user={user}
            onReload={reload}
          />}
          {showProduction && (productionLoading ? <Loader block className="dashboard-chart-skeleton" /> : loadErrors.production ? <p role="alert">{t('load_failed')}</p> : <ProductionPPOH
            data={productionDashboardRows}
            date={productionSelected}
            setDate={setProductionSelected}
          />)}
          <DepartmentPerformance refreshKey={historyRefresh} />
        </div>
    </div>
  );
}

  // const oldUI = () => {
  //   return (
  //     <div className="dashboard">
  //       {loading ?
  //               (<Loader></Loader>) : (
  //         <div>
  //           <h1 className="flex">
  //             <div>
  //               {getGreeting()}, {user.name.split(' ')[0]} {['👋', '💼', '📋', '📝', '📌', '📊', '📈', '⚙️', '🗂️'][parseInt(format(new Date(), 'dd')) % 8]}
  //             </div>
  //             <div className="flex">
  //               <h1>{t('display_for')}</h1>
  //               <select className="input" value={filters.department} onChange={(e) => setFilters({department: [e.target.value]})}>
  //                 <option value="">{t('entire_company')} ({briefs.length} brief{(briefs.length > 1 || briefs.length === 0) && 's'})</option>
  //                 {departments.slice().sort((a: Department, b: Department) =>
  //                   {
  //                     const diff = active_briefs.filter((brief: SavedBrief) => brief.department_id === b.id).length -
  //                     active_briefs.filter((brief: SavedBrief) => brief.department_id === a.id).length
  //                     if (diff === 0) return a.name.localeCompare(b.name);
  //                     return diff;
  //                   }
  //                 ).map((department: Department) => {
  //                   if (department.is_main){
  //                     let briefs_count_filtered = briefs.filter((brief: SavedBrief) => brief.department_id === department.id).length
  //                     return (
  //                       <option key={`filter_dashboard_by_department_${department.id}`} value={department.id}>{t('department')} {department.name}</option>
  //                     )
  //                   }
  //                 })}
  //               </select>
  //             </div>
  //           </h1>
  //           <p>{t("subtitle")}</p>
  //           <div className="four-block">
  //             <div img-id="document-yellow" onClick={() => {scrollToElement('briefs')}}>
  //               <h1>{submitted_count}/{active_briefs.length}</h1>
  //               <div>{t("daily_briefs")}</div>
  //               {active_briefs.length === 0 ? (
  //                 <span>{t("no_active_briefs")}</span>
  //               ) : submitted_count === active_briefs.length ? (
  //                 <span>{t("all_briefs_submitted")}</span>
  //               ) : (
  //                 <span>{t("briefs_not_submitted", { count: active_briefs.length - submitted_count })}</span>
  //               )}
  //               <div className="brief-badges">
  //                 {submitted_count > 0 && (
  //                   <span className="badge-submitted">{t("submitted_badge", { count: submitted_count })}</span>
  //                 )}
  //                 {in_progress_count > 0 && (
  //                   <span className="badge-active">{t("active_badge", { count: in_progress_count })}</span>
  //                 )}
  //                 {not_started_count > 0 && (
  //                   <span className="badge-not-started">{t("not_started_badge", { count: not_started_count })}</span>
  //                 )}
  //               </div>
  //             </div>
  //             <div img-id="book-blue" onClick={() => {scrollToElement('duties-done')}}>
  //               <h1>{reports_done_count}/{reports_all_count}
  //               </h1>
  //               {" "}
  //               <div>{t("reports_reviewed")}</div>
  //               <span>{t("reports_need_review", { count: reports_all_count - reports_done_count })}</span>
  //               {reports_all_count > 0 && (
  //                 <h2>{t("percent_done", { percent: (reports_done_count / reports_all_count * 100).toFixed() })}</h2>
  //               )}
  //             </div>
  //             <div img-id="error-yellow" onClick={() => {scrollToElement('requires-attention')}}>
  //               <h1>{findning_count}</h1>
  //               <div>{t("open_findings")}</div>
  //               <span>{t("high_priority_findings", { count: h_p_finding_count })}</span>
  //               {h_p_finding_count > 0 && (
  //                 <h2>{t("high_badge", { count: h_p_finding_count })}</h2>
  //               )}
  //             </div>
  //             <div img-id="tasks-red" onClick={() => {scrollToElement('requires-attention')}}>
  //               <h1>{tasks_count}</h1>
  //               <div>{t("tasks_this_day")}</div>
  //               <span>{t("tasks_done", { count: tasks_done_count })}</span>
  //               {tasks_count > 0 && (
  //                 <h2>{t("percent_done", { percent: (tasks_done_count / tasks_count * 100).toFixed() })}</h2>
  //               )}
  //             </div>
  //           </div>
  //           <div className="flex j-s-b" id="briefs">
  //             <div>
  //               <h3>{t("daily_briefs")}</h3>
  //               <p>{t("click_card_hint")}</p>
  //             </div>
  //             <div>{t("briefs_active", { count: active_leads_today.length })}</div>
  //           </div>
  //           {briefs_count > 0 ? (
  //             <div className="briefs">
  //               {briefs_filtered.map((b: SavedBrief) => {
  //                 const b_reports_done = b.reports?.reduce((a_r, r: Report) => a_r + (r.checked ? 1 : 0), 0) ?? 0;
  //                 const b_all_reports = b.reports?.length ?? 0;
  //                 const notStarted = !b.freezed && b.is_department_journal && b.duty_count === 0;
  //                 const b_reports_done_perc = b_all_reports > 0 ? (b_reports_done / b_all_reports * 100).toFixed() : (notStarted ? '0' : '100');
  //                 const isAllDone = !notStarted && (b_reports_done_perc === '100' || b_all_reports === 0);
  //                 const isToday = b.date === todayString;
  //                 const startedAt = notStarted ? null : b.started_at || b.created_at;
  //                 return (
  //                 <div className={b.freezed ? "brief submitted" : (notStarted ? "brief not-started" : (!isToday ? "brief incomplete" : "brief"))} key={`b_${b.department_id}_${b.id}`}>
  //                   <div className="lane"></div>
  //                   <div className="header-sm">
  //                     <div className="user">
  //                       <UserCircle user_name={b.department_name} size={45} />
  //                       <div>{b.department_name}</div>
  //                     </div>
  //                     {b.freezed && (<div><div className="submitted">● {t("status_submitted")}</div></div>)}
  //                     {notStarted && (<div><div className="not-started">● {t(b_all_reports === 0 ? "status_no_report" : "status_not_started")}</div></div>)}
  //                     {!b.freezed && !notStarted && !isToday && (<div><div className="incomplete">● {t("status_incomplete")}</div></div>)}
  //                     {!b.freezed && !notStarted && isToday && (<div><div>● {t("status_in_progress")}</div></div>)}
                      
  //                   </div>
  //                   <div className="duties-list">
  //                     {b.duties?.length ? b.duties.map((d, duty_i) => {
  //                       const dutyReports = b.reports?.filter(r => r.holder_id === d.user_id) ?? [];
  //                       const dutyPendingHandoff = b.handoffs?.find(h => h.from_user_id === d.user_id);
  //                       const dutyStatus = d.ended_at
  //                         ? t("duty_transferred", { name: d.handed_to ?? "" })
  //                         : dutyPendingHandoff
  //                         ? t("duty_awaiting", { name: dutyPendingHandoff.to_name })
  //                         : !dutyReports.length
  //                         ? t("duty_pending")
  //                         : dutyReports.every(r => r.checked)
  //                         ? t("duty_completed")
  //                         : t("duty_in_progress");
  //                       const dutyStartedAt = d.started_at || startedAt;

  //                       return (
  //                         <div className="duty-row" key={`${d.user_id}_${duty_i}`}>
  //                           <div className="shift">
  //                             {[d.shift || t("no_shift"), d.name].filter(Boolean).join(", ")}
  //                           </div>
  //                           <div className="duty-status">
  //                             {dutyStatus}
  //                           </div>
  //                           <div>
  //                             {d.driving ? (
  //                               <div className="driving">{t("driving")}</div>
  //                             ) : (
  //                               <div className="on-site">{t("floor")}</div>
  //                             )}
  //                           </div>
  //                           {dutyStartedAt && (
  //                             <div>
  //                               {t("started_at", { time: formatTime(dutyStartedAt) })}
  //                             </div>
  //                           )}
  //                         </div>
  //                       );
  //                     }) : (
  //                       <div className="duty-row">
  //                         <div className="shift">{t("no_shift")}</div>
  //                         <div>
  //                           {b.driving ? (
  //                             <div className="driving">{t("driving")}</div>
  //                           ) : (
  //                             <div className="on-site">{t("floor")}</div>
  //                           )}
  //                         </div>
  //                         {startedAt && (
  //                           <div>
  //                             {t("started_at", { time: formatTime(startedAt) })}
  //                           </div>
  //                         )}
  //                       </div>
  //                     )}
  //                   </div>
  //                   <div>
  //                     <div>
  //                       <div>{t("reports_reviewed")}</div>
  //                       <div style={{color: (isAllDone ? '#12B76A' : '')}}>{b_reports_done}/{b_all_reports}</div>
  //                     </div>
  //                     <div className="progress-bar">
  //                       <span style={{ width: b_reports_done_perc + "%",
  //                         backgroundColor: (isAllDone ? '#12B76A' : '') }}></span>
  //                     </div>
  //                   </div>
  //                   <div>
  //                     <div>
  //                       <span>{b.findings?.length || 0}</span>
  //                       <div>{t("findings")}</div>
  //                     </div>
  //                     <div>
  //                       <span>{b.tasks?.length || 0}</span>
  //                       <div>{t("tasks")}</div>
  //                     </div>
  //                   </div>
  //                   <a
  //                     href={`/daily-brief?date=${format(
  //                       parse(b.date, "yyyy-MM-dd", new Date()),
  //                       "d-M-yyyy"
  //                     )}&department_id=${b.department_id}`}
  //                     className="button-d-bl"
  //                   >{t("view_brief")}   ➯</a>
  //                 </div>
  //                 )
  //               }
  //             )}
  //           </div>) : (<h4>{t("no_briefs")}</h4>)}
  //           <div style={{marginTop: 20}}>
  //             <h3>{t("todays_coverage")}</h3>
  //             <div className="table-wrapper">

  //               <div className="covered-container">
  //                 <div>
  //                   <span>{t("col_employee")}</span>
  //                   <span>{t("col_covering_for")}</span>
  //                   <span>{t("col_department")}</span>
  //                   <span>{t("col_window")}</span>
  //                   <span>{t("col_status")}</span>
  //                 </div>

  //               {briefs_filtered.map((b: SavedBrief) => {
  //                 const isToday = b.date === todayString;
  //                 const notStarted = !b.freezed && b.is_department_journal && b.duty_count === 0;

  //                 return b.covered?.map((route: Covered, route_i: number) => {
  //                   const driverName = route.driver_name || leads.find((e: User) => e.id === route.driver_id)?.name || currentLeadName(b) || b.department_name;
  //                   return (
  //                   <div className="covered" key={`${b.department_id}_${b.id}_route_${route_i}`}>
  //                     <div><UserCircle user_name={driverName} size={20}></UserCircle> {driverName}</div>
  //                     <div>{route.covering_for || "-"}</div>
  //                     <div>{b.department_name}</div>
  //                     <div>{route.windows || "-"}</div>
  //                     <div>
  //                       <div className={b.freezed ? "submitted" :
  //                                         notStarted ? "not-started" : !isToday ? "incomplete" : ""}>
  //                         {b.freezed && (<div><div>{t("status_submitted")}</div></div>)}
  //                         {notStarted && (<div><div>{t(b.reports?.length ? "status_not_started" : "status_no_report")}</div></div>)}
  //                         {!b.freezed && !notStarted && !isToday && (<div><div>{t("status_incomplete")}</div></div>)}
  //                         {!b.freezed && !notStarted && isToday && (<div><div>{t("status_in_progress")}</div></div>)}
  //                       </div>
  //                     </div>
  //                   </div>
  //                   );
  //                 });
  //               })}
  //             </div>
  //             </div>
  //           </div>
  //           <div style={{marginTop: 20}}>
  //             <div className="flex j-s-b">
  //               <div id="requires-attention">
  //                 <h3>{t("requires_attention")}</h3>
  //                 <p>{t("ordered_by_urgency")}</p>
  //               </div>
  //               <div>{t("items_count", { count: attentionCount + handoffsNoAnswer.length })}</div>
  //             </div>
  //             {attentionCount === 0 && (<h3>{t("no_attention")}</h3>)}
  //             <div className="attention-container">
  //               {handoffsNoAnswer.map((handoff: HandoffToDisplayNoAnswer) => {
  //                 const href = `/daily-brief?date=${handoff.brief_date}&department_id=${handoff.department_id}`;
  //                 return (
  //                   <div className="attention attention_finding" key={crypto.randomUUID()} style={{ cursor: "pointer" }} onClick={() => { window.location.href = href; }}>
  //                     <div>
  //                       <div>
  //                         <p>{t("pending_handoff")}</p>
  //                         <span className="high">{t("badge_high")}</span>
  //                       </div>
  //                       <div className="flex" style={{gap: 5}}>
  //                         <div>Handoff from</div>
  //                         <div className="flex" style={{gap: 5}}>
  //                           <UserCircle user_name={handoff.from_name} size={20} round={true}></UserCircle>
  //                           <div>{handoff.from_name}</div>
  //                         </div>
  //                         <div className="flex">to</div>
  //                         <div className="flex" style={{gap: 5}}>
  //                           <UserCircle user_name={handoff.to_name} size={20} round={true}></UserCircle>
  //                           <div>{handoff.to_name}</div>
  //                         </div>
  //                         <div className="flex">has not been answered for more than 30 minutes.</div>
  //                       </div>
  //                     </div>
  //                     <div>
  //                       <div className="flex">
  //                         <UserCircle user_name={handoff.department_name} size={20}></UserCircle>
  //                         <div>{handoff.department_name}</div>
  //                       </div>
  //                     </div>
  //                   </div>
  //                 )
  //               })}
  //               {briefs_filtered.map((b: SavedBrief) => {
  //                 const leadName = currentLeadName(b);
  //                 const href = `/daily-brief?date=${format(parse(b.date, "yyyy-MM-dd", new Date()), "d-M-yyyy")}&department_id=${b.department_id}`;
  //                 return b.findings?.map((finding: Finding, finding_i: number) => {
  //                   const authorName = leads.find((u: User) => u.id === (finding as any).user_id)?.name || leadName;
  //                   if (finding.type === 'high') return (
  //                     <div className="attention attention_finding" key={`${b.department_id}_${b.id}_attention_finding_${finding_i}`} style={{ cursor: "pointer" }} onClick={() => { window.location.href = href; }}>
  //                       <div>
  //                         <div>
  //                           <p>{t("high_priority_finding")}</p>
  //                           <span className="high">{t("badge_high")}</span>
  //                         </div>
  //                         <div>
  //                           {finding.description}
  //                           {finding.photo && finding.photo.length > 0 && <div>
  //                             <Gallery imgsURLs={finding.photo} canDelete={false}></Gallery>
  //                           </div>}
  //                         </div>
  //                       </div>
  //                       <div>
  //                         <div>
  //                           <UserCircle user_name={b.department_name} size={20}></UserCircle>
  //                           <div>{b.department_name}</div>
  //                         </div>
  //                         <div>{[authorName, finding.created_at && formatTime(finding.created_at)].filter(Boolean).join(", ")}</div>
  //                       </div>
  //                     </div>
  //                   )
  //                 })
  //               })}
  //               {briefs_filtered.flatMap((b: SavedBrief) => {
  //                 const leadName = currentLeadName(b);
  //                 const href = `/daily-brief?date=${format(parse(b.date, "yyyy-MM-dd", new Date()), "d-M-yyyy")}&department_id=${b.department_id}`;
  //                 return (b.tasks || [])
  //                   .filter((task: Task) => !task.checked)
  //                   .map((task: Task, task_i: number) => (
  //                     <div
  //                       className="attention attention_task"
  //                       key={`${b.department_id}_${b.id}_attention_task_${task_i}`}
  //                       style={{ cursor: "pointer" }}
  //                       onClick={() => { window.location.href = href; }}
  //                     >
  //                       <div>
  //                         <div>
  //                           <p>{t("pending_task")}</p>
  //                           <span className="moderate">{t("badge_attention")}</span>
  //                         </div>

  //                         <div>{task.text}</div>
  //                       </div>

  //                       <div>
  //                         <div className="flex">
  //                           <UserCircle user_name={b.department_name} size={20} />
  //                           <div>{b.department_name}</div>
  //                         </div>
  //                         {leadName && <div>{leadName}</div>}
  //                       </div>
  //                     </div>
  //                   ));
  //               })}
  //               {briefs_filtered.map((b: SavedBrief) => {
  //                 const reports_pending_length = b.reports.filter((report: Report) => report.checked === false).length;
  //                 const leadName = currentLeadName(b);
  //                 const href = `/daily-brief?date=${format(parse(b.date, "yyyy-MM-dd", new Date()), "d-M-yyyy")}&department_id=${b.department_id}`;
  //                 if ((!b.is_department_journal || b.duty_count > 0) && reports_pending_length > 0) return (
  //                     <div className="attention attention_report" key={`${b.department_id}_${b.id}_attention_reports`} style={{ cursor: "pointer" }} onClick={() => { window.location.href = href; }}>
  //                       <div>
  //                         <div>
  //                           <p>{t("incomplete_report_review")}</p>
  //                           <span className="moderate">{t("badge_attention")}</span>
  //                         </div>
  //                         <div>{t("reports_not_reviewed", { count: reports_pending_length })}</div>
  //                       </div>
  //                       <div>
  //                         <div>
  //                           <UserCircle user_name={b.department_name} size={20}></UserCircle>
  //                           <div>{b.department_name}</div>
  //                         </div>
  //                         <div>{[leadName, t("left_count", { count: reports_pending_length })].filter(Boolean).join(", ")}</div>
  //                       </div>
  //                     </div>
  //                 )
  //               })}
  //               {briefs_filtered.map((b: SavedBrief) => {
  //                 const handoff = handoffPair(b, false);
  //                 const leadName = currentLeadName(b);
  //                 const href = `/daily-brief?date=${format(parse(b.date, "yyyy-MM-dd", new Date()), "d-M-yyyy")}&department_id=${b.department_id}`;
  //                 if (handoff) return (
  //                     <div className="attention attention_handoff" key={`${b.department_id}_${b.id}_attention_handoff`} style={{ cursor: "pointer" }} onClick={() => { window.location.href = href; }}>
  //                       <div>
  //                         <div>
  //                           <p>{t("handed_off_brief")}</p>
  //                           <span className="moderate">{t("badge_attention")}</span>
  //                         </div>
  //                         <div>
  //                           <div>{t("handed_off_from")}</div>
  //                           <UserCircle user_name={handoff.from} size={20}></UserCircle>
  //                           <div>{handoff.from}</div>
  //                           <div>{t("to")}</div>
  //                           <UserCircle user_name={handoff.to} size={20}></UserCircle>
  //                           <div>{handoff.to}</div>
  //                         </div>
  //                       </div>
  //                       <div>
  //                         <div>
  //                           <UserCircle user_name={b.department_name} size={20}></UserCircle>
  //                           <div>{b.department_name}</div>
  //                         </div>
  //                         {leadName && <div>{leadName}</div>}
  //                       </div>
  //                     </div>
  //                 )
  //               })}
  //               {productionDashboardRows.map((row: ProductionRow) => {
  //                 const href = `/production-dashboard?date=${row.date}&employee_id=${row.external_id}`;
  //                 return (
  //                   <div className="attention attention_finding" key={crypto.randomUUID()} style={{ cursor: "pointer" }} onClick={() => { window.location.href = href; }}>
  //                     <div>
  //                       <div>
  //                         <p>{t("production_dashboard_notes")}</p>
  //                         <span className="info">{t("badge_info")}</span>
  //                       </div>
  //                       <div className="flex" style={{gap: 5}}>
  //                         {t('employee')}: {row.employee_name}. {t('notes')}: {row.notes}
  //                       </div>
  //                     </div>
  //                     <div>
  //                       <div className="flex">
  //                         <UserCircle user_name={row.department || 'Production Dashboard'} size={20}></UserCircle>
  //                         <div>{row.department || 'Production Dashboard'}</div>
  //                       </div>
  //                     </div>
  //                   </div>
  //                 )
  //               })}
  //             </div>
  //           </div>
  //           <div style={{marginTop: 20}}>
  //             <div className="flex j-s-b">
  //               <div id="duties-done">
  //                 <h3>{t("duties_done")}</h3>
  //                 <p>{t("duties_subtitle")}</p>
  //               </div>
  //               <div>{t("items_count", { count: dutiesCount })}</div>
  //             </div>
  //             {dutiesCount === 0 && (<h3>{t("no_duties")}</h3>)}
  //             <div className="attention-container duties-container">
  //             {briefs_filtered.map((b: SavedBrief) => {
  //               const leadName = currentLeadName(b);
  //               const href = `/daily-brief?date=${format(parse(b.date, "yyyy-MM-dd", new Date()), "d-M-yyyy")}&department_id=${b.department_id}`;
  //               return b.findings?.map((finding: Finding, finding_i: number) => {
  //                 const authorName = leads.find((u: User) => u.id === (finding as any).user_id)?.name || leadName;
  //                 if (finding.type === 'info') return (
  //                   <div className="attention attention_finding" key={`${b.department_id}_${b.id}_attention_finding_${finding_i}`} style={{ cursor: "pointer" }} onClick={() => { window.location.href = href; }}>
  //                     <div>
  //                       <div>
  //                         <p>{t("information_finding")}</p>
  //                         <span className="info">{t("badge_info")}</span>
  //                       </div>
  //                       <div>
  //                         {finding.description}
  //                         {finding.photo && finding.photo.length > 0 && <div>
  //                           <Gallery imgsURLs={finding.photo} canDelete={false}></Gallery>
  //                         </div>}
  //                       </div>
  //                     </div>
  //                     <div>
  //                       <div>
  //                         <UserCircle user_name={b.department_name} size={20}></UserCircle>
  //                         <div>{b.department_name}</div>
  //                       </div>
  //                       <div>{[authorName, finding.created_at && formatTime(finding.created_at)].filter(Boolean).join(", ")}</div>
  //                     </div>
  //                   </div>
  //                 )
  //               })
  //             })}
  //             {briefs_filtered.flatMap((b: SavedBrief) => {
  //                 const leadName = currentLeadName(b);
  //                 const href = `/daily-brief?date=${format(parse(b.date, "yyyy-MM-dd", new Date()), "d-M-yyyy")}&department_id=${b.department_id}`;
  //                 return (b.tasks || [])
  //                   .filter((task: Task) => task.checked)
  //                   .map((task: Task) => (
  //                   <div className="attention attention_task" key={`${b.department_id}_${b.id}_attention_task_${task.id}`} style={{ cursor: "pointer" }} onClick={() => { window.location.href = href; }}>
  //                     <div>
  //                       <div>
  //                         <p>{t("completed_task")}</p>
  //                         <span className="good">{t("badge_tasks")}</span>
  //                       </div>
  //                       <div>{task.text}</div>
  //                     </div>
  //                     <div>
  //                       <div className="flex">
  //                         <UserCircle user_name={b.department_name} size={20}></UserCircle>
  //                         <div>{b.department_name}</div>
  //                       </div>
  //                       {leadName && <div>{leadName}</div>}
  //                     </div>
  //                   </div>

  //                 ));
  //               })}
  //             {briefs_filtered.map((b: SavedBrief) => {
  //               const reports_done_length = b.reports.filter((report: Report) => report.checked === true).length;
  //               const leadName = currentLeadName(b);
  //               const href = `/daily-brief?date=${format(parse(b.date, "yyyy-MM-dd", new Date()), "d-M-yyyy")}&department_id=${b.department_id}`;
  //               if (reports_done_length > 0) return (
  //                   <div className="attention attention_report" key={`${b.department_id}_${b.id}_attention_reports`} style={{ cursor: "pointer" }} onClick={() => { window.location.href = href; }}>
  //                     <div>
  //                       <div>
  //                         <p>{t("reports_progress")}</p>
  //                         <span className="good">{t("badge_reports")}</span>
  //                       </div>
  //                       <div>{reports_done_length === b.reports.length
  //                         ? t("all_reports_reviewed", { count: reports_done_length })
  //                         : t("reports_reviewed_count", { count: reports_done_length })}</div>
  //                     </div>
  //                     <div>
  //                       <div>
  //                         <UserCircle user_name={b.department_name} size={20}></UserCircle>
  //                         <div>{b.department_name}</div>
  //                       </div>
  //                       <div>{[leadName, t("done_count", { count: reports_done_length })].filter(Boolean).join(", ")}</div>
  //                     </div>
  //                   </div>
  //               )
  //             })}
  //             {briefs_filtered.map((b: SavedBrief) => {
  //               const handoff = handoffPair(b, false);
  //               const leadName = currentLeadName(b);
  //               const href = `/daily-brief?date=${format(parse(b.date, "yyyy-MM-dd", new Date()), "d-M-yyyy")}&department_id=${b.department_id}`;
  //               if (handoff) return (
  //                   <div className="attention attention_handoff" key={`${b.department_id}_${b.id}_attention_handoff`} style={{ cursor: "pointer" }} onClick={() => { window.location.href = href; }}>
  //                     <div>
  //                       <div>
  //                         <p>{t("handed_off_brief")}</p>
  //                         <span className="good">{t("badge_attention")}</span>
  //                       </div>
  //                       <div>
  //                         <div>{t("handed_off_from")}</div>
  //                         <UserCircle user_name={handoff.from} size={20}></UserCircle>
  //                         <div>{handoff.from}</div>
  //                         <div>{t("to")}</div>
  //                         <UserCircle user_name={handoff.to} size={20}></UserCircle>
  //                         <div>{handoff.to}</div>
  //                       </div>
  //                     </div>
  //                     <div>
  //                       <div>
  //                         <UserCircle user_name={b.department_name} size={20}></UserCircle>
  //                         <div>{b.department_name}</div>
  //                       </div>
  //                       {leadName && <div>{leadName}</div>}
  //                     </div>
  //                   </div>
  //               )
  //             })}
  //             </div>
  //           </div>
  //         </div>)}
  //     </div>
  //   )
  // }
