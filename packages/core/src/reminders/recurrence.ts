export type ReminderRecurrence =
    | { type: 'none' }
    | { type: 'daily'; interval: number }
    | { type: 'weekly'; interval: number; weekdays: number[] }
    | { type: 'monthly-date'; interval: number; dayOfMonth: number }
    | {
          type: 'monthly-weekday';
          interval: number;
          weekday: number;
          nth: 1 | 2 | 3 | 4 | -1;
      }
    | { type: 'yearly'; interval: number };

export type Reminder = {
    id: string;
    title: string;
    notes: string;
    /** Event date (first occurrence for recurring), YYYY-MM-DD */
    start_date: string;
    /** Optional 24-hour local time, HH:MM */
    time: string | null;
    /** Days before event_date when the reminder should show up (0 = same day) */
    lead_days: number;
    recurrence: ReminderRecurrence;
    /** Optional inclusive end date for recurring events, YYYY-MM-DD */
    end_date: string | null;
    /** Optional linked Yeidle page ID */
    page_id: string | null;
    /** Map of event_date (YYYY-MM-DD) -> completedAt epoch ms */
    completed_occurrences: Record<string, number>;
    created_at: number;
    updated_at: number;
};

export type ReminderOccurrence = {
    reminder: Reminder;
    /** The actual event date, YYYY-MM-DD */
    event_date: string;
    /** When the user should be reminded (event_date - lead_days), YYYY-MM-DD */
    remind_date: string;
    completed: boolean;
    completed_at: number | null;
};

export type ReminderBuckets = {
    overdue: ReminderOccurrence[];
    today: ReminderOccurrence[];
    tomorrow: ReminderOccurrence[];
    next7Days: ReminderOccurrence[];
    next30Days: ReminderOccurrence[];
    remainingTodayCount: number;
};

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

export function isValidDateString(value: string): boolean {
    const match = DATE_RE.exec(value);

    if (!match) {
        return false;
    }

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(Date.UTC(year, month - 1, day));

    return (
        date.getUTCFullYear() === year &&
        date.getUTCMonth() === month - 1 &&
        date.getUTCDate() === day
    );
}

export function isValidTimeString(value: string): boolean {
    return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function localTodayString(now: Date = new Date()): string {
    const pad = (n: number) => String(n).padStart(2, '0');

    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function parseDateUTC(dateStr: string): Date {
    const [, y, m, d] = DATE_RE.exec(dateStr)!;

    return new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
}

export function formatDateUTC(date: Date): string {
    const pad = (n: number) => String(n).padStart(2, '0');

    return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

export function addDays(dateStr: string, days: number): string {
    const date = parseDateUTC(dateStr);
    date.setUTCDate(date.getUTCDate() + days);

    return formatDateUTC(date);
}

export function diffDays(a: string, b: string): number {
    return Math.round(
        (parseDateUTC(a).getTime() - parseDateUTC(b).getTime()) / DAY_MS,
    );
}

export function daysInMonth(year: number, monthIndex0: number): number {
    return new Date(Date.UTC(year, monthIndex0 + 1, 0)).getUTCDate();
}

export function nthWeekdayOfMonth(
    year: number,
    monthIndex0: number,
    weekday: number,
    nth: 1 | 2 | 3 | 4 | -1,
): string {
    const totalDays = daysInMonth(year, monthIndex0);

    if (nth === -1) {
        const lastDay = new Date(Date.UTC(year, monthIndex0, totalDays));
        const diff = (lastDay.getUTCDay() - weekday + 7) % 7;

        return formatDateUTC(
            new Date(Date.UTC(year, monthIndex0, totalDays - diff)),
        );
    }

    const firstDay = new Date(Date.UTC(year, monthIndex0, 1));
    const offset = (weekday - firstDay.getUTCDay() + 7) % 7;
    const day = 1 + offset + (nth - 1) * 7;

    // Fallback to last matching weekday if a 5th didn't exist (nth is 1..4 so always valid)
    const clamped = Math.min(day, totalDays);

    return formatDateUTC(new Date(Date.UTC(year, monthIndex0, clamped)));
}

/**
 * Generates all event_dates (YYYY-MM-DD) for a reminder whose event_date falls
 * in the inclusive range [windowStart, windowEnd], respecting start_date and end_date.
 */
export function eventDatesInRange(
    reminder: Reminder,
    windowStart: string,
    windowEnd: string,
): string[] {
    if (!isValidDateString(reminder.start_date)) {
        return [];
    }

    const effectiveEnd =
        reminder.end_date &&
        isValidDateString(reminder.end_date) &&
        reminder.end_date < windowEnd
            ? reminder.end_date
            : windowEnd;

    if (effectiveEnd < reminder.start_date || effectiveEnd < windowStart) {
        return [];
    }

    const rec = reminder.recurrence;
    const start = parseDateUTC(reminder.start_date);
    const startYear = start.getUTCFullYear();
    const startMonth = start.getUTCMonth();
    const startDay = start.getUTCDate();
    const results: string[] = [];

    if (rec.type === 'none') {
        if (
            reminder.start_date >= windowStart &&
            reminder.start_date <= effectiveEnd
        ) {
            results.push(reminder.start_date);
        }

        return results;
    }

    if (rec.type === 'daily') {
        const interval = Math.max(1, Math.floor(rec.interval || 1));
        const delta = diffDays(windowStart, reminder.start_date);
        const firstStep = delta <= 0 ? 0 : Math.ceil(delta / interval);
        let cursor = addDays(reminder.start_date, firstStep * interval);

        while (cursor <= effectiveEnd) {
            if (cursor >= windowStart) {
                results.push(cursor);
            }

            cursor = addDays(cursor, interval);
        }

        return results;
    }

    if (rec.type === 'weekly') {
        const interval = Math.max(1, Math.floor(rec.interval || 1));
        const weekdays =
            rec.weekdays.length > 0
                ? [
                      ...new Set(rec.weekdays.filter((d) => d >= 0 && d <= 6)),
                  ].sort((a, b) => a - b)
                : [start.getUTCDay()];

        // Anchor to the Sunday of start_date's week so interval weeks stay aligned
        const anchorSunday = addDays(reminder.start_date, -start.getUTCDay());
        const scanStart =
            windowStart > reminder.start_date
                ? windowStart
                : reminder.start_date;
        const daysFromAnchor = diffDays(scanStart, anchorSunday);
        const startWeekIndex = Math.max(
            0,
            Math.floor(daysFromAnchor / (7 * interval)) * interval,
        );

        let weekIndex = startWeekIndex;

        while (true) {
            const weekSunday = addDays(anchorSunday, weekIndex * 7);

            if (weekSunday > effectiveEnd) {
                break;
            }

            for (const weekday of weekdays) {
                const candidate = addDays(weekSunday, weekday);

                if (
                    candidate >= reminder.start_date &&
                    candidate >= windowStart &&
                    candidate <= effectiveEnd
                ) {
                    results.push(candidate);
                }
            }

            weekIndex += interval;
        }

        return results;
    }

    if (rec.type === 'monthly-date') {
        const interval = Math.max(1, Math.floor(rec.interval || 1));
        const targetDay = Math.min(
            31,
            Math.max(1, Math.floor(rec.dayOfMonth || startDay)),
        );
        const winStartDate = parseDateUTC(windowStart);
        const monthsDiff =
            (winStartDate.getUTCFullYear() - startYear) * 12 +
            (winStartDate.getUTCMonth() - startMonth);
        let step = monthsDiff <= 0 ? 0 : Math.floor(monthsDiff / interval);

        while (true) {
            const totalMonths = startYear * 12 + startMonth + step * interval;
            const year = Math.floor(totalMonths / 12);
            const month = totalMonths % 12;
            const day = Math.min(targetDay, daysInMonth(year, month));
            const candidate = formatDateUTC(
                new Date(Date.UTC(year, month, day)),
            );

            if (candidate > effectiveEnd) {
                break;
            }

            if (candidate >= reminder.start_date && candidate >= windowStart) {
                results.push(candidate);
            }

            step += 1;
        }

        return results;
    }

    if (rec.type === 'monthly-weekday') {
        const interval = Math.max(1, Math.floor(rec.interval || 1));
        const weekday = Math.min(6, Math.max(0, Math.floor(rec.weekday)));
        const nth = rec.nth;
        const winStartDate = parseDateUTC(windowStart);
        const monthsDiff =
            (winStartDate.getUTCFullYear() - startYear) * 12 +
            (winStartDate.getUTCMonth() - startMonth);
        let step = monthsDiff <= 0 ? 0 : Math.floor(monthsDiff / interval);

        while (true) {
            const totalMonths = startYear * 12 + startMonth + step * interval;
            const year = Math.floor(totalMonths / 12);
            const month = totalMonths % 12;
            const candidate = nthWeekdayOfMonth(year, month, weekday, nth);

            if (candidate > effectiveEnd) {
                break;
            }

            if (candidate >= reminder.start_date && candidate >= windowStart) {
                results.push(candidate);
            }

            step += 1;
        }

        return results;
    }

    if (rec.type === 'yearly') {
        const interval = Math.max(1, Math.floor(rec.interval || 1));
        const winStartYear = parseDateUTC(windowStart).getUTCFullYear();
        const yearsDiff = winStartYear - startYear;
        let step = yearsDiff <= 0 ? 0 : Math.floor(yearsDiff / interval);

        while (true) {
            const year = startYear + step * interval;
            const day = Math.min(startDay, daysInMonth(year, startMonth));
            const candidate = formatDateUTC(
                new Date(Date.UTC(year, startMonth, day)),
            );

            if (candidate > effectiveEnd) {
                break;
            }

            if (candidate >= reminder.start_date && candidate >= windowStart) {
                results.push(candidate);
            }

            step += 1;
        }

        return results;
    }

    return results;
}

function compareOccurrences(
    a: ReminderOccurrence,
    b: ReminderOccurrence,
): number {
    // Incomplete items before completed items within the same bucket
    if (a.completed !== b.completed) {
        return a.completed ? 1 : -1;
    }

    // Earlier remind_date first
    if (a.remind_date !== b.remind_date) {
        return a.remind_date.localeCompare(b.remind_date);
    }

    // Earlier time first; untimed items after timed items
    const aTime = a.reminder.time ?? '99:99';
    const bTime = b.reminder.time ?? '99:99';

    if (aTime !== bTime) {
        return aTime.localeCompare(bTime);
    }

    return a.reminder.title.localeCompare(b.reminder.title);
}

/**
 * Expands reminders into Overdue, Today, Tomorrow, Next 7 Days, and Next 30 Days buckets.
 */
export function buildReminderBuckets(
    reminders: Reminder[],
    today: string = localTodayString(),
): ReminderBuckets {
    const tomorrow = addDays(today, 1);
    const next7End = addDays(today, 7);
    const next30End = addDays(today, 30);

    const overdue: ReminderOccurrence[] = [];
    const todayItems: ReminderOccurrence[] = [];
    const tomorrowItems: ReminderOccurrence[] = [];
    const next7Days: ReminderOccurrence[] = [];
    const next30Days: ReminderOccurrence[] = [];

    for (const reminder of reminders) {
        const lead = Math.max(0, Math.floor(reminder.lead_days || 0));

        // Look back up to 30 days for missed recurring occurrences, or back to start_date for once-off
        const remindLookbackStart =
            reminder.recurrence.type === 'none'
                ? addDays(reminder.start_date, -lead)
                : addDays(today, -30);

        const eventWindowStart = addDays(remindLookbackStart, lead);
        const eventWindowEnd = addDays(next30End, lead);

        const dates = eventDatesInRange(
            reminder,
            eventWindowStart,
            eventWindowEnd,
        );

        let latestOverdue: ReminderOccurrence | null = null;

        for (const eventDate of dates) {
            const remindDate = addDays(eventDate, -lead);
            const completedAt =
                reminder.completed_occurrences[eventDate] ?? null;
            const completed = completedAt !== null;

            const occurrence: ReminderOccurrence = {
                reminder,
                event_date: eventDate,
                remind_date: remindDate,
                completed,
                completed_at: completedAt,
            };

            if (remindDate < today) {
                if (!completed) {
                    // For recurring reminders, surface only the most recent missed occurrence
                    // so an unchecked daily reminder doesn't spam 30 overdue rows.
                    if (
                        reminder.recurrence.type === 'none' ||
                        !latestOverdue ||
                        remindDate > latestOverdue.remind_date
                    ) {
                        latestOverdue = occurrence;
                    }
                }
            } else if (remindDate === today) {
                todayItems.push(occurrence);
            } else if (remindDate === tomorrow) {
                tomorrowItems.push(occurrence);
            } else if (remindDate <= next7End) {
                next7Days.push(occurrence);
            } else if (remindDate <= next30End) {
                next30Days.push(occurrence);
            }
        }

        if (latestOverdue) {
            overdue.push(latestOverdue);
        }
    }

    overdue.sort(compareOccurrences);
    todayItems.sort(compareOccurrences);
    tomorrowItems.sort(compareOccurrences);
    next7Days.sort(compareOccurrences);
    next30Days.sort(compareOccurrences);

    const remainingTodayCount =
        overdue.length + todayItems.filter((item) => !item.completed).length;

    return {
        overdue,
        today: todayItems,
        tomorrow: tomorrowItems,
        next7Days,
        next30Days,
        remainingTodayCount,
    };
}

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ORDINAL_LABEL: Record<1 | 2 | 3 | 4 | -1, string> = {
    1: '1st',
    2: '2nd',
    3: '3rd',
    4: '4th',
    [-1]: 'Last',
};

export function describeRecurrence(rec: ReminderRecurrence): string {
    switch (rec.type) {
        case 'none':
            return 'Once';
        case 'daily':
            return rec.interval <= 1 ? 'Daily' : `Every ${rec.interval} days`;
        case 'weekly': {
            const days = rec.weekdays
                .map((d) => WEEKDAY_SHORT[d])
                .filter(Boolean)
                .join(', ');

            if (rec.interval <= 1) {
                return days ? `Every ${days}` : 'Weekly';
            }

            return days
                ? `Every ${rec.interval} wks (${days})`
                : `Every ${rec.interval} weeks`;
        }
        case 'monthly-date':
            return rec.interval <= 1
                ? `Monthly on day ${rec.dayOfMonth}`
                : `Every ${rec.interval} mos on day ${rec.dayOfMonth}`;
        case 'monthly-weekday': {
            const ord = ORDINAL_LABEL[rec.nth];
            const day = WEEKDAY_SHORT[rec.weekday] ?? '';

            return rec.interval <= 1
                ? `${ord} ${day} monthly`
                : `${ord} ${day} every ${rec.interval} mos`;
        }
        case 'yearly':
            return rec.interval <= 1 ? 'Yearly' : `Every ${rec.interval} years`;
    }
}
