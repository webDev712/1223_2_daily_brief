import UserCircle from "@/app/src/components/UserCircle";
import VideoGuide from "@/app/src/components/VideoGuide";
import { Company, Department, Finding, SavedBrief, User } from "@/lib/types";
import { Dispatch, SetStateAction, useEffect, useState } from "react";
import { _Translator } from "next-intl";
import format from "date-fns/format";
import capitalize from "@/lib/text";
import { hasDepartmentEmployees } from "../dashboardActivity";
import './css/DashboardHeader.css';

interface DashboardHeaderProps {
    company?: Company;
    updating?: boolean;
    filters?: {department: string[]};
    setFilters?: Dispatch<SetStateAction<{department: string[]}>>;
    departments?: Department[];
    user?: User;
    t?: _Translator<Record<string, any>>;
    reload: () => Promise<void>;
    briefs: SavedBrief[];
    fs: Finding[];
    fs_high: Finding[];
    fs_moderate: Finding[];
}

const DashboardHeader = ({company, filters, setFilters, departments, user, t, reload, briefs, fs, fs_high, fs_moderate, updating}: DashboardHeaderProps) => {
    if (!company || !filters || !setFilters || !departments || !user || !t) return (<div></div>)
    const [filtersLocal, setFiltersLocal] = useState<{department: string[]}>({ 
        department: departments.filter((dep: Department) => dep.is_main && dep.id).map((dep: Department) => dep.id) });
    useEffect(() => {setFilters(filtersLocal);}, [])
    const [depNameFilter, setDepNameFilter] = useState("");
    const [showOptions, setShowOptions] = useState(false);
    const toggleFiltersDep = (value: string) => {
        if (filtersLocal.department.some((dep: string) => dep === value))
            setFiltersLocal(prev => {return {...prev, department: prev.department.filter((dep: string) => dep !== value)}})
        else
            setFiltersLocal(prev => {return {...prev, department: [...prev.department, value]}})
    }

    const activeDepartments = departments.filter(hasDepartmentEmployees);
    const depAttention = activeDepartments.filter((dep: Department) => {
        const depBrief = briefs.find((b: SavedBrief) => b.department_id === dep.id);
        const alerts = depBrief?.findings?.filter((f: Finding) => f.type === 'high').length
        return alerts && alerts > 0;
    })

    const depOnTrack = activeDepartments.filter((dep: Department) => !depAttention.some((dep_local: Department) => dep_local.id === dep.id))

    return (
        <div className="flex">
            <div>
            <h1 className="mb-1">Director Dashboard</h1>
            <div className="flex gap-2 fs-7 fw-semibold" style={{color: "#667085"}}>
                <div>{company.name}</div>
                <div>·</div>
                <div>{format(new Date(), "EEEE, MMMM d, yyyy")}</div>
                <div>·</div>
                <div style={{color: "#98A2B3"}}>{Intl.DateTimeFormat().resolvedOptions().timeZone}</div>
            </div>
            </div>
            <div className="flex gap-3 select-dep-cont">
            <div className="select">
                <div className="display" onClick={() => {setFiltersLocal(filters); setShowOptions(prev => !prev);}}>
                    {(() => {
                        let result = "All departments";
                        if (filters.department.length > 1) result = `${filters.department.length} departments`;
                        else result = capitalize(departments.find((dep: Department) => dep.id === filters.department[0])?.name ?? 'No departments')
                        if (filters.department.length === departments.filter((dep: Department) => dep.is_main).length) result = "All departments"
                        return result;
                    })()}
                </div>
                {showOptions && (
                    <div className="options">
                        <input type="text" className="filter" placeholder="Search departments" value={depNameFilter} onChange={(e) => setDepNameFilter(e.target.value)} />
                        <label onClick={() => {
                                if (filtersLocal.department.length === departments.filter((dep: Department) => dep.is_main).length) 
                                    setFiltersLocal(prev => {return {...prev, department: []}})
                                else
                                    setFiltersLocal(prev => {return {...prev, department: departments.filter((dep: Department) => dep.is_main).map((dep: Department) => dep.id)}})
                            }} className={(filtersLocal.department.length === departments.filter((dep: Department) => dep.is_main).length ? "selected " : "") + "option"}>
                            <div>All departments</div>
                            <div>{departments.filter((dep: Department) => dep.is_main).length}</div>
                        </label>
                        <span>NEEDS ATTENTION · {depAttention.length}</span>
                        {depAttention.length ? depAttention.map((dep: Department) => {
                            const depBrief = briefs.find((b: SavedBrief) => b.department_id === dep.id);
                            const alerts = (depBrief?.findings?.filter((f: Finding) => f.type === 'high') || []).length
                            const alertsStr = `${alerts} alert${alerts !== 1 ? 's' : ''}`
                            if (dep.is_main && (depNameFilter === "" || dep.name.toLowerCase().includes(depNameFilter.toLowerCase())))
                                return (
                                <label key={`dashboard_filter_department_${dep.id}`} className={(filtersLocal.department.filter((dep_local: string) => dep_local === dep.id).length > 0 ? "selected " : "") + "option"} onClick={() => {toggleFiltersDep(dep.id)}}>
                                    <div className={"round-" + (alerts > 1 ? "red" : "orange")}>{dep.name}</div>
                                    <div>{alertsStr}</div>
                                </label>)}) : 
                                (<div className="no-filtered">Every department is on track</div>)}
                        <span>ON TRACK · {depOnTrack.length}</span>
                        {depOnTrack.length ? depOnTrack.map((dep: Department) => {
                            if (dep.is_main && (depNameFilter === "" || dep.name.toLowerCase().includes(depNameFilter.toLowerCase())))
                                return (
                                <label key={`dashboard_filter_department_${dep.id}`} className={(filtersLocal.department.filter((dep_local: string) => dep_local === dep.id).length > 0 ? "selected " : "") + "option"} onClick={() => {toggleFiltersDep(dep.id)}}>
                                    <div className="round-green">{dep.name}</div>
                                    <div>On track</div>
                                </label>)}) :
                                (<div className="no-filtered">Every department needs attention</div>)}

                        <div>
                            <div className="" onClick={() => {setShowOptions(false)}}>Cancel</div>
                            <div className={(filtersLocal.department.length === 0 ? "d " : "") + "button-d-bl"} onClick={() => {if (filtersLocal.department.length === 0) return; setFilters(filtersLocal); setShowOptions(false)}}>Apply · {filtersLocal.department.length}</div>
                        </div>
                    </div>
                )}
            </div>
            <div className={"reload" + (updating ? " is-loading" : "")} aria-busy={updating} title={updating ? t("updating") : undefined} onClick={() => {reload()}}></div>
            <VideoGuide />
            <div className="flex user-block">
                <div>
                <div>{user.name}</div>
                <div>{user.id === company?.main_admin_id ? "Owner" : capitalize(user.role)}</div>
                </div>
                <UserCircle user_name={user.name} size={30} round={true}></UserCircle>
            </div>
            </div>
        </div>
    )
}

export default DashboardHeader;