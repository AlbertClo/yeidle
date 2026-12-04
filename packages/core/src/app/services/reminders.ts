import {
    isValidDateString,
    isValidTimeString,
    type Reminder,
    type ReminderRecurrence,
} from '../../reminders/recurrence';
import { uuidv7 } from '../../support/ids';
import type { AppContext } from '../context';

import {
    reminderCompletionsMap,
    remindersMap,
    UserDocument,
} from './userDocument';

export type ReminderInput = {
    title: string;
    notes?: string;
    start_date: string;
    time?: string | null;
    lead_days?: number;
    recurrence?: ReminderRecurrence;
    end_date?: string | null;
    page_id?: string | null;
};

type StoredReminder = Omit<Reminder, 'completed_occurrences'>;

function completionKey(reminderId: string, eventDate: string): string {
    return `${reminderId}:${eventDate}`;
}

function normalizeRecurrence(raw: unknown): ReminderRecurrence {
    if (!raw || typeof raw !== 'object') {
        return { type: 'none' };
    }

    const r = raw as Record<string, unknown>;
    const interval = Math.max(
        1,
        Math.min(365, Math.floor(Number(r.interval) || 1)),
    );

    switch (r.type) {
        case 'daily':
            return { type: 'daily', interval };
        case 'weekly': {
            const weekdays = Array.isArray(r.weekdays)
                ? [
                      ...new Set(
                          r.weekdays
                              .map((d) => Math.floor(Number(d)))
                              .filter(
                                  (d) =>
                                      Number.isInteger(d) && d >= 0 && d <= 6,
                              ),
                      ),
                  ].sort((a, b) => a - b)
                : [];

            return { type: 'weekly', interval, weekdays };
        }
        case 'monthly-date': {
            const dayOfMonth = Math.min(
                31,
                Math.max(1, Math.floor(Number(r.dayOfMonth) || 1)),
            );

            return { type: 'monthly-date', interval, dayOfMonth };
        }
        case 'monthly-weekday': {
            const weekday = Math.min(
                6,
                Math.max(0, Math.floor(Number(r.weekday) || 0)),
            );
            const rawNth = Number(r.nth);
            const nth: 1 | 2 | 3 | 4 | -1 =
                rawNth === 1 ||
                rawNth === 2 ||
                rawNth === 3 ||
                rawNth === 4 ||
                rawNth === -1
                    ? rawNth
                    : 1;

            return { type: 'monthly-weekday', interval, weekday, nth };
        }
        case 'yearly':
            return { type: 'yearly', interval };
        default:
            return { type: 'none' };
    }
}

function parseStoredReminder(raw: unknown): StoredReminder | null {
    if (typeof raw !== 'string') {
        return null;
    }

    try {
        const parsed = JSON.parse(raw) as Record<string, unknown>;

        if (
            typeof parsed.id !== 'string' ||
            typeof parsed.title !== 'string' ||
            typeof parsed.start_date !== 'string' ||
            !isValidDateString(parsed.start_date)
        ) {
            return null;
        }

        return {
            id: parsed.id,
            title: parsed.title,
            notes: typeof parsed.notes === 'string' ? parsed.notes : '',
            start_date: parsed.start_date,
            time:
                typeof parsed.time === 'string' &&
                isValidTimeString(parsed.time)
                    ? parsed.time
                    : null,
            lead_days: Math.max(
                0,
                Math.min(365, Math.floor(Number(parsed.lead_days) || 0)),
            ),
            recurrence: normalizeRecurrence(parsed.recurrence),
            end_date:
                typeof parsed.end_date === 'string' &&
                isValidDateString(parsed.end_date)
                    ? parsed.end_date
                    : null,
            page_id:
                typeof parsed.page_id === 'string' && parsed.page_id.length > 0
                    ? parsed.page_id
                    : null,
            created_at: Number(parsed.created_at) || 0,
            updated_at: Number(parsed.updated_at) || 0,
        };
    } catch {
        return null;
    }
}

/** Synced workspace reminders stored in the user Loro document. */
export class Reminders {
    constructor(private ctx: AppContext) {}

    listing(): Reminder[] {
        const doc = new UserDocument(this.ctx).read();
        const rawReminders = remindersMap(doc).toJSON() as Record<
            string,
            unknown
        >;
        const rawCompletions = reminderCompletionsMap(doc).toJSON() as Record<
            string,
            unknown
        >;

        const completionsById = new Map<string, Record<string, number>>();

        for (const [key, value] of Object.entries(rawCompletions)) {
            const sep = key.indexOf(':');

            if (sep <= 0 || typeof value !== 'number') {
                continue;
            }

            const reminderId = key.slice(0, sep);
            const eventDate = key.slice(sep + 1);

            if (!isValidDateString(eventDate)) {
                continue;
            }

            let bucket = completionsById.get(reminderId);

            if (!bucket) {
                bucket = {};
                completionsById.set(reminderId, bucket);
            }

            bucket[eventDate] = value;
        }

        const results: Reminder[] = [];

        for (const raw of Object.values(rawReminders)) {
            const parsed = parseStoredReminder(raw);

            if (!parsed) {
                continue;
            }

            results.push({
                ...parsed,
                completed_occurrences: completionsById.get(parsed.id) ?? {},
            });
        }

        results.sort((a, b) => a.created_at - b.created_at);

        return results;
    }

    find(id: string): Reminder | null {
        return this.listing().find((item) => item.id === id) ?? null;
    }

    create(input: ReminderInput): Reminder {
        const now = Date.now();
        const stored: StoredReminder = {
            id: uuidv7(),
            title: input.title.trim(),
            notes: (input.notes ?? '').trim(),
            start_date: input.start_date,
            time:
                input.time && isValidTimeString(input.time) ? input.time : null,
            lead_days: Math.max(
                0,
                Math.min(365, Math.floor(Number(input.lead_days) || 0)),
            ),
            recurrence: normalizeRecurrence(input.recurrence),
            end_date:
                input.end_date && isValidDateString(input.end_date)
                    ? input.end_date
                    : null,
            page_id: input.page_id ? String(input.page_id) : null,
            created_at: now,
            updated_at: now,
        };

        new UserDocument(this.ctx).edit((doc) => {
            remindersMap(doc).set(stored.id, JSON.stringify(stored));
        }, 'Create reminder');

        return { ...stored, completed_occurrences: {} };
    }

    update(id: string, input: ReminderInput): Reminder | null {
        const existing = this.find(id);

        if (!existing) {
            return null;
        }

        const stored: StoredReminder = {
            id,
            title: input.title.trim(),
            notes: (input.notes ?? '').trim(),
            start_date: input.start_date,
            time:
                input.time && isValidTimeString(input.time) ? input.time : null,
            lead_days: Math.max(
                0,
                Math.min(365, Math.floor(Number(input.lead_days) || 0)),
            ),
            recurrence: normalizeRecurrence(input.recurrence),
            end_date:
                input.end_date && isValidDateString(input.end_date)
                    ? input.end_date
                    : null,
            page_id: input.page_id ? String(input.page_id) : null,
            created_at: existing.created_at,
            updated_at: Date.now(),
        };

        new UserDocument(this.ctx).edit((doc) => {
            remindersMap(doc).set(id, JSON.stringify(stored));
        }, 'Update reminder');

        return {
            ...stored,
            completed_occurrences: existing.completed_occurrences,
        };
    }

    remove(id: string): boolean {
        const existing = this.find(id);

        if (!existing) {
            return false;
        }

        new UserDocument(this.ctx).edit((doc) => {
            remindersMap(doc).delete(id);
            const completions = reminderCompletionsMap(doc);
            const prefix = `${id}:`;

            for (const key of completions.keys()) {
                if (key.startsWith(prefix)) {
                    completions.delete(key);
                }
            }
        }, 'Delete reminder');

        return true;
    }

    toggleOccurrence(
        id: string,
        eventDate: string,
        completed: boolean,
    ): Reminder | null {
        const existing = this.find(id);

        if (!existing) {
            return null;
        }

        const key = completionKey(id, eventDate);

        new UserDocument(this.ctx).edit(
            (doc) => {
                const completions = reminderCompletionsMap(doc);

                if (completed) {
                    completions.set(key, Date.now());
                } else {
                    completions.delete(key);
                }
            },
            completed ? 'Complete reminder' : 'Uncomplete reminder',
        );

        return this.find(id);
    }
}
