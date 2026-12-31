import { useMemo, useState } from "react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { Badge, Modal } from "@/app/src/ui";
import Gallery from "@/app/src/components/Gallery";
import { useTextTranslations } from "@/app/src/hooks/useTextTranslations";
import { isDepartmentWorkingOn } from "@/lib/date";
import type { CompanyDayOff, Department, Finding, Report, SavedBrief, Shift, Task, User } from "@/lib/types";
import { hasDepartmentEmployees } from "../dashboardActivity";
import styles from "./css/DashboardFourBlock.module.css";

interface DashboardFourBlockType {
    updatedAt: Date;
    date: string;
    timezone: string;
    briefs: SavedBrief[];
    departments: Department[];
    daysOff: CompanyDayOff[];
    shifts: Shift[];
    leads?: User[];
}

type KpiModalType = "departments" | "reports" | "findings" | "tasks";

type DepartmentRow = {
    department: Department;
    brief?: SavedBrief;
    state: "submitted" | "in_progress" | "not_started" | "off" | "no_reports";
    reportsDone: number;
    reportsTotal: number;
    href: string | null;
};

type ReportRow = {
    brief: SavedBrief;
    report: Report;
    href: string;
};

type FindingRow = {
    brief: SavedBrief;
    finding: Finding;
    author?: string;
    href: string;
};

type TaskRow = {
    brief: SavedBrief;
    task: Task;
    href: string;
};

const STATE_ORDER: Record<DepartmentRow["state"], number> = {
    in_progress: 0,
    not_started: 1,
    submitted: 2,
    no_reports: 3,
    off: 4,
};

const DashboardFourBlock = ({updatedAt, date, timezone, briefs, departments, daysOff, shifts, leads = []}: DashboardFourBlockType) => {
    const t = useTranslations("Dashboard.kpi");
    const formatter = useFormatter();
    const [activeKpi, setActiveKpi] = useState<KpiModalType | null>(null);
    const briefDateParam = date.split("-").reverse().join("-");
    const activeDepartments = departments.filter(hasDepartmentEmployees);
    const activeBriefs = briefs.filter(brief =>
        activeDepartments.some(department => department.id === brief.department_id));
    const startedBriefs: SavedBrief[] = [];
    const departmentRows: DepartmentRow[] = [];
    let notStarted = 0;
    let off = 0;
    let noReports = 0;

    for (const department of activeDepartments) {
        const brief = briefs.find(b => b.department_id === department.id);
        const activeReports = (brief?.reports ?? []).filter(report => !report.archived && !report.cancelled_at);
        const reportsDone = activeReports.filter(report => report.checked).length;
        const briefHref = brief
            ? `/daily-brief?date=${briefDateParam}&department_id=${department.id}&brief_id=${brief.id}`
            : `/daily-brief?date=${briefDateParam}&department_id=${department.id}`;
        if (brief && (brief.freezed || !brief.is_department_journal || brief.duty_count > 0 || activeReports.some(report => report.checked))) {
            startedBriefs.push(brief);
            departmentRows.push({
                department,
                brief,
                state: brief.freezed ? "submitted" : "in_progress",
                reportsDone,
                reportsTotal: activeReports.length,
                href: briefHref,
            });
        } else if (!isDepartmentWorkingOn(date, department, daysOff, shifts)) {
            off++;
            departmentRows.push({
                department,
                brief,
                state: "off",
                reportsDone,
                reportsTotal: activeReports.length,
                href: brief ? briefHref : null,
            });
        } else if (!activeReports.length) {
            noReports++;
            departmentRows.push({
                department,
                brief,
                state: "no_reports",
                reportsDone: 0,
                reportsTotal: 0,
                href: brief ? briefHref : null,
            });
        } else {
            notStarted++;
            departmentRows.push({
                department,
                brief,
                state: "not_started",
                reportsDone,
                reportsTotal: activeReports.length,
                href: briefHref,
            });
        }
    }

    departmentRows.sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || a.department.name.localeCompare(b.department.name));

    const submitted = startedBriefs.filter(b => b.freezed).length;
    const inProgress = startedBriefs.length - submitted;
    const departmentCount = startedBriefs.length + notStarted;
    const reportRows: ReportRow[] = startedBriefs
        .flatMap(brief => brief.reports
            .filter(report => !report.archived && !report.cancelled_at)
            .map(report => ({
                brief,
                report,
                href: `/daily-brief?date=${briefDateParam}&department_id=${brief.department_id}&brief_id=${brief.id}`,
            })))
        .sort((a, b) => Number(a.report.checked) - Number(b.report.checked)
            || Number(Boolean(a.report.holder_id)) - Number(Boolean(b.report.holder_id))
            || a.brief.department_name.localeCompare(b.brief.department_name)
            || a.report.name.localeCompare(b.report.name));
    const reportsFinished = reportRows.filter(item => item.report.checked).length;
    const reportsUnassigned = reportRows.filter(item => !item.report.checked && !item.report.holder_id).length;
    const findingRows: FindingRow[] = activeBriefs
        .flatMap(brief => (brief.findings ?? []).map(finding => ({
            brief,
            finding,
            author: leads.find(u => u.id === finding.user_id)?.name,
            href: `/daily-brief?date=${briefDateParam}&department_id=${brief.department_id}&brief_id=${brief.id}${finding.id ? `&finding_id=${finding.id}` : ""}`,
        })))
        .sort((a, b) => Number(b.finding.type === "high") - Number(a.finding.type === "high")
            || (b.finding.created_at || "").localeCompare(a.finding.created_at || ""));
    const high = findingRows.filter(item => item.finding.type === "high").length;
    const moderate = findingRows.filter(item => item.finding.type === "moderate").length;
    const taskRows: TaskRow[] = activeBriefs
        .flatMap(brief => (brief.tasks ?? []).map(task => ({
            brief,
            task,
            href: `/daily-brief?date=${briefDateParam}&department_id=${brief.department_id}&brief_id=${brief.id}`,
        })))
        .sort((a, b) => Number(a.task.checked) - Number(b.task.checked)
            || a.brief.department_name.localeCompare(b.brief.department_name));
    const tasksFinished = taskRows.filter(item => item.task.checked).length;
    const reportsPercent = reportRows.length ? reportsFinished / reportRows.length * 100 : 0;
    const tasksPercent = taskRows.length ? tasksFinished / taskRows.length * 100 : 0;

    const translatableTexts = useMemo(() => {
        if (!activeKpi) return [];
        const items: string[] = [];
        for (const d of activeDepartments) {
            if (d.name) items.push(d.name);
        }
        for (const b of activeBriefs) {
            if (b.department_name) items.push(b.department_name);
            for (const r of b.reports ?? []) {
                if (r.name) items.push(r.name);
            }
            for (const f of b.findings ?? []) {
                if (f.description) items.push(f.description);
            }
            for (const task of b.tasks ?? []) {
                if (task.text) items.push(task.text);
            }
        }
        return items;
    }, [activeKpi, activeDepartments, activeBriefs]);
    const tr = useTextTranslations(translatableTexts);

    const modalTitle = activeKpi === "departments"
        ? t("modal_departments_title", {count: departmentRows.length})
        : activeKpi === "reports"
            ? t("modal_reports_title", {count: reportRows.length})
            : activeKpi === "findings"
                ? t("modal_findings_title", {count: findingRows.length})
                : activeKpi === "tasks"
                    ? t("modal_tasks_title", {count: taskRows.length})
                    : "";

    const modalSubtitle = activeKpi === "departments"
        ? t("department_states", {notStarted, inProgress, submitted})
        : activeKpi === "reports"
            ? t("started_briefs_only")
            : activeKpi === "findings"
                ? `${t("high_priority", {count: high})} · ${t("moderate_priority", {count: moderate})}`
                : activeKpi === "tasks"
                    ? t("remaining", {count: taskRows.length - tasksFinished})
                    : undefined;

    return (
        <section className={styles.summary} aria-label={t("title")}>
            <div className={styles.live}>
                <span className={styles.liveLabel}>{t("today_live")}</span>
                <span>{t("updated_at", {time: formatter.dateTime(updatedAt, {hour: "numeric", minute: "2-digit", timeZone: timezone})})}</span>
                <span>· {t("refresh_interval")}</span>
            </div>
            <div className={styles.grid}>
                <button type="button" className={styles.card} onClick={() => setActiveKpi("departments")}>
                    <div className={styles.heading}>
                        <span className={`${styles.icon} ${styles.departmentsIcon}`} aria-hidden="true" />
                        <h2 className={styles.title}>{t("departments")}</h2>
                    </div>
                    <div className={styles.value}>
                        <strong>{departmentCount ? startedBriefs.length : "—"}</strong>
                        <span>{departmentCount ? t("started_of", {total: departmentCount}) : t("no_work_today")}</span>
                    </div>
                    <div className={styles.track} role="img" aria-label={t("department_states", {notStarted, inProgress, submitted})}>
                        <span className={styles.successFill} style={{width: `${departmentCount ? submitted / departmentCount * 100 : 0}%`}} />
                        <span className={styles.brandFill} style={{width: `${departmentCount ? inProgress / departmentCount * 100 : 0}%`}} />
                    </div>
                    <div className={styles.meta}>
                        <Badge tone="neutral">{t("not_started", {count: notStarted})}</Badge>
                        <Badge tone="brand">{t("in_progress", {count: inProgress})}</Badge>
                        <Badge tone="success">{t("submitted", {count: submitted})}</Badge>
                    </div>
                    {(off > 0 || noReports > 0) && <div className={styles.note}>
                        {off > 0 && <span>{t("off", {count: off})}</span>}
                        {noReports > 0 && <span>{t("no_reports", {count: noReports})}</span>}
                    </div>}
                </button>
                <button type="button" className={styles.card} onClick={() => setActiveKpi("reports")}>
                    <div className={styles.heading}>
                        <span className={`${styles.icon} ${styles.reportsIcon}`} aria-hidden="true" />
                        <h2 className={styles.title}>{t("reports")}</h2>
                    </div>
                    <div className={styles.value}>
                        <strong>{reportRows.length ? reportsFinished : "—"}</strong>
                        <span>{reportRows.length ? t("completed_of", {total: reportRows.length}) : t("no_report_items")}</span>
                        {reportRows.length > 0 && <b className={styles.percent}>{Math.round(reportsPercent)}%</b>}
                    </div>
                    <div className={styles.track} role={reportRows.length ? "progressbar" : undefined} aria-label={t("reports")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={reportRows.length ? Math.round(reportsPercent) : undefined}>
                        <span className={reportRows.length && reportsFinished === reportRows.length ? styles.successFill : styles.warningFill} style={{width: `${reportsPercent}%`}} />
                    </div>
                    <div className={styles.meta}>
                        <span>{t("remaining", {count: reportRows.length - reportsFinished})}</span>
                        <Badge tone={reportsUnassigned ? "warning" : "neutral"}>{t("unassigned", {count: reportsUnassigned})}</Badge>
                    </div>
                    <div className={styles.note}>{t("started_briefs_only")}</div>
                </button>
                <button type="button" className={styles.card} onClick={() => setActiveKpi("findings")}>
                    <div className={styles.heading}>
                        <span className={`${styles.icon} ${styles.findingsIcon}`} aria-hidden="true" />
                        <h2 className={styles.title}>{t("findings")}</h2>
                    </div>
                    <div className={styles.value}>
                        <strong>{findingRows.length}</strong>
                        <span>{t("recorded_today")}</span>
                    </div>
                    <div className={styles.track} role="img" aria-label={t("high_priority", {count: high})}>
                        <span className={styles.dangerFill} style={{width: `${findingRows.length ? high / findingRows.length * 100 : 0}%`}} />
                    </div>
                    <div className={styles.meta}>
                        <Badge tone={high ? "danger" : "neutral"}>{t("high_priority", {count: high})}</Badge>
                        <span>{t("moderate_priority", {count: moderate})}</span>
                    </div>
                </button>
                <button type="button" className={styles.card} onClick={() => setActiveKpi("tasks")}>
                    <div className={styles.heading}>
                        <span className={`${styles.icon} ${styles.tasksIcon}`} aria-hidden="true" />
                        <h2 className={styles.title}>{t("tasks")}</h2>
                    </div>
                    <div className={styles.value}>
                        <strong>{taskRows.length ? tasksFinished : "—"}</strong>
                        <span>{taskRows.length ? t("completed_of", {total: taskRows.length}) : t("no_tasks")}</span>
                        {taskRows.length > 0 && <b className={styles.percent}>{Math.round(tasksPercent)}%</b>}
                    </div>
                    <div className={styles.track} role={taskRows.length ? "progressbar" : undefined} aria-label={t("tasks")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={taskRows.length ? Math.round(tasksPercent) : undefined}>
                        <span className={taskRows.length && tasksFinished === taskRows.length ? styles.successFill : styles.brandFill} style={{width: `${tasksPercent}%`}} />
                    </div>
                    <div className={styles.meta}>
                        <span>{t("remaining", {count: taskRows.length - tasksFinished})}</span>
                    </div>
                </button>
            </div>
            <Modal open={activeKpi !== null} onClose={() => setActiveKpi(null)} title={modalTitle} subtitle={modalSubtitle} mobileSheet>
                <div className={styles.modalList}>
                    {activeKpi === "departments" && (
                        departmentRows.length > 0 ? departmentRows.map(item => {
                            const tone = item.state === "submitted"
                                ? "success"
                                : item.state === "in_progress"
                                    ? "brand"
                                    : "neutral";
                            const content = (
                                <>
                                    <div className={styles.modalItemTop}>
                                        <span className={styles.modalItemTitle}>{tr(item.department.name)}</span>
                                        <Badge tone={tone}>{t(`status_${item.state}`)}</Badge>
                                    </div>
                                    <div className={styles.modalItemMeta}>
                                        {item.reportsTotal > 0 && <span>{item.reportsDone} / {item.reportsTotal} {t("reports").toLowerCase()}</span>}
                                        {item.brief?.duties?.length ? <span>{item.brief.duties.map(d => d.name).join(", ")}</span> : null}
                                    </div>
                                </>
                            );
                            return item.href ? (
                                <Link key={item.department.id} href={item.href} className={styles.modalItemLink} onClick={() => setActiveKpi(null)}>
                                    {content}
                                </Link>
                            ) : (
                                <div key={item.department.id} className={styles.modalItem}>
                                    {content}
                                </div>
                            );
                        }) : <p className={styles.modalEmpty}>{t("empty_departments")}</p>
                    )}
                    {activeKpi === "reports" && (
                        reportRows.length > 0 ? reportRows.map(({brief, report, href}) => {
                            const holder = report.holder_name || report.planned_holder_name;
                            const tone = report.checked ? "success" : !report.holder_id ? "warning" : "neutral";
                            const statusLabel = report.checked
                                ? t("status_completed")
                                : !report.holder_id
                                    ? t("status_unassigned")
                                    : t("status_remaining");
                            return (
                                <Link key={`${brief.id}-${report.id}`} href={href} className={styles.modalItemLink} onClick={() => setActiveKpi(null)}>
                                    <div className={styles.modalItemTop}>
                                        <span className={styles.modalItemTitle}>{tr(report.name)}</span>
                                        <Badge tone={tone}>{statusLabel}</Badge>
                                    </div>
                                    <div className={styles.modalItemMeta}>
                                        <span>{tr(brief.department_name)}</span>
                                        {holder && <span>· {holder}</span>}
                                        {report.check_before && <span>· {report.check_before}</span>}
                                    </div>
                                </Link>
                            );
                        }) : <p className={styles.modalEmpty}>{t("empty_reports")}</p>
                    )}
                    {activeKpi === "findings" && (
                        findingRows.length > 0 ? findingRows.map(({brief, finding, author, href}, index) => {
                            const tone = finding.resolved ? "success" : finding.type === "high" ? "danger" : finding.type === "moderate" ? "warning" : "neutral";
                            const badgeText = finding.resolved
                                ? t("resolved")
                                : finding.type === "high"
                                    ? t("priority_high")
                                    : finding.type === "moderate"
                                        ? t("priority_moderate")
                                        : finding.type;
                            return (
                                <div key={`${brief.id}-${finding.id ?? index}`} className={styles.modalItem}>
                                    <div className={styles.modalItemTop}>
                                        <Link href={href} className={styles.modalItemTitleLink} onClick={() => setActiveKpi(null)}>
                                            {tr(finding.description)}
                                        </Link>
                                        <Badge tone={tone}>{badgeText}</Badge>
                                    </div>
                                    <div className={styles.modalItemMeta}>
                                        <span>{tr(brief.department_name)}</span>
                                        {author && <span>· {author}</span>}
                                        {finding.created_at && <span>· {formatter.dateTime(new Date(finding.created_at), {hour: "numeric", minute: "2-digit", timeZone: timezone})}</span>}
                                        <Link href={href} className={styles.modalOpenLink} onClick={() => setActiveKpi(null)}>
                                            {t("open_brief")}
                                        </Link>
                                    </div>
                                    {finding.photo && finding.photo.length > 0 && (
                                        <Gallery imgsURLs={finding.photo} canDelete={false} />
                                    )}
                                </div>
                            );
                        }) : <p className={styles.modalEmpty}>{t("empty_findings")}</p>
                    )}
                    {activeKpi === "tasks" && (
                        taskRows.length > 0 ? taskRows.map(({brief, task, href}, index) => (
                            <Link key={`${brief.id}-${task.id ?? index}`} href={href} className={styles.modalItemLink} onClick={() => setActiveKpi(null)}>
                                <div className={styles.modalItemTop}>
                                    <span className={`${styles.modalItemTitle} ${task.checked ? styles.modalItemDone : ""}`}>{tr(task.text)}</span>
                                    <Badge tone={task.checked ? "success" : "neutral"}>{task.checked ? t("status_completed") : t("status_remaining")}</Badge>
                                </div>
                                <div className={styles.modalItemMeta}>
                                    <span>{tr(brief.department_name)}</span>
                                    {task.task_type && <span>· {task.task_type}</span>}
                                </div>
                            </Link>
                        )) : <p className={styles.modalEmpty}>{t("empty_tasks")}</p>
                    )}
                </div>
            </Modal>
        </section>
    );
}

export default DashboardFourBlock;
