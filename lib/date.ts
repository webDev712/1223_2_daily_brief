import { parse } from "date-fns";
import type { CompanyDayOff, Department, Shift } from "./types";

export const WORKDAY_CUTOFF_HOUR = 3;
export const DEFAULT_WORKING_DAYS_MASK = 126;
const DEADLINE_GRACE_MINUTES = 60;

export function maskToWorkingDays(mask: number | null | undefined): boolean[] {
    const resolved = typeof mask === "number" && Number.isInteger(mask) ? mask : DEFAULT_WORKING_DAYS_MASK;
    return [1, 2, 3, 4, 5, 6, 0].map((dow) => (resolved & (1 << dow)) !== 0);
}

export function workingDaysToMask(days: boolean[]): number {
    if (!Array.isArray(days) || days.length !== 7) return DEFAULT_WORKING_DAYS_MASK;
    const dows = [1, 2, 3, 4, 5, 6, 0];
    let mask = 0;
    for (let i = 0; i < 7; i++) {
        if (days[i]) mask |= 1 << dows[i];
    }
    return mask;
}

export function dayOffMatchesDate(entry: Pick<CompanyDayOff, "date" | "repeats">, dateStr: string): boolean {
    if (!entry.date || !dateStr) return false;
    if (entry.repeats === "none") return entry.date === dateStr;
    if (dateStr < entry.date) return false;
    if (entry.repeats === "yearly") return entry.date.slice(5, 10) === dateStr.slice(5, 10);
    if (entry.repeats === "monthly") return entry.date.slice(8, 10) === dateStr.slice(8, 10);
    return false;
}

export function isShiftWorkingOn(
    dateStr: string,
    shift: Pick<Shift, "id" | "working_days_mask">,
    daysOff: CompanyDayOff[]
): boolean {
    const parsed = new Date(`${dateStr}T12:00:00Z`);
    if (Number.isNaN(parsed.getTime())) return true;
    const dow = parsed.getUTCDay();
    const mask = typeof shift.working_days_mask === "number" ? shift.working_days_mask : DEFAULT_WORKING_DAYS_MASK;
    if ((mask & (1 << dow)) === 0) return false;
    const shiftIdStr = String(shift.id);
    for (const entry of daysOff) {
        if (!dayOffMatchesDate(entry, dateStr)) continue;
        if (entry.scope === "company") return false;
        if (entry.scope === "shifts" && entry.shiftIds.includes(shiftIdStr)) return false;
    }
    return true;
}

export function isDepartmentWorkingOn(
    dateStr: string,
    department: Pick<Department, "id" | "working_days_mask"> | null | undefined,
    daysOff: CompanyDayOff[],
    departmentShifts?: Pick<Shift, "id" | "department_id" | "archived" | "working_days_mask">[]
): boolean {
    if (!department) return true;
    const parsed = new Date(`${dateStr}T12:00:00Z`);
    if (Number.isNaN(parsed.getTime())) return true;
    const dow = parsed.getUTCDay();
    const mask = typeof department.working_days_mask === "number" ? department.working_days_mask : DEFAULT_WORKING_DAYS_MASK;
    if ((mask & (1 << dow)) === 0) return false;
    const deptIdStr = String(department.id);
    for (const entry of daysOff) {
        if (!dayOffMatchesDate(entry, dateStr)) continue;
        if (entry.scope === "company") return false;
        if (entry.scope === "departments" && entry.departmentIds.includes(deptIdStr)) return false;
    }
    if (departmentShifts) {
        const activeShifts = departmentShifts.filter(
            (s) => !s.archived && (!s.department_id || String(s.department_id) === deptIdStr)
        );
        if (activeShifts.length > 0 && !activeShifts.some((s) => isShiftWorkingOn(dateStr, s, daysOff))) {
            return false;
        }
    }
    return true;
}

function zonedWallClock(timezone: string, now = new Date()) {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
    }).formatToParts(now);
    const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find(p => p.type === type)?.value);
    return {
        year: get('year'),
        month: get('month'),
        day: get('day'),
        hour: get('hour') % 24,
        minute: get('minute'),
    };
}

export function companyDate(timezone: string, now = new Date()) {
    const { year, month, day, hour } = zonedWallClock(timezone, now);
    const d = new Date(Date.UTC(year, month - 1, day));
    if (hour < WORKDAY_CUTOFF_HOUR) d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
}

export function getDeadlineDelayMinutes(
    time: string | undefined | null,
    timezone: string,
    now = new Date(),
    briefDate?: string | null
) {
    if (!time) return 0;
    const [hour, period] = time.split(' ');
    const deadline = (Number(hour) % 12 + (period === 'PM' ? 12 : 0)) * 60;
    const { hour: currentHour, minute } = zonedWallClock(timezone, now);
    const minutes = currentHour * 60 + minute;
    const cutoff = WORKDAY_CUTOFF_HOUR * 60;
    const minutesRel = (minutes - cutoff + 1440) % 1440;
    const deadlineRel = (deadline - cutoff + 1440) % 1440;
    if (briefDate) {
        const refDate = companyDate(timezone, now);
        if (refDate < briefDate) return 0;
        if (refDate > briefDate) {
            const refUtc = Date.parse(`${refDate}T00:00:00Z`);
            const briefUtc = Date.parse(`${briefDate}T00:00:00Z`);
            const dayDiff = Math.round((refUtc - briefUtc) / 86400000);
            return Math.max(0, dayDiff * 1440 + minutesRel - deadlineRel);
        }
    }
    return Math.max(0, minutesRel - deadlineRel);
}

export function formatDeadlineDelay(delayMinutes: number) {
    const total = Math.max(0, Math.floor(delayMinutes));
    const days = Math.floor(total / 1440);
    const hours = Math.floor((total % 1440) / 60);
    const minutes = total % 60;
    const parts: string[] = [];
    if (days > 0) parts.push(`${days}d`);
    if (hours > 0) parts.push(`${hours}h`);
    if (minutes > 0 || parts.length === 0) parts.push(`${minutes}m`);
    return parts.join(' ');
}

export function beforeCheckTime(
    time: string | undefined | null,
    timezone: string,
    now = new Date(),
    briefDate?: string | null
) {
    if (!time) return true;
    if (briefDate) {
        const refDate = companyDate(timezone, now);
        if (refDate < briefDate) return true;
        if (refDate > briefDate) return false;
    }
    const [hour, period] = time.split(' ');
    const deadline = (Number(hour) % 12 + (period === 'PM' ? 12 : 0)) * 60;
    const { hour: currentHour, minute } = zonedWallClock(timezone, now);
    const minutes = currentHour * 60 + minute;
    const cutoff = WORKDAY_CUTOFF_HOUR * 60;
    const minutesRel = (minutes - cutoff + 1440) % 1440;
    const deadlineRel = (deadline - cutoff + 1440) % 1440;
    return minutesRel < deadlineRel + DEADLINE_GRACE_MINUTES;
}

export default function formatDateWithoutTimezone(date: string) {
    const [year, month, day] = date.slice(0, 10).split('-');
    return `${month}-${day}-${year}`;
}