import { Department, Duty, Finding, Report, SavedBrief, Shift, User } from "@/lib/types";
import { format } from "date-fns";

interface DashboardFourBlockType {
    updatedAt: Date;
    briefs: SavedBrief[];
    filters?: {department: string[]};
    fs: Finding[];
    fs_high: Finding[];
    fs_moderate: Finding[];
    shifts: Shift[];
    departments: Department[];
    leads: User[];
}

const DashboardFourBlock = ({updatedAt, briefs, filters, fs, fs_high, fs_moderate, shifts, departments, leads}: DashboardFourBlockType) => {
    const shiftsStarted = briefs.reduce((acc: number, b: SavedBrief) => acc + b.duties.length, 0);
    const shiftsFinished = briefs.reduce((acc: number, b: SavedBrief) => 
        acc + ((b.reports.filter((report: Report) => report.checked).length === b.reports.length) && b.reports.length > 0 ? 1 : 0)  * b.duties.length
    , 0);
    const reports = briefs.flatMap((b: SavedBrief) => b.reports.filter((report: Report) => !report.archived));
    const reportsFinished = briefs.flatMap((b: SavedBrief) => b.reports.filter((r: Report) => r.checked));
    const reportsUnassigned = briefs.flatMap((b: SavedBrief) => b.reports.filter((r: Report) => !r.holder_id));
    
    const depAttention = departments.filter((dep: Department) => {
        const depBrief = briefs.find((b: SavedBrief) => b.department_id === dep.id);
        const alerts = depBrief?.findings?.filter((f: Finding) => f.type === 'high').length
        return alerts && alerts > 0;
    })

    const depOnTrack = departments.filter((dep: Department) => {
        const depBrief = briefs.find((b: SavedBrief) => b.department_id === dep.id);
        if (!depBrief?.duties.length) return false;
        const alerts = depBrief?.findings?.filter((f: Finding) => f.type === 'high').length
        return !alerts;
    })

    return (
        <div>
            <div className="flex gap-2 fs-9">
                <div style={{color: "#12B76A"}} className="fw-semibold">● LIVE</div>
                <div style={{color: "#98A2B3"}}>Updated at {format(updatedAt, "hh:mm aa")}</div>
                <div style={{color: "#98A2B3"}}>·</div>
                <div style={{color: "#98A2B3"}}>refreshes every 1 min</div>
            </div>
            <div className="four-block four-block-new mt-2">
                <div img-id="flag">
                    <h1>Open Findings</h1>
                    <div className="flex gap-1 mb-2">
                        <div>{fs.length}</div>
                        <div>open</div>
                    </div>
                    <div className="progress-bar"><span style={{width: (!fs_high.length || !fs.length ? "0" : fs_high.length / fs.length * 100) + "%", backgroundColor: "#F04438"}}></span></div>
                    <span className="flex gap-1">
                        <div className="red red-background">
                            <div>{fs_high.length}</div>
                            <div>high priority</div>
                        </div>
                        <div>
                            <div>{fs_moderate.length}</div>
                            <div>moderate priority</div>
                        </div>
                    </span>
                </div>
                <div img-id="clock-green">
                    <h1>Shifts</h1>
                    <div className="flex gap-1 mb-2">
                        <div>{shiftsStarted}</div>
                        <div>/ {leads.length} opened</div>
                    </div>
                    <div className="progress-bar"><span style={{width: (!leads.length || !shiftsStarted ? "0" : shiftsStarted / leads.length * 100) + "%", backgroundColor: "#12B76A"}}></span></div>
                    <span className="flex gap-1">
                        <div className="orange orange-background">
                            <div>{leads.length - shiftsStarted}</div>
                            <div>not opened</div>
                        </div>
                        <div>
                            <div>{shiftsFinished}</div>
                            <div>closed</div>
                        </div>
                    </span>
                </div>
                <div img-id="document-yellow-new">
                    <h1>Board Completion</h1>
                    <div className="flex gap-1 mb-2">
                        <div>{reportsFinished.length}</div>
                        <div>/ {reports.length} items</div>
                    </div>
                    <div className="progress-bar"><span style={{width: (!reports.length || !reportsFinished.length ? "0" : reportsFinished.length / reports.length * 100) + "%", backgroundColor: "#F79009"}}></span></div>
                    <span className="flex gap-1">
                        <div className="orange orange-background">
                            <div>{reportsUnassigned.length}</div>
                            <div>unassigned</div>
                        </div>
                        <div></div>
                    </span>
                </div>
                <div img-id="house-dark-blue">
                    <h1>Department Progress</h1>
                    <div className="flex gap-1 mb-2">
                        <div>{depOnTrack.length}</div>
                        <div>/ {departments.length} on track</div>
                    </div>
                    <div className="progress-bar" style={{display: "flex", flexDirection: "row", justifyContent: "left"}}>
                        <span style={{width: (!depOnTrack.length || !departments.length ? "0" : depOnTrack.length / departments.length * 100) + "%", backgroundColor: "#12B76A"}}></span>
                        <span style={{width: (!depAttention.length || !departments.length ? "0" : depAttention.length / departments.length * 100) + "%", backgroundColor: "#F04438"}}></span>

                    </div>
                    <span className="flex gap-1">
                        <div className="red red-background">
                            <div>{depAttention.length}</div>
                            <div>need{depAttention.length === 1 && "s"} attention</div>
                        </div>
                        <div>
                            <div>{departments.length - depAttention.length - depOnTrack.length}</div>
                            <div>off this day</div>
                        </div>
                    </span>
                </div>
            </div>
        </div>
    )
}

export default DashboardFourBlock;