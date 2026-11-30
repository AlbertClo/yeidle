import { router } from '@inertiajs/vue3';
import { ref } from 'vue';
import { reloadNavigationHistory } from '@/navigation/historyNavigation';
import { cloudSyncStatus, loadCloudSyncStatus } from '@/stores/cloudSyncStatus';
import { loadCollapsedNodes } from '@/stores/collapsedNodes';
import { loadKeyBindings } from '@/stores/keyBindings';
import { loadPins } from '@/stores/pins';
import { loadPreferences } from '@/stores/preferences';
import {
    loadWorkspaceState,
    resetWorkspaceCaches,
    runWorkspaceChange,
    workspaceState,
} from '@/stores/workspaces';
import { requestCloudExchange } from '@/sync/cloud';
import { refreshRealtimeSync } from '@/sync/realtime';
import type { Workspace } from '@/types/workspace';

export type CloudAccountWorkspace = {
    id: string;
    name: string;
    role: string;
    owned: boolean;
};

export type AuthorizationRealtimeConfig = {
    enabled: true;
    app_key: string;
    host: string;
    port: number;
    scheme: 'http' | 'https';
};

export type CloudAccountState = {
    signed_in: boolean;
    user: { id: string; name: string; email: string } | null;
    workspaces: CloudAccountWorkspace[];
    preferences: { key_bindings: Record<string, string | null> };
    authorization_pending: boolean;
    authorization_id: string | null;
    authorization_expires_at: string | null;
    authorization_realtime: AuthorizationRealtimeConfig | null;
    verification_url: string | null;
};

export type AuthorizationResponse = {
    status: 'pending' | 'approved' | 'expired';
    authorization_id?: string;
    verification_url?: string;
    expires_at?: string;
    realtime?: AuthorizationRealtimeConfig;
} & Partial<CloudAccountState>;

export const cloudAccount = ref<CloudAccountState | null>(null);

let accountRequest: Promise<CloudAccountState> | null = null;
let autoSyncPromise: Promise<void> | null = null;

function activeWorkspaceNeedsInitialSync(): boolean {
    if (cloudAccount.value?.signed_in !== true) {
        return false;
    }

    const active = workspaceState.value?.workspaces.find(
        (workspace) =>
            workspace.id === workspaceState.value?.active_workspace_id,
    );

    if (!active || active.cloud_status === 'local') {
        return false;
    }

    if (
        active.cloud_status === 'available' ||
        active.cloud_status === 'syncing' ||
        active.cloud_status === 'error'
    ) {
        return true;
    }

    return (
        cloudSyncStatus.value !== null &&
        (!cloudSyncStatus.value.configured ||
            cloudSyncStatus.value.health === 'never_synced')
    );
}

/**
 * Pairs and downloads the active cloud workspace if it was activated while
 * still unpaired or never synced (for example, when refreshing an account
 * replaces a deleted workspace with a newly imported one).
 */
export async function ensureActiveCloudWorkspaceSynced(): Promise<boolean> {
    if (autoSyncPromise !== null) {
        await autoSyncPromise;

        return false;
    }

    await Promise.all([loadWorkspaceState(), loadCloudSyncStatus()]).catch(
        () => undefined,
    );

    if (!activeWorkspaceNeedsInitialSync()) {
        return false;
    }

    let synced = false;
    autoSyncPromise = (async () => {
        try {
            if (cloudSyncStatus.value?.configured) {
                await requestCloudExchange();
            } else {
                await syncActiveCloudWorkspace();
            }

            await Promise.all([
                loadPreferences(true),
                loadPins(true),
                loadCollapsedNodes(true),
                refreshRealtimeSync(),
                loadCloudSyncStatus(),
            ]).catch(() => undefined);
            synced = true;
            router.visit('/pages', { replace: true });
        } catch {
            await loadWorkspaceState(true).catch(() => undefined);
        }
    })().finally(() => {
        autoSyncPromise = null;
    });

    await autoSyncPromise;

    return synced;
}

async function reconcileWorkspaceState(): Promise<void> {
    const previousWorkspaceId = workspaceState.value?.active_workspace_id;

    await loadWorkspaceState(true);

    const switched =
        previousWorkspaceId !== undefined &&
        workspaceState.value?.active_workspace_id !== previousWorkspaceId;

    if (switched) {
        resetWorkspaceCaches();
    }

    if (activeWorkspaceNeedsInitialSync()) {
        await ensureActiveCloudWorkspaceSynced();

        return;
    }

    if (switched) {
        await Promise.all([
            loadPreferences(true),
            loadPins(true),
            loadCollapsedNodes(true),
            reloadNavigationHistory('/pages'),
            refreshRealtimeSync(),
            loadCloudSyncStatus(),
        ]).catch(() => undefined);
        router.visit('/pages', { replace: true });
    }
}

async function json<T>(response: Response): Promise<T> {
    const payload = (await response.json().catch(() => null)) as
        (T & { message?: string }) | null;

    if (!response.ok || payload === null) {
        throw new Error(
            payload?.message ??
                `Cloud account request failed (${response.status}).`,
        );
    }

    return payload;
}

export async function loadCloudAccount(
    force = false,
): Promise<CloudAccountState> {
    if (accountRequest !== null) {
        return accountRequest;
    }

    if (cloudAccount.value !== null && !force) {
        return cloudAccount.value;
    }

    accountRequest = fetch('/api/account', {
        headers: { Accept: 'application/json' },
    })
        .then((response) => json<CloudAccountState>(response))
        .then((state) => {
            cloudAccount.value = state;

            if (state.signed_in) {
                void ensureActiveCloudWorkspaceSynced();
            }

            return state;
        })
        .finally(() => {
            accountRequest = null;
        });

    return accountRequest;
}

export async function beginCloudSignIn(
    deviceName?: string,
): Promise<AuthorizationResponse> {
    const response = await fetch('/api/account/connect', {
        method: 'POST',
        headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ device_name: deviceName }),
    });
    const payload = await json<AuthorizationResponse>(response);
    await loadCloudAccount(true);

    return payload;
}

export async function cancelCloudSignIn(): Promise<void> {
    const response = await fetch('/api/account/connect', {
        method: 'DELETE',
        headers: { Accept: 'application/json' },
    });

    await json<{ cancelled: boolean }>(response);
    await loadCloudAccount(true);
}

export async function completeCloudSignIn(): Promise<AuthorizationResponse> {
    return runWorkspaceChange(async () => {
        const response = await fetch('/api/account/complete', {
            method: 'POST',
            headers: { Accept: 'application/json' },
        });
        const payload = await json<AuthorizationResponse>(response);

        if (payload.status === 'approved') {
            cloudAccount.value = payload as CloudAccountState;
            await Promise.all([
                reconcileWorkspaceState(),
                loadKeyBindings(true),
            ]);
        } else if (payload.status === 'expired') {
            await loadCloudAccount(true);
        }

        return payload;
    });
}

export async function refreshCloudAccount(): Promise<CloudAccountState> {
    return runWorkspaceChange(async () => {
        const response = await fetch('/api/account/refresh', {
            method: 'POST',
            headers: { Accept: 'application/json' },
        });
        const state = await json<CloudAccountState>(response);
        cloudAccount.value = state;
        await Promise.all([reconcileWorkspaceState(), loadKeyBindings(true)]);

        return state;
    });
}

export async function syncActiveCloudWorkspace(): Promise<void> {
    await runWorkspaceChange(async () => {
        const response = await fetch('/api/account/sync-active-workspace', {
            method: 'POST',
            headers: { Accept: 'application/json' },
        });

        await json<{ synced: boolean }>(response);
        await reconcileWorkspaceState();
    });
}

export async function enableWorkspaceCloudSync(
    workspaceId: string,
): Promise<Workspace> {
    const active = workspaceState.value?.active_workspace_id === workspaceId;
    const response = await fetch(`/api/workspaces/${workspaceId}/sync`, {
        method: 'POST',
        headers: { Accept: 'application/json' },
    });
    const payload = await json<{ workspace: Workspace }>(response);

    await Promise.all([loadCloudAccount(true), loadWorkspaceState(true)]);

    if (active) {
        await syncActiveCloudWorkspace();
    }

    return payload.workspace;
}

export async function signOutCloudAccount(): Promise<void> {
    const response = await fetch('/api/account', {
        method: 'DELETE',
        headers: { Accept: 'application/json' },
    });

    await json<{ signed_out: boolean }>(response);
    await loadCloudAccount(true);
}
