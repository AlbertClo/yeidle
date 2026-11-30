<script setup lang="ts">
import AppContent from '@/components/AppContent.vue';
import AppShell from '@/components/AppShell.vue';
import AppSidebar from '@/components/AppSidebar.vue';
import AppSidebarHeader from '@/components/AppSidebarHeader.vue';
import MobileRadialMenu from '@/components/MobileRadialMenu.vue';
import type { BreadcrumbItem } from '@/types';

type Props = {
    breadcrumbs?: BreadcrumbItem[];
    currentPageId?: string;
    currentPageType?: string | null;
};

withDefaults(defineProps<Props>(), {
    breadcrumbs: () => [],
});
</script>

<template>
    <AppShell variant="sidebar">
        <AppSidebarHeader
            :breadcrumbs="breadcrumbs"
            :current-page-id="currentPageId"
        />
        <AppSidebar
            :current-page-id="currentPageId"
            :current-page-type="currentPageType"
        />
        <AppContent
            variant="sidebar"
            class="relative min-h-0 overflow-hidden md:peer-data-[variant=inset]:m-0 md:peer-data-[variant=inset]:rounded-none md:peer-data-[variant=inset]:peer-data-[state=collapsed]:ml-0"
        >
            <div
                scroll-region
                data-main-scroll
                class="min-h-0 flex-1 overflow-x-hidden overflow-y-auto"
            >
                <div
                    data-main-scroll-content
                    class="min-h-full pb-[calc(var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px))+2rem)] md:pb-0"
                >
                    <slot />
                </div>
            </div>
            <div
                aria-hidden="true"
                class="pointer-events-none absolute inset-x-0 bottom-0 z-20 md:hidden"
                :style="{
                    height: 'calc(var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)) + 2rem)',
                    background:
                        'linear-gradient(to bottom, transparent 0%, var(--background) 2rem, var(--background) 100%)',
                }"
            />
        </AppContent>
        <MobileRadialMenu />
    </AppShell>
</template>
