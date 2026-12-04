import { describe, expect, it } from 'vitest';
import {
    buildReminderBuckets,
    describeRecurrence,
    eventDatesInRange,
    nthWeekdayOfMonth,
    type Reminder,
} from './recurrence';

function makeReminder(overrides: Partial<Reminder> = {}): Reminder {
    return {
        id: 'rem-1',
        title: 'Test reminder',
        notes: '',
        start_date: '2026-12-01',
        time: null,
        lead_days: 0,
        recurrence: { type: 'none' },
        end_date: null,
        page_id: null,
        completed_occurrences: {},
        created_at: 1,
        updated_at: 1,
        ...overrides,
    };
}

describe('reminders recurrence', () => {
    it('computes 1st Monday and last Friday of a month accurately', () => {
        // December 2026: Dec 1 is Tuesday -> 1st Monday is Dec 7, last Friday is Dec 25
        expect(nthWeekdayOfMonth(2026, 11, 1, 1)).toBe('2026-12-07');
        expect(nthWeekdayOfMonth(2026, 11, 5, -1)).toBe('2026-12-25');
        // January 2027: Jan 1 is Friday -> 1st Monday is Jan 4
        expect(nthWeekdayOfMonth(2027, 0, 1, 1)).toBe('2027-01-04');
    });

    it('handles bin day every Wednesday with 1-day lead time appearing Tuesday', () => {
        const binDay = makeReminder({
            id: 'bin-day',
            title: 'Take out the bins',
            start_date: '2026-12-02', // Wednesday
            time: '08:00',
            lead_days: 1,
            recurrence: { type: 'weekly', interval: 1, weekdays: [3] },
            completed_occurrences: { '2026-12-02': 100000 },
        });

        // On Tuesday Dec 8, Wednesday Dec 9's bin day appears in Today
        const tuesdayBuckets = buildReminderBuckets([binDay], '2026-12-08');
        expect(tuesdayBuckets.today).toHaveLength(1);
        expect(tuesdayBuckets.today[0].event_date).toBe('2026-12-09');
        expect(tuesdayBuckets.today[0].remind_date).toBe('2026-12-08');
        expect(tuesdayBuckets.remainingTodayCount).toBe(1);
        // Next week's Dec 16 (remind Tue Dec 15) appears in Next 7 Days
        expect(tuesdayBuckets.next7Days.map((o) => o.event_date)).toEqual([
            '2026-12-16',
        ]);

        // Tick off Dec 9 occurrence -> remainingTodayCount drops to 0, still visible as checked in Today
        const ticked: Reminder = {
            ...binDay,
            completed_occurrences: {
                ...binDay.completed_occurrences,
                '2026-12-09': 123456,
            },
        };
        const afterTick = buildReminderBuckets([ticked], '2026-12-08');
        expect(afterTick.today).toHaveLength(1);
        expect(afterTick.today[0].completed).toBe(true);
        expect(afterTick.remainingTodayCount).toBe(0);
    });

    it('orders Today by earliest time first and puts completed items at the bottom', () => {
        const late = makeReminder({
            id: 'late',
            title: 'Evening',
            start_date: '2026-12-03',
            time: '18:30',
        });
        const early = makeReminder({
            id: 'early',
            title: 'Morning',
            start_date: '2026-12-03',
            time: '07:15',
        });
        const untimed = makeReminder({
            id: 'untimed',
            title: 'Anytime',
            start_date: '2026-12-03',
            time: null,
        });
        const done = makeReminder({
            id: 'done',
            title: 'Already done',
            start_date: '2026-12-03',
            time: '06:00',
            completed_occurrences: { '2026-12-03': 999 },
        });

        const buckets = buildReminderBuckets(
            [late, untimed, done, early],
            '2026-12-03',
        );
        expect(buckets.today.map((o) => o.reminder.id)).toEqual([
            'early',
            'late',
            'untimed',
            'done',
        ]);
        expect(buckets.remainingTodayCount).toBe(3);
    });

    it('supports monthly-weekday (every 1st Monday) and monthly-date clamping (31st -> Feb 28)', () => {
        const firstMon = makeReminder({
            start_date: '2026-12-01',
            recurrence: {
                type: 'monthly-weekday',
                interval: 1,
                weekday: 1,
                nth: 1,
            },
        });
        expect(eventDatesInRange(firstMon, '2026-12-01', '2027-02-28')).toEqual(
            ['2026-12-07', '2027-01-04', '2027-02-01'],
        );

        const monthEnd = makeReminder({
            start_date: '2027-01-31',
            recurrence: { type: 'monthly-date', interval: 1, dayOfMonth: 31 },
        });
        expect(eventDatesInRange(monthEnd, '2027-01-01', '2027-04-30')).toEqual(
            ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30'],
        );
    });

    it('collapses multiple missed recurring dates into a single latest Overdue item', () => {
        const daily = makeReminder({
            start_date: '2026-11-25',
            recurrence: { type: 'daily', interval: 1 },
        });
        const buckets = buildReminderBuckets([daily], '2026-12-03');
        expect(buckets.overdue).toHaveLength(1);
        expect(buckets.overdue[0].event_date).toBe('2026-12-02');
        expect(buckets.remainingTodayCount).toBe(2); // 1 overdue + 1 today
    });

    it('formats human-readable recurrence labels', () => {
        expect(describeRecurrence({ type: 'none' })).toBe('Once');
        expect(
            describeRecurrence({ type: 'weekly', interval: 1, weekdays: [3] }),
        ).toBe('Every Wed');
        expect(
            describeRecurrence({
                type: 'monthly-weekday',
                interval: 1,
                weekday: 1,
                nth: 1,
            }),
        ).toBe('1st Mon monthly');
    });
});
