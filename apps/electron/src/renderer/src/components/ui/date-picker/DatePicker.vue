<script setup lang="ts">
import {
    addDays,
    isValidDateString,
    localTodayString,
    parseDateUTC,
} from '@yeidle/core/reminders/recurrence';
import {
    Calendar as CalendarIcon,
    ChevronLeft,
    ChevronRight,
    X,
} from 'lucide-vue-next';
import { computed, ref, watch } from 'vue';
import { Button } from '@/components/ui/button';
import {
    Popover,
    PopoverContent,
    PopoverTrigger,
} from '@/components/ui/popover';
import { cn } from '@/lib/utils';

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const MONTHS = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
];

const props = withDefaults(
    defineProps<{
        modelValue: string;
        placeholder?: string;
        clearable?: boolean;
        id?: string;
        class?: string;
    }>(),
    {
        placeholder: 'Pick a date',
        clearable: false,
    },
);

const emit = defineEmits<{
    'update:modelValue': [value: string];
}>();

const open = ref(false);
const today = computed(() => localTodayString());
const tomorrow = computed(() => addDays(today.value, 1));

const initial = isValidDateString(props.modelValue)
    ? parseDateUTC(props.modelValue)
    : parseDateUTC(today.value);

const viewYear = ref(initial.getUTCFullYear());
const viewMonth = ref(initial.getUTCMonth());

function syncViewTo(dateStr: string): void {
    const valid = isValidDateString(dateStr) ? dateStr : today.value;
    const d = parseDateUTC(valid);
    viewYear.value = d.getUTCFullYear();
    viewMonth.value = d.getUTCMonth();
}

watch(open, (isOpen) => {
    if (isOpen) {
        syncViewTo(props.modelValue);
    }
});

const monthLabel = computed(
    () => `${MONTHS[viewMonth.value]} ${viewYear.value}`,
);

const displayLabel = computed(() => {
    if (!isValidDateString(props.modelValue)) {
        return null;
    }

    return new Intl.DateTimeFormat(undefined, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC',
    }).format(parseDateUTC(props.modelValue));
});

type CalendarCell = {
    date: string;
    day: number;
    inMonth: boolean;
};

const calendarCells = computed<CalendarCell[]>(() => {
    const first = new Date(Date.UTC(viewYear.value, viewMonth.value, 1));
    const startOffset = first.getUTCDay();
    const cells: CalendarCell[] = [];

    for (let i = 0; i < 42; i++) {
        const d = new Date(
            Date.UTC(viewYear.value, viewMonth.value, 1 - startOffset + i),
        );
        const pad = (n: number) => String(n).padStart(2, '0');
        const dateStr = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
        cells.push({
            date: dateStr,
            day: d.getUTCDate(),
            inMonth: d.getUTCMonth() === viewMonth.value,
        });
    }

    return cells;
});

function shiftMonth(delta: number): void {
    const shifted = new Date(
        Date.UTC(viewYear.value, viewMonth.value + delta, 1),
    );
    viewYear.value = shifted.getUTCFullYear();
    viewMonth.value = shifted.getUTCMonth();
}

function selectDate(dateStr: string): void {
    emit('update:modelValue', dateStr);
    open.value = false;
}

function clearDate(): void {
    emit('update:modelValue', '');
    open.value = false;
}
</script>

<template>
    <Popover v-model:open="open">
        <PopoverTrigger as-child>
            <Button
                :id="id"
                type="button"
                variant="outline"
                :class="
                    cn(
                        'h-9 w-full justify-start text-left font-normal',
                        !displayLabel && 'text-muted-foreground',
                        props.class,
                    )
                "
            >
                <CalendarIcon class="mr-2 h-4 w-4 shrink-0 opacity-70" />
                <span class="min-w-0 flex-1 truncate">
                    {{ displayLabel ?? placeholder }}
                </span>
                <span
                    v-if="clearable && displayLabel"
                    role="button"
                    tabindex="0"
                    aria-label="Clear date"
                    class="ml-1 rounded-sm p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                    @click.stop="clearDate"
                    @keydown.enter.stop.prevent="clearDate"
                >
                    <X class="h-3.5 w-3.5" />
                </span>
            </Button>
        </PopoverTrigger>
        <PopoverContent align="start" class="w-auto p-3">
            <div class="flex flex-col gap-3">
                <div class="flex items-center justify-between gap-2">
                    <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        class="h-7 w-7"
                        aria-label="Previous month"
                        @click="shiftMonth(-1)"
                    >
                        <ChevronLeft class="h-4 w-4" />
                    </Button>
                    <span class="text-sm font-medium">{{ monthLabel }}</span>
                    <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        class="h-7 w-7"
                        aria-label="Next month"
                        @click="shiftMonth(1)"
                    >
                        <ChevronRight class="h-4 w-4" />
                    </Button>
                </div>

                <div
                    class="grid grid-cols-7 gap-1 text-center text-xs text-muted-foreground"
                >
                    <span v-for="day in WEEKDAYS" :key="day" class="py-1">{{
                        day
                    }}</span>
                </div>

                <div class="grid grid-cols-7 gap-1">
                    <button
                        v-for="cell in calendarCells"
                        :key="cell.date"
                        type="button"
                        class="flex h-8 w-8 items-center justify-center rounded-md text-xs transition-colors"
                        :class="[
                            cell.date === modelValue
                                ? 'bg-primary font-semibold text-primary-foreground'
                                : cell.date === today
                                  ? 'border border-primary/50 font-medium text-foreground hover:bg-accent'
                                  : cell.inMonth
                                    ? 'text-foreground hover:bg-accent'
                                    : 'text-muted-foreground/45 hover:bg-accent/60',
                        ]"
                        @click="selectDate(cell.date)"
                    >
                        {{ cell.day }}
                    </button>
                </div>

                <div
                    class="flex items-center justify-between gap-1.5 border-t border-border pt-2"
                >
                    <div class="flex items-center gap-1.5">
                        <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            class="h-7 px-2 text-xs"
                            @click="selectDate(today)"
                        >
                            Today
                        </Button>
                        <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            class="h-7 px-2 text-xs"
                            @click="selectDate(tomorrow)"
                        >
                            Tomorrow
                        </Button>
                    </div>
                    <Button
                        v-if="clearable && modelValue"
                        type="button"
                        variant="ghost"
                        size="sm"
                        class="h-7 px-2 text-xs text-muted-foreground"
                        @click="clearDate"
                    >
                        Clear
                    </Button>
                </div>
            </div>
        </PopoverContent>
    </Popover>
</template>
