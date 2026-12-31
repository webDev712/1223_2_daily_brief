import UserCircle from "@/app/src/components/UserCircle";
import VideoGuide from "@/app/src/components/VideoGuide";
import { Company, Department, Finding, SavedBrief, User } from "@/lib/types";
import { Dispatch, SetStateAction, useEffect, useMemo, useState } from "react";
import { _Translator } from "next-intl";
import format from "date-fns/format";
import { enUS, es } from "date-fns/locale";
import capitalize from "@/lib/text";
import { useTextTranslations } from "@/app/src/hooks/useTextTranslations";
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
    locale?: string;
    reload: () => Promise<void>;
    briefs: SavedBrief[];
    fs: Finding[];
    fs_high: Finding[];
    fs_moderate: Finding[];
}

const DashboardHeader = ({company, filters, setFilters, departments, user, t, locale = "en", reload, briefs, fs, fs_high, fs_moderate, updating}: DashboardHeaderProps) => {
    const departmentNames = useMemo(() => (departments ?? []).map((dep) => dep.name), [departments]);
    const tr = useTextTranslations(departmentNames);
    const [filtersLocal, setFiltersLocal] = useState<{department: string[]}>({ 
        department: (departments ?? []).filter((dep: Department) => dep.is_main && dep.id).map((dep: Department) => dep.id) });
    useEffect(() => {if (setFilters) setFilters(filtersLocal);}, [])
    const [depNameFilter, setDepNameFilter] = useState("");
    const [showOptions, setShowOptions] = useState(false);
    if (!company || !filters || !setFilters || !departments || !user || !t) return (<div></div>)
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

    const isEs = locale.startsWith("es");
    const dateLocale = isEs ? es : enUS;
    const headerDateFormat = isEs ? "EEEE, d 'de' MMMM 'de' yyyy" : "EEEE, MMMM d, yyyy";

    return (
        <div className="flex">
            <div>
            <h1 className="mb-1">{t("header.title")}</h1>
            <div className="flex gap-2 fs-7 fw-semibold" style={{color: "#667085"}}>
                <div>{company.name}</div>
                <div>·</div>
                <div>{format(new Date(), headerDateFormat, { locale: dateLocale })}</div>
                <div>·</div>
                <div style={{color: "#98A2B3"}}>{Intl.DateTimeFormat().resolvedOptions().timeZone}</div>
            </div>
            </div>
            <div className="flex gap-3 select-dep-cont">
            <div className="select">
                <div className="display" onClick={() => {setFiltersLocal(filters); setShowOptions(prev => !prev);}}>
                    {(() => {
                        let result = t("header.all_departments");
                        if (filters.department.length > 1) result = t("header.departments_count", { count: filters.department.length });
                        else result = capitalize(tr(departments.find((dep: Department) => dep.id === filters.department[0])?.name) || t("header.no_departments"))
                        if (filters.department.length === departments.filter((dep: Department) => dep.is_main).length) result = t("header.all_departments")
                        return result;
                    })()}
                </div>
                {showOptions && (
                    <div className="options">
                        <input type="text" className="filter" placeholder={t("header.search_departments")} value={depNameFilter} onChange={(e) => setDepNameFilter(e.target.value)} />
                        <label onClick={() => {
                                if (filtersLocal.department.length === departments.filter((dep: Department) => dep.is_main).length) 
                                    setFiltersLocal(prev => {return {...prev, department: []}})
                                else
                                    setFiltersLocal(prev => {return {...prev, department: departments.filter((dep: Department) => dep.is_main).map((dep: Department) => dep.id)}})
                            }} className={(filtersLocal.department.length === departments.filter((dep: Department) => dep.is_main).length ? "selected " : "") + "option"}>
                            <div>{t("header.all_departments")}</div>
                            <div>{departments.filter((dep: Department) => dep.is_main).length}</div>
                        </label>
                        <span>{t("header.needs_attention_count", { count: depAttention.length })}</span>
                        {depAttention.length ? depAttention.map((dep: Department) => {
                            const depBrief = briefs.find((b: SavedBrief) => b.department_id === dep.id);
                            const alerts = (depBrief?.findings?.filter((f: Finding) => f.type === 'high') || []).length
                            const alertsStr = t("header.alerts_count", { count: alerts })
                            if (dep.is_main && (depNameFilter === "" || dep.name.toLowerCase().includes(depNameFilter.toLowerCase()) || tr(dep.name).toLowerCase().includes(depNameFilter.toLowerCase())))
                                return (
                                <label key={`dashboard_filter_department_${dep.id}`} className={(filtersLocal.department.filter((dep_local: string) => dep_local === dep.id).length > 0 ? "selected " : "") + "option"} onClick={() => {toggleFiltersDep(dep.id)}}>
                                    <div className={"round-" + (alerts > 1 ? "red" : "orange")}>{tr(dep.name)}</div>
                                    <div>{alertsStr}</div>
                                </label>)}) : 
                                (<div className="no-filtered">{t("header.all_on_track")}</div>)}
                        <span>{t("header.on_track_count", { count: depOnTrack.length })}</span>
                        {depOnTrack.length ? depOnTrack.map((dep: Department) => {
                            if (dep.is_main && (depNameFilter === "" || dep.name.toLowerCase().includes(depNameFilter.toLowerCase()) || tr(dep.name).toLowerCase().includes(depNameFilter.toLowerCase())))
                                return (
                                <label key={`dashboard_filter_department_${dep.id}`} className={(filtersLocal.department.filter((dep_local: string) => dep_local === dep.id).length > 0 ? "selected " : "") + "option"} onClick={() => {toggleFiltersDep(dep.id)}}>
                                    <div className="round-green">{tr(dep.name)}</div>
                                    <div>{t("header.on_track")}</div>
                                </label>)}) :
                                (<div className="no-filtered">{t("header.all_need_attention")}</div>)}

                        <div>
                            <div className="" onClick={() => {setShowOptions(false)}}>{t("header.cancel")}</div>
                            <div className={(filtersLocal.department.length === 0 ? "d " : "") + "button-d-bl"} onClick={() => {if (filtersLocal.department.length === 0) return; setFilters(filtersLocal); setShowOptions(false)}}>{t("header.apply_count", { count: filtersLocal.department.length })}</div>
                        </div>
                    </div>
                )}
            </div>
            <div className={"reload" + (updating ? " is-loading" : "")} aria-busy={updating} title={updating ? t("updating") : undefined} onClick={() => {reload()}}></div>
            <VideoGuide />
            <div className="flex user-block">
                <div>
                <div>{user.name}</div>
                <div>{user.id === company?.main_admin_id ? t("header.owner") : capitalize(user.role)}</div>
                </div>
                <UserCircle user_name={user.name} size={30} round={true}></UserCircle>
            </div>
            </div>
        </div>
    )
}

export default DashboardHeader;