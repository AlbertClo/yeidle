<script setup lang="ts">
import type { DialogContentEmits, DialogContentProps } from 'reka-ui';
import type { HTMLAttributes } from 'vue';
import { computed, onBeforeUnmount, ref } from 'vue';
import { X } from 'lucide-vue-next';
import { reactiveOmit } from '@vueuse/core';
import {
    DialogClose,
    DialogContent,
    DialogPortal,
    useForwardPropsEmits,
} from 'reka-ui';
import { cn } from '@/lib/utils';
import DialogOverlay from './DialogOverlay.vue';

defineOptions({
    inheritAttrs: false,
});

const props = withDefaults(
    defineProps<
        DialogContentProps & {
            class?: HTMLAttributes['class'];
            showCloseButton?: boolean;
        }
    >(),
    {
        showCloseButton: true,
    },
);
const emits = defineEmits<DialogContentEmits>();

const delegatedProps = reactiveOmit(props, 'class');

const forwarded = useForwardPropsEmits(delegatedProps, emits);

// Swipe-left-to-close on mobile full-screen modals (< sm / 640px)
const SWIPE_LOCK_PX = 14;
const SWIPE_VELOCITY_THRESHOLD = 0.35;

const dragOffset = ref<number | null>(null);
const isDragging = ref(false);
let settleTimer: ReturnType<typeof setTimeout> | null = null;

type SwipeSession = {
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

function shouldIgnoreSwipeTarget(target: EventTarget | null): boolean {
    let el = target instanceof HTMLElement ? target : null;

    while (el && el !== document.body) {
        if (el.matches('input, textarea, select, [role="slider"]')) {
            return true;
        }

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
    if (
        typeof window === 'undefined' ||
        window.innerWidth >= 640 ||
        e.touches.length !== 1
    ) {
        return;
    }

    if (
        shouldIgnoreSwipeTarget(e.target) ||
        (window.getSelection()?.toString().length ?? 0) > 0
    ) {
        return;
    }

    const touch = e.touches[0];
    swipe = {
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

        if (dx > -SWIPE_LOCK_PX || Math.abs(dx) < Math.abs(dy) * 1.5) {
            return;
        }

        swipe.locked = true;
        clearSettleTimer();
        isDragging.value = true;
    }

    const now = performance.now();
    const dt = now - swipe.lastTime;
    if (dt > 0) {
        swipe.velocityX = (touch.clientX - swipe.lastX) / dt;
    }
    swipe.lastX = touch.clientX;
    swipe.lastTime = now;

    const width = window.innerWidth || 360;
    dragOffset.value = Math.max(-width, Math.min(0, dx));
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
    const width = window.innerWidth || 360;
    const offset = dragOffset.value ?? 0;
    const shouldClose =
        finished.velocityX < -SWIPE_VELOCITY_THRESHOLD || offset < -width * 0.3;

    if (shouldClose) {
        dragOffset.value = -width;
        settleTimer = setTimeout(() => {
            document.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: 'Escape',
                    code: 'Escape',
                    bubbles: true,
                    cancelable: true,
                }),
            );
            dragOffset.value = null;
            settleTimer = null;
        }, 180);
    } else {
        dragOffset.value = 0;
        settleTimer = setTimeout(() => {
            dragOffset.value = null;
            settleTimer = null;
        }, 200);
    }
}

function handleTouchCancel() {
    if (!swipe?.locked) {
        swipe = null;
        return;
    }

    swipe = null;
    isDragging.value = false;
    dragOffset.value = null;
}

const mobileSwipeStyle = computed(() => {
    if (dragOffset.value === null) {
        return undefined;
    }

    return {
        transform: `translateX(${dragOffset.value}px)`,
        transition: isDragging.value
            ? 'none'
            : 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)',
    };
});

function handleCloseAutoFocus(event: Event) {
    if (
        typeof window !== 'undefined' &&
        (window.innerWidth < 640 ||
            window.matchMedia('(pointer: coarse)').matches)
    ) {
        event.preventDefault();
    }
}

onBeforeUnmount(() => {
    clearSettleTimer();
});
</script>

<template>
    <DialogPortal>
        <DialogOverlay />
        <DialogContent
            data-slot="dialog-content"
            v-bind="{ ...$attrs, ...forwarded }"
            :style="mobileSwipeStyle"
            :class="
                cn(
                    'fixed inset-0 z-50 flex flex-col gap-4 overflow-y-auto bg-background px-6 pt-[calc(1.5rem+var(--safe-area-inset-top,env(safe-area-inset-top,0px)))] pb-[calc(2.5rem+var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px)))] sm:inset-auto sm:top-[50%] sm:left-[50%] sm:grid sm:h-auto sm:max-h-[85svh] sm:w-full sm:max-w-lg sm:translate-x-[-50%] sm:translate-y-[-50%] sm:rounded-lg sm:border sm:p-6 sm:shadow-lg',
                    props.class,
                )
            "
            @touchstart.passive="handleTouchStart"
            @touchmove.passive="handleTouchMove"
            @touchend.passive="handleTouchEnd"
            @touchcancel.passive="handleTouchCancel"
            @close-auto-focus="handleCloseAutoFocus"
        >
            <slot />

            <DialogClose
                v-if="showCloseButton"
                data-slot="dialog-close"
                class="absolute top-[calc(0.75rem+var(--safe-area-inset-top,env(safe-area-inset-top,0px)))] right-3 z-10 rounded-xs p-1.5 opacity-70 ring-offset-background hover:opacity-100 focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:outline-hidden disabled:pointer-events-none data-[state=open]:bg-accent data-[state=open]:text-muted-foreground sm:top-2 sm:right-2 sm:p-0 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"
            >
                <X />
                <span class="sr-only">Close</span>
            </DialogClose>

            <div
                aria-hidden="true"
                class="pointer-events-none fixed inset-x-0 bottom-0 z-10 sm:hidden"
                :style="{
                    height: 'calc(var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)) + 2rem)',
                    background:
                        'linear-gradient(to bottom, transparent 0%, var(--background) 2rem, var(--background) 100%)',
                }"
            />
        </DialogContent>
    </DialogPortal>
</template>
