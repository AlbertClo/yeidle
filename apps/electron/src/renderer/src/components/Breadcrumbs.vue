<script setup lang="ts">
import { Link } from '@inertiajs/vue3';
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
    Breadcrumb,
    BreadcrumbItem,
    BreadcrumbLink,
    BreadcrumbList,
    BreadcrumbPage,
    BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import type { BreadcrumbItem as BreadcrumbItemType } from '@/types';

type Props = {
    breadcrumbs: BreadcrumbItemType[];
};

const props = defineProps<Props>();

const clipRef = ref<HTMLElement | null>(null);
const isOverflowing = ref(false);
const expanded = ref(false);
let resizeObserver: ResizeObserver | null = null;

function measureOverflow(): void {
    const el = clipRef.value;

    if (!el) {
        isOverflowing.value = false;

        return;
    }

    isOverflowing.value = el.scrollWidth > el.clientWidth + 1;

    if (!isOverflowing.value) {
        expanded.value = false;
    }
}

function handleEnter(): void {
    measureOverflow();

    if (isOverflowing.value) {
        expanded.value = true;
    }
}

function handleLeave(): void {
    expanded.value = false;
}

function handleFocusOut(event: FocusEvent): void {
    const current = event.currentTarget as HTMLElement | null;
    const next = event.relatedTarget as Node | null;

    if (!current || !next || !current.contains(next)) {
        expanded.value = false;
    }
}

watch(
    () => props.breadcrumbs,
    () => {
        void nextTick(measureOverflow);
    },
    { deep: true },
);

onMounted(() => {
    measureOverflow();

    if (typeof ResizeObserver !== 'undefined' && clipRef.value) {
        resizeObserver = new ResizeObserver(measureOverflow);
        resizeObserver.observe(clipRef.value);
    }
});

onBeforeUnmount(() => {
    resizeObserver?.disconnect();
    resizeObserver = null;
});
</script>

<template>
    <div
        class="relative max-w-full min-w-0"
        @mouseenter="handleEnter"
        @mouseleave="handleLeave"
        @focusin="handleEnter"
        @focusout="handleFocusOut"
    >
        <div
            ref="clipRef"
            class="overflow-hidden"
            :class="{ 'breadcrumb-fade-edge': isOverflowing && !expanded }"
        >
            <Breadcrumb>
                <BreadcrumbList class="flex-nowrap whitespace-nowrap">
                    <template v-for="(item, index) in breadcrumbs" :key="index">
                        <BreadcrumbItem class="shrink-0">
                            <template v-if="index === breadcrumbs.length - 1">
                                <BreadcrumbPage class="whitespace-nowrap">{{
                                    item.title
                                }}</BreadcrumbPage>
                            </template>
                            <template v-else>
                                <BreadcrumbLink as-child>
                                    <Link
                                        :href="item.href"
                                        class="whitespace-nowrap"
                                        >{{ item.title }}</Link
                                    >
                                </BreadcrumbLink>
                            </template>
                        </BreadcrumbItem>
                        <BreadcrumbSeparator
                            v-if="index !== breadcrumbs.length - 1"
                            class="shrink-0"
                        />
                    </template>
                </BreadcrumbList>
            </Breadcrumb>
        </div>

        <div
            v-if="expanded && isOverflowing"
            class="absolute top-1/2 -left-2 z-60 max-w-[calc(100vw-6rem)] -translate-y-1/2 overflow-x-auto rounded-md border border-border bg-popover px-2 py-1 text-popover-foreground shadow-md"
        >
            <Breadcrumb>
                <BreadcrumbList class="flex-nowrap whitespace-nowrap">
                    <template v-for="(item, index) in breadcrumbs" :key="index">
                        <BreadcrumbItem class="shrink-0">
                            <template v-if="index === breadcrumbs.length - 1">
                                <BreadcrumbPage class="whitespace-nowrap">{{
                                    item.title
                                }}</BreadcrumbPage>
                            </template>
                            <template v-else>
                                <BreadcrumbLink as-child>
                                    <Link
                                        :href="item.href"
                                        class="whitespace-nowrap"
                                        @click="expanded = false"
                                        >{{ item.title }}</Link
                                    >
                                </BreadcrumbLink>
                            </template>
                        </BreadcrumbItem>
                        <BreadcrumbSeparator
                            v-if="index !== breadcrumbs.length - 1"
                            class="shrink-0"
                        />
                    </template>
                </BreadcrumbList>
            </Breadcrumb>
        </div>
    </div>
</template>

<style scoped>
.breadcrumb-fade-edge {
    mask-image: linear-gradient(
        to right,
        black calc(100% - 2.25rem),
        transparent 100%
    );
    -webkit-mask-image: linear-gradient(
        to right,
        black calc(100% - 2.25rem),
        transparent 100%
    );
}
</style>
