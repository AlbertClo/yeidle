import { abort, HttpError, json } from '../../http/http';
import type { Router } from '../../http/router';
import {
    isValidDateString,
    isValidTimeString,
    type ReminderRecurrence,
} from '../../reminders/recurrence';
import type { AppContext } from '../context';
import { Reminders } from '../services/reminders';
import type { ReminderInput } from '../services/reminders';

function validateReminderBody(body: Record<string, unknown>): ReminderInput {
    const title = typeof body.title === 'string' ? body.title.trim() : '';

    if (!title) {
        throw new HttpError(422, 'Title is required.');
    }

    const startDate =
        typeof body.start_date === 'string' ? body.start_date.trim() : '';

    if (!isValidDateString(startDate)) {
        throw new HttpError(422, 'Start date must be a valid YYYY-MM-DD date.');
    }

    const time =
        body.time === null || body.time === undefined || body.time === ''
            ? null
            : typeof body.time === 'string' && isValidTimeString(body.time)
              ? body.time
              : (() => {
                    throw new HttpError(422, 'Time must be in HH:MM format.');
                })();

    const endDate =
        body.end_date === null ||
        body.end_date === undefined ||
        body.end_date === ''
            ? null
            : typeof body.end_date === 'string' &&
                isValidDateString(body.end_date)
              ? body.end_date
              : (() => {
                    throw new HttpError(
                        422,
                        'End date must be a valid YYYY-MM-DD date.',
                    );
                })();

    const leadDays =
        body.lead_days === undefined || body.lead_days === null
            ? 0
            : Math.max(0, Math.min(365, Math.floor(Number(body.lead_days))));

    return {
        title,
        notes: typeof body.notes === 'string' ? body.notes : '',
        start_date: startDate,
        time,
        lead_days: Number.isFinite(leadDays) ? leadDays : 0,
        recurrence: body.recurrence as ReminderRecurrence | undefined,
        end_date: endDate,
        page_id:
            typeof body.page_id === 'string' && body.page_id.trim() !== ''
                ? body.page_id.trim()
                : null,
    };
}

export function registerReminderRoutes(router: Router, ctx: AppContext): void {
    const reminders = () => new Reminders(ctx);

    router.get('/api/reminders', () =>
        json({ reminders: reminders().listing() }),
    );

    router.post('/api/reminders', ({ input }) => {
        const data = validateReminderBody(input.all());
        const reminder = reminders().create(data);

        return json({ reminder }, 201);
    });

    router.put('/api/reminders/{id}', ({ params, input }) => {
        const data = validateReminderBody(input.all());
        const updated = reminders().update(params.id, data);

        if (!updated) {
            abort(404);
        }

        return json({ reminder: updated });
    });

    router.delete('/api/reminders/{id}', ({ params }) => {
        const removed = reminders().remove(params.id);

        if (!removed) {
            abort(404);
        }

        return json({ deleted: true });
    });

    router.post('/api/reminders/{id}/toggle', ({ params, input }) => {
        const body = input.all();
        const eventDate =
            typeof body.event_date === 'string' ? body.event_date.trim() : '';

        if (!isValidDateString(eventDate)) {
            throw new HttpError(
                422,
                'event_date must be a valid YYYY-MM-DD date.',
            );
        }

        const completed = Boolean(body.completed);
        const updated = reminders().toggleOccurrence(
            params.id,
            eventDate,
            completed,
        );

        if (!updated) {
            abort(404);
        }

        return json({ reminder: updated });
    });
}
