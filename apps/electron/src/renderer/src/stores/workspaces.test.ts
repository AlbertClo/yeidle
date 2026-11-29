import { beforeEach, describe, expect, it, vi } from 'vitest';
import { collapsedNodeIds, initializeCollapsedNodes } from './collapsedNodes';
import { getCachedPage, setCachedPage } from './pageCache';
import { pinnedItems, rememberPinState } from './pins';
import {
    isLocalWorkspaceSwitch,
    loadWorkspaceState,
    resetWorkspaceCaches,
    runWorkspaceChange,
    workspaceState,
} from './workspaces';
import { DocumentSession } from '@/sync/documentSession';

describe('workspace state', () => {
    beforeEach(() => {
        workspaceState.value = null;
        resetWorkspaceCaches();
        vi.restoreAllMocks();
    });

    it('keeps loaded workspace state across component mounts', async () => {
        const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
            new Response(
                JSON.stringify({
                    active_workspace_id: 'knowledge',
                    workspaces: [
                        {
                            id: 'knowledge',
                            name: 'Albert Knowledge',
                            database: 'knowledge.sqlite',
                        },
                    ],
                }),
                { status: 200 },
            ),
        );

        await loadWorkspaceState();
        await loadWorkspaceState();

        expect(fetchMock).toHaveBeenCalledOnce();
        expect(workspaceState.value?.active_workspace_id).toBe('knowledge');
        expect(workspaceState.value?.workspaces[0]?.name).toBe(
            'Albert Knowledge',
        );
    });

    it('clears workspace-scoped stores and document sessions on reset', () => {
        DocumentSession.fromState({
            id: 'page-1',
            workspace_id: 'ws-a',
            snapshot: null,
            updates: [],
            seq: 0,
        });
        setCachedPage('page-1', 'Title', []);
        rememberPinState(
            {
                id: 'page-1',
                title: 'Title',
                kind: 'page',
                daily_date: null,
                created_at: 0,
                updated_at: 0,
            },
            true,
        );
        initializeCollapsedNodes(['block-1']);

        resetWorkspaceCaches();

        expect(DocumentSession.cached('page-1')).toBeNull();
        expect(getCachedPage('page-1')).toBeUndefined();
        expect(pinnedItems.value).toEqual([]);
        expect(collapsedNodeIds.value.size).toBe(0);
    });

    it('distinguishes local workspace switches from broadcasts triggered by other windows', async () => {
        workspaceState.value = {
            active_workspace_id: 'ws-a',
            workspaces: [],
        };

        expect(isLocalWorkspaceSwitch('ws-a')).toBe(true);
        expect(isLocalWorkspaceSwitch('ws-b')).toBe(false);

        await runWorkspaceChange(async () => {
            expect(isLocalWorkspaceSwitch('ws-b')).toBe(true);
        });

        expect(isLocalWorkspaceSwitch('ws-b')).toBe(false);
    });
});
