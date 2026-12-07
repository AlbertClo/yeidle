<script setup lang="ts">
import {
    addDays,
    localTodayString,
    parseDateUTC,
    type Reminder,
    type ReminderRecurrence,
} from '@yeidle/core/reminders/recurrence';
import { Trash2 } from 'lucide-vue-next';
import { computed, ref, watch } from 'vue';
import { toast } from 'vue-sonner';
import { Button } from '@/components/ui/button';
import { DatePicker } from '@/components/ui/date-picker';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { TimePicker } from '@/components/ui/time-picker';
import {
    createReminder,
    deleteReminder,
    updateReminder,
    type ReminderPayload,
} from '@/stores/reminders';

type PageOption = { id: string; title: string };
type RecurrenceType = ReminderRecurrence['type'];

const NONE_PAGE_VALUE = '__none__';

const props = defineProps<{
    open: boolean;
    reminder: Reminder | null;
    pages: PageOption[];
}>();

const emit = defineEmits<{
    'update:open': [value: boolean];
    saved: [];
}>();

const WEEKDAYS = [
    { value: 0, short: 'Sun', label: 'Sunday' },
    { value: 1, short: 'Mon', label: 'Monday' },
    { value: 2, short: 'Tue', label: 'Tuesday' },
    { value: 3, short: 'Wed', label: 'Wednesday' },
    { value: 4, short: 'Thu', label: 'Thursday' },
    { value: 5, short: 'Fri', label: 'Friday' },
    { value: 6, short: 'Sat', label: 'Saturday' },
];

const ORDINALS: { value: 1 | 2 | 3 | 4 | -1; label: string }[] = [
    { value: 1, label: '1st' },
    { value: 2, label: '2nd' },
    { value: 3, label: '3rd' },
    { value: 4, label: '4th' },
    { value: -1, label: 'Last' },
];

const title = ref('');
const notes = ref('');
const startDate = ref(localTodayString());
const time = ref('');
const leadPreset = ref<string>('0');
const customLeadDays = ref<number>(1);
const recurrenceType = ref<RecurrenceType>('none');
const interval = ref<number>(1);
const weekdays = ref<number[]>([1]);
const monthlyDay = ref<number>(1);
const monthlyNth = ref<string>('1');
const monthlyWeekday = ref<string>('1');
const endDate = ref('');
const pageId = ref(NONE_PAGE_VALUE);
const saving = ref(false);
const deleting = ref(false);

const isEditing = computed(() => props.reminder !== null);

const effectiveLeadDays = computed<number>(() => {
    if (leadPreset.value === 'custom') {
        return Math.max(
            0,
            Math.min(365, Math.floor(Number(customLeadDays.value) || 0)),
        );
    }

    return Number(leadPreset.value) || 0;
});

function formatShortDate(dateStr: string): string {
    try {
        const d = parseDateUTC(dateStr);

        return new Intl.DateTimeFormat(undefined, {
            weekday: 'short',
            month: 'short',
            day: 'numeric',
            timeZone: 'UTC',
        }).format(d);
    } catch {
        return dateStr;
    }
}

const leadPreview = computed<string | null>(() => {
    if (!startDate.value || effectiveLeadDays.value <= 0) {
        return null;
    }

    const remindDate = addDays(startDate.value, -effectiveLeadDays.value);

    return `First appears ${formatShortDate(remindDate)} for ${formatShortDate(startDate.value)}`;
});

function syncDefaultsFromStartDate(dateStr: string): void {
    try {
        const d = parseDateUTC(dateStr);
        const dow = d.getUTCDay();
        const dom = d.getUTCDate();
        const nth = Math.min(4, Math.ceil(dom / 7));

        monthlyDay.value = dom;
        monthlyWeekday.value = String(dow);
        monthlyNth.value = String(nth);
        weekdays.value = [dow];
    } catch {
        // Ignore invalid intermediate date strings
    }
}

function populateForm(reminder: Reminder | null): void {
    if (!reminder) {
        const today = localTodayString();
        title.value = '';
        notes.value = '';
        startDate.value = today;
        time.value = '';
        leadPreset.value = '0';
        customLeadDays.value = 1;
        recurrenceType.value = 'none';
        interval.value = 1;
        endDate.value = '';
        pageId.value = NONE_PAGE_VALUE;
        syncDefaultsFromStartDate(today);

        return;
    }

    title.value = reminder.title;
    notes.value = reminder.notes;
    startDate.value = reminder.start_date;
    time.value = reminder.time ?? '';

    const lead = reminder.lead_days ?? 0;

    if (['0', '1', '2', '3', '7'].includes(String(lead))) {
        leadPreset.value = String(lead);
        customLeadDays.value = Math.max(1, lead);
    } else {
        leadPreset.value = 'custom';
        customLeadDays.value = lead;
    }

    syncDefaultsFromStartDate(reminder.start_date);
    recurrenceType.value = reminder.recurrence.type;

    if (reminder.recurrence.type !== 'none') {
        interval.value = reminder.recurrence.interval;
    } else {
        interval.value = 1;
    }

    if (reminder.recurrence.type === 'weekly') {
        weekdays.value =
            reminder.recurrence.weekdays.length > 0
                ? [...reminder.recurrence.weekdays]
                : [parseDateUTC(reminder.start_date).getUTCDay()];
    } else if (reminder.recurrence.type === 'monthly-date') {
        monthlyDay.value = reminder.recurrence.dayOfMonth;
    } else if (reminder.recurrence.type === 'monthly-weekday') {
        monthlyNth.value = String(reminder.recurrence.nth);
        monthlyWeekday.value = String(reminder.recurrence.weekday);
    }

    endDate.value = reminder.end_date ?? '';
    pageId.value = reminder.page_id ?? NONE_PAGE_VALUE;
}

watch(
    () => [props.open, props.reminder] as const,
    ([open]) => {
        if (open) {
            populateForm(props.reminder);
        }
    },
    { immediate: true },
);

watch(startDate, (next) => {
    if (!isEditing.value && next) {
        syncDefaultsFromStartDate(next);
    }
});

function toggleWeekday(day: number): void {
    if (weekdays.value.includes(day)) {
        if (weekdays.value.length > 1) {
            weekdays.value = weekdays.value.filter((d) => d !== day);
        }
    } else {
        weekdays.value = [...weekdays.value, day].sort((a, b) => a - b);
    }
}

function buildRecurrence(): ReminderRecurrence {
    const safeInterval = Math.max(
        1,
        Math.min(365, Math.floor(Number(interval.value) || 1)),
    );

    switch (recurrenceType.value) {
        case 'daily':
            return { type: 'daily', interval: safeInterval };
        case 'weekly':
            return {
                type: 'weekly',
                interval: safeInterval,
                weekdays: [...weekdays.value],
            };
        case 'monthly-date':
            return {
                type: 'monthly-date',
                interval: safeInterval,
                dayOfMonth: Math.min(
                    31,
                    Math.max(1, Math.floor(Number(monthlyDay.value) || 1)),
                ),
            };
        case 'monthly-weekday': {
            const parsedNth = Number(monthlyNth.value);
            const nth: 1 | 2 | 3 | 4 | -1 =
                parsedNth === 1 ||
                parsedNth === 2 ||
                parsedNth === 3 ||
                parsedNth === 4 ||
                parsedNth === -1
                    ? parsedNth
                    : 1;

            return {
                type: 'monthly-weekday',
                interval: safeInterval,
                weekday: Number(monthlyWeekday.value) || 0,
                nth,
            };
        }
        case 'yearly':
            return { type: 'yearly', interval: safeInterval };
        default:
            return { type: 'none' };
    }
}

async function handleSave(): Promise<void> {
    if (!title.value.trim() || !startDate.value || saving.value) {
        return;
    }

    saving.value = true;

    const payload: ReminderPayload = {
        title: title.value.trim(),
        notes: notes.value.trim(),
        start_date: startDate.value,
        time: time.value.trim() || null,
        lead_days: effectiveLeadDays.value,
        recurrence: buildRecurrence(),
        end_date:
            recurrenceType.value === 'none'
                ? null
                : endDate.value.trim() || null,
        page_id:
            pageId.value && pageId.value !== NONE_PAGE_VALUE
                ? pageId.value
                : null,
    };

    try {
        if (props.reminder) {
            await updateReminder(props.reminder.id, payload);
        } else {
            await createReminder(payload);
        }

        emit('saved');
        emit('update:open', false);
    } catch {
        toast.error('Could not save reminder.');
    } finally {
        saving.value = false;
    }
}

async function handleDelete(): Promise<void> {
    if (!props.reminder || deleting.value) {
        return;
    }

    deleting.value = true;

    try {
        await deleteReminder(props.reminder.id);
        emit('saved');
        emit('update:open', false);
    } catch {
        toast.error('Could not delete reminder.');
    } finally {
        deleting.value = false;
    }
}
</script>

<template>
    <Dialog :open="open" @update:open="emit('update:open', $event)">
        <DialogContent class="sm:max-w-lg">
            <DialogHeader>
                <DialogTitle>{{
                    isEditing ? 'Edit reminder' : 'New reminder'
                }}</DialogTitle>
                <DialogDescription>
                    Schedule a once-off or recurring reminder with optional lead
                    time.
                </DialogDescription>
            </DialogHeader>

            <form class="flex flex-col gap-4" @submit.prevent="handleSave">
                <div class="flex flex-col gap-1.5">
                    <Label for="reminder-title">Title</Label>
                    <Input
                        id="reminder-title"
                        v-model="title"
                        placeholder="e.g. Take out the bins"
                        required
                    />
                </div>

                <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div class="flex flex-col gap-1.5">
                        <Label for="reminder-date">Event date</Label>
                        <DatePicker
                            id="reminder-date"
                            v-model="startDate"
                            placeholder="Pick event date"
                        />
                    </div>
                    <div class="flex flex-col gap-1.5">
                        <Label for="reminder-time">Time (optional)</Label>
                        <TimePicker
                            id="reminder-time"
                            v-model="time"
                            placeholder="Any time"
                        />
                    </div>
                </div>

                <div class="flex flex-col gap-1.5">
                    <Label for="reminder-lead">Remind me</Label>
                    <div class="flex items-center gap-2">
                        <Select v-model="leadPreset">
                            <SelectTrigger id="reminder-lead" class="w-full">
                                <SelectValue placeholder="On the day" />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="0">On the day</SelectItem>
                                <SelectItem value="1">1 day before</SelectItem>
                                <SelectItem value="2">2 days before</SelectItem>
                                <SelectItem value="3">3 days before</SelectItem>
                                <SelectItem value="7">1 week before</SelectItem>
                                <SelectItem value="custom">
                                    Custom days before…
                                </SelectItem>
                            </SelectContent>
                        </Select>
                        <Input
                            v-if="leadPreset === 'custom'"
                            v-model.number="customLeadDays"
                            type="number"
                            min="0"
                            max="365"
                            class="w-24 shrink-0"
                        />
                    </div>
                    <p v-if="leadPreview" class="text-xs text-muted-foreground">
                        {{ leadPreview }}
                    </p>
                </div>

                <div class="flex flex-col gap-2">
                    <Label for="reminder-repeat">Repeat</Label>
                    <Select v-model="recurrenceType">
                        <SelectTrigger id="reminder-repeat" class="w-full">
                            <SelectValue placeholder="Does not repeat" />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="none">
                                Does not repeat
                            </SelectItem>
                            <SelectItem value="daily">Daily</SelectItem>
                            <SelectItem value="weekly">Weekly</SelectItem>
                            <SelectItem value="monthly-date">
                                Monthly on day of month
                            </SelectItem>
                            <SelectItem value="monthly-weekday">
                                Monthly on Nth weekday (e.g. 1st Monday)
                            </SelectItem>
                            <SelectItem value="yearly">Yearly</SelectItem>
                        </SelectContent>
                    </Select>

                    <div
                        v-if="recurrenceType !== 'none'"
                        class="flex flex-col gap-3 rounded-md border border-border/70 bg-muted/30 p-3"
                    >
                        <div class="flex items-center gap-2 text-sm">
                            <span class="text-muted-foreground">Every</span>
                            <Input
                                v-model.number="interval"
                                type="number"
                                min="1"
                                max="365"
                                class="h-8 w-20"
                            />
                            <span class="text-muted-foreground">
                                {{
                                    recurrenceType === 'daily'
                                        ? interval === 1
                                            ? 'day'
                                            : 'days'
                                        : recurrenceType === 'weekly'
                                          ? interval === 1
                                              ? 'week'
                                              : 'weeks'
                                          : recurrenceType === 'yearly'
                                            ? interval === 1
                                                ? 'year'
                                                : 'years'
                                            : interval === 1
                                              ? 'month'
                                              : 'months'
                                }}
                            </span>
                        </div>

                        <div
                            v-if="recurrenceType === 'weekly'"
                            class="flex flex-wrap gap-1.5"
                        >
                            <Button
                                v-for="day in WEEKDAYS"
                                :key="day.value"
                                type="button"
                                size="sm"
                                :variant="
                                    weekdays.includes(day.value)
                                        ? 'default'
                                        : 'outline'
                                "
                                class="h-7 px-2.5 text-xs"
                                @click="toggleWeekday(day.value)"
                            >
                                {{ day.short }}
                            </Button>
                        </div>

                        <div
                            v-if="recurrenceType === 'monthly-date'"
                            class="flex items-center gap-2 text-sm"
                        >
                            <span class="text-muted-foreground">On day</span>
                            <Input
                                v-model.number="monthlyDay"
                                type="number"
                                min="1"
                                max="31"
                                class="h-8 w-20"
                            />
                        </div>

                        <div
                            v-if="recurrenceType === 'monthly-weekday'"
                            class="flex flex-wrap items-center gap-2 text-sm"
                        >
                            <span class="text-muted-foreground">On the</span>
                            <Select v-model="monthlyNth">
                                <SelectTrigger class="h-8 w-24">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem
                                        v-for="ord in ORDINALS"
                                        :key="ord.value"
                                        :value="String(ord.value)"
                                    >
                                        {{ ord.label }}
                                    </SelectItem>
                                </SelectContent>
                            </Select>
                            <Select v-model="monthlyWeekday">
                                <SelectTrigger class="h-8 w-36">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem
                                        v-for="day in WEEKDAYS"
                                        :key="day.value"
                                        :value="String(day.value)"
                                    >
                                        {{ day.label }}
                                    </SelectItem>
                                </SelectContent>
                            </Select>
                        </div>

                        <div class="flex flex-col gap-1.5">
                            <Label
                                for="reminder-end-date"
                                class="font-normal text-muted-foreground"
                            >
                                Ends (optional)
                            </Label>
                            <DatePicker
                                id="reminder-end-date"
                                v-model="endDate"
                                clearable
                                placeholder="No end date"
                            />
                        </div>
                    </div>
                </div>

                <div v-if="pages.length > 0" class="flex flex-col gap-1.5">
                    <Label for="reminder-page">Link to page (optional)</Label>
                    <Select v-model="pageId">
                        <SelectTrigger id="reminder-page" class="w-full">
                            <SelectValue placeholder="None" />
                        </SelectTrigger>
                        <SelectContent class="max-h-60">
                            <SelectItem :value="NONE_PAGE_VALUE">
                                None
                            </SelectItem>
                            <SelectItem
                                v-for="page in pages"
                                :key="page.id"
                                :value="page.id"
                            >
                                {{ page.title || '[untitled]' }}
                            </SelectItem>
                        </SelectContent>
                    </Select>
                </div>

                <div class="flex flex-col gap-1.5">
                    <Label for="reminder-notes">Notes (optional)</Label>
                    <Textarea
                        id="reminder-notes"
                        v-model="notes"
                        rows="2"
                        placeholder="Optional details…"
                    />
                </div>

                <DialogFooter class="flex items-center justify-between gap-2">
                    <Button
                        v-if="isEditing"
                        type="button"
                        variant="ghost"
                        class="mr-auto text-destructive hover:bg-destructive/10 hover:text-destructive"
                        :disabled="deleting || saving"
                        @click="handleDelete"
                    >
                        <Trash2 class="mr-1.5 h-4 w-4" />
                        Delete
                    </Button>
                    <div class="ml-auto flex items-center gap-2">
                        <Button
                            type="button"
                            variant="outline"
                            @click="emit('update:open', false)"
                        >
                            Cancel
                        </Button>
                        <Button
                            type="submit"
                            :disabled="saving || !title.trim() || !startDate"
                        >
                            {{ isEditing ? 'Save' : 'Add reminder' }}
                        </Button>
                    </div>
                </DialogFooter>
            </form>
        </DialogContent>
    </Dialog>
</template>
