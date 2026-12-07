<script setup lang="ts">
import { router } from '@inertiajs/vue3';
import { useMediaQuery } from '@vueuse/core';
import {
    Bell,
    CalendarDays,
    FileText,
    Pin,
    Search,
    SquarePen,
    SquareTerminal,
    X,
} from 'lucide-vue-next';
import type { Component } from 'vue';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { toast } from 'vue-sonner';
import AppLogoIcon from '@/components/AppLogoIcon.vue';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { useSoftKeyboard } from '@/composables/useSoftKeyboard';
import { openDailyNote } from '@/dailyNotes';
import { loadPins, pinnedItems } from '@/stores/pins';
import { remainingTodayCount } from '@/stores/reminders';
import type { Page } from '@/types/node';
import { openCommandPalette } from '@/ui/commandPalette';
import { requestInitialPageFocus } from '@/ui/pageFocus';
import { openPageSearch } from '@/ui/pageSearch';

const isPhone = useMediaQuery('(max-width: 768px)');
const { keyboardOpen } = useSoftKeyboard();
const open = ref(false);
const pinsDialogOpen = ref(false);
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

function openPinnedItems(): void {
    pinsDialogOpen.value = true;
    void loadPins(true).catch(() => undefined);
}

function visitPinnedPage(pageId: string): void {
    pinsDialogOpen.value = false;
    router.visit(`/pages/${pageId}`);
}

function formatQuickNoteTitle(now: Date): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const time = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;

    return `Quick note ${date} ${time}`;
}

async function createQuickNote(): Promise<void> {
    const title = formatQuickNoteTitle(new Date());

    try {
        const response = await fetch('/api/pages', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json',
            },
            body: JSON.stringify({ title }),
        });

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }

        const page = (await response.json()) as Page;
        requestInitialPageFocus(page.id);
        router.visit(`/pages/${page.id}`);
    } catch {
        toast.error('Could not create a quick note.');
    }
}

// Inner ring (R = 88px, bottom to top) + outer orbit (R = 156px) fanning up-left from the FAB.
const actions: RadialAction[] = [
    {
        id: 'pinned-items',
        label: 'Pinned items',
        icon: Pin,
        tx: -88,
        ty: 0,
        delayMs: 0,
        run: openPinnedItems,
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
    {
        id: 'command-palette',
        label: 'Command palette',
        icon: SquareTerminal,
        tx: -129,
        ty: -53,
        delayMs: 60,
        run: openCommandPalette,
    },
    {
        id: 'quick-note',
        label: 'Quick note',
        icon: SquarePen,
        tx: -53,
        ty: -129,
        delayMs: 75,
        run: createQuickNote,
    },
    {
        id: 'reminders',
        label: 'Reminders',
        icon: Bell,
        tx: 0,
        ty: -176,
        delayMs: 90,
        run: () => router.visit('/reminders'),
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

function blurEditorIfFocused(): void {
    const active = document.activeElement;

    if (
        active instanceof HTMLElement &&
        (active.closest('.ProseMirror') !== null ||
            active.matches('input, textarea, [contenteditable="true"]'))
    ) {
        active.blur();
    }
}

function handleFabPointerDown(event: PointerEvent): void {
    if (event.button !== 0 && event.pointerType === 'mouse') {
        return;
    }

    event.preventDefault();
    event.stopPropagation();
    blurEditorIfFocused();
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
            @pointerdown.stop.prevent
            @touchstart.stop
            @touchend.stop.prevent="open = false"
            @click.stop.prevent="open = false"
        />

        <div
            class="fixed right-5 bottom-[calc(1.25rem+var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px)))] z-30 flex items-center justify-center"
        >
            <div
                v-if="hoveredAction"
                aria-live="polite"
                class="pointer-events-none absolute right-0 bottom-56 rounded-full border border-border bg-popover px-3 py-1 text-xs font-medium whitespace-nowrap text-popover-foreground shadow-md"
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
                @pointerdown.stop.prevent
                @click.stop.prevent="trigger(action)"
            >
                <component :is="action.icon" class="size-5" />
                <span
                    v-if="action.id === 'reminders' && remainingTodayCount > 0"
                    class="absolute -top-1 -right-1 flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground tabular-nums shadow-xs"
                >
                    {{ remainingTodayCount }}
                </span>
            </button>

            <button
                ref="fabRef"
                type="button"
                :aria-expanded="open"
                aria-label="Quick actions"
                class="relative flex size-13 touch-none items-center justify-center rounded-full border border-border bg-primary text-primary-foreground shadow-lg transition-transform duration-150 select-none active:scale-95"
                @pointerdown="handleFabPointerDown"
                @pointermove="handleFabPointerMove"
                @pointerup.stop.prevent="finishPointer($event, false)"
                @pointercancel.stop.prevent="finishPointer($event, true)"
                @click.stop.prevent
                @keydown="handleFabKeydown"
            >
                <X v-if="open" class="size-5" />
                <AppLogoIcon v-else class="size-6" />
            </button>
        </div>
    </div>

    <Dialog v-model:open="pinsDialogOpen">
        <DialogContent
            class="justify-end gap-4 sm:max-w-md sm:justify-start"
            :show-close-button="false"
            @open-auto-focus="$event.preventDefault()"
        >
            <div class="flex min-h-0 flex-col gap-3">
                <DialogHeader class="text-left">
                    <DialogTitle class="flex items-center gap-2 text-lg">
                        <Pin class="size-4 text-muted-foreground" />
                        Pinned
                    </DialogTitle>
                    <DialogDescription class="sr-only">
                        Jump to one of your pinned pages.
                    </DialogDescription>
                </DialogHeader>

                <div
                    v-if="pinnedItems.length > 0"
                    class="flex max-h-[62svh] flex-col gap-2 overflow-y-auto py-1"
                >
                    <button
                        v-for="item in pinnedItems"
                        :key="item.id"
                        type="button"
                        class="flex min-h-13 w-full items-center gap-3 rounded-xl border border-border/70 bg-muted/40 px-4 py-3 text-left text-base font-medium transition-transform hover:bg-accent active:scale-[0.98] active:bg-accent"
                        @click="visitPinnedPage(item.id)"
                    >
                        <FileText
                            class="size-5 shrink-0 text-muted-foreground"
                        />
                        <span class="min-w-0 flex-1 truncate">{{
                            item.title || '[untitled]'
                        }}</span>
                    </button>
                </div>
                <p
                    v-else
                    class="rounded-xl border border-dashed border-border py-8 text-center text-sm text-muted-foreground"
                >
                    No pinned pages yet. Pin a page from its ⋮ menu.
                </p>

                <div class="flex justify-end pt-1">
                    <button
                        type="button"
                        aria-label="Close pinned items"
                        class="flex size-13 items-center justify-center rounded-full border border-border bg-secondary text-secondary-foreground shadow-sm transition-transform active:scale-95"
                        @click="pinsDialogOpen = false"
                    >
                        <X class="size-5" />
                    </button>
                </div>
            </div>
        </DialogContent>
    </Dialog>
</template>
