<script setup lang="ts">
import { computed } from 'vue';
import Breadcrumbs from '@/components/Breadcrumbs.vue';
import NavigationControls from '@/components/NavigationControls.vue';
import PageSearch from '@/components/PageSearch.vue';
import {
    SidebarMenu,
    SidebarTrigger,
    useSidebar,
} from '@/components/ui/sidebar';
import WindowControls from '@/components/WindowControls.vue';
import WorkspaceSwitcher from '@/components/WorkspaceSwitcher.vue';
import type { BreadcrumbItem } from '@/types';

withDefaults(
    defineProps<{
        breadcrumbs?: BreadcrumbItem[];
        currentPageId?: string;
    }>(),
    {
        breadcrumbs: () => [],
    },
);

// Phones: the sidebar is a drawer with its own workspace switcher, and the
// header keeps only the controls
const { state: sidebarState, isMobile } = useSidebar();
const workspaceSectionStyle = computed(() => ({
    width:
        sidebarState.value === 'collapsed'
            ? 'var(--sidebar-width-icon)'
            : 'var(--sidebar-width)',
}));
</script>

<template>
    <header
        :class="[
            'window-drag-region fixed inset-x-0 top-0 z-50 flex h-[calc(3rem+var(--safe-area-inset-top,env(safe-area-inset-top,0px)))] items-center border-b border-sidebar-border/70 pt-[var(--safe-area-inset-top,env(safe-area-inset-top,0px))]',
            isMobile ? 'bg-background' : 'bg-sidebar',
        ]"
    >
        <div
            v-if="!isMobile"
            class="flex h-full shrink-0 items-center"
            :style="workspaceSectionStyle"
        >
            <SidebarMenu class="window-no-drag h-full [&>li]:h-full">
                <WorkspaceSwitcher placement="header" />
            </SidebarMenu>
        </div>

        <div
            :class="[
                '@container flex h-full min-w-0 flex-1 items-center gap-2 bg-background pl-4',
                isMobile ? 'pr-3' : '',
            ]"
        >
            <div class="window-no-drag flex min-w-0 flex-1 items-center gap-2">
                <SidebarTrigger class="-ml-1 shrink-0" />
                <NavigationControls class="shrink-0" />
                <div
                    v-if="!isMobile && breadcrumbs && breadcrumbs.length > 0"
                    class="min-w-0 flex-1"
                >
                    <Breadcrumbs :breadcrumbs="breadcrumbs" />
                </div>
            </div>
            <div class="window-no-drag ml-auto shrink-0">
                <PageSearch :current-page-id="currentPageId" />
            </div>
            <WindowControls />
        </div>
    </header>
</template>
