import { useFormatter, useTranslations } from "next-intl";
import { Badge, Card } from "@/app/src/ui";
import { isDepartmentWorkingOn } from "@/lib/date";
import type { CompanyDayOff, Department, SavedBrief, Shift } from "@/lib/types";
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
}

const DashboardFourBlock = ({updatedAt, date, timezone, briefs, departments, daysOff, shifts}: DashboardFourBlockType) => {
    const t = useTranslations("Dashboard.kpi");
    const formatter = useFormatter();
    const activeDepartments = departments.filter(hasDepartmentEmployees);
    const activeBriefs = briefs.filter(brief =>
        activeDepartments.some(department => department.id === brief.department_id));
    const startedBriefs: SavedBrief[] = [];
    let notStarted = 0;
    let off = 0;
    let noReports = 0;

    for (const department of activeDepartments) {
        const brief = briefs.find(b => b.department_id === department.id);
        if (brief && (brief.freezed || !brief.is_department_journal || brief.duty_count > 0 || brief.reports.some(report => report.checked && !report.archived && !report.cancelled_at))) {
            startedBriefs.push(brief);
        } else if (!isDepartmentWorkingOn(date, department, daysOff, shifts)) {
            off++;
        } else if (!brief?.reports.some(report => !report.archived && !report.cancelled_at)) {
            noReports++;
        } else {
            notStarted++;
        }
    }

    const submitted = startedBriefs.filter(b => b.freezed).length;
    const inProgress = startedBriefs.length - submitted;
    const departmentCount = startedBriefs.length + notStarted;
    const reports = startedBriefs.flatMap(b => b.reports.filter(report => !report.archived && !report.cancelled_at));
    const reportsFinished = reports.filter(report => report.checked).length;
    const reportsUnassigned = reports.filter(report => !report.checked && !report.holder_id).length;
    const findings = activeBriefs.flatMap(b => b.findings ?? []);
    const high = findings.filter(finding => finding.type === "high").length;
    const moderate = findings.filter(finding => finding.type === "moderate").length;
    const tasks = activeBriefs.flatMap(b => b.tasks);
    const tasksFinished = tasks.filter(task => task.checked).length;
    const reportsPercent = reports.length ? reportsFinished / reports.length * 100 : 0;
    const tasksPercent = tasks.length ? tasksFinished / tasks.length * 100 : 0;

    return (
        <section className={styles.summary} aria-label={t("title")}>
            <div className={styles.live}>
                <span className={styles.liveLabel}>{t("today_live")}</span>
                <span>{t("updated_at", {time: formatter.dateTime(updatedAt, {hour: "numeric", minute: "2-digit", timeZone: timezone})})}</span>
                <span>· {t("refresh_interval")}</span>
            </div>
            <div className={styles.grid}>
                <Card className={styles.card}>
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
                </Card>
                <Card className={styles.card}>
                    <div className={styles.heading}>
                        <span className={`${styles.icon} ${styles.reportsIcon}`} aria-hidden="true" />
                        <h2 className={styles.title}>{t("reports")}</h2>
                    </div>
                    <div className={styles.value}>
                        <strong>{reports.length ? reportsFinished : "—"}</strong>
                        <span>{reports.length ? t("completed_of", {total: reports.length}) : t("no_report_items")}</span>
                        {reports.length > 0 && <b className={styles.percent}>{Math.round(reportsPercent)}%</b>}
                    </div>
                    <div className={styles.track} role={reports.length ? "progressbar" : undefined} aria-label={t("reports")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={reports.length ? Math.round(reportsPercent) : undefined}>
                        <span className={reports.length && reportsFinished === reports.length ? styles.successFill : styles.warningFill} style={{width: `${reportsPercent}%`}} />
                    </div>
                    <div className={styles.meta}>
                        <span>{t("remaining", {count: reports.length - reportsFinished})}</span>
                        <Badge tone={reportsUnassigned ? "warning" : "neutral"}>{t("unassigned", {count: reportsUnassigned})}</Badge>
                    </div>
                    <div className={styles.note}>{t("started_briefs_only")}</div>
                </Card>
                <Card className={styles.card}>
                    <div className={styles.heading}>
                        <span className={`${styles.icon} ${styles.findingsIcon}`} aria-hidden="true" />
                        <h2 className={styles.title}>{t("findings")}</h2>
                    </div>
                    <div className={styles.value}>
                        <strong>{findings.length}</strong>
                        <span>{t("recorded_today")}</span>
                    </div>
                    <div className={styles.track} role="img" aria-label={t("high_priority", {count: high})}>
                        <span className={styles.dangerFill} style={{width: `${findings.length ? high / findings.length * 100 : 0}%`}} />
                    </div>
                    <div className={styles.meta}>
                        <Badge tone={high ? "danger" : "neutral"}>{t("high_priority", {count: high})}</Badge>
                        <span>{t("moderate_priority", {count: moderate})}</span>
                    </div>
                </Card>
                <Card className={styles.card}>
                    <div className={styles.heading}>
                        <span className={`${styles.icon} ${styles.tasksIcon}`} aria-hidden="true" />
                        <h2 className={styles.title}>{t("tasks")}</h2>
                    </div>
                    <div className={styles.value}>
                        <strong>{tasks.length ? tasksFinished : "—"}</strong>
                        <span>{tasks.length ? t("completed_of", {total: tasks.length}) : t("no_tasks")}</span>
                        {tasks.length > 0 && <b className={styles.percent}>{Math.round(tasksPercent)}%</b>}
                    </div>
                    <div className={styles.track} role={tasks.length ? "progressbar" : undefined} aria-label={t("tasks")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={tasks.length ? Math.round(tasksPercent) : undefined}>
                        <span className={tasks.length && tasksFinished === tasks.length ? styles.successFill : styles.brandFill} style={{width: `${tasksPercent}%`}} />
                    </div>
                    <div className={styles.meta}>
                        <span>{t("remaining", {count: tasks.length - tasksFinished})}</span>
                    </div>
                </Card>
            </div>
        </section>
    );
}

export default DashboardFourBlock;
