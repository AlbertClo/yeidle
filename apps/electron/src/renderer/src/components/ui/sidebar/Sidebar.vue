<script setup lang="ts">
import { ChevronLeft } from 'lucide-vue-next';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { SidebarProps } from '.';
import { cn } from '@/lib/utils';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import SheetDescription from '@/components/ui/sheet/SheetDescription.vue';
import SheetHeader from '@/components/ui/sheet/SheetHeader.vue';
import SheetTitle from '@/components/ui/sheet/SheetTitle.vue';
import { SIDEBAR_WIDTH_MOBILE, useSidebar } from './utils';

defineOptions({
    inheritAttrs: false,
});

const props = withDefaults(defineProps<SidebarProps>(), {
    side: 'left',
    variant: 'sidebar',
    collapsible: 'offcanvas',
});

const { isMobile, state, openMobile, setOpenMobile } = useSidebar();

// Swipe-to-open and swipe-to-close gesture for the full-width mobile drawer
const SWIPE_LOCK_PX = 14;
const SWIPE_VELOCITY_THRESHOLD = 0.35;
const OPEN_OVERLAY_SELECTOR = [
    '[data-slot="dialog-content"][data-state="open"]',
    '[data-slot="popover-content"][data-state="open"]',
    '[data-slot="dropdown-menu-content"][data-state="open"]',
    '[data-slot="alert-dialog-content"][data-state="open"]',
].join(', ');

function drawerWidth(): number {
    return typeof window !== 'undefined' ? window.innerWidth : 360;
}

const dragOffset = ref<number | null>(null);
const isDragging = ref(false);
const suppressSheetAnimation = ref(false);
let settleTimer: ReturnType<typeof setTimeout> | null = null;

type SwipeSession = {
    mode: 'open' | 'close';
    startX: number;
    startY: number;
    lastX: number;
    lastTime: number;
    velocityX: number;
    locked: boolean;
};

let swipe: SwipeSession | null = null;

function clearSettleTimer() {
    if (settleTimer !== null) {
        clearTimeout(settleTimer);
        settleTimer = null;
    }
}

function insideHorizontalScroller(target: EventTarget | null): boolean {
    let el = target instanceof HTMLElement ? target : null;
    while (el && el !== document.body) {
        const style = window.getComputedStyle(el);
        if (
            (style.overflowX === 'auto' || style.overflowX === 'scroll') &&
            el.scrollWidth > el.clientWidth + 2
        ) {
            return true;
        }
        el = el.parentElement;
    }
    return false;
}

function handleTouchStart(e: TouchEvent) {
    if (!isMobile.value || props.side !== 'left' || e.touches.length !== 1) {
        return;
    }

    if (document.querySelector(OPEN_OVERLAY_SELECTOR) !== null) {
        return;
    }

    const mode = openMobile.value ? 'close' : 'open';

    if (
        mode === 'open' &&
        (insideHorizontalScroller(e.target) ||
            (window.getSelection()?.toString().length ?? 0) > 0)
    ) {
        return;
    }

    const touch = e.touches[0];
    swipe = {
        mode,
        startX: touch.clientX,
        startY: touch.clientY,
        lastX: touch.clientX,
        lastTime: performance.now(),
        velocityX: 0,
        locked: false,
    };
}

function handleTouchMove(e: TouchEvent) {
    if (!swipe || e.touches.length !== 1) {
        return;
    }

    const touch = e.touches[0];
    const dx = touch.clientX - swipe.startX;
    const dy = touch.clientY - swipe.startY;

    if (!swipe.locked) {
        if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) {
            swipe = null;
            return;
        }

        const validDirection =
            swipe.mode === 'open' ? dx > SWIPE_LOCK_PX : dx < -SWIPE_LOCK_PX;
        if (!validDirection || Math.abs(dx) < Math.abs(dy) * 1.5) {
            return;
        }

        swipe.locked = true;
        clearSettleTimer();
        isDragging.value = true;
        suppressSheetAnimation.value = true;

        const width = drawerWidth();

        if (swipe.mode === 'open') {
            dragOffset.value = Math.min(0, -width + dx);
            setOpenMobile(true);
        }
    }

    const now = performance.now();
    const dt = now - swipe.lastTime;
    if (dt > 0) {
        swipe.velocityX = (touch.clientX - swipe.lastX) / dt;
    }
    swipe.lastX = touch.clientX;
    swipe.lastTime = now;

    const width = drawerWidth();

    if (swipe.mode === 'open') {
        dragOffset.value = Math.max(-width, Math.min(0, -width + dx));
    } else {
        dragOffset.value = Math.max(-width, Math.min(0, dx));
    }
}

function handleTouchEnd() {
    if (!swipe) {
        return;
    }

    const finished = swipe;
    swipe = null;

    if (!finished.locked) {
        return;
    }

    isDragging.value = false;
    const width = drawerWidth();
    const offset = dragOffset.value ?? 0;
    const progress = (width + offset) / width;
    const shouldOpen =
        finished.mode === 'open'
            ? finished.velocityX > SWIPE_VELOCITY_THRESHOLD || progress > 0.35
            : finished.velocityX > -SWIPE_VELOCITY_THRESHOLD && progress > 0.65;

    if (shouldOpen) {
        dragOffset.value = 0;
        settleTimer = setTimeout(() => {
            dragOffset.value = null;
            settleTimer = null;
        }, 220);
    } else {
        dragOffset.value = -width;
        settleTimer = setTimeout(() => {
            setOpenMobile(false);
            dragOffset.value = null;
            settleTimer = null;
        }, 200);
    }
}

function closeFromButton() {
    suppressSheetAnimation.value = false;
    setOpenMobile(false);
}

function blurEditableElement() {
    const active = document.activeElement;
    if (
        active instanceof HTMLElement &&
        (active.closest('.ProseMirror') !== null ||
            active.matches('input, textarea, [contenteditable="true"]'))
    ) {
        active.blur();
    }
}

watch(openMobile, (open) => {
    blurEditableElement();
    if (open && !isDragging.value) {
        suppressSheetAnimation.value = false;
    }
});

function handleTouchCancel() {
    if (!swipe?.locked) {
        swipe = null;
        return;
    }

    swipe = null;
    isDragging.value = false;
    dragOffset.value = null;
    suppressSheetAnimation.value = false;
}

const mobileSheetStyle = computed(() => {
    const style: Record<string, string> = {
        '--sidebar-width': SIDEBAR_WIDTH_MOBILE,
    };
    if (suppressSheetAnimation.value) {
        style.animation = 'none';
    }
    if (dragOffset.value !== null) {
        style.transform = `translateX(${dragOffset.value}px)`;
        style.transition = isDragging.value
            ? 'none'
            : 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)';
    }
    return style;
});

onMounted(() => {
    document.addEventListener('touchstart', handleTouchStart, {
        passive: true,
    });
    document.addEventListener('touchmove', handleTouchMove, { passive: true });
    document.addEventListener('touchend', handleTouchEnd, { passive: true });
    document.addEventListener('touchcancel', handleTouchCancel, {
        passive: true,
    });
});

onBeforeUnmount(() => {
    clearSettleTimer();
    document.removeEventListener('touchstart', handleTouchStart);
    document.removeEventListener('touchmove', handleTouchMove);
    document.removeEventListener('touchend', handleTouchEnd);
    document.removeEventListener('touchcancel', handleTouchCancel);
});
</script>

<template>
    <div
        v-if="collapsible === 'none'"
        data-slot="sidebar"
        :class="
            cn(
                'flex h-full w-(--sidebar-width) flex-col bg-sidebar text-sidebar-foreground',
                props.class,
            )
        "
        v-bind="$attrs"
    >
        <slot />
    </div>

    <Sheet
        v-else-if="isMobile"
        :open="openMobile"
        v-bind="$attrs"
        @update:open="setOpenMobile"
    >
        <SheetContent
            data-sidebar="sidebar"
            data-slot="sidebar"
            data-mobile="true"
            :side="side"
            class="w-full max-w-none border-r-0 bg-sidebar p-0 text-sidebar-foreground sm:max-w-none [&>button]:hidden"
            :style="mobileSheetStyle"
            @open-auto-focus="$event.preventDefault()"
            @close-auto-focus="$event.preventDefault()"
        >
            <SheetHeader class="sr-only">
                <SheetTitle>Sidebar</SheetTitle>
                <SheetDescription
                    >Displays the mobile sidebar.</SheetDescription
                >
            </SheetHeader>
            <div
                class="relative flex h-full w-full flex-col pt-[var(--safe-area-inset-top,env(safe-area-inset-top,0px))] pb-[var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px))]"
            >
                <slot />
                <button
                    type="button"
                    aria-label="Close sidebar"
                    class="absolute top-1/2 right-0 z-10 flex h-14 w-6 -translate-y-1/2 items-center justify-center rounded-l-xl border border-r-0 border-sidebar-border bg-background/80 text-muted-foreground shadow-xs focus-visible:outline-none active:bg-accent active:text-foreground"
                    @click="closeFromButton"
                >
                    <ChevronLeft class="size-4" />
                </button>
            </div>
        </SheetContent>
    </Sheet>

    <div
        v-else
        class="group peer hidden text-sidebar-foreground md:block"
        data-slot="sidebar"
        :data-state="state"
        :data-collapsible="state === 'collapsed' ? collapsible : ''"
        :data-variant="variant"
        :data-side="side"
    >
        <!-- This is what handles the sidebar gap on desktop  -->
        <div
            :class="
                cn(
                    'relative w-(--sidebar-width) bg-transparent',
                    'group-data-[collapsible=offcanvas]:w-0',
                    'group-data-[side=right]:rotate-180',
                    variant === 'floating'
                        ? 'group-data-[collapsible=icon]:w-[calc(var(--sidebar-width-icon)+(--spacing(4)))]'
                        : 'group-data-[collapsible=icon]:w-(--sidebar-width-icon)',
                )
            "
        />
        <div
            :class="
                cn(
                    'fixed inset-y-0 z-10 hidden h-svh w-(--sidebar-width) md:flex',
                    side === 'left'
                        ? 'left-0 group-data-[collapsible=offcanvas]:left-[calc(var(--sidebar-width)*-1)]'
                        : 'right-0 group-data-[collapsible=offcanvas]:right-[calc(var(--sidebar-width)*-1)]',
                    // Adjust the padding for floating and inset variants.
                    variant === 'floating'
                        ? 'p-2 group-data-[collapsible=icon]:w-[calc(var(--sidebar-width-icon)+(--spacing(4))+2px)]'
                        : variant === 'inset'
                          ? 'p-2 group-data-[collapsible=icon]:w-(--sidebar-width-icon) group-data-[collapsible=icon]:p-0'
                          : 'group-data-[collapsible=icon]:w-(--sidebar-width-icon) group-data-[side=left]:border-r group-data-[side=right]:border-l',
                    props.class,
                )
            "
            v-bind="$attrs"
        >
            <div
                data-sidebar="sidebar"
                class="flex h-full w-full flex-col bg-sidebar group-data-[variant=floating]:rounded-lg group-data-[variant=floating]:border group-data-[variant=floating]:border-sidebar-border group-data-[variant=floating]:shadow-sm"
            >
                <slot />
            </div>
        </div>
    </div>
</template>
