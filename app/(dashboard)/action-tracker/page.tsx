'use client';

import { act, useEffect, useRef, useState } from 'react';
import { Company, Action, DailyLogRow, Department, FiltersData, IdName, User } from '@/lib/types';
import { fetchCachedJson, getCachedJson } from '@/lib/clientCache';
import './page.css'
import DatePicker, { registerLocale } from 'react-datepicker';
import { differenceInCalendarDays, format, parse } from 'date-fns';
import { es, enUS } from 'date-fns/locale';
import { useLocale, useTranslations } from "next-intl";
import capitalize from '@/lib/text';
import Loader from '@/app/src/components/Loader';
import SmallLoader from '@/app/src/components/SmallLoader';
import getColorsFromName from '@/lib/color';
import { useUser } from '@/app/src/components/UserProvider';
import { getActionLogCategories } from '@/lib/config';
import UserCircle from '@/app/src/components/UserCircle';
import formatDateWithoutTimezone from '@/lib/date';
import { safeUUID } from '@/lib/uuid';
import { toast } from 'sonner';
import { sendMessageGlobal } from '@/app/src/components/Chat';
import {
    DateRangePicker,
    createStaticRanges,
    type Range,
    type RangeKeyDict,
} from "react-date-range";
import {
    startOfDay,
    endOfDay,
    subDays,
    subWeeks,
    subMonths,
    startOfWeek,
    endOfWeek,
    startOfMonth,
    endOfMonth,
} from "date-fns";
import "react-date-range/dist/styles.css";
import "react-date-range/dist/theme/default.css";
import ImageUploader from '@/app/src/components/ImageUploader';
import { getImageUrl, imagePattern } from '@/lib/img';
import Link from 'next/link';
import MentionsHelper from '@/app/src/components/MentionsHelper';
import InvenassetSupplyPicker, {
    InvenassetSupplyDraftItem,
    InvenassetSupplyProductOption,
    InvenassetSupplyWarehouseOption,
} from '@/app/src/components/InvenassetSupplyPicker';

registerLocale('es', es);

export default function ActionTracker () {
    const t = useTranslations('actionTracker');
    const tBrief = useTranslations('DailyBrief');
    const locale = useLocale();

    const isEs = locale.startsWith('es');
    const dateLocale = isEs ? es : enUS;

    // The DB / API values ("Unset", "In progress", "Resolved", "Low", "Med", "High")
    // stay in English. Only the displayed labels are translated.
    const statusLabel = (status: string) => {
        switch (status.toLowerCase()) {
            case 'unset': return t('status.unset');
            case 'in progress': return t('status.inProgress');
            case 'resolved': return t('status.resolved');
            default: return capitalize(status);
        }
    };
    const severityLabel = (severity: string) => {
        switch (severity.toLowerCase()) {
            case 'low': return t('severity.low');
            case 'med': return t('severity.med');
            case 'high': return t('severity.high');
            default: return capitalize(severity);
        }
    };

    const [reload, setReload] = useState(0);
    const [loading, setLoading] = useState(true);
    const referencesLoadedRef = useRef(false);
    const lastReloadRef = useRef(0);
    const user = useUser();
    
    const defaultFilters = {
        fromDate: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000),
        toDate: new Date(),
        status: '',
        employee: '',
        department: '',
        severity: '',
        category: '',
    }
    const [filters, setFilters] = useState(defaultFilters);
    const [filtersData, setFiltersData] = useState<FiltersData>();
    const [page, setPage] = useState(1);
    const pageSize = 20;

    const [auditLogData, setAuditLogData] = useState<DailyLogRow[]>([]);
    const [resultsCount, setResultsCount] = useState(0);
    const [departments, setDepartments] = useState<Department[]>([]);
    const [users, setUsers] = useState<User[]>([])
    const categories = getActionLogCategories().sort((a: IdName, b: IdName) => a.name.localeCompare(b.name));
    const visibleCategories = categories.filter(c => c.name !== 'Invenasset');
    const [showAdd, setShowAdd] = useState(false);
    const [showDelete, setShowDelete] = useState(false);
    const [showResolve, setShowResolve] = useState(false);
    const [rowToResolve, setRowToResolve] = useState<DailyLogRow | null>(null);

    const datePresets = createStaticRanges([
    {
        label: t('presets.today'),
        range: () => ({
            startDate: startOfDay(new Date()),
            endDate: endOfDay(new Date()),
        }),
    },
    {
        label: t('presets.yesterday'),
        range: () => ({
            startDate: startOfDay(subDays(new Date(), 1)),
            endDate: endOfDay(subDays(new Date(), 1)),
        }),
    },
    {
        label: t('presets.last7Days'),
        range: () => ({
            startDate: startOfDay(subDays(new Date(), 6)),
            endDate: endOfDay(new Date()),
        }),
    },
    {
        label: t('presets.lastWeek'),
        range: () => ({
            startDate: startOfWeek(subWeeks(new Date(), 1), {
                weekStartsOn: 1,
            }),
            endDate: endOfWeek(subWeeks(new Date(), 1), {
                weekStartsOn: 1,
            }),
        }),
    },
    {
        label: t('presets.last30Days'),
        range: () => ({
            startDate: startOfDay(subDays(new Date(), 29)),
            endDate: endOfDay(new Date()),
        }),
    },
    {
        label: t('presets.lastMonth'),
        range: () => ({
            startDate: startOfMonth(subMonths(new Date(), 1)),
            endDate: endOfMonth(subMonths(new Date(), 1)),
        }),
    },
]);
    const [draftRange, setDraftRange] = useState<Range>({
        startDate: filters.fromDate,
        endDate: filters.toDate,
        key: "selection",
    });
    
    const defaultNewAuditLogRow = {
        date: new Date().toISOString(),
        user_id: user.id,
        department_id: '',
        shift: '10 AM - 6 PM',
        category: visibleCategories[0]?.name ?? '',
        severity: 'Low',
        date_resolved: null,
        text: '',
        status: 'Unset',
        actions: null,
    }
    const [auditLogRowToAdd, setAuditLogRowToAdd] = useState<DailyLogRow>(defaultNewAuditLogRow);
    const [invenassetConnected, setInvenassetConnected] = useState(false);
    const [invenassetTarget, setInvenassetTarget] = useState<'' | 'equipment' | 'supply'>('');
    const [invenassetOptions, setInvenassetOptions] = useState<{
        equipments: {id: number; name: string; custom_id: string; warehouse: string}[];
        issue_types: {id: number; name: string; name_es: string}[];
        assignees: {id: number; name: string; daily_brief_user_id?: string | null; matched?: boolean}[];
    } | null>(null);
    const [invenassetLoading, setInvenassetLoading] = useState(false);
    const [invenassetError, setInvenassetError] = useState('');
    const [invenassetEquipment, setInvenassetEquipment] = useState('');
    const [invenassetType, setInvenassetType] = useState('11');
    const [invenassetAssignee, setInvenassetAssignee] = useState('');
    const [invenassetSupplyOptions, setInvenassetSupplyOptions] = useState<{
        warehouses: InvenassetSupplyWarehouseOption[];
        products: InvenassetSupplyProductOption[];
    } | null>(null);
    const [invenassetSupplyLoading, setInvenassetSupplyLoading] = useState(false);
    const [invenassetSupplyError, setInvenassetSupplyError] = useState('');
    const [invenassetSupplyWarehouse, setInvenassetSupplyWarehouse] = useState('');
    const [invenassetSupplyItems, setInvenassetSupplyItems] = useState<InvenassetSupplyDraftItem[]>([]);
    const isInvenassetEquipment = invenassetConnected && !auditLogRowToAdd.id && invenassetTarget === 'equipment';
    const isInvenassetSupply = invenassetConnected && !auditLogRowToAdd.id && invenassetTarget === 'supply';
    const resetInvenassetFields = () => {
        setInvenassetTarget('');
        setInvenassetEquipment('');
        setInvenassetType('11');
        setInvenassetAssignee('');
        setInvenassetError('');
        setInvenassetSupplyItems([]);
        setInvenassetSupplyError('');
    };
    const [rowShowActions, setRowShowActions] = useState<DailyLogRow | null>(null);

    const [actionToAdd, setActionToAdd] = useState('');
    const [findingCursor, setFindingCursor] = useState(0);
    const [findingFocused, setFindingFocused] = useState(false);
    const findingTextareaRef = useRef<HTMLTextAreaElement>(null);
    const [mentionedUsers, setMentionedUsers] = useState<string[]>([]);
    const syncMentionedUsers = (text: string) => {
    const remainingUsers = users.filter(user => text.includes(`@${user.name}`))
        .map(user => user.id);

        setMentionedUsers(remainingUsers);
    };

    const sendActionTrackerRow = async (newActionTrackerRow: DailyLogRow | null) => {
        if (!newActionTrackerRow) {
            console.log('sendActionTrackerRow error - newActionTrackerRow is null or undefined');
            return false;
        }
        const sendInvenasset = !newActionTrackerRow.id && isInvenassetEquipment;
        const sendInvenassetSupply = !newActionTrackerRow.id && isInvenassetSupply;
        const selectedInvenassetAssignee = sendInvenasset
            ? invenassetOptions?.assignees.find(a => String(a.id) === invenassetAssignee)
            : undefined;
        setLoading(true);
        newActionTrackerRow = {
            ...newActionTrackerRow,
            ...(sendInvenasset ? {
                category: 'Invenasset',
                assigned_to_user_id: selectedInvenassetAssignee?.daily_brief_user_id ?? null,
            } : (sendInvenassetSupply ? {
                category: 'Invenasset',
                assigned_to_user_id: null,
            } : {})),
            date_resolved: newActionTrackerRow.status === 'Resolved' ? (newActionTrackerRow.date_resolved ?? new Date().toISOString()) : null,
            date: newActionTrackerRow.date.length > 10 ? formatDateWithoutTimezone(newActionTrackerRow.date) : newActionTrackerRow.date
        }

        
        const action_tracker_res = await fetch('/api/daily_log', {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify(sendInvenasset ? {
                ...newActionTrackerRow,
                invenasset: {
                    equipment: Number(invenassetEquipment),
                    type: Number(invenassetType),
                    assignee: invenassetAssignee,
                },
            } : (sendInvenassetSupply ? {
                ...newActionTrackerRow,
                invenasset: {
                    target: 'supply',
                    warehouse_id: Number(invenassetSupplyWarehouse),
                    warehouse_name: invenassetSupplyOptions?.warehouses.find(w => String(w.id) === invenassetSupplyWarehouse)?.name || '',
                    items: invenassetSupplyItems
                        .map(it => ({ product_id: it.product_id, qty: Number(it.qty) }))
                        .filter(it => it.product_id > 0 && it.qty > 0),
                },
            } : newActionTrackerRow))
        });
        if (!action_tracker_res.ok){
            const errData = await action_tracker_res.json().catch(() => null);
            const key = errData?.error ? `errors.${errData.error}` : '';
            toast.error(key && tBrief.has(key) ? tBrief(key) : (errData?.error || 'Error while sending Action Tracker Row.'));
            setLoading(false);
            return false;
        }
        if (!newActionTrackerRow.id && newActionTrackerRow.user_id !== user.id) {
            sendMessageGlobal({
                text: t('actionsList.youAreActionOwner', {
                    action: newActionTrackerRow.text.slice(0,20),
                }),
                from_user: user.id,
                to_user: newActionTrackerRow.user_id,
                timestamp: new Date()
            },
            user,
            users.find((a: User) => a.id === newActionTrackerRow.user_id))
        }
        if (rowShowActions){
            setRowShowActions(newActionTrackerRow);
            setActionToAdd('');
        }
        if (mentionedUsers.length > 0) {
            mentionedUsers.map((user_id: string) => {
                if (user_id !== user.id)
                    sendMessageGlobal({
                        text: t('actionsList.mentionedNotification', {
                            action: newActionTrackerRow.text.slice(0,20),
                        }),
                        from_user: user.id,
                        to_user: user_id,
                        timestamp: new Date()
                    },
                    user,
                    users.find((a: User) => a.id === user_id))
            })
            setMentionedUsers([]);
        }
        setLoading(false);
        setShowAdd(false);
        resetInvenassetFields();
        setReload(reload + 1);
        setShowResolve(false);
        toast.success(t('toast.updated'));
        return true;
    }
    const [actionImage, setActionImage] = useState('');


    const deleteActionTrackerRow = async (id: string | null) => {
        if (id === null) return;
        setLoading(true);
        const action_tracker_res = await fetch('/api/daily_log', {
            method: "DELETE",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({id: id})
        });
        if (!action_tracker_res.ok){
            console.error('Error while deleting Action Tracker Row.');
            setLoading(false);
            return 0;
        }
        setLoading(false);
        setShowAdd(false);
        setShowDelete(false);
        setReload(reload + 1);
        toast.success(t('toast.deleted'))
    }
    const [showDateRange, setShowDateRange] = useState(false);

    useEffect(() => {
        let active = true;
        const query = `fromDate=${format(filters.fromDate, 'yyyy-MM-dd')}&toDate=${format(filters.toDate, 'yyyy-MM-dd')}&status=${filters.status}&employee=${filters.employee}&department=${filters.department}&severity=${filters.severity}&category=${filters.category}&page=${page}&pageSize=${pageSize}`;
        const reloadChanged = reload !== lastReloadRef.current;
        const needReferences = !referencesLoadedRef.current;
        lastReloadRef.current = reload;
        const load = async () => {
            if (needReferences) setLoading(true);
            const rowsOnlyParam = !needReferences && !reloadChanged ? '&rows_only=true' : '';
            const results = await Promise.all([
                fetch(`/api/daily_log?${query}&sync=false${rowsOnlyParam}`).then(async res => {
                    if (!res.ok) throw new Error("Failed to load action_log data");
                    return res.json();
                }),
                needReferences
                    ? fetch(`/api/departments`).then(async res => {
                        if (!res.ok) throw new Error("Failed to load departments");
                        return res.json();
                    })
                    : Promise.resolve(null),
                needReferences
                    ? fetchCachedJson<User[]>(`/api/users`, {
                        onUpdate: (fresh) => {
                            if (active) setUsers(fresh);
                        },
                    })
                    : Promise.resolve(null),
                needReferences
                    ? fetchCachedJson<Company[]>('/api/company', {
                        onUpdate: (fresh) => {
                            if (active) setInvenassetConnected(fresh[0]?.invenasset_connected === true);
                        },
                    }).catch(() => [])
                    : Promise.resolve(null),
            ]).catch((err) => {
                console.error(err);
                return null;
            });

            if (!active) return;
            if (!results) {
                setLoading(false);
                return;
            }
            const [actionLogResult, departmentsResult, usersResult, companyResult] = results;

            if (actionLogResult.filterArrays && (!rowsOnlyParam || needReferences || reloadChanged)) {
                setFiltersData(actionLogResult.filterArrays);
            }
            setAuditLogData(actionLogResult.rows);
            setResultsCount(actionLogResult.count);

            if (departmentsResult && usersResult) {
                const sortedDepartments = [...departmentsResult].sort((a: Department, b: Department) => a.name.localeCompare(b.name));
                setDepartments(sortedDepartments);
                setUsers(usersResult);
                setAuditLogRowToAdd(prev => ({
                    ...prev,
                    ...(sortedDepartments.length > 0 ? { department_id: sortedDepartments[0].id } : {}),
                    ...(usersResult.length > 0 ? { user_id: usersResult[0].id } : {}),
                }));
            }

            const connected = companyResult
                ? companyResult[0]?.invenasset_connected === true
                : invenassetConnected;
            if (companyResult) {
                setInvenassetConnected(connected);
            }
            referencesLoadedRef.current = true;
            setLoading(false);

            if (connected) {
                fetch(`/api/daily_log?${query}&rows_only=true`)
                    .then(async res => (res.ok ? res.json() : null))
                    .then(fresh => {
                        if (!active || !fresh?.rows) return;
                        setAuditLogData(fresh.rows);
                        setResultsCount(fresh.count);
                    })
                    .catch(() => {});
            }
        };
        load();
        return () => {
            active = false;
        };
    }, [reload, page])

    useEffect(() => {
        if (!invenassetConnected) return;
        const timer = setTimeout(() => {
            void fetchCachedJson('/api/integrations/invenasset/options', { freshMs: 30000, ttlMs: 300000 }).catch(() => {});
            void fetchCachedJson('/api/integrations/invenasset/options?target=supply', { freshMs: 30000, ttlMs: 300000 }).catch(() => {});
        }, 800);
        return () => clearTimeout(timer);
    }, [invenassetConnected]);

    useEffect(() => {
        if (!showAdd || !!auditLogRowToAdd.id || !isInvenassetEquipment) return;
        let active = true;
        let settled = false;
        const url = '/api/integrations/invenasset/options';
        const cached = getCachedJson<typeof invenassetOptions>(url);
        if (!cached) {
            Promise.resolve().then(() => {
                if (active && !settled) setInvenassetLoading(true);
            });
        }
        fetchCachedJson<NonNullable<typeof invenassetOptions>>(url, {
            freshMs: 30000,
            ttlMs: 300000,
            staleWhileRevalidate: true,
            onUpdate: (data) => {
                if (active) setInvenassetOptions(data);
            },
        })
            .then(data => {
                settled = true;
                if (active) {
                    setInvenassetError('');
                    setInvenassetOptions(data);
                }
            }).catch(error => {
                settled = true;
                if (active && !cached) {
                    setInvenassetOptions(null);
                    if (error.message === 'invenasset_not_connected') {
                        setInvenassetConnected(false);
                        setInvenassetTarget('');
                    } else {
                        setInvenassetError('invenasset_unavailable');
                    }
                }
            }).finally(() => {if (active) setInvenassetLoading(false)});
        return () => { active = false; };
    }, [showAdd, auditLogRowToAdd.id, isInvenassetEquipment]);
    useEffect(() => {
        if (!showAdd || !!auditLogRowToAdd.id || !isInvenassetSupply) return;
        let active = true;
        let settled = false;
        const url = '/api/integrations/invenasset/options?target=supply';
        const applySupplyData = (data: NonNullable<typeof invenassetSupplyOptions>) => {
            setInvenassetSupplyOptions(data);
            if (Array.isArray(data.warehouses) && data.warehouses.length > 0) {
                setInvenassetSupplyWarehouse(prev => prev && data.warehouses.some((w: InvenassetSupplyWarehouseOption) => String(w.id) === prev) ? prev : String(data.warehouses[0].id));
            }
        };
        const cached = getCachedJson<typeof invenassetSupplyOptions>(url);
        if (!cached) {
            Promise.resolve().then(() => {
                if (active && !settled) setInvenassetSupplyLoading(true);
            });
        }
        fetchCachedJson<NonNullable<typeof invenassetSupplyOptions>>(url, {
            freshMs: 30000,
            ttlMs: 300000,
            staleWhileRevalidate: true,
            onUpdate: (data) => {
                if (active) applySupplyData(data);
            },
        })
            .then(data => {
                settled = true;
                if (active) {
                    setInvenassetSupplyError('');
                    applySupplyData(data);
                }
            }).catch(error => {
                settled = true;
                if (active && !cached) {
                    setInvenassetSupplyOptions(null);
                    if (error.message === 'invenasset_not_connected') {
                        setInvenassetConnected(false);
                        setInvenassetTarget('');
                    } else {
                        setInvenassetSupplyError('invenasset_unavailable');
                    }
                }
            }).finally(() => {if (active) setInvenassetSupplyLoading(false)});
        return () => { active = false; };
    }, [showAdd, auditLogRowToAdd.id, isInvenassetSupply]);
    return (
        <div>
            {loading ? (<Loader></Loader>) : (
                <div className="action-tracker">
                    <div className='four-block'>
                        <div img-id="tasks-red" onClick={() => {
                            setFilters(prev => {return {...defaultFilters, status: 'Unset'}});
                            setReload(reload + 1);
                            }}>
                            <h1>{auditLogData.filter((row: DailyLogRow) => row.status === "Unset").length}</h1>
                            <div>{t('stats.issuesObservations')}</div>
                            <span>{t('stats.withStatus', { status: t('status.unset') })}</span>
                        </div>
                        <div img-id="document-yellow" onClick={() => {
                            setFilters(prev => {return {...defaultFilters, status: 'In progress'}});
                            setReload(reload + 1);
                            }}>
                            <h1>{auditLogData.filter((row: DailyLogRow) => row.status === "In progress").length}</h1>
                            <div>{t('stats.issuesObservations')}</div>
                            <span>{t('stats.withStatus', { status: t('status.inProgress') })}</span>
                        </div>
                        <div img-id="document-green" onClick={() => {
                            setFilters(prev => {return {...defaultFilters, status: 'Resolved'}});
                            setReload(reload + 1);
                            }}>
                            <h1>{auditLogData.filter((row: DailyLogRow) => row.status === "Resolved").length}</h1>
                            <div>{t('stats.issuesObservations')}</div>
                            <span>{t('stats.withStatus', { status: t('status.resolved') })}</span>
                        </div>
                        <div img-id="error-yellow" onClick={() => {
                            setFilters(prev => {return {...defaultFilters, severity: 'High'}});
                            setReload(reload + 1);
                            }}>
                            <h1>{auditLogData.filter((row: DailyLogRow) => row.severity === "High").length}</h1>
                            <div>{t('stats.issuesObservations')}</div>
                            <span>{t('stats.withSeverity', { severity: t('severity.high') })}</span>
                        </div>
                    </div>
                    <div>
                        <div>
                            {/* {`${filters.fromDate} - ${filters.toDate}`} */}
                            <label>
                                <span>{t('filters.timeframe')}</span>

                                <button
                                    type="button"
                                    className="production-date-range-trigger input"
                                    onClick={() => {
                                        setDraftRange({
                                            startDate: filters.fromDate,
                                            endDate: filters.toDate,
                                            key: "selection",
                                        });
                                        setShowDateRange(prev => !prev);
                                    }}
                                >
                                    <div>📅 </div>{format(filters.fromDate, "MMMM d, yyyy", { locale: dateLocale })}
                                    {" - "}
                                    {format(filters.toDate, "MMMM d, yyyy", { locale: dateLocale })}
                                </button>
                            </label>

                            {showDateRange && (
                                <>
                                    <div
                                        className="production-date-range-backdrop"
                                        onClick={() => setShowDateRange(false)}
                                    />

                                    <div className="production-date-range-popup">
                                        <DateRangePicker
                                            ranges={[draftRange]}
                                            onChange={(ranges: RangeKeyDict) => {
                                                setDraftRange(ranges.selection);
                                            }}
                                            locale={dateLocale}
                                            months={2}
                                            direction="horizontal"
                                            moveRangeOnFirstSelection={false}
                                            dragSelectionEnabled={true}
                                            showDateDisplay={false}
                                            showMonthAndYearPickers={true}
                                            rangeColors={["#204d70"]}
                                            staticRanges={datePresets}
                                            inputRanges={[]}
                                            weekdayDisplayFormat="EEE"
                                            monthDisplayFormat="MMMM yyyy"
                                        />

                                        <div className="production-date-range-footer">
                                            <button
                                                type="button"
                                                onClick={() => setShowDateRange(false)}
                                            >
                                                {t('dateRange.cancel')}
                                            </button>

                                            <button
                                                type="button"
                                                onClick={() => {
                                                    const from = draftRange.startDate;
                                                    const to = draftRange.endDate;

                                                    if (!from || !to) return;

                                                    if (from > to) {
                                                        toast.error(
                                                            t('dateRange.invalidRange')
                                                        );
                                                        return;
                                                    }

                                                    setFilters(prev => {return {...prev, fromDate: from}});
                                                    setFilters(prev => {return {...prev, toDate: to}});
                                                    setShowDateRange(false);
                                                }}
                                            >
                                                {t('dateRange.select')}
                                            </button>
                                        </div>
                                    </div>
                                </>
                            )}
                            <label>
                                <span>{t('filters.status')}</span>
                                <select value={filters.status} onChange={(e) => {setFilters({...filters, status: e.target.value})}}>
                                    <option value=''>{t('filters.all')}</option>
                                    <option value="Unset" key="status_Unset">{t('status.unset')}</option>
                                    <option value="In Progress" key="status_In_Progress">{t('status.inProgress')}</option>
                                    <option value="Resolved" key="status_Resolved">{t('status.resolved')}</option>
                                </select>
                            </label>
                            <label>
                                <span>{t('filters.employee')}</span>
                                <select value={filters.employee} onChange={(e) => {setFilters({...filters, employee: e.target.value})}}>
                                    <option value=''>{t('filters.all')}</option>
                                    {filtersData?.employees.map((employee: IdName) => (
                                        <option value={employee.id} key={`employee_${employee.id}`}>{capitalize(employee.name)}</option>
                                    ))}
                                </select>
                            </label>
                            <label>
                                <span>{t('filters.department')}</span>
                                <select value={filters.department} onChange={(e) => {setFilters({...filters, department: e.target.value})}}>
                                    <option value=''>{t('filters.all')}</option>
                                    {filtersData?.departments.map((department: IdName) => (
                                        <option value={department.id} key={`department_${department.id}`}>{capitalize(department.name)}</option>
                                    ))}
                                </select>
                            </label>
                            <label>
                                <span>{t('filters.severity')}</span>
                                <select value={filters.severity} onChange={(e) => {setFilters({...filters, severity: e.target.value})}}>
                                    <option value=''>{t('filters.all')}</option>
                                    {filtersData?.severities.map((severity: string) => (
                                        <option value={severity} key={`severity_${severity}`}>{severityLabel(severity)}</option>
                                    ))}
                                </select>
                            </label>
                            <label>
                                <span>{t('filters.category')}</span>
                                <select value={filters.category} onChange={(e) => {setFilters({...filters, category: e.target.value})}}>
                                    <option value=''>{t('filters.all')}</option>
                                    {filtersData?.categories.map((category: string) => (
                                        <option value={category} key={`category_${category}`}>{capitalize(category)}</option>
                                    ))}
                                </select>
                            </label>
                            <label>
                            </label>
                        </div>

                        <div className='button-d-bl-sm' onClick={() => {setReload(reload + 1)}}>{t('filters.filter')}</div>
                    </div>
                    <div>
                        <div className="button-d-bl" style={{display: user.permissions.edit_action_tracker === true ? 'block' : 'none'}} onClick={() => {if (user.permissions.edit_action_tracker !== true) return; resetInvenassetFields(); setAuditLogRowToAdd({...defaultNewAuditLogRow, department_id: departments[0]?.id ?? ''}); setShowAdd(true);}}>{t('form.add')}</div>
                    </div>
                    <div className="a-table-wrapper">
                        <div className="a-table-header">
                            <div>{t('table.date')}</div>
                            <div>{t('table.employee')}</div>
                            <div>{t('table.departmentImpacted')}</div>
                            <div>{t('table.shift')}</div>
                            <div>{t('table.category')}</div>
                            <div>{t('table.severity')}</div>
                            <div>{t('table.issueObservation')}</div>
                            <div>{t('table.actions')}</div>
                            <div>{t('table.daysOpen')}</div>
                            <div>{t('table.status')}</div>
                            {user.permissions.edit_action_tracker === true && (<div></div>)}
                        </div>
                        
                        <div className="a-table">
                            {auditLogData.map((row: DailyLogRow, i) => {
                                return (
                                <div key={row.id}>
                                    <div>
                                        <div className="mobile">{t('table.date')}</div>
                                        <div>{formatDateWithoutTimezone(row.date)}</div>
                                    </div>
                                    <div>
                                        <div className="mobile">{t('table.employee')}</div>
                                        <div>{row.u_name}{row.assigned_to_name && row.assigned_to_name !== row.u_name ? ` → ${row.assigned_to_name}` : ''}</div>
                                    </div>
                                    <div>
                                        <div className="mobile">{t('table.departmentImpacted')}</div>
                                        <Link
                                            href={`/daily-brief?${row.saved_brief_id ? `brief_id=${row.saved_brief_id}&` : ''}${row.finding_id ? `finding_id=${row.finding_id}&` : ''}${row.brief_date ? `date=${format(parse(row.brief_date, 'yyyy-MM-dd', new Date()), 'dd-MM-yyyy')}&` : ''}department_id=${row.brief_department_id ?? row.department_id}`}
                                            style={{color: getColorsFromName(row.d_name ?? '').dark, textDecoration: 'underline', cursor: 'pointer'}}
                                        >
                                            {row.d_name}
                                        </Link>
                                    </div>
                                    <div>
                                        <div className="mobile">{t('table.shift')}</div>
                                        <div>{row.shift}</div>
                                    </div>
                                    <div className='b'>
                                        <div className="mobile">{t('table.category')}</div>
                                        <div style={{color: getColorsFromName(row.category ?? '').dark}}>{row.category}</div>
                                    </div>
                                    <div>
                                        <div className="mobile">{t('table.severity')}</div>
                                        <div  className={row.severity === 'Low' ? 'b' : (row.severity === 'Med' ? 'orange b' : 'red b')}>{severityLabel(row.severity)}</div>
                                    </div>
                                    <div>{row.text}</div>
                                    <div>
                                        <div className='button-w-bl desktop' onClick={() => { setRowShowActions(row) }}>{t('table.showList')} {row.actions && `(${row.actions.length})`}</div>
                                    </div>
                                    {(() => {
                                        const startDate = new Date(row.date);
                                        const endDate = row.date_resolved ? new Date(row.date_resolved) : new Date();
                                        const daysOpen = differenceInCalendarDays(endDate, startDate);
                                        return (
                                        <div>
                                            <div className="mobile">{t('table.daysOpen')}</div>
                                            <div className={ daysOpen < 3 ? 'green b' : daysOpen < 10 ? 'orange b' : 'red b' }>
                                                {daysOpen}
                                            </div>
                                        </div>);
                                    })()}
                                    <div>
                                        <div className="mobile">{t('table.status')}</div>
                                        <div className={row.status === 'Resolved' ? 'green b' : (row.status === 'In progress' ? 'orange b resolve-button' : 'red b resolve-button')}>
                                            {row.status.toLowerCase() === 'resolved' ? (
                                                <div>{t('status.resolved')}</div>
                                            ) : (
                                                <select className={user.permissions.edit_action_tracker === true ? '' : 'd'} defaultValue={row.status} onChange={(e) => { if (user.permissions.edit_action_tracker === true) {setRowToResolve({...row, status: e.target.value}); setShowResolve(true); e.target.value = row.status} } }>
                                                    <option className='red' value="Unset">{t('status.unset')}</option>
                                                    <option className='orange' value="In progress">{t('status.inProgress')}</option>
                                                    <option className='green' value="Resolved">{t('status.resolved')}</option>
                                                </select>
                                            )}
                                    </div>
                                    </div>
                                    <div className='mobile'>{row.text}</div>
                                    <div>
                                        <div className='button-w-bl mobile-button' onClick={() => { setRowShowActions(row) }}>{t('table.showList')} {row.actions && `(${row.actions.length})`}</div>
                                        {user.permissions.edit_action_tracker === true && (<div className="button-w-bl" onClick={() => { resetInvenassetFields(); setAuditLogRowToAdd({...row, date: format(new Date(row.date), 'MM-dd-yyyy')}); setShowAdd(true); }}>{t('table.edit')}</div>)}

                                    </div>
                                </div>)
                            })}
                        </div>
                        <div className="a-table-footer">
                            <div>{t('table.displayedRows', { shown: auditLogData.length, total: resultsCount })}</div>
                            <div>
                                <div className={page > 1 ? '' : 'd'} onClick={() => {if (page > 1) setPage(page - 1)}}>{t('table.back')}</div>
                                <div>{t('table.page', { page })}</div>
                                <div className={page * pageSize > resultsCount ? 'd' : ''} onClick={() => {if (page * pageSize < resultsCount) setPage(page + 1)}}>{t('table.forward')}</div>
                            </div>
                        </div>

                    </div>
                    {showAdd && (
                        <div className='confirm add-issue-or-observation'>
                            <div>
                                {!auditLogRowToAdd.id ? (
                                    <h1>{t('form.addTitle')}</h1>
                                ) : (
                                    <h1>{t('form.editTitle')}</h1>
                                )}
                                <div>
                                    <form id='add-action-tracker-row' onSubmit={(e) => {
                                        e.preventDefault();
                                        sendActionTrackerRow(auditLogRowToAdd);
                                    }}>
                                        <label>
                                            <div>{t('form.employee')}</div>
                                            <select disabled={!!auditLogRowToAdd.finding_id} value={auditLogRowToAdd.user_id} onChange={(e) => {setAuditLogRowToAdd({...auditLogRowToAdd, user_id: e.target.value})}}>
                                                {users.map((user: User) => (
                                                    <option value={user.id} key={`add_io_user_${user.id}`}>{user.name}</option>
                                                ))}
                                            </select>
                                        </label>
                                        {!isInvenassetEquipment && !isInvenassetSupply && (
                                            <label>
                                                <div>{t('form.assignee')}</div>
                                                <select value={auditLogRowToAdd.assigned_to_user_id ?? ''} onChange={(e) => {setAuditLogRowToAdd({...auditLogRowToAdd, assigned_to_user_id: e.target.value || null})}}>
                                                    <option value="">-</option>
                                                    {users.map((user: User) => (
                                                        <option value={user.id} key={`add_io_assignee_${user.id}`}>{user.name}</option>
                                                    ))}
                                                </select>
                                            </label>
                                        )}
                                        {isInvenassetEquipment && (
                                            <label>
                                                <div>{t('form.assignee')}{invenassetOptions?.assignees.find(a => String(a.id) === invenassetAssignee)?.matched ? ` · ✓ ${tBrief('invenasset_matched_user')}` : ''}</div>
                                                <select disabled={invenassetLoading || !!invenassetError || !invenassetOptions} value={invenassetAssignee} onChange={(e) => setInvenassetAssignee(e.target.value)}>
                                                    <option value="">{tBrief('dont_assign')}</option>
                                                    {invenassetOptions?.assignees.map(a => (
                                                        <option value={a.id} key={`add_io_ia_assignee_${a.id}`}>{a.matched ? `✓ ${a.name}` : a.name}</option>
                                                    ))}
                                                </select>
                                            </label>
                                        )}
                                        <label>
                                            <div>{t('form.department')}</div>
                                            <select value={auditLogRowToAdd.department_id} onChange={(e) => {setAuditLogRowToAdd({...auditLogRowToAdd, department_id: e.target.value})}}>
                                                {departments.map((department: Department) => (
                                                    <option value={department.id} key={`add_io_dep_${department.id}`}>{department.name}</option>
                                                ))}
                                            </select>
                                        </label>
                                        <label>
                                            <div>{t('form.date')}</div>
                                            <div>
                                                <DatePicker className="picker" locale={isEs ? 'es' : undefined} selected={new Date(auditLogRowToAdd.date)} onChange={(d: Date | null) => d && setAuditLogRowToAdd({...auditLogRowToAdd, date: format(d, 'MM-dd-yyyy')})} dateFormat={'MM-dd-yyyy'}></DatePicker>
                                            </div>
                                        </label>
                                        <label>
                                            <div>{t('form.shift')}</div>
                                            <select value={auditLogRowToAdd.shift ?? '-'} onChange={(e) => {setAuditLogRowToAdd({...auditLogRowToAdd, shift: e.target.value})}}>
                                                {auditLogRowToAdd.shift && !["10 AM - 6 PM", "4 PM - 10 PM", "-"].includes(auditLogRowToAdd.shift) && (
                                                    <option value={auditLogRowToAdd.shift}>{auditLogRowToAdd.shift}</option>
                                                )}
                                                <option value="10 AM - 6 PM">10 AM - 6 PM</option>
                                                <option value="4 PM - 10 PM">4 PM - 10 PM</option>
                                                <option value="-">-</option>
                                            </select>
                                        </label>
                                        {!auditLogRowToAdd.id && invenassetConnected && (
                                            <label>
                                                <div>{tBrief('invenasset_target')}</div>
                                                <select value={invenassetTarget} onChange={(e) => setInvenassetTarget(e.target.value as '' | 'equipment' | 'supply')}>
                                                    <option value="">{tBrief('invenasset_target_none')}</option>
                                                    <option value="equipment">{tBrief('invenasset_target_equipment')}</option>
                                                    <option value="supply">{tBrief('invenasset_target_supply')}</option>
                                                </select>
                                            </label>
                                        )}
                                        {!isInvenassetEquipment && !isInvenassetSupply && (
                                            <label>
                                                <div>{t('form.category')}</div>
                                                <select value={auditLogRowToAdd.category} onChange={(e) => {setAuditLogRowToAdd({...auditLogRowToAdd, category: e.target.value})}}>
                                                    {(auditLogRowToAdd.id && auditLogRowToAdd.category === 'Invenasset' ? categories : visibleCategories).map((category: IdName) => (<option value={category.name} key={`add_io_category_${category.id}`}>{category.name}</option>))}
                                                </select>
                                            </label>
                                        )}
                                    
                                        <label>
                                            <div>{t('form.status')}</div>
                                            <select value={auditLogRowToAdd.status} onChange={(e) => {setAuditLogRowToAdd({...auditLogRowToAdd, status: e.target.value})}}>
                                                <option value="Unset">{t('status.unset')}</option>
                                                <option value="In progress">{t('status.inProgress')}</option>
                                                <option value="Resolved">{t('status.resolved')}</option>
                                            </select>
                                        </label>
                                        <label>
                                            <div>{t('form.severity')}</div>
                                            <select value={auditLogRowToAdd.severity} onChange={(e) => {setAuditLogRowToAdd({...auditLogRowToAdd, severity: e.target.value})}}>
                                                <option value="Low">{t('severity.low')}</option>
                                                <option value="Med">{t('severity.med')}</option>
                                                <option value="High">{t('severity.high')}</option>
                                            </select>
                                        </label>
                                        {isInvenassetEquipment && (
                                            <>
                                                {invenassetLoading && <div style={{ gridColumn: '1 / -1', position: 'relative', minHeight: 36 }}><SmallLoader /></div>}
                                                {invenassetError && <div style={{ gridColumn: '1 / -1', color: '#DC2626', fontSize: 13 }}>{tBrief('errors.' + invenassetError)}</div>}
                                                {!invenassetLoading && invenassetOptions && !invenassetError && (
                                                    <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 10 }}>
                                                        <label style={{ flex: 1, minWidth: 0 }}>
                                                            <div>{tBrief('invenasset_equipment')}</div>
                                                            <select value={invenassetEquipment} onChange={(e) => setInvenassetEquipment(e.target.value)}>
                                                                <option value="">{tBrief('invenasset_choose_equipment')}</option>
                                                                {invenassetOptions.equipments.map(eq => (
                                                                    <option value={eq.id} key={`add_io_eq_${eq.id}`}>{[eq.name, eq.custom_id, eq.warehouse].filter(Boolean).join(' · ')}</option>
                                                                ))}
                                                            </select>
                                                        </label>
                                                        <label style={{ flex: 1, minWidth: 0 }}>
                                                            <div>{tBrief('invenasset_issue_type')}</div>
                                                            <select value={invenassetType} onChange={(e) => setInvenassetType(e.target.value)}>
                                                                {invenassetOptions.issue_types.map(it => (
                                                                    <option value={it.id} key={`add_io_it_${it.id}`}>{isEs ? it.name_es : it.name}</option>
                                                                ))}
                                                            </select>
                                                        </label>
                                                    </div>
                                                )}
                                            </>
                                        )}
                                        {isInvenassetSupply && (
                                            <div style={{ gridColumn: '1 / -1' }}>
                                                {invenassetSupplyLoading && <div style={{ position: 'relative', minHeight: 36 }}><SmallLoader /></div>}
                                                {invenassetSupplyError && <div style={{ color: '#DC2626', fontSize: 13 }}>{tBrief('errors.' + invenassetSupplyError)}</div>}
                                                {!invenassetSupplyLoading && invenassetSupplyOptions && !invenassetSupplyError && (
                                                    <InvenassetSupplyPicker
                                                        warehouses={invenassetSupplyOptions.warehouses || []}
                                                        products={invenassetSupplyOptions.products || []}
                                                        warehouseId={invenassetSupplyWarehouse}
                                                        onWarehouseChange={setInvenassetSupplyWarehouse}
                                                        items={invenassetSupplyItems}
                                                        onItemsChange={setInvenassetSupplyItems}
                                                    />
                                                )}
                                            </div>
                                        )}
                                        {auditLogRowToAdd.saved_brief_id && (
                                            <label>
                                                <div>{t('form.sourceBrief')}</div>
                                                <Link
                                                    href={`/daily-brief?brief_id=${auditLogRowToAdd.saved_brief_id}${auditLogRowToAdd.finding_id ? `&finding_id=${auditLogRowToAdd.finding_id}` : ''}${auditLogRowToAdd.brief_date ? `&date=${format(parse(auditLogRowToAdd.brief_date, 'yyyy-MM-dd', new Date()), 'dd-MM-yyyy')}` : ''}${auditLogRowToAdd.brief_department_id ? `&department_id=${auditLogRowToAdd.brief_department_id}` : ''}`}
                                                    style={{textDecoration: 'none', color: '#4361EE', fontWeight: 600}}
                                                >
                                                    {t('form.viewSourceBrief')}
                                                </Link>
                                            </label>
                                        )}
                                    </form>
                                    </div>
                                    <label className="finding-description-wrapper">
                                        <div>{isInvenassetSupply ? tBrief('invenasset_supply_note') : t('form.description')}</div>
                                        <textarea
                                            ref={findingTextareaRef}
                                            placeholder={t('form.descriptionPlaceholder')}
                                            value={auditLogRowToAdd.text}
                                            onChange={(e) => {
                                                setAuditLogRowToAdd(prev => ({
                                                    ...prev,
                                                    text: e.target.value
                                                }));
                                                setFindingCursor(e.target.selectionStart);
                                                syncMentionedUsers(e.target.value);
                                            }}
                                            onClick={(e) => { setFindingCursor(e.currentTarget.selectionStart); }}
                                            onKeyUp={(e) => { setFindingCursor(e.currentTarget.selectionStart); }}
                                            onSelect={(e) => { setFindingCursor(e.currentTarget.selectionStart); }}
                                            onFocus={() => setFindingFocused(true)}
                                            onBlur={() => setFindingFocused(false)}
                                        />
                                        <MentionsHelper
                                            users={users}
                                            isFocused={findingFocused}
                                            value={auditLogRowToAdd.text}
                                            cursorPosition={findingCursor}
                                            onSelect={(selectedUser, start, end) => {
                                                const mention = `@${selectedUser.name} `;

                                                const newText =
                                                    auditLogRowToAdd.text.slice(0, start) +
                                                    mention +
                                                    auditLogRowToAdd.text.slice(end);

                                                const newCursor = start + mention.length;

                                                setAuditLogRowToAdd(prev => ({
                                                    ...prev,
                                                    text: newText
                                                }));

                                                setFindingCursor(newCursor);

                                                requestAnimationFrame(() => {
                                                    findingTextareaRef.current?.focus();
                                                    findingTextareaRef.current?.setSelectionRange(
                                                        newCursor,
                                                        newCursor
                                                    );
                                                });
                                                setMentionedUsers(prev =>
                                                    prev.includes(selectedUser.id)
                                                        ? prev
                                                        : [...prev, selectedUser.id]
                                                )
                                            }}
                                        />
                                    </label>
                                <div>
                                    {auditLogRowToAdd.id && (<span className='button-w-r-sm delete' onClick={() => {setShowDelete(true)}}>{t('form.delete')}</span>)}
                                    <div className='button-w-bl' onClick={() => {setShowAdd(false); resetInvenassetFields();}}>{t('form.cancel')}</div>
                                    <button
                                        className='button-d-bl'
                                        type='submit'
                                        form='add-action-tracker-row'
                                        disabled={(isInvenassetEquipment && (invenassetLoading || !!invenassetError || !invenassetOptions || !invenassetEquipment || !auditLogRowToAdd.text.trim())) || (isInvenassetSupply && (invenassetSupplyLoading || !!invenassetSupplyError || !invenassetSupplyOptions || !invenassetSupplyWarehouse || !invenassetSupplyItems.some(it => it.product_id > 0 && (Number(it.qty) || 0) > 0)))}
                                        style={((isInvenassetEquipment && (invenassetLoading || !!invenassetError || !invenassetOptions || !invenassetEquipment || !auditLogRowToAdd.text.trim())) || (isInvenassetSupply && (invenassetSupplyLoading || !!invenassetSupplyError || !invenassetSupplyOptions || !invenassetSupplyWarehouse || !invenassetSupplyItems.some(it => it.product_id > 0 && (Number(it.qty) || 0) > 0)))) ? { opacity: 0.5, pointerEvents: 'none' } : undefined}
                                    >{!auditLogRowToAdd.id ? t('form.add') : t('form.save')}</button>
                                </div>
                            </div>
                        </div>
                    )}
                    {rowShowActions !== null && (
                        <div className='confirm actions-list'>
                            <div>
                                <h1><strong>{t('actionsList.title')}</strong></h1>
                                <div>
                                    {rowShowActions.actions && rowShowActions.actions?.length > 0 ? rowShowActions.actions?.map((action: Action) => (
                                        <div key={action.id} className={action.user_id === user.id ? 'my-action' : ''}>
                                            <div>
                                                <UserCircle user_name={users.find((user: User) => user.id === action.user_id)?.name ?? t('actionsList.defaultUser')} size={25}></UserCircle>
                                                <div>{users.find((user: User) => user.id === action.user_id)?.name ?? t('actionsList.defaultUser')}</div>
                                            </div>
                                            <div>{format(new Date(action.date), 'MM-dd-yyyy hh:mm aa')}</div>
                                            <div>
                                                {
                                                    action.text.match(imagePattern)
                                                    ?
                                                    (
                                                        <div>
                                                            <img
                                                                src={getImageUrl(action.text.match(imagePattern)?.[0] ?? "")}
                                                                alt='image'
                                                                className='action-chat-image'
                                                            />

                                                            <div>
                                                                {action.text.replace(imagePattern, "")}
                                                            </div>
                                                        </div>
                                                    )
                                                    :
                                                    action.text
                                                }
                                            </div>                                        
                                        </div>
                                    )) : (
                                        <h4>{t('actionsList.empty')}</h4>
                                    )}
                                </div>
                                <span onClick={() => {setRowShowActions(null)}} className='x'>x</span>
                                {auditLogData.find((row: DailyLogRow) => row.id === rowShowActions.id)?.date_resolved !== null && (<b>{t('actionsList.resolvedSuccessfully')}</b>)}
                                <div className={auditLogData.find((row: DailyLogRow) => row.id === rowShowActions.id)?.date_resolved === null && user.permissions.add_actions_to_io === true ? '' : 'resolved'}>
                                    <div style={{ display: 'flex', gap: 5 }}>
                                        <div className={user.permissions.add_actions_to_io === true && (actionToAdd.trim() || actionImage) ? "button-d-bl-sm" : "button-d-bl-sm d"} onClick={async () => {
                                            if (user.permissions.add_actions_to_io !== true || (!actionToAdd.trim() && !actionImage)) return;
                                            const trimmedText = actionToAdd.trim();
                                            const result = await sendActionTrackerRow({
                                                ...rowShowActions,
                                                    actions: [
                                                    ...(rowShowActions.actions ?? []),
                                                    {
                                                        id: safeUUID(),
                                                        text: (trimmedText || (actionImage ? '' : 'No description')) + actionImage,
                                                        date: new Date().toISOString(),
                                                        user_id: user.id
                                                    }
                                                ],})
                                            if (result === true) {
                                                setActionImage('')
                                                setActionToAdd('')
                                            }
                                            if (result === true && user.id !== rowShowActions.user_id) {
                                                sendMessageGlobal({
                                                    text: t('actionsList.notification', {
                                                        issue: rowShowActions.text.slice(0, 10),
                                                        action: trimmedText || 'Added image',
                                                    }),
                                                    from_user: user.id,
                                                    to_user: rowShowActions.user_id,
                                                    timestamp: new Date()
                                                },
                                                user,
                                                users.find((a: User) => a.id === rowShowActions.user_id),
                                                'Issue / Observation owner is notified with new action!')
                                            }
                                            }}>{t('actionsList.addAction')}</div>
                                        <ImageUploader disabled={user.permissions.add_actions_to_io !== true} send_url_to={(url: string) => {
                                            if (url) {
                                                setActionImage(url)
                                            }
                                        }}></ImageUploader>
                                    </div>
                                    <label className={user.permissions.add_actions_to_io === true ? "is-resolved" : "is-resolved d"} >
                                        <div>{t('actionsList.issueResolved')}</div>
                                        <input type="checkbox" checked={rowShowActions?.date_resolved !== null || false} onChange={(e) => {
                                            if (user.permissions.add_actions_to_io !== true) return;
                                            setRowShowActions({
                                                ...rowShowActions,
                                                date_resolved: e.target.checked ? format(new Date(), 'MM-dd-yyyy hh:mm aa') : null,
                                                status: 'Resolved'
                                            })
                                        }} />
                                    </label>
                                    {actionImage && (
                                        <div style={{ display: 'flex', gap: 5, position: 'relative' }}>
                                            <i style={{ marginLeft: 'auto', marginTop: -7, paddingRight: 23 }}>Added image</i>
                                            <div className="x" style={{ top: '30%', transform: 'translateY(-50%)', right: 5 }} onClick={() => setActionImage('')}>x</div>
                                        </div>
                                    )}
                                    <textarea name="" id="" placeholder={t('actionsList.newActionPlaceholder')} value={actionToAdd} onChange={(e) => {if (user.permissions.add_actions_to_io !== true) return; setActionToAdd(e.target.value)}
                                    } className={user.permissions.add_actions_to_io === true ? "" : " d"}></textarea>
                                </div>
                            </div>
                        </div>)
                    } 
                    {showDelete && (
                        <div className='confirm'>
                            <div>
                                <h1>{t('confirm.deleteTitle')}</h1>
                                <div>
                                    <div className='button-w-bl' onClick={() => {setShowDelete(false)}}>{t('confirm.cancel')}</div>
                                    <button className='button-w-r' onClick={() => { 
                                        deleteActionTrackerRow(auditLogRowToAdd ? auditLogRowToAdd.id ?? null : null)
                                    }}>{t('confirm.delete')}</button>
                                </div>
                            </div>
                        </div>
                    )}
                    {showResolve && (
                        <div className='confirm'>
                            <div>
                                <h1>{t('confirm.statusTitle')}</h1>
                                <div>
                                    <div className='button-w-bl' onClick={() => {setShowResolve(false)}}>{t('confirm.cancel')}</div>
                                    <button className='button-d-bl' onClick={() => { 
                                        sendActionTrackerRow(rowToResolve)
                                    }}>{t('confirm.confirm')}</button>
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            )}
        </div>
    )
}