import { parse } from "date-fns";

export const WORKDAY_CUTOFF_HOUR = 3;
const DEADLINE_GRACE_MINUTES = 60;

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