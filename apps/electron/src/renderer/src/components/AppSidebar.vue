<script setup lang="ts">
import WorkspaceSwitcher from '@/components/WorkspaceSwitcher.vue';
import { router } from '@inertiajs/vue3';
import { Bell, CalendarDays, List, SquareTerminal } from 'lucide-vue-next';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { toast } from 'vue-sonner';
import AppCommandPalette from '@/components/AppCommandPalette.vue';
import CloudAccountDialog from '@/components/CloudAccountDialog.vue';
import CloudSyncStatus from '@/components/CloudSyncStatus.vue';
import DatePickerDialog from '@/components/DatePickerDialog.vue';
import KeyBindingsDialog from '@/components/KeyBindingsDialog.vue';
import NavMain from '@/components/NavMain.vue';
import NavPinned from '@/components/NavPinned.vue';
import ThemeSelectorDialog from '@/components/ThemeSelectorDialog.vue';
import TypographySelectorDialog from '@/components/TypographySelectorDialog.vue';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
} from '@/components/ui/dialog';
import {
    Sidebar,
    SidebarContent,
    SidebarFooter,
    SidebarHeader,
    SidebarMenu,
    SidebarMenuBadge,
    SidebarMenuButton,
    SidebarMenuItem,
    useSidebar,
} from '@/components/ui/sidebar';
import YeidleWordmark from '@/components/YeidleWordmark.vue';
import { openDailyNote } from '@/dailyNotes';
import {
    bindingLabel,
    eventMatchesCommand,
    keyboardShortcutsAvailable,
    loadKeyBindings,
} from '@/stores/keyBindings';
import { loadPins, pinnedItems, pinsChanged } from '@/stores/pins';
import {
    loadReminders,
    refreshRemindersToday,
    remindersChanged,
} from '@/stores/reminders';
import { WORKSPACE_CHANGED_EVENT } from '@/stores/workspaces';
import {
    changedDocuments,
    DOCUMENTS_CHANGED_EVENT,
} from '@/sync/documentChanges';
import type { NavItem } from '@/types';
import { PINNED_ITEM_COMMANDS } from '@/types/keyBindings';
import { openCommandPalette } from '@/ui/commandPalette';

const aboutOpen = ref(false);
const { toggleSidebar, isMobile } = useSidebar();

const props = defineProps<{
    currentPageId?: string;
    currentPageType?: string | null;
}>();

const mainNavItems = computed<NavItem[]>(() => [
    {
        title: 'All Pages',
        href: '/pages',
        icon: List,
        shortcut: bindingLabel('all-pages'),
    },
    {
        title: 'Daily Notes',
        href: '#',
        icon: CalendarDays,
        shortcut: bindingLabel('daily-notes'),
        isActive: props.currentPageType === 'daily',
        action: () => void openDailyNote().catch(showDailyNoteError),
    },
    {
        title: 'Reminders',
        href: '/reminders',
        icon: Bell,
        shortcut: bindingLabel('reminders'),
    },
]);

function showDailyNoteError(): void {
    toast.error('Could not open the daily note.');
}

function handleNavigationShortcut(event: KeyboardEvent): void {
    if (eventMatchesCommand(event, 'toggle-left-sidebar')) {
        event.preventDefault();
        toggleSidebar();

        return;
    }

    if (eventMatchesCommand(event, 'all-pages')) {
        event.preventDefault();
        router.visit('/pages');

        return;
    }

    if (eventMatchesCommand(event, 'daily-notes')) {
        event.preventDefault();
        void openDailyNote().catch(showDailyNoteError);

        return;
    }

    if (eventMatchesCommand(event, 'reminders')) {
        event.preventDefault();
        router.visit('/reminders');

        return;
    }

    if (eventMatchesCommand(event, 'navigation-history')) {
        event.preventDefault();
        router.visit('/navigation-history');

        return;
    }

    const pinnedIndex = PINNED_ITEM_COMMANDS.findIndex((command) =>
        eventMatchesCommand(event, command),
    );
    const pinnedItem = pinnedItems.value[pinnedIndex];

    if (pinnedIndex === -1 || !pinnedItem) {
        return;
    }

    event.preventDefault();
    router.visit(`/pages/${pinnedItem.id}`);
}

function handleDocumentsChanged(event: Event): void {
    const ids = changedDocuments(event);

    if (pinsChanged(ids)) {
        void loadPins(true);
    }

    if (remindersChanged(ids)) {
        void loadReminders(true).catch(() => undefined);
    }
}

function handleWorkspaceChanged(): void {
    void loadReminders(true).catch(() => undefined);
}

function handleVisibilityChange(): void {
    if (document.visibilityState === 'visible') {
        refreshRemindersToday();
    }
}

onMounted(() => {
    void loadKeyBindings().catch(() => undefined);
    void loadPins().catch(() => undefined);
    void loadReminders().catch(() => undefined);
    document.addEventListener('keydown', handleNavigationShortcut);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener(DOCUMENTS_CHANGED_EVENT, handleDocumentsChanged);
    window.addEventListener(WORKSPACE_CHANGED_EVENT, handleWorkspaceChanged);
});

onBeforeUnmount(() => {
    document.removeEventListener('keydown', handleNavigationShortcut);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    window.removeEventListener(DOCUMENTS_CHANGED_EVENT, handleDocumentsChanged);
    window.removeEventListener(WORKSPACE_CHANGED_EVENT, handleWorkspaceChanged);
});
</script>

<template>
    <Sidebar
        collapsible="icon"
        variant="inset"
        class="!top-12 !bottom-0 !h-auto"
    >
        <SidebarHeader v-if="isMobile">
            <SidebarMenu>
                <WorkspaceSwitcher placement="sidebar" />
            </SidebarMenu>
        </SidebarHeader>
        <SidebarContent>
            <NavMain :items="mainNavItems">
                <SidebarMenuItem>
                    <SidebarMenuButton
                        tooltip="Command Palette"
                        class="cursor-pointer pr-16"
                        @click="openCommandPalette"
                    >
                        <SquareTerminal />
                        <span>Command Palette</span>
                    </SidebarMenuButton>
                    <SidebarMenuBadge
                        v-if="keyboardShortcutsAvailable"
                        class="font-normal text-muted-foreground"
                    >
                        <kbd>{{ bindingLabel('command-palette') }}</kbd>
                    </SidebarMenuBadge>
                </SidebarMenuItem>
            </NavMain>
            <NavPinned />
        </SidebarContent>
        <SidebarFooter
            class="flex-row items-center justify-between group-data-[collapsible=icon]:hidden"
        >
            <button
                type="button"
                aria-label="About Yeidle"
                class="ml-2 block w-fit cursor-pointer text-sidebar-foreground opacity-20 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none"
                @click="aboutOpen = true"
            >
                <YeidleWordmark class="h-auto w-18" />
            </button>
            <CloudSyncStatus v-if="isMobile" />
        </SidebarFooter>
    </Sidebar>

    <div v-if="!isMobile" class="window-no-drag fixed right-1 bottom-1 z-40">
        <CloudSyncStatus />
    </div>

    <AppCommandPalette :current-page-id="currentPageId" />
    <KeyBindingsDialog />
    <ThemeSelectorDialog />
    <TypographySelectorDialog />
    <CloudAccountDialog />
    <DatePickerDialog />

    <Dialog v-model:open="aboutOpen">
        <DialogContent
            class="justify-center sm:max-w-sm sm:justify-start"
            @open-auto-focus="$event.preventDefault()"
        >
            <DialogHeader class="items-center text-center">
                <YeidleWordmark class="mb-4 h-auto w-28 text-foreground" />
                <DialogDescription class="text-center">
                    A local-first workspace for connected notes and knowledge.
                </DialogDescription>
            </DialogHeader>
            <p class="text-center text-xs text-muted-foreground">
                Version {{ $page.props.appVersion }}
            </p>
        </DialogContent>
    </Dialog>
    <slot />
</template>
