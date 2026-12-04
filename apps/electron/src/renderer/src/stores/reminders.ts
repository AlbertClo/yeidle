import {
    buildReminderBuckets,
    localTodayString,
    type Reminder,
    type ReminderBuckets,
    type ReminderRecurrence,
} from '@yeidle/core/reminders/recurrence';
import { computed, ref } from 'vue';

export type ReminderPayload = {
    title: string;
    notes?: string;
    start_date: string;
    time?: string | null;
    lead_days?: number;
    recurrence?: ReminderRecurrence;
    end_date?: string | null;
    page_id?: string | null;
};

export const reminders = ref<Reminder[]>([]);
export const remindersToday = ref<string>(localTodayString());
export const reminderBuckets = computed<ReminderBuckets>(() =>
    buildReminderBuckets(reminders.value, remindersToday.value),
);
export const remainingTodayCount = computed<number>(
    () => reminderBuckets.value.remainingTodayCount,
);

let loaded = false;
let pendingLoad: Promise<Reminder[]> | null = null;
let loadGeneration = 0;

export function refreshRemindersToday(): void {
    const today = localTodayString();

    if (remindersToday.value !== today) {
        remindersToday.value = today;
    }
}

export function hydrateReminders(items: Reminder[]): void {
    reminders.value = items;
    loaded = true;
}

export function resetRemindersCache(): void {
    loadGeneration += 1;
    loaded = false;
    pendingLoad = null;
    reminders.value = [];
}

export function remindersChanged(documentIds: string[] | null): boolean {
    return (
        documentIds === null ||
        documentIds.some((id) => id.startsWith('user:'))
    );
}

export async function loadReminders(force = false): Promise<Reminder[]> {
    refreshRemindersToday();

    if (loaded && !force) {
        return reminders.value;
    }

    if (pendingLoad && !force) {
        return pendingLoad;
    }

    const generation = ++loadGeneration;
    pendingLoad = fetch('/api/reminders', {
        headers: { Accept: 'application/json' },
    })
        .then(async (response) => {
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }

            const data = (await response.json()) as { reminders?: Reminder[] };
            const items = data.reminders ?? [];

            if (generation === loadGeneration) {
                reminders.value = items;
                loaded = true;
            }

            return items;
        })
        .finally(() => {
            if (generation === loadGeneration) {
                pendingLoad = null;
            }
        });

    return pendingLoad;
}

export async function createReminder(
    payload: ReminderPayload,
): Promise<Reminder> {
    const response = await fetch('/api/reminders', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
        },
        body: JSON.stringify(payload),
    });

    if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
    }

    const data = (await response.json()) as { reminder: Reminder };
    reminders.value = [...reminders.value, data.reminder];
    loaded = true;

    return data.reminder;
}

export async function updateReminder(
    id: string,
    payload: ReminderPayload,
): Promise<Reminder> {
    const response = await fetch(`/api/reminders/${encodeURIComponent(id)}`, {
        method: 'PUT',
        headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
        },
        body: JSON.stringify(payload),
    });

    if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
    }

    const data = (await response.json()) as { reminder: Reminder };
    reminders.value = reminders.value.map((item) =>
        item.id === id ? data.reminder : item,
    );

    return data.reminder;
}

export async function deleteReminder(id: string): Promise<void> {
    const previous = reminders.value;
    reminders.value = previous.filter((item) => item.id !== id);

    try {
        const response = await fetch(
            `/api/reminders/${encodeURIComponent(id)}`,
            {
                method: 'DELETE',
                headers: { Accept: 'application/json' },
            },
        );

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }
    } catch (error) {
        reminders.value = previous;
        throw error;
    }
}

export async function toggleReminderOccurrence(
    id: string,
    eventDate: string,
    completed: boolean,
): Promise<Reminder> {
    const previous = reminders.value;
    reminders.value = previous.map((item) => {
        if (item.id !== id) {
            return item;
        }

        const nextCompleted = { ...item.completed_occurrences };

        if (completed) {
            nextCompleted[eventDate] = Date.now();
        } else {
            delete nextCompleted[eventDate];
        }

        return { ...item, completed_occurrences: nextCompleted };
    });

    try {
        const response = await fetch(
            `/api/reminders/${encodeURIComponent(id)}/toggle`,
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                },
                body: JSON.stringify({ event_date: eventDate, completed }),
            },
        );

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }

        const data = (await response.json()) as { reminder: Reminder };
        reminders.value = reminders.value.map((item) =>
            item.id === id ? data.reminder : item,
        );

        return data.reminder;
    } catch (error) {
        reminders.value = previous;
        throw error;
    }
}
