<script setup lang="ts">
import { Head, Link } from '@inertiajs/vue3';
import {
    describeRecurrence,
    parseDateUTC,
    type Reminder,
    type ReminderOccurrence,
} from '@yeidle/core/reminders/recurrence';
import {
    Bell,
    Calendar,
    Check,
    Clock,
    FileText,
    Plus,
    Repeat,
} from 'lucide-vue-next';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { toast } from 'vue-sonner';
import ReminderDialog from '@/components/ReminderDialog.vue';
import { Button } from '@/components/ui/button';
import AppLayout from '@/layouts/AppLayout.vue';
import {
    hydrateReminders,
    loadReminders,
    refreshRemindersToday,
    reminderBuckets,
    reminders,
    toggleReminderOccurrence,
} from '@/stores/reminders';
import type { BreadcrumbItem } from '@/types';

type PageOption = { id: string; title: string };

const props = defineProps<{
    reminders: Reminder[];
    pages: PageOption[];
}>();

hydrateReminders(props.reminders);

const breadcrumbs: BreadcrumbItem[] = [
    { title: 'Reminders', href: '/reminders' },
];

const viewMode = ref<'upcoming' | 'all'>('upcoming');
const dialogOpen = ref(false);
const editingReminder = ref<Reminder | null>(null);

const pageTitleById = computed(() => {
    const map = new Map<string, string>();

    for (const page of props.pages) {
        map.set(page.id, page.title || '[untitled]');
    }

    return map;
});

function openCreateDialog(): void {
    editingReminder.value = null;
    dialogOpen.value = true;
}

function openEditDialog(reminder: Reminder): void {
    editingReminder.value = reminder;
    dialogOpen.value = true;
}

async function handleToggle(occurrence: ReminderOccurrence): Promise<void> {
    try {
        await toggleReminderOccurrence(
            occurrence.reminder.id,
            occurrence.event_date,
            !occurrence.completed,
        );
    } catch {
        toast.error('Could not update reminder.');
    }
}

function formatDate(dateStr: string): string {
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

type Section = {
    id: string;
    title: string;
    items: ReminderOccurrence[];
    showDate: boolean;
    overdue?: boolean;
    alwaysShow?: boolean;
    emptyText?: string;
};

const upcomingSections = computed<Section[]>(() => {
    const b = reminderBuckets.value;

    return [
        {
            id: 'overdue',
            title: 'Overdue',
            items: b.overdue,
            showDate: true,
            overdue: true,
        },
        {
            id: 'today',
            title: 'Today',
            items: b.today,
            showDate: false,
            alwaysShow: true,
            emptyText: 'All caught up for today.',
        },
        {
            id: 'tomorrow',
            title: 'Tomorrow',
            items: b.tomorrow,
            showDate: false,
        },
        {
            id: 'next-7',
            title: 'Next 7 days',
            items: b.next7Days,
            showDate: true,
        },
        {
            id: 'next-30',
            title: 'Next 30 days',
            items: b.next30Days,
            showDate: true,
        },
    ].filter((section) => section.alwaysShow || section.items.length > 0);
});

let dayCheckTimer: ReturnType<typeof setInterval> | null = null;

function handleVisibility(): void {
    if (document.visibilityState === 'visible') {
        refreshRemindersToday();
        void loadReminders(true).catch(() => undefined);
    }
}

onMounted(() => {
    refreshRemindersToday();
    document.addEventListener('visibilitychange', handleVisibility);
    dayCheckTimer = setInterval(refreshRemindersToday, 60_000);
});

onBeforeUnmount(() => {
    document.removeEventListener('visibilitychange', handleVisibility);

    if (dayCheckTimer !== null) {
        clearInterval(dayCheckTimer);
        dayCheckTimer = null;
    }
});
</script>

<template>
    <Head title="Reminders" />

    <AppLayout :breadcrumbs="breadcrumbs">
        <div
            class="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-6 sm:px-8"
        >
            <div class="flex flex-wrap items-center justify-between gap-3">
                <div class="flex items-center gap-2.5">
                    <Bell class="h-6 w-6 text-muted-foreground" />
                    <h1 class="text-2xl font-bold tracking-tight">Reminders</h1>
                </div>

                <div class="flex items-center gap-2">
                    <div
                        class="inline-flex rounded-md border border-border bg-muted/40 p-0.5 text-xs"
                    >
                        <button
                            type="button"
                            class="rounded-sm px-2.5 py-1 font-medium transition-colors"
                            :class="
                                viewMode === 'upcoming'
                                    ? 'bg-background text-foreground shadow-xs'
                                    : 'text-muted-foreground hover:text-foreground'
                            "
                            @click="viewMode = 'upcoming'"
                        >
                            Upcoming
                        </button>
                        <button
                            type="button"
                            class="rounded-sm px-2.5 py-1 font-medium transition-colors"
                            :class="
                                viewMode === 'all'
                                    ? 'bg-background text-foreground shadow-xs'
                                    : 'text-muted-foreground hover:text-foreground'
                            "
                            @click="viewMode = 'all'"
                        >
                            All ({{ reminders.length }})
                        </button>
                    </div>

                    <Button size="sm" @click="openCreateDialog">
                        <Plus class="mr-1.5 h-4 w-4" />
                        New reminder
                    </Button>
                </div>
            </div>

            <template v-if="viewMode === 'upcoming'">
                <section
                    v-for="section in upcomingSections"
                    :key="section.id"
                    class="flex flex-col gap-2"
                >
                    <div class="flex items-center gap-2">
                        <h2
                            class="text-xs font-semibold tracking-wider uppercase"
                            :class="
                                section.overdue
                                    ? 'text-destructive'
                                    : 'text-muted-foreground'
                            "
                        >
                            {{ section.title }}
                        </h2>
                        <span
                            v-if="section.items.length > 0"
                            class="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground"
                        >
                            {{
                                section.items.filter((i) => !i.completed).length
                            }}
                        </span>
                    </div>

                    <div
                        v-if="section.items.length === 0 && section.emptyText"
                        class="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground"
                    >
                        {{ section.emptyText }}
                    </div>

                    <div
                        v-else
                        class="flex flex-col divide-y divide-border rounded-lg border border-border bg-card"
                    >
                        <div
                            v-for="occ in section.items"
                            :key="`${occ.reminder.id}:${occ.event_date}`"
                            class="flex items-start gap-3 px-3.5 py-3 transition-colors hover:bg-accent/40"
                        >
                            <button
                                type="button"
                                role="checkbox"
                                :aria-checked="occ.completed"
                                :aria-label="
                                    occ.completed
                                        ? `Mark ${occ.reminder.title} incomplete`
                                        : `Mark ${occ.reminder.title} complete`
                                "
                                class="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors"
                                :class="
                                    occ.completed
                                        ? 'border-primary bg-primary text-primary-foreground'
                                        : section.overdue
                                          ? 'border-destructive/70 hover:border-destructive'
                                          : 'border-muted-foreground/50 hover:border-foreground'
                                "
                                @click.stop="handleToggle(occ)"
                            >
                                <Check
                                    v-if="occ.completed"
                                    class="h-3.5 w-3.5"
                                />
                            </button>

                            <button
                                type="button"
                                class="flex min-w-0 flex-1 flex-col gap-1 text-left"
                                @click="openEditDialog(occ.reminder)"
                            >
                                <span
                                    class="text-sm leading-snug font-medium"
                                    :class="{
                                        'text-muted-foreground line-through':
                                            occ.completed,
                                    }"
                                >
                                    {{ occ.reminder.title }}
                                </span>

                                <p
                                    v-if="occ.reminder.notes"
                                    class="line-clamp-2 text-xs text-muted-foreground"
                                >
                                    {{ occ.reminder.notes }}
                                </p>

                                <div
                                    class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"
                                >
                                    <span
                                        v-if="occ.reminder.time"
                                        class="inline-flex items-center gap-1"
                                    >
                                        <Clock class="h-3 w-3" />
                                        {{ occ.reminder.time }}
                                    </span>

                                    <span
                                        v-if="section.showDate"
                                        class="inline-flex items-center gap-1"
                                        :class="{
                                            'text-destructive': section.overdue,
                                        }"
                                    >
                                        <Calendar class="h-3 w-3" />
                                        {{ formatDate(occ.remind_date) }}
                                    </span>

                                    <span
                                        v-if="occ.reminder.lead_days > 0"
                                        class="rounded bg-muted px-1.5 py-0.5 text-[11px]"
                                    >
                                        Event {{ formatDate(occ.event_date) }}
                                    </span>

                                    <span
                                        v-if="
                                            occ.reminder.recurrence.type !==
                                            'none'
                                        "
                                        class="inline-flex items-center gap-1"
                                    >
                                        <Repeat class="h-3 w-3" />
                                        {{
                                            describeRecurrence(
                                                occ.reminder.recurrence,
                                            )
                                        }}
                                    </span>

                                    <Link
                                        v-if="
                                            occ.reminder.page_id &&
                                            pageTitleById.has(
                                                occ.reminder.page_id,
                                            )
                                        "
                                        :href="`/pages/${occ.reminder.page_id}`"
                                        class="inline-flex items-center gap-1 underline underline-offset-2"
                                        style="color: var(--link)"
                                        @click.stop
                                    >
                                        <FileText class="h-3 w-3" />
                                        {{
                                            pageTitleById.get(
                                                occ.reminder.page_id,
                                            )
                                        }}
                                    </Link>
                                </div>
                            </button>
                        </div>
                    </div>
                </section>
            </template>

            <template v-else>
                <div
                    v-if="reminders.length === 0"
                    class="rounded-lg border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground"
                >
                    No reminders yet. Create your first one with
                    <strong>New reminder</strong>.
                </div>
                <div
                    v-else
                    class="flex flex-col divide-y divide-border rounded-lg border border-border bg-card"
                >
                    <button
                        v-for="item in reminders"
                        :key="item.id"
                        type="button"
                        class="flex flex-col gap-1 px-4 py-3 text-left transition-colors hover:bg-accent/40"
                        @click="openEditDialog(item)"
                    >
                        <div class="flex items-center justify-between gap-2">
                            <span class="text-sm font-medium">{{
                                item.title
                            }}</span>
                            <span
                                class="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground"
                            >
                                {{ describeRecurrence(item.recurrence) }}
                            </span>
                        </div>
                        <div
                            class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"
                        >
                            <span
                                >Starts {{ formatDate(item.start_date) }}</span
                            >
                            <span v-if="item.time">at {{ item.time }}</span>
                            <span v-if="item.lead_days > 0">
                                Remind {{ item.lead_days }}
                                {{ item.lead_days === 1 ? 'day' : 'days' }}
                                before
                            </span>
                            <span v-if="item.end_date">
                                Ends {{ formatDate(item.end_date) }}
                            </span>
                        </div>
                    </button>
                </div>
            </template>
        </div>
    </AppLayout>

    <ReminderDialog
        v-model:open="dialogOpen"
        :reminder="editingReminder"
        :pages="pages"
    />
</template>
