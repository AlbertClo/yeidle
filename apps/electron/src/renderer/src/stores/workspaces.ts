import { ref } from 'vue';
import { flushNavigationHistory } from '@/navigation/historyNavigation';
import { clearSessions, sendAllSessions } from '@/sync/documentSession';
import type { WorkspaceState } from '@/types/workspace';

import { resetCloudSyncStatus } from './cloudSyncStatus';
import { resetCollapsedNodes } from './collapsedNodes';
import { clearPageCache } from './pageCache';
import { resetPins } from './pins';
import { resetRemindersCache } from './reminders';

export const BEFORE_WORKSPACE_SWITCH_EVENT = 'yeidle:before-workspace-switch';
export const WORKSPACE_CHANGED_EVENT = 'yeidle:workspace-changed';

export const workspaceState = ref<WorkspaceState | null>(null);

let stateRequest: Promise<void> | null = null;
let localWorkspaceSwitches = 0;

export function loadWorkspaceState(force = false): Promise<void> {
    if (workspaceState.value !== null && !force) {
        return Promise.resolve();
    }

    if (stateRequest !== null) {
        return stateRequest;
    }

    stateRequest = fetch('/api/workspaces', {
        headers: { Accept: 'application/json' },
    })
        .then((response) => {
            if (!response.ok) {
                throw new Error('Could not load local workspaces.');
            }

            return response.json() as Promise<WorkspaceState>;
        })
        .then((state) => {
            workspaceState.value = state;
        })
        .finally(() => {
            stateRequest = null;
        });

    return stateRequest;
}

/** Flushes pending editor changes, document sessions, and navigation history before switching workspaces. */
export async function flushBeforeWorkspaceSwitch(): Promise<void> {
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(BEFORE_WORKSPACE_SWITCH_EVENT));
    }

    await Promise.all([
        sendAllSessions().catch(() => undefined),
        flushNavigationHistory().catch(() => undefined),
    ]);
}

/** Clears every workspace-scoped renderer cache and detaches active document sessions. */
export function resetWorkspaceCaches(): void {
    clearSessions();
    clearPageCache();
    resetPins();
    resetCollapsedNodes();
    resetRemindersCache();
    resetCloudSyncStatus();

    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(WORKSPACE_CHANGED_EVENT));
    }
}

/** Marks a workspace change initiated by this window so broadcast echoes don't force a reload. */
export async function runWorkspaceChange<T>(fn: () => Promise<T>): Promise<T> {
    localWorkspaceSwitches++;

    try {
        return await fn();
    } finally {
        localWorkspaceSwitches--;
    }
}

/** Whether a workspace-changed broadcast came from a switch this window is already handling. */
export function isLocalWorkspaceSwitch(workspaceId: string): boolean {
    return (
        localWorkspaceSwitches > 0 ||
        workspaceState.value?.active_workspace_id === workspaceId
    );
}
