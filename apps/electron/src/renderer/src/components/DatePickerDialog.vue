<script setup lang="ts">
import { ChevronLeft, ChevronRight } from 'lucide-vue-next';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { adjacentDate, localDateString } from '@/dailyNotes';
import {
    OPEN_DATE_PICKER_EVENT,
    type DatePickerRequest,
} from '@/ui/datePicker';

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

const isOpen = ref(false);
const selectedDate = ref(localDateString());
const viewYear = ref(new Date().getFullYear());
const viewMonth = ref(new Date().getMonth());
let pendingResolve: ((date: string | null) => void) | null = null;

const today = computed(() => localDateString());
const yesterday = computed(() => adjacentDate(today.value, -1));
const tomorrow = computed(() => adjacentDate(today.value, 1));

const monthLabel = computed(
    () => `${MONTHS[viewMonth.value]} ${viewYear.value}`,
);

type CalendarCell = {
    date: string;
    day: number;
    inMonth: boolean;
};

const calendarCells = computed<CalendarCell[]>(() => {
    const firstOfMonth = new Date(viewYear.value, viewMonth.value, 1);
    const startOffset = firstOfMonth.getDay();
    const cells: CalendarCell[] = [];

    for (let i = 0; i < 42; i++) {
        const cellDate = new Date(
            viewYear.value,
            viewMonth.value,
            1 - startOffset + i,
        );
        cells.push({
            date: localDateString(cellDate),
            day: cellDate.getDate(),
            inMonth: cellDate.getMonth() === viewMonth.value,
        });
    }

    return cells;
});

function syncMonthToDate(date: string): void {
    const [year, month] = date.split('-').map(Number);
    viewYear.value = year;
    viewMonth.value = month - 1;
}

function shiftMonth(delta: number): void {
    const shifted = new Date(viewYear.value, viewMonth.value + delta, 1);
    viewYear.value = shifted.getFullYear();
    viewMonth.value = shifted.getMonth();
}

function moveSelected(deltaDays: number): void {
    const next = adjacentDate(selectedDate.value, deltaDays);
    selectedDate.value = next;
    syncMonthToDate(next);
}

function confirmDate(date: string): void {
    const resolve = pendingResolve;
    pendingResolve = null;
    isOpen.value = false;
    resolve?.(date);
}

function handleKeydown(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
    }

    if (event.key === 'ArrowLeft') {
        event.preventDefault();
        moveSelected(-1);
    } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        moveSelected(1);
    } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        moveSelected(-7);
    } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        moveSelected(7);
    } else if (event.key === 'PageUp') {
        event.preventDefault();
        shiftMonth(-1);
    } else if (event.key === 'PageDown') {
        event.preventDefault();
        shiftMonth(1);
    } else if (event.key === 'Enter') {
        event.preventDefault();
        confirmDate(selectedDate.value);
    }
}

function handleOpenRequest(event: Event): void {
    const request = (event as CustomEvent<DatePickerRequest>).detail;

    if (pendingResolve) {
        pendingResolve(null);
    }

    const initial = request.initialDate ?? localDateString();
    selectedDate.value = initial;
    syncMonthToDate(initial);
    pendingResolve = request.resolve;
    isOpen.value = true;
}

watch(isOpen, (open) => {
    if (!open && pendingResolve) {
        const resolve = pendingResolve;
        pendingResolve = null;
        resolve(null);
    }
});

onMounted(() => {
    window.addEventListener(OPEN_DATE_PICKER_EVENT, handleOpenRequest);
});

onBeforeUnmount(() => {
    window.removeEventListener(OPEN_DATE_PICKER_EVENT, handleOpenRequest);

    if (pendingResolve) {
        pendingResolve(null);
        pendingResolve = null;
    }
});
</script>

<template>
    <Dialog v-model:open="isOpen">
        <DialogContent
            class="justify-center sm:max-w-xs sm:justify-start"
            @keydown="handleKeydown"
        >
            <DialogHeader>
                <DialogTitle>Pick a date</DialogTitle>
                <DialogDescription class="sr-only">
                    Insert a link to a daily note.
                </DialogDescription>
            </DialogHeader>

            <div class="flex flex-wrap gap-1.5">
                <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    class="flex-1"
                    @click="confirmDate(yesterday)"
                >
                    Yesterday
                </Button>
                <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    class="flex-1"
                    @click="confirmDate(today)"
                >
                    Today
                </Button>
                <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    class="flex-1"
                    @click="confirmDate(tomorrow)"
                >
                    Tomorrow
                </Button>
            </div>

            <div class="flex items-center justify-between">
                <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Previous month"
                    @click="shiftMonth(-1)"
                >
                    <ChevronLeft class="size-4" />
                </Button>
                <span class="text-sm font-medium">{{ monthLabel }}</span>
                <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Next month"
                    @click="shiftMonth(1)"
                >
                    <ChevronRight class="size-4" />
                </Button>
            </div>

            <div class="grid grid-cols-7 gap-1 text-center">
                <span
                    v-for="weekday in WEEKDAYS"
                    :key="weekday"
                    class="py-1 text-xs font-medium text-muted-foreground"
                >
                    {{ weekday }}
                </span>
                <button
                    v-for="cell in calendarCells"
                    :key="cell.date"
                    type="button"
                    class="flex h-10 items-center justify-center rounded-md text-sm transition-colors hover:bg-accent active:bg-accent sm:h-8"
                    :class="[
                        !cell.inMonth ? 'text-muted-foreground/45' : undefined,
                        cell.date === selectedDate
                            ? 'bg-primary font-medium text-primary-foreground hover:bg-primary/90'
                            : cell.date === today
                              ? 'border border-ring font-medium'
                              : undefined,
                    ]"
                    @click="confirmDate(cell.date)"
                >
                    {{ cell.day }}
                </button>
            </div>
        </DialogContent>
    </Dialog>
</template>
