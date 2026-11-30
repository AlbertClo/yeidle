<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core';
import { CalendarDays, Search, SquareTerminal, X } from 'lucide-vue-next';
import type { Component } from 'vue';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { toast } from 'vue-sonner';
import AppLogoIcon from '@/components/AppLogoIcon.vue';
import { useSoftKeyboard } from '@/composables/useSoftKeyboard';
import { openDailyNote } from '@/dailyNotes';
import { openCommandPalette } from '@/ui/commandPalette';
import { openPageSearch } from '@/ui/pageSearch';

const isPhone = useMediaQuery('(max-width: 768px)');
const { keyboardOpen } = useSoftKeyboard();
const open = ref(false);
const hoveredActionId = ref<string | null>(null);
const fabRef = ref<HTMLButtonElement | null>(null);

let activePointerId: number | null = null;
let fabCenter: { x: number; y: number } | null = null;
let openedByPress = false;
let dragged = false;

type RadialAction = {
    id: string;
    label: string;
    icon: Component;
    tx: number;
    ty: number;
    delayMs: number;
    run: () => void | Promise<void>;
};

async function goToDailyNotes(): Promise<void> {
    try {
        await openDailyNote();
    } catch {
        toast.error('Could not open today’s daily note.');
    }
}

// Ordered from bottom to top along a quarter-circle arc up-left from the FAB.
const actions: RadialAction[] = [
    {
        id: 'command-palette',
        label: 'Command palette',
        icon: SquareTerminal,
        tx: -88,
        ty: 0,
        delayMs: 0,
        run: openCommandPalette,
    },
    {
        id: 'daily-notes',
        label: 'Daily notes',
        icon: CalendarDays,
        tx: -62,
        ty: -62,
        delayMs: 20,
        run: goToDailyNotes,
    },
    {
        id: 'search',
        label: 'Search pages',
        icon: Search,
        tx: 0,
        ty: -88,
        delayMs: 40,
        run: openPageSearch,
    },
];

const hoveredAction = computed(
    () => actions.find((action) => action.id === hoveredActionId.value) ?? null,
);

function findHoveredAction(clientX: number, clientY: number): string | null {
    if (!fabCenter) {
        return null;
    }

    const dxFromFab = clientX - fabCenter.x;
    const dyFromFab = clientY - fabCenter.y;
    const distFromFab = Math.hypot(dxFromFab, dyFromFab);

    // Stay neutral while thumb is still over the FAB itself
    if (distFromFab < 38) {
        return null;
    }

    let closestId: string | null = null;
    let closestDist = 56;

    for (const action of actions) {
        const ax = fabCenter.x + action.tx;
        const ay = fabCenter.y + action.ty;
        const dist = Math.hypot(clientX - ax, clientY - ay);

        if (dist < closestDist) {
            closestDist = dist;
            closestId = action.id;
        }
    }

    return closestId;
}

function handleFabPointerDown(event: PointerEvent): void {
    if (event.button !== 0 && event.pointerType === 'mouse') {
        return;
    }

    event.preventDefault();
    const el = fabRef.value;

    if (!el) {
        return;
    }

    const rect = el.getBoundingClientRect();
    fabCenter = {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
    };
    activePointerId = event.pointerId;
    dragged = false;
    hoveredActionId.value = null;

    if (!open.value) {
        open.value = true;
        openedByPress = true;
    } else {
        openedByPress = false;
    }

    el.setPointerCapture(event.pointerId);
}

function handleFabPointerMove(event: PointerEvent): void {
    if (activePointerId !== event.pointerId || !fabCenter) {
        return;
    }

    const dist = Math.hypot(
        event.clientX - fabCenter.x,
        event.clientY - fabCenter.y,
    );

    if (dist > 14) {
        dragged = true;
    }

    hoveredActionId.value = findHoveredAction(event.clientX, event.clientY);
}

function finishPointer(event: PointerEvent, cancelled: boolean): void {
    if (activePointerId !== event.pointerId) {
        return;
    }

    const el = fabRef.value;

    if (el?.hasPointerCapture(event.pointerId)) {
        el.releasePointerCapture(event.pointerId);
    }

    const selected = cancelled ? null : hoveredAction.value;
    const wasDragged = dragged;
    const wasOpenedByPress = openedByPress;

    activePointerId = null;
    fabCenter = null;
    hoveredActionId.value = null;
    dragged = false;
    openedByPress = false;

    if (selected) {
        trigger(selected);
    } else if (cancelled || wasDragged || !wasOpenedByPress) {
        open.value = false;
    }
}

function handleFabKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        open.value = !open.value;
    }
}

watch(keyboardOpen, (isOpen) => {
    if (isOpen) {
        open.value = false;
        hoveredActionId.value = null;
    }
});

function handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && open.value) {
        open.value = false;
        hoveredActionId.value = null;
    }
}

function trigger(action: RadialAction): void {
    open.value = false;
    hoveredActionId.value = null;
    void action.run();
}

onMounted(() => {
    document.addEventListener('keydown', handleKeydown);
});

onBeforeUnmount(() => {
    document.removeEventListener('keydown', handleKeydown);
});
</script>

<template>
    <div
        v-if="isPhone && !keyboardOpen"
        data-slot="mobile-radial-menu"
        :data-state="open ? 'open' : 'closed'"
    >
        <div
            v-if="open"
            aria-hidden="true"
            class="fixed inset-0 z-30 bg-black/15 transition-opacity"
            @pointerdown.prevent="open = false"
        />

        <div
            class="fixed right-5 bottom-[calc(1.25rem+var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px)))] z-30 flex items-center justify-center"
        >
            <div
                v-if="hoveredAction"
                aria-live="polite"
                class="pointer-events-none absolute right-0 bottom-36 rounded-full border border-border bg-popover px-3 py-1 text-xs font-medium whitespace-nowrap text-popover-foreground shadow-md"
            >
                {{ hoveredAction.label }}
            </div>

            <button
                v-for="action in actions"
                :key="action.id"
                type="button"
                :aria-label="action.label"
                :title="action.label"
                :tabindex="open ? 0 : -1"
                :aria-hidden="!open"
                class="absolute flex size-12 items-center justify-center rounded-full border shadow-lg transition-all duration-150 ease-out active:scale-95"
                :class="[
                    open
                        ? 'pointer-events-auto opacity-100'
                        : 'pointer-events-none opacity-0',
                    hoveredActionId === action.id
                        ? 'border-primary bg-primary text-primary-foreground ring-2 ring-ring'
                        : 'border-border bg-popover text-popover-foreground',
                ]"
                :style="{
                    transform: open
                        ? `translate(${action.tx}px, ${action.ty}px) scale(${hoveredActionId === action.id ? 1.18 : 1})`
                        : 'translate(0px, 0px) scale(0.5)',
                    transitionDelay:
                        open && !hoveredActionId
                            ? `${action.delayMs}ms`
                            : '0ms',
                }"
                @click="trigger(action)"
            >
                <component :is="action.icon" class="size-5" />
            </button>

            <button
                ref="fabRef"
                type="button"
                :aria-expanded="open"
                aria-label="Quick actions"
                class="relative flex size-13 touch-none items-center justify-center rounded-full border border-border bg-primary text-primary-foreground shadow-lg transition-transform duration-150 select-none active:scale-95"
                @pointerdown="handleFabPointerDown"
                @pointermove="handleFabPointerMove"
                @pointerup="finishPointer($event, false)"
                @pointercancel="finishPointer($event, true)"
                @keydown="handleFabKeydown"
            >
                <X v-if="open" class="size-5" />
                <AppLogoIcon v-else class="size-6" />
            </button>
        </div>
    </div>
</template>
